import type { FetchLike } from '@meta-messaging-kit/core'

export interface GraphCall {
  method: string
  url: URL
  /** Path without the version prefix, for example `me/accounts`. */
  path: string
  headers: Headers
  body: unknown
}

export type Answer = { status?: number; body: unknown; headers?: Record<string, string> }
type Responder = (call: GraphCall) => Answer | Promise<Answer>

interface Route {
  method: string
  path: string | RegExp
  respond: Responder
}

export function graphError(
  code: number,
  extra: Record<string, unknown> = {},
  status = 400,
): Answer {
  return {
    status,
    body: {
      error: {
        message: 'Simulated failure',
        type: 'OAuthException',
        code,
        fbtrace_id: 'TRACE',
        ...extra,
      },
    },
  }
}

/** A stand in for the Graph API. Routes added later win, so a test can override one answer. */
export class FakeGraph {
  readonly calls: GraphCall[] = []
  private routes: Route[] = []

  on(method: string, path: string | RegExp, respond: Responder | unknown): this {
    const responder: Responder =
      typeof respond === 'function' ? (respond as Responder) : () => ({ body: respond })
    this.routes.unshift({ method, path, respond: responder })
    return this
  }

  reset(): void {
    this.calls.length = 0
    this.routes = []
  }

  callsTo(path: string | RegExp): GraphCall[] {
    return this.calls.filter((call) => matches(path, call.path))
  }

  readonly fetch: FetchLike = async (input, init) => {
    const url = new URL(input)
    const headers = new Headers(init?.headers)
    let body: unknown = init?.body ?? null
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body)
      } catch {
        // Kept as text.
      }
    }
    const call: GraphCall = {
      method: (init?.method ?? 'GET').toUpperCase(),
      url,
      path: url.pathname.replace(/^\/v\d+\.\d+\//, '').replace(/^\//, ''),
      headers,
      body,
    }
    this.calls.push(call)
    const route = this.routes.find(
      (candidate) =>
        (candidate.method === '*' || candidate.method === call.method) &&
        matches(candidate.path, call.path),
    )
    const answer = route ? await route.respond(call) : graphError(100, {}, 404)
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json', ...answer.headers },
    })
  }
}

function matches(pattern: string | RegExp, path: string): boolean {
  return typeof pattern === 'string' ? pattern === path : pattern.test(path)
}
