import { describe, expect, it } from 'vitest'
import { isFacebookOrigin, parseSignupMessage } from '../src/lib/embeddedSignup.ts'

const FACEBOOK = 'https://www.facebook.com'

const finish = {
  type: 'WA_EMBEDDED_SIGNUP',
  event: 'FINISH',
  data: {
    phone_number_id: '200000000000001',
    waba_id: '300000000000001',
    business_id: '400000000000001',
  },
  version: 3,
}

describe('isFacebookOrigin', () => {
  it('accepts facebook.com and its subdomains over https', () => {
    for (const origin of [
      'https://www.facebook.com',
      'https://web.facebook.com',
      'https://business.facebook.com',
      'https://facebook.com',
    ]) {
      expect(isFacebookOrigin(origin)).toBe(true)
    }
  })

  it('refuses everything else', () => {
    for (const origin of [
      'http://www.facebook.com',
      'https://facebook.com.example.com',
      'https://notfacebook.com',
      'https://evilfacebook.com',
      'https://www.facebook.com.evil.example',
      'https://example.com/?next=https://www.facebook.com',
      'https://www.facebook.com@example.com',
      'https://localhost:5173',
      'null',
      '',
      'facebook.com',
    ]) {
      expect(isFacebookOrigin(origin)).toBe(false)
    }
  })
})

describe('parseSignupMessage', () => {
  it('reads the ids of a finished signup, sent as a JSON string', () => {
    expect(parseSignupMessage(FACEBOOK, JSON.stringify(finish))).toEqual({
      kind: 'finished',
      wabaId: '300000000000001',
      phoneNumberId: '200000000000001',
      businessId: '400000000000001',
      event: 'FINISH',
    })
  })

  it('also reads an object, in case the browser already parsed it', () => {
    expect(parseSignupMessage('https://web.facebook.com', finish)?.kind).toBe('finished')
  })

  it('ignores the same message coming from any other origin', () => {
    const data = JSON.stringify(finish)
    expect(parseSignupMessage('https://example.com', data)).toBeNull()
    expect(parseSignupMessage('https://facebook.com.example.com', data)).toBeNull()
    expect(parseSignupMessage('http://www.facebook.com', data)).toBeNull()
    expect(parseSignupMessage('', data)).toBeNull()
  })

  it('accepts a finish without a phone number (WABA only and Business app onboarding)', () => {
    for (const event of ['FINISH_ONLY_WABA', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING']) {
      const parsed = parseSignupMessage(FACEBOOK, {
        ...finish,
        event,
        data: { waba_id: '300000000000001' },
      })
      expect(parsed).toEqual({
        kind: 'finished',
        wabaId: '300000000000001',
        phoneNumberId: null,
        businessId: null,
        event,
      })
    }
  })

  it('refuses a finish without a usable WABA id', () => {
    for (const waba_id of [undefined, '', '../me', 'abc', {}, '1'.repeat(40)]) {
      const data = { ...finish, data: { ...finish.data, waba_id } }
      expect(parseSignupMessage(FACEBOOK, data)).toBeNull()
    }
  })

  it('drops a phone number id that is not an id instead of passing it on', () => {
    const data = { ...finish, data: { ...finish.data, phone_number_id: '1/../2' } }
    expect(parseSignupMessage(FACEBOOK, data)).toMatchObject({
      kind: 'finished',
      phoneNumberId: null,
    })
  })

  it('reports where the person cancelled', () => {
    const data = {
      type: 'WA_EMBEDDED_SIGNUP',
      event: 'CANCEL',
      data: { current_step: 'PHONE_NUMBER_SETUP' },
    }
    expect(parseSignupMessage(FACEBOOK, JSON.stringify(data))).toEqual({
      kind: 'cancelled',
      currentStep: 'PHONE_NUMBER_SETUP',
    })
  })

  it('reports an error, whether it comes as CANCEL with an error or as ERROR', () => {
    // `error_code` is the documented field. `error_id` is what earlier versions sent.
    for (const field of ['error_code', 'error_id']) {
      const details = { error_message: 'Something failed', [field]: '524126', session_id: 'abc' }
      for (const event of ['CANCEL', 'ERROR']) {
        expect(
          parseSignupMessage(FACEBOOK, { type: 'WA_EMBEDDED_SIGNUP', event, data: details }),
        ).toEqual({ kind: 'error', errorCode: '524126', message: 'Something failed' })
      }
    }
  })

  it('reads an error whose code is a number, or that has no code at all', () => {
    const error = (data: unknown) =>
      parseSignupMessage(FACEBOOK, { type: 'WA_EMBEDDED_SIGNUP', event: 'ERROR', data })
    expect(error({ error_code: 524126 })).toMatchObject({ kind: 'error', errorCode: '524126' })
    expect(error({})).toEqual({ kind: 'error', errorCode: null, message: null })
  })

  it('ignores the other messages the SDK posts to the window', () => {
    for (const data of [
      'cb=f1234&domain=example.com',
      '',
      'null',
      '[]',
      '{"type":"OTHER","event":"FINISH"}',
      '{"type":"WA_EMBEDDED_SIGNUP"}',
      '{"type":"WA_EMBEDDED_SIGNUP","event":"SOMETHING_NEW","data":{}}',
      null,
      undefined,
      42,
    ]) {
      expect(parseSignupMessage(FACEBOOK, data)).toBeNull()
    }
  })

  it('never throws on hostile input', () => {
    const cyclic: Record<string, unknown> = { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH' }
    cyclic.data = cyclic
    expect(() => parseSignupMessage(FACEBOOK, cyclic)).not.toThrow()
    expect(() => parseSignupMessage(FACEBOOK, '{"type":')).not.toThrow()
  })
})
