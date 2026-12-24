import { randomUUID } from 'node:crypto'
import type { Channel } from '@meta-messaging-kit/core'
import { type AppContext, pinContext, tokenContext } from '../context.ts'
import { planAppSyncs } from './appSync.ts'

export interface ConnectionInput {
  channel: Channel
  externalAccountId: string
  externalParentId?: string | null
  displayName?: string | null
  accessToken: string
  tokenExpiresAt: Date | null
  /** Who the token speaks for, as `debug_token` says. */
  authorizedByUserId: string | null
  /** `false` when `debug_token` did not answer. The refresh job asks again. */
  tokenChecked: boolean
  pin?: string | null
  /** For a number that stays in the WhatsApp Business app: when Meta onboarded it, if known. */
  coexistence?: { onboardedAt: Date | null } | null
}

export interface ConnectionView {
  id: string
  channel: Channel
  externalAccountId: string
  displayName: string | null
  status: string
  statusReason: string | null
  /** The number also stays in the WhatsApp Business app. */
  coexistence: boolean
  /** The chats of the phone. `null` when there is nothing to import. */
  history: { status: string; progress: number | null } | null
  tokenExpiresAt: Date | null
  createdAt: Date
}

/** Creates the connection or, when the same asset connects again, replaces its token. */
export async function saveConnection(ctx: AppContext, input: ConnectionInput): Promise<string> {
  return ctx.sql.begin(async (tx) => {
    // The token is bound to the row id, so the id must be settled before encrypting.
    await tx`select pg_advisory_xact_lock(hashtext(${`${input.channel}:${input.externalAccountId}`}))`
    const [existing] = await tx<{ id: string }[]>`
      select id from connections
      where account_id = ${ctx.accountId} and channel = ${input.channel}
        and external_account_id = ${input.externalAccountId}`
    const id = existing?.id ?? randomUUID()
    const encryptedToken = ctx.vault.encrypt(input.accessToken, tokenContext(id))
    const encryptedPin = input.pin ? ctx.vault.encrypt(input.pin, pinContext(id)) : null
    await tx`
      insert into connections
        (id, account_id, channel, external_account_id, external_parent_id, display_name,
         encrypted_token, encrypted_pin, token_expires_at, token_checked_at,
         authorized_by_user_id, coexistence)
      values
        (${id}, ${ctx.accountId}, ${input.channel}, ${input.externalAccountId},
         ${input.externalParentId ?? null}, ${input.displayName ?? null}, ${encryptedToken},
         ${encryptedPin}, ${input.tokenExpiresAt},
         ${input.tokenChecked ? tx`now()` : null}, ${input.authorizedByUserId},
         ${input.coexistence != null})
      on conflict (account_id, channel, external_account_id) do update set
        external_parent_id = excluded.external_parent_id,
        display_name = coalesce(excluded.display_name, connections.display_name),
        encrypted_token = excluded.encrypted_token,
        encrypted_pin = coalesce(excluded.encrypted_pin, connections.encrypted_pin),
        token_expires_at = excluded.token_expires_at,
        token_checked_at = excluded.token_checked_at,
        authorized_by_user_id = excluded.authorized_by_user_id,
        coexistence = excluded.coexistence,
        status = 'active', status_reason = null, activated_at = now(),
        last_refresh_error = null, updated_at = now()`
    // The new login may bring the access to profiles that was missing before.
    await tx`
      update conversations set name_attempts = 0, name_next_attempt_at = now()
      where connection_id = ${id} and account_id = ${ctx.accountId} and contact_name is null
        and name_attempts > 0`
    if (input.coexistence) {
      const { onboardedAt } = input.coexistence
      await planAppSyncs(tx, { accountId: ctx.accountId, connectionId: id, onboardedAt })
    }
    return id
  })
}

export async function listConnections(ctx: AppContext): Promise<ConnectionView[]> {
  // The token columns are never selected here: this is what the browser sees.
  const rows = await ctx.sql<
    {
      id: string
      channel: Channel
      external_account_id: string
      display_name: string | null
      status: string
      status_reason: string | null
      coexistence: boolean
      sync_status: string | null
      sync_progress: number | null
      token_expires_at: Date | null
      created_at: Date
    }[]
  >`
    select c.id, c.channel, c.external_account_id, c.display_name, c.status, c.status_reason,
           c.coexistence, s.status as sync_status, s.progress as sync_progress,
           c.token_expires_at, c.created_at
    from connections c
    left join app_syncs s on s.connection_id = c.id and s.kind = 'history' and c.coexistence
    where c.account_id = ${ctx.accountId} order by c.created_at`
  return rows.map((row) => ({
    id: row.id,
    channel: row.channel,
    externalAccountId: row.external_account_id,
    displayName: row.display_name,
    status: row.status,
    statusReason: row.status_reason,
    coexistence: row.coexistence,
    history:
      row.sync_status === null ? null : { status: row.sync_status, progress: row.sync_progress },
    tokenExpiresAt: row.token_expires_at,
    createdAt: row.created_at,
  }))
}
