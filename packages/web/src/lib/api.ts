const API_URL = (import.meta.env.VITE_API_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '')
const API_KEY = import.meta.env.VITE_API_KEY ?? ''

export type Channel = 'whatsapp' | 'instagram' | 'messenger'
export type PageChannel = Exclude<Channel, 'whatsapp'>
export type LiveStatus = 'active' | 'blocked' | 'needs_reauth'

export interface Connection {
  id: string
  channel: Channel
  externalAccountId: string
  displayName: string | null
  status: LiveStatus | 'disconnected' | 'revoked'
  statusReason: string | null
  /** WhatsApp only: the number also stays in the WhatsApp Business app. */
  coexistence: boolean
  /** The chats that were on the phone. `null` when there is nothing to import. */
  history: {
    status: 'pending' | 'requested' | 'completed' | 'declined' | 'failed'
    progress: number | null
  } | null
}

export interface GrantedPage {
  id: string
  name: string | null
  instagramUsername: string | null
  /** `false` for a Page without a linked Instagram account, when connecting Instagram. */
  selectable: boolean
  connectionStatus: LiveStatus | null
}

export interface PageSelection {
  id: string
  channel: PageChannel
  expiresAt: string
  /** `false` when Facebook did not list everything, so a Page may be missing. */
  complete: boolean
  /** Pages the person granted without having a messaging role on them. */
  withoutAccess: number
  pages: GrantedPage[]
}

export interface PageFailure {
  pageId: string
  reason: string
}

export interface ConnectPagesResult {
  connected: { id: string; pageId: string; displayName: string | null }[]
  failed: PageFailure[]
}

/** Carries the stable codes of the server. The UI turns them into sentences. */
export class ApiError extends Error {
  override readonly name = 'ApiError'

  constructor(
    readonly code: string,
    /** Why Meta refused, when it was Meta. */
    readonly reason: string | null = null,
    readonly failed: PageFailure[] = [],
  ) {
    super(code)
  }
}

/** `key` is what tells an answer of this server from one that something else gave in its place. */
async function call<T>(
  method: string,
  path: string,
  key: keyof T & string,
  body?: unknown,
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${API_KEY}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch {
    throw new ApiError('server_unreachable')
  }
  const data = ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>
  if (!response.ok) {
    const { error, reason, failed } = data
    throw new ApiError(
      typeof error === 'string' ? error : 'unexpected_answer',
      typeof reason === 'string' ? reason : null,
      Array.isArray(failed) ? (failed as PageFailure[]) : [],
    )
  }
  // A tunnel or another server on that address answers 200 with a page of its own.
  if (data[key] === undefined) throw new ApiError('unexpected_answer')
  return data as T
}

export async function listConnections(): Promise<Connection[]> {
  type Answer = { connections: Connection[] }
  return (await call<Answer>('GET', '/connections', 'connections')).connections
}

/** Asks Meta if a blocked connection can send again. May register the number once more. */
export function checkConnection(id: string): Promise<Pick<Connection, 'status' | 'statusReason'>> {
  return call('POST', `/connections/${id}/check`, 'status')
}

export function completeWhatsAppSignup(input: {
  code: string
  wabaId: string
  phoneNumberId: string | null
}): Promise<Pick<Connection, 'id' | 'displayName' | 'coexistence'>> {
  return call('POST', '/connections/whatsapp/embedded-signup', 'id', input)
}

/** The Facebook address to send the browser to. */
export async function startPageLogin(channel: PageChannel): Promise<string> {
  return (await call<{ url: string }>('POST', '/connections/pages/login', 'url', { channel })).url
}

export function readPageSelection(id: string): Promise<PageSelection> {
  return call('GET', `/connections/pages/selections/${id}`, 'pages')
}

export async function connectPages(id: string, pageIds: string[]): Promise<ConnectPagesResult> {
  try {
    return await call('POST', `/connections/pages/selections/${id}`, 'connected', { pageIds })
  } catch (error) {
    // Every Page refused is the same screen as some Pages refused.
    if (error instanceof ApiError && error.code === 'subscription_failed') {
      return { connected: [], failed: error.failed }
    }
    throw error
  }
}
