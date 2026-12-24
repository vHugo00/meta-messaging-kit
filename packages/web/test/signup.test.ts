import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FacebookLoginResponse, FacebookSdk } from '../src/lib/fbSdk.ts'
import { runEmbeddedSignup } from '../src/lib/signup.ts'

const FINISH = {
  type: 'WA_EMBEDDED_SIGNUP',
  event: 'FINISH',
  data: {
    phone_number_id: '200000000000001',
    waba_id: '300000000000001',
    business_id: '400000000000001',
  },
}

let browserWindow: EventTarget
let answer: ((response: FacebookLoginResponse) => void) | null
let sdk: FacebookSdk & { login: ReturnType<typeof vi.fn> }

function post(data: unknown, origin = 'https://www.facebook.com') {
  browserWindow.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data), origin }))
}

beforeEach(() => {
  vi.useFakeTimers()
  browserWindow = new EventTarget()
  vi.stubGlobal('window', browserWindow)
  answer = null
  sdk = {
    init: vi.fn(),
    login: vi.fn((callback) => {
      answer = callback
    }),
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('runEmbeddedSignup', () => {
  it('opens the window before returning, while the click still allows a popup', () => {
    void runEmbeddedSignup(sdk, '500', new AbortController().signal)
    expect(sdk.login).toHaveBeenCalledTimes(1)
  })

  it('asks for a code with the v4 parameters', () => {
    void runEmbeddedSignup(sdk, '500', new AbortController().signal)
    expect(sdk.login.mock.calls[0]?.[1]).toEqual({
      config_id: '500',
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {} },
    })
  })

  it('offers the WhatsApp Business app flow only when asked to', () => {
    void runEmbeddedSignup(sdk, '500', new AbortController().signal, 'phone')
    expect(sdk.login.mock.calls[0]?.[1]).toMatchObject({
      extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding' },
    })
  })

  it('takes the answer of that flow, which names no number', async () => {
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal, 'phone')
    post({
      type: 'WA_EMBEDDED_SIGNUP',
      event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
      data: { waba_id: '300000000000001' },
    })
    answer?.({ authResponse: { code: 'the-code' } })
    await expect(outcome).resolves.toMatchObject({ kind: 'finished', phoneNumberId: null })
  })

  it('joins the code and the ids whichever comes first', async () => {
    const expected = {
      kind: 'finished',
      code: 'the-code',
      wabaId: '300000000000001',
      phoneNumberId: '200000000000001',
    }
    const idsFirst = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    post(FINISH)
    answer?.({ authResponse: { code: 'the-code' } })
    await expect(idsFirst).resolves.toEqual(expected)

    const codeFirst = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    answer?.({ authResponse: { code: 'the-code' } })
    await vi.advanceTimersByTimeAsync(1000)
    post(FINISH)
    await expect(codeFirst).resolves.toEqual(expected)
  })

  it('does not wait forever for the ids', async () => {
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    answer?.({ authResponse: { code: 'the-code' } })
    await vi.advanceTimersByTimeAsync(3000)
    await expect(outcome).resolves.toEqual({ kind: 'failed', code: 'signup_incomplete' })
  })

  it('answers at once when the person closes the window', async () => {
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    answer?.({ status: 'unknown', authResponse: null })
    await expect(outcome).resolves.toEqual({ kind: 'failed', code: 'signup_cancelled' })
  })

  // For Meta this is a finished signup. For us it is not: without the code there is no token.
  it('tells a window closed on the last screen from a cancellation', async () => {
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    post(FINISH)
    answer?.({ status: 'unknown', authResponse: null })
    await expect(outcome).resolves.toEqual({ kind: 'failed', code: 'signup_closed_early' })
  })

  it('tells a failure inside the window from a cancellation', async () => {
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    post({ type: 'WA_EMBEDDED_SIGNUP', event: 'ERROR', data: { error_code: '2655111' } })
    answer?.({ authResponse: null })
    await expect(outcome).resolves.toEqual({ kind: 'failed', code: 'signup_error' })
  })

  it('believes a cancellation even with a code in hand', async () => {
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    post({ type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL', data: { current_step: 'PHONE' } })
    answer?.({ authResponse: { code: 'the-code' } })
    await expect(outcome).resolves.toEqual({ kind: 'failed', code: 'signup_cancelled' })
  })

  it('ignores ids that did not come from Facebook', async () => {
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    post(FINISH, 'https://facebook.com.example.com')
    answer?.({ authResponse: { code: 'the-code' } })
    await vi.advanceTimersByTimeAsync(3000)
    await expect(outcome).resolves.toEqual({ kind: 'failed', code: 'signup_incomplete' })
  })

  // With the popup blocked, the SDK never calls back.
  it('can be given up on, and then ignores whatever still arrives', async () => {
    const attempt = new AbortController()
    const outcome = runEmbeddedSignup(sdk, '500', attempt.signal)
    attempt.abort()
    await expect(outcome).resolves.toEqual({ kind: 'abandoned' })
    post(FINISH)
    answer?.({ authResponse: { code: 'the-code' } })
    await expect(outcome).resolves.toEqual({ kind: 'abandoned' })
  })

  it('stops listening once it is over', async () => {
    const removed = vi.spyOn(browserWindow, 'removeEventListener')
    const outcome = runEmbeddedSignup(sdk, '500', new AbortController().signal)
    answer?.({ authResponse: null })
    await outcome
    expect(removed).toHaveBeenCalledWith('message', expect.any(Function))
  })
})
