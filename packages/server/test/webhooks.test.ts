import { signature } from '@meta-messaging-kit/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  APP_SECRET,
  createHarness,
  databaseUrl,
  type Harness,
  messengerMessage,
  PAGE_ID,
  whatsappAccountUpdate,
  whatsappEcho,
  whatsappMessage,
  whatsappStatus,
} from './helpers/harness.ts'

describe.skipIf(databaseUrl === null)('webhooks', () => {
  let h: Harness

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await h.reset()
    await h.addConnection()
  })

  const inboxCount = async () => {
    const [row] = await h.sql<{ count: number }[]>`select count(*)::int as count from inbox`
    return row?.count ?? 0
  }

  describe('subscription challenge', () => {
    it('echoes the challenge as plain text when the token matches', async () => {
      const response = await h.app.inject({
        method: 'GET',
        url: '/webhooks/whatsapp',
        query: {
          'hub.mode': 'subscribe',
          'hub.verify_token': h.ctx.env.WHATSAPP_VERIFY_TOKEN,
          'hub.challenge': '1158201444',
        },
      })
      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toContain('text/plain')
      expect(response.body).toBe('1158201444')
    })

    it('answers 403 for a wrong token and for the token of another channel', async () => {
      for (const token of ['nope', h.ctx.env.MESSENGER_VERIFY_TOKEN]) {
        const response = await h.app.inject({
          method: 'GET',
          url: '/webhooks/whatsapp',
          query: { 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '1' },
        })
        expect(response.statusCode).toBe(403)
        expect(response.body).toBe('')
      }
    })

    it('never logs the verify token it received', async () => {
      await h.app.inject({
        method: 'GET',
        url: '/webhooks/whatsapp',
        query: {
          'hub.mode': 'other',
          'hub.verify_token': h.ctx.env.WHATSAPP_VERIFY_TOKEN,
          'hub.challenge': '1',
        },
      })
      expect(h.logs()).toContain('/webhooks/whatsapp')
      expect(h.logs()).not.toContain(h.ctx.env.WHATSAPP_VERIFY_TOKEN)
    })

    it.each(['/webhooks/whatsapp/', '/oauth/pages/calback'])(
      'keeps the query string of %s, which is no route, out of the log and the answer',
      async (url) => {
        const response = await h.app.inject({
          method: 'GET',
          url,
          query: { 'hub.verify_token': 'SECRET_VERIFY', code: 'SECRET_CODE' },
        })
        expect(response.statusCode).toBe(404)
        expect(response.json()).toEqual({ error: 'not_found' })
        expect(h.logs()).toContain(url)
        expect(h.logs()).not.toContain('SECRET')
      },
    )
  })

  describe('signature', () => {
    it('answers the same empty 401 whatever is wrong, and stores nothing', async () => {
      const payload = JSON.stringify(whatsappMessage())
      const good = await signature.signPayload(payload, APP_SECRET)
      const attempts: Record<string, string>[] = [
        {},
        { 'x-hub-signature-256': 'sha256=zz' },
        { 'x-hub-signature-256': good.replace(/.$/, (c) => (c === '0' ? '1' : '0')) },
        { 'x-hub-signature-256': await signature.signPayload(payload, 'another-secret') },
        { 'x-hub-signature': good },
      ]
      for (const headers of attempts) {
        const response = await h.app.inject({
          method: 'POST',
          url: '/webhooks/whatsapp',
          headers: { 'content-type': 'application/json', ...headers },
          payload,
        })
        expect(response.statusCode).toBe(401)
        expect(response.body).toBe('')
      }
      expect(await inboxCount()).toBe(0)
    })

    it('refuses a body changed after it was signed', async () => {
      const payload = JSON.stringify(whatsappMessage({ text: 'original' }))
      const response = await h.app.inject({
        method: 'POST',
        url: '/webhooks/whatsapp',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': await signature.signPayload(payload, APP_SECRET),
        },
        payload: payload.replace('original', 'tampered'),
      })
      expect(response.statusCode).toBe(401)
      expect(await inboxCount()).toBe(0)
    })

    it('checks the raw bytes, so a body JSON would re-serialize differently still passes', async () => {
      const pretty = JSON.stringify(whatsappMessage({ text: 'caf\\u00e9 \u00e9' }), null, 4)
      expect((await h.postWebhook('whatsapp', pretty)).statusCode).toBe(200)
      expect(await inboxCount()).toBe(1)
    })

    it('does not log the signature or the message', async () => {
      const body = whatsappMessage({ text: 'a very private sentence' })
      await h.postWebhook('whatsapp', body)
      expect(h.logs()).not.toContain('sha256=')
      expect(h.logs()).not.toContain('private sentence')
      expect(h.logs()).not.toContain('Maria Example')
    })

    it('refuses a body over the size limit before reading it all', async () => {
      const response = await h.app.inject({
        method: 'POST',
        url: '/webhooks/whatsapp',
        headers: { 'content-type': 'application/json' },
        payload: 'x'.repeat(h.ctx.env.WEBHOOK_BODY_LIMIT_BYTES + 1),
      })
      expect(response.statusCode).toBe(413)
    })
  })

  describe('storing', () => {
    it('stores one row per event with its lane and Meta timestamp', async () => {
      const at = Date.UTC(2026, 0, 5, 10, 0, 0)
      const response = await h.postWebhook('whatsapp', whatsappMessage({ id: 'wamid.A', at }))
      expect(response.statusCode).toBe(200)
      const rows = await h.sql`select kind, dedupe_key, lane_key, order_at, state from inbox`
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        kind: 'message',
        dedupe_key: 'whatsapp:message:wamid.A',
        state: 'pending',
      })
      expect(rows[0]?.lane_key).toMatch(/^c:.+:15551230001$/)
      expect(new Date(rows[0]?.order_at as string).getTime()).toBe(at)
    })

    it('keeps what the business did on the phone in the lane of the customer', async () => {
      await h.postWebhook('whatsapp', whatsappMessage({ id: 'wamid.A' }))
      await h.postWebhook('whatsapp', whatsappEcho({ id: 'wamid.B' }))
      const content = { type: 'revoke', revoke: { original_message_id: 'wamid.B' } }
      await h.postWebhook('whatsapp', whatsappEcho({ id: 'wamid.C', content }))
      const rows = await h.sql`select kind, lane_key from inbox order by id`
      expect(rows.map((row) => row.kind)).toEqual(['message', 'echo', 'deleted'])
      expect(new Set(rows.map((row) => row.lane_key)).size).toBe(1)
    })

    it('treats a redelivery as a no-op', async () => {
      const body = whatsappMessage({ id: 'wamid.DUP' })
      expect((await h.postWebhook('whatsapp', body)).statusCode).toBe(200)
      expect((await h.postWebhook('whatsapp', body)).statusCode).toBe(200)
      expect((await h.postWebhook('whatsapp', body)).statusCode).toBe(200)
      expect(await inboxCount()).toBe(1)
    })

    it('dedupes a batch redelivered in another order and keeps what is new', async () => {
      const first = whatsappMessage({ id: 'wamid.ONE' })
      const second = whatsappMessage({ id: 'wamid.TWO' })
      const messages = [
        first.entry[0]?.changes[0]?.value.messages[0],
        second.entry[0]?.changes[0]?.value.messages[0],
      ]
      const batch = structuredClone(first)
      const value = batch.entry[0]?.changes[0]?.value as { messages: unknown[] }
      value.messages = messages
      await h.postWebhook('whatsapp', batch)
      value.messages = [
        messages[1],
        messages[0],
        whatsappMessage({ id: 'wamid.THREE' }).entry[0]?.changes[0]?.value.messages[0],
      ]
      await h.postWebhook('whatsapp', batch)
      const rows = await h.sql`select dedupe_key from inbox order by dedupe_key`
      expect(rows.map((row) => row.dedupe_key)).toEqual([
        'whatsapp:message:wamid.ONE',
        'whatsapp:message:wamid.THREE',
        'whatsapp:message:wamid.TWO',
      ])
    })

    it('keeps sent, delivered and read of one message as separate events', async () => {
      for (const status of ['sent', 'delivered', 'read', 'delivered']) {
        await h.postWebhook('whatsapp', whatsappStatus('wamid.S', status))
      }
      expect(await inboxCount()).toBe(3)
    })

    it('answers 503 when the row cannot be stored, and 200 once the redelivery is stored', async () => {
      const body = whatsappMessage({ id: 'wamid.LOST', text: 'text that must not be logged' })
      await h.sql`alter table inbox rename to inbox_offline`
      try {
        const failed = await h.postWebhook('whatsapp', body)
        expect(failed.statusCode).toBe(503)
      } finally {
        await h.sql`alter table inbox_offline rename to inbox`
      }
      expect(await inboxCount()).toBe(0)
      // The failure is logged with ids and codes, never with the payload.
      expect(h.logs()).toContain('webhook could not be stored')
      expect(h.logs()).not.toMatch(/must not be logged|Maria Example|15551230001/)

      const redelivered = await h.postWebhook('whatsapp', body)
      expect(redelivered.statusCode).toBe(200)
      expect(await inboxCount()).toBe(1)
    })

    it('has committed the row by the time it answers 200', async () => {
      const other = (await import('../src/db.ts')).createDb(databaseUrl as string, { max: 1 })
      try {
        for (let i = 0; i < 10; i++) {
          const response = await h.postWebhook('whatsapp', whatsappMessage({ id: `wamid.C${i}` }))
          expect(response.statusCode).toBe(200)
          // Another connection only sees committed rows.
          const [row] = await other`
            select count(*)::int as count from inbox
            where dedupe_key = ${`whatsapp:message:wamid.C${i}`}`
          expect(row?.count).toBe(1)
        }
      } finally {
        await other.end()
      }
    })

    it('sets the Retry-After header on a storage failure', async () => {
      await h.sql`alter table queue_lanes rename to queue_lanes_offline`
      try {
        const payload = JSON.stringify(whatsappMessage())
        const response = await h.app.inject({
          method: 'POST',
          url: '/webhooks/whatsapp',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': await signature.signPayload(payload, APP_SECRET),
          },
          payload,
        })
        expect(response.statusCode).toBe(503)
        expect(response.headers['retry-after']).toBe('5')
      } finally {
        await h.sql`alter table queue_lanes_offline rename to queue_lanes`
      }
    })

    it('answers 503 for a signed body that is not JSON', async () => {
      const response = await h.postWebhook('whatsapp', '{"object": "whatsapp_business_account"')
      expect(response.statusCode).toBe(503)
    })

    it('ignores another object type with a 200', async () => {
      const response = await h.postWebhook('whatsapp', messengerMessage())
      expect(response.statusCode).toBe(200)
      expect(await inboxCount()).toBe(0)
    })

    it('does not store events for an account nobody connected', async () => {
      const response = await h.postWebhook('messenger', messengerMessage())
      expect(response.statusCode).toBe(200)
      expect(await inboxCount()).toBe(0)
    })

    it('does not hand the messages of one number to another number of the same WABA', async () => {
      // The subscription covers the whole WABA, so Meta also delivers for a number that was
      // never connected here.
      const response = await h.postWebhook(
        'whatsapp',
        whatsappMessage({ phoneNumberId: '200000000000099' }),
      )
      expect(response.statusCode).toBe(200)
      expect(await inboxCount()).toBe(0)
    })

    it.each(['disconnected', 'revoked'])('stores nothing for a %s connection', async (status) => {
      await h.sql`update connections set status = ${status}`
      expect((await h.postWebhook('whatsapp', whatsappMessage())).statusCode).toBe(200)
      expect((await h.postWebhook('whatsapp', whatsappAccountUpdate('ANY'))).statusCode).toBe(200)
      expect(await inboxCount()).toBe(0)
    })

    it('keeps storing while the connection waits for a new token', async () => {
      await h.sql`update connections set status = 'needs_reauth'`
      await h.postWebhook('whatsapp', whatsappMessage())
      expect(await inboxCount()).toBe(1)
    })

    it('hands an account level event to a number that is still connected', async () => {
      await h.sql`update connections set status = 'disconnected'`
      const live = await h.addConnection({ externalAccountId: '200000000000002' })
      await h.postWebhook('whatsapp', whatsappAccountUpdate('PARTNER_REMOVED'))
      const rows = await h.sql`select connection_id from inbox`
      expect(rows.map((row) => row.connection_id)).toEqual([live])
    })

    it('routes each channel to its own connection', async () => {
      await h.addConnection({
        channel: 'messenger',
        externalAccountId: PAGE_ID,
        externalParentId: null,
      })
      expect(
        (await h.postWebhook('messenger', messengerMessage({ mid: 'm_ONE' }))).statusCode,
      ).toBe(200)
      const rows = await h.sql`select channel, kind from inbox`
      expect(rows).toEqual([expect.objectContaining({ channel: 'messenger', kind: 'message' })])
    })

    it('does not need the API key', async () => {
      const response = await h.postWebhook('whatsapp', whatsappMessage())
      expect(response.statusCode).toBe(200)
    })
  })
})
