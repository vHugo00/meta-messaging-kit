import type { Channel, Party } from '@meta-messaging-kit/core'
import type { Tx } from './db.ts'

export interface ConversationInput {
  accountId: string
  connectionId: string
  channel: Channel
  contactId: string
  contactName?: string | null
  /** Set only for messages written by the customer: it is what opens the 24 hour window. */
  inboundAt?: Date | null
  at: Date
}

/** Creates or updates a conversation. Both timestamps only move forward: Meta delivers late. */
export async function upsertConversation(tx: Tx, input: ConversationInput): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into conversations
      (account_id, connection_id, channel, contact_external_id, contact_name,
       last_inbound_at, last_message_at)
    values
      (${input.accountId}, ${input.connectionId}, ${input.channel}, ${input.contactId},
       ${input.contactName ?? null}, ${input.inboundAt ?? null}, ${input.at})
    on conflict (connection_id, contact_external_id) do update set
      contact_name = coalesce(excluded.contact_name, conversations.contact_name),
      last_inbound_at = greatest(conversations.last_inbound_at, excluded.last_inbound_at),
      last_message_at = greatest(conversations.last_message_at, excluded.last_message_at)
    returning id`
  if (!row) throw new Error('conversation upsert returned nothing')
  return row.id
}

export function partyName(party: Party | null): string | null {
  return party?.name ?? party?.username ?? null
}
