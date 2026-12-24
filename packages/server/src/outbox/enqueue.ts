import { type Channel, canSend } from '@meta-messaging-kit/core'
import { sendRefusal } from '../connections/state.ts'
import type { AppContext } from '../context.ts'
import { laneKey } from '../inbox/ingest.ts'
import { upsertConversation } from '../messages.ts'
import { sha256Hex } from '../security.ts'
import { composePayload, outboundKind, recipientCandidates, type SendRequest } from './compose.ts'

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
  | { outcome: 'queued' | 'replayed'; message: MessageView }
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

async function findByKey(ctx: AppContext, key: string): Promise<ExistingRow | null> {
  const [row] = await ctx.sql<ExistingRow[]>`
    select o.request_hash, m.id, m.status, m.external_id, m.error_reason
    from outbox o join messages m on m.id = o.message_id
    where o.account_id = ${ctx.accountId} and o.idempotency_key = ${key}`
  return row ?? null
}

function replay(existing: ExistingRow, requestHash: string): EnqueueResult {
  if (existing.request_hash !== requestHash) return { outcome: 'key_reused' }
  return {
    outcome: 'replayed',
    message: {
      id: existing.id,
      status: existing.status,
      externalId: existing.external_id,
      errorReason: existing.error_reason,
    },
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

  const payload = composePayload(connection.channel, request, decision.tag)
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
      const [message] = await tx<{ id: string }[]>`
      insert into messages
        (account_id, connection_id, conversation_id, channel, direction, type, content, status)
      values
        (${ctx.accountId}, ${connection.id}, ${conversationId}, ${connection.channel},
         'outbound', ${request.message.type},
         ${JSON.stringify({ content: request.message })}::text::jsonb, 'queued')
      returning id`
      if (!message) throw new Error('message insert returned nothing')
      await tx`
      insert into queue_lanes (queue, account_id, lane_key)
      values ('outbox', ${ctx.accountId}, ${lane})
      on conflict do nothing`
      const inserted = await tx`
      insert into outbox
        (account_id, connection_id, message_id, channel, idempotency_key, request_hash,
         lane_key, payload)
      values
        (${ctx.accountId}, ${connection.id}, ${message.id}, ${connection.channel},
         ${idempotencyKey}, ${requestHash}, ${lane}, ${JSON.stringify(payload)}::text::jsonb)
      on conflict (account_id, idempotency_key) do nothing
      returning id`
      // Two requests with the same key raced: the loser rolls back and answers with the winner.
      if (inserted.length === 0) throw new DuplicateKey()
      return message.id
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
  return {
    outcome: 'queued',
    message: { id: queued, status: 'queued', externalId: null, errorReason: null },
  }
}

class DuplicateKey extends Error {}
