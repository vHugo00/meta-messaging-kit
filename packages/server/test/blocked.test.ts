import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { refreshTokens } from '../src/connections/refresh.ts'
import { pinContext } from '../src/context.ts'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { createOutboxWorker } from '../src/outbox/sender.ts'
import { type GraphCall, graphError } from './helpers/fake-graph.ts'
import {
  APP_ID,
  CUSTOMER,
  createHarness,
  databaseUrl,
  type Harness,
  PAGE_ID,
  PHONE_NUMBER_ID,
  WABA_ID,
  whatsappMessage,
  whatsappStatus,
} from './helpers/harness.ts'

const SEND_PATH = `${PHONE_NUMBER_ID}/messages`
const REGISTER_PATH = `${PHONE_NUMBER_ID}/register`
const HOUR = 60 * 60 * 1000

const template = { type: 'template', name: 'order_update', language: 'pt_BR' }
const text = { type: 'text', text: 'Hello' }

/** What Meta answers about a number that can send. */
const HEALTHY = {
  id: PHONE_NUMBER_ID,
  status: 'CONNECTED',
  health_status: { can_send_message: 'AVAILABLE', entities: [] },
}

function blockedEntity(type: string, errorCode?: number) {
  return {
    entity_type: type,
    can_send_message: 'BLOCKED',
    ...(errorCode ? { errors: [{ error_code: errorCode, error_description: 'No' }] } : {}),
  }
}

function blockedHealth(errorCode?: number) {
  return {
    id: PHONE_NUMBER_ID,
    status: 'CONNECTED',
    health_status: {
      can_send_message: 'BLOCKED',
      entities: [blockedEntity('WABA', errorCode)],
    },
  }
}

/** The PIN is six random digits, which can also turn up inside a timestamp, a duration or an id. */
function withoutLogNumbers(logs: string): string {
  return logs
    .replace(/"(time|pid|responseTime)":[\d.]+/g, '"$1":0')
    .replace(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, 'uuid')
}

