import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { lookupNames } from '../src/connections/names.ts'
import { saveConnection } from '../src/connections/store.ts'
import { createInboxWorker } from '../src/inbox/worker.ts'
import {
  createHarness,
  databaseUrl,
  type Harness,
  INSTAGRAM_ID,
  messengerMessage,
  PAGE_ID,
  pageWebhook,
  whatsappMessage,
} from './helpers/harness.ts'

const PERSON = '600000000000001'

describe.skipIf(databaseUrl === null)('names of the contacts', () => {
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

  const people = () => h.sql`select contact_name, contact_username from conversations`
  const makeDue = () =>
    h.sql`
      update conversations set name_next_attempt_at = now()
      where name_next_attempt_at is not null`

  async function writesOnMessenger(): Promise<void> {
    await h.addConnection({
      channel: 'messenger',
      externalAccountId: PAGE_ID,
      externalParentId: null,
    })
    await h.postWebhook('messenger', messengerMessage({ from: PERSON }))
    await createInboxWorker(h.ctx).drain()
  }

  it('finds the person of Instagram, with the username', async () => {
    await h.addConnection({
      channel: 'instagram',
      externalAccountId: INSTAGRAM_ID,
      externalParentId: PAGE_ID,
    })
    await h.postWebhook(
      'instagram',
      pageWebhook('instagram', {
        sender: { id: PERSON },
        recipient: { id: INSTAGRAM_ID },
        timestamp: Date.now(),
        message: { mid: 'mid.HELLO', text: 'Hello' },
      }),
    )
    await createInboxWorker(h.ctx).drain()
    h.graph.on('GET', PERSON, { id: PERSON, name: 'Maria Example', username: 'maria.example' })

    expect(await lookupNames(h.ctx)).toBe(1)
    expect(await people()).toEqual([
      { contact_name: 'Maria Example', contact_username: 'maria.example' },
    ])
    h.graph.calls.length = 0
    expect(await lookupNames(h.ctx)).toBe(0)
    expect(h.graph.calls).toHaveLength(0)
    expect(h.logs()).not.toContain('Maria Example')
  })

  it('asks once when two processes look at the same time', async () => {
    await writesOnMessenger()
    h.graph.on('GET', PERSON, { first_name: 'Maria', last_name: 'Example' })
    await Promise.all([lookupNames(h.ctx), lookupNames(h.ctx)])
    expect(h.graph.callsTo(PERSON)).toHaveLength(1)
    expect(await people()).toMatchObject([{ contact_name: 'Maria Example' }])
  })

  it('waits between failures, gives up, and starts over when the Page connects again', async () => {
    await writesOnMessenger()
    await lookupNames(h.ctx)
    await lookupNames(h.ctx)
    expect(h.graph.callsTo(PERSON)).toHaveLength(1)

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await makeDue()
      await lookupNames(h.ctx)
    }
    expect(h.graph.callsTo(PERSON)).toHaveLength(4)

    await saveConnection(h.ctx, {
      channel: 'messenger',
      externalAccountId: PAGE_ID,
      accessToken: 'NEW_TOKEN',
      tokenExpiresAt: null,
      tokenChecked: true,
      authorizedByUserId: null,
    })
    h.graph.on('GET', PERSON, { first_name: 'Maria', last_name: 'Example' })
    expect(await lookupNames(h.ctx)).toBe(1)
  })

  it('does not use a token that Meta already refused', async () => {
    await writesOnMessenger()
    await h.sql`update connections set status = 'needs_reauth'`
    expect(await lookupNames(h.ctx)).toBe(0)
    expect(h.graph.calls).toHaveLength(0)
  })

  it('leaves alone WhatsApp, which sends the name, and connections that are over', async () => {
    await writesOnMessenger()
    await h.addConnection()
    await h.postWebhook('whatsapp', whatsappMessage())
    await createInboxWorker(h.ctx).drain()
    await h.sql`update conversations set contact_name = null`
    await h.sql`update connections set status = 'revoked', encrypted_token = null
      where channel = 'messenger'`
    expect(await lookupNames(h.ctx)).toBe(0)
    expect(h.graph.calls).toHaveLength(0)
  })
})
