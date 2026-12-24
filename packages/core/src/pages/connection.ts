import { assertGraphId, assertSuccess, GraphApiError, type GraphClient } from '../graph.js'
import { isRecord, type Json, rec, str } from '../internal/guards.js'
import { debugToken, type OAuthCallOptions, scopeTargets } from '../oauth.js'

export type PageChannel = 'instagram' | 'messenger'

/** Scopes to request when the login does not use a Login for Business configuration. */
export const MESSENGER_SCOPES = [
  'pages_show_list',
  'pages_messaging',
  'pages_manage_metadata',
  'pages_read_engagement',
  'business_management',
] as const

export const INSTAGRAM_SCOPES = [
  ...MESSENGER_SCOPES,
  'instagram_basic',
  'instagram_manage_messages',
] as const

/**
 * Needed besides `INSTAGRAM_SCOPES` to receive comments and answer them in private. The webhook
 * (`comments`, `live_comments`) is turned on in the app dashboard: `subscribed_apps` refuses it.
 */
export const INSTAGRAM_COMMENT_SCOPES = ['instagram_manage_comments'] as const

export interface InstagramAccount {
  id: string
  username: string | null
  name: string | null
  profilePictureUrl: string | null
}

export interface GrantedPage {
  id: string
  name: string | null
  /** Page access token. Store it encrypted and never put it in a URL. */
  accessToken: string
  category: string | null
  instagram: InstagramAccount | null
  /** How the Page was found. */
  via: 'accounts' | 'business' | 'granular_scope'
}

export interface GrantedPagesResult {
  pages: GrantedPage[]
  /**
   * Pages Meta names but gives no token for: the person has no messaging role on them, or the
   * app may not read them. Report it as its own error, it is not the same as "no Pages".
   */
  withoutToken: string[]
  /**
   * `false` when a listing failed or was cut short, so Pages may be missing. An empty `pages`
   * with `complete: false` does not mean "no Pages": ask the person to try again.
   */
  complete: boolean
  /** Calls that failed along the way, for diagnostics. No secrets inside. */
  problems: { step: string; code: number | null; subcode: number | null }[]
}

const PAGE_FIELDS =
  'id,name,access_token,category,instagram_business_account{id,username,name,profile_picture_url}'

function toInstagram(raw: unknown): InstagramAccount | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  if (id === null) return null
  return {
    id,
    username: str(raw.username),
    name: str(raw.name),
    profilePictureUrl: str(raw.profile_picture_url),
  }
}

// How Meta refuses a call for lack of permission. Code 100 is generic, but on these reads,
// whose parameters are fixed, it only shows up as "(#100) Missing Permission".
function isPermissionRefusal(error: unknown): boolean {
  if (!(error instanceof GraphApiError) || error.code === null) return false
  return [3, 10, 100].includes(error.code) || (error.code >= 200 && error.code <= 299)
}

export interface ListGrantedPagesInput extends OAuthCallOptions {
  /** Needed only for the `debug_token` fallback. */
  appId?: string | undefined
  appSecret?: string | undefined
  /** The user token being inspected, for the same fallback. */
  userToken?: string | undefined
  /** Cap on business portfolios read. Agencies see dozens; each costs two calls. */
  maxBusinesses?: number | undefined
}

/**
 * Lists the Pages a person granted, with their Page tokens. `/me/accounts` alone is not
 * enough: for a Page owned by a business portfolio it answers `{"data":[]}` with HTTP 200
 * unless the app has `business_management`, so portfolios are read too (`owned_pages`,
 * `client_pages`), and as a last resort the Pages named in the token's granular scopes.
 */
