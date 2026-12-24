import { randomUUID } from 'node:crypto'
import { instagram, type Json, messenger } from '@meta-messaging-kit/core'
import { type SendRefusal, sendRefusal } from '../connections/state.ts'
import type { AppContext } from '../context.ts'
import { laneKey } from '../inbox/ingest.ts'
import { ComposeError } from './compose.ts'
import type { MessageView } from './enqueue.ts'

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
// The reply waits in a queue before it reaches Meta.
const SAFETY_MARGIN_MS = 2 * 60 * 1000

export type PrivateReplyResult =
  | { outcome: 'queued' | 'replayed'; message: MessageView }
  | { outcome: 'comment_not_found' | 'already_replied' }
  | { outcome: SendRefusal; reason: string | null }
  | { outcome: 'refused'; reason: 'own_comment' | 'comment_deleted' | 'comment_too_old' }

interface CommentRow {
  channel: 'instagram' | 'messenger'
  connection_id: string
  external_id: string
  own: boolean
  commented_at: Date | null
  deleted_at: Date | null
  status: string
  status_reason: string | null
}

function compose(comment: CommentRow, text: string): Json {
  const pages = comment.channel === 'instagram' ? instagram : messenger
  try {
    return pages.buildPrivateReply({ commentId: comment.external_id, text })
  } catch (error) {
    if (error instanceof TypeError) throw new ComposeError('invalid_message')
    throw error
  }
}

/**
 * Queues the private reply to a comment. There is no idempotency key: Meta takes one reply per
 * comment, so the comment is the key. Asking again with the same text answers with the same
 * message, and a reply that failed can be tried again.
 */
export async function enqueuePrivateReply(
  ctx: AppContext,
  commentId: string,
  text: string,
): Promise<PrivateReplyResult> {
  return ctx.sql.begin(async (tx): Promise<PrivateReplyResult> => {
    // Holding the comment is what keeps two requests from queueing two replies.
    const [comment] = await tx<CommentRow[]>`
      select m.channel, m.connection_id, m.external_id, m.own, m.commented_at, m.deleted_at,
             c.status, c.status_reason
      from comments m join connections c on c.id = m.connection_id
      where m.id = ${commentId} and m.account_id = ${ctx.accountId}
      for update of m`
    if (!comment) return { outcome: 'comment_not_found' }

    const [reply] = await tx<(MessageView & { text: string | null })[]>`
      select r.id, r.status, r.external_id as "externalId", r.error_reason as "errorReason",
             r.content #>> '{content,text}' as text
      from comments m join messages r on r.id = m.reply_message_id
      where m.id = ${commentId} and r.status <> 'failed'`
    if (reply) {
      const { text: sent, ...message } = reply
      return sent === text ? { outcome: 'replayed', message } : { outcome: 'already_replied' }
    }

    if (comment.own) return { outcome: 'refused', reason: 'own_comment' }
    if (comment.deleted_at) return { outcome: 'refused', reason: 'comment_deleted' }
    const age = comment.commented_at === null ? 0 : Date.now() - comment.commented_at.getTime()
    if (age > MAX_AGE_MS - SAFETY_MARGIN_MS) {
      return { outcome: 'refused', reason: 'comment_too_old' }
    }
    const refusal = sendRefusal(comment, false)
    if (refusal !== null) return { outcome: refusal, reason: comment.status_reason }

    const payload = compose(comment, text)
    const id = randomUUID()
    const lane = laneKey(comment.connection_id, `comment:${comment.external_id}`)
    await tx`
      insert into queue_lanes (queue, account_id, lane_key)
      values ('outbox', ${ctx.accountId}, ${lane})
      on conflict do nothing`
    await tx`
      insert into messages
        (id, account_id, connection_id, channel, direction, type, content, status)
      values
        (${id}, ${ctx.accountId}, ${comment.connection_id}, ${comment.channel}, 'outbound',
         'text', ${JSON.stringify({ content: { type: 'text', text } })}::text::jsonb, 'queued')`
    await tx`
      insert into outbox
        (account_id, connection_id, message_id, channel, idempotency_key, request_hash, lane_key,
         payload)
      values
        (${ctx.accountId}, ${comment.connection_id}, ${id}, ${comment.channel},
         ${`private-reply:${id}`}, '', ${lane}, ${JSON.stringify(payload)}::text::jsonb)`
    await tx`
      update comments set reply_message_id = ${id}
      where id = ${commentId} and account_id = ${ctx.accountId}`
    return {
      outcome: 'queued',
      message: { id, status: 'queued', externalId: null, errorReason: null },
    }
  })
}
