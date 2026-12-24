import { describe, expect, it } from 'vitest'
import { createGraphClient } from '../src/graph.js'
import {
  assessPhoneNumberHealth,
  completeEmbeddedSignup,
  decideRegistration,
  generatePin,
  getPhoneNumber,
  isAcceptablePin,
  listPhoneNumbers,
  pickSignupPhoneNumber,
  registerPhoneNumber,
  requestBusinessAppSync,
  requestVerificationCode,
  SignupError,
  setTwoStepPin,
  subscribeAppToWaba,
  unsubscribeAppFromWaba,
  verifyCode,
  type WabaPhoneNumber,
} from '../src/whatsapp/signup.js'
import {
  APP_ID,
  APP_SECRET,
  graphError,
  json,
  mockFetch,
  PHONE_NUMBER_ID,
  type RecordedCall,
  TOKEN,
  WABA_ID,
} from './helpers.js'

const OTHER_NUMBER_ID = '100000000000002'
const now = Date.UTC(2026, 0, 1, 12, 0, 0)

function number(id: string, extra: Partial<WabaPhoneNumber> = {}): WabaPhoneNumber {
  return {
    id,
    displayPhoneNumber: '+1 555-000-1111',
    verifiedName: 'Example Store',
    status: 'CONNECTED',
    qualityRating: 'GREEN',
    platformType: 'CLOUD_API',
    codeVerificationStatus: 'VERIFIED',
    lastOnboardedAt: null,
    raw: {},
    ...extra,
  }
}

