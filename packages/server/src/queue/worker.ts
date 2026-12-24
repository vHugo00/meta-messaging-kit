import type { Channel } from '@meta-messaging-kit/core'
import type { Logger } from 'pino'
import type { Sql, Tx } from '../db.ts'
import { backoffDelay } from './backoff.ts'

export type QueueName = 'inbox' | 'outbox'

export interface Job {
  id: string
  accountId: string
  connectionId: string
  channel: Channel
  laneKey: string
  /** Counts this attempt: 1 on the first run. */
  attempts: number
  /** When this attempt started, by the clock of the database. */
  claimedAt: Date
  payload: unknown
  /** Outbox only. */
  messageId: string | null
}

/** Database writes of a job. They run in the transaction that marks the job as done. */
export type Commit = (tx: Tx) => Promise<void>

export interface FailureDecision {
  action: 'retry' | 'dead'
  /** Short, stable and free of personal data: it is stored in `last_error`. */
  reason: string
  /** Wait at least this long before the next attempt. */
  minDelayMs?: number
}

export interface QueueWorkerOptions {
  sql: Sql
  queue: QueueName
  log: Logger
  /**
   * Does the work. Anything slow (a call to Meta) happens here, outside any transaction, and
   * the returned function writes the result atomically with the completion of the job.
   */
  handle(job: Job): Promise<Commit | undefined>
  /** Maps an error to retry or dead. Default: always retry. */
  classify?(error: unknown, job: Job): FailureDecision
  /** Runs in the transaction that moves a job to `dead`, with the error that killed it. */
  onDead?(tx: Tx, job: Job, error: unknown): Promise<void>
  concurrency?: number
  pollMs?: number
  maxAttempts?: number
  backoff?(attempt: number): number
  /** A job in `processing` for longer than this belongs to a worker that died. */
  stuckAfterMs?: number
  maintenanceEveryMs?: number
  shutdownGraceMs?: number
}

interface QueueRow {
  id: string
  account_id: string
  connection_id: string
  channel: Channel
  lane_key: string
  attempts: number
  locked_at: Date
  payload: unknown
  message_id?: string | null
}

export interface QueueWorker {
  /** Starts the loop: LISTEN for inserts, with polling as the fallback. */
  start(): Promise<void>
  /** Stops claiming and waits for the jobs in flight. */
  stop(): Promise<void>
  /** Processes everything that is due right now and returns. Meant for tests and scripts. */
  drain(): Promise<number>
  /** Returns jobs of dead workers to the queue. Runs periodically once started. */
  maintain(): Promise<number>
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.name
  return 'unknown_error'
}

