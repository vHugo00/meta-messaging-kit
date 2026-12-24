import {
  type Channel,
  classifyMetaError,
  type GraphClient,
  oauth,
  whatsapp,
} from '@meta-messaging-kit/core'
import {
  type AppContext,
  graphClient,
  metaCallOptions,
  pinContext,
  tokenContext,
} from '../context.ts'
import { isLive, type LiveStatus, notActivatedSince, requireReauth } from './state.ts'

interface CheckedConnection {
  id: string
  channel: Channel
  external_account_id: string
  encrypted_token: string | null
  status: string
  status_reason: string | null
  asked_at: Date
}

type Verdict =
  { status: 'active'; reason: null } | { status: 'blocked' | 'needs_reauth'; reason: string }

export type CheckResult =
  | { outcome: 'not_found' | 'not_active' }
  | { outcome: 'meta_failed'; channel: Channel; error: unknown }
  | { outcome: 'checked'; status: LiveStatus; statusReason: string | null }

const ACTIVE: Verdict = { status: 'active', reason: null }
const NOT_REGISTERED = 'phone_not_registered'

/**
 * The PIN is stored before the call. If the answer gets lost Meta may have taken it, and from
 * then on it refuses any other without ever saying which one it has. A connection made again
 * meanwhile is left alone: its number may also run in the phone app by now.
 */
async function registerAgain(
  ctx: AppContext,
  client: GraphClient,
  connection: CheckedConnection,
): Promise<void> {
  const context = pinContext(connection.id)
  const [row] = await ctx.sql<{ encrypted_pin: string }[]>`
    update connections
    set encrypted_pin = coalesce(encrypted_pin,
          ${ctx.vault.encrypt(whatsapp.generatePin(), context)}),
        updated_at = now()
    where id = ${connection.id} and account_id = ${ctx.accountId}
      and status in ('active', 'blocked') and ${notActivatedSince(ctx.sql, connection.asked_at)}
    returning encrypted_pin`
  if (!row) return
  const pin = ctx.vault.decrypt(row.encrypted_pin, context)
  await whatsapp.registerPhoneNumber(client, connection.external_account_id, pin)
}

/** What blocks the number. Meta does not document every code: `null` is a reason we cannot tell. */
function readProblems(health: whatsapp.PhoneNumberHealth | null): (string | null)[] {
  if (health?.state === 'blocked' && health.errorCodes.length === 0) return [null]
  return (health?.errorCodes ?? []).map((code) => {
    const { action, reason } = classifyMetaError({ code }, { channel: 'whatsapp' })
    return action === 'suspend' ? reason : null
  })
}

function blocked(problems: (string | null)[], unknownReason: string): Verdict {
  const known = problems.find((problem) => problem !== null)
  return { status: 'blocked', reason: known ?? unknownReason }
}

/** `null` when Meta does not say whether the number can send: what was known stands. */
async function askAboutNumber(
  ctx: AppContext,
  connection: CheckedConnection,
  token: string,
): Promise<Verdict | null> {
  const client = graphClient(ctx, token)
  const { health, isOnBusinessApp } = await whatsapp.getPhoneNumber(
    client,
    connection.external_account_id,
  )
  const problems = readProblems(health)

  // A refused send outweighs `status`, which can stay CONNECTED for a number Meta unlinked.
  const lost = health?.state === 'unregistered' || connection.status_reason === NOT_REGISTERED
  // Registering a number that also runs in the phone app takes it away from the phone.
  if (lost && !isOnBusinessApp) {
    await registerAgain(ctx, client, connection)
    // That solves one problem. Whatever else blocks the number still does.
    const others = problems.filter((problem) => problem !== NOT_REGISTERED)
    return others.length === 0 ? ACTIVE : blocked(others, 'sending_blocked')
  }

  switch (health?.state) {
    case undefined:
      return null
    case 'unregistered':
      return { status: 'blocked', reason: NOT_REGISTERED }
    case 'blocked':
      // With only unknown codes, the reason that the refused send gave stays: it is what tells a
      // billing problem from the others.
      return blocked(problems, connection.status_reason ?? 'sending_blocked')
    default:
      return ACTIVE
  }
}

async function askAboutPage(ctx: AppContext, token: string): Promise<Verdict> {
  // Meta also has `GET /{page-id}/page_status`, which tells the restrictions of a Page. This
  // example only confirms the token: if a restriction is still there, the next send blocks the
  // connection again.
  const info = await oauth.debugToken({ ...metaCallOptions(ctx), inputToken: token })
  return info.isValid ? ACTIVE : { status: 'needs_reauth', reason: 'token_expired' }
}

/**
 * Writes the verdict only over the state the question was about, unless the token is dead: that
 * outweighs whatever a refused send said meanwhile. A refusal that only repeats the reason the
 * connection already had goes unnoticed here, and the next one blocks it again.
 */
async function apply(
  ctx: AppContext,
  connection: CheckedConnection,
  verdict: Verdict,
): Promise<void> {
  const { id, status, status_reason: statusReason, asked_at: askedAt } = connection
  if (verdict.status === 'needs_reauth') {
    await requireReauth(
      ctx.sql,
      { accountId: ctx.accountId, connectionId: id },
      { reason: verdict.reason, at: askedAt },
    )
    return
  }
  // `activated_at` is the moment of the question, so a refusal that comes after it still counts.
  await ctx.sql`
    update connections
    set status = ${verdict.status}, status_reason = ${verdict.reason}, updated_at = now(),
        activated_at = ${verdict.status === 'active' ? askedAt : ctx.sql`activated_at`}
    where id = ${id} and account_id = ${ctx.accountId} and status = ${status}
      and status_reason is not distinct from ${statusReason}
      and ${notActivatedSince(ctx.sql, askedAt)}`
}

/**
 * Asks Meta whether a connection can send and updates its status. Someone has to ask, after
 * fixing the billing for example: no webhook says that a problem was solved. A number that lost
 * its registration is registered again here, never behind anyone's back.
 */
export async function checkConnection(ctx: AppContext, id: string): Promise<CheckResult> {
  const [connection] = await ctx.sql<CheckedConnection[]>`
    select id, channel, external_account_id, encrypted_token, status, status_reason,
           now() as asked_at
    from connections where id = ${id} and account_id = ${ctx.accountId}`
  if (!connection) return { outcome: 'not_found' }
  const { channel, status, encrypted_token: encryptedToken } = connection
  if ((status !== 'active' && status !== 'blocked') || encryptedToken === null) {
    return { outcome: 'not_active' }
  }

  const token = ctx.vault.decrypt(encryptedToken, tokenContext(id))
  let verdict: Verdict | null
  try {
    verdict =
      channel === 'whatsapp'
        ? await askAboutNumber(ctx, connection, token)
        : await askAboutPage(ctx, token)
  } catch (error) {
    const { action, reason } = classifyMetaError(error, { channel })
    if (action !== 'reauthorize') return { outcome: 'meta_failed', channel, error }
    verdict = { status: 'needs_reauth', reason }
  }
  if (verdict !== null) await apply(ctx, connection, verdict)

  // Someone may have disconnected or connected again while Meta was answering, or a send may
  // have been refused. What they left stands, and it is the answer.
  const [current] = await ctx.sql<{ status: string; status_reason: string | null }[]>`
    select status, status_reason from connections
    where id = ${id} and account_id = ${ctx.accountId}`
  if (!current || !isLive(current.status)) return { outcome: 'not_active' }
  return { outcome: 'checked', status: current.status, statusReason: current.status_reason }
}
