import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { createOutboxWorker } from '../src/outbox/sender.ts'
import { graphError } from './helpers/fake-graph.ts'
import {
  CUSTOMER,
  createHarness,
  databaseUrl,
  type Harness,
  INSTAGRAM_ID,
  PAGE_ID,
  PHONE_NUMBER_ID,
  pageWebhook,
  whatsappMessage,
} from './helpers/harness.ts'

const PERSON = '600000000000001'
const WHATSAPP_PATH = `${PHONE_NUMBER_ID}/messages`
type Channel = 'whatsapp' | 'instagram' | 'messenger'

describe.skipIf(databaseUrl === null)('what a request becomes', () => {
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
    h.graph.on('POST', 'me/messages', () => {
      sent += 1
      return { body: { recipient_id: PERSON, message_id: `m_SENT${sent}` } }
    })
    h.graph.on('POST', WHATSAPP_PATH, () => {
      sent += 1
      return { body: { messages: [{ id: `wamid.SENT${sent}` }] } }
    })
  })

  /** A connection whose customer has just written. */
  async function connect(channel: Channel) {
    if (channel === 'whatsapp') {
      const connectionId = await h.addConnection()
      await h.postWebhook('whatsapp', whatsappMessage())
      await createInboxWorker(h.ctx).drain()
      return { connectionId, to: CUSTOMER }
    }
    const account = channel === 'instagram' ? INSTAGRAM_ID : PAGE_ID
    const connectionId = await h.addConnection({
      channel,
      externalAccountId: account,
      externalParentId: channel === 'instagram' ? PAGE_ID : null,
    })
    await h.postWebhook(
      channel,
      pageWebhook(channel, {
        sender: { id: PERSON },
        recipient: { id: account },
        timestamp: Date.now(),
        message: { mid: `m_HELLO_${channel}`, text: 'Hello' },
      }),
    )
    await createInboxWorker(h.ctx).drain()
    return { connectionId, to: PERSON }
  }

  const send = (target: object, message: unknown, key = `parts-test-${++keys}`) =>
    h.api('POST', '/messages', { ...target, message }, { 'idempotency-key': key })
  const outbox = () => createOutboxWorker(h.ctx, { backoff: () => 0 }).drain()
  const sentTo = (path: string) =>
    h.graph.callsTo(path).map((call) => call.body as Record<string, Record<string, unknown>>)

  const longText = `${'a'.repeat(900)} ${'b'.repeat(900)} ${'c'.repeat(900)}`

  it('splits a text above the limit of Instagram and sends the pieces in order', async () => {
    const target = await connect('instagram')
    const response = await send(target, { type: 'text', text: longText }, 'long-text')
    expect(response.statusCode).toBe(202)
    const { id, parts } = response.json()
    expect(parts).toHaveLength(3)
    expect(parts[0].id).toBe(id)

    await outbox()
    expect(sentTo('me/messages').map((body) => String(body.message?.text)[0])).toEqual([
      'a',
      'b',
      'c',
    ])
    const rows = await h.sql`
      select id from messages where direction = 'outbound' order by occurred_at`
    expect(rows.map((row) => row.id)).toEqual(parts.map((part: { id: string }) => part.id))

    const again = await send(target, { type: 'text', text: longText }, 'long-text')
    expect(again.statusCode).toBe(200)
    expect(again.json()).toMatchObject({ id, replayed: true, parts: [{}, {}, {}] })
    expect(sentTo('me/messages')).toHaveLength(3)
  })

  it('queues the pieces once when the same key arrives several times at once', async () => {
    const target = await connect('instagram')
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => send(target, { type: 'text', text: longText }, 'same-key')),
    )
    expect(new Set(answers.map((answer) => answer.json().id)).size).toBe(1)
    expect(answers.every((answer) => answer.json().parts.length === 3)).toBe(true)
    expect(await h.sql`select 1 from outbox`).toHaveLength(3)
  })

  it('does not send the rest when a piece is refused, and lets the conversation go on', async () => {
    const target = await connect('messenger')
    let calls = 0
    h.graph.on('POST', 'me/messages', () => {
      calls += 1
      return calls === 1
        ? graphError(100)
        : { body: { recipient_id: PERSON, message_id: 'm_NEXT' } }
    })
    const image = {
      type: 'media',
      mediaType: 'image',
      link: 'https://cdn.example.com/a.png',
      caption: 'Look at this',
    }
    const { parts } = (await send(target, image)).json()
    const next = (await send(target, { type: 'text', text: 'Next' })).json()
    await outbox()
    expect(calls).toBe(2)
    const status = async (id: string) => (await h.api('GET', `/messages/${id}`)).json()
    expect(await status(parts[0].id)).toMatchObject({ status: 'failed' })
    expect(await status(parts[1].id)).toMatchObject({
      status: 'failed',
      errorReason: 'earlier_part_failed',
    })
    expect(await status(next.id)).toMatchObject({ status: 'sent' })
  })

  it('sends the caption after the file where the channel has none', async () => {
    const link = 'https://cdn.example.com/file'
    const page = await connect('messenger')
    await send(page, { type: 'media', mediaType: 'document', link, caption: 'The contract' })
    const phone = await connect('whatsapp')
    await send(phone, { type: 'media', mediaType: 'audio', link, caption: 'Listen' })
    await send(phone, { type: 'media', mediaType: 'image', link, caption: 'Look' })
    await outbox()
    expect(sentTo('me/messages')).toMatchObject([
      { message: { attachment: { type: 'file' } } },
      { message: { text: 'The contract' } },
    ])
    expect(sentTo(WHATSAPP_PATH)).toMatchObject([
      { type: 'audio' },
      { type: 'text', text: { body: 'Listen' } },
      { type: 'image', image: { caption: 'Look' } },
    ])
  })

  const reply = { type: 'reply', id: 'yes', title: 'Yes' }
  const url = { type: 'url', title: 'Open', url: 'https://shop.example.com' }
  const call = { type: 'call', title: 'Call us', phoneNumber: '+15551234567' }
  const buttons = (...list: object[]) => ({ type: 'buttons', text: 'Shall we?', buttons: list })
  const quickReplies = {
    type: 'quick_replies',
    text: 'Which size?',
    replies: [{ id: 's', title: 'Small' }],
  }
  const cards = { type: 'cards', cards: [{ title: 'Shoes', subtitle: 'New', buttons: [url] }] }
  const list = {
    type: 'list',
    text: 'Pick a plan',
    button: 'Plans',
    sections: [{ rows: [{ id: 'basic', title: 'Basic' }] }],
  }

  it.each<[Channel, string, object, object]>([
    ['whatsapp', 'reply buttons', buttons(reply), { interactive: { type: 'button' } }],
    ['whatsapp', 'a link', buttons(url), { interactive: { type: 'cta_url' } }],
    ['whatsapp', 'a list', list, { interactive: { type: 'list' } }],
    [
      'instagram',
      'quick replies',
      quickReplies,
      { message: { text: 'Which size?', quick_replies: [{ title: 'Small', payload: 's' }] } },
    ],
    [
      'instagram',
      'buttons',
      buttons(reply, url),
      { message: { attachment: { payload: { buttons: [{ payload: 'yes' }, { url: url.url }] } } } },
    ],
    [
      'messenger',
      'a phone button',
      buttons(call),
      { message: { attachment: { payload: { buttons: [{ type: 'phone_number' }] } } } },
    ],
    [
      'messenger',
      'cards',
      cards,
      { message: { attachment: { payload: { elements: [{ title: 'Shoes' }] } } } },
    ],
  ])('sends on %s: %s', async (channel, _what, message, expected) => {
    const response = await send(await connect(channel), message)
    expect(response.statusCode).toBe(202)
    await outbox()
    expect(sentTo(channel === 'whatsapp' ? WHATSAPP_PATH : 'me/messages')).toMatchObject([expected])
  })

  it.each<[Channel, string, object]>([
    ['whatsapp', 'quick replies', quickReplies],
    ['whatsapp', 'cards', cards],
    ['whatsapp', 'a link next to an answer', buttons(reply, url)],
    ['whatsapp', 'a phone button', buttons(call)],
    ['instagram', 'a list', list],
    ['instagram', 'a phone button', buttons(call)],
    ['messenger', 'a list', list],
  ])('says it is not supported on %s: %s', async (channel, _what, message) => {
    const response = await send(await connect(channel), message)
    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({ error: 'not_supported' })
    expect(await h.sql`select 1 from outbox`).toHaveLength(0)
  })

  it('refuses what is above the limit of the channel before queueing it', async () => {
    const target = await connect('whatsapp')
    const long = { ...reply, title: 'x'.repeat(21) }
    const response = await send(target, buttons(long))
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: 'invalid_message' })
  })
})