describe('phone number health', () => {
  const available = {
    can_send_message: 'AVAILABLE',
    entities: [{ entity_type: 'PHONE_NUMBER', can_send_message: 'AVAILABLE' }],
  }

  it('is ok when Meta says the number can send', () => {
    expect(assessPhoneNumberHealth({ status: 'CONNECTED', health_status: available })).toEqual({
      state: 'ok',
      errorCodes: [],
      detail: null,
    })
  })

  it('spots a number Meta unlinked even while status says CONNECTED', () => {
    const response = {
      status: 'CONNECTED',
      health_status: {
        can_send_message: 'BLOCKED',
        entities: [
          {
            entity_type: 'PHONE_NUMBER',
            can_send_message: 'BLOCKED',
            errors: [
              { error_code: 141000, error_description: 'The phone number is not registered.' },
            ],
          },
        ],
      },
    }
    expect(assessPhoneNumberHealth(response)).toEqual({
      state: 'unregistered',
      errorCodes: [141000],
      detail: 'The phone number is not registered.',
    })
  })

  it('treats PENDING, DISCONNECTED and OFFLINE as unregistered, except in coexistence', () => {
    for (const status of ['PENDING', 'DISCONNECTED', 'OFFLINE', 'pending']) {
      expect(assessPhoneNumberHealth({ status })?.state).toBe('unregistered')
    }
    expect(
      assessPhoneNumberHealth(
        { status: 'PENDING', health_status: available },
        { coexistence: true },
      )?.state,
    ).toBe('ok')
    expect(assessPhoneNumberHealth({ status: 'FLAGGED', health_status: available })?.state).toBe(
      'ok',
    )
  })

  it('reports banned or restricted numbers and blocked sending with the cause', () => {
    expect(assessPhoneNumberHealth({ status: 'BANNED' })).toEqual({
      state: 'blocked',
      errorCodes: [],
      detail: null,
    })
    const payment = {
      status: 'CONNECTED',
      health_status: {
        can_send_message: 'BLOCKED',
        entities: [
          { entity_type: 'PHONE_NUMBER', can_send_message: 'AVAILABLE' },
          {
            entity_type: 'WABA',
            can_send_message: 'BLOCKED',
            errors: [{ error_code: 141006, error_description: 'Payment method missing' }],
          },
        ],
      },
    }
    expect(assessPhoneNumberHealth(payment)).toEqual({
      state: 'blocked',
      errorCodes: [141006],
      detail: 'Payment method missing',
    })
    expect(
      assessPhoneNumberHealth({ status: 'RESTRICTED', health_status: payment.health_status }),
    ).toMatchObject({ state: 'blocked', errorCodes: [141006] })
    expect(assessPhoneNumberHealth({ health_status: { can_send_message: 'BLOCKED' } })).toEqual({
      state: 'blocked',
      errorCodes: [],
      detail: null,
    })
  })

  it('tells everything that blocks messages at once, and nothing else', () => {
    const entity = (type: string, canSend: string, errorCode: number) => ({
      entity_type: type,
      can_send_message: canSend,
      errors: [{ error_code: errorCode, error_description: `Error ${errorCode}` }],
    })
    const health = {
      can_send_message: 'BLOCKED',
      entities: [
        // `errors` also comes with an entity that only cannot take calls.
        entity('BUSINESS', 'LIMITED', 138999),
        entity('WABA', 'BLOCKED', 141006),
        entity('PHONE_NUMBER', 'BLOCKED', 141000),
      ],
    }
    expect(assessPhoneNumberHealth({ status: 'CONNECTED', health_status: health })).toEqual({
      state: 'unregistered',
      errorCodes: [141006, 141000],
      detail: 'Error 141000',
    })
    const payment = { ...health, entities: health.entities.slice(0, 2) }
    expect(assessPhoneNumberHealth({ status: 'DISCONNECTED', health_status: payment })).toEqual({
      state: 'unregistered',
      errorCodes: [141006],
      detail: null,
    })
    expect(assessPhoneNumberHealth({ status: 'CONNECTED', health_status: payment })).toEqual({
      state: 'blocked',
      errorCodes: [141006],
      detail: 'Error 141006',
    })
  })

  it('ignores the calling errors every number without calling shows', () => {
    const response = {
      status: 'CONNECTED',
      health_status: {
        can_send_message: 'LIMITED',
        entities: [
          {
            entity_type: 'PHONE_NUMBER',
            can_send_message: 'LIMITED',
            errors: [{ error_code: 138024 }, { error_code: 138025 }],
            additional_info: ['Your display name has not been approved yet.'],
          },
        ],
      },
    }
    expect(assessPhoneNumberHealth(response)).toEqual({
      state: 'limited',
      errorCodes: [],
      detail: 'Your display name has not been approved yet.',
    })
  })

  it('believes the entities when only calls are blocked, whatever the overall status says', () => {
    const cannotTakeCalls = (type: string, canSend: string, errorCode: number) => ({
      entity_type: type,
      can_send_message: canSend,
      can_receive_call_sip: 'BLOCKED',
      errors: [{ error_code: errorCode, error_description: 'SIP is not enabled' }],
    })
    const health = (phone: string) => ({
      status: 'CONNECTED',
      health_status: {
        can_send_message: 'BLOCKED',
        entities: [
          cannotTakeCalls('PHONE_NUMBER', phone, 138024),
          { entity_type: 'WABA', can_send_message: 'AVAILABLE' },
          cannotTakeCalls('APP', 'AVAILABLE', 138025),
        ],
      },
    })
    expect(assessPhoneNumberHealth(health('AVAILABLE'))?.state).toBe('ok')
    expect(assessPhoneNumberHealth(health('LIMITED'))?.state).toBe('limited')
  })

  it('answers null when nothing is conclusive', () => {
    expect(assessPhoneNumberHealth(null)).toBeNull()
    expect(assessPhoneNumberHealth({})).toBeNull()
    expect(
      assessPhoneNumberHealth({ status: 'UNKNOWN', health_status: { entities: 'x' } }),
    ).toBeNull()
  })
})

