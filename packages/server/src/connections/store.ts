import { randomUUID } from 'node:crypto'
import type { Channel } from '@meta-messaging-kit/core'
import { type AppContext, pinContext, tokenContext } from '../context.ts'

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
}

export interface ConnectionView {
  id: string
  channel: Channel
  externalAccountId: string
  displayName: string | null
  status: string
  statusReason: string | null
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
         authorized_by_user_id)
      values
        (${id}, ${ctx.accountId}, ${input.channel}, ${input.externalAccountId},
         ${input.externalParentId ?? null}, ${input.displayName ?? null}, ${encryptedToken},
         ${encryptedPin}, ${input.tokenExpiresAt},
         ${input.tokenChecked ? tx`now()` : null}, ${input.authorizedByUserId})
      on conflict (account_id, channel, external_account_id) do update set
        external_parent_id = excluded.external_parent_id,
        display_name = coalesce(excluded.display_name, connections.display_name),
        encrypted_token = excluded.encrypted_token,
        encrypted_pin = coalesce(excluded.encrypted_pin, connections.encrypted_pin),
        token_expires_at = excluded.token_expires_at,
        token_checked_at = excluded.token_checked_at,
        authorized_by_user_id = excluded.authorized_by_user_id,
        status = 'active', status_reason = null, activated_at = now(),
        last_refresh_error = null, updated_at = now()`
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
      token_expires_at: Date | null
      created_at: Date
    }[]
  >`
    select id, channel, external_account_id, display_name, status, status_reason,
           token_expires_at, created_at
    from connections where account_id = ${ctx.accountId} order by created_at`
  return rows.map((row) => ({
    id: row.id,
    channel: row.channel,
    externalAccountId: row.external_account_id,
    displayName: row.display_name,
    status: row.status,
    statusReason: row.status_reason,
    tokenExpiresAt: row.token_expires_at,
    createdAt: row.created_at,
  }))
}
