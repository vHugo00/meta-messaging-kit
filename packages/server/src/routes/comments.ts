import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { AppContext } from '../context.ts'
import { ComposeError } from '../outbox/compose.ts'
import { enqueuePrivateReply } from '../outbox/privateReply.ts'
import { isUuid } from '../security.ts'

const replySchema = z.object({ text: z.string().min(1).max(4096) })

export async function commentRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.post<{ Params: { id: string } }>('/comments/:id/private-reply', async (request, reply) => {
    if (!isUuid(request.params.id)) return reply.code(404).send({ error: 'comment_not_found' })
    const parsed = replySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' })
    try {
      const result = await enqueuePrivateReply(ctx, request.params.id, parsed.data.text)
      switch (result.outcome) {
        case 'queued':
          return reply.code(202).send({ ...result.message, replayed: false })
        case 'replayed':
          return reply.code(200).send({ ...result.message, replayed: true })
        case 'comment_not_found':
          return reply.code(404).send({ error: result.outcome })
        case 'already_replied':
        case 'connection_not_active':
          return reply.code(409).send({ error: result.outcome })
        case 'connection_blocked':
          return reply.code(409).send({ error: result.outcome, reason: result.reason })
        case 'refused':
          return reply.code(422).send({ error: result.reason })
      }
    } catch (error) {
      if (error instanceof ComposeError) return reply.code(400).send({ error: error.reason })
      throw error
    }
  })
}
