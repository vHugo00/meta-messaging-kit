import type { FetchLike } from '../src/graph.js'

export interface RecordedCall {
  url: URL
  method: string
  headers: Record<string, string>
  body: unknown
  init: RequestInit
}

export type Responder = (call: RecordedCall) => Response | Promise<Response>

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

export function graphError(
  code: number,
  extra: Record<string, unknown> = {},
  status = 400,
): Response {
  return json(
    {
      error: {
        message: 'Simulated failure',
        type: 'OAuthException',
        code,
        fbtrace_id: 'TRACE_ID',
        ...extra,
      },
    },
    status,
  )
}

/** A fetch double that records every call and answers from a queue or a router function. */
export function mockFetch(responder: Responder | Response[]): {
  fetch: FetchLike
  calls: RecordedCall[]
} {
  const calls: RecordedCall[] = []
  const queue = Array.isArray(responder) ? [...responder] : null
  const fetch: FetchLike = async (input, init = {}) => {
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value
    }
    let body: unknown = init.body
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body)
      } catch {
        // Not JSON: keep the string.
      }
    }
    const call: RecordedCall = {
      url: new URL(input),
      method: init.method ?? 'GET',
      headers,
      body,
      init,
    }
    calls.push(call)
    if (queue !== null) {
      const next = queue.shift()
      if (next === undefined) throw new Error('mockFetch: no response left')
      return next
    }
    return (responder as Responder)(call)
  }
  return { fetch, calls }
}

export const APP_ID = '900000000000001'
export const APP_SECRET = 'app-secret-placeholder'
export const WABA_ID = '200000000000001'
export const PHONE_NUMBER_ID = '100000000000001'
export const PAGE_ID = '300000000000001'
export const IG_ACCOUNT_ID = '400000000000001'
export const CUSTOMER_PHONE = '15551234567'
export const TOKEN = 'EAATESTTOKENPLACEHOLDER0000000000'