describe('registration decisions and PIN', () => {
  it('never registers a number that lives in the phone app', () => {
    expect(decideRegistration({ status: 'PENDING', isOnBusinessApp: true, health: null })).toBe(
      'skip_coexistence',
    )
  })

  it('skips a connected number unless its health says it was unlinked', () => {
    expect(
      decideRegistration({
        status: 'CONNECTED',
        isOnBusinessApp: false,
        health: { state: 'ok', errorCodes: [], detail: null },
      }),
    ).toBe('skip_connected')
    expect(
      decideRegistration({
        status: 'CONNECTED',
        isOnBusinessApp: false,
        health: { state: 'unregistered', errorCodes: [141000], detail: null },
      }),
    ).toBe('register')
    expect(decideRegistration({ status: 'PENDING', isOnBusinessApp: false, health: null })).toBe(
      'register',
    )
    expect(decideRegistration({ status: null, isOnBusinessApp: false, health: null })).toBe(
      'register',
    )
  })

  it('refuses PINs Meta would refuse', () => {
    for (const pin of ['111111', '123456', '654321', '890123', '12345', '1234567', '12a456'])
      expect(isAcceptablePin(pin)).toBe(false)
    expect(isAcceptablePin('407182')).toBe(true)
  })

  it('generates acceptable six digit PINs', () => {
    const pins = new Set(Array.from({ length: 30 }, () => generatePin()))
    for (const pin of pins) expect(isAcceptablePin(pin)).toBe(true)
    expect(pins.size).toBeGreaterThan(20)
  })
})

describe('picking the number of a signup', () => {
  it('uses the id from the popup when it belongs to the account', () => {
    const numbers = [number(PHONE_NUMBER_ID), number(OTHER_NUMBER_ID)]
    expect(pickSignupPhoneNumber(numbers, OTHER_NUMBER_ID)?.id).toBe(OTHER_NUMBER_ID)
    expect(pickSignupPhoneNumber(numbers, '100000000000009')).toBeNull()
  })

  it('without an id takes the only number, or the only one onboarded in the last 15 minutes', () => {
    expect(pickSignupPhoneNumber([number(PHONE_NUMBER_ID)], null)?.id).toBe(PHONE_NUMBER_ID)
    const numbers = [
      number(PHONE_NUMBER_ID, { lastOnboardedAt: now - 5 * 60_000 }),
      number(OTHER_NUMBER_ID, { lastOnboardedAt: now - 3 * 3_600_000 }),
    ]
    expect(pickSignupPhoneNumber(numbers, undefined, now)?.id).toBe(PHONE_NUMBER_ID)
    const both = numbers.map((n) => ({ ...n, lastOnboardedAt: now - 60_000 }))
    expect(pickSignupPhoneNumber(both, undefined, now)).toBeNull()
    expect(pickSignupPhoneNumber([], undefined, now)).toBeNull()
    expect(pickSignupPhoneNumber([number('1'), number('2')])).toBeNull()
  })
})

