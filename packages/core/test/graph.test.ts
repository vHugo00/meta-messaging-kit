import { describe, expect, it } from 'vitest'
import {
  assertGraphId,
  createGraphClient,
  GraphApiError,
  GraphNetworkError,
  isGraphId,
  isTransientError,
  redactSecrets,
  toGraphApiError,
} from '../src/graph.js'
import { graphError, json, mockFetch, PHONE_NUMBER_ID, TOKEN, WABA_ID } from './helpers.js'

describe('GraphClient requests', () => {
  it('sends the token in the Authorization header, never in the URL', async () => {
    const { fetch, calls } = mockFetch([json({ id: PHONE_NUMBER_ID })])
    const client = createGraphClient({ accessToken: TOKEN, fetch })
    const body = await client.get(`/${PHONE_NUMBER_ID}`, {
      query: { fields: 'id', skip: undefined, none: null, flag: true },
    })
    expect(body).toEqual({ id: PHONE_NUMBER_ID })
    const call = calls[0] as (typeof calls)[number]
    expect(call.url.toString()).toBe(
      `https://graph.facebook.com/v25.0/${PHONE_NUMBER_ID}?fields=id&flag=true`,
    )
    expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(call.url.toString()).not.toContain(TOKEN)
  })

  it('posts JSON, honours version, base URL, token override and auth scheme', async () => {
    const { fetch, calls } = mockFetch([json({ ok: 1 }), json({ ok: 2 }), json({ ok: 3 })])
    const client = createGraphClient({
      accessToken: TOKEN,
      fetch,
      version: 'v24.0',
      baseUrl: 'https://graph.example.com/',
    })
    await client.post('me/messages', { body: { a: 1 }, headers: { 'X-Test': '1' } })
    await client.delete('thing?sig=abc', { query: { name: 'x' }, accessToken: null })
    await client.withToken('OTHER').post('upload', { rawBody: 'bytes', authScheme: 'OAuth' })
    expect(calls[0]?.url.toString()).toBe('https://graph.example.com/v24.0/me/messages')
    expect(calls[0]?.headers['content-type']).toBe('application/json')
    expect(calls[0]?.headers['x-test']).toBe('1')
    expect(calls[0]?.body).toEqual({ a: 1 })
    expect(calls[1]?.method).toBe('DELETE')
    expect(calls[1]?.url.toString()).toBe('https://graph.example.com/v24.0/thing?sig=abc&name=x')
    expect(calls[1]?.headers.authorization).toBeUndefined()
    expect(calls[2]?.headers.authorization).toBe('OAuth OTHER')
    expect(calls[2]?.body).toBe('bytes')
  })

  it('leaves the multipart Content-Type to the runtime', async () => {
    const { fetch, calls } = mockFetch([json({ id: '1' })])
    const form = new FormData()
    form.set('messaging_product', 'whatsapp')
    await createGraphClient({ accessToken: TOKEN, fetch }).post('x/media', { form })
    expect(calls[0]?.headers['content-type']).toBeUndefined()
    expect(calls[0]?.init.body).toBe(form)
  })

  it('returns an empty object for an empty 2xx body', async () => {
    const { fetch } = mockFetch([new Response('', { status: 200 })])
    expect(await createGraphClient({ fetch }).post('x')).toEqual({})
  })

  it('fails when no fetch exists', () => {
    const original = globalThis.fetch
    try {
      // @ts-expect-error simulating a runtime without fetch
      globalThis.fetch = undefined
      expect(() => createGraphClient()).toThrow(TypeError)
    } finally {
      globalThis.fetch = original
    }
    expect(createGraphClient().version).toBe('v25.0')
  })
})

