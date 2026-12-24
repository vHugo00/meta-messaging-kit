import { Writable } from 'node:stream'
import pino from 'pino'
import { describe, expect, it } from 'vitest'
import { parseOldKeys } from '../src/env.ts'
import { loggerOptions } from '../src/logger.ts'
import { backoffDelay } from '../src/queue/backoff.ts'
import { bearerToken, safeEqual } from '../src/security.ts'
import { APP_SECRET, testEnv } from './helpers/harness.ts'

describe('environment', () => {
  it('accepts a complete configuration', () => {
    expect(testEnv().PORT).toBe(3000)
  })

  it('refuses an OAuth state secret equal to the app secret', () => {
    expect(() => testEnv({ OAUTH_STATE_SECRET: APP_SECRET, META_APP_SECRET: APP_SECRET })).toThrow(
      /OAUTH_STATE_SECRET/,
    )
  })

  it('refuses a short state secret and a key that is not 32 bytes', () => {
    expect(() => testEnv({ OAUTH_STATE_SECRET: 'short' })).toThrow(/OAUTH_STATE_SECRET/)
    expect(() => testEnv({ TOKEN_ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrow(/TOKEN_ENCRYPTION_KEY/)
  })

  it('names the variable and never prints its value', () => {
    try {
      testEnv({ API_KEY: 'too-short-value' })
      expect.unreachable()
    } catch (error) {
      expect(String(error)).toContain('API_KEY')
      expect(String(error)).not.toContain('too-short-value')
    }
  })

  it('parses the keys kept for rotation', () => {
    expect(parseOldKeys('')).toEqual({})
    expect(parseOldKeys('k0:abc=, k1:def=')).toEqual({ k0: 'abc=', k1: 'def=' })
    expect(() => parseOldKeys('nokey')).toThrow()
  })
})

describe('backoff', () => {
  it('doubles per attempt, stays under the cap and jitters in the upper half', () => {
    const low = { baseMs: 1000, maxMs: 60_000, random: () => 0 }
    const high = { baseMs: 1000, maxMs: 60_000, random: () => 1 }
    expect(backoffDelay(1, low)).toBe(500)
    expect(backoffDelay(1, high)).toBe(1000)
    expect(backoffDelay(4, low)).toBe(4000)
    expect(backoffDelay(4, high)).toBe(8000)
    expect(backoffDelay(30, high)).toBe(60_000)
  })

  it('spreads retries that failed together', () => {
    const delays = new Set(Array.from({ length: 20 }, () => backoffDelay(5)))
    expect(delays.size).toBeGreaterThan(1)
  })
})

describe('api key comparison', () => {
  it('compares whole values', () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'abcd')).toBe(false)
    expect(safeEqual('', 'abc')).toBe(false)
  })

  it('reads the bearer token', () => {
    expect(bearerToken('Bearer abc')).toBe('abc')
    expect(bearerToken('Basic abc')).toBeNull()
    expect(bearerToken(undefined)).toBeNull()
  })
})

describe('log redaction', () => {
  it('censors tokens, signatures and message bodies', () => {
    const lines: string[] = []
    const sink = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk))
        done()
      },
    })
    const log = pino(loggerOptions('info'), sink)
    log.info(
      {
        accessToken: 'SECRET_TOKEN',
        connection: { encrypted_token: 'SECRET_CIPHER', id: 'kept' },
        req: {
          method: 'POST',
          url: '/webhooks/whatsapp?hub.verify_token=SECRET_VERIFY',
          headers: { authorization: 'Bearer SECRET_KEY', 'x-hub-signature-256': 'sha256=SECRET' },
        },
        body: { text: 'SECRET_TEXT' },
        nested: { payload: { from: 'SECRET_PHONE' } },
        err: new Error('SECRET_IN_ERROR'),
      },
      'entry',
    )
    const output = lines.join('')
    expect(output).not.toContain('SECRET')
    expect(output).toContain('kept')
    expect(output).toContain('/webhooks/whatsapp')
  })
})
