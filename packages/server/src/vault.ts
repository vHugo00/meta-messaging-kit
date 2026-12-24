import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 'v1'
const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_ID = /^[a-z0-9]{1,16}$/

export class VaultError extends Error {
  override readonly name = 'VaultError'
  readonly reason: 'bad_key' | 'unknown_key' | 'malformed' | 'tampered' | 'empty'

  constructor(reason: VaultError['reason']) {
    // Only the reason: neither the plaintext nor the ciphertext may reach a log.
    super(`token vault: ${reason}`)
    this.reason = reason
  }
}

export interface VaultOptions {
  /** Key used to encrypt. 32 bytes in base64. */
  currentKeyId: string
  /** Every key that may still decrypt something, by id. Must contain the current one. */
  keys: Record<string, string>
}

export interface Vault {
  /**
   * `context` is authenticated with the value (for example `connection:<id>`), so a ciphertext
   * copied to another row does not decrypt there.
   */
  encrypt(plaintext: string, context?: string): string
  decrypt(ciphertext: string, context?: string): string
}

/**
 * AES-256-GCM with a random IV per value. Output: `v1.<key id>.<iv>.<ciphertext + tag>`.
 * The key id makes rotation possible: encrypt with the new key, keep the old one to decrypt.
 * Nothing here ever falls back to returning its input.
 */
export function createVault(options: VaultOptions): Vault {
  const keys = new Map<string, Buffer>()
  for (const [id, encoded] of Object.entries(options.keys)) {
    if (!KEY_ID.test(id)) throw new VaultError('bad_key')
    const key = Buffer.from(encoded ?? '', 'base64')
    if (key.length !== KEY_BYTES) throw new VaultError('bad_key')
    keys.set(id, key)
  }
  const currentKey = keys.get(options.currentKeyId)
  if (currentKey === undefined) throw new VaultError('bad_key')

  return {
    encrypt(plaintext, context = '') {
      if (typeof plaintext !== 'string' || plaintext === '') throw new VaultError('empty')
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv('aes-256-gcm', currentKey, iv)
      cipher.setAAD(Buffer.from(context, 'utf8'))
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
      const sealed = Buffer.concat([body, cipher.getAuthTag()])
      return [
        VERSION,
        options.currentKeyId,
        iv.toString('base64url'),
        sealed.toString('base64url'),
      ].join('.')
    },

    decrypt(ciphertext, context = '') {
      if (typeof ciphertext !== 'string') throw new VaultError('malformed')
      const parts = ciphertext.split('.')
      const [version, keyId, ivPart, sealedPart] = parts
      if (parts.length !== 4 || version !== VERSION || !keyId || !ivPart || !sealedPart) {
        throw new VaultError('malformed')
      }
      const key = keys.get(keyId)
      if (key === undefined) throw new VaultError('unknown_key')
      const iv = Buffer.from(ivPart, 'base64url')
      const sealed = Buffer.from(sealedPart, 'base64url')
      if (iv.length !== IV_BYTES || sealed.length <= TAG_BYTES) throw new VaultError('malformed')
      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAAD(Buffer.from(context, 'utf8'))
      decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES))
      try {
        const body = sealed.subarray(0, sealed.length - TAG_BYTES)
        return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
      } catch {
        throw new VaultError('tampered')
      }
    },
  }
}