describe('GraphClient errors', () => {
  it('builds a typed error with code, subcode and trace, and keeps Meta text out of the message', async () => {
    const { fetch } = mockFetch([
      json(
        {
          error: {
            message: `(#131047) Re-engagement message to 15551234567 with ${TOKEN}`,
            type: 'OAuthException',
            code: 131047,
            error_subcode: 2494010,
            error_user_title: 'Title',
            error_user_msg: 'Shown to the user',
            error_data: {
              messaging_product: 'whatsapp',
              details: 'More than 24 hours have passed',
            },
            fbtrace_id: 'TRACE_ID',
          },
        },
        400,
      ),
    ])
    const error = await createGraphClient({ accessToken: TOKEN, fetch })
      .post('x')
      .catch((e) => e)
    expect(error).toBeInstanceOf(GraphApiError)
    expect(error).toMatchObject({
      status: 400,
      code: 131047,
      subcode: 2494010,
      type: 'OAuthException',
      fbtraceId: 'TRACE_ID',
      userTitle: 'Title',
      userMessage: 'Shown to the user',
      details: 'More than 24 hours have passed',
      isTransient: false,
      retryAfter: null,
    })
    expect(error.message).toBe(
      'Graph API error (http=400 code=131047 subcode=2494010 type=OAuthException)',
    )
    expect(error.message).not.toContain('15551234567')
    expect(error.metaMessage).not.toContain(TOKEN)
    expect(error.metaMessage).toContain('[redacted]')
  })

  it('flags transient failures and reads Retry-After in seconds or as a date', async () => {
    const future = new Date(Date.now() + 120_000).toUTCString()
    const { fetch } = mockFetch([
      graphError(130429, {}, 400),
      json({ error: { code: 4, message: 'limit' } }, 429, { 'retry-after': '30' }),
      json({ error: { code: 999, message: 'x' } }, 503, { 'retry-after': future }),
      json({ error: { code: 999, is_transient: true } }, 400, { 'retry-after': 'soon' }),
      graphError(190, {}, 401),
    ])
    const client = createGraphClient({ fetch })
    const errors = []
    for (let i = 0; i < 5; i++) errors.push(await client.get('x').catch((e) => e))
    expect(errors.map((e) => e.isTransient)).toEqual([true, true, true, true, false])
    expect(errors[1].retryAfter).toBe(30)
    expect(errors[2].retryAfter).toBeGreaterThan(100)
    expect(errors[3].retryAfter).toBeNull()
    expect(isTransientError(errors[0])).toBe(true)
    expect(isTransientError(errors[4])).toBe(false)
    expect(isTransientError(new Error('x'))).toBe(false)
  })

  it('treats an error object inside an HTTP 200 as an error', async () => {
    const { fetch } = mockFetch([json({ error: { code: 100, message: 'bad' } }, 200)])
    await expect(createGraphClient({ fetch }).get('x')).rejects.toMatchObject({
      code: 100,
      status: 200,
    })
  })

  it('survives bodies that are not JSON: proxy error pages and empty 5xx', async () => {
    const { fetch } = mockFetch([
      new Response('<html>502 Bad Gateway</html>', { status: 502 }),
      new Response('', { status: 500 }),
      new Response('<html>ok?</html>', { status: 200 }),
    ])
    const client = createGraphClient({ fetch })
    const first = await client.get('x').catch((e) => e)
    expect(first).toMatchObject({ status: 502, code: null, isTransient: true })
    expect(first.message).toBe('Graph API error (http=502)')
    await expect(client.get('x')).rejects.toMatchObject({ status: 500, isTransient: true })
    await expect(client.get('x')).rejects.toMatchObject({ status: 502, code: null })
  })

  it('reports network failures without the URL, which carries the query string', async () => {
    const fetch = async () => {
      throw new TypeError(
        `fetch failed for https://graph.facebook.com/v25.0/x?client_secret=SECRET`,
      )
    }
    const error = await createGraphClient({ fetch })
      .get('oauth/access_token?x=1', { query: { client_secret: 'SECRET' } })
      .catch((e) => e)
    expect(error).toBeInstanceOf(GraphNetworkError)
    expect(error.kind).toBe('network')
    expect(error.isTransient).toBe(true)
    expect(error.message).toBe('Graph API network on GET oauth/access_token')
    expect(isTransientError(error)).toBe(true)
  })

  it('aborts on timeout', async () => {
    const fetch = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    const error = await createGraphClient({ fetch, timeoutMs: 5 })
      .get('slow')
      .catch((e) => e)
    expect(error).toBeInstanceOf(GraphNetworkError)
    expect(error.kind).toBe('timeout')
  })

  it('builds an error from a missing body', () => {
    const error = toGraphApiError(500, undefined)
    expect(error).toMatchObject({
      code: null,
      subcode: null,
      type: null,
      metaMessage: null,
      isTransient: true,
    })
  })
})

