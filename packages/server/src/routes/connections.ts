import {
  type Channel,
  classifyMetaError,
  errors,
  GraphApiError,
  GraphNetworkError,
  messenger,
  whatsapp,
} from '@meta-messaging-kit/core'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { requestAppSyncs } from '../connections/appSync.ts'
import { checkConnection } from '../connections/check.ts'
import { refreshTokens } from '../connections/refresh.ts'
import { LIVE_STATUSES } from '../connections/state.ts'
import { listConnections, saveConnection } from '../connections/store.ts'
import { type AppContext, graphClient, metaCallOptions, tokenContext } from '../context.ts'
import { isUuid } from '../security.ts'

const graphId = z.string().regex(/^\d{1,32}$/)

const signupSchema = z.object({
  code: z.string().min(1).max(2048),
  wabaId: graphId,
  phoneNumberId: graphId.nullish(),
})

/** Meta's own text never goes to the browser: only a stable reason and a support label. */
function metaFailure(reply: FastifyReply, error: unknown, channel: Channel) {
  if (error instanceof GraphApiError || error instanceof GraphNetworkError) {
    const info = classifyMetaError(error, { channel })
    return reply.code(502).send({
      error: 'meta_error',
      reason: info.reason,
      // A sentence from the core catalogue, written by us. Never Meta's text.
      message: info.summary,
      label: errors.errorLabel(error),
    })
  }
  throw error
}

/** Routes behind the API key. */
export async function connectionRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/connections', async () => ({ connections: await listConnections(ctx) }))

  // Second half of WhatsApp Embedded Signup. The browser sends the code from FB.login and the
  // ids from the session info event; all of it is confirmed with Meta before being stored.
  app.post('/connections/whatsapp/embedded-signup', async (request, reply) => {
    const parsed = signupSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' })
    try {
      const result = await whatsapp.completeEmbeddedSignup({
        ...metaCallOptions(ctx),
        code: parsed.data.code,
        wabaId: parsed.data.wabaId,
        phoneNumberId: parsed.data.phoneNumberId,
      })
      const id = await saveConnection(ctx, {
        channel: 'whatsapp',
        externalAccountId: result.phoneNumberId,
        externalParentId: result.wabaId,
        displayName: result.verifiedName ?? result.displayPhoneNumber,
        accessToken: result.accessToken,
        tokenExpiresAt: result.tokenExpiresAt,
        authorizedByUserId: result.tokenInfo?.userId ?? null,
        tokenChecked: result.tokenInfo !== null,
        pin: result.pin,
        coexistence: result.coexistence
          ? { onboardedAt: result.onboardedAt === null ? null : new Date(result.onboardedAt) }
          : null,
      })
      if (result.coexistence) {
        // Only now: what Meta sends back is dropped while the connection is not stored. The
        // number is connected either way, and the worker asks again for what fails here.
        await requestAppSyncs(ctx, id).catch((error) =>
          request.log.error({ connectionId: id, err: error }, 'phone app sync failed'),
        )
      }
      return reply.code(201).send({
        id,
        channel: 'whatsapp',
        externalAccountId: result.phoneNumberId,
        displayName: result.verifiedName ?? result.displayPhoneNumber,
        coexistence: result.coexistence,
      })
    } catch (error) {
      if (error instanceof whatsapp.SignupError) {
        return reply.code(422).send({ error: error.reason })
      }
      // The core validates ids before they reach a URL path and throws TypeError.
      if (error instanceof TypeError) return reply.code(400).send({ error: 'invalid_request' })
      return metaFailure(reply, error, 'whatsapp')
    }
  })

  app.delete<{ Params: { id: string } }>('/connections/:id', async (request, reply) => {
    if (!isUuid(request.params.id)) return reply.code(404).send({ error: 'not_found' })
    const [connection] = await ctx.sql<
      {
        id: string
        channel: Channel
        external_account_id: string
        external_parent_id: string | null
        encrypted_token: string | null
      }[]
    >`
      select id, channel, external_account_id, external_parent_id, encrypted_token
      from connections where id = ${request.params.id} and account_id = ${ctx.accountId}`
    if (!connection) return reply.code(404).send({ error: 'not_found' })

    // Without this, Meta keeps delivering events for a connection that no longer exists.
    // It is best effort: a dead token must not keep someone from disconnecting.
    const asset =
      connection.channel === 'messenger'
        ? connection.external_account_id
        : connection.external_parent_id
    let unsubscribed = false
    if (connection.encrypted_token !== null && asset !== null) {
      const [shared] = await ctx.sql`
        select 1 from connections
        where account_id = ${ctx.accountId} and id <> ${connection.id}
          and status = any(${LIVE_STATUSES}::text[])
          and ((channel = 'whatsapp' and ${connection.channel} = 'whatsapp'
                and external_parent_id = ${asset})
            or (channel <> 'whatsapp' and ${connection.channel} <> 'whatsapp'
                and ${asset} in (external_account_id, external_parent_id)))
        limit 1`
      if (!shared) {
        try {
          const token = ctx.vault.decrypt(connection.encrypted_token, tokenContext(connection.id))
          const client = graphClient(ctx, token)
          if (connection.channel === 'whatsapp')
            await whatsapp.unsubscribeAppFromWaba(client, asset)
          else await messenger.unsubscribePageFromApp(client, asset)
          unsubscribed = true
        } catch (error) {
          request.log.warn({ connectionId: connection.id, err: error }, 'unsubscribe failed')
        }
      }
    }
    // Even over a login that ended meanwhile: the subscription removed above may be the one it
    // made, and a connection that looks active and receives nothing is worse than none.
    await ctx.sql`
      update connections
      set status = 'disconnected', status_reason = 'disconnected_by_owner',
          encrypted_token = null, encrypted_pin = null, updated_at = now()
      where id = ${connection.id} and account_id = ${ctx.accountId}`
    return { id: connection.id, status: 'disconnected', unsubscribed }
  })

  // For after someone fixed what blocked the connection: Meta never says that on its own.
  app.post<{ Params: { id: string } }>('/connections/:id/check', async (request, reply) => {
    const { id } = request.params
    if (!isUuid(id)) return reply.code(404).send({ error: 'not_found' })
    const result = await checkConnection(ctx, id)
    switch (result.outcome) {
      case 'not_found':
        return reply.code(404).send({ error: 'not_found' })
      case 'not_active':
        return reply.code(409).send({ error: 'connection_not_active' })
      case 'meta_failed':
        return metaFailure(reply, result.error, result.channel)
      case 'checked':
        return { id, status: result.status, statusReason: result.statusReason }
    }
  })

  app.post('/admin/tokens/refresh', async () => refreshTokens(ctx))
}
