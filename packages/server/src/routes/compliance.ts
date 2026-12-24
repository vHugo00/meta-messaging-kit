import { compliance } from '@meta-messaging-kit/core'
import type { FastifyInstance } from 'fastify'
import { notActivatedSince } from '../connections/state.ts'
import type { AppContext } from '../context.ts'
import { retryOnDeadlock } from '../db.ts'

const CODE = /^[A-Za-z0-9_-]{6,128}$/

/**
 * Callbacks Meta calls on its own, so there is no API key: the `signed_request` is the
 * credential. Without verifying it, anyone could disconnect or erase a customer.
 */
export async function complianceRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string', bodyLimit: 64 * 1024 },
    (_request, body, done) => done(null, body),
  )

  async function requestFrom(
    body: unknown,
  ): Promise<{ userId: string; issuedAt: number | null } | null> {
    const form =
      typeof body === 'string' || (typeof body === 'object' && body !== null)
        ? (body as string | Record<string, unknown>)
        : ''
    const parsed = await compliance.parseSignedRequest({
      signedRequest: compliance.signedRequestFromForm(form),
      appSecret: ctx.env.META_APP_SECRET,
    })
    if (!parsed.ok || parsed.payload.userId === null) return null
    return { userId: parsed.payload.userId, issuedAt: parsed.payload.issuedAt }
  }

  // Someone removed the app in their Facebook settings. The token is already dead at Meta;
  // this makes the connection stop showing as connected and drops the stored token.
  app.post('/compliance/deauthorize', async (request, reply) => {
    const removal = await requestFrom(request.body)
    if (removal === null) return reply.code(400).send({ error: 'invalid_signed_request' })
    // It can arrive after the same person logged in again, and says nothing about that login.
    // Meta gives the time in whole seconds: within the same second the removal wins.
    const at = new Date(removal.issuedAt === null ? Date.now() : removal.issuedAt + 999)
    await ctx.sql`
      delete from page_selections
      where account_id = ${ctx.accountId} and authorized_by_user_id = ${removal.userId}
        and date_trunc('milliseconds', created_at) <= ${at}`
    const revoked = await ctx.sql`
      update connections
      set status = 'revoked', status_reason = 'deauthorized', encrypted_token = null,
          encrypted_pin = null, updated_at = now()
      where account_id = ${ctx.accountId} and authorized_by_user_id = ${removal.userId}
        and ${notActivatedSince(ctx.sql, at)}
      returning id`
    request.log.info({ revoked: revoked.length }, 'deauthorize callback')
    return { revoked: revoked.length }
  })

  // The person who logged in asked Facebook to delete their data. Their connections go away
  // with everything that hangs from them: conversations, messages and queued events.
  app.post('/compliance/data-deletion', async (request, reply) => {
    const deletion = await requestFrom(request.body)
    if (deletion === null) return reply.code(400).send({ error: 'invalid_signed_request' })
    const confirmationCode = compliance.generateConfirmationCode()
    // The delete cascades over rows that workers may be holding in another order.
    const deleted = await retryOnDeadlock(() =>
      ctx.sql.begin(async (tx) => {
        await tx`
          delete from page_selections
          where account_id = ${ctx.accountId} and authorized_by_user_id = ${deletion.userId}`
        const connections = await tx<{ id: string }[]>`
          delete from connections
          where account_id = ${ctx.accountId} and authorized_by_user_id = ${deletion.userId}
          returning id`
        for (const { id } of connections) {
          await tx`
            delete from queue_lanes
            where account_id = ${ctx.accountId}
              and (lane_key = ${`a:${id}`} or starts_with(lane_key, ${`c:${id}:`}))`
        }
        // The request row keeps no trace of who asked: only the code, the state and a count.
        await tx`
          insert into deletion_requests
            (confirmation_code, account_id, status, connections_deleted, completed_at)
          values
            (${confirmationCode}, ${ctx.accountId}, 'completed', ${connections.length}, now())`
        return connections.length
      }),
    )
    request.log.info({ deleted }, 'data deletion callback')
    return compliance.buildDataDeletionResponse({
      statusUrl: new URL(
        `/compliance/data-deletion/${confirmationCode}`,
        ctx.env.PUBLIC_URL,
      ).toString(),
      confirmationCode,
    })
  })

  // The status page Meta shows to the person. Public and free of personal data.
  app.get<{ Params: { code: string } }>(
    '/compliance/data-deletion/:code',
    async (request, reply) => {
      if (!CODE.test(request.params.code)) return reply.code(404).send({ error: 'not_found' })
      const [row] = await ctx.sql<
        { status: string; requested_at: Date; completed_at: Date | null }[]
      >`
        select status, requested_at, completed_at from deletion_requests
        where confirmation_code = ${request.params.code} and account_id = ${ctx.accountId}`
      if (!row) return reply.code(404).send({ error: 'not_found' })
      return {
        confirmationCode: request.params.code,
        status: row.status,
        requestedAt: row.requested_at,
        completedAt: row.completed_at,
      }
    },
  )
}
