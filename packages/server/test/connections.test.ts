import { compliance } from '@meta-messaging-kit/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { housekeeping, refreshTokens } from '../src/connections/refresh.ts'
import { tokenContext } from '../src/context.ts'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { graphError } from './helpers/fake-graph.ts'
import {
  APP_SECRET,
  createHarness,
  databaseUrl,
  debugTokenAnswer,
  type Harness,
  INSTAGRAM_ID,
  PAGE_ID,
  PHONE_NUMBER_ID,
  USER_ID,
  WABA_ID,
  whatsappMessage,
} from './helpers/harness.ts'

const DAY = 24 * 60 * 60 * 1000

describe.skipIf(databaseUrl === null)('connections', () => {
  let h: Harness

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await h.reset()
  })

  const connections = () =>
    h.sql`
      select id, channel, external_account_id, external_parent_id, encrypted_token,
             encrypted_pin, status, status_reason, token_expires_at, token_checked_at,
             authorized_by_user_id, last_refresh_error
      from connections order by created_at`

  describe('WhatsApp Embedded Signup', () => {
    beforeEach(() => {
      h.graph
        .on('*', 'oauth/access_token', { access_token: 'BUSINESS_TOKEN', token_type: 'bearer' })
        .on('GET', `${WABA_ID}/phone_numbers`, {
          data: [
            {
              id: PHONE_NUMBER_ID,
              display_phone_number: '+1 555-000-1111',
              verified_name: 'Example Store',
              status: 'PENDING',
              platform_type: 'NOT_APPLICABLE',
              code_verification_status: 'VERIFIED',
            },
          ],
        })
        .on('POST', `${WABA_ID}/subscribed_apps`, { success: true })
        .on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, status: 'PENDING' })
        .on('POST', `${PHONE_NUMBER_ID}/register`, { success: true })
        .on('GET', 'debug_token', debugTokenAnswer(Date.now() + 60 * DAY))
    })

    const signup = (body: unknown) => h.api('POST', '/connections/whatsapp/embedded-signup', body)

    it('exchanges the code, subscribes the app, registers the number and stores the token encrypted', async () => {
      const response = await signup({
        code: 'CODE_FROM_POPUP',
        wabaId: WABA_ID,
        phoneNumberId: PHONE_NUMBER_ID,
      })
      expect(response.statusCode).toBe(201)
      expect(response.json()).toMatchObject({
        channel: 'whatsapp',
        externalAccountId: PHONE_NUMBER_ID,
        displayName: 'Example Store',
      })
      expect(response.body).not.toContain('BUSINESS_TOKEN')

      expect(h.graph.callsTo(`${WABA_ID}/subscribed_apps`)).toHaveLength(1)
      expect(h.graph.callsTo(`${PHONE_NUMBER_ID}/register`)).toHaveLength(1)

      const [row] = await connections()
      expect(row).toMatchObject({
        channel: 'whatsapp',
        external_account_id: PHONE_NUMBER_ID,
        external_parent_id: WABA_ID,
        status: 'active',
      })
      expect(row?.encrypted_token).toMatch(/^v1\.k1\./)
      expect(row?.encrypted_token).not.toContain('BUSINESS_TOKEN')
      expect(row?.encrypted_pin).toMatch(/^v1\.k1\./)
      expect(h.ctx.vault.decrypt(row?.encrypted_token, tokenContext(row?.id))).toBe(
        'BUSINESS_TOKEN',
      )
      expect(new Date(row?.token_expires_at).getTime()).toBeGreaterThan(Date.now() + 59 * DAY)
      expect(h.logs()).not.toContain('BUSINESS_TOKEN')
      expect(h.logs()).not.toContain('CODE_FROM_POPUP')
    })

    it('lists the connection without any token', async () => {
      await signup({ code: 'CODE', wabaId: WABA_ID, phoneNumberId: PHONE_NUMBER_ID })
      const response = await h.api('GET', '/connections')
      expect(response.json().connections).toEqual([
        expect.objectContaining({ channel: 'whatsapp', status: 'active' }),
      ])
      expect(response.body).not.toMatch(/token"|v1\.k1\./i)
    })

    it('reconnecting the same number replaces the token instead of duplicating the row', async () => {
      await signup({ code: 'CODE', wabaId: WABA_ID, phoneNumberId: PHONE_NUMBER_ID })
      h.graph.on('*', 'oauth/access_token', { access_token: 'SECOND_TOKEN' })
      await signup({ code: 'CODE2', wabaId: WABA_ID, phoneNumberId: PHONE_NUMBER_ID })
      const rows = await connections()
      expect(rows).toHaveLength(1)
      expect(h.ctx.vault.decrypt(rows[0]?.encrypted_token, tokenContext(rows[0]?.id))).toBe(
        'SECOND_TOKEN',
      )
    })

    it('knows who the token speaks for, and forgets the person of the previous login', async () => {
      const body = { code: 'CODE', wabaId: WABA_ID, phoneNumberId: PHONE_NUMBER_ID }
      await signup(body)
      expect((await connections())[0]).toMatchObject({ authorized_by_user_id: USER_ID })

      h.graph.on('GET', 'debug_token', debugTokenAnswer(0, { user_id: '700000000000002' }))
      await signup(body)
      expect((await connections())[0]).toMatchObject({ authorized_by_user_id: '700000000000002' })

      // Unknown is better than wrong: a request from the previous person must not reach it.
      h.graph.on('GET', 'debug_token', () => graphError(2, {}, 503))
      expect((await signup(body)).statusCode).toBe(201)
      expect((await connections())[0]).toMatchObject({
        authorized_by_user_id: null,
        token_checked_at: null,
      })
    })

    it('refuses a number that is not in the account the token reaches', async () => {
      const response = await signup({
        code: 'CODE',
        wabaId: WABA_ID,
        phoneNumberId: '200000000000009',
      })
      expect(response.statusCode).toBe(422)
      expect(response.json()).toEqual({ error: 'phone_number_not_in_account' })
      expect(await connections()).toHaveLength(0)
    })

    it('answers with a stable reason, never with the text Meta sent', async () => {
      h.graph.on('*', 'oauth/access_token', () =>
        graphError(100, { message: 'This authorization code has expired. SECRET_DETAIL' }),
      )
      const response = await signup({ code: 'CODE', wabaId: WABA_ID })
      expect(response.statusCode).toBe(502)
      expect(response.json()).toMatchObject({ error: 'meta_error' })
      expect(response.body).not.toContain('SECRET_DETAIL')
      expect(await connections()).toHaveLength(0)
    })

    it('validates the ids and needs the API key', async () => {
      expect((await signup({ code: 'CODE', wabaId: '../me' })).statusCode).toBe(400)
      expect((await signup({ code: 'CODE', wabaId: '1' })).statusCode).toBe(400)
      const anonymous = await h.app.inject({
        method: 'POST',
        url: '/connections/whatsapp/embedded-signup',
        payload: { code: 'CODE', wabaId: WABA_ID },
      })
      expect(anonymous.statusCode).toBe(401)
    })
  })

  describe('disconnect', () => {
    it('unsubscribes the app, drops the token and keeps the history', async () => {
      const id = await h.addConnection()
      h.graph.on('DELETE', `${WABA_ID}/subscribed_apps`, { success: true })
      await h.postWebhook('whatsapp', whatsappMessage())
      await createInboxWorker(h.ctx).drain()

      const response = await h.api('DELETE', `/connections/${id}`)
      expect(response.json()).toEqual({ id, status: 'disconnected', unsubscribed: true })
      const [row] = await connections()
      expect(row).toMatchObject({ status: 'disconnected', encrypted_token: null })
      expect(await h.sql`select 1 from messages`).toHaveLength(1)
    })

    it('disconnects even when Meta refuses the unsubscribe', async () => {
      const id = await h.addConnection()
      h.graph.on('DELETE', `${WABA_ID}/subscribed_apps`, () => graphError(190, {}, 401))
      const response = await h.api('DELETE', `/connections/${id}`)
      expect(response.json()).toMatchObject({ status: 'disconnected', unsubscribed: false })
    })

    it('removes the Page subscription when its last channel is disconnected', async () => {
      const instagram = await h.addConnection({
        channel: 'instagram',
        externalAccountId: INSTAGRAM_ID,
        externalParentId: PAGE_ID,
      })
      const messenger = await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
      })
      h.graph.on('DELETE', `${PAGE_ID}/subscribed_apps`, { success: true })
      const path = `${PAGE_ID}/subscribed_apps`

      const first = await h.api('DELETE', `/connections/${messenger}`)
      expect(first.json()).toMatchObject({ unsubscribed: false })
      expect(h.graph.callsTo(path)).toHaveLength(0)

      const last = await h.api('DELETE', `/connections/${instagram}`)
      expect(last.json()).toMatchObject({ status: 'disconnected', unsubscribed: true })
      const [call] = h.graph.callsTo(path)
      expect(call?.method).toBe('DELETE')
      expect(call?.headers.get('authorization')).toBe('Bearer TOKEN_OF_THE_CONNECTION')
      expect(call?.url.search).not.toContain('TOKEN')
    })

    it('reports the subscription as left behind when Meta answers success false', async () => {
      const id = await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
      })
      h.graph.on('DELETE', `${PAGE_ID}/subscribed_apps`, { success: false })
      const response = await h.api('DELETE', `/connections/${id}`)
      expect(response.json()).toMatchObject({ status: 'disconnected', unsubscribed: false })
    })

    it('keeps the Page subscribed while the other channel still uses it', async () => {
      const instagram = await h.addConnection({
        channel: 'instagram',
        externalAccountId: INSTAGRAM_ID,
        externalParentId: PAGE_ID,
      })
      await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
      })
      const response = await h.api('DELETE', `/connections/${instagram}`)
      expect(response.json()).toMatchObject({ status: 'disconnected', unsubscribed: false })
      expect(h.graph.calls).toHaveLength(0)
    })
  })

  describe('token refresh job', () => {
    const exchange = () => h.graph.callsTo('oauth/access_token')

    it('renews a token close to its expiry and stores the expiry Meta reports', async () => {
      const id = await h.addConnection({ tokenExpiresAt: new Date(Date.now() + 5 * DAY) })
      const newExpiry = Date.now() + 58 * DAY
      h.graph
        .on('*', 'oauth/access_token', { access_token: 'RENEWED_TOKEN', expires_in: 5_184_000 })
        .on('GET', 'debug_token', debugTokenAnswer(newExpiry))

      expect(await refreshTokens(h.ctx)).toEqual({
        checked: 1,
        refreshed: 1,
        needsReauth: 0,
        failed: 0,
      })
      const [call] = exchange()
      expect(call?.url.searchParams.get('fb_exchange_token')).toBe('TOKEN_OF_THE_CONNECTION')
      expect(call?.url.searchParams.get('set_token_expires_in_60_days')).toBe('true')
      const [row] = await connections()
      expect(h.ctx.vault.decrypt(row?.encrypted_token, tokenContext(id))).toBe('RENEWED_TOKEN')
      expect(Math.abs(new Date(row?.token_expires_at).getTime() - newExpiry)).toBeLessThan(1000)
      expect(row?.status).toBe('active')
    })

    it('leaves alone tokens that never expire or are far from expiring', async () => {
      await h.addConnection({ tokenExpiresAt: null })
      await h.addConnection({
        externalAccountId: '200000000000002',
        tokenExpiresAt: new Date(Date.now() + 40 * DAY),
      })
      expect(await refreshTokens(h.ctx)).toMatchObject({ refreshed: 0, failed: 0 })
      expect(exchange()).toHaveLength(0)
    })

    it('asks again about a token that nobody could describe at the login', async () => {
      await h.addConnection({ tokenChecked: false })
      h.graph.on('GET', 'debug_token', () => graphError(2, {}, 503))
      expect(await refreshTokens(h.ctx)).toMatchObject({ checked: 1, failed: 1 })
      expect((await connections())[0]).toMatchObject({ status: 'active', token_checked_at: null })

      const expiresAt = Date.now() + 40 * DAY
      h.graph.on('GET', 'debug_token', debugTokenAnswer(expiresAt))
      expect(await refreshTokens(h.ctx)).toEqual({
        checked: 1,
        refreshed: 0,
        needsReauth: 0,
        failed: 0,
      })
      const [row] = await connections()
      expect(row).toMatchObject({ authorized_by_user_id: USER_ID, last_refresh_error: null })
      expect(Math.abs(new Date(row?.token_expires_at).getTime() - expiresAt)).toBeLessThan(1000)
      expect(exchange()).toHaveLength(0)

      // Known now, so the next run has nothing to ask.
      const calls = h.graph.calls.length
      await refreshTokens(h.ctx)
      expect(h.graph.calls).toHaveLength(calls)
    })

    it('renews at once a token that turns out to be close to its expiry', async () => {
      const id = await h.addConnection({ tokenChecked: false })
      h.graph
        .on('GET', 'debug_token', debugTokenAnswer(Date.now() + 3 * DAY))
        .on('*', 'oauth/access_token', { access_token: 'RENEWED_TOKEN', expires_in: 5_184_000 })
      expect(await refreshTokens(h.ctx)).toMatchObject({ refreshed: 1 })
      const [row] = await connections()
      expect(h.ctx.vault.decrypt(row?.encrypted_token, tokenContext(id))).toBe('RENEWED_TOKEN')
    })

    it('asks for a reconnect when that token turns out to be invalid', async () => {
      await h.addConnection({ tokenChecked: false })
      h.graph.on('GET', 'debug_token', debugTokenAnswer(0, { is_valid: false }))
      expect(await refreshTokens(h.ctx)).toMatchObject({ needsReauth: 1 })
      expect((await connections())[0]).toMatchObject({ status: 'needs_reauth' })
    })

    it('does not ask for a new login when it is the app secret that Meta refuses', async () => {
      await h.addConnection({ tokenChecked: false })
      // The same code of a dead token, in a call that is authenticated as the app.
      h.graph.on('GET', 'debug_token', () => graphError(190))
      expect(await refreshTokens(h.ctx)).toMatchObject({ needsReauth: 0, failed: 1 })
      expect((await connections())[0]).toMatchObject({
        status: 'active',
        last_refresh_error: 'app_credentials_refused',
      })
      expect(h.logs()).toContain('app_credentials_refused')
    })

    it('keeps the connection active on a transient failure', async () => {
      await h.addConnection({ tokenExpiresAt: new Date(Date.now() + 5 * DAY) })
      for (const failure of [graphError(2, {}, 503), graphError(4, {}, 400)]) {
        h.graph.on('*', 'oauth/access_token', () => failure)
        expect(await refreshTokens(h.ctx)).toMatchObject({ failed: 1, needsReauth: 0 })
        const [row] = await connections()
        expect(row?.status).toBe('active')
        expect(row?.last_refresh_error).toBeTruthy()
        expect(h.ctx.vault.decrypt(row?.encrypted_token, tokenContext(row?.id))).toBe(
          'TOKEN_OF_THE_CONNECTION',
        )
      }
    })

    it('asks for a reconnect only when Meta says the token is dead', async () => {
      await h.addConnection({ tokenExpiresAt: new Date(Date.now() + 5 * DAY) })
      h.graph.on('*', 'oauth/access_token', () => graphError(190, { error_subcode: 460 }, 400))
      expect(await refreshTokens(h.ctx)).toMatchObject({ needsReauth: 1, failed: 0 })
      const [row] = await connections()
      expect(row).toMatchObject({ status: 'needs_reauth', status_reason: 'token_expired' })
    })

    it('takes the connection down for code 102 too, and for nothing else Meta answers', async () => {
      await h.addConnection({ tokenExpiresAt: new Date(Date.now() + 5 * DAY) })
      for (const code of [1, 4, 10, 100, 200, 368, 613]) {
        h.graph.on('*', 'oauth/access_token', () => graphError(code))
        expect(await refreshTokens(h.ctx)).toMatchObject({ failed: 1, needsReauth: 0 })
        expect((await connections())[0]?.status).toBe('active')
      }
      h.graph.on('*', 'oauth/access_token', () => graphError(102, {}, 401))
      expect(await refreshTokens(h.ctx)).toMatchObject({ needsReauth: 1 })
      expect((await connections())[0]?.status).toBe('needs_reauth')
    })

    it('keeps the token out of the logs when the network error carries the full URL', async () => {
      await h.addConnection({ tokenExpiresAt: new Date(Date.now() + 5 * DAY) })
      const original = h.ctx.fetch
      h.ctx.fetch = async (input) => {
        throw new TypeError(`fetch failed: ${input}`)
      }
      try {
        expect(await refreshTokens(h.ctx)).toMatchObject({ failed: 1, needsReauth: 0 })
      } finally {
        h.ctx.fetch = original
      }
      const [row] = await connections()
      expect(row?.status).toBe('active')
      expect(h.logs()).toContain('token refresh failed')
      expect(h.logs()).not.toContain('TOKEN_OF_THE_CONNECTION')
      expect(h.logs()).not.toContain(APP_SECRET)
      expect(String(row?.last_refresh_error)).not.toMatch(/TOKEN|http/)
    })

    it('marks an already expired token without calling Meta', async () => {
      await h.addConnection({ tokenExpiresAt: new Date(Date.now() - DAY) })
      expect(await refreshTokens(h.ctx)).toMatchObject({ needsReauth: 1 })
      expect(h.graph.calls).toHaveLength(0)
    })

    it('runs from the admin route', async () => {
      const response = await h.api('POST', '/admin/tokens/refresh')
      expect(response.json()).toEqual({ checked: 0, refreshed: 0, needsReauth: 0, failed: 0 })
    })
  })

  it('deletes what is past its time, and only from this account', async () => {
    const connectionId = await h.addConnection()
    const other = await h.addOtherAccount()
    for (const accountId of [h.ctx.accountId, other]) {
      for (const age of ['1 hour', '60 days']) {
        await h.sql`
          insert into inbox
            (account_id, connection_id, channel, kind, dedupe_key, lane_key, order_at, payload,
             state, finished_at)
          values
            (${accountId}, ${connectionId}, 'whatsapp', 'unknown', ${age}, 'c:old', now(), '{}',
             'done', now() - ${age}::interval)`
        await h.sql`
          insert into pending_statuses (account_id, channel, external_id, status, created_at)
          values (${accountId}, 'whatsapp', 'wamid.OLD', 'read', now() - ${age}::interval)`
        await h.sql`
          insert into oauth_nonces (nonce, account_id, purpose, expires_at)
          values (${`${accountId}:${age}`}, ${accountId}, 'messenger', now() - ${age}::interval)`
      }
    }
    await housekeeping(h.ctx)
    for (const table of ['inbox', 'pending_statuses', 'oauth_nonces']) {
      const rows = await h.sql<{ account_id: string; count: number }[]>`
        select account_id, count(*)::int as count from ${h.sql(table)} group by account_id`
      expect(Object.fromEntries(rows.map((row) => [row.account_id, row.count]))).toEqual({
        [h.ctx.accountId]: 1,
        [other]: 2,
      })
    }
  })

  it.each(['deleted', 'edited', 'reaction'])(
    'waits for the message of a pending %s as long as Meta may still deliver it',
    async (status) => {
      for (const age of ['7 days', '9 days']) {
        await h.sql`
        insert into pending_statuses (account_id, channel, external_id, status, created_at)
        values (${h.ctx.accountId}, 'whatsapp', ${age}, ${status}, now() - ${age}::interval)`
      }
      await housekeeping(h.ctx)
      expect(await h.sql`select external_id from pending_statuses`).toEqual([
        { external_id: '7 days' },
      ])
    },
  )

  describe('compliance callbacks', () => {
    const form = (signedRequest: string) => ({
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: `signed_request=${encodeURIComponent(signedRequest)}`,
    })
    const signed = (userId: string, { secret = APP_SECRET, at = Date.now() } = {}) =>
      compliance.createSignedRequest(
        { algorithm: 'HMAC-SHA256', user_id: userId, issued_at: Math.floor(at / 1000) },
        secret,
      )

    async function seedTwoPeople() {
      const mine = await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
        authorizedByUserId: USER_ID,
      })
      const theirs = await h.addConnection({ authorizedByUserId: '700000000000002' })
      await h.postWebhook('whatsapp', whatsappMessage())
      await h.postWebhook('messenger', {
        object: 'page',
        entry: [
          {
            id: PAGE_ID,
            time: Date.now(),
            messaging: [
              {
                sender: { id: '600000000000001' },
                recipient: { id: PAGE_ID },
                timestamp: Date.now(),
                message: { mid: 'm_DELETE_ME', text: 'private' },
              },
            ],
          },
        ],
      })
      await createInboxWorker(h.ctx).drain()
      return { mine, theirs }
    }
    const count = async (table: string, connectionId: string) => {
      const [row] = await h.sql<{ count: number }[]>`
        select count(*)::int as count from ${h.sql(table)} where connection_id = ${connectionId}`
      return row?.count ?? 0
    }

    it('deletes the connections of that person with their messages, and nothing else', async () => {
      const { mine, theirs } = await seedTwoPeople()
      expect(await count('messages', mine)).toBe(1)
      // The new text of a message that never got here.
      await h.postWebhook('messenger', {
        object: 'page',
        entry: [
          {
            id: PAGE_ID,
            time: Date.now(),
            messaging: [
              {
                sender: { id: '600000000000001' },
                recipient: { id: PAGE_ID },
                timestamp: Date.now(),
                message_edit: { mid: 'm_NEVER_SEEN', text: 'private too', num_edit: 1 },
              },
            ],
          },
        ],
      })
      await createInboxWorker(h.ctx).drain()
      expect(await count('pending_statuses', mine)).toBe(1)

      const response = await h.app.inject({
        method: 'POST',
        url: '/compliance/data-deletion',
        ...form(await signed(USER_ID)),
      })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body.confirmation_code).toMatch(/^[\w-]{6,}$/)
      expect(body.url).toBe(
        `https://api.example.com/compliance/data-deletion/${body.confirmation_code}`,
      )

      const left = await connections()
      expect(left.map((row) => row.id)).toEqual([theirs])
      for (const table of ['messages', 'conversations', 'inbox', 'outbox', 'pending_statuses']) {
        expect(await count(table, mine)).toBe(0)
      }
      expect(
        await h.sql`select 1 from queue_lanes where lane_key like ${`%${mine}%`}`,
      ).toHaveLength(0)
      expect(await count('messages', theirs)).toBe(1)
      expect(await count('conversations', theirs)).toBe(1)

      const status = await h.app.inject({
        method: 'GET',
        url: `/compliance/data-deletion/${body.confirmation_code}`,
      })
      expect(status.statusCode).toBe(200)
      expect(status.json()).toMatchObject({ status: 'completed' })
      expect(status.body).not.toContain(USER_ID)
    })

    it('deletes even when it runs into a worker that is storing a message', async () => {
      const { mine } = await seedTwoPeople()
      const request = form(await signed(USER_ID))
      const deletion = await h.sql.begin(async (tx) => {
        // What a worker holds while it finishes a job...
        await tx`select 1 from inbox where connection_id = ${mine} for update`
        const pending = h.app.inject({
          method: 'POST',
          url: '/compliance/data-deletion',
          ...request,
        })
        const running = pending.then((response) => response)
        for (let waiting = 0; waiting === 0; ) {
          const [row] = await h.sql<{ count: number }[]>`
            select count(*)::int as count from pg_locks where not granted`
          waiting = row?.count ?? 0
        }
        // ...and what storing the message needs. Postgres has to cancel one of the two.
        await tx`select 1 from connections where id = ${mine} for key share`
        return { running }
      })
      expect((await deletion.running).statusCode).toBe(200)
      expect((await connections()).map((row) => row.id)).not.toContain(mine)
    })

    it('refuses a forged, unsigned or missing signed_request and deletes nothing', async () => {
      await seedTwoPeople()
      const valid = await signed(USER_ID)
      const [, payload] = valid.split('.')
      const attempts = [
        form(await signed(USER_ID, { secret: 'not-the-app-secret' })),
        form(`AAAA.${payload}`),
        form(payload as string),
        form(''),
        { headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'other=1' },
        {
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({ user_id: USER_ID }),
        },
      ]
      for (const url of ['/compliance/data-deletion', '/compliance/deauthorize']) {
        for (const attempt of attempts) {
          const response = await h.app.inject({ method: 'POST', url, ...attempt })
          expect(response.statusCode).toBe(400)
        }
      }
      const rows = await connections()
      expect(rows).toHaveLength(2)
      expect(rows.every((row) => row.status === 'active' && row.encrypted_token)).toBe(true)
      expect(await h.sql`select 1 from deletion_requests`).toHaveLength(0)
    })

    it('refuses a signed_request with another algorithm', async () => {
      await seedTwoPeople()
      const request = await compliance.createSignedRequest(
        { algorithm: 'none', user_id: USER_ID },
        APP_SECRET,
      )
      const response = await h.app.inject({
        method: 'POST',
        url: '/compliance/data-deletion',
        ...form(request),
      })
      expect(response.statusCode).toBe(400)
      expect(await connections()).toHaveLength(2)
    })

    it('answers with a code even when that person has nothing here', async () => {
      const response = await h.app.inject({
        method: 'POST',
        url: '/compliance/data-deletion',
        ...form(await signed('700000000000099')),
      })
      expect(response.statusCode).toBe(200)
      expect(response.json().confirmation_code).toBeTruthy()
    })

    it('answers 404 for an unknown confirmation code', async () => {
      const response = await h.app.inject({
        method: 'GET',
        url: '/compliance/data-deletion/NOT_A_REAL_CODE',
      })
      expect(response.statusCode).toBe(404)
    })

    it('on deauthorize, revokes the connections of that person and drops their tokens', async () => {
      const { mine, theirs } = await seedTwoPeople()
      const response = await h.app.inject({
        method: 'POST',
        url: '/compliance/deauthorize',
        ...form(await signed(USER_ID)),
      })
      expect(response.statusCode).toBe(200)
      const rows = await connections()
      expect(rows.find((row) => row.id === mine)).toMatchObject({
        status: 'revoked',
        encrypted_token: null,
      })
      expect(rows.find((row) => row.id === theirs)).toMatchObject({ status: 'active' })
      // History stays: deauthorizing is not a deletion request.
      expect(await count('messages', mine)).toBe(1)
    })

    describe('on deauthorize, what the removal is about', () => {
      beforeEach(async () => {
        const { mine } = await seedTwoPeople()
        await h.sql`
          insert into page_selections
            (id, account_id, channel, authorized_by_user_id, encrypted_grant, expires_at)
          values
            (${mine}, ${h.ctx.accountId}, 'messenger', ${USER_ID}, 'v1', now() + interval '1 hour')`
      })
      const deauthorize = async (signedRequest: string) => {
        const url = '/compliance/deauthorize'
        const response = await h.app.inject({ method: 'POST', url, ...form(signedRequest) })
        const selections = await h.sql`select 1 from page_selections`
        return { ...response.json(), selections: selections.length }
      }

      it('leaves alone what came from a later login', async () => {
        const before = await signed(USER_ID, { at: Date.now() - 60_000 })
        expect(await deauthorize(before)).toEqual({ revoked: 0, selections: 1 })
        expect((await connections()).map((row) => row.status)).toEqual(['active', 'active'])
        expect(await deauthorize(await signed(USER_ID))).toEqual({ revoked: 1, selections: 0 })
      })

      it('counts up to the end of the second Meta names', async () => {
        const second = Math.floor(Date.now() / 1000) * 1000
        const last = () => h.sql`${new Date(second)}::timestamptz + interval '999999 microseconds'`
        await h.sql`update connections set activated_at = ${last()}`
        await h.sql`update page_selections set created_at = ${last()}`
        const removal = await signed(USER_ID, { at: second })
        expect(await deauthorize(removal)).toEqual({ revoked: 1, selections: 0 })
      })

      it('counts for everything when Meta does not say when', async () => {
        const removal = await compliance.createSignedRequest(
          { algorithm: 'HMAC-SHA256', user_id: USER_ID },
          APP_SECRET,
        )
        expect(await deauthorize(removal)).toEqual({ revoked: 1, selections: 0 })
      })
    })
  })
})
