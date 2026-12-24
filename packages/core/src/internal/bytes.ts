const encoder = new TextEncoder()

export type Bytes = Uint8Array | ArrayBuffer

export function utf8(value: string): Uint8Array {
  return encoder.encode(value)
}

export function toUint8(value: Bytes | string): Uint8Array {
  if (typeof value === 'string') return utf8(value)
  return value instanceof Uint8Array ? value : new Uint8Array(value)
}

export function toHex(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0')
  return out
}

export function fromHex(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function base64UrlDecode(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null
  const padded = value
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=')
  try {
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

export async function hmacSha256(key: Bytes | string, data: Bytes | string): Promise<Uint8Array> {
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    toUint8(key) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await globalThis.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    toUint8(data) as BufferSource,
  )
  return new Uint8Array(signature)
}

export async function sha256Hex(data: Bytes | string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toUint8(data) as BufferSource)
  return toHex(new Uint8Array(digest))
}

/** Constant time for equal lengths. A length mismatch returns early, which leaks nothing useful. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number)
  return diff === 0
}

/**
 * Constant time comparison of two secrets of any length: both sides are run through HMAC with a
 * throwaway key first, so neither the content nor the length of the expected value leaks.
 */
export async function secretsEqual(a: string, b: string): Promise<boolean> {
  const key = globalThis.crypto.getRandomValues(new Uint8Array(32))
  const [left, right] = await Promise.all([hmacSha256(key, a), hmacSha256(key, b)])
  return timingSafeEqual(left, right)
}

export function randomBytes(length: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(length))
}
