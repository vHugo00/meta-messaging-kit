import { assertGraphId, assertSuccess, type FetchLike, GraphClient } from '../graph.js'
import { randomBytes } from '../internal/bytes.js'
import { arr, digits, isRecord, type Json, num, rec, str, toMillis } from '../internal/guards.js'
import { debugToken, exchangeCode, type TokenInfo } from '../oauth.js'
import { expiryFromExpiresIn } from '../tokens.js'

export interface WabaPhoneNumber {
  id: string
  displayPhoneNumber: string | null
  verifiedName: string | null
  status: string | null
  qualityRating: string | null
  platformType: string | null
  codeVerificationStatus: string | null
  /** Epoch milliseconds of the last onboarding, when Meta sends it. */
  lastOnboardedAt: number | null
  raw: Json
}

function toPhoneNumber(raw: Json): WabaPhoneNumber | null {
  const id = str(raw.id)
  if (id === null) return null
  const onboarded = str(raw.last_onboarded_time)
  const parsed = onboarded === null ? Number.NaN : Date.parse(onboarded)
  return {
    id,
    displayPhoneNumber: str(raw.display_phone_number),
    verifiedName: str(raw.verified_name),
    status: str(raw.status),
    qualityRating: str(raw.quality_rating),
    platformType: str(raw.platform_type),
    codeVerificationStatus: str(raw.code_verification_status),
    lastOnboardedAt: Number.isNaN(parsed) ? toMillis(raw.last_onboarded_time) : parsed,
    raw,
  }
}

const PHONE_NUMBER_FIELDS =
  'id,display_phone_number,verified_name,status,quality_rating,platform_type,code_verification_status,last_onboarded_time'

/** Lists the numbers of a WhatsApp Business Account using the token that claims to own it. */
export async function listPhoneNumbers(
  client: GraphClient,
  wabaId: string,
): Promise<WabaPhoneNumber[]> {
  const { items } = await client.list<Json>(`${assertGraphId(wabaId, 'wabaId')}/phone_numbers`, {
    query: { fields: PHONE_NUMBER_FIELDS, limit: 100 },
  })
  return items.filter(isRecord).flatMap((item) => toPhoneNumber(item) ?? [])
}

const RECENT_ONBOARDING_MS = 15 * 60 * 1000

/**
 * Picks the number an Embedded Signup session refers to. The coexistence flow only reports the
 * WABA id, so without a phone number id the choice is the only number of the account, or the
 * only one onboarded in the last 15 minutes. Ambiguous cases answer `null`.
 */
export function pickSignupPhoneNumber(
  numbers: readonly WabaPhoneNumber[],
  phoneNumberId?: string | null,
  now: number = Date.now(),
): WabaPhoneNumber | null {
  if (phoneNumberId) return numbers.find((number) => number.id === phoneNumberId) ?? null
  if (numbers.length === 1) return numbers[0] ?? null
  const recent = numbers.filter(
    (number) =>
      number.lastOnboardedAt !== null && now - number.lastOnboardedAt <= RECENT_ONBOARDING_MS,
  )
  return recent.length === 1 ? (recent[0] ?? null) : null
}

/**
 * Subscribes the app to the webhooks of a WABA. Without it the number connects and stays deaf:
 * nothing is ever delivered. Calling it again is harmless.
 */
export async function subscribeAppToWaba(client: GraphClient, wabaId: string): Promise<void> {
  assertSuccess(await client.post(`${assertGraphId(wabaId, 'wabaId')}/subscribed_apps`))
}

/** The subscription belongs to the WABA: every number of it stops receiving webhooks. */
export async function unsubscribeAppFromWaba(client: GraphClient, wabaId: string): Promise<void> {
  assertSuccess(await client.delete(`${assertGraphId(wabaId, 'wabaId')}/subscribed_apps`))
}

export type PhoneNumberHealthState = 'ok' | 'limited' | 'blocked' | 'unregistered'

export interface PhoneNumberHealth {
  state: PhoneNumberHealthState
  /**
   * The error code of everything that blocks messages. An `unregistered` number can have
   * another problem that registering it again does not solve.
   */
  errorCodes: number[]
  detail: string | null
}

const BLOCKED_STATUS = new Set(['BANNED', 'RESTRICTED'])
// Only these prove the number left the Cloud API registration. FLAGGED, RATE_LIMITED, UNKNOWN,
// MIGRATED and the like do not: for those `can_send_message` decides.
const UNREGISTERED_STATUS = new Set(['PENDING', 'DISCONNECTED', 'OFFLINE'])
// Calling (SIP) errors show up on every number without calling set up, even when it sends fine.
const CALLING_ERRORS = new Set([138024, 138025])
const UNLINKED_CODE = 141000

