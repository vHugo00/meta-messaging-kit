import type { FastifyInstance } from 'fastify'
import type { AppContext } from '../context.ts'
import { ComposeError, sendRequestSchema } from '../outbox/compose.ts'
import { enqueueMessage } from '../outbox/enqueue.ts'
import { isUuid } from '../security.ts'

const IDEMPOTENCY_KEY = /^[\x21-\x7e]{8,200}$/

export async function messageRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.post('/messages', async (request, reply) => {
    const key = request.headers['idempotency-key']
    if (typeof key !== 'string' || !IDEMPOTENCY_KEY.test(key)) {
      return reply.code(400).send({ error: 'idempotency_key_required' })
    }
    const parsed = sendRequestSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid_request',
        fields: parsed.error.issues.map((issue) => issue.path.join('.')),
      })
    }

    try {
      const result = await enqueueMessage(ctx, key, parsed.data)
      switch (result.outcome) {
        case 'queued':
          return reply.code(202).send({ ...result.parts[0], replayed: false, parts: result.parts })
        case 'replayed':
          return reply.code(200).send({ ...result.parts[0], replayed: true, parts: result.parts })
        case 'key_reused':
          return reply.code(409).send({ error: 'idempotency_key_reused' })
        case 'connection_not_found':
          return reply.code(404).send({ error: 'connection_not_found' })
        case 'connection_not_active':
          return reply.code(409).send({ error: 'connection_not_active' })
        case 'connection_blocked':
          return reply.code(409).send({ error: 'connection_blocked', reason: result.reason })
        case 'refused':
          return reply.code(422).send({ error: result.reason, alternative: result.alternative })
      }
    } catch (error) {
      if (error instanceof ComposeError) {
        const status = error.reason === 'not_supported' ? 422 : 400
        return reply.code(status).send({ error: error.reason })
      }
      throw error
    }
  })

  app.get<{ Params: { id: string } }>('/messages/:id', async (request, reply) => {
    if (!isUuid(request.params.id)) return reply.code(404).send({ error: 'not_found' })
    const [message] = await ctx.sql`
      select id, channel, direction, type, status, external_id as "externalId",
             error_code as "errorCode", error_reason as "errorReason",
             occurred_at as "occurredAt"
      from messages where id = ${request.params.id} and account_id = ${ctx.accountId}`
    if (!message) return reply.code(404).send({ error: 'not_found' })
    return message
  })
}
