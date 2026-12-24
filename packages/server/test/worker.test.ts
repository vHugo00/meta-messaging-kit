import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createInboxWorker } from '../src/inbox/worker.ts'
import { createQueueWorker, type Job, type QueueWorker } from '../src/queue/worker.ts'
import {
  CUSTOMER,
  createHarness,
  databaseUrl,
  type Harness,
  whatsappAccountUpdate,
  whatsappEcho,
  whatsappMessage,
  whatsappStatus,
} from './helpers/harness.ts'

describe.skipIf(databaseUrl === null)('queue worker', () => {
  let h: Harness
  let connectionId: string
  const running: QueueWorker[] = []

  beforeAll(async () => {
    h = await createHarness()
  })
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await Promise.all(running.splice(0).map((worker) => worker.stop()))
    await h.reset()
    connectionId = await h.addConnection()
  })

  /** Inserts a raw inbox row. `seq` is both the payload and the position in the lane. */
  async function addEvent(lane: string, seq: number, key = `${lane}:${seq}`): Promise<void> {
    await h.sql`
      insert into queue_lanes (queue, account_id, lane_key)
      values ('inbox', ${h.ctx.accountId}, ${lane}) on conflict do nothing`
    await h.sql`
      insert into inbox
        (account_id, connection_id, channel, kind, dedupe_key, lane_key, order_at, payload)
      values
        (${h.ctx.accountId}, ${connectionId}, 'whatsapp', 'unknown', ${key}, ${lane},
         ${new Date(Date.UTC(2026, 0, 1) + seq * 1000)}, ${JSON.stringify({ seq })}::text::jsonb)`
  }

  function worker(
    handle: (job: Job) => Promise<void>,
    options: Partial<Parameters<typeof createQueueWorker>[0]> = {},
  ): QueueWorker {
    const created = createQueueWorker({
      sql: h.sql,
      queue: 'inbox',
      log: h.ctx.log,
      pollMs: 100,
      backoff: () => 0,
      handle: async (job) => {
        await handle(job)
        return undefined
      },
      ...options,
    })
    running.push(created)
    return created
  }

  const states = async () => {
    const rows = await h.sql<{ dedupe_key: string; state: string; attempts: number }[]>`
      select dedupe_key, state, attempts from inbox order by id`
    return Object.fromEntries(rows.map((row) => [row.dedupe_key, `${row.state}:${row.attempts}`]))
  }

  async function until(check: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error('condition not reached in time')
      await sleep(25)
    }
  }

  it('never runs two events of one conversation at once and keeps Meta order, with several workers', async () => {
    const lanes = 6
    const perLane = 12
    // Inserted in a scrambled order: the order must come from order_at, not from arrival.
    const all: [string, number][] = []
    for (let lane = 0; lane < lanes; lane++) {
      for (let seq = 0; seq < perLane; seq++) all.push([`c:lane-${lane}`, seq])
    }
    all.sort(() => Math.random() - 0.5)
    for (const [lane, seq] of all) await addEvent(lane, seq)

    const active = new Map<string, number>()
    const processed = new Map<string, number[]>()
    let overlaps = 0
    let peak = 0
    const handle = async (job: Job) => {
      const busy = (active.get(job.laneKey) ?? 0) + 1
      active.set(job.laneKey, busy)
      if (busy > 1) overlaps += 1
      peak = Math.max(
        peak,
        [...active.values()].reduce((sum, n) => sum + n, 0),
      )
      await sleep(Math.random() * 8)
      const list = processed.get(job.laneKey) ?? []
      list.push((job.payload as { seq: number }).seq)
      processed.set(job.laneKey, list)
      active.set(job.laneKey, busy - 1)
    }

    const workers = [
      worker(handle, { concurrency: 4 }),
      worker(handle, { concurrency: 4 }),
      worker(handle, { concurrency: 4 }),
    ]
    await Promise.all(workers.map((w) => w.start()))
    await until(async () => {
      const [row] = await h.sql<{ left: number }[]>`
        select count(*)::int as left from inbox where state <> 'done'`
      return row?.left === 0
    })

    expect(overlaps).toBe(0)
    expect(peak).toBeGreaterThan(1)
    expect(processed.size).toBe(lanes)
    const inOrder = Array.from({ length: perLane }, (_, seq) => seq)
    for (const seqs of processed.values()) expect(seqs).toEqual(inOrder)
    const lanesLeftBusy = await h.sql`select 1 from queue_lanes where busy`
    expect(lanesLeftBusy).toHaveLength(0)
  })

  it('processes every event exactly once when workers race for the same lanes', async () => {
    for (let seq = 0; seq < 40; seq++) await addEvent(`c:lane-${seq % 3}`, seq)
    const seen: number[] = []
    const handle = async (job: Job) => {
      seen.push((job.payload as { seq: number }).seq)
    }
    const workers = Array.from({ length: 4 }, () => worker(handle, { concurrency: 3 }))
    await Promise.all(workers.map((w) => w.drain()))
    expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, seq) => seq))
  })

  it('wakes up on NOTIFY without waiting for the poll', async () => {
    const seen: string[] = []
    const listening = worker(async (job) => void seen.push(job.id), { pollMs: 60_000 })
    await listening.start()
    await sleep(150)
    const startedAt = Date.now()
    await addEvent('c:notify', 1)
    await until(async () => seen.length === 1, 5000)
    expect(Date.now() - startedAt).toBeLessThan(3000)
  })

  it('falls back to polling for work that was due without a notification', async () => {
    await addEvent('c:poll', 1)
    await h.sql`update inbox set next_attempt_at = now() + interval '300 milliseconds'`
    const seen: string[] = []
    const polling = worker(async (job) => void seen.push(job.id), { pollMs: 100 })
    await polling.start()
    await until(async () => seen.length === 1, 5000)
  })

  it('retries with backoff and holds the later events of that conversation', async () => {
    await addEvent('c:slow', 1)
    await addEvent('c:slow', 2)
    await addEvent('c:other', 1)
    const failing = worker(
      async (job) => {
        if (job.laneKey === 'c:slow') throw new Error('boom')
      },
      { backoff: (attempt) => attempt * 60_000 },
    )
    await failing.drain()

    expect(await states()).toEqual({
      'c:slow:1': 'pending:1',
      'c:slow:2': 'pending:0',
      'c:other:1': 'done:1',
    })
    const [row] = await h.sql<{ wait: number; last_error: string }[]>`
      select extract(epoch from next_attempt_at - now())::float as wait, last_error
      from inbox where dedupe_key = 'c:slow:1'`
    expect(row?.wait).toBeGreaterThan(50)
    expect(row?.wait).toBeLessThanOrEqual(60)
    expect(row?.last_error).toBe('Error')
  })

  it('moves an event to dead after the last attempt and lets the conversation go on', async () => {
    await addEvent('c:poison', 1)
    await addEvent('c:poison', 2)
    const attempts: number[] = []
    const failing = worker(
      async (job) => {
        if ((job.payload as { seq: number }).seq === 1) {
          attempts.push(job.attempts)
          throw new TypeError('always broken')
        }
      },
      { maxAttempts: 3 },
    )
    await failing.drain()

    expect(attempts).toEqual([1, 2, 3])
    expect(await states()).toEqual({ 'c:poison:1': 'dead:3', 'c:poison:2': 'done:1' })
    const [dead] = await h.sql`select last_error, finished_at from inbox where state = 'dead'`
    expect(dead?.last_error).toBe('TypeError')
    expect(dead?.finished_at).not.toBeNull()
  })

  it('lets the handler decide: dead at once, or a longer wait', async () => {
    await addEvent('c:fatal', 1)
    await addEvent('c:later', 1)
    const deadJobs: unknown[] = []
    const deciding = worker(
      async () => {
        throw new Error('nope')
      },
      {
        classify: (_error, job) =>
          job.laneKey === 'c:fatal'
            ? { action: 'dead', reason: 'permanent' }
            : { action: 'retry', reason: 'slow_down', minDelayMs: 15 * 60_000 },
        onDead: async (_tx, job, error) => void deadJobs.push([job.laneKey, String(error)]),
      },
    )
    await deciding.drain()
    expect(await states()).toEqual({ 'c:fatal:1': 'dead:1', 'c:later:1': 'pending:1' })
    expect(deadJobs).toEqual([['c:fatal', 'Error: nope']])
    const [dead] = await h.sql`select last_error from inbox where state = 'dead'`
    expect(dead?.last_error).toBe('permanent')
    const [later] = await h.sql<{ wait: number }[]>`
      select extract(epoch from next_attempt_at - now())::float as wait
      from inbox where dedupe_key = 'c:later:1'`
    expect(later?.wait).toBeGreaterThan(14 * 60)
  })

  it('rolls back the writes of a job whose completion fails', async () => {
    await addEvent('c:atomic', 1)
    let calls = 0
    const atomic = createQueueWorker({
      sql: h.sql,
      queue: 'inbox',
      log: h.ctx.log,
      backoff: () => 0,
      maxAttempts: 2,
      handle: async () => async (tx) => {
        calls += 1
        await tx`
          insert into deletion_requests (confirmation_code, account_id, status)
          values (${`code-${calls}`}, ${h.ctx.accountId}, 'pending')`
        if (calls === 1) throw new Error('fails after writing')
      },
    })
    await atomic.drain()
    const rows = await h.sql`select confirmation_code from deletion_requests`
    expect(rows.map((row) => row.confirmation_code)).toEqual(['code-2'])
    expect(await states()).toEqual({ 'c:atomic:1': 'done:2' })
  })

  it('returns the events of a dead worker to the queue', async () => {
    await addEvent('c:stuck', 1)
    await h.sql`
      update inbox set state = 'processing', attempts = 1, locked_by = 'gone',
        locked_at = now() - interval '10 minutes'`
    await h.sql`update queue_lanes set busy = true, busy_since = now() - interval '10 minutes'`
    const seen: number[] = []
    const reaper = worker(async (job) => void seen.push(job.attempts))
    expect(await reaper.drain()).toBe(0)
    expect(await reaper.maintain()).toBe(1)
    expect(await reaper.drain()).toBe(1)
    expect(seen).toEqual([2])
    expect(await states()).toEqual({ 'c:stuck:1': 'done:2' })
  })

  it('ignores the result of a worker that lost its claim', async () => {
    await addEvent('c:lost', 1)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = worker(async () => gate, { stuckAfterMs: 1 })
    const draining = slow.drain()
    await until(async () => (await states())['c:lost:1'] === 'processing:1')
    await sleep(20)
    await slow.maintain()
    expect(await states()).toEqual({ 'c:lost:1': 'pending:1' })
    release()
    await draining
    // The late completion wrote nothing: the event is still there for the next worker.
    expect((await states())['c:lost:1']).toMatch(/^(pending:1|done:2)$/)
  })

  it('finishes the job in flight on a graceful stop', async () => {
    await addEvent('c:graceful', 1)
    let finished = false
    const graceful = worker(async () => {
      await sleep(200)
      finished = true
    })
    await graceful.start()
    await until(async () => (await states())['c:graceful:1'] === 'processing:1')
    await graceful.stop()
    expect(finished).toBe(true)
    expect(await states()).toEqual({ 'c:graceful:1': 'done:1' })
  })

  describe('inbox handlers', () => {
    const messageOf = async (externalId: string) => {
      const [row] = await h.sql`
        select status, direction, type, error_code, error_reason, content from messages
        where external_id = ${externalId}`
      return row
    }

    it('turns a stored webhook into a message and opens the 24 hour window', async () => {
      const at = Date.UTC(2026, 0, 5, 10, 0, 0)
      await h.postWebhook('whatsapp', whatsappMessage({ id: 'wamid.IN', at, text: 'Hello' }))
      await createInboxWorker(h.ctx).drain()

      expect(await messageOf('wamid.IN')).toMatchObject({
        status: 'received',
        direction: 'inbound',
        type: 'text',
      })
      const [conversation] = await h.sql`
        select contact_external_id, contact_name, last_inbound_at from conversations`
      expect(conversation).toMatchObject({
        contact_external_id: '15551230001',
        contact_name: 'Maria Example',
      })
      expect(new Date(conversation?.last_inbound_at as string).getTime()).toBe(at)
    })

    it('does not move the window back when an old message arrives late', async () => {
      const recent = Date.UTC(2026, 0, 5, 10, 0, 0)
      await h.postWebhook('whatsapp', whatsappMessage({ at: recent }))
      await createInboxWorker(h.ctx).drain()
      await h.postWebhook('whatsapp', whatsappMessage({ at: recent - 3 * 60 * 60 * 1000 }))
      await createInboxWorker(h.ctx).drain()
      const [conversation] = await h.sql`select last_inbound_at from conversations`
      expect(new Date(conversation?.last_inbound_at as string).getTime()).toBe(recent)
      const [count] = await h.sql`select count(*)::int as count from messages`
      expect(count?.count).toBe(2)
    })

    describe('a message the API does not deliver', () => {
      const lost = {
        type: 'unsupported',
        unsupported: { type: 'media_placeholder' },
        errors: [{ code: 131060, title: 'This message is currently unavailable.' }],
      }

      it('is kept as a notice and opens the window all the same', async () => {
        const at = Date.UTC(2026, 0, 5, 10, 0, 0)
        await h.postWebhook('whatsapp', whatsappMessage({ id: 'wamid.LOST', at, content: lost }))
        await createInboxWorker(h.ctx).drain()
        expect(await messageOf('wamid.LOST')).toMatchObject({
          direction: 'inbound',
          type: 'unsupported',
          content: {
            content: {
              type: 'unsupported',
              original: 'media_placeholder',
              errors: [{ code: 131060 }],
            },
          },
        })
        const [conversation] = await h.sql`select last_inbound_at from conversations`
        expect(new Date(conversation?.last_inbound_at as string).getTime()).toBe(at)
      })

      it.each([
        ['the customer', 'after', whatsappMessage],
        ['the customer', 'before', whatsappMessage],
        ['the business', 'after', whatsappEcho],
        ['the business', 'before', whatsappEcho],
      ] as const)(
        'gives its place to the message itself when %s wrote it, delivered %s the notice',
        async (_who, moment, written) => {
          const text = { type: 'text', text: { body: 'Here it is' } }
          const notice = written({ id: 'wamid.LOST', content: lost })
          const whole = written({ id: 'wamid.LOST', content: text })
          for (const body of moment === 'after' ? [notice, whole] : [whole, notice]) {
            await h.postWebhook('whatsapp', body)
            await createInboxWorker(h.ctx).drain()
          }
          expect(await messageOf('wamid.LOST')).toMatchObject({
            type: 'text',
            content: { content: { text: 'Here it is' } },
          })
        },
      )

      it('belongs to the customer when the business sent it from the phone', async () => {
        const content = { type: 'poll' }
        await h.postWebhook('whatsapp', whatsappEcho({ id: 'wamid.POLL', content }))
        await createInboxWorker(h.ctx).drain()
        expect(await messageOf('wamid.POLL')).toMatchObject({
          direction: 'outbound',
          type: 'unsupported',
        })
        const [conversation, ...others] =
          await h.sql`select contact_external_id, last_inbound_at from conversations`
        expect(conversation).toEqual({ contact_external_id: CUSTOMER, last_inbound_at: null })
        expect(others).toHaveLength(0)
      })

      it('leaves no trace when it is only the envelope of an album', async () => {
        const content = { type: 'unsupported', unsupported: { type: 'album' } }
        await h.postWebhook('whatsapp', whatsappMessage({ content }))
        await createInboxWorker(h.ctx).drain()
        expect(await h.sql`select 1 from messages`).toHaveLength(0)
        expect(await h.sql`select 1 from conversations`).toHaveLength(0)
      })
    })

    describe('a deleted message', () => {
      const at = Date.UTC(2026, 0, 5, 10, 0, 0)
      const content = { type: 'revoke', revoke: { original_message_id: 'wamid.SECRET' } }
      const byCustomer = [
        whatsappMessage({ id: 'wamid.SECRET', at, text: 'my password is...' }),
        whatsappMessage({ id: 'wamid.UNDO', at: at + 60_000, content }),
      ]
      const byBusiness = [
        whatsappEcho({ id: 'wamid.SECRET', at }),
        whatsappEcho({ id: 'wamid.UNDO', at: at + 60_000, content }),
      ]

      it.each([
        ['the customer', 'after', 'inbound', byCustomer],
        ['the customer', 'before', 'inbound', byCustomer],
        ['the business', 'after', 'outbound', byBusiness],
        ['the business', 'before', 'outbound', byBusiness],
      ] as const)(
        'loses what it said when %s deletes it, and the news comes %s it',
        async (_who, moment, direction, [message, deletion]) => {
          for (const body of moment === 'after' ? [message, deletion] : [deletion, message]) {
            await h.postWebhook('whatsapp', body)
            await createInboxWorker(h.ctx).drain()
          }
          const rows = await h.sql`select direction, content, deleted_at from messages`
          expect(rows).toEqual([
            { direction, content: { content: { type: 'deleted' } }, deleted_at: expect.any(Date) },
          ])
          expect(await h.sql`select 1 from pending_statuses`).toHaveLength(0)
          // The customer did write, and that is what opens the window.
          const [conversation] = await h.sql`select last_inbound_at from conversations`
          expect(conversation?.last_inbound_at).toEqual(
            direction === 'inbound' ? new Date(at) : null,
          )
        },
      )
    })

    it('moves the status only up the ladder, whatever the arrival order', async () => {
      const [conversation] = await h.sql<{ id: string }[]>`
        insert into conversations (account_id, connection_id, channel, contact_external_id)
        values (${h.ctx.accountId}, ${connectionId}, 'whatsapp', '15551230001') returning id`
      await h.sql`
        insert into messages
          (account_id, connection_id, conversation_id, channel, direction, external_id, type,
           content, status)
        values (${h.ctx.accountId}, ${connectionId}, ${conversation?.id as string}, 'whatsapp',
                'outbound', 'wamid.OUT', 'text', '{}'::jsonb, 'sent')`
      const inbox = createInboxWorker(h.ctx)
      const deliver = async (status: string, errorCode?: number) => {
        await h.postWebhook(
          'whatsapp',
          whatsappStatus('wamid.OUT', status, errorCode ? { errorCode } : {}),
        )
        await inbox.drain()
        return (await messageOf('wamid.OUT'))?.status
      }

      expect(await deliver('delivered')).toBe('delivered')
      expect(await deliver('sent')).toBe('delivered')
      expect(await deliver('read')).toBe('read')
      expect(await deliver('delivered')).toBe('read')
      expect(await deliver('failed', 131026)).toBe('failed')
      expect(await messageOf('wamid.OUT')).toMatchObject({
        error_code: 131026,
        error_reason: 'recipient_undeliverable',
      })
    })

    it('holds a receipt that arrives before its message', async () => {
      await h.postWebhook('whatsapp', whatsappStatus('wamid.EARLY', 'delivered'))
      await createInboxWorker(h.ctx).drain()
      const held = await h.sql`select external_id, status from pending_statuses`
      expect(held).toEqual([expect.objectContaining({ external_id: 'wamid.EARLY' })])
      expect(await states()).toEqual({ 'whatsapp:status:wamid.EARLY:delivered': 'done:1' })
    })

    it.each([
      'PARTNER_REMOVED',
      'PARTNER_APP_UNINSTALLED',
      'ACCOUNT_OFFBOARDED',
      'ACCOUNT_DELETED',
    ])('drops the token when Meta reports %s', async (event) => {
      await h.postWebhook('whatsapp', whatsappAccountUpdate(event, { at: Date.now() + 1000 }))
      await createInboxWorker(h.ctx).drain()
      const [connection] =
        await h.sql`select status, status_reason, encrypted_token from connections`
      expect(connection).toMatchObject({
        status: 'disconnected',
        status_reason: event,
        encrypted_token: null,
      })
    })
  })
})
