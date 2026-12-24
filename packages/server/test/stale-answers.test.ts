import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { refreshTokens } from '../src/connections/refresh.ts'
import { saveConnection } from '../src/connections/store.ts'
import { tokenContext } from '../src/context.ts'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { createOutboxWorker } from '../src/outbox/sender.ts'
import { graphError } from './helpers/fake-graph.ts'
import {
  CUSTOMER,
  createHarness,
  databaseUrl,
  debugTokenAnswer,
  type Harness,
  PHONE_NUMBER_ID,
  WABA_ID,
  whatsappAccountUpdate,
  whatsappMessage,
} from './helpers/harness.ts'

const DAY = 24 * 60 * 60 * 1000

/** A call to Meta takes seconds. Whatever it says is about the connection as it was before. */
describe.skipIf(databaseUrl === null)('answers that come late', () => {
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

  const reconnect = async () => {
    // Not in the same millisecond as the call that is still waiting.
    await sleep(5)
    await saveConnection(h.ctx, {
      channel: 'whatsapp',
      externalAccountId: PHONE_NUMBER_ID,
      externalParentId: WABA_ID,
      accessToken: 'TOKEN_OF_THE_NEW_LOGIN',
      tokenExpiresAt: new Date(Date.now() + 60 * DAY),
      authorizedByUserId: null,
      tokenChecked: true,
    })
  }
  const stored = async (id: string) => {
    const [row] = await h.sql`
      select status, status_reason, encrypted_token from connections where id = ${id}`
    return {
      status: row?.status,
      token: row?.encrypted_token && h.ctx.vault.decrypt(row.encrypted_token, tokenContext(id)),
    }
  }
  const fresh = { status: 'active', token: 'TOKEN_OF_THE_NEW_LOGIN' }

  it.each([190, 133010])('a send refused with %i does not undo a reconnection', async (code) => {
    const id = await h.addConnection()
    await h.postWebhook('whatsapp', whatsappMessage())
    await createInboxWorker(h.ctx).drain()
    await h.api(
      'POST',
      '/messages',
      { connectionId: id, to: CUSTOMER, message: { type: 'text', text: 'Hi' } },
      { 'idempotency-key': `stale-send-${code}` },
    )
    h.graph.on('POST', `${PHONE_NUMBER_ID}/messages`, async () => {
      await reconnect()
      return graphError(code)
    })
    await createOutboxWorker(h.ctx).drain()
    expect(await stored(id)).toEqual(fresh)
  })

  describe('the refresh job', () => {
    const expiring = () => h.addConnection({ tokenExpiresAt: new Date(Date.now() + 5 * DAY) })

    it('does not write a token back into a connection that was disconnected', async () => {
      const id = await expiring()
      h.graph
        .on('DELETE', `${WABA_ID}/subscribed_apps`, { success: true })
        .on('GET', 'debug_token', debugTokenAnswer(Date.now() + 60 * DAY))
        .on('*', 'oauth/access_token', async () => {
          await h.api('DELETE', `/connections/${id}`)
          return { body: { access_token: 'RENEWED_TOKEN', expires_in: 5_184_000 } }
        })
      expect(await refreshTokens(h.ctx)).toMatchObject({ refreshed: 0 })
      expect(await stored(id)).toEqual({ status: 'disconnected', token: null })
    })

    it('does not replace the token of a new login with the renewed old one', async () => {
      const id = await expiring()
      h.graph
        .on('GET', 'debug_token', debugTokenAnswer(Date.now() + 60 * DAY))
        .on('*', 'oauth/access_token', async () => {
          await reconnect()
          return { body: { access_token: 'RENEWED_TOKEN', expires_in: 5_184_000 } }
        })
      expect(await refreshTokens(h.ctx)).toMatchObject({ refreshed: 0 })
      expect(await stored(id)).toEqual(fresh)
    })

    it('does not take down a new login because the old token was dead', async () => {
      const id = await expiring()
      h.graph.on('*', 'oauth/access_token', async () => {
        await reconnect()
        return graphError(190, {}, 400)
      })
      expect(await refreshTokens(h.ctx)).toMatchObject({ needsReauth: 0 })
      expect(await stored(id)).toEqual(fresh)
    })
  })

  it('a check that asked with the old token leaves the new login alone', async () => {
    const id = await h.addConnection({ status: 'blocked', statusReason: 'payment_issue' })
    for (const answer of [
      { body: { id: PHONE_NUMBER_ID, status: 'BANNED' } },
      graphError(190, {}, 401),
    ]) {
      h.graph.on('GET', PHONE_NUMBER_ID, async () => {
        await reconnect()
        return answer
      })
      const response = await h.api('POST', `/connections/${id}/check`)
      expect(response.json()).toEqual({ id, status: 'active', statusReason: null })
      expect(await stored(id)).toEqual(fresh)
    }
  })

  it('a check does not register a number that was connected again meanwhile', async () => {
    // The new login may be of the number that also lives in the phone app, and registering it
    // would take it away from there.
    const id = await h.addConnection({ status: 'blocked', statusReason: 'phone_not_registered' })
    h.graph
      .on('GET', PHONE_NUMBER_ID, async () => {
        await reconnect()
        return { body: { id: PHONE_NUMBER_ID, status: 'DISCONNECTED' } }
      })
      .on('POST', `${PHONE_NUMBER_ID}/register`, { success: true })
    const response = await h.api('POST', `/connections/${id}/check`)
    expect(response.json()).toEqual({ id, status: 'active', statusReason: null })
    expect(h.graph.callsTo(`${PHONE_NUMBER_ID}/register`)).toHaveLength(0)
    expect(await stored(id)).toEqual(fresh)
  })

  it('a disconnection wins over a login that ended meanwhile', async () => {
    const id = await h.addConnection()
    h.graph.on('DELETE', `${WABA_ID}/subscribed_apps`, async () => {
      await reconnect()
      return { body: { success: true } }
    })
    const response = await h.api('DELETE', `/connections/${id}`)
    expect(response.json()).toMatchObject({ status: 'disconnected', unsubscribed: true })
    expect(await stored(id)).toEqual({ status: 'disconnected', token: null })
  })

  it('a removal from before the reconnection is old news', async () => {
    const id = await h.addConnection()
    await h.postWebhook(
      'whatsapp',
      whatsappAccountUpdate('PARTNER_REMOVED', { at: Date.now() - 60_000 }),
    )
    await createInboxWorker(h.ctx).drain()
    expect(await stored(id)).toMatchObject({ status: 'active' })
  })
})
