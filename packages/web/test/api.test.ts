import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  checkConnection,
  connectPages,
  listConnections,
  readPageSelection,
  startPageLogin,
} from '../src/lib/api.ts'
import { explain, explainError } from '../src/lib/messages.ts'

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => vi.unstubAllGlobals())

describe('the server calls', () => {
  it('sends the chosen Pages', async () => {
    const result = { connected: [{ id: 'c1', pageId: '1', displayName: 'Example' }], failed: [] }
    const fetch = answer(200, result)
    await expect(connectPages('selection-id', ['1'])).resolves.toEqual(result)
    const [url, init] = fetch.mock.calls[0] ?? []
    expect(url).toMatch(/\/connections\/pages\/selections\/selection-id$/)
    expect(init).toMatchObject({ method: 'POST', body: '{"pageIds":["1"]}' })
  })

  it('treats every Page refused like some Pages refused', async () => {
    const failed = [{ pageId: '1', reason: 'permission_missing' }]
    answer(502, { error: 'subscription_failed', failed })
    await expect(connectPages('selection-id', ['1'])).resolves.toEqual({ connected: [], failed })
  })

  it('does not hide the other failures of that call', async () => {
    answer(404, { error: 'selection_not_found' })
    await expect(connectPages('selection-id', ['1'])).rejects.toMatchObject({
      code: 'selection_not_found',
    })
  })

  it('keeps the reason Meta gave', async () => {
    answer(502, { error: 'meta_error', reason: 'two_step_pin_mismatch', message: 'x' })
    const error = await checkConnection('c1').catch((caught) => caught)
    expect(error).toMatchObject({ code: 'meta_error', reason: 'two_step_pin_mismatch' })
    expect(explainError(error)).toMatch(/two-step verification/)
  })

  it('says when the server does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(listConnections()).rejects.toMatchObject({ code: 'server_unreachable' })
  })

  it.each([
    [502, '<html>Bad gateway</html>'],
    [200, '<html>Visit site</html>'],
    [200, {}],
  ])(
    'does not take %i %j, from a tunnel or another server, for an answer',
    async (status, body) => {
      answer(status, body)
      for (const call of [
        () => listConnections(),
        () => readPageSelection('selection-id'),
        () => startPageLogin('messenger'),
        () => connectPages('selection-id', ['1']),
        () => checkConnection('c1'),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'unexpected_answer' })
      }
    },
  )
})

describe('the sentences', () => {
  it('has one for the codes a person can run into', () => {
    for (const code of [
      ...['server_unreachable', 'unauthorized', 'not_configured', 'sdk_blocked', 'sdk_timeout'],
      ...['signup_cancelled', 'signup_closed_early', 'signup_error', 'signup_incomplete'],
      ...['phone_number_not_in_account', 'ambiguous_phone_number', 'invalid_request'],
      ...['meta_error', 'login_cancelled', 'invalid_state', 'state_already_used'],
      ...['invalid_token', 'missing_permissions', 'no_pages', 'no_page_role'],
      ...['no_instagram_account', 'pages_lookup_failed', 'selection_not_found'],
      ...['connection_not_active', 'not_found', 'subscription_failed', 'signup_given_up'],
      ...['internal_error', 'bad_request', 'unexpected_answer'],
    ]) {
      expect(explain(code), code).not.toMatch(/Something went wrong/)
    }
  })

  it('has a fallback for a code or a reason it does not know', () => {
    expect(explain('brand_new_code')).toMatch(/Something went wrong \(brand_new_code\)/)
    expect(explainError(new ApiError('meta_error', 'brand_new'))).toBe(explain('meta_error'))
    expect(explainError(new Error('boom'))).toMatch(/Something went wrong/)
  })
})
