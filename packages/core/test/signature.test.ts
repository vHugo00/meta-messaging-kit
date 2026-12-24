import { describe, expect, it } from 'vitest'
import { signPayload, verifySignature, verifySubscription } from '../src/signature.js'
import { APP_SECRET } from './helpers.js'

const body = new TextEncoder().encode('{"object":"whatsapp_business_account","entry":[]}')

describe('verifySignature', () => {
  it('accepts the signature Meta would send', async () => {
    const header = await signPayload(body, APP_SECRET)
    expect(header).toMatch(/^sha256=[0-9a-f]{64}$/)
    expect(
      await verifySignature({ rawBody: body, signatureHeader: header, appSecret: APP_SECRET }),
    ).toEqual({ valid: true })
  })

  it('accepts ArrayBuffer and string bodies', async () => {
    const header = await signPayload(body, APP_SECRET)
    const copy = body.buffer.slice(
      body.byteOffset,
      body.byteOffset + body.byteLength,
    ) as ArrayBuffer
    expect(
      (await verifySignature({ rawBody: copy, signatureHeader: header, appSecret: APP_SECRET }))
        .valid,
    ).toBe(true)
    const asText = new TextDecoder().decode(body)
    expect(
      (
        await verifySignature({
          rawBody: asText,
          signatureHeader: ` ${header} `,
          appSecret: APP_SECRET,
        })
      ).valid,
    ).toBe(true)
  })

  it.each([undefined, null, '', '   '])('reports a missing header (%j)', async (header) => {
    expect(
      await verifySignature({ rawBody: body, signatureHeader: header, appSecret: APP_SECRET }),
    ).toEqual({
      valid: false,
      reason: 'missing_header',
    })
  })

  it('refuses another prefix', async () => {
    const header = (await signPayload(body, APP_SECRET)).replace('sha256=', 'sha1=')
    expect(
      await verifySignature({ rawBody: body, signatureHeader: header, appSecret: APP_SECRET }),
    ).toEqual({
      valid: false,
      reason: 'malformed_header',
    })
  })

  it('refuses a digest with the wrong length or non hex characters', async () => {
    const header = await signPayload(body, APP_SECRET)
    for (const bad of [header.slice(0, -2), `${header}00`, `sha256=${'z'.repeat(64)}`, 'sha256=']) {
      expect(
        await verifySignature({ rawBody: body, signatureHeader: bad, appSecret: APP_SECRET }),
      ).toEqual({
        valid: false,
        reason: 'malformed_header',
      })
    }
  })

  it('refuses a tampered body and a wrong secret', async () => {
    const header = await signPayload(body, APP_SECRET)
    const tampered = new Uint8Array(body)
    tampered[10] = (tampered[10] as number) ^ 1
    expect(
      await verifySignature({ rawBody: tampered, signatureHeader: header, appSecret: APP_SECRET }),
    ).toEqual({
      valid: false,
      reason: 'mismatch',
    })
    expect(
      (
        await verifySignature({
          rawBody: body,
          signatureHeader: header,
          appSecret: 'another-secret',
        })
      ).valid,
    ).toBe(false)
  })

  it('signs the raw bytes, so a body that is not valid UTF-8 still verifies', async () => {
    const raw = new Uint8Array([
      0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0xc3, 0x28, 0x22, 0x7d,
    ])
    const header = await signPayload(raw, APP_SECRET)
    expect(
      (await verifySignature({ rawBody: raw, signatureHeader: header, appSecret: APP_SECRET }))
        .valid,
    ).toBe(true)
    // Decoding and encoding again replaces the invalid bytes, which is why text bodies are unsafe.
    const decoded = new TextDecoder().decode(raw)
    expect(
      (await verifySignature({ rawBody: decoded, signatureHeader: header, appSecret: APP_SECRET }))
        .valid,
    ).toBe(false)
  })

  it('throws when the app secret is not configured', async () => {
    await expect(
      verifySignature({ rawBody: body, signatureHeader: 'sha256=00', appSecret: '' }),
    ).rejects.toThrow(TypeError)
  })
})

describe('verifySubscription', () => {
  const verifyToken = 'verify-token-placeholder'
  const good = {
    'hub.mode': 'subscribe',
    'hub.verify_token': verifyToken,
    'hub.challenge': '1158201444',
  }

  it('returns the challenge for flat, nested and URLSearchParams queries', async () => {
    expect(await verifySubscription({ query: good, verifyToken })).toEqual({
      ok: true,
      challenge: '1158201444',
    })
    const nested = { hub: { mode: 'subscribe', verify_token: verifyToken, challenge: 1158201444 } }
    expect(await verifySubscription({ query: nested, verifyToken })).toEqual({
      ok: true,
      challenge: '1158201444',
    })
    const params = new URLSearchParams(good)
    expect(await verifySubscription({ query: params, verifyToken })).toEqual({
      ok: true,
      challenge: '1158201444',
    })
  })

  it('refuses a wrong mode, a wrong token and a missing challenge', async () => {
    expect(
      await verifySubscription({ query: { ...good, 'hub.mode': 'unsubscribe' }, verifyToken }),
    ).toEqual({
      ok: false,
      reason: 'wrong_mode',
    })
    expect(
      await verifySubscription({ query: { ...good, 'hub.verify_token': 'guess' }, verifyToken }),
    ).toEqual({
      ok: false,
      reason: 'token_mismatch',
    })
    expect(await verifySubscription({ query: { 'hub.mode': 'subscribe' }, verifyToken })).toEqual({
      ok: false,
      reason: 'token_mismatch',
    })
    const { 'hub.challenge': _dropped, ...withoutChallenge } = good
    expect(await verifySubscription({ query: withoutChallenge, verifyToken })).toEqual({
      ok: false,
      reason: 'missing_challenge',
    })
  })

  it('never echoes the received token in the result', async () => {
    const result = await verifySubscription({
      query: { ...good, 'hub.verify_token': 'attacker-guess' },
      verifyToken,
    })
    expect(JSON.stringify(result)).not.toContain('attacker-guess')
  })

  it('throws when the verify token is not configured', async () => {
    await expect(verifySubscription({ query: good, verifyToken: '' })).rejects.toThrow(TypeError)
  })
})
