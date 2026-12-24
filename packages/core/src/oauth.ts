import { FACEBOOK_DIALOG_URL, GRAPH_API_VERSION } from './constants.js'
import { type FetchLike, GraphClient } from './graph.js'
import {
  base64UrlDecode,
  base64UrlEncode,
  hmacSha256,
  randomBytes,
  timingSafeEqual,
  utf8,
} from './internal/bytes.js'
import { arr, isRecord, type Json, num, rec, str } from './internal/guards.js'
import { classifyRefreshFailure } from './tokens.js'

const MIN_STATE_SECRET_LENGTH = 32
const decoder = new TextDecoder()

export interface CreateStateInput {
  /**
   * A secret used only for OAuth state. Do not reuse the app secret: one leaked key would then
   * forge both webhooks and logins.
   */
  secret: string
  /** What the state is bound to, usually the id of the logged in user or session. */
  boundTo: string
  /** Optional label so a state issued for one flow is refused by another (for example `instagram`). */
  purpose?: string | undefined
  /** Defaults to 600 seconds. */
  ttlSeconds?: number | undefined
  now?: number | undefined
}

export interface CreatedState {
  state: string
  /** Store it and delete it on first use to make the state single use. */
  nonce: string
  /** Epoch milliseconds. */
  expiresAt: number
}

export type StateFailure =
  'malformed' | 'bad_signature' | 'expired' | 'wrong_purpose' | 'bound_value_mismatch'

export type StateResult =
  | { ok: true; boundTo: string; nonce: string; purpose: string | null; expiresAt: number }
  | { ok: false; reason: StateFailure }

export interface VerifyStateInput {
  state: string | null | undefined
  secret: string
  /** When given, the state must have been issued for this value (the current user or session). */
  expectedBoundTo?: string | undefined
  expectedPurpose?: string | undefined
  now?: number | undefined
}

function assertStateSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length < MIN_STATE_SECRET_LENGTH) {
    throw new TypeError(
      `OAuth state secret must have at least ${MIN_STATE_SECRET_LENGTH} characters`,
    )
  }
}

/** Creates a signed `state` with a nonce and an expiry, bound to the caller's session. */
export async function createState(input: CreateStateInput): Promise<CreatedState> {
  assertStateSecret(input.secret)
  const now = input.now ?? Date.now()
  const expiresAt = now + (input.ttlSeconds ?? 600) * 1000
  const nonce = base64UrlEncode(randomBytes(16))
  const payload = base64UrlEncode(
    utf8(
      JSON.stringify({ v: 1, n: nonce, e: expiresAt, b: input.boundTo, p: input.purpose ?? null }),
    ),
  )
  const mac = base64UrlEncode(await hmacSha256(input.secret, payload))
  return { state: `${payload}.${mac}`, nonce, expiresAt }
}

/**
 * Verifies a `state` created by `createState`. It proves integrity, expiry and binding; replay
 * protection is the caller's job: keep the returned `nonce` and refuse it the second time.
 */
export async function verifyState(input: VerifyStateInput): Promise<StateResult> {
  assertStateSecret(input.secret)
  const parts = typeof input.state === 'string' ? input.state.split('.') : []
  const [payload, mac] = parts
  if (parts.length !== 2 || !payload || !mac) return { ok: false, reason: 'malformed' }
  const received = base64UrlDecode(mac)
  if (received === null) return { ok: false, reason: 'malformed' }
  const expected = await hmacSha256(input.secret, payload)
  if (!timingSafeEqual(expected, received)) return { ok: false, reason: 'bad_signature' }

  let parsed: unknown
  try {
    const bytes = base64UrlDecode(payload)
    parsed = bytes === null ? null : JSON.parse(decoder.decode(bytes))
  } catch {
    parsed = null
  }
  if (!isRecord(parsed)) return { ok: false, reason: 'malformed' }
  const nonce = str(parsed.n)
  const expiresAt = num(parsed.e)
  const boundTo = typeof parsed.b === 'string' ? parsed.b : null
  if (parsed.v !== 1 || nonce === null || expiresAt === null || boundTo === null) {
    return { ok: false, reason: 'malformed' }
  }
  if ((input.now ?? Date.now()) >= expiresAt) return { ok: false, reason: 'expired' }
  const purpose = str(parsed.p)
  if (input.expectedPurpose !== undefined && purpose !== input.expectedPurpose) {
    return { ok: false, reason: 'wrong_purpose' }
  }
  if (input.expectedBoundTo !== undefined && boundTo !== input.expectedBoundTo) {
    return { ok: false, reason: 'bound_value_mismatch' }
  }
  return { ok: true, boundTo, nonce, purpose, expiresAt }
}

