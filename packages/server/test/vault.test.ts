import { describe, expect, it } from 'vitest'
import { createVault, VaultError } from '../src/vault.ts'

const key = (fill: number) => Buffer.alloc(32, fill).toString('base64')
const SECRET = 'EAAB-example-token-value'

function reasonOf(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    if (error instanceof VaultError) return error.reason
    throw error
  }
  throw new Error('expected a VaultError')
}

describe('token vault', () => {
  const vault = createVault({ currentKeyId: 'k1', keys: { k1: key(1) } })

  it('round trips a value', () => {
    const sealed = vault.encrypt(SECRET, 'connection:1')
    expect(sealed).toMatch(/^v1\.k1\.[\w-]+\.[\w-]+$/)
    expect(sealed).not.toContain(SECRET)
    expect(vault.decrypt(sealed, 'connection:1')).toBe(SECRET)
  })

  it('uses a fresh IV for every value', () => {
    const sealed = new Set(Array.from({ length: 50 }, () => vault.encrypt(SECRET)))
    expect(sealed.size).toBe(50)
  })

  it('refuses to start without a usable key', () => {
    expect(reasonOf(() => createVault({ currentKeyId: 'k1', keys: {} }))).toBe('bad_key')
    expect(reasonOf(() => createVault({ currentKeyId: 'k1', keys: { k1: '' } }))).toBe('bad_key')
    expect(reasonOf(() => createVault({ currentKeyId: 'k1', keys: { k1: 'c2hvcnQ=' } }))).toBe(
      'bad_key',
    )
  })

  it('throws on plaintext input instead of returning it', () => {
    expect(reasonOf(() => vault.decrypt(SECRET))).toBe('malformed')
    expect(reasonOf(() => vault.decrypt(''))).toBe('malformed')
    expect(reasonOf(() => vault.decrypt('v1.k1.AAAA.BBBB'))).toBe('malformed')
    expect(reasonOf(() => vault.decrypt('v2.k1.AAAA.BBBB'))).toBe('malformed')
  })

  it('throws when the ciphertext was changed', () => {
    const sealed = vault.encrypt(SECRET)
    const parts = sealed.split('.')
    const body = Buffer.from(parts[3] as string, 'base64url')
    body[0] = (body[0] as number) ^ 1
    parts[3] = body.toString('base64url')
    expect(reasonOf(() => vault.decrypt(parts.join('.')))).toBe('tampered')
  })

  it('throws with the wrong key or an unknown key id', () => {
    const sealed = vault.encrypt(SECRET)
    const other = createVault({ currentKeyId: 'k1', keys: { k1: key(2) } })
    expect(reasonOf(() => other.decrypt(sealed))).toBe('tampered')
    const renamed = createVault({ currentKeyId: 'k9', keys: { k9: key(1) } })
    expect(reasonOf(() => renamed.decrypt(sealed))).toBe('unknown_key')
  })

  it('binds the value to its context', () => {
    const sealed = vault.encrypt(SECRET, 'connection:1')
    expect(reasonOf(() => vault.decrypt(sealed, 'connection:2'))).toBe('tampered')
    expect(reasonOf(() => vault.decrypt(sealed))).toBe('tampered')
  })

  it('refuses to encrypt nothing', () => {
    expect(reasonOf(() => vault.encrypt(''))).toBe('empty')
  })

  it('rotates: new values use the new key, old values still decrypt', () => {
    const old = vault.encrypt(SECRET)
    const rotated = createVault({ currentKeyId: 'k2', keys: { k1: key(1), k2: key(2) } })
    expect(rotated.decrypt(old)).toBe(SECRET)
    const fresh = rotated.encrypt(SECRET)
    expect(fresh.startsWith('v1.k2.')).toBe(true)
    expect(reasonOf(() => vault.decrypt(fresh))).toBe('unknown_key')
  })

  it('keeps secrets out of its error messages', () => {
    try {
      vault.decrypt(SECRET)
    } catch (error) {
      expect(String(error)).not.toContain(SECRET)
    }
  })
})
