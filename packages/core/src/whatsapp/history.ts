import type { DeliveryState, MessageBody, Party } from '../events.js'
import { arr, digits, isRecord, rec, str, toMillis } from '../internal/guards.js'
import { partyFromAddress, samePhoneLine } from './identity.js'
import { readBody, readContent } from './webhook.js'

export interface HistoryMessage {
  externalId: string
  direction: 'inbound' | 'outbound'
  /** When the message was sent, in milliseconds. */
  timestamp: number
  /** What Meta calls it. `media_placeholder` is a file that may come later, with the same id. */
  type: string
  /** `null` when there is no content to show: a placeholder, or a type this library ignores. */
  message: MessageBody | null
  /** How far a message of the business got. `null` when Meta does not say. */
  state: DeliveryState | null
}

export interface HistoryConversation {
  /** `null` when Meta does not say who it is, which happens to a file the business sent. */
  contact: Party | null
  messages: HistoryMessage[]
}

const STATES: Record<string, DeliveryState> = {
  PENDING: 'sent',
  SENT: 'sent',
  DELIVERED: 'delivered',
  READ: 'read',
  PLAYED: 'read',
  ERROR: 'failed',
}

function readHistoryMessage(raw: unknown, contact: Party | null): HistoryMessage | null {
  if (!isRecord(raw)) return null
  const externalId = str(raw.id)
  const type = str(raw.type)
  const timestamp = toMillis(raw.timestamp)
  if (externalId === null || type === null || timestamp === null) return null
  // `from` is left out when the person hides the phone number, never for the business.
  const from = digits(raw.from)
  const byContact =
    str(raw.from_user_id) !== null ||
    from === null ||
    (contact?.phone != null && samePhoneLine(from, contact.phone))
  const content = readContent(raw)
  return {
    externalId,
    direction: byContact ? 'inbound' : 'outbound',
    timestamp,
    type,
    message: content === null ? null : readBody(raw, content),
    state: STATES[str(rec(raw.history_context).status)?.toUpperCase() ?? ''] ?? null,
  }
}

/**
 * Coexistence: turns the `threads` of a `history` event into conversations. Nothing in here is
 * new: do not notify anyone, and do not count these messages as opening the 24 hour window.
 * Messages without id or time are left out, because they cannot be stored only once.
 */
export function readHistory(threads: readonly unknown[]): HistoryConversation[] {
  return threads.filter(isRecord).flatMap((thread) => {
    const context = rec(thread.context)
    const party = partyFromAddress(context.wa_id ?? thread.id, context.user_id)
    const contact = party && { ...party, username: str(context.username) }
    const messages = arr(thread.messages).flatMap((raw) => readHistoryMessage(raw, contact) ?? [])
    return messages.length === 0 ? [] : [{ contact, messages }]
  })
}