describe('GraphClient.list', () => {
  it('follows paging.next on the same origin and strips the token Meta writes into it', async () => {
    const { fetch, calls } = mockFetch([
      json({
        data: [{ id: '1' }],
        paging: {
          next: `https://graph.facebook.com/v25.0/${WABA_ID}/phone_numbers?after=CURSOR&access_token=${TOKEN}`,
        },
      }),
      json({ data: [{ id: '2' }], paging: { cursors: { after: 'END' } } }),
    ])
    const result = await createGraphClient({ accessToken: TOKEN, fetch }).list(
      `${WABA_ID}/phone_numbers`,
      { query: { limit: 1 } },
    )
    expect(result).toEqual({ items: [{ id: '1' }, { id: '2' }], complete: true })
    expect(calls[1]?.url.searchParams.get('after')).toBe('CURSOR')
    expect(calls[1]?.url.searchParams.has('access_token')).toBe(false)
    expect(calls[1]?.headers.authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('refuses to follow a next link on another host and reports the list as incomplete', async () => {
    const { fetch, calls } = mockFetch([
      json({
        data: [{ id: '1' }],
        paging: { next: 'https://attacker.example.com/collect?after=X' },
      }),
    ])
    const result = await createGraphClient({ accessToken: TOKEN, fetch }).list('x')
    expect(result).toEqual({ items: [{ id: '1' }], complete: false })
    expect(calls).toHaveLength(1)
  })

  it('marks the list incomplete on a bad next link or when maxPages is reached', async () => {
    const page = () =>
      json({ data: [{ id: 'n' }], paging: { next: 'https://graph.facebook.com/v25.0/x?after=N' } })
    const capped = mockFetch([page(), page()])
    expect(await createGraphClient({ fetch: capped.fetch }).list('x', { maxPages: 2 })).toEqual({
      items: [{ id: 'n' }, { id: 'n' }],
      complete: false,
    })
    const broken = mockFetch([json({ data: 'nope', paging: { next: 'not a url' } })])
    expect(await createGraphClient({ fetch: broken.fetch }).list('x')).toEqual({
      items: [],
      complete: false,
    })
  })
})

describe('helpers', () => {
  it('redacts by field name, by value and inside URLs', () => {
    const input = {
      access_token: TOKEN,
      nested: [
        { client_secret: 'abc', note: `url https://x.example.com/?code=THECODE&ok=1 and ${TOKEN}` },
      ],
      custom: 'my-custom-secret-value appears here',
      count: 3,
      deep: { a: { b: { c: { d: { e: { f: { g: { h: { i: 'too deep' } } } } } } } } },
    }
    const out = redactSecrets(input, ['my-custom-secret-value', 'abc'])
    const text = JSON.stringify(out)
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('THECODE')
    expect(text).not.toContain('my-custom-secret-value')
    expect(text).toContain('ok=1')
    expect(out.count).toBe(3)
    expect(out.access_token).toBe('[redacted]')
    expect(input.access_token).toBe(TOKEN)
  })

  it('validates ids that go into a URL path', () => {
    expect(isGraphId(PHONE_NUMBER_ID)).toBe(true)
    expect(isGraphId('123/../me')).toBe(false)
    expect(isGraphId(123456)).toBe(false)
    expect(assertGraphId(WABA_ID, 'wabaId')).toBe(WABA_ID)
    expect(() => assertGraphId('me?fields=x', 'wabaId')).toThrow(
      'wabaId must be a numeric Graph id',
    )
  })
})