export async function listGrantedPages(
  userClient: GraphClient,
  input: ListGrantedPagesInput = {},
): Promise<GrantedPagesResult> {
  const pages = new Map<string, GrantedPage>()
  const withoutToken = new Set<string>()
  const problems: GrantedPagesResult['problems'] = []
  let complete = true

  const note = (step: string, error: unknown): void => {
    const graph = error instanceof GraphApiError ? error : null
    problems.push({ step, code: graph?.code ?? null, subcode: graph?.subcode ?? null })
  }
  const add = (raw: unknown, via: GrantedPage['via']): void => {
    if (!isRecord(raw)) return
    const id = str(raw.id)
    if (id === null || pages.has(id)) return
    const accessToken = str(raw.access_token)
    if (accessToken === null) {
      withoutToken.add(id)
      return
    }
    withoutToken.delete(id)
    pages.set(id, {
      id,
      name: str(raw.name),
      accessToken,
      category: str(raw.category),
      instagram: toInstagram(raw.instagram_business_account),
      via,
    })
  }

  try {
    const accounts = await userClient.list<Json>('me/accounts', {
      query: { fields: PAGE_FIELDS, limit: 100 },
    })
    for (const item of accounts.items) add(item, 'accounts')
    complete &&= accounts.complete
  } catch (error) {
    note('me/accounts', error)
    complete = false
  }

  try {
    const maxBusinesses = input.maxBusinesses ?? 25
    const businesses = await userClient.list<Json>('me/businesses', {
      query: { fields: 'id,name', limit: 100 },
    })
    complete &&= businesses.complete && businesses.items.length <= maxBusinesses
    for (const business of businesses.items.slice(0, maxBusinesses)) {
      const businessId = str(rec(business).id)
      if (businessId === null || !/^\d+$/.test(businessId)) continue
      for (const edge of ['owned_pages', 'client_pages']) {
        try {
          const owned = await userClient.list<Json>(`${businessId}/${edge}`, {
            query: { fields: PAGE_FIELDS, limit: 100 },
          })
          for (const item of owned.items) add(item, 'business')
          complete &&= owned.complete
        } catch (error) {
          note(`business/${edge}`, error)
          complete &&= isPermissionRefusal(error)
        }
      }
    }
  } catch (error) {
    // Without business_management this call is refused. That is expected, not fatal.
    note('me/businesses', error)
    complete &&= isPermissionRefusal(error)
  }

  if (pages.size === 0 && input.appId && input.appSecret && input.userToken) {
    try {
      const info = await debugToken({
        appId: input.appId,
        appSecret: input.appSecret,
        inputToken: input.userToken,
        fetch: input.fetch,
        version: input.version,
        timeoutMs: input.timeoutMs,
      })
      for (const pageId of scopeTargets(info, 'pages_show_list')) {
        if (!/^\d+$/.test(pageId)) continue
        try {
          // Reading the Page node needs pages_read_engagement.
          add(await userClient.get(pageId, { query: { fields: PAGE_FIELDS } }), 'granular_scope')
        } catch (error) {
          note('page_node', error)
          if (isPermissionRefusal(error)) withoutToken.add(pageId)
          else complete = false
        }
      }
    } catch (error) {
      note('debug_token', error)
      complete = false
    }
  }

  for (const id of pages.keys()) withoutToken.delete(id)
  return { pages: [...pages.values()], withoutToken: [...withoutToken], complete, problems }
}

/** Reads the Page token of one Page with a user token. */
export async function getPageAccessToken(userClient: GraphClient, pageId: string): Promise<string> {
  const raw = await userClient.get(assertGraphId(pageId, 'pageId'), {
    query: { fields: 'access_token' },
  })
  const token = str(raw.access_token)
  if (token === null)
    throw new TypeError(
      'getPageAccessToken: no token returned, the person has no role on this Page',
    )
  return token
}

/** Instagram professional account linked to a Page, or `null` when there is none. */
export async function getLinkedInstagramAccount(
  pageClient: GraphClient,
  pageId: string,
): Promise<InstagramAccount | null> {
  const raw = await pageClient.get(assertGraphId(pageId, 'pageId'), {
    query: { fields: 'instagram_business_account{id,username,name,profile_picture_url}' },
  })
  return toInstagram(raw.instagram_business_account)
}

/** Fields `subscribed_apps` accepts on a Page: the messaging ones, and `feed` for comments. */
export const PAGE_SUBSCRIPTION_FIELDS = [
  'messages',
  'messaging_postbacks',
  'messaging_optins',
  'messaging_optouts',
  'message_deliveries',
  'message_reads',
  'message_reactions',
  'message_echoes',
  'message_edits',
  'messaging_referrals',
  'messaging_handovers',
  'messaging_policy_enforcement',
  'messaging_account_linking',
  'messaging_payments',
  'messaging_feedback',
  'business_integrity',
  'standby',
  'feed',
] as const

// Names that look right and do not exist, with the real one.
const KNOWN_WRONG_FIELDS: Record<string, string> = {
  messaging_seen: 'message_reads',
  messaging_reads: 'message_reads',
  messaging_reactions: 'message_reactions',
  messaging_deliveries: 'message_deliveries',
  messaging_echoes: 'message_echoes',
  message_postbacks: 'messaging_postbacks',
  message_referrals: 'messaging_referrals',
}

export const MESSENGER_DEFAULT_FIELDS = [
  'messages',
  'messaging_postbacks',
  'messaging_referrals',
  'messaging_optins',
  'message_reads',
  'message_deliveries',
  'message_reactions',
  'message_echoes',
  'message_edits',
] as const

