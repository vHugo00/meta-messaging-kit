import {
  type Bytes,
  fromHex,
  hmacSha256,
  secretsEqual,
  timingSafeEqual,
  toHex,
} from './internal/bytes.js'
import { isRecord, str } from './internal/guards.js'

export type SignatureFailure = 'missing_header' | 'malformed_header' | 'mismatch'

export type SignatureResult = { valid: true } | { valid: false; reason: SignatureFailure }

export interface VerifySignatureInput {
  /**
   * The request body exactly as received. Pass bytes: Meta signs the raw bytes, and decoding
   * then re-encoding the body changes them whenever the payload is not valid UTF-8.
   */
  rawBody: Bytes | string
  /** Value of the `X-Hub-Signature-256` header. */
  signatureHeader: string | null | undefined
  appSecret: string
}

const PREFIX = 'sha256='
const HEX_LENGTH = 64

/**
 * Verifies `X-Hub-Signature-256`. There is no fallback: a request without a valid signature is
 * never accepted, and a missing app secret is a configuration error, so it throws.
 */
export async function verifySignature(input: VerifySignatureInput): Promise<SignatureResult> {
  if (typeof input.appSecret !== 'string' || input.appSecret === '') {
    throw new TypeError('verifySignature: appSecret is required')
  }
  const header = typeof input.signatureHeader === 'string' ? input.signatureHeader.trim() : ''
  if (header === '') return { valid: false, reason: 'missing_header' }
  if (!header.startsWith(PREFIX)) return { valid: false, reason: 'malformed_header' }
  const hex = header.slice(PREFIX.length)
  const received = hex.length === HEX_LENGTH ? fromHex(hex) : null
  if (received === null) return { valid: false, reason: 'malformed_header' }
  const expected = await hmacSha256(input.appSecret, input.rawBody)
  return timingSafeEqual(expected, received)
    ? { valid: true }
    : { valid: false, reason: 'mismatch' }
}

/** Computes the header value Meta would send. Useful for tests and local replay tools. */
export async function signPayload(rawBody: Bytes | string, appSecret: string): Promise<string> {
  return `${PREFIX}${toHex(await hmacSha256(appSecret, rawBody))}`
}

export type SubscriptionFailure = 'wrong_mode' | 'missing_challenge' | 'token_mismatch'

export type SubscriptionResult =
  { ok: true; challenge: string } | { ok: false; reason: SubscriptionFailure }

export interface VerifySubscriptionInput {
  /** `URLSearchParams`, a flat object (`hub.mode`) or a nested one (`hub: { mode }`). */
  query: URLSearchParams | Record<string, unknown>
  verifyToken: string
}

function readHubParam(
  query: URLSearchParams | Record<string, unknown>,
  name: string,
): string | null {
  if (query instanceof URLSearchParams) return str(query.get(`hub.${name}`))
  const flat = str(query[`hub.${name}`])
  if (flat !== null) return flat
  return isRecord(query.hub) ? str(query.hub[name]) : null
}

/**
 * Verifies the GET handshake Meta sends when a webhook is subscribed. On success answer with
 * the challenge as plain text and HTTP 200. The verify token is compared in constant time and
 * the received value is never part of the result, so it cannot end up in a log.
 */
export async function verifySubscription(
  input: VerifySubscriptionInput,
): Promise<SubscriptionResult> {
  if (typeof input.verifyToken !== 'string' || input.verifyToken === '') {
    throw new TypeError('verifySubscription: verifyToken is required')
  }
  const mode = readHubParam(input.query, 'mode')
  const token = readHubParam(input.query, 'verify_token')
  const challenge = readHubParam(input.query, 'challenge')
  const tokenMatches = await secretsEqual(token ?? '', input.verifyToken)
  if (mode !== 'subscribe') return { ok: false, reason: 'wrong_mode' }
  if (!tokenMatches) return { ok: false, reason: 'token_mismatch' }
  if (challenge === null) return { ok: false, reason: 'missing_challenge' }
  return { ok: true, challenge }
}