describe('Graph calls', () => {
  it('lists the numbers of an account', async () => {
    const { fetch, calls } = mockFetch([
      json({
        data: [
          {
            id: PHONE_NUMBER_ID,
            display_phone_number: '+1 555-000-1111',
            verified_name: 'Example Store',
            status: 'CONNECTED',
            last_onboarded_time: '2026-01-01T11:55:00+0000',
          },
          { id: OTHER_NUMBER_ID, last_onboarded_time: 1767268800 },
          { display_phone_number: 'no id' },
        ],
      }),
    ])
    const numbers = await listPhoneNumbers(
      createGraphClient({ accessToken: TOKEN, fetch }),
      WABA_ID,
    )
    expect(numbers.map((n) => n.id)).toEqual([PHONE_NUMBER_ID, OTHER_NUMBER_ID])
    expect(numbers[0]?.lastOnboardedAt).toBe(Date.UTC(2026, 0, 1, 11, 55, 0))
    expect(numbers[1]?.lastOnboardedAt).toBe(1767268800000)
    expect(calls[0]?.url.pathname).toBe(`/v25.0/${WABA_ID}/phone_numbers`)
  })

  it('subscribes, registers, sets the PIN, requests and verifies codes, asks for history', async () => {
    const { fetch, calls } = mockFetch(() => json({ success: true }))
    const client = createGraphClient({ accessToken: TOKEN, fetch })
    await subscribeAppToWaba(client, WABA_ID)
    await unsubscribeAppFromWaba(client, WABA_ID)
    await registerPhoneNumber(client, PHONE_NUMBER_ID, '407182')
    await setTwoStepPin(client, PHONE_NUMBER_ID, '407182')
    await requestVerificationCode(client, PHONE_NUMBER_ID)
    await requestVerificationCode(client, PHONE_NUMBER_ID, { method: 'VOICE', language: 'en_US' })
    await verifyCode(client, PHONE_NUMBER_ID, '123-456')
    await requestBusinessAppSync(client, PHONE_NUMBER_ID, 'history')
    expect(calls.map((c) => `${c.method} ${c.url.pathname.replace('/v25.0/', '')}`)).toEqual([
      `POST ${WABA_ID}/subscribed_apps`,
      `DELETE ${WABA_ID}/subscribed_apps`,
      `POST ${PHONE_NUMBER_ID}/register`,
      `POST ${PHONE_NUMBER_ID}`,
      `POST ${PHONE_NUMBER_ID}/request_code`,
      `POST ${PHONE_NUMBER_ID}/request_code`,
      `POST ${PHONE_NUMBER_ID}/verify_code`,
      `POST ${PHONE_NUMBER_ID}/smb_app_data`,
    ])
    expect(calls[2]?.body).toEqual({ messaging_product: 'whatsapp', pin: '407182' })
    expect(calls[3]?.body).toEqual({ pin: '407182' })
    expect(calls[4]?.body).toEqual({ code_method: 'SMS', language: 'pt_BR' })
    expect(calls[5]?.body).toEqual({ code_method: 'VOICE', language: 'en_US' })
    expect(calls[6]?.body).toEqual({ code: '123456' })
    expect(calls[7]?.body).toEqual({ messaging_product: 'whatsapp', sync_type: 'history' })
    await expect(registerPhoneNumber(client, PHONE_NUMBER_ID, '12')).rejects.toThrow(TypeError)
    await expect(setTwoStepPin(client, PHONE_NUMBER_ID, 'abcdef')).rejects.toThrow(TypeError)
  })

  it('does not take a 200 for a yes when Meta answers success false', async () => {
    const { fetch } = mockFetch(() => json({ success: false }))
    const client = createGraphClient({ accessToken: TOKEN, fetch })
    for (const call of [
      subscribeAppToWaba(client, WABA_ID),
      unsubscribeAppFromWaba(client, WABA_ID),
      registerPhoneNumber(client, PHONE_NUMBER_ID, '407182'),
      setTwoStepPin(client, PHONE_NUMBER_ID, '407182'),
    ]) {
      await expect(call).rejects.toMatchObject({ name: 'GraphApiError', status: 200, code: null })
    }
  })

  it('reads the details and the coexistence flag of a number', async () => {
    const { fetch } = mockFetch([
      json({
        id: PHONE_NUMBER_ID,
        status: 'CONNECTED',
        platform_type: 'CLOUD_API',
        is_on_biz_app: true,
        health_status: { can_send_message: 'AVAILABLE' },
      }),
    ])
    const details = await getPhoneNumber(
      createGraphClient({ accessToken: TOKEN, fetch }),
      PHONE_NUMBER_ID,
    )
    expect(details).toMatchObject({
      id: PHONE_NUMBER_ID,
      status: 'CONNECTED',
      platformType: 'CLOUD_API',
      isOnBusinessApp: true,
      health: { state: 'ok' },
    })
  })
})