interface HealthEntity {
  type: string | null
  canSend: string | null
  errors: { code: number | null; description: string | null }[]
  info: string[]
}

function readEntities(health: Json): HealthEntity[] {
  return arr(health.entities)
    .filter(isRecord)
    .map((entity) => ({
      type: str(entity.entity_type),
      canSend: str(entity.can_send_message)?.toUpperCase() ?? null,
      errors: arr(entity.errors)
        .filter(isRecord)
        .map((error) => ({
          code: num(error.error_code),
          description: str(error.error_description),
        }))
        .filter((error) => error.code === null || !CALLING_ERRORS.has(error.code)),
      info: arr(entity.additional_info).flatMap((item) => str(item) ?? []),
    }))
}

/**
 * The entities decide: Meta documents a number that only cannot take calls with an overall
 * `can_send_message` of BLOCKED and every entity AVAILABLE.
 */
function readCanSend(health: Json, entities: HealthEntity[]): string | null {
  const told = new Set(entities.map((entity) => entity.canSend))
  const worst = ['BLOCKED', 'LIMITED', 'AVAILABLE'].find((status) => told.has(status))
  return worst ?? str(health.can_send_message)?.toUpperCase() ?? null
}

/**
 * Reads `status` plus `health_status` of a phone number
 * (`GET /{phone-number-id}?fields=status,health_status`). Meta can deregister a number on its
 * own and can even answer `status: CONNECTED` while `health_status` carries error 141000, so
 * `status` alone hides the outage. `null` when the answer says nothing conclusive.
 */
export function assessPhoneNumberHealth(
  response: unknown,
  options: { coexistence?: boolean } = {},
): PhoneNumberHealth | null {
  if (!isRecord(response)) return null
  const status = str(response.status)?.toUpperCase() ?? null
  const health = rec(response.health_status)
  const entities = readEntities(health)
  const canSend = readCanSend(health, entities)
  const blocking = entities
    .filter((entity) => entity.canSend === 'BLOCKED')
    .flatMap((entity) => entity.errors)
  const errorCodes = blocking.flatMap((error) => error.code ?? [])
  const detail = blocking[0]?.description ?? null

  if (status !== null && BLOCKED_STATUS.has(status)) return { state: 'blocked', errorCodes, detail }
  const unlinked = entities
    .filter((entity) => entity.type === 'PHONE_NUMBER')
    .flatMap((entity) => entity.errors)
    .find((error) => error.code === UNLINKED_CODE)
  // A number that also lives in the phone app is not "registered" the usual way, so these
  // statuses prove nothing in coexistence.
  const outOfTheCloudApi =
    status !== null && UNREGISTERED_STATUS.has(status) && options.coexistence !== true
  if (unlinked !== undefined || outOfTheCloudApi) {
    return { state: 'unregistered', errorCodes, detail: unlinked?.description ?? null }
  }
  if (canSend === 'BLOCKED') return { state: 'blocked', errorCodes, detail }
  if (canSend === 'LIMITED') {
    // Typical right after a registration, while the display name is under review.
    const info = entities.flatMap((entity) => entity.info)[0] ?? null
    return { state: 'limited', errorCodes, detail: info }
  }
  if (canSend === 'AVAILABLE') return { state: 'ok', errorCodes: [], detail: null }
  return null
}

export interface PhoneNumberDetails {
  id: string | null
  status: string | null
  platformType: string | null
  /** `true` when the number also runs in the WhatsApp Business app (coexistence). */
  isOnBusinessApp: boolean
  health: PhoneNumberHealth | null
  raw: Json
}

export async function getPhoneNumber(
  client: GraphClient,
  phoneNumberId: string,
): Promise<PhoneNumberDetails> {
  const raw = await client.get(assertGraphId(phoneNumberId, 'phoneNumberId'), {
    query: {
      fields:
        'id,display_phone_number,verified_name,status,platform_type,is_on_biz_app,quality_rating,throughput,name_status,health_status',
    },
  })
  const isOnBusinessApp = raw.is_on_biz_app === true
  return {
    id: str(raw.id),
    status: str(raw.status),
    platformType: str(raw.platform_type),
    isOnBusinessApp,
    health: assessPhoneNumberHealth(raw, { coexistence: isOnBusinessApp }),
    raw,
  }
}