/** Without `message_echoes`: Meta documents the echo of Instagram as part of `messages`. */
export const INSTAGRAM_DEFAULT_FIELDS = [
  'messages',
  'messaging_postbacks',
  'messaging_referrals',
  'message_reads',
  'message_reactions',
] as const

/** Returns the names that are not valid, each with the right spelling when it is a known mix up. */
export function invalidSubscriptionFields(
  fields: readonly string[],
): { field: string; suggestion: string | null }[] {
  const valid = new Set<string>(PAGE_SUBSCRIPTION_FIELDS)
  return fields
    .filter((field) => !valid.has(field))
    .map((field) => ({ field, suggestion: KNOWN_WRONG_FIELDS[field] ?? null }))
}

export interface SubscribeOptions {
  /** Let through names this library does not list (for example `mention`). Known wrong names are still refused. */
  allowUnlisted?: boolean | undefined
}

/**
 * Subscribes the app to a Page with a Page token. Without it the connection is born mute: it
 * shows as active and never receives a webhook. Field names are checked first, because ONE
 * invalid name makes Meta refuse the whole call and leaves the Page with no subscription.
 */
export async function subscribePageToApp(
  pageClient: GraphClient,
  pageId: string,
  fields: readonly string[],
  options: SubscribeOptions = {},
): Promise<void> {
  const invalid = invalidSubscriptionFields(fields).filter(
    (item) => item.suggestion !== null || options.allowUnlisted !== true,
  )
  if (fields.length === 0 || invalid.length > 0) {
    const names = invalid.map((item) =>
      item.suggestion ? `${item.field} (use ${item.suggestion})` : item.field,
    )
    throw new TypeError(
      `subscribePageToApp: invalid subscribed_fields: ${names.join(', ') || 'none given'}`,
    )
  }
  assertSuccess(
    await pageClient.post(`${assertGraphId(pageId, 'pageId')}/subscribed_apps`, {
      query: { subscribed_fields: fields.join(',') },
    }),
  )
}

/** Removes the subscription. Do it on disconnect, or events keep arriving for a dead connection. */
export async function unsubscribePageFromApp(
  pageClient: GraphClient,
  pageId: string,
): Promise<void> {
  assertSuccess(await pageClient.delete(`${assertGraphId(pageId, 'pageId')}/subscribed_apps`))
}

export interface UserProfile {
  id: string
  name: string | null
  username: string | null
  profilePictureUrl: string | null
}

/**
 * Looks up the person behind a scoped id. Returns `null` instead of throwing when Meta refuses:
 * the lookup fails for people who are not testers while the app is in development mode, and a
 * missing name must never block an incoming message.
 */
export async function getUserProfile(
  pageClient: GraphClient,
  channel: PageChannel,
  scopedUserId: string,
): Promise<UserProfile | null> {
  if (!/^\d+$/.test(scopedUserId)) return null
  let profile: UserProfile | null = null
  try {
    if (channel === 'instagram') {
      const raw = await pageClient.get(scopedUserId, {
        query: { fields: 'name,username,profile_pic' },
      })
      return {
        id: scopedUserId,
        name: str(raw.name),
        username: str(raw.username),
        profilePictureUrl: str(raw.profile_pic),
      }
    }
    const raw = await pageClient.get(scopedUserId, {
      query: { fields: 'first_name,last_name,profile_pic' },
    })
    const name = [str(raw.first_name), str(raw.last_name)].filter((part) => part !== null).join(' ')
    profile = {
      id: scopedUserId,
      name: name === '' ? null : name,
      username: null,
      profilePictureUrl: str(raw.profile_pic),
    }
    // Without access to the profile Meta answers an empty object, not an error.
    if (profile.name !== null) return profile
  } catch {
    if (channel !== 'messenger') return null
  }
  try {
    // Fallback: the conversation lists its participants with names.
    const raw = await pageClient.get('me/conversations', {
      query: { user_id: scopedUserId, fields: 'participants', platform: 'messenger' },
    })
    const conversation = rec(Array.isArray(raw.data) ? raw.data[0] : null)
    const participants = rec(conversation.participants).data
    const match = (Array.isArray(participants) ? participants : [])
      .map(rec)
      .find((p) => str(p.id) === scopedUserId)
    return match
      ? {
          id: scopedUserId,
          name: str(match.name),
          username: null,
          profilePictureUrl: profile?.profilePictureUrl ?? null,
        }
      : profile
  } catch {
    return profile
  }
}
