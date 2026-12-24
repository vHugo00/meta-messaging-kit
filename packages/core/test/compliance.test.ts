import { describe, expect, it } from 'vitest'
import {
  buildDataDeletionResponse,
  createSignedRequest,
  generateConfirmationCode,
  parseSignedRequest,
  signedRequestFromForm,
} from '../src/compliance.js'
import { base64UrlEncode, hmacSha256, utf8 } from '../src/internal/bytes.js'
import { APP_SECRET } from './helpers.js'

const issuedAt = 1767268800

async function sign(content: string, secret = APP_SECRET): Promise<string> {
  const payload = base64UrlEncode(utf8(content))
  return `${base64UrlEncode(await hmacSha256(secret, payload))}.${payload}`
}

describe('parseSignedRequest', () => {
  it('verifies and decodes a deauthorize or data deletion callback', async () => {
    const signedRequest = await createSignedRequest(
      { user_id: '500000000000001', issued_at: issuedAt },
      APP_SECRET,
    )
    const result = await parseSignedRequest({ signedRequest, appSecret: APP_SECRET })
    expect(result).toEqual({
      ok: true,
      payload: {
        userId: '500000000000001',
        algorithm: 'HMAC-SHA256',
        issuedAt: issuedAt * 1000,
        data: { algorithm: 'HMAC-SHA256', user_id: '500000000000001', issued_at: issuedAt },
      },
    })
  })

  it('refuses a payload signed with another secret or changed after signing', async () => {
    const signedRequest = await createSignedRequest({ user_id: '1' }, 'another-secret')
    expect(await parseSignedRequest({ signedRequest, appSecret: APP_SECRET })).toEqual({
      ok: false,
      reason: 'bad_signature',
    })
    const good = await createSignedRequest({ user_id: '1' }, APP_SECRET)
    const [signature] = good.split('.') as [string]
    const swapped = `${signature}.${base64UrlEncode(utf8(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: '2' })))}`
    expect(await parseSignedRequest({ signedRequest: swapped, appSecret: APP_SECRET })).toEqual({
      ok: false,
      reason: 'bad_signature',
    })
  })

  it.each([
    [undefined, 'missing'],
    [null, 'missing'],
    ['', 'missing'],
    ['onlyonepart', 'malformed'],
    ['a.b.c', 'malformed'],
    ['.payload', 'malformed'],
    ['sig!.payload', 'malformed'],
    ['sig.pay!load', 'malformed'],
  ] as const)('reports %j as %s', async (signedRequest, reason) => {
    expect(await parseSignedRequest({ signedRequest, appSecret: APP_SECRET })).toEqual({
      ok: false,
      reason,
    })
  })

  it('refuses signed content that is not a JSON object or uses another algorithm', async () => {
    expect(
      await parseSignedRequest({ signedRequest: await sign('not json'), appSecret: APP_SECRET }),
    ).toEqual({ ok: false, reason: 'malformed' })
    expect(
      await parseSignedRequest({ signedRequest: await sign('[1,2]'), appSecret: APP_SECRET }),
    ).toEqual({ ok: false, reason: 'malformed' })
    expect(
      await parseSignedRequest({
        signedRequest: await sign('{"algorithm":"none","user_id":"1"}'),
        appSecret: APP_SECRET,
      }),
    ).toEqual({
      ok: false,
      reason: 'unsupported_algorithm',
    })
    expect(
      await parseSignedRequest({
        signedRequest: await sign('{"user_id":"1"}'),
        appSecret: APP_SECRET,
      }),
    ).toEqual({
      ok: false,
      reason: 'unsupported_algorithm',
    })
  })

  it('applies the optional age limit', async () => {
    const signedRequest = await createSignedRequest(
      { user_id: '1', issued_at: issuedAt },
      APP_SECRET,
    )
    const now = issuedAt * 1000 + 10 * 60_000
    expect(
      (await parseSignedRequest({ signedRequest, appSecret: APP_SECRET, maxAgeSeconds: 900, now }))
        .ok,
    ).toBe(true)
    expect(
      await parseSignedRequest({ signedRequest, appSecret: APP_SECRET, maxAgeSeconds: 300, now }),
    ).toEqual({ ok: false, reason: 'expired' })
    const undated = await createSignedRequest({ user_id: '1' }, APP_SECRET)
    expect(
      await parseSignedRequest({
        signedRequest: undated,
        appSecret: APP_SECRET,
        maxAgeSeconds: 300,
      }),
    ).toEqual({ ok: false, reason: 'expired' })
    const parsed = await parseSignedRequest({ signedRequest: undated, appSecret: APP_SECRET })
    expect(parsed.ok && parsed.payload.issuedAt).toBeNull()
  })

  it('throws without the app secret', async () => {
    await expect(parseSignedRequest({ signedRequest: 'a.b', appSecret: '' })).rejects.toThrow(
      TypeError,
    )
  })
})

describe('callback helpers', () => {
  it('reads signed_request from a form body in any shape', () => {
    expect(signedRequestFromForm('signed_request=abc.def&other=1')).toBe('abc.def')
    expect(signedRequestFromForm(new URLSearchParams({ signed_request: 'abc.def' }))).toBe(
      'abc.def',
    )
    expect(signedRequestFromForm({ signed_request: 'abc.def' })).toBe('abc.def')
    expect(signedRequestFromForm('other=1')).toBeNull()
    expect(signedRequestFromForm({})).toBeNull()
  })

  it('builds the data deletion answer Meta expects', () => {
    const code = generateConfirmationCode()
    expect(code).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(generateConfirmationCode()).not.toBe(code)
    expect(
      buildDataDeletionResponse({
        statusUrl: `https://app.example.com/deletion?code=${code}`,
        confirmationCode: code,
      }),
    ).toEqual({
      url: `https://app.example.com/deletion?code=${code}`,
      confirmation_code: code,
    })
  })

  it('refuses a status URL that is relative or not https, and an empty code', () => {
    expect(() =>
      buildDataDeletionResponse({ statusUrl: '/deletion', confirmationCode: 'c' }),
    ).toThrow(TypeError)
    expect(() =>
      buildDataDeletionResponse({ statusUrl: 'http://app.example.com/d', confirmationCode: 'c' }),
    ).toThrow(TypeError)
    expect(() =>
      buildDataDeletionResponse({ statusUrl: 'https://app.example.com/d', confirmationCode: ' ' }),
    ).toThrow(TypeError)
  })
})
