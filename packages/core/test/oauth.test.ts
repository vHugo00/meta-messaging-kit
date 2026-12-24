import { describe, expect, it } from 'vitest'
import { classifyMetaError } from '../src/errors.js'
import { GraphApiError } from '../src/graph.js'
import {
  AppCredentialsError,
  belongsToApp,
  buildLoginUrl,
  createState,
  debugToken,
  exchangeCode,
  exchangeLongLivedToken,
  missingScopes,
  parseTokenInfo,
  scopeTargets,
  verifyState,
} from '../src/oauth.js'
import { classifyRefreshFailure } from '../src/tokens.js'
import { APP_ID, APP_SECRET, graphError, json, mockFetch, PAGE_ID, TOKEN } from './helpers.js'

const secret = 'state-secret-placeholder-with-32-chars!!'
const now = Date.UTC(2026, 0, 10, 12, 0, 0)

describe('OAuth state', () => {
  it('round trips and exposes the nonce for single use checks', async () => {
    const created = await createState({ secret, boundTo: 'user-1', purpose: 'messenger', now })
    expect(created.expiresAt).toBe(now + 600_000)
    const verified = await verifyState({
      state: created.state,
      secret,
      now: now + 1000,
      expectedBoundTo: 'user-1',
      expectedPurpose: 'messenger',
    })
    expect(verified).toEqual({
      ok: true,
      boundTo: 'user-1',
      nonce: created.nonce,
      purpose: 'messenger',
      expiresAt: created.expiresAt,
    })
  })

  it('issues a different nonce every time', async () => {
    const a = await createState({ secret, boundTo: 'user-1', now })
    const b = await createState({ secret, boundTo: 'user-1', now })
    expect(a.nonce).not.toBe(b.nonce)
    expect(a.state).not.toBe(b.state)
    const verified = await verifyState({ state: a.state, secret, now })
    expect(verified.ok && verified.purpose).toBe(null)
  })

  it('refuses an expired state', async () => {
    const created = await createState({ secret, boundTo: 'user-1', ttlSeconds: 60, now })
    expect(await verifyState({ state: created.state, secret, now: now + 60_000 })).toEqual({
      ok: false,
      reason: 'expired',
    })
  })

  it('refuses a tampered payload or signature', async () => {
    const created = await createState({ secret, boundTo: 'user-1', now })
    const [payload, mac] = created.state.split('.') as [string, string]
    const forged = btoa(
      JSON.stringify({ v: 1, n: 'x', e: now + 999_999, b: 'attacker', p: null }),
    ).replace(/=+$/, '')
    expect(await verifyState({ state: `${forged}.${mac}`, secret, now })).toEqual({
      ok: false,
      reason: 'bad_signature',
    })
    const flipped = mac.startsWith('A') ? `B${mac.slice(1)}` : `A${mac.slice(1)}`
    expect(await verifyState({ state: `${payload}.${flipped}`, secret, now })).toEqual({
      ok: false,
      reason: 'bad_signature',
    })
    const other = 'another-secret-placeholder-with-32-chars'
    expect(await verifyState({ state: created.state, secret: other, now })).toEqual({
      ok: false,
      reason: 'bad_signature',
    })
  })

  it('refuses a state bound to someone else or issued for another flow', async () => {
    const created = await createState({ secret, boundTo: 'user-1', purpose: 'instagram', now })
    expect(
      await verifyState({ state: created.state, secret, now, expectedBoundTo: 'user-2' }),
    ).toEqual({
      ok: false,
      reason: 'bound_value_mismatch',
    })
    expect(
      await verifyState({ state: created.state, secret, now, expectedPurpose: 'messenger' }),
    ).toEqual({
      ok: false,
      reason: 'wrong_purpose',
    })
  })

  it.each([undefined, null, '', 'abc', 'a.b.c', '.x', 'x.', 'payload.s!g'])(
    'reports a malformed state (%j)',
    async (state) => {
      expect(await verifyState({ state, secret, now })).toEqual({ ok: false, reason: 'malformed' })
    },
  )

  it('reports signed payloads that are not a valid state object', async () => {
    const { hmacSha256, base64UrlEncode, utf8 } = await import('../src/internal/bytes.js')
    for (const content of [
      'not json',
      '[1]',
      JSON.stringify({ v: 2, n: 'n', e: now + 1, b: 'u' }),
      JSON.stringify({ v: 1 }),
    ]) {
      const payload = base64UrlEncode(utf8(content))
      const mac = base64UrlEncode(await hmacSha256(secret, payload))
      expect(await verifyState({ state: `${payload}.${mac}`, secret, now })).toEqual({
        ok: false,
        reason: 'malformed',
      })
    }
  })

  it('demands a dedicated secret of reasonable size', async () => {
    await expect(createState({ secret: 'short', boundTo: 'u' })).rejects.toThrow(TypeError)
    await expect(verifyState({ state: 'a.b', secret: 'short' })).rejects.toThrow(TypeError)
  })
})

