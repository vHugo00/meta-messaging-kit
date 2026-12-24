import {
  type Channel,
  instagram,
  type MessagingEvent,
  messenger,
  verifySignature,
  verifySubscription,
  whatsapp,
} from '@meta-messaging-kit/core'
import type { FastifyInstance } from 'fastify'
import type { AppContext } from '../context.ts'
import { storeDelivery } from '../inbox/ingest.ts'

interface ChannelRoute {
  channel: Channel
  object: string
  verifyToken: string
  parse(body: unknown): MessagingEvent[]
}

const RETRY_AFTER_SECONDS = '5'

/**
 * One route per channel. GET answers the subscription challenge; POST verifies the signature
 * over the raw bytes, stores the events and only then answers 200. Nothing else happens here:
 * the worker does the processing.
 */
export async function webhookRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const routes: ChannelRoute[] = [
    {
      channel: 'whatsapp',
      object: 'whatsapp_business_account',
      verifyToken: ctx.env.WHATSAPP_VERIFY_TOKEN,
      parse: whatsapp.parseWebhook,
    },
    {
      channel: 'instagram',
      object: instagram.WEBHOOK_OBJECT,
      verifyToken: ctx.env.INSTAGRAM_VERIFY_TOKEN,
      parse: instagram.parseWebhook,
    },
    {
      channel: 'messenger',
      object: messenger.WEBHOOK_OBJECT,
      verifyToken: ctx.env.MESSENGER_VERIFY_TOKEN,
      parse: messenger.parseWebhook,
    },
  ]

  // Meta signs the bytes it sent. The body stays a Buffer so the HMAC sees exactly those
  // bytes; parsing to JSON happens after the signature is accepted.
  app.removeAllContentTypeParsers()
  app.addContentTypeParser(
    '*',
    { parseAs: 'buffer', bodyLimit: ctx.env.WEBHOOK_BODY_LIMIT_BYTES },
    (_request, body, done) => done(null, body),
  )

  for (const route of routes) {
    const path = `/webhooks/${route.channel}`

    app.get(path, async (request, reply) => {
      const check = await verifySubscription({
        query: request.query as Record<string, unknown>,
        verifyToken: route.verifyToken,
      })
      if (!check.ok) return reply.code(403).send()
      return reply.type('text/plain').send(check.challenge)
    })

    app.post(path, async (request, reply) => {
      const rawBody = request.body
      if (!Buffer.isBuffer(rawBody)) return reply.code(401).send()
      const header = request.headers['x-hub-signature-256']
      const check = await verifySignature({
        rawBody,
        signatureHeader: typeof header === 'string' ? header : null,
        appSecret: ctx.env.META_APP_SECRET,
      })
      // The same empty 401 for a missing, malformed or wrong signature.
      if (!check.valid) return reply.code(401).send()

      let body: unknown
      try {
        body = JSON.parse(rawBody.toString('utf8'))
      } catch {
        // Signed by Meta but unreadable: it was not stored, so it must not get a 200.
        request.log.error({ channel: route.channel }, 'signed webhook body is not JSON')
        return reply.code(503).header('retry-after', RETRY_AFTER_SECONDS).send()
      }
      if ((body as { object?: unknown } | null)?.object !== route.object) {
        return reply.code(200).send()
      }

      try {
        const result = await storeDelivery(ctx, route.channel, rawBody, route.parse(body))
        request.log.info({ channel: route.channel, ...result }, 'webhook stored')
      } catch (error) {
        // 200 means "received and stored". Without the row, Meta has to deliver again.
        request.log.error({ channel: route.channel, err: error }, 'webhook could not be stored')
        return reply.code(503).header('retry-after', RETRY_AFTER_SECONDS).send()
      }
      return reply.code(200).send()
    })
  }
}