export function createQueueWorker(options: QueueWorkerOptions): QueueWorker {
  const { sql, queue, log } = options
  const table = sql(queue)
  const workerId = `${queue}-${process.pid}-${Math.random().toString(36).slice(2, 10)}`
  const concurrency = options.concurrency ?? 8
  const pollMs = options.pollMs ?? 2000
  const maxAttempts = options.maxAttempts ?? 6
  const backoff = options.backoff ?? ((attempt: number) => backoffDelay(attempt))
  const stuckAfterMs = options.stuckAfterMs ?? 5 * 60 * 1000
  const maintenanceEveryMs = options.maintenanceEveryMs ?? 30 * 1000
  const shutdownGraceMs = options.shutdownGraceMs ?? 25 * 1000

  const inFlight = new Set<Promise<void>>()
  let stopping = false
  let loop: Promise<void> | null = null
  let unlisten: (() => Promise<void>) | null = null
  let wakePending = false
  let wakeUp: (() => void) | null = null

  function wake(): void {
    wakePending = true
    wakeUp?.()
  }

  function waitForWake(ms: number): Promise<void> {
    if (wakePending) {
      wakePending = false
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms)
      function done() {
        clearTimeout(timer)
        wakeUp = null
        wakePending = false
        resolve()
      }
      wakeUp = done
    })
  }

  /**
   * One transaction. First take free lanes with FOR UPDATE SKIP LOCKED and mark them busy:
   * the lane row is the lock, and a worker that loses the race rechecks `busy` on the
   * committed row and skips it. Then, with the lanes held, pick the oldest pending event of
   * each one. A lane whose oldest event is still waiting for its retry is released: later
   * events of that conversation do not overtake it.
   */
  async function claim(limit: number): Promise<Job[]> {
    const rows = await sql.begin(async (tx) => {
      // A plain SELECT: as a subquery of the UPDATE the planner may run it once per row, and
      // each run would lock lanes that end up neither marked busy nor claimed.
      const lanes = await tx<{ account_id: string; lane_key: string }[]>`
        select c.account_id, c.lane_key from queue_lanes c
        where c.queue = ${queue} and not c.busy and exists (
          select 1 from ${table} e
          where e.account_id = c.account_id and e.lane_key = c.lane_key
            and e.state = 'pending' and e.next_attempt_at <= now()
        )
        limit ${limit}
        for update skip locked`
      if (lanes.length === 0) return []
      const accountIds = lanes.map((lane) => lane.account_id)
      const laneKeys = lanes.map((lane) => lane.lane_key)
      await tx`
        update queue_lanes l set busy = true, busy_since = now()
        from unnest(${accountIds}::uuid[], ${laneKeys}::text[]) as held (account_id, lane_key)
        where l.queue = ${queue} and l.account_id = held.account_id
          and l.lane_key = held.lane_key`

      const claimed = await tx<QueueRow[]>`
        with heads as (
          select distinct on (e.account_id, e.lane_key) e.id, e.next_attempt_at
          from ${table} e
          join unnest(${accountIds}::uuid[], ${laneKeys}::text[]) as held (account_id, lane_key)
            on held.account_id = e.account_id and held.lane_key = e.lane_key
          where e.state = 'pending'
          order by e.account_id, e.lane_key, e.order_at, e.id
        )
        update ${table} e
        set state = 'processing', attempts = e.attempts + 1, locked_at = now(),
            locked_by = ${workerId}
        from heads h
        where e.id = h.id and h.next_attempt_at <= now()
        returning e.*`

      const taken = new Set(claimed.map((row) => `${row.account_id}\n${row.lane_key}`))
      const idle = lanes.filter((lane) => !taken.has(`${lane.account_id}\n${lane.lane_key}`))
      if (idle.length > 0) {
        await tx`
          update queue_lanes l set busy = false, busy_since = null
          from unnest(
            ${idle.map((lane) => lane.account_id)}::uuid[],
            ${idle.map((lane) => lane.lane_key)}::text[]
          ) as held (account_id, lane_key)
          where l.queue = ${queue} and l.account_id = held.account_id
            and l.lane_key = held.lane_key`
      }
      return claimed
    })
    return rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      connectionId: row.connection_id,
      channel: row.channel,
      laneKey: row.lane_key,
      attempts: row.attempts,
      claimedAt: row.locked_at,
      payload: row.payload,
      messageId: row.message_id ?? null,
    }))
  }

  async function releaseLane(tx: Tx, job: Job): Promise<void> {
    await tx`
      update queue_lanes set busy = false, busy_since = null
      where queue = ${queue} and account_id = ${job.accountId} and lane_key = ${job.laneKey}`
  }

  class ClaimLost extends Error {}

  async function complete(job: Job, commit: Commit | undefined): Promise<void> {
    await sql.begin(async (tx) => {
      // The reaper may have handed this job to someone else. Then nothing here may be written.
      const done = await tx`
        update ${table} set state = 'done', finished_at = now(), locked_at = null,
          locked_by = null, last_error = null
        where id = ${job.id} and state = 'processing' and locked_by = ${workerId}
        returning id`
      if (done.length === 0) throw new ClaimLost()
      if (commit) await commit(tx)
      await releaseLane(tx, job)
    })
  }

  async function fail(job: Job, error: unknown): Promise<void> {
    const decision = options.classify?.(error, job) ?? {
      action: 'retry',
      reason: describeError(error),
    }
    const dead = decision.action === 'dead' || job.attempts >= maxAttempts
    const delayMs = Math.max(backoff(job.attempts), decision.minDelayMs ?? 0)
    await sql.begin(async (tx) => {
      const updated = dead
        ? await tx`
            update ${table} set state = 'dead', finished_at = now(), locked_at = null,
              locked_by = null, last_error = ${decision.reason}
            where id = ${job.id} and state = 'processing' and locked_by = ${workerId}
            returning id`
        : await tx`
            update ${table} set state = 'pending', locked_at = null, locked_by = null,
              last_error = ${decision.reason},
              next_attempt_at = now() + ${delayMs} * interval '1 millisecond'
            where id = ${job.id} and state = 'processing' and locked_by = ${workerId}
            returning id`
      if (updated.length === 0) return
      if (dead) await options.onDead?.(tx, job, error)
      await releaseLane(tx, job)
    })
    log[dead ? 'error' : 'warn'](
      { queue, jobId: job.id, attempts: job.attempts, reason: decision.reason, dead },
      dead ? 'job moved to dead' : 'job will be retried',
    )
  }

  async function run(job: Job): Promise<void> {
    try {
      const commit = await options.handle(job)
      await complete(job, commit)
    } catch (error) {
      if (error instanceof ClaimLost) return
      try {
        await fail(job, error)
      } catch (failure) {
        // The job stays in `processing` and the reaper returns it to the queue.
        log.error({ queue, jobId: job.id, err: failure }, 'could not record the failure')
      }
    }
  }

  function launch(jobs: Job[]): void {
    for (const job of jobs) {
      const running = run(job).finally(() => {
        inFlight.delete(running)
        wake()
      })
      inFlight.add(running)
    }
  }

  async function maintain(): Promise<number> {
    return sql.begin(async (tx) => {
      const stuck = await tx<{ account_id: string; lane_key: string }[]>`
        update ${table} set state = 'pending', locked_at = null, locked_by = null,
          last_error = 'worker_lost'
        where state = 'processing'
          and locked_at < now() - ${stuckAfterMs} * interval '1 millisecond'
        returning account_id, lane_key`
      await tx`
        update queue_lanes l set busy = false, busy_since = null
        where l.queue = ${queue} and l.busy
          and l.busy_since < now() - ${stuckAfterMs} * interval '1 millisecond'
          and not exists (
            select 1 from ${table} e
            where e.account_id = l.account_id and e.lane_key = l.lane_key
              and e.state = 'processing'
          )`
      return stuck.length
    })
  }

  async function mainLoop(): Promise<void> {
    let lastMaintenance = 0
    while (!stopping) {
      let claimed = 0
      try {
        if (Date.now() - lastMaintenance >= maintenanceEveryMs) {
          lastMaintenance = Date.now()
          const reaped = await maintain()
          if (reaped > 0) log.warn({ queue, reaped }, 'returned stuck jobs to the queue')
        }
        const free = concurrency - inFlight.size
        if (free > 0) {
          const jobs = await claim(free)
          claimed = jobs.length
          launch(jobs)
        }
      } catch (error) {
        log.error({ queue, err: error }, 'queue loop failed, will retry')
      }
      if (claimed === 0 && !stopping) await waitForWake(pollMs)
    }
  }

  return {
    async start() {
      if (loop) return
      stopping = false
      const subscription = await sql.listen(`queue_${queue}`, wake, wake)
      unlisten = () => subscription.unlisten()
      loop = mainLoop()
    },

    async stop() {
      stopping = true
      wake()
      await loop
      loop = null
      await unlisten?.().catch(() => {})
      unlisten = null
      let timer: NodeJS.Timeout | undefined
      const grace = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, shutdownGraceMs)
      })
      await Promise.race([Promise.allSettled([...inFlight]), grace])
      clearTimeout(timer)
      if (inFlight.size > 0) {
        log.warn(
          { queue, left: inFlight.size },
          'stopped with jobs in flight, the reaper takes them',
        )
      }
    },

    async drain() {
      let total = 0
      for (;;) {
        // A job that finishes while the claim is running frees a lane the claim did not see,
        // so only a claim that started with nothing in flight proves the queue is empty.
        const idle = inFlight.size === 0
        const free = concurrency - inFlight.size
        const jobs = free > 0 ? await claim(free) : []
        total += jobs.length
        launch(jobs)
        if (jobs.length === 0 && idle) return total
        if (inFlight.size > 0) await Promise.race([...inFlight])
      }
    },

    maintain,
  }
}
