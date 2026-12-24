import { parseSignupMessage, type SignupSessionEvent } from './embeddedSignup.ts'
import type { FacebookSdk } from './fbSdk.ts'

export type SignupOutcome =
  | { kind: 'finished'; code: string; wabaId: string; phoneNumberId: string | null }
  | {
      kind: 'failed'
      code: 'signup_cancelled' | 'signup_closed_early' | 'signup_error' | 'signup_incomplete'
    }
  | { kind: 'abandoned' }

// The ids and the code come through different channels and in either order.
const SESSION_WAIT_MS = 3000

/** `phone`: the number stays in the WhatsApp Business app too. `api`: it is used only here. */
export type NumberHome = 'phone' | 'api'

// No `version` means v4. See docs/08 for v5.
const EXTRAS: Record<NumberHome, Record<string, unknown>> = {
  phone: {
    setup: {},
    featureType: 'whatsapp_business_app_onboarding',
    sessionInfoVersion: '3',
  },
  api: { setup: {} },
}

/**
 * Opens WhatsApp Embedded Signup and waits for its two answers: the code, from the `FB.login`
 * callback, and the ids of what the person chose, from a `message` event.
 *
 * Call it straight from the click, with nothing awaited before it, or the browser blocks the
 * popup. The SDK does not report a blocked popup: the callback just never runs. That is what
 * `signal` is for, so the person always has a way out.
 */
export function runEmbeddedSignup(
  sdk: FacebookSdk,
  configId: string,
  signal: AbortSignal,
  home: NumberHome = 'api',
): Promise<SignupOutcome> {
  return new Promise((resolve) => {
    let info: SignupSessionEvent | null = null
    let code: string | null | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    const end = (outcome: SignupOutcome) => {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      signal.removeEventListener('abort', onAbort)
      resolve(outcome)
    }
    const onAbort = () => end({ kind: 'abandoned' })
    const onMessage = (event: Event) => {
      const { origin, data } = event as MessageEvent
      info = parseSignupMessage(origin, data) ?? info
      settle()
    }
    const settle = () => {
      if (code === undefined) return
      if (info?.kind === 'error') return end({ kind: 'failed', code: 'signup_error' })
      if (info?.kind === 'cancelled') return end({ kind: 'failed', code: 'signup_cancelled' })
      if (code === null) {
        // Closing the window on the last screen counts as finished for Meta, which sends the
        // ids but never the code. Without the code there is no token.
        const early = info?.kind === 'finished'
        return end({ kind: 'failed', code: early ? 'signup_closed_early' : 'signup_cancelled' })
      }
      if (info?.kind === 'finished') {
        end({ kind: 'finished', code, wabaId: info.wabaId, phoneNumberId: info.phoneNumberId })
      }
    }

    window.addEventListener('message', onMessage)
    signal.addEventListener('abort', onAbort)
    // FB.login refuses an async function as its callback, so this one stays synchronous.
    sdk.login(
      (response) => {
        // Valid for five minutes and only once: it goes to the server right away.
        code = response.authResponse?.code ?? null
        timer = setTimeout(
          () => end({ kind: 'failed', code: 'signup_incomplete' }),
          SESSION_WAIT_MS,
        )
        settle()
      },
      {
        config_id: configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: EXTRAS[home],
      },
    )
  })
}
