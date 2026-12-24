import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { createOutboxWorker } from '../src/outbox/sender.ts'
import { type GraphCall, graphError } from './helpers/fake-graph.ts'
import {
  CUSTOMER,
  createHarness,
  databaseUrl,
  type Harness,
  messengerMessage,
  PAGE_ID,
  PHONE_NUMBER_ID,
  whatsappMessage,
  whatsappStatus,
} from './helpers/harness.ts'

const SEND_PATH = `${PHONE_NUMBER_ID}/messages`

describe.skipIf(databaseUrl === null)('outbox', () => {
  let h: Harness
  let connectionId: string
  let keys = 0

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await h.reset()
    connectionId = await h.addConnection()
    h.graph.on('POST', SEND_PATH, {
      messaging_product: 'whatsapp',
      contacts: [{ input: CUSTOMER, wa_id: CUSTOMER }],
      messages: [{ id: 'wamid.SENT1' }],
    })
  })

  const text = (body = 'Hello back', to = CUSTOMER) => ({
    connectionId,
    to,
    message: { type: 'text', text: body },
  })
  const send = (body: unknown, key = `key-number-${++keys}`) =>
    h.api('POST', '/messages', body, { 'idempotency-key': key })
  const outbox = (options: Parameters<typeof createOutboxWorker>[1] = {}) =>
    createOutboxWorker(h.ctx, { backoff: () => 0, ...options })

  /** The customer writes, which opens the 24 hour window. */
  async function customerWrites(at = Date.now()): Promise<void> {
    await h.postWebhook('whatsapp', whatsappMessage({ at }))
    await createInboxWorker(h.ctx).drain()
  }
  const outboxRow = async () => {
    const [row] = await h.sql`
      select state, attempts, last_error,
             extract(epoch from next_attempt_at - now())::float as wait
      from outbox order by id desc limit 1`
    return row
  }
  const message = async (id: string) => (await h.api('GET', `/messages/${id}`)).json()

  describe('access', () => {
    it('requires the API key', async () => {
      for (const authorization of [
        '',
        'Bearer wrong-key',
        `Bearer ${'x'.repeat(40)}`,
        'Basic abc',
      ]) {
        const response = await h.app.inject({
          method: 'POST',
          url: '/messages',
          headers: { authorization, 'idempotency-key': 'key-number-0' },
          payload: text(),
        })
        expect(response.statusCode).toBe(401)
      }
      expect((await h.app.inject({ method: 'GET', url: '/connections' })).statusCode).toBe(401)
    })

    it('requires an Idempotency-Key', async () => {
      const response = await h.api('POST', '/messages', text())
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ error: 'idempotency_key_required' })
    })

    it('answers 404 for a connection that is not of this account', async () => {
      const response = await send({
        ...text(),
        connectionId: '00000000-0000-4000-8000-000000000000',
      })
      expect(response.statusCode).toBe(404)
    })

    it('rejects a malformed request without echoing it', async () => {
      const response = await send({ connectionId, to: CUSTOMER, message: { type: 'text' } })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ error: 'invalid_request', fields: ['message.text'] })
    })
  })

  describe('24 hour window', () => {
    it('refuses free form text to someone who never wrote, before calling Meta', async () => {
      const response = await send(text())
      expect(response.statusCode).toBe(422)
      expect(response.json()).toEqual({ error: 'outside_window', alternative: 'template' })
      expect(await h.sql`select 1 from outbox`).toHaveLength(0)
      expect(await h.sql`select 1 from messages`).toHaveLength(0)
      await outbox().drain()
      expect(h.graph.calls).toHaveLength(0)
    })

    it('refuses once the last customer message is older than 24 hours', async () => {
      await customerWrites(Date.now() - 25 * 60 * 60 * 1000)
      expect((await send(text())).statusCode).toBe(422)
    })

    it('treats the window as closed a little early, since the send goes through a queue', async () => {
      await customerWrites(Date.now() - (24 * 60 * 60 * 1000 - 30_000))
      expect((await send(text())).statusCode).toBe(422)
    })

    it('accepts free form text inside the window', async () => {
      await customerWrites()
      const response = await send(text())
      expect(response.statusCode).toBe(202)
      expect(response.json()).toMatchObject({ status: 'queued', replayed: false })
    })

    it('finds the conversation when the number is typed with the Brazilian ninth digit', async () => {
      await h.postWebhook('whatsapp', whatsappMessage({ from: '551188887777' }))
      await createInboxWorker(h.ctx).drain()
      expect((await send(text('Oi', '+55 (11) 98888-7777'))).statusCode).toBe(202)
    })

    it('lets a template through outside the window', async () => {
      const response = await send({
        connectionId,
        to: CUSTOMER,
        message: { type: 'template', name: 'order_update', language: 'pt_BR', body: ['Maria'] },
      })
      expect(response.statusCode).toBe(202)
      await outbox().drain()
      const [call] = h.graph.callsTo(SEND_PATH)
      expect(call?.body).toMatchObject({ type: 'template', template: { name: 'order_update' } })
    })

    it('needs the human agent flag between 24 hours and 7 days on Messenger', async () => {
      const page = await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
      })
      const user = '600000000000001'
      await h.postWebhook(
        'messenger',
        messengerMessage({ from: user, at: Date.now() - 2 * 24 * 60 * 60 * 1000 }),
      )
      await createInboxWorker(h.ctx).drain()
      h.graph.on('POST', 'me/messages', { recipient_id: user, message_id: 'm_SENT' })

      const base = { connectionId: page, to: user, message: { type: 'text', text: 'Still here' } }
      const refused = await send(base)
      expect(refused.statusCode).toBe(422)
      expect(refused.json()).toEqual({ error: 'outside_window', alternative: 'human_agent' })

      expect((await send({ ...base, humanAgent: true })).statusCode).toBe(202)
      await outbox().drain()
      const [call] = h.graph.callsTo('me/messages')
      expect(call?.body).toMatchObject({ tag: 'HUMAN_AGENT', messaging_type: 'MESSAGE_TAG' })
    })

    it('says a template is not supported on Messenger', async () => {
      const page = await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
      })
      const response = await send({
        connectionId: page,
        to: '600000000000001',
        message: { type: 'template', name: 'x', language: 'en_US' },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json()).toMatchObject({ error: 'not_supported' })
    })
  })

  describe('idempotency', () => {
    beforeEach(() => customerWrites())

    it('sends once for a repeated key and answers with the same message', async () => {
      const first = await send(text(), 'order-1001-confirmation')
      const second = await send(text(), 'order-1001-confirmation')
      expect(first.statusCode).toBe(202)
      expect(second.statusCode).toBe(200)
      expect(second.json()).toMatchObject({ id: first.json().id, replayed: true })

      await outbox().drain()
      const third = await send(text(), 'order-1001-confirmation')
      expect(third.json()).toMatchObject({
        id: first.json().id,
        status: 'sent',
        externalId: 'wamid.SENT1',
        replayed: true,
      })
      await outbox().drain()
      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(1)
      expect(await h.sql`select 1 from outbox`).toHaveLength(1)
    })

    it('sends once when the same key arrives several times at once', async () => {
      const responses = await Promise.all(
        Array.from({ length: 8 }, () => send(text(), 'concurrent-key-1')),
      )
      const ids = new Set(responses.map((response) => response.json().id))
      expect(ids.size).toBe(1)
      expect(responses.filter((response) => response.statusCode === 202)).toHaveLength(1)
      await outbox().drain()
      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(1)
      const [count] = await h.sql`
        select count(*)::int as count from messages where direction = 'outbound'`
      expect(count?.count).toBe(1)
    })

    it('refuses a key reused for a different message', async () => {
      await send(text('first'), 'reused-key-0001')
      const response = await send(text('second'), 'reused-key-0001')
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ error: 'idempotency_key_reused' })
    })
  })

  describe('sending', () => {
    beforeEach(() => customerWrites())

    it('sends with the decrypted token in the Authorization header and marks it sent', async () => {
      const { id } = (await send(text('Hello back'))).json()
      await outbox().drain()

      const [call] = h.graph.callsTo(SEND_PATH)
      expect(call?.headers.get('authorization')).toBe('Bearer TOKEN_OF_THE_CONNECTION')
      expect(call?.url.search).not.toContain('TOKEN')
      expect(call?.body).toMatchObject({ to: CUSTOMER, type: 'text', text: { body: 'Hello back' } })
      expect(await message(id)).toMatchObject({ status: 'sent', externalId: 'wamid.SENT1' })
      expect(h.logs()).not.toContain('TOKEN_OF_THE_CONNECTION')
      expect(h.logs()).not.toContain('Hello back')
    })

    it('updates the status from the webhooks, only upwards', async () => {
      const { id } = (await send(text())).json()
      await outbox().drain()
      const inbox = createInboxWorker(h.ctx)
      for (const [status, expected] of [
        ['delivered', 'delivered'],
        ['sent', 'delivered'],
        ['read', 'read'],
      ] as const) {
        await h.postWebhook('whatsapp', whatsappStatus('wamid.SENT1', status))
        await inbox.drain()
        expect((await message(id)).status).toBe(expected)
      }
    })

    it('applies a receipt that arrived before the send was recorded', async () => {
      const { id } = (await send(text())).json()
      await h.postWebhook('whatsapp', whatsappStatus('wamid.SENT1', 'delivered'))
      await createInboxWorker(h.ctx).drain()
      expect((await message(id)).status).toBe('queued')
      await outbox().drain()
      expect((await message(id)).status).toBe('delivered')
      expect(await h.sql`select 1 from pending_statuses`).toHaveLength(0)
    })

    it('retries a transient failure and then delivers', async () => {
      let attempts = 0
      h.graph.on('POST', SEND_PATH, () => {
        attempts += 1
        return attempts < 3
          ? graphError(2, { is_transient: true }, 500)
          : { body: { messages: [{ id: 'wamid.AFTER_RETRY' }] } }
      })
      const { id } = (await send(text())).json()
      await outbox().drain()
      expect(attempts).toBe(3)
      expect(await message(id)).toMatchObject({ status: 'sent', externalId: 'wamid.AFTER_RETRY' })
    })

    it('backs off between attempts', async () => {
      h.graph.on('POST', SEND_PATH, () => graphError(2, {}, 500))
      await send(text())
      await outbox({ backoff: () => 30_000 }).drain()
      const row = await outboxRow()
      expect(row).toMatchObject({ state: 'pending', attempts: 1 })
      expect(row?.wait).toBeGreaterThan(25)
    })

    it('waits at least 15 minutes when Meta asks for a slower pace', async () => {
      h.graph.on('POST', SEND_PATH, () => graphError(130429))
      const { id } = (await send(text())).json()
      await outbox().drain()
      const row = await outboxRow()
      expect(row).toMatchObject({ state: 'pending', attempts: 1, last_error: 'rate_limited' })
      expect(row?.wait).toBeGreaterThan(14 * 60)
      expect((await message(id)).status).toBe('queued')
    })

    it('does not retry an error that retrying cannot fix', async () => {
      h.graph.on('POST', SEND_PATH, () => graphError(131026))
      const { id } = (await send(text())).json()
      await outbox().drain()
      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(1)
      expect(await outboxRow()).toMatchObject({ state: 'dead', attempts: 1 })
      expect(await message(id)).toMatchObject({
        status: 'failed',
        errorCode: 131026,
        errorReason: 'recipient_undeliverable',
      })
    })

    it('gives up after the last attempt and marks the message failed', async () => {
      h.graph.on('POST', SEND_PATH, () => graphError(2, {}, 500))
      const { id } = (await send(text())).json()
      await outbox({ maxAttempts: 3 }).drain()
      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(3)
      expect(await outboxRow()).toMatchObject({ state: 'dead', attempts: 3 })
      expect((await message(id)).status).toBe('failed')
    })

    it('stops the connection when the token is dead, and refuses the next sends', async () => {
      h.graph.on('POST', SEND_PATH, () => graphError(190, { error_subcode: 463 }, 401))
      const first = (await send(text('one'))).json()
      const second = (await send(text('two'))).json()
      await outbox().drain()

      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(1)
      const [connection] = await h.sql`select status from connections where id = ${connectionId}`
      expect(connection?.status).toBe('needs_reauth')
      expect((await message(first.id)).status).toBe('failed')
      expect(await message(second.id)).toMatchObject({
        status: 'failed',
        errorReason: 'connection_not_active',
      })
      const refused = await send(text('three'))
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'connection_not_active' })
    })

    it('fails loudly, without calling Meta, when the stored token cannot be decrypted', async () => {
      await h.sql`update connections set encrypted_token = 'TOKEN_IN_PLAINTEXT'`
      const { id } = (await send(text())).json()
      await outbox().drain()
      expect(h.graph.calls).toHaveLength(0)
      expect(await message(id)).toMatchObject({ status: 'failed', errorReason: 'vault_malformed' })
    })

    it('keeps the order of the messages of one conversation', async () => {
      const bodies: string[] = []
      h.graph.on('POST', SEND_PATH, async (call: GraphCall) => {
        const body = (call.body as { text: { body: string } }).text.body
        await new Promise((resolve) => setTimeout(resolve, body === 'first' ? 40 : 0))
        bodies.push(body)
        return { body: { messages: [{ id: `wamid.${body}` }] } }
      })
      for (const body of ['first', 'second', 'third']) await send(text(body))
      await Promise.all([outbox().drain(), outbox().drain()])
      expect(bodies).toEqual(['first', 'second', 'third'])
    })
  })
})
