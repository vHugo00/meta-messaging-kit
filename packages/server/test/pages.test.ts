import { compliance, oauth } from '@meta-messaging-kit/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { forgetExpiredSelections } from '../src/connections/pages.ts'
import { tokenContext } from '../src/context.ts'
import { type GraphCall, graphError } from './helpers/fake-graph.ts'
import {
  APP_ID,
  APP_SECRET,
  createHarness,
  databaseUrl,
  debugTokenAnswer,
  type Harness,
  INSTAGRAM_ID,
  PAGE_ID,
  USER_ID,
} from './helpers/harness.ts'

const DAY = 24 * 60 * 60 * 1000
const OTHER_PAGE = '400000000000002'
const NO_SELECTION = '00000000-0000-4000-8000-000000000000'

describe.skipIf(databaseUrl === null)('Page login for Instagram and Messenger', () => {
  let h: Harness

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })

  const page = (extra: Record<string, unknown> = {}) => ({
    id: PAGE_ID,
    name: 'Example Page',
    access_token: 'PAGE_TOKEN',
    instagram_business_account: { id: INSTAGRAM_ID, username: 'example_store' },
    ...extra,
  })
  const otherPage = {
    id: OTHER_PAGE,
    name: 'Second Page',
    access_token: 'SECOND_PAGE_TOKEN',
  }

  beforeEach(async () => {
    await h.reset()
    h.graph
      .on('*', 'oauth/access_token', (call: GraphCall) => ({
        body: {
          access_token: call.url.searchParams.has('fb_exchange_token')
            ? 'LONG_USER_TOKEN'
            : 'SHORT_USER_TOKEN',
          token_type: 'bearer',
          expires_in: 5_184_000,
        },
      }))
      .on('GET', 'debug_token', debugTokenAnswer(Date.now() + 60 * DAY))
      .on('GET', 'me/accounts', { data: [page()] })
      .on('GET', 'me/businesses', { data: [] })
      .on('POST', /^\d+\/subscribed_apps$/, { success: true })
  })

  const connections = () =>
    h.sql`
      select id, channel, external_account_id, external_parent_id, encrypted_token, status,
             token_expires_at, authorized_by_user_id
      from connections order by created_at`

  async function start(channel: string): Promise<URL> {
    const response = await h.api('POST', '/connections/pages/login', { channel })
    expect(response.statusCode).toBe(200)
    return new URL(response.json().url)
  }
  const stateFor = async (channel: string) =>
    (await start(channel)).searchParams.get('state') as string
  const callback = (query: Record<string, string>) =>
    h.app.inject({ method: 'GET', url: '/oauth/pages/callback', query })
  const landing = (response: { headers: Record<string, unknown> }) =>
    new URL(String(response.headers.location))

  /** Goes through Facebook and comes back with what the browser receives in the URL. */
  const login = async (channel: string) => {
    const back = landing(await callback({ code: 'LOGIN_CODE', state: await stateFor(channel) }))
    return Object.fromEntries(back.searchParams)
  }
  const selectionFor = async (channel: string) => {
    const { selection } = await login(channel)
    expect(selection).toMatch(/^[0-9a-f-]{36}$/)
    return selection as string
  }
  const path = (selection: string) => `/connections/pages/selections/${selection}`
  const choose = (selection: string, pageIds: unknown) =>
    h.api('POST', path(selection), { pageIds })

  describe('going through Facebook', () => {
    it('builds a login URL with a signed state and stores its nonce', async () => {
      const url = await start('instagram')
      expect(url.origin).toBe('https://www.facebook.com')
      expect(url.searchParams.get('client_id')).toBe(APP_ID)
      expect(url.searchParams.get('redirect_uri')).toBe(
        'https://api.example.com/oauth/pages/callback',
      )
      expect(url.searchParams.get('scope')).toContain('instagram_manage_messages')
      expect(url.searchParams.get('state')).toBeTruthy()
      const nonces = await h.sql`select purpose, used_at from oauth_nonces`
      expect(nonces).toEqual([expect.objectContaining({ purpose: 'instagram', used_at: null })])
    })

    it('comes back with a selection and connects nothing by itself', async () => {
      const response = await callback({ code: 'LOGIN_CODE', state: await stateFor('messenger') })
      expect(response.statusCode).toBe(303)
      const back = landing(response)
      expect(back.origin).toBe('https://app.example.com')
      expect(Object.fromEntries(back.searchParams)).toEqual({
        channel: 'messenger',
        selection: expect.stringMatching(/^[0-9a-f-]{36}$/),
      })
      expect(await connections()).toHaveLength(0)
      expect(h.graph.callsTo(`${PAGE_ID}/subscribed_apps`)).toHaveLength(0)
    })

    it('lists with the long lived token and keeps every token out of URLs and logs', async () => {
      const state = await stateFor('instagram')
      const response = await callback({ code: 'LOGIN_CODE', state })
      // A Page token made from the short token would inherit its short life.
      const [accounts] = h.graph.callsTo('me/accounts')
      expect(accounts?.headers.get('authorization')).toBe('Bearer LONG_USER_TOKEN')
      // The two OAuth endpoints take their token as a query parameter by Meta's design.
      const oauthPaths = ['oauth/access_token', 'debug_token']
      for (const call of h.graph.calls.filter((c) => !oauthPaths.includes(c.path))) {
        expect(call.url.search).not.toMatch(/access_token=|PAGE_TOKEN|USER_TOKEN/)
      }
      expect(response.headers.location).not.toMatch(/TOKEN/)
      expect(h.logs()).not.toMatch(/PAGE_TOKEN|USER_TOKEN|LOGIN_CODE/)
      expect(h.logs()).not.toContain(state)
    })

    it('refuses a state the second time it is used', async () => {
      const state = await stateFor('messenger')
      await callback({ code: 'LOGIN_CODE', state })
      const callsAfterFirst = h.graph.calls.length

      const replay = await callback({ code: 'ANOTHER_CODE', state })
      expect(Object.fromEntries(landing(replay).searchParams)).toEqual({
        channel: 'messenger',
        error: 'state_already_used',
      })
      expect(h.graph.calls).toHaveLength(callsAfterFirst)
      expect(await h.sql`select 1 from page_selections`).toHaveLength(1)
    })

    it('lets only one of three simultaneous callbacks through', async () => {
      const state = await stateFor('messenger')
      const responses = await Promise.all(
        ['CODE_A', 'CODE_B', 'CODE_C'].map((code) => callback({ code, state })),
      )
      const errors = responses.map((response) => landing(response).searchParams.get('error'))
      expect(errors.filter((error) => error === 'state_already_used')).toHaveLength(2)
      expect(errors.filter((error) => error === null)).toHaveLength(1)
    })

    it('refuses a state it did not issue, a tampered one and an expired one', async () => {
      const valid = await stateFor('messenger')
      const secret = h.ctx.env.OAUTH_STATE_SECRET
      const mine = { secret, boundTo: h.ctx.accountId, purpose: 'messenger' }
      const foreign = await oauth.createState({
        ...mine,
        secret: 'another-secret-with-at-least-32-chars!!',
      })
      const expired = await oauth.createState({ ...mine, now: Date.now() - 60 * 60 * 1000 })
      const otherAccount = await oauth.createState({ ...mine, boundTo: 'someone-else' })
      const tampered = `${valid.slice(0, -2)}${valid.endsWith('AA') ? 'BB' : 'AA'}`
      for (const state of [foreign.state, expired.state, otherAccount.state, tampered, '']) {
        const response = await callback({ code: 'LOGIN_CODE', state })
        expect(landing(response).searchParams.get('error')).toBe('invalid_state')
      }
      expect(h.graph.calls).toHaveLength(0)
      expect(await h.sql`select 1 from page_selections`).toHaveLength(0)
    })

    it('refuses a signed state whose nonce was never stored here', async () => {
      const unknown = await oauth.createState({
        secret: h.ctx.env.OAUTH_STATE_SECRET,
        boundTo: h.ctx.accountId,
        purpose: 'messenger',
      })
      const response = await callback({ code: 'LOGIN_CODE', state: unknown.state })
      expect(landing(response).searchParams.get('error')).toBe('state_already_used')
      expect(h.graph.calls).toHaveLength(0)
    })

    it('reports a cancelled login and still burns the state', async () => {
      const state = await stateFor('instagram')
      const cancelled = await callback({ error: 'access_denied', state })
      expect(landing(cancelled).searchParams.get('error')).toBe('login_cancelled')
      const retry = await callback({ code: 'LOGIN_CODE', state })
      expect(landing(retry).searchParams.get('error')).toBe('state_already_used')
    })

    it('sends the browser a code, never the error text, when the call to Meta blows up', async () => {
      const original = h.ctx.fetch
      h.ctx.fetch = async (input) => {
        throw new TypeError(`fetch failed: ${input}`)
      }
      try {
        const response = await callback({ code: 'LOGIN_CODE', state: await stateFor('messenger') })
        expect(Object.fromEntries(landing(response).searchParams)).toEqual({
          channel: 'messenger',
          error: 'meta_error',
        })
        expect(String(response.headers.location) + response.body).not.toMatch(
          /fetch failed|LOGIN_CODE|client_secret/,
        )
        expect(h.logs()).not.toMatch(/LOGIN_CODE|fetch failed/)
        expect(h.logs()).not.toContain(APP_SECRET)
      } finally {
        h.ctx.fetch = original
      }
    })

    it('refuses a token that belongs to another app', async () => {
      h.graph.on('GET', 'debug_token', debugTokenAnswer(0, { app_id: '999' }))
      expect(await login('messenger')).toMatchObject({ error: 'invalid_token' })
      expect(await h.sql`select 1 from page_selections`).toHaveLength(0)
    })

    it('says so when the person unticked a permission the connection needs', async () => {
      const scopes = ['pages_show_list', 'pages_messaging', 'instagram_basic']
      h.graph.on('GET', 'debug_token', debugTokenAnswer(0, { scopes }))
      expect(await login('messenger')).toMatchObject({ error: 'missing_permissions' })
      expect(await login('instagram')).toMatchObject({ error: 'missing_permissions' })
      expect(h.graph.callsTo('me/accounts')).toHaveLength(0)
      expect(h.logs()).toContain('instagram_manage_messages')
    })
  })

  describe('when there is nothing to choose', () => {
    it('tells apart no Pages, no role on the Page and no Instagram account', async () => {
      h.graph.on('GET', 'me/accounts', { data: [otherPage] })
      expect(await login('instagram')).toMatchObject({ error: 'no_instagram_account' })
      h.graph.on('GET', 'me/accounts', { data: [{ id: PAGE_ID, name: 'No role' }] })
      expect(await login('messenger')).toMatchObject({ error: 'no_page_role' })
      h.graph.on('GET', 'me/accounts', { data: [] })
      expect(await login('messenger')).toMatchObject({ error: 'no_pages' })
    })

    it('does not say there are no Pages when Meta failed to list them', async () => {
      h.graph.on('GET', 'me/accounts', () => graphError(2, {}, 500))
      expect(await login('messenger')).toMatchObject({ error: 'pages_lookup_failed' })
      // The Page without Instagram came from the portfolio, the rest of the list never came.
      h.graph
        .on('GET', 'me/businesses', { data: [{ id: '800000000000001', name: 'Portfolio' }] })
        .on('GET', '800000000000001/owned_pages', { data: [otherPage] })
        .on('GET', '800000000000001/client_pages', { data: [] })
      expect(await login('instagram')).toMatchObject({ error: 'pages_lookup_failed' })
    })
  })

  describe('choosing', () => {
    beforeEach(() => {
      h.graph.on('GET', 'me/accounts', { data: [page(), otherPage] })
    })

    it('shows the Pages without a token anywhere in the answer', async () => {
      await h.addConnection({
        channel: 'instagram',
        externalAccountId: INSTAGRAM_ID,
        externalParentId: PAGE_ID,
        status: 'needs_reauth',
      })
      const id = await selectionFor('instagram')
      const response = await h.api('GET', path(id))
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        id,
        channel: 'instagram',
        complete: true,
        withoutAccess: 0,
        expiresAt: expect.any(String),
        pages: [
          {
            id: PAGE_ID,
            name: 'Example Page',
            instagramUsername: 'example_store',
            selectable: true,
            connectionStatus: 'needs_reauth',
          },
          {
            id: OTHER_PAGE,
            name: 'Second Page',
            instagramUsername: null,
            selectable: false,
            connectionStatus: null,
          },
        ],
      })
      expect(response.body).not.toMatch(/TOKEN|v1\.k1\./)
      const minutes = (Date.parse(response.json().expiresAt) - Date.now()) / 60_000
      expect(minutes).toBeGreaterThan(14)
      expect(minutes).toBeLessThanOrEqual(15)
    })

    it('says when Pages may be missing from the list', async () => {
      h.graph
        .on('GET', 'me/accounts', { data: [page(), { id: OTHER_PAGE, name: 'No role' }] })
        .on('GET', 'me/businesses', () => graphError(2, {}, 500))
      const view = (await h.api('GET', path(await selectionFor('messenger')))).json()
      expect(view).toMatchObject({ complete: false, withoutAccess: 1 })
      expect(view.pages).toHaveLength(1)
    })

    it('stores the Page tokens encrypted and bound to this selection', async () => {
      const id = await selectionFor('messenger')
      const [row] = await h.sql`select encrypted_grant from page_selections`
      expect(row?.encrypted_grant).toMatch(/^v1\.k1\./)
      expect(row?.encrypted_grant).not.toContain('PAGE_TOKEN')
      const copy = '11111111-1111-4111-8111-111111111111'
      await h.sql`update page_selections set id = ${copy} where id = ${id}`
      expect((await h.api('GET', path(copy))).statusCode).toBe(500)
    })

    it('connects only the chosen Page and throws the selection away', async () => {
      const id = await selectionFor('messenger')
      const response = await choose(id, [OTHER_PAGE])
      expect(response.statusCode).toBe(200)
      const rows = await connections()
      expect(response.json()).toEqual({
        connected: [{ id: rows[0]?.id, pageId: OTHER_PAGE, displayName: 'Second Page' }],
        failed: [],
      })
      expect(response.body).not.toContain('TOKEN')

      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        channel: 'messenger',
        external_account_id: OTHER_PAGE,
        external_parent_id: null,
        authorized_by_user_id: USER_ID,
        token_expires_at: null,
        status: 'active',
      })
      expect(h.ctx.vault.decrypt(rows[0]?.encrypted_token, tokenContext(rows[0]?.id))).toBe(
        'SECOND_PAGE_TOKEN',
      )
      const subscriptions = h.graph.callsTo(/subscribed_apps$/)
      expect(subscriptions.map((call) => call.path)).toEqual([`${OTHER_PAGE}/subscribed_apps`])
      expect(subscriptions[0]?.headers.get('authorization')).toBe('Bearer SECOND_PAGE_TOKEN')
      expect(subscriptions[0]?.url.searchParams.get('subscribed_fields')).toContain(
        'message_echoes',
      )

      expect(await h.sql`select 1 from page_selections`).toHaveLength(0)
      expect((await h.api('GET', path(id))).statusCode).toBe(404)
      expect(h.logs()).not.toMatch(/PAGE_TOKEN/)
    })

    it('connects the Instagram account of the chosen Page', async () => {
      const response = await choose(await selectionFor('instagram'), [PAGE_ID])
      expect(response.json().connected).toEqual([
        expect.objectContaining({ pageId: PAGE_ID, displayName: 'example_store' }),
      ])
      const [row] = await connections()
      expect(row).toMatchObject({
        channel: 'instagram',
        external_account_id: INSTAGRAM_ID,
        external_parent_id: PAGE_ID,
        authorized_by_user_id: USER_ID,
        status: 'active',
      })
      expect(h.ctx.vault.decrypt(row?.encrypted_token, tokenContext(row?.id))).toBe('PAGE_TOKEN')
    })

    it.each(['active', 'blocked', 'needs_reauth'])(
      'keeps the wider Messenger fields when that channel is %s on the same Page',
      async (status) => {
        await h.addConnection({
          channel: 'messenger',
          externalAccountId: PAGE_ID,
          externalParentId: null,
          status,
        })
        await choose(await selectionFor('instagram'), [PAGE_ID])
        // The subscription replaces the field list of the Page instead of adding to it.
        const [call] = h.graph.callsTo(`${PAGE_ID}/subscribed_apps`)
        expect(call?.url.searchParams.get('subscribed_fields')).toContain('message_echoes')
      },
    )

    it('asks for comments only when they are turned on', async () => {
      const fields = async (channel: 'messenger' | 'instagram') => {
        h.graph.calls.length = 0
        await choose(await selectionFor(channel), [PAGE_ID])
        const [call] = h.graph.callsTo(`${PAGE_ID}/subscribed_apps`)
        return call?.url.searchParams.get('subscribed_fields')?.split(',')
      }
      const scopes = async (channel: string) => {
        const { url } = (await h.api('POST', '/connections/pages/login', { channel })).json()
        return new URL(url).searchParams.get('scope')
      }
      expect(await fields('messenger')).not.toContain('feed')
      expect(await scopes('instagram')).not.toContain('instagram_manage_comments')
      h.ctx.env.PAGE_COMMENTS = true
      try {
        expect(await fields('messenger')).toContain('feed')
        // The same Page serves both, and the last call replaces the list.
        expect(await fields('instagram')).toContain('feed')
        expect(await scopes('instagram')).toContain('instagram_manage_comments')
        expect(await scopes('messenger')).not.toContain('instagram_manage_comments')
      } finally {
        h.ctx.env.PAGE_COMMENTS = false
      }
    })

    it('leaves portfolios out of the login only when told to', async () => {
      const scopes = async () => {
        const body = { channel: 'messenger' }
        const { url } = (await h.api('POST', '/connections/pages/login', body)).json()
        return new URL(url).searchParams.get('scope')?.split(',')
      }
      expect(await scopes()).toContain('business_management')
      h.ctx.env.PAGE_PORTFOLIOS = false
      try {
        expect(await scopes()).not.toContain('business_management')
        expect(await scopes()).toContain('pages_messaging')
      } finally {
        h.ctx.env.PAGE_PORTFOLIOS = true
      }
    })

    it('keeps the selection for another try when Meta refuses one of the Pages', async () => {
      h.graph.on('POST', `${OTHER_PAGE}/subscribed_apps`, () => graphError(200))
      const id = await selectionFor('messenger')
      const response = await choose(id, [PAGE_ID, OTHER_PAGE])
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({
        connected: [{ pageId: PAGE_ID }],
        failed: [{ pageId: OTHER_PAGE, reason: 'permission_missing' }],
      })
      // An unsubscribed Page looks connected and never receives anything. Not saved.
      expect(await connections()).toHaveLength(1)

      h.graph.on('POST', `${OTHER_PAGE}/subscribed_apps`, { success: true })
      expect((await choose(id, [OTHER_PAGE])).json()).toMatchObject({ failed: [] })
      expect(await connections()).toHaveLength(2)
      expect((await h.api('GET', path(id))).statusCode).toBe(404)
    })

    it('does not count a Page as connected when Meta answers success false', async () => {
      h.graph.on('POST', `${PAGE_ID}/subscribed_apps`, { success: false })
      const response = await choose(await selectionFor('messenger'), [PAGE_ID])
      expect(response.statusCode).toBe(502)
      expect(response.json()).toMatchObject({
        error: 'subscription_failed',
        failed: [{ pageId: PAGE_ID }],
      })
      expect(await connections()).toHaveLength(0)
    })

    it('refuses a Page that is not in the selection or cannot be chosen', async () => {
      const id = await selectionFor('instagram')
      for (const pageIds of [['400000000000099'], [PAGE_ID, OTHER_PAGE], [], ['../me'], 'all']) {
        const response = await choose(id, pageIds)
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ error: 'invalid_request' })
      }
      expect(await connections()).toHaveLength(0)
      expect(h.graph.callsTo(/subscribed_apps$/)).toHaveLength(0)
    })

    it('forgets the selection after 15 minutes', async () => {
      const id = await selectionFor('messenger')
      await h.sql`update page_selections set expires_at = now() - interval '1 second'`
      expect((await h.api('GET', path(id))).json()).toEqual({ error: 'selection_not_found' })
      expect((await choose(id, [PAGE_ID])).statusCode).toBe(404)
      expect(await connections()).toHaveLength(0)
    })

    it('deletes the tokens of an abandoned choice, and nothing that is still open', async () => {
      await selectionFor('messenger')
      await h.sql`update page_selections set expires_at = now() - interval '1 second'`
      const open = await selectionFor('messenger')
      const elsewhere = '22222222-2222-4222-8222-222222222222'
      await h.sql`
        insert into page_selections (id, account_id, channel, encrypted_grant, expires_at)
        values (${elsewhere}, ${await h.addOtherAccount()}, 'messenger', 'v1', now())`
      await forgetExpiredSelections(h.ctx)
      const rows = await h.sql`select id from page_selections`
      expect(rows.map((row) => row.id).sort()).toEqual([open, elsewhere].sort())
    })

    it('needs the API key and an existing selection', async () => {
      const id = await selectionFor('messenger')
      for (const method of ['GET', 'POST'] as const) {
        const response = await h.app.inject({
          method,
          url: path(id),
          ...(method === 'POST' ? { payload: { pageIds: [PAGE_ID] } } : {}),
        })
        expect(response.statusCode).toBe(401)
      }
      expect((await h.api('GET', path(NO_SELECTION))).statusCode).toBe(404)
      expect((await h.api('GET', path('nope'))).statusCode).toBe(404)
      expect((await choose(NO_SELECTION, [PAGE_ID])).statusCode).toBe(404)
      expect(await connections()).toHaveLength(0)
    })

    it.each(['deauthorize', 'data-deletion'])(
      'goes away when that person calls %s before choosing',
      async (route) => {
        const id = await selectionFor('messenger')
        const signedRequest = await compliance.createSignedRequest(
          { algorithm: 'HMAC-SHA256', user_id: USER_ID },
          APP_SECRET,
        )
        const response = await h.app.inject({
          method: 'POST',
          url: `/compliance/${route}`,
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: `signed_request=${encodeURIComponent(signedRequest)}`,
        })
        expect(response.statusCode).toBe(200)
        expect((await choose(id, [PAGE_ID])).statusCode).toBe(404)
        expect(await h.sql`select 1 from page_selections`).toHaveLength(0)
      },
    )
  })
})
