import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { requestAppSyncs } from '../src/connections/appSync.ts'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { type GraphCall, graphError } from './helpers/fake-graph.ts'
import {
  CUSTOMER,
  createHarness,
  databaseUrl,
  debugTokenAnswer,
  type Harness,
  PHONE_NUMBER_ID,
  WABA_ID,
  whatsappMessage,
  whatsappStatus,
} from './helpers/harness.ts'

const DAY = 24 * 60 * 60 * 1000
const BUSINESS = '15550001111'
const SYNC = `${PHONE_NUMBER_ID}/smb_app_data`

function webhook(field: string, value: Record<string, unknown>) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA_ID,
        time: Math.floor(Date.now() / 1000),
        changes: [
          {
            field,
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: BUSINESS, phone_number_id: PHONE_NUMBER_ID },
              ...value,
            },
          },
        ],
      },
    ],
  }
}

const seconds = (at: number) => String(Math.floor(at / 1000))

function past(id: string, daysAgo: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    from: CUSTOMER,
    timestamp: seconds(Date.now() - daysAgo * DAY),
    type: 'text',
    text: { body: `Said in ${id}` },
    ...extra,
  }
}

function chunk(messages: unknown[], progress = 50, order = 1) {
  return webhook('history', {
    history: [
      {
        metadata: { phase: 0, chunk_order: order, progress },
        threads: [{ id: CUSTOMER, context: { wa_id: CUSTOMER }, messages }],
      },
    ],
  })
}

