import {
  type Channel,
  classifyMetaError,
  type DeliveryState,
  shouldApplyState,
} from '@meta-messaging-kit/core'
import type { Tx } from './db.ts'

// Meta keeps no order between the answer of a send, the echo of that message and its receipts,
// and different workers can hold the three at the same time. Two rules make every order end in
// the same state:
//
// 1. Whatever is about a message id takes `lockMessages` first, before any row lock.
// 2. Whatever changes the state of a message holds the row of its conversation.

export interface MessageRef {
  accountId: string
  channel: Channel
  externalId: string
}

export interface Receipt extends MessageRef {
  state: DeliveryState
  errorCode?: number | null
}

const DELIVERY_STATES = new Set<string>(['sent', 'delivered', 'read', 'failed'])

function asDeliveryState(status: string): DeliveryState | null {
  return DELIVERY_STATES.has(status) ? (status as DeliveryState) : null
}

export async function lockMessages(
  tx: Tx,
  owner: { accountId: string; channel: Channel },
  externalIds: readonly string[],
): Promise<void> {
  // Sorted, so two transactions that share several ids never wait for each other.
  const keys = [...new Set(externalIds)]
    .sort()
    .map((externalId) => `${owner.accountId}:${owner.channel}:${externalId}`)
  if (keys.length === 0) return
  await tx`
    select pg_advisory_xact_lock(hashtextextended(key, 0))
    from unnest(${keys}::text[]) as key`
}

async function advanceUntil(
  tx: Tx,
  conversation: { accountId: string; id: string },
  state: 'delivered' | 'read',
  until: Date,
): Promise<void> {
  const from = state === 'read' ? ['sent', 'delivered'] : ['sent']
  await tx`
    update messages set status = ${state}, updated_at = now()
    where account_id = ${conversation.accountId} and conversation_id = ${conversation.id}
      and direction = 'outbound' and status = any(${from}::text[]) and occurred_at <= ${until}`
}

/**
 * Applies a delivery state to a message of this account. The state only moves up the ladder
 * (sent, delivered, read) and `failed` overrides, so receipts may arrive in any order.
 */
async function applyState(tx: Tx, receipt: Receipt): Promise<'applied' | 'ignored' | 'missing'> {
  const [conversation] = await tx<{ id: string }[]>`
    select id from conversations
    where id = (
      select conversation_id from messages
      where account_id = ${receipt.accountId} and channel = ${receipt.channel}
        and external_id = ${receipt.externalId}
    )
    for update`
  if (!conversation) return 'missing'
  // A second statement on purpose: it sees what the previous holder of the lock wrote.
  const [message] = await tx<
    { id: string; direction: string; status: string; occurred_at: Date }[]
  >`
    select id, direction, status, occurred_at from messages
    where account_id = ${receipt.accountId} and channel = ${receipt.channel}
      and external_id = ${receipt.externalId}`
  if (message?.direction !== 'outbound') return 'ignored'
  if (!shouldApplyState(asDeliveryState(message.status), receipt.state)) return 'ignored'

  const failed = receipt.state === 'failed'
  const errorCode = failed ? (receipt.errorCode ?? null) : null
  const errorReason = failed
    ? classifyMetaError({ code: errorCode }, { channel: receipt.channel }).reason
    : null
  await tx`
    update messages
    set status = ${receipt.state}, error_code = ${errorCode}, error_reason = ${errorReason},
        updated_at = now()
    where id = ${message.id} and account_id = ${receipt.accountId}`

  if (receipt.state === 'read' && receipt.channel !== 'whatsapp') {
    // Instagram names only the newest message seen. The ones above it were seen too.
    await tx`
      update conversations set read_until = greatest(read_until, ${message.occurred_at})
      where id = ${conversation.id} and account_id = ${receipt.accountId}`
    await advanceUntil(
      tx,
      { accountId: receipt.accountId, id: conversation.id },
      'read',
      message.occurred_at,
    )
  }
  return 'applied'
}

/** Applies a receipt, or sets it aside when its message is not stored yet. */
export async function applyReceipt(tx: Tx, receipt: Receipt): Promise<void> {
  if ((await applyState(tx, receipt)) !== 'missing') return
  await tx`
    insert into pending_statuses (account_id, channel, external_id, status, error_code)
    values (${receipt.accountId}, ${receipt.channel}, ${receipt.externalId}, ${receipt.state},
            ${receipt.errorCode ?? null})`
}

/**
 * Erases what a message said. When the message is not stored yet the news waits for it:
 * otherwise the words somebody took back would be stored after all.
 */
export async function eraseMessage(tx: Tx, message: MessageRef): Promise<void> {
  const erased = await tx`
    update messages
    set deleted_at = now(), content = '{"content":{"type":"deleted"}}'::jsonb, updated_at = now()
    where account_id = ${message.accountId} and channel = ${message.channel}
      and external_id = ${message.externalId}
    returning id`
  // Whatever it was changed to is gone too.
  await tx`
    delete from pending_statuses
    where account_id = ${message.accountId} and channel = ${message.channel}
      and external_id = ${message.externalId} and status = 'edited'`
  if (erased.length > 0) {
    // The body sent to Meta is a second copy of the text. The idempotency check uses its hash.
    await tx`
      update outbox set payload = '{}'::jsonb
      where account_id = ${message.accountId}
        and message_id in ${tx(erased.map((row) => row.id))}`
    return
  }
  await tx`
    insert into pending_statuses (account_id, channel, external_id, status)
    values (${message.accountId}, ${message.channel}, ${message.externalId}, 'deleted')`
}