describe('buildLoginUrl', () => {
  const baseInput = {
    appId: APP_ID,
    redirectUri: 'https://app.example.com/oauth/callback',
    state: 'STATE',
  }

  it('uses config_id and leaves scope out, because Meta ignores it there', () => {
    const url = new URL(
      buildLoginUrl({ ...baseInput, configId: 'YOUR_CONFIG_ID', scopes: ['pages_messaging'] }),
    )
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/v25.0/dialog/oauth')
    expect(url.searchParams.get('config_id')).toBe('YOUR_CONFIG_ID')
    expect(url.searchParams.has('scope')).toBe(false)
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('state')).toBe('STATE')
  })

  it('sends scopes without a config, honours version and extra params', () => {
    const url = new URL(
      buildLoginUrl({
        ...baseInput,
        scopes: ['pages_show_list', 'pages_messaging'],
        version: 'v24.0',
        extraParams: { auth_type: 'rerequest' },
      }),
    )
    expect(url.pathname).toBe('/v24.0/dialog/oauth')
    expect(url.searchParams.get('scope')).toBe('pages_show_list,pages_messaging')
    expect(url.searchParams.get('auth_type')).toBe('rerequest')
    expect(new URL(buildLoginUrl(baseInput)).searchParams.has('scope')).toBe(false)
  })
})