export type RegisterDecision = 'register' | 'skip_connected' | 'skip_coexistence'

/**
 * Decides whether to call `/register`. Never for a coexistence number: registering it removes
 * the number from the phone app. A `CONNECTED` number is skipped unless its health says it was
 * unlinked, the case where only a forced registration brings it back.
 */
export function decideRegistration(
  details: Pick<PhoneNumberDetails, 'status' | 'isOnBusinessApp' | 'health'>,
): RegisterDecision {
  if (details.isOnBusinessApp) return 'skip_coexistence'
  if (details.status?.toUpperCase() === 'CONNECTED' && details.health?.state !== 'unregistered') {
    return 'skip_connected'
  }
  return 'register'
}

/** Meta refuses PINs made of one repeated digit or of a plain sequence. */
export function isAcceptablePin(pin: string): boolean {
  if (!/^\d{6}$/.test(pin)) return false
  if (/^(\d)\1{5}$/.test(pin)) return false
  return !'01234567890123456789'.includes(pin) && !'98765432109876543210'.includes(pin)
}

/**
 * Generates a six digit two step verification PIN. Store it encrypted: Meta never returns it,
 * and a later registration with a different PIN fails with error 133005.
 */
export function generatePin(): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let pin = ''
    while (pin.length < 6) {
      // One byte at a time, rejecting values that would bias the digit.
      for (const byte of randomBytes(8)) {
        if (byte < 250 && pin.length < 6) pin += String(byte % 10)
      }
    }
    if (isAcceptablePin(pin)) return pin
  }
  throw new Error('generatePin: no acceptable PIN after 50 attempts')
}

/**
 * Registers a number on the Cloud API. Verifying the SMS code is not enough: without this call
 * the number sits in the account, verified, and neither sends nor receives.
 */
export async function registerPhoneNumber(
  client: GraphClient,
  phoneNumberId: string,
  pin: string,
): Promise<void> {
  if (!/^\d{6}$/.test(pin)) throw new TypeError('registerPhoneNumber: PIN must have 6 digits')
  assertSuccess(
    await client.post(`${assertGraphId(phoneNumberId, 'phoneNumberId')}/register`, {
      body: { messaging_product: 'whatsapp', pin },
    }),
  )
}

/** Sets the two step PIN of an already registered number. There is no endpoint to turn it off. */
export async function setTwoStepPin(
  client: GraphClient,
  phoneNumberId: string,
  pin: string,
): Promise<void> {
  if (!/^\d{6}$/.test(pin)) throw new TypeError('setTwoStepPin: PIN must have 6 digits')
  assertSuccess(await client.post(assertGraphId(phoneNumberId, 'phoneNumberId'), { body: { pin } }))
}

export async function requestVerificationCode(
  client: GraphClient,
  phoneNumberId: string,
  options: { method?: 'SMS' | 'VOICE'; language?: string } = {},
): Promise<void> {
  await client.post(`${assertGraphId(phoneNumberId, 'phoneNumberId')}/request_code`, {
    body: { code_method: options.method ?? 'SMS', language: options.language ?? 'pt_BR' },
  })
}

export async function verifyCode(
  client: GraphClient,
  phoneNumberId: string,
  code: string,
): Promise<void> {
  await client.post(`${assertGraphId(phoneNumberId, 'phoneNumberId')}/verify_code`, {
    body: { code: code.replace(/\D/g, '') },
  })
}

export type BusinessAppSync = 'smb_app_state_sync' | 'history'

/**
 * Coexistence only: asks Meta for the contacts (`smb_app_state_sync`) and then the chat history
 * (`history`) of the phone app. Each can be requested ONCE, within 24 hours of onboarding, so
 * the webhook handlers must be live and the connection stored before the first call. The answer
 * only says that Meta accepted the request. A refusal to share the history comes by webhook.
 */
export async function requestBusinessAppSync(
  client: GraphClient,
  phoneNumberId: string,
  syncType: BusinessAppSync,
): Promise<{ /** What Meta support asks for. */ requestId: string | null }> {
  const answer = await client.post(
    `${assertGraphId(phoneNumberId, 'phoneNumberId')}/smb_app_data`,
    {
      body: { messaging_product: 'whatsapp', sync_type: syncType },
    },
  )
  return { requestId: str(answer.request_id) }
}