/** News about what a message says or got, not about its delivery. */
export interface MessageChange extends MessageRef {
  connectionId: string
  kind: 'edited' | 'reaction'
  /** The new text, or the emoji. `null` when the reaction was taken back. */
  value: string | null
  at: Date
}

/** Applies an edit or a reaction, or sets it aside when its message is not stored yet. */
export async function applyChange(tx: Tx, change: MessageChange): Promise<void> {
  if (await changeMessage(tx, change)) return
  await tx`
    insert into pending_statuses
      (account_id, connection_id, channel, external_id, status, value, occurred_at)
    select ${change.accountId}, ${change.connectionId}, ${change.channel}, ${change.externalId},
           ${change.kind}, ${change.value}, ${change.at}
    where not exists (
      select 1 from pending_statuses
      where account_id = ${change.accountId} and channel = ${change.channel}
        and external_id = ${change.externalId} and status = 'deleted'
    )`
}

/** Answers `false` when the message is not stored. */
async function changeMessage(
  tx: Tx,
  change: Omit<MessageChange, 'connectionId'>,
): Promise<boolean> {
  const [message] = await tx<{ id: string }[]>`
    select id from messages
    where account_id = ${change.accountId} and channel = ${change.channel}
      and external_id = ${change.externalId}
    for update`
  if (!message) return false
  if (change.kind === 'reaction') {
    await tx`
      update messages set reaction = ${change.value}, updated_at = now()
      where id = ${message.id} and account_id = ${change.accountId}`
    return true
  }
  // What a person edits is the text, or the caption of a file. Anything else stays as it was.
  await tx`
    update messages
    set content = jsonb_set(
          content,
          case when content #>> '{content,type}' = 'text' then '{content,text}'::text[]
               else '{content,caption}'::text[] end,
          to_jsonb(${change.value ?? ''}::text)),
        edited_at = ${change.at}, updated_at = now()
    where id = ${message.id} and account_id = ${change.accountId} and deleted_at is null
      and (edited_at is null or edited_at <= ${change.at})
      and content #>> '{content,type}' in ('text', 'image', 'video', 'document')`
  return true
}

export interface Watermark {
  accountId: string
  connectionId: string
  contactId: string
  state: 'delivered' | 'read'
  until: Date
}

/**
 * Page channels: one receipt covers everything the business sent up to a point in time. It is
 * kept in the conversation for the messages that are stored later.
 */
export async function applyWatermark(tx: Tx, watermark: Watermark): Promise<void> {
  const deliveredUntil = watermark.state === 'delivered' ? watermark.until : null
  const readUntil = watermark.state === 'read' ? watermark.until : null
  const [conversation] = await tx<{ id: string }[]>`
    update conversations
    set delivered_until = greatest(delivered_until, ${deliveredUntil}),
        read_until = greatest(read_until, ${readUntil})
    where account_id = ${watermark.accountId} and connection_id = ${watermark.connectionId}
      and contact_external_id = ${watermark.contactId}
    returning id`
  if (!conversation) return
  await advanceUntil(
    tx,
    { accountId: watermark.accountId, id: conversation.id },
    watermark.state,
    watermark.until,
  )
}

/**
 * Applies what arrived before the message did. Call it when the message gets its external id or
 * its time, with `lockMessages` taken and the conversation row held.
 */
export async function applyEarlyReceipts(tx: Tx, message: MessageRef): Promise<void> {
  const held = await tx<
    {
      id: string
      status: DeliveryState | 'deleted' | 'edited' | 'reaction'
      error_code: number | null
      value: string | null
      occurred_at: Date | null
    }[]
  >`
    delete from pending_statuses
    where account_id = ${message.accountId} and channel = ${message.channel}
      and external_id = ${message.externalId}
    returning id, status, error_code, value, occurred_at`
  // DELETE returns them in no particular order.
  held.sort((a, b) => Number(a.id) - Number(b.id))
  for (const { status, error_code: errorCode, value, occurred_at: at } of held) {
    if (status === 'deleted') await eraseMessage(tx, message)
    else if (status === 'edited' || status === 'reaction')
      await changeMessage(tx, { ...message, kind: status, value, at: at ?? new Date() })
    else await applyState(tx, { ...message, state: status, errorCode })
  }
  await tx`
    update messages m
    set status = case when m.occurred_at <= c.read_until then 'read' else 'delivered' end,
        updated_at = now()
    from conversations c
    where m.account_id = ${message.accountId} and m.channel = ${message.channel}
      and m.external_id = ${message.externalId} and m.direction = 'outbound'
      and c.id = m.conversation_id
      and ((m.status in ('sent', 'delivered') and m.occurred_at <= c.read_until)
        or (m.status = 'sent' and m.occurred_at <= c.delivered_until))`
}
