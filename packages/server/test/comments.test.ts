import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { createOutboxWorker } from '../src/outbox/sender.ts'
import { graphError } from './helpers/fake-graph.ts'
import {
  createHarness,
  databaseUrl,
  type Harness,
  INSTAGRAM_ID,
  PAGE_ID,
  pageWebhook,
} from './helpers/harness.ts'

const PERSON = '600000000000001'
const COMMENT = '10_20'
const DAY = 24 * 60 * 60 * 1000
const SEND_PATH = `${PAGE_ID}/messages`
type Channel = 'messenger' | 'instagram'

describe.skipIf(databaseUrl === null)('comments', () => {
  let h: Harness

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await h.reset()
    h.graph.on('POST', SEND_PATH, { recipient_id: PERSON, message_id: 'm_REPLY' })
  })

  const connect = (channel: Channel) =>
    h.addConnection({
      channel,
      externalAccountId: channel === 'messenger' ? PAGE_ID : INSTAGRAM_ID,
      externalParentId: channel === 'messenger' ? null : PAGE_ID,
    })
  const inbox = () => createInboxWorker(h.ctx).drain()
  const outbox = () => createOutboxWorker(h.ctx, { backoff: () => 0 }).drain()

  const receive = async (
    channel: Channel,
    value: Record<string, unknown> = {},
    at: number = Date.now(),
  ) => {
    const seconds = Math.floor(at / 1000)
    const onPage = {
      item: 'comment',
      verb: 'add',
      from: { id: PERSON, name: 'Maria Example' },
      post_id: `${PAGE_ID}_10`,
      comment_id: COMMENT,
      message: 'How much?',
      created_time: seconds,
    }
    const onInstagram = {
      from: { id: PERSON, username: 'maria.example' },
      comment_id: '17800000000000001',
      text: 'How much?',
      media: { id: '17900000000000001' },
    }
    await h.postWebhook(channel, {
      object: channel === 'messenger' ? 'page' : 'instagram',
      entry: [
        {
          id: channel === 'messenger' ? PAGE_ID : INSTAGRAM_ID,
          time: seconds,
          changes: [
            channel === 'messenger'
              ? { field: 'feed', value: { ...onPage, ...value } }
              : { field: 'comments', value: { ...onInstagram, ...value } },
          ],
        },
      ],
    })
    await inbox()
  }

  const stored = async () => {
    const rows = await h.sql`
      select id, text, author_name, edited_at is not null as edited,
             deleted_at is not null as deleted
      from comments`
    expect(rows).toHaveLength(1)
    return rows[0] as { id: string; text: string | null }
  }
  const reply = async (text = 'Sent you the price', id?: string) =>
    h.api('POST', `/comments/${id ?? (await stored()).id}/private-reply`, { text })
  const status = async (id: string) => (await h.api('GET', `/messages/${id}`)).json()

  describe('what is stored', () => {
    beforeEach(() => connect('messenger'))

    it('keeps the comment once, and opens no conversation', async () => {
      await receive('messenger')
      await receive('messenger')
      expect(await stored()).toMatchObject({ text: 'How much?', author_name: 'Maria Example' })
      expect(await h.sql`select 1 from conversations`).toHaveLength(0)
      expect(await h.sql`select 1 from messages`).toHaveLength(0)
    })

    it('ends the same whatever comes first, the comment, the edit or the removal', async () => {
      const at = Date.now()
      await receive('messenger', { verb: 'edited', message: 'How much is it?' }, at + 2000)
      await receive('messenger', {}, at)
      expect(await stored()).toMatchObject({ text: 'How much is it?', edited: true })
      await receive('messenger', { verb: 'edited', message: 'Older' }, at + 1000)
      expect(await stored()).toMatchObject({ text: 'How much is it?' })

      await receive('messenger', { verb: 'edited', message: 'Same second' }, at + 2000)
      expect(await stored()).toMatchObject({ text: 'Same second' })

      await receive('messenger', { verb: 'remove', from: { id: PAGE_ID } }, at + 3000)
      await receive('messenger', { verb: 'edited', message: 'Late' }, at + 2500)
      expect(await stored()).toMatchObject({ text: null, author_name: null, deleted: true })
    })
  })

  it.each<[Channel, string]>([
    ['messenger', 'Maria Example'],
    ['instagram', 'maria.example'],
  ])('answers in private on %s and turns it into a conversation', async (channel, name) => {
    await connect(channel)
    await receive(channel)
    const response = await reply()
    expect(response.statusCode).toBe(202)
    const { id } = response.json()
    expect(await status(id)).toMatchObject({ status: 'queued' })
    await outbox()

    const [call] = h.graph.callsTo(SEND_PATH)
    expect(call?.body).toEqual({
      recipient: { comment_id: channel === 'messenger' ? COMMENT : '17800000000000001' },
      message: { text: 'Sent you the price' },
    })
    expect(await status(id)).toMatchObject({ status: 'sent', externalId: 'm_REPLY' })
    const [conversation] = await h.sql`
      select v.contact_external_id, v.contact_name, v.last_inbound_at
      from conversations v join messages m on m.conversation_id = v.id where m.id = ${id}`
    expect(conversation).toEqual({
      contact_external_id: PERSON,
      contact_name: name,
      last_inbound_at: null,
    })

    // Only the answer of the person opens the window.
    const [{ id: connectionId } = { id: '' }] = await h.sql<{ id: string }[]>`
      select id from connections`
    const follow = (key: string) =>
      h.api(
        'POST',
        '/messages',
        { connectionId, to: PERSON, message: { type: 'text', text: 'Anything else?' } },
        { 'idempotency-key': key },
      )
    expect((await follow('before-answer')).json()).toMatchObject({ error: 'outside_window' })
    await h.postWebhook(
      channel,
      pageWebhook(channel, {
        sender: { id: PERSON },
        recipient: { id: channel === 'messenger' ? PAGE_ID : INSTAGRAM_ID },
        timestamp: Date.now(),
        message: { mid: 'm_ANSWER', text: 'Thanks' },
      }),
    )
    await inbox()
    expect((await follow('after-answer')).statusCode).toBe(202)
    expect(await h.sql`select 1 from conversations`).toHaveLength(1)
  })

  it('keeps one message when the echo wins the race against the answer', async () => {
    await connect('messenger')
    await receive('messenger')
    h.graph.on('POST', SEND_PATH, async () => {
      await h.postWebhook(
        'messenger',
        pageWebhook('messenger', {
          sender: { id: PAGE_ID },
          recipient: { id: PERSON },
          timestamp: Date.now(),
          message: { mid: 'm_REPLY', is_echo: true, text: 'Sent you the price' },
        }),
      )
      await inbox()
      return { body: { recipient_id: PERSON, message_id: 'm_REPLY' } }
    })
    const { id } = (await reply()).json()
    await outbox()
    const rows = await h.sql`
      select m.id, v.contact_name from messages m join conversations v on v.id = m.conversation_id`
    expect(rows).toEqual([{ id, contact_name: 'Maria Example' }])
  })

  describe('one reply per comment', () => {
    beforeEach(async () => {
      await connect('messenger')
      await receive('messenger')
    })

    it('queues one when several requests arrive at once', async () => {
      const { id } = await stored()
      const answers = await Promise.all(Array.from({ length: 5 }, () => reply('Same', id)))
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 200, 200, 200, 202])
      expect(new Set(answers.map((answer) => answer.json().id)).size).toBe(1)
      await outbox()
      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(1)
      const other = await reply('Another text')
      expect(other.statusCode).toBe(409)
      expect(other.json()).toEqual({ error: 'already_replied' })
    })

    it('takes another try after a failure', async () => {
      let calls = 0
      h.graph.on('POST', SEND_PATH, () => {
        calls += 1
        return calls === 1
          ? graphError(100)
          : { body: { recipient_id: PERSON, message_id: 'm_REPLY' } }
      })
      const first = (await reply()).json()
      await outbox()
      expect(await status(first.id)).toMatchObject({ status: 'failed' })
      const second = await reply()
      expect(second.statusCode).toBe(202)
      expect(second.json().id).not.toBe(first.id)
      await outbox()
      expect(await status(second.json().id)).toMatchObject({ status: 'sent' })
    })
  })

  describe('when the send goes wrong', () => {
    beforeEach(async () => {
      await connect('messenger')
      await receive('messenger')
    })

    it.each([
      ['an unknown refusal', 987654],
      ['a comment already replied', 10900],
    ])('leaves %s after a lost answer as unconfirmed', async (_, code) => {
      let calls = 0
      h.graph.on('POST', SEND_PATH, () => {
        calls += 1
        return calls === 1 ? graphError(2, { is_transient: true }, 500) : graphError(code)
      })
      const { id } = (await reply()).json()
      await outbox()
      expect(calls).toBe(2)
      expect(await status(id)).toMatchObject({ status: 'failed', errorReason: 'unconfirmed' })
    })

    it('says when someone else already answered the comment', async () => {
      h.graph.on('POST', SEND_PATH, () => graphError(10900))
      const { id } = (await reply()).json()
      await outbox()
      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(1)
      expect(await status(id)).toMatchObject({
        status: 'failed',
        errorReason: 'comment_already_replied',
      })
    })

    it('does not answer a comment removed while the reply waited', async () => {
      const { id } = (await reply()).json()
      await receive('messenger', { verb: 'remove' })
      await outbox()
      expect(h.graph.callsTo(SEND_PATH)).toHaveLength(0)
      expect(await status(id)).toMatchObject({ status: 'failed', errorReason: 'comment_deleted' })
    })

    it('finds the conversation by the echo when the answer does not name the person', async () => {
      h.graph.on('POST', SEND_PATH, { message_id: 'm_REPLY' })
      const { id } = (await reply()).json()
      await outbox()
      await h.postWebhook(
        'messenger',
        pageWebhook('messenger', {
          sender: { id: PAGE_ID },
          recipient: { id: PERSON },
          timestamp: Date.now(),
          message: { mid: 'm_REPLY', is_echo: true, text: 'Sent you the price' },
        }),
      )
      await inbox()
      const rows = await h.sql`
        select m.id, v.contact_external_id as person
        from messages m join conversations v on v.id = m.conversation_id`
      expect(rows).toEqual([{ id, person: PERSON }])
    })
  })

  it('keeps the name and the window of someone who already has a conversation', async () => {
    const connectionId = await connect('messenger')
    await h.sql`
      insert into conversations
        (account_id, connection_id, channel, contact_external_id, contact_name, last_inbound_at)
      values
        (${h.ctx.accountId}, ${connectionId}, 'messenger', ${PERSON}, 'Real Name', '2026-01-01')`
    await receive('messenger')
    await reply()
    await outbox()
    const rows = await h.sql`select contact_name, last_inbound_at from conversations`
    expect(rows).toEqual([{ contact_name: 'Real Name', last_inbound_at: new Date('2026-01-01') }])
  })

  describe('refuses before calling Meta', () => {
    beforeEach(() => connect('messenger'))

    it.each([
      ['a comment of the Page itself', { from: { id: PAGE_ID } }, 0, 'own_comment'],
      ['a removed comment', { verb: 'remove' }, 0, 'comment_deleted'],
      ['a comment older than 7 days', {}, 8 * DAY, 'comment_too_old'],
    ])('%s', async (_what, value, age, error) => {
      await receive('messenger', value, Date.now() - age)
      const response = await reply()
      expect(response.statusCode).toBe(422)
      expect(response.json()).toEqual({ error })
      expect(await h.sql`select 1 from outbox`).toHaveLength(0)
    })

    it('a text above the limit, a stopped connection and an unknown comment', async () => {
      await receive('messenger')
      expect((await reply('x'.repeat(2001))).json()).toEqual({ error: 'invalid_message' })
      await h.sql`update connections set status = 'needs_reauth'`
      expect((await reply()).statusCode).toBe(409)
      expect((await reply('Hi', '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404)
      expect((await reply('Hi', 'nope')).statusCode).toBe(404)
      expect(await h.sql`select 1 from messages`).toHaveLength(0)
    })

    it('a comment of another account', async () => {
      await receive('messenger')
      const { id } = await stored()
      await h.sql`update comments set account_id = ${await h.addOtherAccount()}`
      expect((await reply('Hi', id)).statusCode).toBe(404)
    })
  })

  it('goes away with the connection', async () => {
    await connect('messenger')
    await receive('messenger')
    await reply()
    await h.sql`delete from connections`
    expect(await h.sql`select 1 from comments`).toHaveLength(0)
    expect(await h.sql`select 1 from messages`).toHaveLength(0)
  })
})
