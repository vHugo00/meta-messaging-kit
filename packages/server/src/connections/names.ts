import { type Channel, instagram, messenger } from '@meta-messaging-kit/core'
import { type AppContext, graphClient, tokenContext } from '../context.ts'
import { LIVE_STATUSES } from './state.ts'

const BATCH = 20
/** Waits after each failure. After the last one nobody asks again. */
const RETRY_MINUTES = [5, 60, 24 * 60, 7 * 24 * 60]

interface Nameless {
  id: string
  channel: Channel
  contact_external_id: string
  encrypted_token: string
  connection_id: string
}

/**
 * Finds out who is behind the ids of Instagram and Messenger. Apart from the webhooks on
 * purpose: Meta can be slow or refuse, and a message must not wait for a name. It refuses, for
 * example, everyone who is not a tester while the app is in development mode.
 */
export async function lookupNames(ctx: AppContext): Promise<number> {
  // The attempt is counted when it starts, so two processes do not ask for the same person.
  const people = await ctx.sql<Nameless[]>`
    update conversations v
    set name_attempts = v.name_attempts + 1,
        name_next_attempt_at = now()
          + (${RETRY_MINUTES}::int[])[v.name_attempts + 1] * interval '1 minute'
    from connections c
    where c.id = v.connection_id and v.id in (
      select p.id from conversations p join connections owner on owner.id = p.connection_id
      where p.account_id = ${ctx.accountId} and p.contact_name is null
        and p.channel <> 'whatsapp' and p.name_next_attempt_at <= now()
        and p.name_attempts < ${RETRY_MINUTES.length}
        and owner.status = any(${LIVE_STATUSES}::text[]) and owner.encrypted_token is not null
      order by p.name_next_attempt_at
      limit ${BATCH}
      for update of p skip locked
    )
    returning v.id, v.channel, v.contact_external_id, c.encrypted_token, c.id as connection_id`

  const found = await Promise.allSettled(
    people.map(async (person) => {
      const token = ctx.vault.decrypt(person.encrypted_token, tokenContext(person.connection_id))
      const pages = person.channel === 'instagram' ? instagram : messenger
      const profile = await pages.getUserProfile(
        graphClient(ctx, token),
        person.contact_external_id,
      )
      const name = profile?.name ?? profile?.username ?? null
      if (name === null) return false
      await ctx.sql`
        update conversations
        set contact_name = coalesce(contact_name, ${name}),
            contact_username = ${profile?.username ?? null}
        where id = ${person.id} and account_id = ${ctx.accountId}`
      return true
    }),
  )
  for (const result of found) {
    if (result.status === 'rejected') ctx.log.warn({ err: result.reason }, 'name lookup failed')
  }
  return found.filter((result) => result.status === 'fulfilled' && result.value).length
}
