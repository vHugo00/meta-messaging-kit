import { errors, oauth, tokens } from '@meta-messaging-kit/core'
import { type AppContext, metaCallOptions, tokenContext } from '../context.ts'
import { requireReauth } from './state.ts'

export interface RefreshSummary {
  checked: number
  refreshed: number
  needsReauth: number
  failed: number
}

interface StoredToken {
  id: string
  encrypted_token: string
  token_expires_at: Date | null
  token_checked_at: Date | null
  read_at: Date
}

/**
 * Someone may disconnect or connect again while Meta answers, and that must not be undone: a
 * result is written only over the token it is about.
 */
function sameToken(ctx: AppContext, stored: StoredToken) {
  return ctx.sql`
    id = ${stored.id} and account_id = ${ctx.accountId}
    and encrypted_token = ${stored.encrypted_token}`
}

async function refreshToken(
  ctx: AppContext,
  stored: StoredToken,
): Promise<'refreshed' | 'dead' | 'untouched'> {
  const meta = metaCallOptions(ctx)
  const readToken = () => ctx.vault.decrypt(stored.encrypted_token, tokenContext(stored.id))

  let expiresAt = stored.token_expires_at
  if (stored.token_checked_at === null) {
    const info = await oauth.debugToken({ ...meta, inputToken: readToken() })
    if (!info.isValid) return 'dead'
    expiresAt = info.expiresAt
    await ctx.sql`
      update connections
      set token_expires_at = ${expiresAt}, authorized_by_user_id = ${info.userId},
          token_checked_at = now(), last_refresh_error = null, updated_at = now()
      where ${sameToken(ctx, stored)}`
  }

  // An expired token cannot be exchanged any more.
  if (tokens.needsReconnect({ expiresAt })) return 'dead'
  if (!tokens.shouldRefreshToken({ expiresAt })) return 'untouched'

  const renewed = await oauth.exchangeLongLivedToken({
    ...meta,
    accessToken: readToken(),
    expireIn60Days: true,
  })
  // Ask Meta for the real expiry instead of assuming 60 days.
  let renewedUntil = tokens.expiryFromExpiresIn(renewed.expiresIn)
  try {
    renewedUntil = (await oauth.debugToken({ ...meta, inputToken: renewed.accessToken })).expiresAt
  } catch {
    // The exchange worked. The expiry from the exchange answer is good enough.
  }
  const updated = await ctx.sql`
    update connections
    set encrypted_token = ${ctx.vault.encrypt(renewed.accessToken, tokenContext(stored.id))},
        token_expires_at = ${renewedUntil}, last_refreshed_at = now(),
        last_refresh_error = null, updated_at = now()
    where ${sameToken(ctx, stored)}
    returning id`
  return updated.length > 0 ? 'refreshed' : 'untouched'
}

/**
 * Renews the tokens that expire (60 day tokens) when less than 10 days are left, and asks again
 * about the ones `debug_token` did not describe at the login. Run it daily. A connection is only
 * taken down when Meta says the token is dead: a network failure, a 5xx or a rate limit leaves
 * it alone and the next run tries again.
 */
export async function refreshTokens(ctx: AppContext): Promise<RefreshSummary> {
  const summary: RefreshSummary = { checked: 0, refreshed: 0, needsReauth: 0, failed: 0 }
  const connections = await ctx.sql<StoredToken[]>`
    select id, encrypted_token, token_expires_at, token_checked_at, now() as read_at
    from connections
    where account_id = ${ctx.accountId} and status in ('active', 'blocked')
      and encrypted_token is not null
      and (token_expires_at is not null or token_checked_at is null)`

  for (const stored of connections) {
    summary.checked += 1
    let outcome: 'refreshed' | 'dead' | 'untouched' | 'failed'
    try {
      outcome = await refreshToken(ctx, stored)
    } catch (error) {
      const failure = tokens.classifyRefreshFailure(error)
      const label =
        error instanceof oauth.AppCredentialsError
          ? 'app_credentials_refused'
          : (errors.errorLabel(error) ?? failure)
      ctx.log.warn({ connectionId: stored.id, failure, label }, 'token refresh failed')
      outcome = failure === 'token_dead' ? 'dead' : 'failed'
      if (outcome === 'failed') {
        await ctx.sql`
          update connections set last_refresh_error = ${label}, updated_at = now()
          where ${sameToken(ctx, stored)}`
      }
    }
    if (outcome === 'dead') {
      const marked = await requireReauth(
        ctx.sql,
        { accountId: ctx.accountId, connectionId: stored.id },
        { reason: 'token_expired', at: stored.read_at },
      )
      if (marked) summary.needsReauth += 1
    } else if (outcome !== 'untouched') {
      summary[outcome] += 1
    }
  }
  return summary
}

/** Retention: raw events, held receipts and OAuth nonces do not stay forever. */
export async function housekeeping(ctx: AppContext): Promise<void> {
  await ctx.sql`
    delete from inbox
    where account_id = ${ctx.accountId} and state = 'done'
      and finished_at < now() - ${ctx.env.INBOX_RETENTION_DAYS} * interval '1 day'`
  // Meta tries to deliver a message for up to 7 days. What changes it waits longer than that.
  await ctx.sql`
    delete from pending_statuses
    where account_id = ${ctx.accountId}
      and created_at < now() - case when status in ('deleted', 'edited', 'reaction')
                                     then interval '8 days' else interval '1 day' end`
  await ctx.sql`
    delete from oauth_nonces
    where account_id = ${ctx.accountId} and expires_at < now() - interval '1 day'`
}
