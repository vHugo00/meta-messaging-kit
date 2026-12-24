import { type Channel, canSend } from '@meta-messaging-kit/core'
import { sendRefusal } from '../connections/state.ts'
import type { AppContext } from '../context.ts'
import { laneKey } from '../inbox/ingest.ts'
import { upsertConversation } from '../messages.ts'
import { sha256Hex } from '../security.ts'
import { composeParts, outboundKind, recipientCandidates, type SendRequest } from './compose.ts'

// The message waits in a queue before it reaches Meta, so the window is treated as closed a
// little early.
const WINDOW_SAFETY_MARGIN_MS = 2 * 60 * 1000

export interface MessageView {
  id: string
  status: string
  externalId: string | null
  errorReason: string | null
}

export type EnqueueResult =
  | { outcome: 'queued' | 'replayed'; parts: [MessageView, ...MessageView[]] }
  | { outcome: 'key_reused' | 'connection_not_found' | 'connection_not_active' }
  | { outcome: 'connection_blocked'; reason: string | null }
  | { outcome: 'refused'; reason: string; alternative: string | null }

interface ExistingRow {
  request_hash: string
  id: string
  status: string
  external_id: string | null
  error_reason: string | null
}

type ExistingRows = [ExistingRow, ...ExistingRow[]]

/** Every message the request became, in order. */
async function findByKey(ctx: AppContext, key: string): Promise<ExistingRows | null> {
  const [first, ...rest] = await ctx.sql<ExistingRow[]>`
    select o.request_hash, m.id, m.status, m.external_id, m.error_reason
    from outbox o join messages m on m.id = o.message_id
    where o.account_id = ${ctx.accountId} and o.idempotency_key = ${key}
    order by o.part`
  return first === undefined ? null : [first, ...rest]
}

function view(row: ExistingRow): MessageView {
  return {
    id: row.id,
    status: row.status,
    externalId: row.external_id,
    errorReason: row.error_reason,
  }
}

function replay([first, ...rest]: ExistingRows, requestHash: string): EnqueueResult {
  if (first.request_hash !== requestHash) return { outcome: 'key_reused' }
  return {
    outcome: 'replayed',
    parts: [view(first), ...rest.map(view)],
  }
}

/**
 * Accepts a send. The same Idempotency-Key always answers with the same message and never
 * queues twice; the 24 hour window is checked here, before anything is stored or sent.
 * `ComposeError` is thrown for a message the channel cannot carry.
 */
export async function enqueueMessage(
  ctx: AppContext,
  idempotencyKey: string,
  request: SendRequest,
): Promise<EnqueueResult> {
  const requestHash = sha256Hex(JSON.stringify(request))
  const existing = await findByKey(ctx, idempotencyKey)
  if (existing) return replay(existing, requestHash)

  const [connection] = await ctx.sql<
    { id: string; channel: Channel; status: string; status_reason: string | null }[]
  >`
    select id, channel, status, status_reason from connections
    where id = ${request.connectionId} and account_id = ${ctx.accountId}`
  if (!connection) return { outcome: 'connection_not_found' }
  const refusal = sendRefusal(connection, request.message.type === 'template')
  if (refusal === 'connection_blocked') {
    return { outcome: refusal, reason: connection.status_reason }
  }
  if (refusal !== null) return { outcome: refusal }

  const candidates = recipientCandidates(connection.channel, request.to)
  const [conversation] = await ctx.sql<
    { contact_external_id: string; last_inbound_at: Date | null }[]
  >`
    select contact_external_id, last_inbound_at from conversations
    where account_id = ${ctx.accountId} and connection_id = ${connection.id}
      and contact_external_id = any(${candidates}::text[])
    order by last_inbound_at desc nulls last
    limit 1`

  const decision = canSend({
    channel: connection.channel,
    lastInboundAt: conversation?.last_inbound_at ?? null,
    kind: outboundKind(request),
    safetyMarginMs: WINDOW_SAFETY_MARGIN_MS,
  })
  if (!decision.allowed) {
    return { outcome: 'refused', reason: decision.reason, alternative: decision.alternative }
  }

  const parts = composeParts(connection.channel, request, decision.tag)
  const contactId = conversation?.contact_external_id ?? candidates[0] ?? request.to
  const lane = laneKey(connection.id, contactId)

  const queued = await ctx.sql
    .begin(async (tx) => {
      const conversationId = await upsertConversation(tx, {
        accountId: ctx.accountId,
        connectionId: connection.id,
        channel: connection.channel,
        contactId,
        at: new Date(),
      })
      await tx`
      insert into queue_lanes (queue, account_id, lane_key)
      values ('outbox', ${ctx.accountId}, ${lane})
      on conflict do nothing`
      const ids: string[] = []
      for (const [part, { message, payload }] of parts.entries()) {
        // The transaction has a single `now()`: a millisecond apart keeps the parts in order.
        const [stored] = await tx<{ id: string }[]>`
          insert into messages
            (account_id, connection_id, conversation_id, channel, direction, type, content,
             status, occurred_at)
          values
            (${ctx.accountId}, ${connection.id}, ${conversationId}, ${connection.channel},
             'outbound', ${message.type}, ${JSON.stringify({ content: message })}::text::jsonb,
             'queued', now() + ${part} * interval '1 millisecond')
          returning id`
        if (!stored) throw new Error('message insert returned nothing')
        const inserted = await tx`
          insert into outbox
            (account_id, connection_id, message_id, channel, idempotency_key, request_hash, part,
             lane_key, payload)
          values
            (${ctx.accountId}, ${connection.id}, ${stored.id}, ${connection.channel},
             ${idempotencyKey}, ${requestHash}, ${part}, ${lane},
             ${JSON.stringify(payload)}::text::jsonb)
          on conflict (account_id, idempotency_key, part) do nothing
          returning id`
        // Two requests with the same key raced: the loser rolls back and answers with the winner.
        if (inserted.length === 0) throw new DuplicateKey()
        ids.push(stored.id)
      }
      return ids
    })
    .catch((error: unknown) => {
      if (error instanceof DuplicateKey) return null
      throw error
    })

  if (queued === null) {
    const winner = await findByKey(ctx, idempotencyKey)
    if (!winner) throw new Error('idempotency key vanished')
    return replay(winner, requestHash)
  }
  const [first, ...rest] = queued.map(
    (id): MessageView => ({ id, status: 'queued', externalId: null, errorReason: null }),
  )
  if (first === undefined) throw new Error('nothing was queued')
  return { outcome: 'queued', parts: [first, ...rest] }
}

class DuplicateKey extends Error {}
