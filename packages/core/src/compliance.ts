import {
  base64UrlDecode,
  base64UrlEncode,
  hmacSha256,
  randomBytes,
  timingSafeEqual,
} from './internal/bytes.js'
import { isRecord, type Json, num, str } from './internal/guards.js'

const decoder = new TextDecoder()

export type SignedRequestFailure =
  'missing' | 'malformed' | 'unsupported_algorithm' | 'bad_signature' | 'expired'

export interface SignedRequestPayload {
  /** App scoped id of the person who removed the app or asked for deletion. */
  userId: string | null
  algorithm: string
  /** Epoch milliseconds. */
  issuedAt: number | null
  /** Every field Meta sent. */
  data: Json
}

export type SignedRequestResult =
  { ok: true; payload: SignedRequestPayload } | { ok: false; reason: SignedRequestFailure }

export interface ParseSignedRequestInput {
  /** The `signed_request` form field of the deauthorize or data deletion callback. */
  signedRequest: string | null | undefined
  appSecret: string
  /** Refuse requests issued longer ago than this. Off by default. */
  maxAgeSeconds?: number | undefined
  now?: number | undefined
}

/**
 * Verifies and decodes a `signed_request`: `<base64url signature>.<base64url JSON>`, signed
 * with HMAC-SHA256 of the second part using the app secret.
 */
export async function parseSignedRequest(
  input: ParseSignedRequestInput,
): Promise<SignedRequestResult> {
  if (typeof input.appSecret !== 'string' || input.appSecret === '') {
    throw new TypeError('parseSignedRequest: appSecret is required')
  }
  if (typeof input.signedRequest !== 'string' || input.signedRequest === '') {
    return { ok: false, reason: 'missing' }
  }
  const parts = input.signedRequest.split('.')
  const [encodedSignature, encodedPayload] = parts
  if (parts.length !== 2 || !encodedSignature || !encodedPayload)
    return { ok: false, reason: 'malformed' }
  const signature = base64UrlDecode(encodedSignature)
  const payloadBytes = base64UrlDecode(encodedPayload)
  if (signature === null || payloadBytes === null) return { ok: false, reason: 'malformed' }

  // The signature is checked before the payload is parsed, so untrusted JSON is never read.
  const expected = await hmacSha256(input.appSecret, encodedPayload)
  if (!timingSafeEqual(expected, signature)) return { ok: false, reason: 'bad_signature' }

  let data: unknown
  try {
    data = JSON.parse(decoder.decode(payloadBytes))
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (!isRecord(data)) return { ok: false, reason: 'malformed' }
  const algorithm = str(data.algorithm) ?? ''
  if (algorithm.toUpperCase() !== 'HMAC-SHA256')
    return { ok: false, reason: 'unsupported_algorithm' }
  const issuedSeconds = num(data.issued_at)
  const issuedAt = issuedSeconds === null ? null : issuedSeconds * 1000
  if (input.maxAgeSeconds !== undefined) {
    const now = input.now ?? Date.now()
    if (issuedAt === null || now - issuedAt > input.maxAgeSeconds * 1000) {
      return { ok: false, reason: 'expired' }
    }
  }
  return { ok: true, payload: { userId: str(data.user_id), algorithm, issuedAt, data } }
}

/** Reads `signed_request` out of an `application/x-www-form-urlencoded` body. */
export function signedRequestFromForm(
  body: string | URLSearchParams | Record<string, unknown>,
): string | null {
  if (typeof body === 'string') return str(new URLSearchParams(body).get('signed_request'))
  if (body instanceof URLSearchParams) return str(body.get('signed_request'))
  return str(body.signed_request)
}

/** Builds a `signed_request` the way Meta does. For tests and local tooling. */
export async function createSignedRequest(payload: Json, appSecret: string): Promise<string> {
  const body = { algorithm: 'HMAC-SHA256', ...payload }
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(body)))
  return `${base64UrlEncode(await hmacSha256(appSecret, encoded))}.${encoded}`
}

/** Random code the person can use to follow a deletion request. Carries no personal data. */
export function generateConfirmationCode(): string {
  return base64UrlEncode(randomBytes(12))
}

export interface DataDeletionResponse {
  url: string
  confirmation_code: string
}

/**
 * The JSON Meta expects from the data deletion callback: a page where the person can check the
 * request, and a code to identify it.
 */
export function buildDataDeletionResponse(input: {
  statusUrl: string
  confirmationCode: string
}): DataDeletionResponse {
  let parsed: URL
  try {
    parsed = new URL(input.statusUrl)
  } catch {
    throw new TypeError('buildDataDeletionResponse: statusUrl must be an absolute URL')
  }
  if (parsed.protocol !== 'https:')
    throw new TypeError('buildDataDeletionResponse: statusUrl must use https')
  if (input.confirmationCode.trim() === '') {
    throw new TypeError('buildDataDeletionResponse: confirmationCode is required')
  }
  return { url: parsed.toString(), confirmation_code: input.confirmationCode }
}
