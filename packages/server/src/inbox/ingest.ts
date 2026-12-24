import type { Channel, MessagingEvent } from '@meta-messaging-kit/core'
import { LIVE_STATUSES } from '../connections/state.ts'
import type { AppContext } from '../context.ts'
import { sha256Hex } from '../security.ts'

export interface StoredDelivery {
  /** Events written now. */
  stored: number
  /** Events Meta had already delivered. */
  duplicates: number
  /** Events for an account nobody connected here. They are not stored. */
  unowned: number
}

interface ConnectionRef {
  id: string
  account_id: string
}

/**
 * The customer, whoever did it, so that one conversation stays in one lane. A comment has a lane
 * of its own: who removes it may not be who wrote it.
 */
export function contactOf(event: MessagingEvent): string | null {
  if (event.kind === 'comment') return `comment:${event.comment.id}`
  const contact = event.kind === 'status' ? event.status.recipient : (event.to ?? event.from)
  return contact?.id ?? null
}

export function laneKey(connectionId: string, contactId: string | null): string {
  return contactId === null ? `a:${connectionId}` : `c:${connectionId}:${contactId}`
}

async function findConnection(
  ctx: AppContext,
  channel: Channel,
  event: MessagingEvent,
): Promise<ConnectionRef | null> {
  // One id, never both. The app is subscribed to the whole WABA, so falling back from an unknown
  // phone number to its WABA would file those messages under another number.
  const id = event.accountId ?? event.entryId
  if (id === null) return null
  // Account level WhatsApp events carry the WABA id, which matches the parent.
  const [connection] = await ctx.sql<ConnectionRef[]>`
    select id, account_id from connections
    where channel = ${channel} and status = any(${LIVE_STATUSES}::text[])
      and ${id} in (external_account_id, external_parent_id)
    order by external_account_id = ${id} desc, created_at
    limit 1`
  return connection ?? null
}

/**
 * Stores one webhook delivery, one inbox row per event, in a single transaction. The caller
 * answers 200 only after this resolves; if it throws, Meta must get a 5xx and redeliver.
 */
export async function storeDelivery(
  ctx: AppContext,
  channel: Channel,
  rawBody: Uint8Array,
  events: readonly MessagingEvent[],
): Promise<StoredDelivery> {
  const result: StoredDelivery = { stored: 0, duplicates: 0, unowned: 0 }
  if (events.length === 0) return result

  const owners = new Map<string, ConnectionRef | null>()
  const rows: {
    account_id: string
    connection_id: string
    channel: Channel
    kind: string
    dedupe_key: string
    lane_key: string
    order_at: Date
    payload: string
  }[] = []
  let bodyHash: string | null = null

  for (const [index, event] of events.entries()) {
    const ownerKey = `${event.accountId}\n${event.entryId}`
    let owner = owners.get(ownerKey)
    if (owner === undefined) {
      owner = await findConnection(ctx, channel, event)
      owners.set(ownerKey, owner)
    }
    if (owner === null) {
      result.unowned += 1
      continue
    }
    let dedupeKey = event.dedupeKey
    if (dedupeKey === null) {
      // No stable id in the payload. A redelivery carries the same bytes, so the body hash
      // still dedupes it. Never a clock value: that would store every redelivery again.
      bodyHash ??= sha256Hex(rawBody)
      dedupeKey = `body:${bodyHash}:${index}`
    }
    rows.push({
      account_id: owner.account_id,
      connection_id: owner.id,
      channel,
      kind: event.kind,
      dedupe_key: dedupeKey,
      lane_key: laneKey(owner.id, contactOf(event)),
      order_at: new Date(event.timestamp ?? Date.now()),
      payload: JSON.stringify(event),
    })
  }
  if (rows.length === 0) return result

  await ctx.sql.begin(async (tx) => {
    const lanes = new Map(rows.map((row) => [`${row.account_id}\n${row.lane_key}`, row]))
    // Always in the same order, or two deliveries with the same new contacts could deadlock.
    for (const [, lane] of [...lanes].sort(([a], [b]) => (a < b ? -1 : 1))) {
      await tx`
        insert into queue_lanes (queue, account_id, lane_key)
        values ('inbox', ${lane.account_id}, ${lane.lane_key})
        on conflict do nothing`
    }
    for (const row of rows) {
      const inserted = await tx`
        insert into inbox
          (account_id, connection_id, channel, kind, dedupe_key, lane_key, order_at, payload)
        values
          (${row.account_id}, ${row.connection_id}, ${row.channel}, ${row.kind},
           ${row.dedupe_key}, ${row.lane_key}, ${row.order_at}, ${row.payload}::text::jsonb)
        on conflict (account_id, channel, dedupe_key) do nothing
        returning id`
      if (inserted.length > 0) result.stored += 1
      else result.duplicates += 1
    }
  })
  return result
}