export interface LoginUrlInput {
  appId: string
  redirectUri: string
  state: string
  /** Facebook Login for Business configuration id. */
  configId?: string | undefined
  /** Only used without `configId`. */
  scopes?: readonly string[] | undefined
  version?: string | undefined
  extraParams?: Record<string, string> | undefined
}

export function buildLoginUrl(input: LoginUrlInput): string {
  const url = new URL(`${FACEBOOK_DIALOG_URL}/${input.version ?? GRAPH_API_VERSION}/dialog/oauth`)
  url.searchParams.set('client_id', input.appId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('state', input.state)
  if (input.configId) {
    // With a config_id Meta ignores `scope`: permissions come from the Login for Business
    // configuration in the app dashboard. Only debug_token tells what the token really got.
    url.searchParams.set('config_id', input.configId)
  } else if (input.scopes && input.scopes.length > 0) {
    url.searchParams.set('scope', input.scopes.join(','))
  }
  for (const [key, value] of Object.entries(input.extraParams ?? {}))
    url.searchParams.set(key, value)
  return url.toString()
}

export interface AppCredentials {
  appId: string
  appSecret: string
}

export interface OAuthCallOptions {
  fetch?: FetchLike | undefined
  version?: string | undefined
  timeoutMs?: number | undefined
}

export interface TokenResponse {
  accessToken: string
  tokenType: string | null
  /** Seconds. `null` when Meta omits it, which means the token does not expire. */
  expiresIn: number | null
}

function appClient(options: OAuthCallOptions): GraphClient {
  return new GraphClient({
    fetch: options.fetch,
    version: options.version,
    timeoutMs: options.timeoutMs,
  })
}

function readToken(body: Json): TokenResponse {
  const accessToken = str(body.access_token)
  if (accessToken === null) throw new TypeError('Meta answered without an access token')
  return { accessToken, tokenType: str(body.token_type), expiresIn: num(body.expires_in) }
}

export interface ExchangeCodeInput extends AppCredentials, OAuthCallOptions {
  code: string
  /**
   * Must match the login URL for redirect flows. Leave it out for codes that come from the
   * JavaScript SDK popup (WhatsApp Embedded Signup): Meta refuses those when it is present.
   */
  redirectUri?: string | undefined
}

/** Exchanges an authorization code for an access token. */
export async function exchangeCode(input: ExchangeCodeInput): Promise<TokenResponse> {
  // Meta documents these parameters in the query string. GraphClient never puts a URL in an
  // error, which keeps the app secret out of logs.
  const body = await appClient(input).get('oauth/access_token', {
    query: {
      client_id: input.appId,
      client_secret: input.appSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
    },
  })
  return readToken(body)
}

export interface ExchangeLongLivedInput extends AppCredentials, OAuthCallOptions {
  accessToken: string
  /**
   * Ask for a 60 day expiry. Needed to renew WhatsApp business integration tokens issued with
   * an expiring configuration; the previous token stays valid until its own expiry.
   */
  expireIn60Days?: boolean | undefined
}

/** Exchanges a short lived token (or renews a long lived one) with `fb_exchange_token`. */
export async function exchangeLongLivedToken(
  input: ExchangeLongLivedInput,
): Promise<TokenResponse> {
  const body = await appClient(input).get('oauth/access_token', {
    query: {
      grant_type: 'fb_exchange_token',
      client_id: input.appId,
      client_secret: input.appSecret,
      fb_exchange_token: input.accessToken,
      set_token_expires_in_60_days: input.expireIn60Days ? 'true' : undefined,
    },
  })
  return readToken(body)
}

export interface GranularScope {
  scope: string
  /** Ids of the assets (Pages, WABAs, Instagram accounts) the permission was granted for. */
  targetIds: string[]
}

export interface TokenInfo {
  appId: string | null
  /** `USER`, `PAGE`, `SYSTEM_USER`... */
  type: string | null
  isValid: boolean
  userId: string | null
  scopes: string[]
  granularScopes: GranularScope[]
  /** `null` means the token never expires (Meta answers `expires_at: 0`). */
  expiresAt: Date | null
  dataAccessExpiresAt: Date | null
  issuedAt: Date | null
  errorCode: number | null
  errorSubcode: number | null
}

export interface DebugTokenInput extends AppCredentials, OAuthCallOptions {
  inputToken: string
}

// debug_token answers in SECONDS, and 0 means "never expires".
function secondsToDate(value: unknown): Date | null {
  const seconds = num(value)
  return seconds === null || seconds <= 0 ? null : new Date(seconds * 1000)
}

export function parseTokenInfo(body: unknown): TokenInfo {
  const data = rec(rec(body).data)
  const error = rec(data.error)
  return {
    appId: str(data.app_id),
    type: str(data.type),
    isValid: data.is_valid === true,
    userId: str(data.user_id),
    scopes: arr(data.scopes).flatMap((scope) => str(scope) ?? []),
    granularScopes: arr(data.granular_scopes).flatMap((entry) => {
      const scope = str(rec(entry).scope)
      if (scope === null) return []
      return [{ scope, targetIds: arr(rec(entry).target_ids).flatMap((id) => str(id) ?? []) }]
    }),
    expiresAt: secondsToDate(data.expires_at),
    dataAccessExpiresAt: secondsToDate(data.data_access_expires_at),
    issuedAt: secondsToDate(data.issued_at),
    errorCode: num(error.code),
    errorSubcode: num(error.subcode),
  }
}

/**
 * Meta refused the app id or the app secret. It answers 190, the code of a dead token, so this
 * is not a `GraphApiError`: read as one, a secret changed only in the dashboard would send every
 * customer to log in again.
 */
export class AppCredentialsError extends Error {
  override readonly name = 'AppCredentialsError'
  constructor(options?: ErrorOptions) {
    super('Meta refused the app id or the app secret', options)
  }
}

/** Inspects a token with `debug_token`: owning app, granted scopes, targets and expiry. */
export async function debugToken(input: DebugTokenInput): Promise<TokenInfo> {
  try {
    const body = await appClient(input).get('debug_token', {
      query: { input_token: input.inputToken },
      // The app access token goes in the header instead of the query string.
      accessToken: `${input.appId}|${input.appSecret}`,
    })
    return parseTokenInfo(body)
  } catch (error) {
    // A dead `inputToken` does not fail the call: the answer says `is_valid: false`.
    if (classifyRefreshFailure(error) !== 'token_dead') throw error
    throw new AppCredentialsError({ cause: error })
  }
}

export function missingScopes(info: TokenInfo, required: readonly string[]): string[] {
  const granted = new Set([...info.scopes, ...info.granularScopes.map((entry) => entry.scope)])
  return required.filter((scope) => !granted.has(scope))
}

/** Asset ids a scope was granted for. Empty when the grant is not restricted to specific assets. */
export function scopeTargets(info: TokenInfo, scope: string): string[] {
  return info.granularScopes
    .filter((entry) => entry.scope === scope)
    .flatMap((entry) => entry.targetIds)
}

/** `true` when the token belongs to this app. Refuse pasted tokens that fail this check. */
export function belongsToApp(info: TokenInfo, appId: string): boolean {
  return info.isValid && info.appId === appId
}
