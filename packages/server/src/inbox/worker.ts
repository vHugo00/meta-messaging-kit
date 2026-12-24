import type { AppContext } from '../context.ts'
import { createQueueWorker, type QueueWorker, type QueueWorkerOptions } from '../queue/worker.ts'
import { handleInboxEvent } from './handlers.ts'

export function createInboxWorker(
  ctx: AppContext,
  overrides: Partial<QueueWorkerOptions> = {},
): QueueWorker {
  return createQueueWorker({
    sql: ctx.sql,
    queue: 'inbox',
    log: ctx.log,
    concurrency: ctx.env.WORKER_CONCURRENCY,
    pollMs: ctx.env.WORKER_POLL_MS,
    maxAttempts: ctx.env.QUEUE_MAX_ATTEMPTS,
    handle: async (job) => handleInboxEvent(job),
    ...overrides,
  })
}
