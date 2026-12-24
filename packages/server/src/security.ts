import { createHash, timingSafeEqual } from 'node:crypto'

/** Constant time string comparison. Hashing first hides the length of the expected value. */
export function safeEqual(received: string, expected: string): boolean {
  const a = createHash('sha256').update(received, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b)
}

export function bearerToken(header: string | undefined): string | null {
  if (header === undefined) return null
  const match = /^Bearer (.+)$/.exec(header)
  return match?.[1] ?? null
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Postgres raises on a malformed uuid, so ids from a URL are checked before the query. */
export function isUuid(value: string): boolean {
  return UUID.test(value)
}
