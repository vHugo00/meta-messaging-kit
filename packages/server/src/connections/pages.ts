import { randomUUID } from 'node:crypto'
import {
  classifyMetaError,
  instagram,
  type MetaErrorReason,
  messenger,
  oauth,
} from '@meta-messaging-kit/core'
import { type AppContext, graphClient, metaCallOptions } from '../context.ts'
import { LIVE_STATUSES, type LiveStatus } from './state.ts'
import { saveConnection } from './store.ts'

export type PageChannel = 'instagram' | 'messenger'

export type PageLoginError =
  | 'invalid_token'
  | 'missing_permissions'
  | 'no_pages'
  | 'no_page_role'
  | 'no_instagram_account'
  | 'pages_lookup_failed'

// Without any of these the connection would be born broken: no list, no webhooks or no replies.
const REQUIRED_SCOPES: Record<PageChannel, readonly string[]> = {
  messenger: ['pages_show_list', 'pages_manage_metadata', 'pages_messaging'],
  instagram: [
    'pages_show_list',
    'pages_manage_metadata',
    'instagram_basic',
    'instagram_manage_messages',
  ],
}

const SELECTION_TTL_MS = 15 * 60 * 1000

interface GrantedPage {
  id: string
  name: string | null
  accessToken: string
  instagram: { id: string; username: string | null } | null
}

/** What is encrypted in `page_selections`. */
interface Grant {
  pages: GrantedPage[]
  complete: boolean
  withoutAccess: number
}

interface Selection {
  channel: PageChannel
  authorizedByUserId: string | null
  expiresAt: Date
  grant: Grant
}

export interface PageSelectionView {
  id: string
  channel: PageChannel
  expiresAt: Date
  /** `false` when Meta did not list everything, so a Page may be missing. */
  complete: boolean
  /** Pages the person granted without having a messaging role on them. */
  withoutAccess: number
  pages: {
    id: string
    name: string | null
    instagramUsername: string | null
    /** `false` for a Page without a linked Instagram account, when connecting Instagram. */
    selectable: boolean
    /** Status of the connection it already has. Choosing it again replaces the token. */
    connectionStatus: LiveStatus | null
  }[]
}

export interface ConnectPagesResult {
  connected: { id: string; pageId: string; displayName: string | null }[]
  failed: { pageId: string; reason: MetaErrorReason }[]
}

function selectionContext(selectionId: string): string {
  return `selection:${selectionId}`
}

/** What webhooks are addressed to. `null` when the Page does not serve this channel. */
function accountIdOf(channel: PageChannel, page: GrantedPage): string | null {
  return channel === 'instagram' ? (page.instagram?.id ?? null) : page.id
}

/**
 * Finishes the login: reads what the person granted and sets it aside, encrypted, until they
 * choose. Connecting everything right away would subscribe the app to Pages nobody asked for:
 * the login of an agency reaches dozens.
 */
export async function startPageSelection(
  ctx: AppContext,
  channel: PageChannel,
  login: { code: string; redirectUri: string },
): Promise<{ selectionId: string } | { error: PageLoginError }> {
  const meta = metaCallOptions(ctx)
  const short = await oauth.exchangeCode({ ...meta, ...login })
  // Page tokens are requested with the LONG lived user token: one derived from the short
  // token inherits its short life.
  const long = await oauth.exchangeLongLivedToken({ ...meta, accessToken: short.accessToken })
  const info = await oauth.debugToken({ ...meta, inputToken: long.accessToken })
  if (!oauth.belongsToApp(info, ctx.env.META_APP_ID)) return { error: 'invalid_token' }
  const missing = oauth.missingScopes(info, REQUIRED_SCOPES[channel])
  if (missing.length > 0) {
    ctx.log.warn({ channel, missing }, 'page login without the permissions it needs')
    return { error: 'missing_permissions' }
  }

  const granted = await messenger.listGrantedPages(graphClient(ctx, long.accessToken), {
    ...meta,
    userToken: long.accessToken,
  })
  if (!granted.complete) {
    ctx.log.warn({ channel, problems: granted.problems }, 'the list of Pages is incomplete')
  }
  if (!granted.pages.some((page) => accountIdOf(channel, page) !== null)) {
    if (!granted.complete) return { error: 'pages_lookup_failed' }
    if (granted.pages.length > 0) return { error: 'no_instagram_account' }
    return { error: granted.withoutToken.length > 0 ? 'no_page_role' : 'no_pages' }
  }

  const grant: Grant = {
    pages: granted.pages.map((page) => ({
      id: page.id,
      name: page.name,
      accessToken: page.accessToken,
      instagram: page.instagram && { id: page.instagram.id, username: page.instagram.username },
    })),
    complete: granted.complete,
    withoutAccess: granted.withoutToken.length,
  }
  const selectionId = randomUUID()
  await ctx.sql`
    insert into page_selections
      (id, account_id, channel, authorized_by_user_id, encrypted_grant, expires_at)
    values
      (${selectionId}, ${ctx.accountId}, ${channel}, ${info.userId},
       ${ctx.vault.encrypt(JSON.stringify(grant), selectionContext(selectionId))},
       ${new Date(Date.now() + SELECTION_TTL_MS)})`
  return { selectionId }
}

