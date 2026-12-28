import { instagram, messenger, oauth } from '@meta-messaging-kit/core'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  connectSelectedPages,
  type PageLoginError,
  readPageSelection,
  startPageSelection,
} from '../connections/pages.ts'
import type { AppContext } from '../context.ts'
import { isUuid } from '../security.ts'

const loginSchema = z.object({ channel: z.enum(['instagram', 'messenger']) })
const choiceSchema = z.object({
  pageIds: z
    .array(z.string().regex(/^\d{1,32}$/))
    .min(1)
    .max(200),
})

function redirectUri(ctx: AppContext): string {
  return new URL('/oauth/pages/callback', ctx.env.PUBLIC_URL).toString()
}

/** The Page login, behind the API key: how it starts and, after Facebook, how it ends. */
export async function pageRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // The state is signed with its own secret and its nonce is stored, so the callback can refuse
  // a state that was already used.
  app.post('/connections/pages/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' })
    const { channel } = parsed.data
    const created = await oauth.createState({
      secret: ctx.env.OAUTH_STATE_SECRET,
      boundTo: ctx.accountId,
      purpose: channel,
    })
    await ctx.sql`
      insert into oauth_nonces (nonce, account_id, purpose, expires_at)
      values (${created.nonce}, ${ctx.accountId}, ${channel}, ${new Date(created.expiresAt)})`
    const scopes = channel === 'instagram' ? instagram.INSTAGRAM_SCOPES : messenger.MESSENGER_SCOPES
    const forComments =
      ctx.env.PAGE_COMMENTS && channel === 'instagram' ? instagram.INSTAGRAM_COMMENT_SCOPES : []
    const url = oauth.buildLoginUrl({
      appId: ctx.env.META_APP_ID,
      redirectUri: redirectUri(ctx),
      state: created.state,
      configId: ctx.env.META_PAGES_LOGIN_CONFIG_ID,
      scopes: [...scopes, ...forComments].filter(
        (scope) => ctx.env.PAGE_PORTFOLIOS || scope !== 'business_management',
      ),
      version: ctx.env.META_GRAPH_VERSION,
    })
    return { url }
  })

  app.get<{ Params: { id: string } }>(
    '/connections/pages/selections/:id',
    async (request, reply) => {
      const { id } = request.params
      const selection = isUuid(id) ? await readPageSelection(ctx, id) : null
      return selection ?? reply.code(404).send({ error: 'selection_not_found' })
    },
  )

  app.post<{ Params: { id: string } }>(
    '/connections/pages/selections/:id',
    async (request, reply) => {
      const { id } = request.params
      if (!isUuid(id)) return reply.code(404).send({ error: 'selection_not_found' })
      const parsed = choiceSchema.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' })
      const result = await connectSelectedPages(ctx, id, parsed.data.pageIds)
      if (result === 'selection_not_found') return reply.code(404).send({ error: result })
      if (result === 'invalid_page') return reply.code(400).send({ error: 'invalid_request' })
      if (result.connected.length === 0) {
        return reply.code(502).send({ error: 'subscription_failed', failed: result.failed })
      }
      return result
    },
  )
}

async function consumeNonce(ctx: AppContext, nonce: string, purpose: string): Promise<boolean> {
  const used = await ctx.sql`
    update oauth_nonces set used_at = now()
    where nonce = ${nonce} and account_id = ${ctx.accountId} and purpose = ${purpose}
      and used_at is null and expires_at > now()
    returning nonce`
  return used.length === 1
}

type CallbackError =
  PageLoginError | 'invalid_state' | 'state_already_used' | 'login_cancelled' | 'meta_error'

/** The OAuth callback. The browser arrives here from Facebook, so there is no API key. */
export async function oauthCallbackRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/oauth/pages/callback', async (request, reply) => {
    const query = request.query as Record<string, unknown>
    const back = (
      channel: string | null,
      outcome: { error: CallbackError } | { selectionId: string },
    ) => {
      const url = new URL(ctx.env.WEB_ORIGIN)
      if (channel) url.searchParams.set('channel', channel)
      if ('error' in outcome) url.searchParams.set('error', outcome.error)
      // Useless without the API key, so it can travel in a URL.
      else url.searchParams.set('selection', outcome.selectionId)
      return reply.redirect(url.toString(), 303)
    }

    const checked = await oauth.verifyState({
      state: typeof query.state === 'string' ? query.state : null,
      secret: ctx.env.OAUTH_STATE_SECRET,
      expectedBoundTo: ctx.accountId,
    })
    if (!checked.ok) return back(null, { error: 'invalid_state' })
    const channel = checked.purpose
    if (channel !== 'instagram' && channel !== 'messenger') {
      return back(null, { error: 'invalid_state' })
    }
    // Single use, even when the person cancelled: a state seen once is never accepted again.
    if (!(await consumeNonce(ctx, checked.nonce, channel))) {
      return back(channel, { error: 'state_already_used' })
    }
    if (typeof query.code !== 'string' || query.code === '') {
      return back(channel, { error: 'login_cancelled' })
    }

    try {
      const login = { code: query.code, redirectUri: redirectUri(ctx) }
      return back(channel, await startPageSelection(ctx, channel, login))
    } catch (error) {
      request.log.warn({ channel, err: error }, 'page login failed')
      return back(channel, { error: 'meta_error' })
    }
  })
}