describe('token exchange', () => {
  it('exchanges a code with redirect_uri for redirect flows', async () => {
    const { fetch, calls } = mockFetch([
      json({ access_token: TOKEN, token_type: 'bearer', expires_in: 5183944 }),
    ])
    const token = await exchangeCode({
      appId: APP_ID,
      appSecret: APP_SECRET,
      code: 'CODE',
      redirectUri: 'https://app.example.com/cb',
      fetch,
    })
    expect(token).toEqual({ accessToken: TOKEN, tokenType: 'bearer', expiresIn: 5183944 })
    const { url, headers } = calls[0] as (typeof calls)[number]
    expect(url.pathname).toBe('/v25.0/oauth/access_token')
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.com/cb')
    expect(url.searchParams.get('code')).toBe('CODE')
    expect(headers.authorization).toBeUndefined()
  })

  it('leaves redirect_uri out for popup codes and reads a non expiring token', async () => {
    const { fetch, calls } = mockFetch([json({ access_token: TOKEN })])
    const token = await exchangeCode({
      appId: APP_ID,
      appSecret: APP_SECRET,
      code: 'CODE',
      fetch,
      version: 'v24.0',
    })
    expect(token.expiresIn).toBeNull()
    expect(calls[0]?.url.searchParams.has('redirect_uri')).toBe(false)
    expect(calls[0]?.url.pathname).toBe('/v24.0/oauth/access_token')
  })

  it('never leaks the app secret or the code when Meta refuses', async () => {
    const { fetch } = mockFetch([
      graphError(100, { message: `Invalid code CODE-123 for client_secret=${APP_SECRET}` }),
    ])
    const error = await exchangeCode({
      appId: APP_ID,
      appSecret: APP_SECRET,
      code: 'CODE-123',
      fetch,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(GraphApiError)
    expect(String(error.message)).not.toContain(APP_SECRET)
    expect(String(error.message)).not.toContain('CODE-123')
    expect(error.metaMessage).not.toContain(APP_SECRET)
  })

  it('throws when the answer has no token', async () => {
    const { fetch } = mockFetch([json({ token_type: 'bearer' })])
    await expect(
      exchangeCode({ appId: APP_ID, appSecret: APP_SECRET, code: 'CODE', fetch }),
    ).rejects.toThrow(TypeError)
  })

  it('renews with fb_exchange_token, optionally asking for 60 days', async () => {
    const { fetch, calls } = mockFetch([
      json({ access_token: 'NEW', expires_in: 5184000 }),
      json({ access_token: 'NEW2' }),
    ])
    await exchangeLongLivedToken({
      appId: APP_ID,
      appSecret: APP_SECRET,
      accessToken: TOKEN,
      expireIn60Days: true,
      fetch,
    })
    await exchangeLongLivedToken({
      appId: APP_ID,
      appSecret: APP_SECRET,
      accessToken: TOKEN,
      fetch,
    })
    expect(calls[0]?.url.searchParams.get('grant_type')).toBe('fb_exchange_token')
    expect(calls[0]?.url.searchParams.get('fb_exchange_token')).toBe(TOKEN)
    expect(calls[0]?.url.searchParams.get('set_token_expires_in_60_days')).toBe('true')
    expect(calls[1]?.url.searchParams.has('set_token_expires_in_60_days')).toBe(false)
  })
})

describe('debugToken', () => {
  const body = {
    data: {
      app_id: APP_ID,
      type: 'USER',
      is_valid: true,
      user_id: '500000000000001',
      scopes: ['pages_show_list', 'pages_messaging'],
      granular_scopes: [
        { scope: 'pages_show_list', target_ids: [PAGE_ID] },
        { scope: 'pages_messaging' },
        { target_ids: ['1'] },
      ],
      expires_at: 1767268800,
      data_access_expires_at: 1775044800,
      issued_at: 1762000000,
    },
  }

  it('sends the app token in the header and parses scopes, targets and expiry', async () => {
    const { fetch, calls } = mockFetch([json(body)])
    const info = await debugToken({
      appId: APP_ID,
      appSecret: APP_SECRET,
      inputToken: TOKEN,
      fetch,
    })
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${APP_ID}|${APP_SECRET}`)
    expect(calls[0]?.url.searchParams.get('input_token')).toBe(TOKEN)
    expect(calls[0]?.url.searchParams.has('access_token')).toBe(false)
    expect(info.appId).toBe(APP_ID)
    expect(info.expiresAt?.toISOString()).toBe('2026-01-01T12:00:00.000Z')
    expect(info.granularScopes).toEqual([
      { scope: 'pages_show_list', targetIds: [PAGE_ID] },
      { scope: 'pages_messaging', targetIds: [] },
    ])
    expect(scopeTargets(info, 'pages_show_list')).toEqual([PAGE_ID])
    expect(scopeTargets(info, 'instagram_basic')).toEqual([])
    expect(missingScopes(info, ['pages_messaging', 'business_management'])).toEqual([
      'business_management',
    ])
    expect(belongsToApp(info, APP_ID)).toBe(true)
    expect(belongsToApp(info, '900000000000002')).toBe(false)
  })

  it('reads expires_at 0 as "never expires" and tolerates empty answers', () => {
    expect(parseTokenInfo({ data: { is_valid: true, expires_at: 0 } }).expiresAt).toBeNull()
    const invalid = parseTokenInfo({
      data: { is_valid: false, error: { code: 190, subcode: 460 } },
    })
    expect(invalid).toMatchObject({
      isValid: false,
      errorCode: 190,
      errorSubcode: 460,
      scopes: [],
      granularScopes: [],
    })
    expect(parseTokenInfo(null)).toMatchObject({ isValid: false, appId: null, expiresAt: null })
  })

  it('does not take a refused app secret for a dead token', async () => {
    const ask = (answer: Response) =>
      debugToken({
        appId: APP_ID,
        appSecret: 'rotated-in-the-dashboard',
        inputToken: TOKEN,
        fetch: mockFetch([answer]).fetch,
      }).catch((error: unknown) => error)

    const refused = await ask(graphError(190))
    expect(refused).toBeInstanceOf(AppCredentialsError)
    expect(classifyRefreshFailure(refused)).toBe('unknown')
    expect(classifyMetaError(refused).action).not.toBe('reauthorize')
    expect(String(refused)).not.toContain('rotated')

    // Anything else is still what Meta said.
    expect(await ask(graphError(4))).toMatchObject({ name: 'GraphApiError', code: 4 })
  })
})
