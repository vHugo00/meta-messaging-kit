import { type EventOfKind, whatsapp } from '@meta-messaging-kit/core'
import { recordHistoryNews } from '../connections/appSync.ts'
import type { AppContext } from '../context.ts'
import { retryOnDeadlock, type Tx } from '../db.ts'
import { upsertConversation } from '../messages.ts'
import type { Commit, Job } from '../queue/worker.ts'
import { applyEarlyReceipts, lockMessages } from '../receipts.ts'

const BATCH = 200

// They change another message instead of being one, and Meta does not document them here.
const NOT_MESSAGES = new Set(['reaction', 'edit', 'revoke', 'system'])

function contentOf({ type, message }: whatsapp.HistoryMessage) {
  return message ?? { content: { type: 'unsupported', original: type, errors: [] } }
}

/**
 * Stores part of one conversation. What is already there stays, whoever wrote it first, except
 * that a file takes the place of its placeholder.
 */
async function storeBatch(
  tx: Tx,
  job: Job,
  contact: whatsapp.HistoryConversation['contact'],
  batch: readonly whatsapp.HistoryMessage[],
): Promise<void> {
  const ids = batch.map((message) => message.externalId)
  await lockMessages(tx, job, ids)
  if (contact === null) {
    // Only the message is named: it can fill its placeholder, but not open a conversation.
    for (const item of batch) {
      if (item.message === null) continue
      await tx`
        update messages
        set type = ${item.message.content.type}, updated_at = now(),
            content = ${JSON.stringify(item.message)}::text::jsonb
        where account_id = ${job.accountId} and channel = ${job.channel}
          and external_id = ${item.externalId} and type = 'unsupported' and deleted_at is null`
    }
    return
  }
  const conversationId = await upsertConversation(tx, {
    accountId: job.accountId,
    connectionId: job.connectionId,
    channel: job.channel,
    contactId: contact.id,
    // No `inboundAt`: Meta does not say that what was written to the phone opens the window.
    at: new Date(Math.max(...batch.map((message) => message.timestamp))),
  })
  if (contact.username !== null) {
    // Better than nothing, but not than the name that came with a message.
    await tx`
      update conversations set contact_name = ${contact.username}
      where id = ${conversationId} and contact_name is null`
  }
  const rows = batch.map((item) => ({
    external_id: item.externalId,
    direction: item.direction,
    type: item.message?.content.type ?? 'unsupported',
    content: contentOf(item),
    status: item.direction === 'inbound' ? 'received' : (item.state ?? 'sent'),
    occurred_at: new Date(item.timestamp).toISOString(),
  }))
  await tx`
    insert into messages
      (account_id, connection_id, conversation_id, channel, direction, external_id, type,
       content, status, occurred_at)
    select ${job.accountId}, ${job.connectionId}, ${conversationId}, ${job.channel},
           r.direction, r.external_id, r.type, r.content, r.status, r.occurred_at
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r
      (direction text, external_id text, type text, content jsonb, status text,
       occurred_at timestamptz)
    on conflict (account_id, channel, external_id) where external_id is not null
    do update set type = excluded.type, content = excluded.content, updated_at = now()
    where messages.type = 'unsupported' and messages.deleted_at is null
      and excluded.type <> 'unsupported'`
  // A receipt or a deletion can be faster than the history.
  const early = await tx<{ external_id: string }[]>`
    select distinct external_id from pending_statuses
    where account_id = ${job.accountId} and channel = ${job.channel}
      and external_id = any(${ids}::text[])`
  for (const { external_id: externalId } of early) {
    await applyEarlyReceipts(tx, { accountId: job.accountId, channel: job.channel, externalId })
  }
}

/**
 * One webhook can carry thousands of messages of many conversations, so it does not fit in the
 * transaction that ends the job. Each batch commits on its own, and running the job again
 * changes nothing that is already stored.
 */
export async function importHistory(
  ctx: AppContext,
  job: Job,
  event: EventOfKind<'history'>,
): Promise<Commit> {
  const oldest = Date.now() - ctx.env.HISTORY_IMPORT_DAYS * 24 * 60 * 60 * 1000
  for (const { contact, messages } of whatsapp.readHistory(event.history.threads)) {
    const wanted = new Map(
      messages
        .filter((message) => message.timestamp >= oldest && !NOT_MESSAGES.has(message.type))
        .map((message) => [message.externalId, message]),
    )
    const list = [...wanted.values()]
    for (let start = 0; start < list.length; start += BATCH) {
      const batch = list.slice(start, start + BATCH)
      await retryOnDeadlock(() => ctx.sql.begin((tx) => storeBatch(tx, job, contact, batch)))
    }
  }
  const { progress, errorCode } = event.history
  return async (tx) => {
    // A media file says nothing about how far the import is.
    if (progress !== null || errorCode !== null) await recordHistoryNews(tx, job, event.history)
  }
}

/** Address book of the phone. The newest change of each contact wins, in any order. */
export async function storeContacts(
  tx: Tx,
  job: Job,
  event: EventOfKind<'contact_sync'>,
): Promise<void> {
  const rows = new Map<string, Record<string, unknown> & { at: number }>()
  for (const contact of event.contacts) {
    const externalId = contact.phone ?? contact.userId
    if (externalId === null) continue
    const at = contact.timestamp ?? event.timestamp ?? job.claimedAt.getTime()
    if ((rows.get(externalId)?.at ?? 0) > at) continue
    const removed = contact.action === 'remove'
    rows.set(externalId, {
      at,
      external_id: externalId,
      phone: contact.phone,
      user_id: contact.userId,
      username: removed ? null : contact.username,
      full_name: removed ? null : contact.fullName,
      first_name: removed ? null : contact.firstName,
      removed_at: removed ? new Date(at).toISOString() : null,
      synced_at: new Date(at).toISOString(),
    })
  }
  if (rows.size === 0) return
  await tx`
    insert into contacts
      (account_id, connection_id, external_id, phone, user_id, username, full_name, first_name,
       removed_at, synced_at)
    select ${job.accountId}, ${job.connectionId}, r.*
    from jsonb_to_recordset(${JSON.stringify([...rows.values()])}::text::jsonb) as r
      (external_id text, phone text, user_id text, username text, full_name text,
       first_name text, removed_at timestamptz, synced_at timestamptz)
    order by r.external_id
    on conflict (connection_id, external_id) do update set
      phone = excluded.phone, user_id = coalesce(excluded.user_id, contacts.user_id),
      username = excluded.username, full_name = excluded.full_name,
      first_name = excluded.first_name, removed_at = excluded.removed_at,
      synced_at = excluded.synced_at
    where excluded.synced_at >= contacts.synced_at`
}
