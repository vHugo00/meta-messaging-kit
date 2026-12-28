import {
  type Channel,
  classifyMetaError,
  type DeliveryState,
  errors,
  GraphApiError,
  instagram,
  type Json,
  messenger,
  whatsapp,
} from '@meta-messaging-kit/core'
import { openConversation } from '../comments.ts'
import { blockConnection, requireReauth, sendRefusal } from '../connections/state.ts'
import { type AppContext, graphClient, tokenContext } from '../context.ts'
import type { Tx } from '../db.ts'
import {
  type Commit,
  createQueueWorker,
  type FailureDecision,
  type Job,
  type QueueWorker,
  type QueueWorkerOptions,
} from '../queue/worker.ts'
import { applyEarlyReceipts, eraseMessage, lockMessages } from '../receipts.ts'
import { VaultError } from '../vault.ts'

class SendRefused extends Error {
  override readonly name = 'SendRefused'
  readonly reason: string

  constructor(reason: string) {
    super(`send refused: ${reason}`)
    this.reason = reason
  }
}

interface SendFailure extends FailureDecision {
  errorCode: number | null
  /** Set when the failure is about the connection, so the next message would fail too. */
  connection?: 'blocked' | 'needs_reauth'
}

/** The retry policy of the outbox: `classifyMetaError` decides, nothing is guessed here. */
export function classifySendFailure(error: unknown, channel: Channel): SendFailure {
  const errorCode = error instanceof GraphApiError ? error.code : null
  if (error instanceof SendRefused) return { action: 'dead', reason: error.reason, errorCode }
  if (error instanceof VaultError) {
    return { action: 'dead', reason: `vault_${error.reason}`, errorCode }
  }
  const { action, reason } = classifyMetaError(error, { channel, operation: 'send' })
  switch (action) {
    case 'retry':
      return { action: 'retry', reason, errorCode }
    case 'retry_later':
      // Meta asked for a slower pace. Dropping here would lose a message that delivers later.
      return { action: 'retry', reason, minDelayMs: errors.RETRY_LATER_MIN_MS, errorCode }
    case 'fail':
      return { action: 'dead', reason, errorCode }
    case 'suspend':
      return { action: 'dead', reason, errorCode, connection: 'blocked' }
    case 'reauthorize':
      return { action: 'dead', reason, errorCode, connection: 'needs_reauth' }
  }
}

function commentOf(job: Job): string | null {
  const { recipient } = job.payload as { recipient?: { comment_id?: string } }
  return recipient?.comment_id ?? null
}

/**
 * Meta takes one private reply per comment, so an error nobody knows is not worth repeating.
 * After a try whose answer was lost, that error or "already replied" may mean the first arrived.
 */
function classifyFailure(error: unknown, job: Job): SendFailure {
  const failure = classifySendFailure(error, job.channel)
  if (commentOf(job) === null) return failure
  if (failure.reason !== 'unknown' && failure.reason !== 'comment_already_replied') return failure
  return { ...failure, action: 'dead', reason: job.attempts > 1 ? 'unconfirmed' : failure.reason }
}

interface Sent {
  externalId: string | null
  /** Private reply only: the id of who commented, which nobody knew before. */
  newContactId: string | null
}

async function send(ctx: AppContext, job: Job): Promise<Sent> {
  const [connection] = await ctx.sql<
    {
      external_account_id: string
      external_parent_id: string | null
      encrypted_token: string | null
      status: string
      status_reason: string | null
    }[]
  >`
    select external_account_id, external_parent_id, encrypted_token, status, status_reason
    from connections
    where id = ${job.connectionId} and account_id = ${job.accountId}`
  if (!connection) throw new SendRefused('connection_not_active')
  // The status may have changed while the message waited in the queue.
  const payload = job.payload as Json
  const refusal = sendRefusal(connection, payload.type === 'template')
  if (refusal !== null) throw new SendRefused(refusal)
  if (connection.encrypted_token === null) throw new SendRefused('connection_not_active')
  const token = ctx.vault.decrypt(connection.encrypted_token, tokenContext(job.connectionId))
  const client = graphClient(ctx, token)
  if (job.channel === 'whatsapp') {
    const result = await whatsapp.sendMessage(client, connection.external_account_id, payload)
    return { externalId: result.messageId, newContactId: null }
  }
  const pages = job.channel === 'instagram' ? instagram : messenger
  if (commentOf(job) === null) {
    return { externalId: (await pages.sendMessage(client, payload)).messageId, newContactId: null }
  }
  const [removed] = await ctx.sql`
    select 1 from comments
    where reply_message_id = ${job.messageId} and account_id = ${job.accountId}
      and deleted_at is not null`
  if (removed) throw new SendRefused('comment_deleted')
  // Private replies go to the Page, which on Instagram is the parent of the account.
  const pageId = connection.external_parent_id ?? connection.external_account_id
  const result = await pages.sendPrivateReply(client, pageId, payload)
  return { externalId: result.messageId, newContactId: result.recipientId }
}