describe('completeEmbeddedSignup', () => {
  const tokenAnswer = () => json({ access_token: TOKEN, token_type: 'bearer' })
  const debugAnswer = () =>
    json({
      data: { app_id: APP_ID, is_valid: true, expires_at: 1767268800, user_id: '700000000000001' },
    })
  const numbers = (list: unknown[]) => json({ data: list })
  const route = (handlers: Record<string, (call: RecordedCall) => Response>) =>
    mockFetch((call) => {
      const path = call.url.pathname.replace('/v25.0/', '')
      const handler = handlers[`${call.method} ${path}`]
      if (!handler) throw new Error(`unexpected call ${call.method} ${path}`)
      return handler(call)
    })
  const input = {
    appId: APP_ID,
    appSecret: APP_SECRET,
    code: 'POPUP_CODE',
    wabaId: WABA_ID,
    phoneNumberId: PHONE_NUMBER_ID,
    now,
  }

  it('exchanges the code without redirect_uri, checks the number, subscribes and registers', async () => {
    const { fetch, calls } = route({
      'GET oauth/access_token': tokenAnswer,
      [`GET ${WABA_ID}/phone_numbers`]: () =>
        numbers([
          {
            id: PHONE_NUMBER_ID,
            display_phone_number: '+1 555-000-1111',
            verified_name: 'Example Store',
          },
        ]),
      [`POST ${WABA_ID}/subscribed_apps`]: () => json({ success: true }),
      [`GET ${PHONE_NUMBER_ID}`]: () =>
        json({ id: PHONE_NUMBER_ID, status: 'PENDING', platform_type: 'NOT_APPLICABLE' }),
      [`POST ${PHONE_NUMBER_ID}/register`]: () => json({ success: true }),
      'GET debug_token': debugAnswer,
    })
    const result = await completeEmbeddedSignup({ ...input, fetch })
    expect(result).toMatchObject({
      accessToken: TOKEN,
      wabaId: WABA_ID,
      phoneNumberId: PHONE_NUMBER_ID,
      displayPhoneNumber: '15550001111',
      verifiedName: 'Example Store',
      coexistence: false,
      registration: 'register',
      historyRequested: false,
    })
    expect(result.tokenExpiresAt?.toISOString()).toBe('2026-01-01T12:00:00.000Z')
    expect(result.tokenInfo).toMatchObject({ isValid: true, userId: '700000000000001' })
    expect(result.pin).toMatch(/^\d{6}$/)
    expect(calls[0]?.url.searchParams.has('redirect_uri')).toBe(false)
    expect(calls[0]?.url.searchParams.get('code')).toBe('POPUP_CODE')
    expect(calls[1]?.headers.authorization).toBe(`Bearer ${TOKEN}`)
    const register = calls.find((c) => c.url.pathname.endsWith('/register'))
    expect(register?.body).toEqual({ messaging_product: 'whatsapp', pin: result.pin })
  })

  it('never registers a coexistence number and can ask for contacts and history', async () => {
    const { fetch, calls } = route({
      'GET oauth/access_token': tokenAnswer,
      [`GET ${WABA_ID}/phone_numbers`]: () =>
        numbers([
          { id: PHONE_NUMBER_ID, last_onboarded_time: new Date(now - 60_000).toISOString() },
          { id: OTHER_NUMBER_ID },
        ]),
      [`POST ${WABA_ID}/subscribed_apps`]: () => json({ success: true }),
      [`GET ${PHONE_NUMBER_ID}`]: () =>
        json({ id: PHONE_NUMBER_ID, status: 'CONNECTED', is_on_biz_app: true }),
      [`POST ${PHONE_NUMBER_ID}/smb_app_data`]: () => json({ success: true }),
      'GET debug_token': () => graphError(2, {}, 500),
    })
    const result = await completeEmbeddedSignup({
      ...input,
      phoneNumberId: null,
      requestHistory: true,
      fetch,
    })
    expect(result).toMatchObject({
      coexistence: true,
      registration: 'skip_coexistence',
      pin: null,
      historyRequested: true,
      tokenExpiresAt: null,
      // debug_token failed. The caller has to know, or it would read "never expires" here.
      tokenInfo: null,
    })
    expect(calls.some((c) => c.url.pathname.endsWith('/register'))).toBe(false)
    const syncs = calls
      .filter((c) => c.url.pathname.endsWith('/smb_app_data'))
      .map((c) => (c.body as { sync_type: string }).sync_type)
    expect(syncs).toEqual(['smb_app_state_sync', 'history'])
  })

  it('keeps the expiry of the code exchange when debug_token fails', async () => {
    const { fetch } = route({
      'GET oauth/access_token': () => json({ access_token: TOKEN, expires_in: 5_184_000 }),
      [`GET ${WABA_ID}/phone_numbers`]: () => numbers([{ id: PHONE_NUMBER_ID }]),
      [`POST ${WABA_ID}/subscribed_apps`]: () => json({ success: true }),
      [`GET ${PHONE_NUMBER_ID}`]: () => json({ id: PHONE_NUMBER_ID, status: 'CONNECTED' }),
      'GET debug_token': () => graphError(2, {}, 500),
    })
    const result = await completeEmbeddedSignup({ ...input, fetch })
    expect(result.tokenInfo).toBeNull()
    expect(result.tokenExpiresAt?.getTime()).toBe(now + 5_184_000_000)
  })

  it('stops when Meta does not confirm the webhook subscription', async () => {
    const { fetch, calls } = route({
      'GET oauth/access_token': tokenAnswer,
      [`GET ${WABA_ID}/phone_numbers`]: () => numbers([{ id: PHONE_NUMBER_ID }]),
      [`POST ${WABA_ID}/subscribed_apps`]: () => json({ success: false }),
    })
    await expect(completeEmbeddedSignup({ ...input, fetch })).rejects.toMatchObject({
      name: 'GraphApiError',
    })
    expect(calls.some((c) => c.url.pathname.endsWith('/register'))).toBe(false)
  })

  it('skips the registration of a connected number and sets the PIN the caller chose', async () => {
    const { fetch, calls } = route({
      'GET oauth/access_token': tokenAnswer,
      [`GET ${WABA_ID}/phone_numbers`]: () => numbers([{ id: PHONE_NUMBER_ID }]),
      [`POST ${WABA_ID}/subscribed_apps`]: () => json({ success: true }),
      [`GET ${PHONE_NUMBER_ID}`]: () =>
        json({
          id: PHONE_NUMBER_ID,
          status: 'CONNECTED',
          health_status: { can_send_message: 'AVAILABLE' },
        }),
      [`POST ${PHONE_NUMBER_ID}`]: () => json({ success: true }),
      'GET debug_token': debugAnswer,
    })
    const result = await completeEmbeddedSignup({ ...input, pin: '407182', fetch })
    expect(result).toMatchObject({ registration: 'skip_connected', pin: '407182' })
    expect(
      calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith(PHONE_NUMBER_ID))?.body,
    ).toEqual({ pin: '407182' })
    const { fetch: second } = route({
      'GET oauth/access_token': tokenAnswer,
      [`GET ${WABA_ID}/phone_numbers`]: () => numbers([{ id: PHONE_NUMBER_ID }]),
      [`POST ${WABA_ID}/subscribed_apps`]: () => json({ success: true }),
      [`GET ${PHONE_NUMBER_ID}`]: () => json({ id: PHONE_NUMBER_ID, status: 'CONNECTED' }),
      'GET debug_token': debugAnswer,
    })
    expect((await completeEmbeddedSignup({ ...input, fetch: second })).pin).toBeNull()
  })

  it('refuses a number the token cannot see and an ambiguous coexistence signup', async () => {
    const handlers = {
      'GET oauth/access_token': tokenAnswer,
      [`GET ${WABA_ID}/phone_numbers`]: () =>
        numbers([{ id: OTHER_NUMBER_ID }, { id: '100000000000003' }]),
    }
    const first = await completeEmbeddedSignup({ ...input, fetch: route(handlers).fetch }).catch(
      (e) => e,
    )
    expect(first).toBeInstanceOf(SignupError)
    expect(first.reason).toBe('phone_number_not_in_account')
    const second = await completeEmbeddedSignup({
      ...input,
      phoneNumberId: undefined,
      fetch: route(handlers).fetch,
    }).catch((e) => e)
    expect(second.reason).toBe('ambiguous_phone_number')
  })

  it('validates the ids before calling Meta', async () => {
    const { fetch, calls } = mockFetch([])
    await expect(completeEmbeddedSignup({ ...input, wabaId: 'abc', fetch })).rejects.toThrow(
      TypeError,
    )
    await expect(completeEmbeddedSignup({ ...input, phoneNumberId: '1/2', fetch })).rejects.toThrow(
      TypeError,
    )
    expect(calls).toHaveLength(0)
  })
})
