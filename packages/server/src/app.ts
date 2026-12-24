import cors from '@fastify/cors'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import type { AppContext } from './context.ts'
import { commentRoutes } from './routes/comments.ts'
import { complianceRoutes } from './routes/compliance.ts'
import { connectionRoutes } from './routes/connections.ts'
import { messageRoutes } from './routes/messages.ts'
import { oauthCallbackRoutes, pageRoutes } from './routes/pages.ts'
import { webhookRoutes } from './routes/webhooks.ts'
import { bearerToken, safeEqual } from './security.ts'

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({ loggerInstance: ctx.log as FastifyBaseLogger, bodyLimit: 256 * 1024 })

  await app.register(cors, {
    origin: new URL(ctx.env.WEB_ORIGIN).origin,
    methods: ['GET', 'POST', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key'],
  })

  app.setErrorHandler((error, request, reply) => {
    const status = (error as { statusCode?: number }).statusCode
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'bad_request' })
    }
    request.log.error({ err: error }, 'request failed')
    return reply.code(500).send({ error: 'internal_error' })
  })

  // The default one logs and answers the whole URL. With an address typed wrong at Meta, that
  // is the verify token of the handshake or the OAuth code.
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }))

  app.get('/health', async () => ({ ok: true }))

  // Called by Meta or reached from a Facebook redirect: each has its own proof, no API key.
  await app.register((scope) => webhookRoutes(scope, ctx))
  await app.register((scope) => complianceRoutes(scope, ctx))
  await app.register((scope) => oauthCallbackRoutes(scope, ctx))

  await app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      const token = bearerToken(request.headers.authorization)
      if (token === null || !safeEqual(token, ctx.env.API_KEY)) {
        return reply.code(401).send({ error: 'unauthorized' })
      }
    })
    await connectionRoutes(scope, ctx)
    await pageRoutes(scope, ctx)
    await messageRoutes(scope, ctx)
    await commentRoutes(scope, ctx)
  })

  return app
}
