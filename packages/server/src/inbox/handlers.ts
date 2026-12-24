import { classifyMetaError, type MessagingEvent } from '@meta-messaging-kit/core'
import { storeComment } from '../comments.ts'
import { blockConnection, notActivatedSince } from '../connections/state.ts'
import type { AppContext } from '../context.ts'
import type { Tx } from '../db.ts'
import { partyName, upsertConversation } from '../messages.ts'
import type { Commit, Job } from '../queue/worker.ts'
import {
  applyChange,
  applyEarlyReceipts,
  applyReceipt,
  applyWatermark,
  eraseMessage,
  lockMessages,
  type MessageRef,
} from '../receipts.ts'
import { importHistory, storeContacts } from './history.ts'

// How Meta says that a customer took the integration away from a WhatsApp account. There is no
// callback for it: the token belongs to the business, not to the person who logged in.
const WHATSAPP_DISCONNECT_EVENTS = new Set([
  'PARTNER_REMOVED',
  'PARTNER_APP_UNINSTALLED',
  'ACCOUNT_OFFBOARDED',
  'ACCOUNT_DELETED',
])

function eventDate(event: MessagingEvent): Date {
  return new Date(event.timestamp ?? Date.now())
}

function messageRef(job: Job, externalId: string): MessageRef {
  return { accountId: job.accountId, channel: job.channel, externalId }
}

async function storeInbound(
  tx: Tx,
  job: Job,
  event: MessagingEvent,
  type: string,
  content: unknown,
): Promise<void> {
  if (event.from === null) return
  const at = eventDate(event)
  if (event.externalId !== null) await lockMessages(tx, job, [event.externalId])
  const conversationId = await upsertConversation(tx, {
    accountId: job.accountId,
    connectionId: job.connectionId,
    channel: job.channel,
    contactId: event.from.id,
    contactName: partyName(event.from),
    inboundAt: at,
    at,
  })
  // The notice of a message Meta could not deliver gives its place to the message, if it comes.
  await tx`
    insert into messages
      (account_id, connection_id, conversation_id, channel, direction, external_id, type,
       content, status, occurred_at)
    values
      (${job.accountId}, ${job.connectionId}, ${conversationId}, ${job.channel}, 'inbound',
       ${event.externalId}, ${type}, ${JSON.stringify(content)}::text::jsonb, 'received', ${at})
    on conflict (account_id, channel, external_id) where external_id is not null
    do update set type = excluded.type, content = excluded.content, updated_at = now()
    where messages.type = 'unsupported' and messages.deleted_at is null`
  if (event.externalId !== null) await applyEarlyReceipts(tx, messageRef(job, event.externalId))
}

/**
 * Sent by the business outside this server (phone app, Page inbox). When the send went through
 * the outbox the row already exists, and only Meta's own timestamp is taken. A notice gives its
 * place to the message here too.
 */
async function storeEcho(
  tx: Tx,
  job: Job,
  event: MessagingEvent,
  type: string,
  content: unknown,
): Promise<void> {
  if (event.to === null) return
  const at = eventDate(event)
  if (event.externalId !== null) await lockMessages(tx, job, [event.externalId])
  const conversationId = await upsertConversation(tx, {
    accountId: job.accountId,
    connectionId: job.connectionId,
    channel: job.channel,
    contactId: event.to.id,
    contactName: partyName(event.to),
    at,
  })
  await tx`
    insert into messages
      (account_id, connection_id, conversation_id, channel, direction, external_id, type,
       content, status, occurred_at)
    values
      (${job.accountId}, ${job.connectionId}, ${conversationId}, ${job.channel}, 'outbound',
       ${event.externalId}, ${type}, ${JSON.stringify(content)}::text::jsonb, 'sent', ${at})
    on conflict (account_id, channel, external_id) where external_id is not null
    do update set occurred_at = excluded.occurred_at,
      conversation_id = coalesce(messages.conversation_id, excluded.conversation_id),
      type = case when messages.type = 'unsupported' and messages.deleted_at is null
                  then excluded.type else messages.type end,
      content = case when messages.type = 'unsupported' and messages.deleted_at is null
                     then excluded.content else messages.content end
    where messages.direction = 'outbound'`
  if (event.externalId !== null) await applyEarlyReceipts(tx, messageRef(job, event.externalId))
}

/**
 * Turns one normalized event into rows. Every statement filters by the account of the job.
 * The kinds without a branch are stored in the inbox and finished as they are: that is the
 * place to plug in templates, phone number quality and so on.
 */