export interface CompleteSignupInput {
  appId: string
  appSecret: string
  /** The `code` from the Embedded Signup popup. It is short lived: exchange it right away. */
  code: string
  wabaId: string
  /** Absent in the coexistence flow, which only reports the WABA. */
  phoneNumberId?: string | null | undefined
  /** PIN to register with. Generated when omitted. */
  pin?: string | undefined
  /**
   * Ask for contacts and history right away when the number is in coexistence. Default false.
   * The webhooks may arrive before this function returns, and a refusal makes it throw after
   * the code was spent. If you look connections up when a webhook arrives, leave it off, store
   * the connection and then call `requestBusinessAppSync`.
   */
  requestHistory?: boolean | undefined
  fetch?: FetchLike | undefined
  version?: string | undefined
  now?: number | undefined
}

export interface CompleteSignupResult {
  /** Business integration token of the customer. Store it encrypted, one per connection. */
  accessToken: string
  /** `null` means it never expires, but only when `tokenInfo` is there to confirm it. */
  tokenExpiresAt: Date | null
  /**
   * What `debug_token` says about the token. `null` when that call failed: the connection works,
   * its expiry and owner are unknown, and the caller should ask again later.
   */
  tokenInfo: TokenInfo | null
  wabaId: string
  phoneNumberId: string
  displayPhoneNumber: string | null
  verifiedName: string | null
  coexistence: boolean
  /** When Meta says this number was last onboarded, in milliseconds. */
  onboardedAt: number | null
  registration: RegisterDecision
  /** The PIN used or set here. `null` in coexistence. Store it encrypted. */
  pin: string | null
  historyRequested: boolean
}

export class SignupError extends Error {
  override readonly name = 'SignupError'
  constructor(readonly reason: 'phone_number_not_in_account' | 'ambiguous_phone_number') {
    super(`Embedded Signup failed: ${reason}`)
  }
}

/**
 * Server side of WhatsApp Embedded Signup. Nothing from the browser is trusted: the WABA and
 * the number are confirmed with the freshly exchanged token before anything is returned.
 */
export async function completeEmbeddedSignup(
  input: CompleteSignupInput,
): Promise<CompleteSignupResult> {
  const wabaId = assertGraphId(input.wabaId, 'wabaId')
  if (input.phoneNumberId) assertGraphId(input.phoneNumberId, 'phoneNumberId')
  const options = { fetch: input.fetch, version: input.version }
  // Codes from the JavaScript SDK popup are exchanged WITHOUT redirect_uri.
  const token = await exchangeCode({
    ...options,
    appId: input.appId,
    appSecret: input.appSecret,
    code: input.code,
  })
  const client = new GraphClient({ ...options, accessToken: token.accessToken })

  const numbers = await listPhoneNumbers(client, wabaId)
  const number = pickSignupPhoneNumber(numbers, input.phoneNumberId, input.now)
  if (number === null) {
    throw new SignupError(
      input.phoneNumberId ? 'phone_number_not_in_account' : 'ambiguous_phone_number',
    )
  }

  await subscribeAppToWaba(client, wabaId)
  const details = await getPhoneNumber(client, number.id)
  const registration = decideRegistration(details)
  let pin: string | null = null
  if (registration === 'register') {
    pin = input.pin ?? generatePin()
    await registerPhoneNumber(client, number.id, pin)
  } else if (registration === 'skip_connected' && input.pin) {
    pin = input.pin
    await setTwoStepPin(client, number.id, pin)
  }

  let historyRequested = false
  if (details.isOnBusinessApp && input.requestHistory === true) {
    await requestBusinessAppSync(client, number.id, 'smb_app_state_sync')
    await requestBusinessAppSync(client, number.id, 'history')
    historyRequested = true
  }

  let tokenInfo: TokenInfo | null = null
  try {
    tokenInfo = await debugToken({
      ...options,
      appId: input.appId,
      appSecret: input.appSecret,
      inputToken: token.accessToken,
    })
  } catch {
    // The number is already connected, so this must not undo it. `tokenInfo: null` says so.
  }

  return {
    accessToken: token.accessToken,
    tokenExpiresAt: tokenInfo
      ? tokenInfo.expiresAt
      : expiryFromExpiresIn(token.expiresIn, input.now),
    tokenInfo,
    wabaId,
    phoneNumberId: number.id,
    displayPhoneNumber: digits(number.displayPhoneNumber),
    verifiedName: number.verifiedName,
    coexistence: details.isOnBusinessApp,
    onboardedAt: number.lastOnboardedAt,
    registration,
    pin,
    historyRequested,
  }
}