/**
 * A 2xx from Meta means accepted, not delivered: `sent` until a receipt says more. On Page
 * channels a receipt covers what was sent up to a time, and only the echo brings the time Meta
 * gave to this message. Until it comes the message has a later one, or the customer reading the
 * message before it would count as reading this one too.
 */
function recordSent(job: Job, { externalId, newContactId }: Sent): Commit {
  return async (tx) => {
    if (job.messageId === null) return
    if (externalId !== null) await lockMessages(tx, job, [externalId])
    if (newContactId !== null) await openConversation(tx, job, newContactId)
    await tx`
      select 1 from conversations
      where id = (
        select conversation_id from messages
        where id = ${job.messageId} and account_id = ${job.accountId}
      )
      for update`
    // The echo webhook can win the race against this write and store its own row for the same
    // id. That row is the duplicate: keep ours, with all that happened to the other.
    const [echoed] = await tx<
      {
        status: DeliveryState
        error_code: number | null
        error_reason: string | null
        reaction: string | null
        deleted_at: Date | null
        edited_at: Date | null
        content: Json
        occurred_at: Date
      }[]
    >`
      delete from messages
      where account_id = ${job.accountId} and channel = ${job.channel}
        and external_id = ${externalId} and id <> ${job.messageId}
      returning status, error_code, error_reason, reaction, deleted_at, edited_at,
        content, occurred_at`
    await tx`
      update messages
      set status = ${echoed?.status ?? 'sent'}, error_code = ${echoed?.error_code ?? null},
          error_reason = ${echoed?.error_reason ?? null}, reaction = ${echoed?.reaction ?? null},
          external_id = ${externalId}, edited_at = ${echoed?.edited_at ?? null},
          content = case when ${echoed?.edited_at != null}
                         then ${JSON.stringify(echoed?.content ?? null)}::text::jsonb
                         else content end,
          occurred_at = ${echoed?.occurred_at ?? tx`now()`}, updated_at = now()
      where id = ${job.messageId} and account_id = ${job.accountId} and status = 'queued'`
    if (externalId === null) return
    const message = { accountId: job.accountId, channel: job.channel, externalId }
    if (echoed?.deleted_at) await eraseMessage(tx, message)
    await applyEarlyReceipts(tx, message)
  }
}

/**
 * The rest of a text whose beginning was refused, or the caption of a file that did not go,
 * makes no sense alone. The lane is held by the part that failed, so none of them is on its way.
 */
async function cancelNextParts(tx: Tx, job: Job): Promise<void> {
  await tx`
    with cancelled as (
      update outbox o
      set state = 'dead', finished_at = now(), last_error = 'earlier_part_failed'
      from outbox failed
      where failed.id = ${job.id} and failed.account_id = ${job.accountId}
        and o.account_id = failed.account_id and o.idempotency_key = failed.idempotency_key
        and o.part > failed.part and o.state = 'pending'
      returning o.message_id
    )
    update messages set status = 'failed', error_reason = 'earlier_part_failed', updated_at = now()
    where account_id = ${job.accountId} and status = 'queued'
      and id in (select message_id from cancelled)`
}

export function createOutboxWorker(
  ctx: AppContext,
  overrides: Partial<QueueWorkerOptions> = {},
): QueueWorker {
  return createQueueWorker({
    sql: ctx.sql,
    queue: 'outbox',
    log: ctx.log,
    concurrency: ctx.env.WORKER_CONCURRENCY,
    pollMs: ctx.env.WORKER_POLL_MS,
    maxAttempts: ctx.env.QUEUE_MAX_ATTEMPTS,
    handle: async (job) => recordSent(job, await send(ctx, job)),
    classify: classifyFailure,
    async onDead(tx, job, error) {
      const { reason, errorCode, connection } = classifyFailure(error, job)
      if (job.messageId !== null) {
        await tx`
          update messages
          set status = 'failed', error_reason = ${reason}, error_code = ${errorCode},
              updated_at = now()
          where id = ${job.messageId} and account_id = ${job.accountId} and status = 'queued'`
      }
      await cancelNextParts(tx, job)
      const refusal = { reason, at: job.claimedAt }
      if (connection === 'blocked') await blockConnection(tx, job, refusal)
      if (connection === 'needs_reauth') await requireReauth(tx, job, refusal)
    },
    ...overrides,
  })
}