export async function handleInboxEvent(ctx: AppContext, job: Job): Promise<Commit> {
  const event = job.payload as MessagingEvent
  if (event.kind === 'history') return importHistory(ctx, job, event)
  return async (tx) => {
    switch (event.kind) {
      case 'message':
        await storeInbound(tx, job, event, event.message.content.type, event.message)
        return

      case 'postback':
        await storeInbound(tx, job, event, 'postback', {
          content: { type: 'postback', ...event.postback },
        })
        return

      case 'echo':
        await storeEcho(tx, job, event, event.message.content.type, event.message)
        return

      case 'unsupported': {
        // Somebody wrote, even if Meta does not say what: the window opens, and a person has to
        // know that there is something to read on the phone.
        const { ignorable, type: original, errors } = event.unsupported
        if (ignorable) return
        const store = event.to === null ? storeInbound : storeEcho
        await store(tx, job, event, 'unsupported', {
          content: { type: 'unsupported', original, errors },
        })
        return
      }

      case 'status': {
        if (event.externalId === null) return
        const errorCode = event.status.errors[0]?.code ?? null
        await lockMessages(tx, job, [event.externalId])
        await applyReceipt(tx, {
          ...messageRef(job, event.externalId),
          state: event.status.state,
          errorCode,
        })
        if (event.status.state === 'failed') {
          // Meta accepts a send and refuses it here, so a billing problem only shows up now.
          const refusal = classifyMetaError({ code: errorCode }, { channel: job.channel })
          if (refusal.action === 'suspend') {
            await blockConnection(tx, job, { reason: refusal.reason, at: eventDate(event) })
          }
        }
        return
      }

      // Instagram names the message that was read. Messenger sends a watermark: everything
      // before it was read.
      case 'read': {
        const { messageId, watermark } = event.read
        if (messageId !== null) {
          await lockMessages(tx, job, [messageId])
          await applyReceipt(tx, { ...messageRef(job, messageId), state: 'read' })
        } else if (watermark !== null && event.from !== null) {
          await applyWatermark(tx, {
            accountId: job.accountId,
            connectionId: job.connectionId,
            contactId: event.from.id,
            state: 'read',
            until: new Date(watermark),
          })
        }
        return
      }

      case 'delivery': {
        const { messageIds, watermark } = event.delivery
        await lockMessages(tx, job, messageIds)
        for (const externalId of messageIds) {
          await applyReceipt(tx, { ...messageRef(job, externalId), state: 'delivered' })
        }
        // The ids are optional in this webhook, the watermark is not.
        if (messageIds.length === 0 && watermark !== null && event.from !== null) {
          await applyWatermark(tx, {
            accountId: job.accountId,
            connectionId: job.connectionId,
            contactId: event.from.id,
            state: 'delivered',
            until: new Date(watermark),
          })
        }
        return
      }

      case 'reaction': {
        if (event.reaction.messageId === null) return
        await lockMessages(tx, job, [event.reaction.messageId])
        await applyChange(tx, {
          ...messageRef(job, event.reaction.messageId),
          connectionId: job.connectionId,
          kind: 'reaction',
          value: event.reaction.emoji,
          at: eventDate(event),
        })
        return
      }

      case 'edited': {
        const { messageId, text } = event.edited
        if (messageId === null || text === null) return
        await lockMessages(tx, job, [messageId])
        await applyChange(tx, {
          ...messageRef(job, messageId),
          connectionId: job.connectionId,
          kind: 'edited',
          value: text,
          at: eventDate(event),
        })
        return
      }

      case 'deleted': {
        if (event.deleted.messageId === null) return
        await lockMessages(tx, job, [event.deleted.messageId])
        await eraseMessage(tx, messageRef(job, event.deleted.messageId))
        return
      }

      case 'comment':
        await storeComment(tx, job, event)
        return

      case 'contact_sync':
        await storeContacts(tx, job, event)
        return

      case 'account_update': {
        if (!WHATSAPP_DISCONNECT_EVENTS.has(event.account.event ?? '')) return
        const wabaId = event.account.wabaId ?? event.accountId
        if (wabaId === null) return
        await tx`
          update connections
          set status = 'disconnected', status_reason = ${event.account.event},
              encrypted_token = null, encrypted_pin = null, updated_at = now()
          where account_id = ${job.accountId} and channel = 'whatsapp'
            and external_parent_id = ${wabaId} and ${notActivatedSince(tx, eventDate(event))}`
        return
      }

      default:
        return
    }
  }
}
