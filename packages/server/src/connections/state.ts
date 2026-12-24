import type { Queryable } from '../db.ts'

/**
 * Statuses of a connection that still belongs to the account. `disconnected` and `revoked` were
 * ended on purpose, so webhooks that still arrive for them are not stored.
 */
export const LIVE_STATUSES = ['active', 'blocked', 'needs_reauth'] as const

export type LiveStatus = (typeof LIVE_STATUSES)[number]

export function isLive(status: string): status is LiveStatus {
  return (LIVE_STATUSES as readonly string[]).includes(status)
}

interface ConnectionRef {
  accountId: string
  connectionId: string
}

export type SendRefusal = 'connection_blocked' | 'connection_not_active'

/** Why a connection cannot send this message now. `null` when it can. */
export function sendRefusal(
  connection: { status: string; status_reason: string | null },
  isTemplate: boolean,
): SendRefusal | null {
  if (connection.status === 'active') return null
  if (connection.status !== 'blocked') return 'connection_not_active'
  // Without a payment method Meta still delivers free form answers while the monthly free
  // tier lasts, so a billing problem must not leave customers without an answer.
  if (connection.status_reason === 'payment_issue' && !isTemplate) return null
  return 'connection_blocked'
}

/**
 * Matches a connection that has not been activated after `at`. A call takes seconds and webhooks
 * can be hours late, so what Meta says may be about a token or a problem that a new login has
 * already replaced. A JavaScript date has no microseconds, hence the truncation.
 */
export function notActivatedSince(sql: Queryable, at: Date) {
  return sql`date_trunc('milliseconds', activated_at) <= ${at}`
}

export interface Refusal {
  reason: string
  /** When Meta was asked, or the time of the webhook that says so. */
  at: Date
}

/**
 * Stops sending from a connection until `checkConnection` or a new login brings it back. Any
 * other reason replaces `payment_issue`, the only one that still lets answers out.
 */
export async function blockConnection(
  sql: Queryable,
  { accountId, connectionId }: ConnectionRef,
  { reason, at }: Refusal,
): Promise<void> {
  await sql`
    update connections set status = 'blocked', status_reason = ${reason}, updated_at = now()
    where id = ${connectionId} and account_id = ${accountId} and ${notActivatedSince(sql, at)}
      and (status = 'active' or (status = 'blocked' and status_reason = 'payment_issue'))`
}

/**
 * The token is dead: nothing works until someone connects again. `false` when there was nothing
 * to change, because someone already did or because the connection had already stopped.
 */
export async function requireReauth(
  sql: Queryable,
  { accountId, connectionId }: ConnectionRef,
  { reason, at }: Refusal,
): Promise<boolean> {
  const updated = await sql`
    update connections set status = 'needs_reauth', status_reason = ${reason}, updated_at = now()
    where id = ${connectionId} and account_id = ${accountId} and ${notActivatedSince(sql, at)}
      and status in ('active', 'blocked')
    returning id`
  return updated.length > 0
}
