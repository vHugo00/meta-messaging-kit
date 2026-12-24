import { classifyMetaError, errors, GraphNetworkError, whatsapp } from '@meta-messaging-kit/core'
import { type AppContext, graphClient, tokenContext } from '../context.ts'
import type { Queryable, Tx } from '../db.ts'
import { backoffDelay } from '../queue/backoff.ts'
import { LIVE_STATUSES } from './state.ts'

export type SyncKind = 'contacts' | 'history'

const SYNC_TYPES: Record<SyncKind, whatsapp.BusinessAppSync> = {
  contacts: 'smb_app_state_sync',
  history: 'history',
}

/** A request that got no answer in this time belongs to a process that died. */
const CLAIM_MS = 2 * 60 * 1000

/** After this many failures the history stops waiting for the contacts: the day is running out. */
const CONTACTS_FIRST_ATTEMPTS = 5

const SLOW_DOWN_MS = 15 * 60 * 1000

/**
 * Sets aside what has to be asked of the phone app, in the transaction that stores the
 * connection. A login that is not a new onboarding does not ask again for what Meta already
 * accepted: it takes each request only once.
 */
export async function planAppSyncs(
  tx: Tx,
  connection: { accountId: string; connectionId: string; onboardedAt: Date | null },
): Promise<void> {
  const { accountId, connectionId, onboardedAt } = connection
  await tx`
    insert into app_syncs (connection_id, account_id, kind, onboarded_at, expires_at)
    select ${connectionId}, ${accountId}, kind, ${onboardedAt}, now() + interval '24 hours'
    from unnest(array['contacts', 'history']) as kind
    on conflict (connection_id, kind) do update set
      status = 'pending', onboarded_at = excluded.onboarded_at, expires_at = excluded.expires_at,
      attempts = 0, next_attempt_at = now(), request_id = null, progress = null,
      last_error = null, updated_at = now()
    where app_syncs.status in ('pending', 'failed')
      or app_syncs.onboarded_at is distinct from excluded.onboarded_at`
}

interface ClaimedSync {
  connection_id: string
  kind: SyncKind
  attempts: number
  encrypted_token: string
  external_account_id: string
}

/** Takes one request that is due. Contacts go first, as Meta asks. */
async function claim(ctx: AppContext, connectionId: string | null): Promise<ClaimedSync | null> {
  const [sync] = await ctx.sql<ClaimedSync[]>`
    update app_syncs s
    set attempts = s.attempts + 1, updated_at = now(),
        next_attempt_at = now() + ${CLAIM_MS} * interval '1 millisecond'
    from connections c
    where c.id = s.connection_id and (s.connection_id, s.kind) = (
      select p.connection_id, p.kind from app_syncs p
      join connections owner on owner.id = p.connection_id
      where p.account_id = ${ctx.accountId} and p.status = 'pending'
        and p.next_attempt_at <= now() and p.expires_at > now()
        and owner.status = any(${LIVE_STATUSES}::text[]) and owner.encrypted_token is not null
        and (${connectionId}::uuid is null or p.connection_id = ${connectionId}::uuid)
        and (p.kind = 'contacts' or not exists (
          select 1 from app_syncs first
          where first.connection_id = p.connection_id and first.kind = 'contacts'
            and first.status = 'pending' and first.expires_at > now()
            and first.attempts < ${CONTACTS_FIRST_ATTEMPTS}))
      order by p.next_attempt_at, p.kind
      limit 1
      for update of p skip locked
    )
    returning s.connection_id, s.kind, s.attempts, c.encrypted_token, c.external_account_id`
  return sync ?? null
}

async function request(ctx: AppContext, sync: ClaimedSync): Promise<void> {
  const own = ctx.sql`
    connection_id = ${sync.connection_id} and kind = ${sync.kind}
    and account_id = ${ctx.accountId} and status = 'pending'`
  try {
    const token = ctx.vault.decrypt(sync.encrypted_token, tokenContext(sync.connection_id))
    const { requestId } = await whatsapp.requestBusinessAppSync(
      graphClient(ctx, token),
      sync.external_account_id,
      SYNC_TYPES[sync.kind],
    )
    await ctx.sql`
      update app_syncs
      set status = 'requested', request_id = ${requestId}, last_error = null, updated_at = now()
      where ${own}`
  } catch (error) {
    const { action, reason } = classifyMetaError(error, { channel: 'whatsapp' })
    const label = errors.errorLabel(error) ?? reason
    const again =
      action === 'retry' || action === 'retry_later' || error instanceof GraphNetworkError
    const status = reason === 'history_sharing_declined' ? 'declined' : again ? 'pending' : 'failed'
    const delay = Math.max(backoffDelay(sync.attempts), action === 'retry_later' ? SLOW_DOWN_MS : 0)
    ctx.log.warn(
      { connectionId: sync.connection_id, kind: sync.kind, label, status },
      'phone app sync was not accepted',
    )
    await ctx.sql`
      update app_syncs
      set status = ${status}, last_error = ${label}, updated_at = now(),
          next_attempt_at = now() + ${delay} * interval '1 millisecond'
      where ${own}`
  }
}

/**
 * Asks Meta for the contacts and the chat history of the numbers that wait for it. Runs right
 * after the signup and then every minute, for what could not be asked at the time.
 */
export async function requestAppSyncs(
  ctx: AppContext,
  connectionId: string | null = null,
): Promise<void> {
  for (let sync = await claim(ctx, connectionId); sync !== null; ) {
    await request(ctx, sync)
    sync = await claim(ctx, connectionId)
  }
  await ctx.sql`
    update app_syncs set status = 'failed', last_error = coalesce(last_error, 'expired'),
      updated_at = now()
    where account_id = ${ctx.accountId} and status = 'pending' and expires_at <= now()`
  // Without chats on the phone Meta sends nothing, not even the end.
  await ctx.sql`
    update app_syncs set status = 'completed', updated_at = now()
    where account_id = ${ctx.accountId} and kind = 'history' and status = 'requested'
      and updated_at < now() - interval '24 hours'`
}

/**
 * What a webhook says about the history. It also proves that Meta took a request whose answer
 * was lost, but only if there was one: late news of an earlier onboarding must not use up the
 * request of the new one. Chunks come out of order, so nothing here goes back.
 */
export async function recordHistoryNews(
  sql: Queryable,
  owner: { accountId: string; connectionId: string },
  news: { progress: number | null; errorCode: number | null; declined: boolean },
): Promise<void> {
  const progress = news.progress === null ? null : Math.min(100, Math.max(0, news.progress))
  const status = news.declined
    ? 'declined'
    : news.errorCode !== null
      ? 'failed'
      : progress === 100
        ? 'completed'
        : 'requested'
  await sql`
    update app_syncs
    set status = ${status}, progress = greatest(progress, ${progress === null ? null : Math.round(progress)}),
        last_error = ${news.errorCode === null ? null : String(news.errorCode)}, updated_at = now()
    where connection_id = ${owner.connectionId} and account_id = ${owner.accountId}
      and kind = 'history' and status not in ('completed', 'declined')
      and (status <> 'pending' or attempts > 0)`
}