/**
 * Deletes the choices nobody finished. They hold the token of every Page the person granted, so
 * refusing them after 15 minutes is not enough. Run it every minute.
 */
export async function forgetExpiredSelections(ctx: AppContext): Promise<void> {
  await ctx.sql`
    delete from page_selections where account_id = ${ctx.accountId} and expires_at <= now()`
}

async function loadSelection(ctx: AppContext, id: string): Promise<Selection | null> {
  const [row] = await ctx.sql<
    {
      channel: PageChannel
      authorized_by_user_id: string | null
      encrypted_grant: string
      expires_at: Date
    }[]
  >`
    select channel, authorized_by_user_id, encrypted_grant, expires_at from page_selections
    where id = ${id} and account_id = ${ctx.accountId} and expires_at > now()`
  if (!row) return null
  return {
    channel: row.channel,
    authorizedByUserId: row.authorized_by_user_id,
    expiresAt: row.expires_at,
    grant: JSON.parse(ctx.vault.decrypt(row.encrypted_grant, selectionContext(id))) as Grant,
  }
}

/** What the browser sees. The Page tokens stay here. */
export async function readPageSelection(
  ctx: AppContext,
  id: string,
): Promise<PageSelectionView | null> {
  const selection = await loadSelection(ctx, id)
  if (selection === null) return null
  const { channel, expiresAt, grant } = selection
  const connected = await ctx.sql<{ external_account_id: string; status: LiveStatus }[]>`
    select external_account_id, status from connections
    where account_id = ${ctx.accountId} and channel = ${channel}
      and status = any(${LIVE_STATUSES}::text[])`
  const statuses = new Map(connected.map((row) => [row.external_account_id, row.status]))
  return {
    id,
    channel,
    expiresAt,
    complete: grant.complete,
    withoutAccess: grant.withoutAccess,
    pages: grant.pages.map((page) => {
      const accountId = accountIdOf(channel, page)
      return {
        id: page.id,
        name: page.name,
        instagramUsername: page.instagram?.username ?? null,
        selectable: accountId !== null,
        connectionStatus: accountId === null ? null : (statuses.get(accountId) ?? null),
      }
    }),
  }
}

async function subscribedFields(
  ctx: AppContext,
  channel: PageChannel,
  pageId: string,
): Promise<readonly string[]> {
  const forMessenger = ctx.env.PAGE_COMMENTS
    ? [...messenger.DEFAULT_SUBSCRIBED_FIELDS, 'feed']
    : messenger.DEFAULT_SUBSCRIBED_FIELDS
  if (channel === 'messenger') return forMessenger
  const [messengerOnPage] = await ctx.sql`
    select 1 from connections
    where account_id = ${ctx.accountId} and channel = 'messenger'
      and external_account_id = ${pageId} and status = any(${LIVE_STATUSES}::text[])
    limit 1`
  // subscribed_apps replaces the field list of the Page, so a Page used by both channels must
  // keep the wider Messenger list.
  return messengerOnPage ? forMessenger : instagram.DEFAULT_SUBSCRIBED_FIELDS
}

/**
 * Connects the chosen Pages. Each one stands on its own: the selection stays for another try
 * while any of them failed, and is deleted, tokens included, once there is nothing left to do.
 */
export async function connectSelectedPages(
  ctx: AppContext,
  id: string,
  pageIds: readonly string[],
): Promise<ConnectPagesResult | 'selection_not_found' | 'invalid_page'> {
  const selection = await loadSelection(ctx, id)
  if (selection === null) return 'selection_not_found'
  const { channel, authorizedByUserId, grant } = selection

  const chosen: { page: GrantedPage; accountId: string }[] = []
  for (const pageId of new Set(pageIds)) {
    const page = grant.pages.find((candidate) => candidate.id === pageId)
    const accountId = page ? accountIdOf(channel, page) : null
    if (!page || accountId === null) return 'invalid_page'
    chosen.push({ page, accountId })
  }

  const result: ConnectPagesResult = { connected: [], failed: [] }
  for (const { page, accountId } of chosen) {
    try {
      const fields = await subscribedFields(ctx, channel, page.id)
      await messenger.subscribePageToApp(graphClient(ctx, page.accessToken), page.id, fields)
    } catch (error) {
      // An unsubscribed Page looks connected and never receives anything. Not saved.
      ctx.log.warn({ channel, err: error }, 'page subscription refused')
      result.failed.push({ pageId: page.id, reason: classifyMetaError(error, { channel }).reason })
      continue
    }
    const displayName = channel === 'instagram' ? (page.instagram?.username ?? null) : null
    const connectionId = await saveConnection(ctx, {
      channel,
      externalAccountId: accountId,
      externalParentId: channel === 'instagram' ? page.id : null,
      displayName: displayName ?? page.name,
      accessToken: page.accessToken,
      // A Page token made from a long lived user token has no expiry of its own.
      tokenExpiresAt: null,
      authorizedByUserId,
      tokenChecked: true,
    })
    result.connected.push({
      id: connectionId,
      pageId: page.id,
      displayName: displayName ?? page.name,
    })
  }
  if (result.failed.length === 0) {
    await ctx.sql`
      delete from page_selections where id = ${id} and account_id = ${ctx.accountId}`
  }
  return result
}
