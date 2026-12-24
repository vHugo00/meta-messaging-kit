import { GRAPH_API_VERSION, GRAPH_BASE_URL } from './constants.js'
import { arr, isRecord, type Json, num, rec, str } from './internal/guards.js'

export { GRAPH_API_VERSION, GRAPH_BASE_URL }

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const REDACTED = '[redacted]'
const SECRET_FIELD =
  /^(access_token|client_secret|app_secret|appsecret_proof|fb_exchange_token|input_token|code|pin|password|authorization|token|signed_request)$/i
const SECRET_IN_URL =
  /((?:access_token|client_secret|fb_exchange_token|input_token|appsecret_proof|code|signed_request)=)[^&\s"']+/gi
// User, page and system user tokens all start with "EAA".
const LOOSE_TOKEN = /\bEAA[A-Za-z0-9_-]{16,}/g

function redactText(value: string, secrets: readonly string[]): string {
  let out = value
  for (const secret of secrets) {
    if (secret.length >= 6) out = out.split(secret).join(REDACTED)
  }
  return out.replace(SECRET_IN_URL, `$1${REDACTED}`).replace(LOOSE_TOKEN, REDACTED)
}

/**
 * Returns a copy without secrets, removing by field name and by value. Meta echoes tokens and
 * codes inside its own error messages, so run every Graph body through this before logging it.
 */
export function redactSecrets<T>(value: T, secrets: readonly string[] = []): T {
  const visit = (node: unknown, depth: number): unknown => {
    if (depth > 8) return REDACTED
    if (typeof node === 'string') return redactText(node, secrets)
    if (Array.isArray(node)) return node.map((item) => visit(item, depth + 1))
    if (isRecord(node)) {
      const out: Json = {}
      for (const [key, inner] of Object.entries(node)) {
        out[key] = SECRET_FIELD.test(key) ? REDACTED : visit(inner, depth + 1)
      }
      return out
    }
    return node
  }
  return visit(value, 0) as T
}

// Codes Meta documents as temporary: unknown or service errors, app and account level rate
// limits, and the WhatsApp throughput limits (130429, 131056).
const TRANSIENT_CODES: ReadonlySet<number> = new Set([
  1, 2, 4, 17, 32, 341, 613, 80007, 130429, 131000, 131016, 131056, 133004,
])

export interface GraphErrorFields {
  status: number
  code: number | null
  subcode: number | null
  type: string | null
  fbtraceId: string | null
  /** Developer facing text from Meta, already redacted. Treat as untrusted and do not show it to end users. */
  metaMessage: string | null
  /** Text Meta wrote for the end user (`error_user_msg`), in a language Meta picks. Redacted. */
  userMessage: string | null
  userTitle: string | null
  /** `error_data.details`, where WhatsApp puts the actual explanation. Redacted. */
  details: string | null
  isTransient: boolean
  /** Seconds to wait, from the `Retry-After` header when Meta sends one. */
  retryAfter: number | null
}

/**
 * Error answered by the Graph API. The `message` holds only codes: Meta's own text may carry
 * tokens, phone numbers or names, so it lives in `metaMessage` and never in a stack trace.
 */
export class GraphApiError extends Error implements GraphErrorFields {
  override readonly name = 'GraphApiError'
  readonly status: number
  readonly code: number | null
  readonly subcode: number | null
  readonly type: string | null
  readonly fbtraceId: string | null
  readonly metaMessage: string | null
  readonly userMessage: string | null
  readonly userTitle: string | null
  readonly details: string | null
  readonly isTransient: boolean
  readonly retryAfter: number | null

  constructor(fields: GraphErrorFields) {
    const parts = [`http=${fields.status}`]
    if (fields.code !== null) parts.push(`code=${fields.code}`)
    if (fields.subcode !== null) parts.push(`subcode=${fields.subcode}`)
    if (fields.type !== null) parts.push(`type=${fields.type.replace(/[^A-Za-z0-9_]/g, '')}`)
    super(`Graph API error (${parts.join(' ')})`)
    this.status = fields.status
    this.code = fields.code
    this.subcode = fields.subcode
    this.type = fields.type
    this.fbtraceId = fields.fbtraceId
    this.metaMessage = fields.metaMessage
    this.userMessage = fields.userMessage
    this.userTitle = fields.userTitle
    this.details = fields.details
    this.isTransient = fields.isTransient
    this.retryAfter = fields.retryAfter
  }
}

/** The request never produced a Graph answer: timeout or network failure. Always worth a retry. */
export class GraphNetworkError extends Error {
  override readonly name = 'GraphNetworkError'
  readonly isTransient = true
  readonly retryAfter: number | null = null
  constructor(
    readonly kind: 'timeout' | 'network',
    method: string,
    path: string,
  ) {
    // The original fetch error carries the full URL, query string included, so it is dropped.
    super(`Graph API ${kind} on ${method} ${path.split('?')[0]}`)
  }
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (value === null) return null
  const seconds = num(value)
  if (seconds !== null) return Math.max(0, Math.round(seconds))
  const date = Date.parse(value)
  return Number.isNaN(date) ? null : Math.max(0, Math.round((date - now) / 1000))
}

/** Extracts the error object from a Graph body, or `null` when the body is not an error. */
export function readGraphError(body: unknown): Json | null {
  return isRecord(body) && isRecord(body.error) ? body.error : null
}

export function toGraphApiError(
  status: number,
  body: unknown,
  retryAfterHeader: string | null = null,
  secrets: readonly string[] = [],
): GraphApiError {
  const error = rec(readGraphError(body))
  const code = num(error.code)
  const clean = (value: unknown): string | null => {
    const raw = str(value)
    return raw === null ? null : redactText(raw, secrets).slice(0, 1000)
  }
  return new GraphApiError({
    status,
    code,
    subcode: num(error.error_subcode),
    type: str(error.type),
    fbtraceId: str(error.fbtrace_id),
    metaMessage: clean(error.message),
    userMessage: clean(error.error_user_msg),
    userTitle: clean(error.error_user_title),
    details: clean(rec(error.error_data).details),
    isTransient:
      error.is_transient === true ||
      status === 429 ||
      status >= 500 ||
      (code !== null && TRANSIENT_CODES.has(code)),
    retryAfter: parseRetryAfter(retryAfterHeader, Date.now()),
  })
}

export type QueryValue = string | number | boolean | null | undefined

export interface GraphClientOptions {
  accessToken?: string | undefined
  /** Defaults to `GRAPH_API_VERSION`. */
  version?: string | undefined
  baseUrl?: string | undefined
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike | undefined
  /** Per request timeout. Defaults to 15 seconds. */
  timeoutMs?: number | undefined
}

export interface GraphRequestOptions {
  query?: Record<string, QueryValue> | undefined
  /** Sent as JSON. */
  body?: unknown
  /** Sent as multipart. The `Content-Type` is left to the runtime so the boundary stays right. */
  form?: FormData | undefined
  /** Sent as is. Used by the resumable upload API. */
  rawBody?: BodyInit | undefined
  headers?: Record<string, string> | undefined
  /** Overrides the client token. `null` sends no `Authorization` header. */
  accessToken?: string | null | undefined
  /** `OAuth` is required by the resumable upload API; everything else uses `Bearer`. */
  authScheme?: 'Bearer' | 'OAuth' | undefined
  timeoutMs?: number | undefined
}

export interface GraphListOptions extends GraphRequestOptions {
  /** Stop after this many pages. Defaults to 20. */
  maxPages?: number | undefined
}

export interface GraphList<T> {
  items: T[]
  /** `false` when paging stopped early. A truncated list must never be used to delete local rows. */
  complete: boolean
}

export class GraphClient {
  readonly version: string
  readonly baseUrl: string
  private readonly accessToken: string | undefined
  private readonly fetchImpl: FetchLike
  private readonly timeoutMs: number

  constructor(options: GraphClientOptions = {}) {
    this.version = options.version ?? GRAPH_API_VERSION
    this.baseUrl = (options.baseUrl ?? GRAPH_BASE_URL).replace(/\/+$/, '')
    this.accessToken = options.accessToken
    this.timeoutMs = options.timeoutMs ?? 15_000
    const fetchImpl = options.fetch ?? (globalThis.fetch as FetchLike | undefined)
    if (typeof fetchImpl !== 'function') throw new TypeError('GraphClient: no fetch available')
    this.fetchImpl = options.fetch ?? ((input, init) => fetchImpl(input, init))
  }

  /** Same settings, another token (for example a Page token derived from a user token). */
  withToken(accessToken: string): GraphClient {
    return new GraphClient({
      accessToken,
      version: this.version,
      baseUrl: this.baseUrl,
      fetch: this.fetchImpl,
      timeoutMs: this.timeoutMs,
    })
  }

  buildUrl(path: string, query?: Record<string, QueryValue>): string {
    const base = `${this.baseUrl}/${this.version}/${path.replace(/^\/+/, '')}`
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null) params.set(key, String(value))
    }
    const encoded = params.toString()
    if (encoded === '') return base
    return `${base}${base.includes('?') ? '&' : '?'}${encoded}`
  }

  async request<T = Json>(
    method: string,
    path: string,
    options: GraphRequestOptions = {},
  ): Promise<T> {
    return this.send<T>(method, this.buildUrl(path, options.query), path, options)
  }

  get<T = Json>(path: string, options: GraphRequestOptions = {}): Promise<T> {
    return this.request<T>('GET', path, options)
  }

  post<T = Json>(path: string, options: GraphRequestOptions = {}): Promise<T> {
    return this.request<T>('POST', path, options)
  }

  delete<T = Json>(path: string, options: GraphRequestOptions = {}): Promise<T> {
    return this.request<T>('DELETE', path, options)
  }

  /** Reads every page of an edge, following `paging.next` with the token kept in the header. */
  async list<T = Json>(path: string, options: GraphListOptions = {}): Promise<GraphList<T>> {
    const maxPages = options.maxPages ?? 20
    const items: T[] = []
    let url: string | null = this.buildUrl(path, options.query)
    let label = path
    for (let page = 0; page < maxPages && url !== null; page++) {
      const body: Json = await this.send<Json>('GET', url, label, options)
      for (const item of arr(body.data)) items.push(item as T)
      const next = this.nextPage(body)
      if (next === 'end') return { items, complete: true }
      if (next === 'refused') return { items, complete: false }
      url = next.url
      label = `${path} (page ${page + 2})`
    }
    return { items, complete: false }
  }

  private nextPage(body: Json): 'end' | 'refused' | { url: string } {
    const next = str(rec(body.paging).next)
    if (next === null) return 'end'
    let parsed: URL
    try {
      parsed = new URL(next)
    } catch {
      return 'refused'
    }
    // Only follow links that stay on the Graph origin, so the token never travels elsewhere.
    if (parsed.origin !== new URL(this.baseUrl).origin) return 'refused'
    // Meta writes the access token into `paging.next`; the header already carries it.
    parsed.searchParams.delete('access_token')
    return { url: parsed.toString() }
  }

  private async send<T>(
    method: string,
    url: string,
    label: string,
    options: GraphRequestOptions,
  ): Promise<T> {
    const token = options.accessToken === undefined ? this.accessToken : options.accessToken
    const headers: Record<string, string> = { ...options.headers }
    if (token) headers.Authorization = `${options.authScheme ?? 'Bearer'} ${token}`
    let body: BodyInit | undefined
    if (options.form !== undefined) body = options.form
    else if (options.rawBody !== undefined) body = options.rawBody
    else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(options.body)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs)
    let response: Response
    let raw: string
    try {
      const init: RequestInit = { method, headers, signal: controller.signal }
      if (body !== undefined) init.body = body
      response = await this.fetchImpl(url, init)
      raw = await response.text()
    } catch {
      throw new GraphNetworkError(controller.signal.aborted ? 'timeout' : 'network', method, label)
    } finally {
      clearTimeout(timer)
    }

    // Graph can answer with a proxy error page or an empty body on 5xx, so `json()` is not safe.
    let parsed: unknown = null
    let isJson = false
    if (raw.trim() !== '') {
      try {
        parsed = JSON.parse(raw)
        isJson = true
      } catch {
        isJson = false
      }
    }
    const secrets = token ? [token] : []
    if (!response.ok || readGraphError(parsed) !== null) {
      throw toGraphApiError(response.status, parsed, response.headers.get('retry-after'), secrets)
    }
    if (!isJson) {
      if (raw.trim() === '') return {} as T
      throw toGraphApiError(502, null, null, secrets)
    }
    return parsed as T
  }
}

/**
 * Edges like `subscribed_apps` and `register` can refuse with HTTP 200 and `success: false`.
 * Throws unless Meta confirmed, so an answer is never mistaken for a yes.
 */
export function assertSuccess(answer: unknown): void {
  if (rec(answer).success === true) return
  throw new GraphApiError({
    status: 200,
    code: null,
    subcode: null,
    type: null,
    fbtraceId: null,
    metaMessage: null,
    userMessage: null,
    userTitle: null,
    details: null,
    isTransient: false,
    retryAfter: null,
  })
}

export function createGraphClient(options: GraphClientOptions = {}): GraphClient {
  return new GraphClient(options)
}

const GRAPH_ID = /^\d{5,30}$/

export function isGraphId(value: unknown): value is string {
  return typeof value === 'string' && GRAPH_ID.test(value)
}

/** Ids that go into a URL path must be digits only, so a crafted id can never change the path. */
export function assertGraphId(value: unknown, label: string): string {
  if (!isGraphId(value)) throw new TypeError(`${label} must be a numeric Graph id`)
  return value
}

export function isTransientError(error: unknown): boolean {
  return (error instanceof GraphApiError || error instanceof GraphNetworkError) && error.isTransient
}