describe.skipIf(databaseUrl === null)('coexistence', () => {
  let h: Harness

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })

  let onboarded: number
  beforeEach(async () => {
    await h.reset()
    onboarded = Date.now() - 60_000
    h.graph
      .on('*', 'oauth/access_token', { access_token: 'BUSINESS_TOKEN' })
      .on('GET', `${WABA_ID}/phone_numbers`, () => ({
        body: {
          data: [{ id: PHONE_NUMBER_ID, last_onboarded_time: new Date(onboarded).toISOString() }],
        },
      }))
      .on('POST', `${WABA_ID}/subscribed_apps`, { success: true })
      .on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, is_on_biz_app: true })
      .on('POST', SYNC, { messaging_product: 'whatsapp', request_id: 'REQUEST' })
      .on('GET', 'debug_token', debugTokenAnswer(0))
  })

  const signup = () =>
    h.api('POST', '/connections/whatsapp/embedded-signup', { code: 'CODE', wabaId: WABA_ID })
  const asked = () =>
    h.graph.callsTo(SYNC).map((call) => (call.body as { sync_type: string }).sync_type)
  const syncs = async () => {
    const rows = await h.sql<{ kind: string; status: string }[]>`select kind, status from app_syncs`
    return Object.fromEntries(rows.map((row) => [row.kind, row.status]))
  }
  const listed = async () => (await h.api('GET', '/connections')).json().connections[0]
  const makeDue = () => h.sql`update app_syncs set next_attempt_at = now()`
  const messages = () =>
    h.sql`
      select external_id, direction, type, status, content, deleted_at from messages
      order by occurred_at`
  async function deliver(...bodies: unknown[]) {
    for (const body of bodies) expect((await h.postWebhook('whatsapp', body)).statusCode).toBe(200)
    await createInboxWorker(h.ctx).drain()
    const [{ left } = { left: null }] = await h.sql`
      select count(*)::int as left from inbox where state <> 'done'`
    expect(left).toBe(0)
  }

  describe('asking for the data of the phone', () => {
    it('asks for contacts and then history, once the connection can receive them', async () => {
      const stored: number[] = []
      h.graph.on('POST', SYNC, async () => {
        const rows = await h.sql`select 1 from connections where status = 'active'`
        stored.push(rows.length)
        return { body: { request_id: 'REQUEST' } }
      })
      const response = await signup()
      expect(response.statusCode).toBe(201)
      expect(response.json().coexistence).toBe(true)
      expect(asked()).toEqual(['smb_app_state_sync', 'history'])
      expect(stored).toEqual([1, 1])
      expect(h.graph.callsTo(`${PHONE_NUMBER_ID}/register`)).toHaveLength(0)
      expect(await listed()).toMatchObject({
        coexistence: true,
        history: { status: 'requested', progress: null },
      })
    })

    it('asks nothing of a number that is not in the phone app', async () => {
      h.graph
        .on('GET', PHONE_NUMBER_ID, { id: PHONE_NUMBER_ID, status: 'CONNECTED' })
        .on('POST', `${PHONE_NUMBER_ID}/register`, { success: true })
      await signup()
      expect(asked()).toEqual([])
      expect(await listed()).toMatchObject({ coexistence: false, history: null })
    })

    it('connects anyway when Meta is down, and asks again later', async () => {
      h.graph.on('POST', SYNC, () => graphError(2, {}, 503))
      expect((await signup()).statusCode).toBe(201)
      expect(await syncs()).toEqual({ contacts: 'pending', history: 'pending' })
      expect(asked()).toEqual(['smb_app_state_sync'])

      h.graph.on('POST', SYNC, { request_id: 'REQUEST' })
      await requestAppSyncs(h.ctx)
      expect(asked()).toHaveLength(1)
      await makeDue()
      await requestAppSyncs(h.ctx)
      expect(await syncs()).toEqual({ contacts: 'requested', history: 'requested' })
    })

    it('never asks twice, not even from two processes or in another login', async () => {
      await signup()
      await Promise.all([requestAppSyncs(h.ctx), requestAppSyncs(h.ctx)])
      await signup()
      expect(asked()).toHaveLength(2)
      // The owner disconnected on the phone and did it all again: a new chance.
      onboarded = Date.now()
      await signup()
      expect(asked()).toHaveLength(4)
    })

    it('goes on to the history when Meta refuses the contacts for good', async () => {
      h.graph.on('POST', SYNC, (call: GraphCall) =>
        (call.body as { sync_type: string }).sync_type === 'history'
          ? { body: { request_id: 'REQUEST' } }
          : graphError(100),
      )
      await signup()
      expect(await syncs()).toEqual({ contacts: 'failed', history: 'requested' })
    })

    it('gives up after the 24 hours Meta allows, and on a connection that ended', async () => {
      h.graph.on('POST', SYNC, () => graphError(2, {}, 503))
      await signup()
      await makeDue()
      await h.sql`update connections set status = 'disconnected'`
      await requestAppSyncs(h.ctx)
      expect(asked()).toHaveLength(1)

      await h.sql`update connections set status = 'active'`
      await h.sql`update app_syncs set expires_at = now()`
      await requestAppSyncs(h.ctx)
      expect(asked()).toHaveLength(1)
      expect(await syncs()).toEqual({ contacts: 'failed', history: 'failed' })
    })
  })

  describe('importing the history', () => {
    beforeEach(async () => {
      await signup()
    })

    it('stores both sides without opening the 24 hour window', async () => {
      await deliver(
        chunk([
          past('wamid.1', 3),
          past('wamid.2', 2, { from: BUSINESS, history_context: { status: 'READ' } }),
          past('wamid.3', 1, { type: 'media_placeholder', text: undefined }),
          past('wamid.4', 1, { type: 'reaction', reaction: { emoji: '👍' } }),
        ]),
      )
      expect(await messages()).toEqual([
        expect.objectContaining({ external_id: 'wamid.1', direction: 'inbound', type: 'text' }),
        expect.objectContaining({ direction: 'outbound', status: 'read' }),
        expect.objectContaining({ external_id: 'wamid.3', type: 'unsupported' }),
      ])
      const [conversation] = await h.sql`select * from conversations`
      expect(conversation?.last_inbound_at).toBeNull()
      expect(conversation?.last_message_at).not.toBeNull()
      expect(await listed()).toMatchObject({ history: { status: 'requested', progress: 50 } })
    })

    it('takes chunks again and out of order without repeating or going back', async () => {
      const first = chunk([past('wamid.1', 9)], 40, 1)
      const last = chunk([past('wamid.2', 5), past('wamid.1', 9)], 100, 2)
      await deliver(last, first, last)
      expect(await messages()).toHaveLength(2)
      expect(await listed()).toMatchObject({ history: { status: 'completed', progress: 100 } })
    })

    it('puts a file in the place of its placeholder, in any order', async () => {
      const placeholder = (id: string, extra = {}) =>
        past(id, 1, { type: 'media_placeholder', text: undefined, ...extra })
      const image = (id: string, extra = {}) =>
        past(id, 1, { type: 'image', text: undefined, image: { id: '900' }, ...extra })
      await deliver(
        chunk([placeholder('wamid.1'), placeholder('wamid.3', { from: BUSINESS })]),
        webhook('history', { messages: [image('wamid.1'), image('wamid.2')] }),
        // Sent by the business, and Meta does not say to whom.
        webhook('history', { messages: [image('wamid.3', { from: BUSINESS })] }),
      )
      await deliver(chunk([placeholder('wamid.2')], 60, 2))
      expect((await messages()).map((row) => row.type)).toEqual(['image', 'image', 'image'])
      expect(await h.sql`select 1 from conversations`).toHaveLength(1)
    })

    it('leaves live messages alone and applies what came before the history', async () => {
      await deliver(
        whatsappMessage({ id: 'wamid.1', text: 'Live' }),
        whatsappStatus('wamid.2', 'read'),
      )
      await deliver(
        chunk([
          past('wamid.1', 0),
          past('wamid.2', 1, { from: BUSINESS, history_context: { status: 'SENT' } }),
        ]),
      )
      const rows = await messages()
      expect(rows).toHaveLength(2)
      expect(rows.find((row) => row.external_id === 'wamid.1')?.content).toMatchObject({
        content: { text: 'Live' },
      })
      expect(rows.find((row) => row.external_id === 'wamid.2')?.status).toBe('read')
      const [conversation] = await h.sql`select * from conversations`
      expect(conversation).toMatchObject({ contact_name: 'Maria Example' })
      expect(conversation?.last_inbound_at).not.toBeNull()
    })

    it('imports a conversation bigger than one batch, and stops at the age limit', async () => {
      const many = Array.from({ length: 450 }, (_, index) => past(`wamid.${index}`, 1))
      h.ctx.env.HISTORY_IMPORT_DAYS = 30
      try {
        await deliver(chunk([...many, past('wamid.OLD', 31)]))
      } finally {
        h.ctx.env.HISTORY_IMPORT_DAYS = 180
      }
      expect(await messages()).toHaveLength(450)
    })

    it('does not take late news of an earlier onboarding for an answer to the new request', async () => {
      h.graph.on('POST', SYNC, () => graphError(2, {}, 503))
      onboarded = Date.now()
      await signup()
      await deliver(chunk([past('wamid.1', 9)], 100))
      expect(await syncs()).toEqual({ contacts: 'pending', history: 'pending' })
    })

    it('stops waiting when nothing comes for a day, as with a phone without chats', async () => {
      await h.sql`update app_syncs set updated_at = now() - interval '25 hours'`
      await requestAppSyncs(h.ctx)
      expect(await syncs()).toEqual({ contacts: 'requested', history: 'completed' })
    })

    it('says that the owner did not share the history', async () => {
      await deliver(webhook('history', { history: [{ errors: [{ code: 2593109 }] }] }))
      const file = past('wamid.1', 1, { type: 'image', image: { id: '900' } })
      await deliver(webhook('history', { messages: [file] }))
      expect(await listed()).toMatchObject({ status: 'active', history: { status: 'declined' } })
    })
  })

  describe('address book', () => {
    const contact = (action: string, at: number, extra: Record<string, unknown> = {}) => ({
      type: 'contact',
      contact: { phone_number: CUSTOMER, ...extra },
      action,
      metadata: { timestamp: seconds(at) },
    })
    const sync = (...items: unknown[]) => webhook('smb_app_state_sync', { state_sync: items })
    const contacts = () =>
      h.sql`select external_id, full_name, removed_at from contacts order by external_id`

    it('keeps the newest news of each contact, whatever the order', async () => {
      await signup()
      const now = Date.now()
      await deliver(
        sync(
          contact('add', now - 5000, { full_name: 'Old name' }),
          contact('add', now - 3000, { full_name: 'Maria from the shop' }),
          contact('add', now, { phone_number: undefined, user_id: 'BR.USER1', full_name: 'Ana' }),
        ),
      )
      expect(await contacts()).toEqual([
        { external_id: CUSTOMER, full_name: 'Maria from the shop', removed_at: null },
        { external_id: 'BR.USER1', full_name: 'Ana', removed_at: null },
      ])
      await deliver(sync(contact('remove', now)))
      await deliver(sync(contact('add', now - 1000, { full_name: 'Late' })))
      expect((await contacts())[0]).toEqual({
        external_id: CUSTOMER,
        full_name: null,
        removed_at: expect.any(Date),
      })
    })

    it('goes away with the connection', async () => {
      await signup()
      await deliver(sync(contact('add', Date.now(), { full_name: 'Maria' })))
      await h.sql`delete from connections`
      expect(await contacts()).toEqual([])
    })
  })
})
