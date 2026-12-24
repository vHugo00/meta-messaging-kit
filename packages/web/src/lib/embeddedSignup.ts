/**
 * WhatsApp Embedded Signup tells the page what happened through `window.postMessage`, apart
 * from the `FB.login` callback that carries the code. This module reads those messages.
 */

export type SignupSessionEvent =
  | {
      kind: 'finished'
      wabaId: string
      /** Missing when the person finished without a number or onboarded the Business app. */
      phoneNumberId: string | null
      businessId: string | null
      /** `FINISH` or `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`. Older versions have others. */
      event: string
    }
  | { kind: 'cancelled'; currentStep: string | null }
  | { kind: 'error'; errorCode: string | null; message: string | null }

const SESSION_TYPE = 'WA_EMBEDDED_SIGNUP'
const GRAPH_ID = /^\d{1,32}$/

/** Only https pages of facebook.com itself or of one of its subdomains. */
export function isFacebookOrigin(origin: string): boolean {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  return url.hostname === 'facebook.com' || url.hostname.endsWith('.facebook.com')
}

function graphId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  return typeof value === 'string' && GRAPH_ID.test(value) ? value : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Parses one `message` event. Returns `null` for anything that is not a session info message
 * from Facebook: any page or extension can post to the window, so the origin is checked
 * before the data is even read. Never throws.
 */
export function parseSignupMessage(origin: string, data: unknown): SignupSessionEvent | null {
  if (!isFacebookOrigin(origin)) return null

  let payload: unknown = data
  if (typeof data === 'string') {
    try {
      payload = JSON.parse(data)
    } catch {
      // The SDK also posts plain strings that are not JSON. They are not for us.
      return null
    }
  }
  if (typeof payload !== 'object' || payload === null) return null
  const message = payload as { type?: unknown; event?: unknown; data?: unknown }
  if (message.type !== SESSION_TYPE || typeof message.event !== 'string') return null
  const details =
    typeof message.data === 'object' && message.data !== null
      ? (message.data as Record<string, unknown>)
      : {}

  // `error_code` is the documented field; earlier versions sent `error_id`, and could report a
  // failure as a CANCEL that carries an error.
  const errorCode = details.error_code ?? details.error_id
  const failed = errorCode !== undefined || details.error_message !== undefined
  if (message.event === 'ERROR' || (message.event === 'CANCEL' && failed)) {
    return {
      kind: 'error',
      errorCode: typeof errorCode === 'number' ? String(errorCode) : text(errorCode),
      message: text(details.error_message),
    }
  }
  if (message.event === 'CANCEL') {
    return { kind: 'cancelled', currentStep: text(details.current_step) }
  }
  if (message.event.startsWith('FINISH')) {
    const wabaId = graphId(details.waba_id)
    if (wabaId === null) return null
    return {
      kind: 'finished',
      wabaId,
      phoneNumberId: graphId(details.phone_number_id),
      businessId: graphId(details.business_id),
      event: message.event,
    }
  }
  return null
}