describe.skipIf(databaseUrl === null)('blocked connections', () => {
  let h: Harness
  let keys = 0

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await h.reset()
    let sent = 0
    h.graph.on('POST', SEND_PATH, () => {
      sent += 1
      return { body: { messages: [{ id: `wamid.SENT${sent}` }] } }
    })
  })

  const inbox = () => createInboxWorker(h.ctx).drain()
  const outbox = () => createOutboxWorker(h.ctx, { backoff: () => 0 }).drain()

  const send = (connectionId: string, message: unknown) => {
    keys += 1
    return h.api(
      'POST',
      '/messages',
      { connectionId, to: CUSTOMER, message },
      { 'idempotency-key': `blocked-test-${keys}` },
    )
  }
  const customerWrites = async () => {
    await h.postWebhook('whatsapp', whatsappMessage())
    await inbox()
  }
  const refused = async (errorCode: number, at = Date.now() + 1000) => {
    await h.postWebhook('whatsapp', whatsappStatus('wamid.ANY', 'failed', { errorCode, at }))
    await h.sql`update inbox set dedupe_key = gen_random_uuid()::text`
    await inbox()
  }
  const stateOf = async (id: string) => {
    const [row] = await h.sql`
      select status, status_reason from connections where id = ${id}`
    return row
  }
  const message = async (id: string) => (await h.api('GET', `/messages/${id}`)).json()
  const check = (id: string) => h.api('POST', `/connections/${id}/check`)

  describe('a refusal that is about the account', () => {
    it('stops templates on a payment problem and keeps answering customers', async () => {
      const id = await h.addConnection()
      await customerWrites()
      // Meta accepts the send. The refusal only shows up later, in the status webhook.
      const first = (await send(id, template)).json()
      await outbox()
      await h.postWebhook(
        'whatsapp',
        whatsappStatus('wamid.SENT1', 'failed', { errorCode: 131042, at: Date.now() + 1000 }),
      )
      await inbox()
      expect(await message(first.id)).toMatchObject({
        status: 'failed',
        errorReason: 'payment_issue',
      })
      expect(await stateOf(id)).toEqual({ status: 'blocked', status_reason: 'payment_issue' })

      const another = await send(id, template)
      expect(another.statusCode).toBe(409)
      expect(another.json()).toEqual({ error: 'connection_blocked', reason: 'payment_issue' })

      // Free form answers still go out while the monthly free tier lasts.
      const answer = await send(id, text)
      expect(answer.statusCode).toBe(202)
      await outbox()
      expect(await message(answer.json().id)).toMatchObject({ status: 'sent' })
    })

    it.each([
      [133010, 'phone_not_registered'],
      [131031, 'account_restricted'],
      [368, 'account_restricted'],
    ])('stops everything after error %i on a send', async (code, reason) => {
      const id = await h.addConnection()
      await customerWrites()
      const queued = [await send(id, text), await send(id, text)].map((r) => r.json().id)
      h.graph.on('POST', SEND_PATH, () => graphError(code))
      await outbox()

      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(1)
      expect(await stateOf(id)).toEqual({ status: 'blocked', status_reason: reason })
      expect(await message(queued[0])).toMatchObject({ status: 'failed', errorReason: reason })
      // What was already in the queue does not bother Meta again.
      expect(await message(queued[1])).toMatchObject({
        status: 'failed',
        errorReason: 'connection_blocked',
      })
      const next = await send(id, text)
      expect(next.statusCode).toBe(409)
      expect(next.json()).toEqual({ error: 'connection_blocked', reason })
    })

    it('stops the templates that were already in the queue when the payment fails', async () => {
      const id = await h.addConnection()
      await customerWrites()
      const queued = [await send(id, template), await send(id, text)].map((r) => r.json().id)
      await refused(131042)
      await outbox()
      expect(await message(queued[0])).toMatchObject({
        status: 'failed',
        errorReason: 'connection_blocked',
      })
      expect(await message(queued[1])).toMatchObject({ status: 'sent' })
      expect(h.graph.callsTo(SEND_PATH).map((call) => call.body)).toEqual([
        expect.objectContaining({ type: 'text' }),
      ])
    })

    it('leaves the connection alone when the refusal is about one message', async () => {
      const id = await h.addConnection()
      for (const code of [131026, 131049, 131047, 130472, 132015]) await refused(code)
      expect(await stateOf(id)).toEqual({ status: 'active', status_reason: null })
    })

    it('ignores a refusal older than the moment the connection became active', async () => {
      const id = await h.addConnection()
      await refused(133010, Date.now() - HOUR)
      expect(await stateOf(id)).toEqual({ status: 'active', status_reason: null })
    })

    it('lets a stricter block replace a payment problem, never the other way around', async () => {
      const id = await h.addConnection()
      await refused(131042)
      await refused(131031)
      expect(await stateOf(id)).toMatchObject({ status_reason: 'account_restricted' })
      await refused(131042)
      expect(await stateOf(id)).toMatchObject({ status_reason: 'account_restricted' })
    })

    it('does not touch a connection that is no longer connected', async () => {
      const id = await h.addConnection({ status: 'needs_reauth', statusReason: 'token_expired' })
      await refused(131042)
      expect(await stateOf(id)).toEqual({ status: 'needs_reauth', status_reason: 'token_expired' })
    })

    it('keeps receiving while blocked, and keeps the token fresh', async () => {
      const DAY = 24 * HOUR
      const id = await h.addConnection({
        status: 'blocked',
        statusReason: 'account_restricted',
        tokenExpiresAt: new Date(Date.now() + 5 * DAY),
      })
      await customerWrites()
      expect(await h.sql`select 1 from messages`).toHaveLength(1)

      h.graph.on('*', 'oauth/access_token', { access_token: 'RENEWED', expires_in: 5_184_000 })
      expect(await refreshTokens(h.ctx)).toMatchObject({ refreshed: 1 })
      expect(await stateOf(id)).toMatchObject({ status: 'blocked' })
    })

    it('needs a new token when the old one dies while blocked', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
      await customerWrites()
      await send(id, text)
      h.graph.on('POST', SEND_PATH, () => graphError(190, {}, 401))
      await outbox()
      expect(await stateOf(id)).toMatchObject({ status: 'needs_reauth' })
    })

    it('stays subscribed while a blocked number of the same WABA still receives', async () => {
      const id = await h.addConnection()
      await h.addConnection({ externalAccountId: '200000000000002', status: 'blocked' })
      const response = await h.api('DELETE', `/connections/${id}`)
      expect(response.json()).toMatchObject({ status: 'disconnected', unsubscribed: false })
      expect(h.graph.calls).toHaveLength(0)
    })
  })

  describe('checking again', () => {
    it('reactivates a number Meta says can send, and ignores the refusals from before', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
      const [before] = await h.sql<{ now: Date }[]>`select now()`
      h.graph.on('GET', PHONE_NUMBER_ID, HEALTHY)

      const response = await check(id)
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ id, status: 'active', statusReason: null })
      expect(await stateOf(id)).toEqual({ status: 'active', status_reason: null })
      expect(h.graph.callsTo(REGISTER_PATH)).toHaveLength(0)

      await refused(131042, before?.now.getTime())
      expect(await stateOf(id)).toMatchObject({ status: 'active' })
      expect((await send(id, template)).statusCode).toBe(202)
    })

    it('stays blocked, with the reason, while Meta still refuses', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
      // The code of a payment problem in this answer is not documented: the reason we have stays.
      h.graph.on('GET', PHONE_NUMBER_ID, blockedHealth(999001))
      expect((await check(id)).json()).toMatchObject({
        status: 'blocked',
        statusReason: 'payment_issue',
      })
      h.graph.on('GET', PHONE_NUMBER_ID, blockedHealth(131031))
      expect((await check(id)).json()).toMatchObject({
        status: 'blocked',
        statusReason: 'account_restricted',
      })
    })

    it('keeps answering customers when what it finds is a payment problem', async () => {
      const id = await h.addConnection()
      await customerWrites()
      h.graph.on('GET', PHONE_NUMBER_ID, blockedHealth(141006))
      expect((await check(id)).json()).toMatchObject({
        status: 'blocked',
        statusReason: 'payment_issue',
      })
      expect((await send(id, template)).statusCode).toBe(409)
      expect((await send(id, text)).statusCode).toBe(202)
    })

    it('finds out that an active number cannot send', async () => {
      const id = await h.addConnection()
      h.graph.on('GET', PHONE_NUMBER_ID, blockedHealth())
      expect((await check(id)).json()).toMatchObject({
        status: 'blocked',
        statusReason: 'sending_blocked',
      })
      expect((await send(id, template)).json()).toEqual({
        error: 'connection_blocked',
        reason: 'sending_blocked',
      })
    })

    it('registers a number that lost its registration, with the PIN it had', async () => {
      const id = await h.addConnection({
        status: 'blocked',
        statusReason: 'phone_not_registered',
        pin: '482913',
      })
      // Meta can answer CONNECTED for a number that refuses every send with 133010.
      h.graph.on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, status: 'CONNECTED' })
      h.graph.on('POST', REGISTER_PATH, { success: true })
      expect((await check(id)).json()).toMatchObject({ status: 'active' })
      const [call] = h.graph.callsTo(REGISTER_PATH)
      expect(call?.body).toEqual({ messaging_product: 'whatsapp', pin: '482913' })
      expect(withoutLogNumbers(h.logs())).not.toContain('482913')
    })

    it.each([
      ['a refused send', 'phone_not_registered', blockedHealth(141006)],
      ['the status', null, { ...blockedHealth(141006), status: 'DISCONNECTED' }],
      [
        'the health',
        null,
        {
          id: PHONE_NUMBER_ID,
          status: 'CONNECTED',
          health_status: {
            can_send_message: 'BLOCKED',
            entities: [blockedEntity('PHONE_NUMBER', 141000), blockedEntity('WABA', 141006)],
          },
        },
      ],
      [
        'a refused send and the health',
        'phone_not_registered',
        {
          id: PHONE_NUMBER_ID,
          status: 'CONNECTED',
          health_status: {
            can_send_message: 'BLOCKED',
            entities: [blockedEntity('PHONE_NUMBER', 133010), blockedEntity('WABA', 141006)],
          },
        },
      ],
    ])(
      'registers a number and keeps its other problem, told by %s',
      async (_by, statusReason, answer) => {
        const id = await h.addConnection({
          status: statusReason === null ? 'active' : 'blocked',
          statusReason,
        })
        h.graph.on('POST', REGISTER_PATH, { success: true })
        h.graph.on('GET', PHONE_NUMBER_ID, answer)
        expect((await check(id)).json()).toMatchObject({
          status: 'blocked',
          statusReason: 'payment_issue',
        })
        expect(h.graph.callsTo(REGISTER_PATH)).toHaveLength(1)
      },
    )

    it.each([
      ['a code we do not know', blockedHealth(999001)],
      ['its status', { id: PHONE_NUMBER_ID, status: 'RESTRICTED' }],
      [
        'a code we do not know, next to the lost registration',
        {
          id: PHONE_NUMBER_ID,
          status: 'CONNECTED',
          health_status: {
            can_send_message: 'BLOCKED',
            entities: [blockedEntity('PHONE_NUMBER', 141000), blockedEntity('WABA', 999001)],
          },
        },
      ],
    ])(
      'registers a number and stays blocked while Meta still blocks it, told by %s',
      async (_by, answer) => {
        const id = await h.addConnection({
          status: 'blocked',
          statusReason: 'phone_not_registered',
        })
        h.graph.on('POST', REGISTER_PATH, { success: true })
        h.graph.on('GET', PHONE_NUMBER_ID, answer)
        expect((await check(id)).json()).toMatchObject({
          status: 'blocked',
          statusReason: 'sending_blocked',
        })
        h.graph.on('GET', PHONE_NUMBER_ID, HEALTHY)
        expect((await check(id)).json()).toMatchObject({ status: 'active' })
        expect(h.graph.callsTo(REGISTER_PATH)).toHaveLength(1)
      },
    )

    it('keeps the PIN when the answer of the registration gets lost', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'phone_not_registered' })
      h.graph.on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, status: 'DISCONNECTED' })
      h.graph.on('POST', REGISTER_PATH, () => {
        throw new TypeError('fetch failed')
      })
      expect((await check(id)).statusCode).toBe(502)
      h.graph.on('POST', REGISTER_PATH, { success: true })
      expect((await check(id)).json()).toMatchObject({ status: 'active' })
      // Meta may have taken the first one, and a different PIN is refused from then on.
      const pins = h.graph.callsTo(REGISTER_PATH).map((call) => (call.body as { pin: string }).pin)
      expect(pins).toHaveLength(2)
      expect(pins[1]).toBe(pins[0])
      expect(withoutLogNumbers(h.logs())).not.toContain(pins[0])
    })

    it('does not register a number whose connection ended while Meta was answering', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'phone_not_registered' })
      h.graph.on('GET', PHONE_NUMBER_ID, async () => {
        await h.sql`update connections set status = 'disconnected', encrypted_token = null`
        return { body: { id: PHONE_NUMBER_ID, status: 'DISCONNECTED' } }
      })
      expect((await check(id)).statusCode).toBe(409)
      expect(h.graph.callsTo(REGISTER_PATH)).toHaveLength(0)
      const [row] = await h.sql`select encrypted_pin from connections`
      expect(row?.encrypted_pin).toBeNull()
    })

    it('creates and stores a PIN when it had none', async () => {
      const id = await h.addConnection()
      h.graph.on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, status: 'DISCONNECTED' })
      h.graph.on('POST', REGISTER_PATH, { success: true })
      expect((await check(id)).json()).toMatchObject({ status: 'active' })
      const [call] = h.graph.callsTo(REGISTER_PATH) as [GraphCall]
      const [row] = await h.sql`select encrypted_pin from connections where id = ${id}`
      expect(h.ctx.vault.decrypt(row?.encrypted_pin, pinContext(id))).toBe(
        (call.body as { pin: string }).pin,
      )
    })

    it('never registers a number that also lives in the phone app', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'phone_not_registered' })
      h.graph.on('GET', PHONE_NUMBER_ID, {
        id: PHONE_NUMBER_ID,
        status: 'CONNECTED',
        is_on_biz_app: true,
        health_status: {
          can_send_message: 'BLOCKED',
          entities: [blockedEntity('PHONE_NUMBER', 141000)],
        },
      })
      expect((await check(id)).json()).toMatchObject({
        status: 'blocked',
        statusReason: 'phone_not_registered',
      })
      expect(h.graph.callsTo(REGISTER_PATH)).toHaveLength(0)
    })

    it('trusts Meta when the number of the phone app is fine again', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'phone_not_registered' })
      h.graph.on('GET', PHONE_NUMBER_ID, { ...HEALTHY, is_on_biz_app: true })
      expect((await check(id)).json()).toMatchObject({ status: 'active' })
      expect(h.graph.callsTo(REGISTER_PATH)).toHaveLength(0)
    })

    it('says which step failed and stays blocked when Meta refuses the registration', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'phone_not_registered' })
      h.graph.on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, status: 'DISCONNECTED' })
      h.graph.on('POST', REGISTER_PATH, () => graphError(133005))
      const response = await check(id)
      expect(response.statusCode).toBe(502)
      expect(response.json()).toMatchObject({
        error: 'meta_error',
        reason: 'two_step_pin_mismatch',
      })
      expect(await stateOf(id)).toMatchObject({ status: 'blocked' })
    })

    // On the Cloud API a zero is a token Meta could not authenticate.
    it.each([190, 102, 0])('asks for a reconnection when the token is dead (%i)', async (code) => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
      h.graph.on('GET', PHONE_NUMBER_ID, () => graphError(code, {}, 401))
      const response = await check(id)
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ id, status: 'needs_reauth', statusReason: 'token_expired' })
    })

    it('changes nothing when Meta does not say whether the number can send', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'account_restricted' })
      h.graph.on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, status: 'CONNECTED' })
      expect((await check(id)).json()).toEqual({
        id,
        status: 'blocked',
        statusReason: 'account_restricted',
      })
    })

    it('changes nothing when Meta is having a bad day', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
      h.graph.on('GET', PHONE_NUMBER_ID, () => graphError(2, {}, 503))
      expect((await check(id)).statusCode).toBe(502)
      expect(await stateOf(id)).toEqual({ status: 'blocked', status_reason: 'payment_issue' })
    })

    it('does not erase a refusal that came in while Meta was answering', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
      h.graph.on('GET', PHONE_NUMBER_ID, async () => {
        await refused(131031)
        return { body: HEALTHY }
      })
      // The answer is the state that stands, not the one the question found.
      expect((await check(id)).json()).toEqual({
        id,
        status: 'blocked',
        statusReason: 'account_restricted',
      })
      expect(await stateOf(id)).toEqual({ status: 'blocked', status_reason: 'account_restricted' })
    })

    it('does not bring back a connection that ended while Meta was answering', async () => {
      const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
      h.graph.on('GET', PHONE_NUMBER_ID, async () => {
        await h.sql`update connections set status = 'revoked', encrypted_token = null`
        return { body: HEALTHY }
      })
      expect((await check(id)).statusCode).toBe(409)
      expect(await stateOf(id)).toMatchObject({ status: 'revoked' })
    })

    it('asks whether the token still works on a Page', async () => {
      const id = await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
        status: 'blocked',
        statusReason: 'account_restricted',
      })
      const tokenInfo = (isValid: boolean) => ({
        data: { app_id: APP_ID, is_valid: isValid, scopes: [], expires_at: 0 },
      })
      // A wrong app secret says nothing about the token of the Page.
      h.graph.on('GET', 'debug_token', () => graphError(190))
      expect((await check(id)).statusCode).toBe(500)
      expect(await stateOf(id)).toMatchObject({ status: 'blocked' })
      h.graph.on('GET', 'debug_token', tokenInfo(true))
      expect((await check(id)).json()).toMatchObject({ status: 'active' })
      h.graph.on('GET', 'debug_token', tokenInfo(false))
      expect((await check(id)).json()).toMatchObject({ status: 'needs_reauth' })
    })

    it('answers 409 for a connection that has to be connected again, and 404 for none', async () => {
      for (const status of ['needs_reauth', 'disconnected', 'revoked']) {
        const id = await h.addConnection({ status })
        const response = await check(id)
        expect(response.statusCode).toBe(409)
        expect(response.json()).toEqual({ error: 'connection_not_active' })
        await h.sql`delete from connections`
      }
      expect((await check('00000000-0000-4000-8000-000000000000')).statusCode).toBe(404)
      expect((await check('nope')).statusCode).toBe(404)
      const anonymous = await h.app.inject({ method: 'POST', url: `/connections/${WABA_ID}/check` })
      expect(anonymous.statusCode).toBe(401)
      expect(h.graph.calls).toHaveLength(0)
    })
  })
})
