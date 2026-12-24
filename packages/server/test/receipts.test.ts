import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Tx } from '../src/db.ts'
import { handleInboxEvent } from '../src/inbox/handlers.ts'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { createOutboxWorker } from '../src/outbox/sender.ts'
import { createQueueWorker } from '../src/queue/worker.ts'
import {
  createHarness,
  databaseUrl,
  type Harness,
  INSTAGRAM_ID,
  PAGE_ID,
  PHONE_NUMBER_ID,
  pageWebhook,
  whatsappEcho,
  whatsappMessage,
  whatsappStatus,
} from './helpers/harness.ts'

const PERSON = '600000000000001'

type PageChannel = 'messenger' | 'instagram'

describe.skipIf(databaseUrl === null)('receipts', () => {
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
  })

  const inbox = () => createInboxWorker(h.ctx).drain()
  const outbox = () => createOutboxWorker(h.ctx).drain()

  const messageOf = async (externalId: string) => {
    const [row] = await h.sql`
      select status, error_code, error_reason, occurred_at from messages
      where external_id = ${externalId}`
    return row
  }

  /** Delivers a webhook and processes it. */
  const receive = async (channel: PageChannel, item: Record<string, unknown>) => {
    await h.postWebhook(channel, pageWebhook(channel, item))
    await inbox()
  }

  const echo = (channel: PageChannel, mid: string, at: number) => ({
    sender: { id: channel === 'messenger' ? PAGE_ID : INSTAGRAM_ID },
    recipient: { id: PERSON },
    timestamp: at,
    message: { mid, is_echo: true, text: 'Sent from the Page inbox' },
  })
  const fromPerson = (channel: PageChannel, at: number) => ({
    sender: { id: PERSON },
    recipient: { id: channel === 'messenger' ? PAGE_ID : INSTAGRAM_ID },
    timestamp: at,
  })

  /** Drains a queue and stops right before the first statement containing `text`. */
  async function pausedBefore(text: string, drain: (stop: (tx: Tx) => Tx) => Promise<unknown>) {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let paused = false
    const done = drain((tx) =>
      pauseBefore(tx, text, async () => {
        paused = true
        await gate
      }),
    )
    while (!paused) await sleep(5)
    return { release, done }
  }

  /** Processes the inbox and stops with the news of an unknown message still in hand. */
  const pausedBeforeSettingAside = () =>
    pausedBefore('insert into pending_statuses', (stop) =>
      createQueueWorker({
        sql: h.sql,
        queue: 'inbox',
        log: h.ctx.log,
        handle: async (job) => {
          const commit = await handleInboxEvent(h.ctx, job)
          return (tx) => commit(stop(tx))
        },
      }).drain(),
    )

  /** Sends and stops with the row of the echo gone and ours still without the id of Meta. */
  const pausedBeforeTakingTheId = () =>
    pausedBefore('update messages', (stop) => {
      const sql = new Proxy(h.sql, {
        get: (target, name) =>
          name === 'begin'
            ? (run: (tx: Tx) => Promise<unknown>) => target.begin((tx) => run(stop(tx)))
            : Reflect.get(target, name),
      })
      return createOutboxWorker(h.ctx, { sql }).drain()
    })

  async function connectPage(channel: PageChannel): Promise<string> {
    const id = await h.addConnection({
      channel,
      externalAccountId: channel === 'messenger' ? PAGE_ID : INSTAGRAM_ID,
      externalParentId: channel === 'messenger' ? null : PAGE_ID,
    })
    await receive(channel, {
      ...fromPerson(channel, Date.now()),
      message: { mid: `m_HELLO_${channel}`, text: 'Hello' },
    })
    return id
  }

  async function queue(connectionId: string, to: string, text = 'Hi'): Promise<string> {
    keys += 1
    const response = await h.api(
      'POST',
      '/messages',
      { connectionId, to, message: { type: 'text', text } },
      { 'idempotency-key': `receipt-test-${keys}` },
    )
    expect(response.statusCode).toBe(202)
    return response.json().id
  }

  describe('before the echo', () => {
    it('keeps a WhatsApp receipt until the message typed on the phone shows up', async () => {
      await h.addConnection()
      await h.postWebhook('whatsapp', whatsappStatus('wamid.PHONE', 'delivered'))
      await inbox()
      await h.postWebhook('whatsapp', whatsappEcho({ id: 'wamid.PHONE' }))
      await inbox()
      expect(await messageOf('wamid.PHONE')).toMatchObject({ status: 'delivered' })
      expect(await h.sql`select 1 from pending_statuses`).toHaveLength(0)
    })

    it('keeps a Messenger delivery, one receipt per message id', async () => {
      await connectPage('messenger')
      const at = Date.now()
      await receive('messenger', {
        ...fromPerson('messenger', at),
        delivery: { mids: ['m_ONE', 'm_TWO'], watermark: at },
      })
      await receive('messenger', echo('messenger', 'm_ONE', at - 20))
      await receive('messenger', echo('messenger', 'm_TWO', at - 10))
      expect(await messageOf('m_ONE')).toMatchObject({ status: 'delivered' })
      expect(await messageOf('m_TWO')).toMatchObject({ status: 'delivered' })
    })

    it('remembers how far a Messenger customer has read', async () => {
      await connectPage('messenger')
      const at = Date.now()
      await receive('messenger', { ...fromPerson('messenger', at), read: { watermark: at } })
      await receive('messenger', echo('messenger', 'm_BEFORE', at - 10))
      await receive('messenger', echo('messenger', 'm_AFTER', at + 10))
      expect(await messageOf('m_BEFORE')).toMatchObject({ status: 'read' })
      expect(await messageOf('m_AFTER')).toMatchObject({ status: 'sent' })
    })

    it('remembers a Messenger delivery that names no message', async () => {
      await connectPage('messenger')
      const at = Date.now()
      await receive('messenger', { ...fromPerson('messenger', at), delivery: { watermark: at } })
      await receive('messenger', echo('messenger', 'm_BEFORE', at - 10))
      await receive('messenger', echo('messenger', 'm_AFTER', at + 10))
      expect(await messageOf('m_BEFORE')).toMatchObject({ status: 'delivered' })
      expect(await messageOf('m_AFTER')).toMatchObject({ status: 'sent' })
    })

    it('keeps an Instagram read, which names a message instead of a point in time', async () => {
      await connectPage('instagram')
      const at = Date.now()
      await receive('instagram', echo('instagram', 'mid.OLD', at - 20))
      await receive('instagram', { ...fromPerson('instagram', at), read: { mid: 'mid.NEW' } })
      await receive('instagram', echo('instagram', 'mid.NEW', at - 10))
      expect(await messageOf('mid.NEW')).toMatchObject({ status: 'read' })
      // Whoever read the newest message read the ones above it.
      expect(await messageOf('mid.OLD')).toMatchObject({ status: 'read' })
    })
  })

  describe('on Page channels', () => {
    it('applies an Instagram read to the message and to the ones before it, not after', async () => {
      await connectPage('instagram')
      const at = Date.now()
      for (const [mid, sentAt] of [
        ['mid.1', at - 30],
        ['mid.2', at - 20],
        ['mid.3', at - 10],
      ] as const) {
        await receive('instagram', echo('instagram', mid, sentAt))
      }
      await receive('instagram', { ...fromPerson('instagram', at), read: { mid: 'mid.2' } })
      expect(await messageOf('mid.1')).toMatchObject({ status: 'read' })
      expect(await messageOf('mid.2')).toMatchObject({ status: 'read' })
      expect(await messageOf('mid.3')).toMatchObject({ status: 'sent' })
    })

    it('falls back to the watermark when a delivery names no message', async () => {
      await connectPage('messenger')
      const at = Date.now()
      await receive('messenger', echo('messenger', 'm_OLD', at - 10))
      await receive('messenger', echo('messenger', 'm_NEW', at + 10))
      await receive('messenger', {
        ...fromPerson('messenger', at),
        delivery: { watermark: at },
      })
      expect(await messageOf('m_OLD')).toMatchObject({ status: 'delivered' })
      expect(await messageOf('m_NEW')).toMatchObject({ status: 'sent' })
    })

    it('never takes a delivery back after the read', async () => {
      await connectPage('messenger')
      const at = Date.now()
      await receive('messenger', echo('messenger', 'm_SEEN', at - 10))
      await receive('messenger', { ...fromPerson('messenger', at), read: { watermark: at } })
      await receive('messenger', {
        ...fromPerson('messenger', at),
        delivery: { mids: ['m_SEEN'], watermark: at },
      })
      expect(await messageOf('m_SEEN')).toMatchObject({ status: 'read' })
    })

    it('leaves what the customer wrote alone', async () => {
      await connectPage('instagram')
      const at = Date.now()
      await receive('instagram', {
        ...fromPerson('instagram', at),
        read: { mid: 'm_HELLO_instagram' },
      })
      expect(await messageOf('m_HELLO_instagram')).toMatchObject({ status: 'received' })
    })
  })

  describe('while a message is being sent', () => {
    it('sees that a slow send was read when the echo brings the time of Meta', async () => {
      const connectionId = await connectPage('messenger')
      let acceptedAt = 0
      h.graph.on('POST', 'me/messages', async () => {
        // Meta stamps the message when it accepts it, long before the answer gets here.
        acceptedAt = Date.now()
        await sleep(120)
        return { body: { recipient_id: PERSON, message_id: 'm_SLOW' } }
      })
      await queue(connectionId, PERSON)
      await outbox()
      await receive('messenger', {
        ...fromPerson('messenger', acceptedAt + 20),
        read: { watermark: acceptedAt + 20 },
      })
      await receive('messenger', echo('messenger', 'm_SLOW', acceptedAt))
      expect(await messageOf('m_SLOW')).toMatchObject({ status: 'read' })
    })

    it('is not read because the customer read the message before it', async () => {
      const connectionId = await connectPage('messenger')
      let stampedAt = 0
      h.graph.on('POST', 'me/messages', async () => {
        const seenAt = Date.now()
        await receive('messenger', {
          ...fromPerson('messenger', seenAt),
          read: { watermark: seenAt },
        })
        stampedAt = seenAt + 20
        await sleep(40)
        return { body: { recipient_id: PERSON, message_id: 'm_NEXT' } }
      })
      await queue(connectionId, PERSON)
      await outbox()
      expect(await messageOf('m_NEXT')).toMatchObject({ status: 'sent' })
      await receive('messenger', echo('messenger', 'm_NEXT', stampedAt))
      expect(await messageOf('m_NEXT')).toMatchObject({ status: 'sent' })
    })

    it('applies the read that came in while Meta had not answered yet', async () => {
      const connectionId = await connectPage('messenger')
      const at = Date.now()
      h.graph.on('POST', 'me/messages', async () => {
        await receive('messenger', { ...fromPerson('messenger', at), read: { watermark: at } })
        return { body: { recipient_id: PERSON, message_id: 'm_FAST_READER' } }
      })
      await queue(connectionId, PERSON)
      await outbox()
      await receive('messenger', echo('messenger', 'm_FAST_READER', at - 5))
      expect(await messageOf('m_FAST_READER')).toMatchObject({ status: 'read' })
    })

    it('takes over the row of an echo that won the race, with all that happened to it', async () => {
      const connectionId = await connectPage('messenger')
      const stampedAt = Date.now() + 1000
      h.graph.on('POST', 'me/messages', async () => {
        await receive('messenger', echo('messenger', 'm_ECHOED', stampedAt))
        await receive('messenger', {
          ...fromPerson('messenger', stampedAt),
          delivery: { mids: ['m_ECHOED'], watermark: stampedAt },
        })
        await receive('messenger', {
          ...fromPerson('messenger', stampedAt),
          reaction: { mid: 'm_ECHOED', action: 'react', reaction: 'love', emoji: '\u2764' },
        })
        return { body: { recipient_id: PERSON, message_id: 'm_ECHOED' } }
      })
      const id = await queue(connectionId, PERSON)
      await outbox()
      const rows = await h.sql`
        select id, status, reaction, occurred_at from messages where direction = 'outbound'`
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id, status: 'delivered', reaction: '\u2764' })
      expect(new Date(rows[0]?.occurred_at as string).getTime()).toBe(stampedAt)
    })

    it.each([
      ['after its echo', true],
      ['with no echo yet', false],
    ])('stays erased when it is taken back before the answer, %s', async (_when, echoed) => {
      const connectionId = await connectPage('instagram')
      const at = Date.now()
      h.graph.on('POST', 'me/messages', async () => {
        const sent = echo('instagram', 'mid.REGRET', at)
        if (echoed) await receive('instagram', sent)
        await receive('instagram', {
          ...sent,
          message: { mid: 'mid.REGRET', is_echo: true, is_deleted: true },
        })
        return { body: { recipient_id: PERSON, message_id: 'mid.REGRET' } }
      })
      await queue(connectionId, PERSON, 'my password is...')
      await outbox()
      const rows = await h.sql`
        select content, deleted_at from messages where direction = 'outbound'`
      expect(rows).toEqual([
        { content: { content: { type: 'deleted' } }, deleted_at: expect.any(Date) },
      ])
      expect(await h.sql`select payload from outbox`).toEqual([{ payload: {} }])
    })

    it('takes the time of the echo when the echo arrives last', async () => {
      const connectionId = await connectPage('messenger')
      h.graph.on('POST', 'me/messages', { recipient_id: PERSON, message_id: 'm_LATE_ECHO' })
      await queue(connectionId, PERSON)
      await outbox()
      const stampedAt = Date.now() + 1000
      await receive('messenger', echo('messenger', 'm_LATE_ECHO', stampedAt))
      const row = await messageOf('m_LATE_ECHO')
      expect(new Date(row?.occurred_at as string).getTime()).toBe(stampedAt)
    })

    it('keeps why a message failed when the refusal came in before the answer', async () => {
      const connectionId = await h.addConnection()
      await h.postWebhook('whatsapp', whatsappMessage())
      await inbox()
      h.graph.on('POST', `${PHONE_NUMBER_ID}/messages`, async () => {
        await h.postWebhook('whatsapp', whatsappEcho({ id: 'wamid.REFUSED' }))
        await h.postWebhook(
          'whatsapp',
          whatsappStatus('wamid.REFUSED', 'failed', { errorCode: 131026 }),
        )
        await inbox()
        return { body: { messages: [{ id: 'wamid.REFUSED' }] } }
      })
      await queue(connectionId, '15551230001')
      await outbox()
      expect(await messageOf('wamid.REFUSED')).toMatchObject({
        status: 'failed',
        error_code: 131026,
        error_reason: 'recipient_undeliverable',
      })
    })

    it('does not lose a receipt processed at the same instant the send is recorded', async () => {
      const connectionId = await h.addConnection()
      await h.postWebhook('whatsapp', whatsappMessage())
      await inbox()
      h.graph.on('POST', `${PHONE_NUMBER_ID}/messages`, { messages: [{ id: 'wamid.RACE' }] })
      await queue(connectionId, '15551230001')
      await h.postWebhook('whatsapp', whatsappStatus('wamid.RACE', 'delivered'))

      // The receipt finds no message and is about to be set aside...
      const receipt = await pausedBeforeSettingAside()
      // ...while the answer of the send is recorded.
      const sends = outbox()
      await sleep(200)
      receipt.release()
      await Promise.all([receipt.done, sends])

      expect(await messageOf('wamid.RACE')).toMatchObject({ status: 'delivered' })
      expect(await h.sql`select 1 from pending_statuses`).toHaveLength(0)
    })
  })

  describe('edits and reactions', () => {
    const at = Date.now()
    const original = {
      ...fromPerson('messenger', at),
      message: { mid: 'm_EDITED', text: 'See you at 3' },
    }
    const edit = (text: string, count: number) => ({
      ...fromPerson('messenger', at + count * 1000),
      message_edit: { mid: 'm_EDITED', text, num_edit: count },
    })
    const loved = {
      ...fromPerson('messenger', at),
      reaction: { mid: 'm_EDITED', action: 'react', reaction: 'love', emoji: '\u2764' },
    }
    const stored = () =>
      h.sql`
        select content #>> '{content,text}' as text, edited_at is not null as edited, reaction
        from messages where external_id = 'm_EDITED'`

    beforeEach(() => connectPage('messenger'))

    it('changes the text, and an older edit that comes late does not take it back', async () => {
      await receive('messenger', original)
      await receive('messenger', edit('See you at 5', 2))
      await receive('messenger', edit('See you at 4', 1))
      expect(await stored()).toEqual([{ text: 'See you at 5', edited: true, reaction: null }])
    })

    it('waits for the message when it comes first', async () => {
      await receive('messenger', edit('See you at 5', 1))
      await receive('messenger', loved)
      await receive('messenger', original)
      expect(await stored()).toEqual([{ text: 'See you at 5', edited: true, reaction: '\u2764' }])
      expect(await h.sql`select 1 from pending_statuses`).toHaveLength(0)
    })

    it('does not bring a deleted message back', async () => {
      await receive('messenger', original)
      await h.sql`
        update messages set deleted_at = now(), content = '{"content":{"type":"deleted"}}'
        where external_id = 'm_EDITED'`
      await receive('messenger', edit('See you at 5', 1))
      expect(await stored()).toEqual([{ text: null, edited: false, reaction: null }])
    })

    it('keeps no text of a message deleted before it was stored', async () => {
      const deletion = {
        ...fromPerson('messenger', at),
        message: { mid: 'm_EDITED', is_deleted: true },
      }
      await receive('messenger', edit('My password', 1))
      await receive('messenger', deletion)
      await receive('messenger', edit('My password again', 2))
      expect(await h.sql`select status, value from pending_statuses`).toEqual([
        { status: 'deleted', value: null },
      ])
      await receive('messenger', original)
      expect(await stored()).toEqual([{ text: null, edited: false, reaction: null }])
    })

    it('keeps the edit made while the send was not recorded yet', async () => {
      const [page] = await h.sql<{ id: string }[]>`select id from connections`
      h.graph.on('POST', 'me/messages', async () => {
        await receive('messenger', echo('messenger', 'm_EDITED', at))
        await receive('messenger', edit('Fixed', 1))
        return { body: { recipient_id: PERSON, message_id: 'm_EDITED' } }
      })
      await queue(page?.id ?? '', PERSON, 'Fxied')
      await outbox()
      expect(await stored()).toEqual([{ text: 'Fixed', edited: true, reaction: null }])
    })
  })

  it('does not lose a reaction processed at the same instant the send is recorded', async () => {
    const connectionId = await connectPage('messenger')
    const at = Date.now()
    h.graph.on('POST', 'me/messages', async () => {
      await receive('messenger', echo('messenger', 'm_LOVED', at))
      return { body: { recipient_id: PERSON, message_id: 'm_LOVED' } }
    })
    await queue(connectionId, PERSON)
    const send = await pausedBeforeTakingTheId()
    const reaction = receive('messenger', {
      ...fromPerson('messenger', at),
      reaction: { mid: 'm_LOVED', action: 'react', reaction: 'love', emoji: '\u2764' },
    })
    await sleep(200)
    send.release()
    await Promise.all([send.done, reaction])

    const rows = await h.sql`select reaction from messages where external_id = 'm_LOVED'`
    expect(rows).toEqual([{ reaction: '\u2764' }])
  })

  it('does not lose a deletion processed at the same instant its message is stored', async () => {
    await h.addConnection()
    // The two go in different lanes: one names the customer by the phone, the other cannot.
    const revoke = { original_message_id: 'wamid.SECRET' }
    await h.postWebhook(
      'whatsapp',
      whatsappMessage({ userId: 'US.USERID000000001', content: { type: 'revoke', revoke } }),
    )
    const deletion = await pausedBeforeSettingAside()
    await h.postWebhook('whatsapp', whatsappMessage({ id: 'wamid.SECRET', text: 'Oops' }))
    const message = inbox()
    await sleep(200)
    deletion.release()
    await Promise.all([deletion.done, message])

    const rows = await h.sql`select content from messages`
    expect(rows).toEqual([{ content: { content: { type: 'deleted' } } }])
    expect(await h.sql`select 1 from pending_statuses`).toHaveLength(0)
  })
})

/** A transaction that stops right before the first statement containing `text`. */
function pauseBefore(tx: Tx, text: string, pause: () => Promise<void>): Tx {
  return new Proxy(tx, {
    apply(target, self, args: [TemplateStringsArray, ...unknown[]]) {
      const run = () => Reflect.apply(target, self, args)
      const isStatement = Array.isArray(args[0]) && 'raw' in args[0]
      if (!isStatement || !args[0].join('?').includes(text)) return run()
      return pause().then(run)
    },
  })
}
