import { sha256Hex } from './internal/bytes.js'

export type Channel = 'whatsapp' | 'instagram' | 'messenger'

export interface Party {
  /** Phone number, WhatsApp BSUID, Instagram scoped id or Page scoped id. */
  id: string
  /** Digits only. WhatsApp only, and `null` when the user hides the number behind a username. */
  phone: string | null
  /** WhatsApp business scoped user id (BSUID). Unique per business portfolio, never global. */
  userId: string | null
  username: string | null
  name: string | null
}

export interface MediaRef {
  /** WhatsApp media id, which lasts 7 days, or the id of a Messenger sticker. */
  id: string | null
  /**
   * The only reference on Instagram and Messenger. On WhatsApp it needs the token and lasts 5
   * minutes: ask for another one with `getMediaUrl`.
   */
  url: string | null
  mimeType: string | null
  sha256: string | null
  filename: string | null
}

export interface SharedContact {
  name: string | null
  phones: { phone: string | null; waId: string | null; type: string | null }[]
  emails: string[]
  organization: string | null
}

export type MessageContent =
  | { type: 'text'; text: string }
  | {
      type: 'image' | 'video' | 'audio' | 'document' | 'sticker'
      media: MediaRef
      caption: string | null
      /** Audio recorded as a voice note. */
      voice: boolean
      animated: boolean
    }
  | {
      type: 'location'
      latitude: number | null
      longitude: number | null
      name: string | null
      address: string | null
      url: string | null
    }
  | { type: 'contacts'; contacts: SharedContact[] }
  | {
      type: 'reply'
      source: 'button' | 'list' | 'template_button' | 'quick_reply' | 'flow'
      id: string | null
      title: string | null
      description: string | null
      /** Flow responses carry the submitted JSON here. */
      data: unknown
    }
  | {
      type: 'order'
      catalogId: string | null
      text: string | null
      items: {
        productId: string | null
        quantity: number | null
        price: number | null
        currency: string | null
      }[]
    }
  | { type: 'story_mention'; url: string | null }
  | { type: 'share'; url: string | null; title: string | null }
  | { type: 'template'; text: string | null; payload: unknown }

export interface ReplyTo {
  messageId: string | null
  /** Instagram: the message answers one of the account's stories. */
  story: { id: string | null; url: string | null } | null
}

export interface Referral {
  /** `ad`, `post`, `SHORTLINK`, `ADS`... as sent by Meta. */
  source: string | null
  sourceId: string | null
  sourceUrl: string | null
  type: string | null
  ref: string | null
  headline: string | null
  body: string | null
  mediaType: string | null
  mediaUrl: string | null
  thumbnailUrl: string | null
  /** Click id of Click to WhatsApp ads (`ctwa_clid`). */
  clickId: string | null
  adId: string | null
}

export interface MessageBody {
  content: MessageContent
  /** Extra attachments of the same message (Instagram and Messenger can send several). */
  moreContent: MessageContent[]
  replyTo: ReplyTo | null
  referral: Referral | null
  forwarded: boolean
}

export interface DeliveryError {
  code: number | null
  title: string | null
  message: string | null
  details: string | null
}

export type DeliveryState = 'sent' | 'delivered' | 'read' | 'failed'

interface EventBase<K extends string> {
  channel: Channel
  /**
   * The connected account the event belongs to. WhatsApp: phone number id, or the WABA id for
   * account level events. Instagram: Instagram account id. Messenger: Page id.
   */
  accountId: string | null
  /** `entry.id` of the webhook: WABA id, Page id or Instagram account id. */
  entryId: string | null
  /** Meta's id for the message this event is about (`wamid...` or `mid...`). */
  externalId: string | null
  from: Party | null
  /**
   * The customer, when `from` is the business: something it did outside this integration (phone
   * app, Page inbox, another app). `null` in whatever comes from the customer, so it is what
   * tells the two apart in an `unsupported` message.
   */
  to: Party | null
  /** Epoch milliseconds, taken from Meta (messages can arrive hours late). */
  timestamp: number | null
  kind: K
  /**
   * Stable key for idempotency. `null` when the payload has no stable id, or one too long for
   * the index of a database: never replace it with a clock value, or the same redelivery would
   * be stored twice.
   */
  dedupeKey: string | null
  raw: unknown
}

export interface MessageEvent extends EventBase<'message'> {
  message: MessageBody
}

/** A message sent by the business outside this integration (phone app, Page inbox, another app). */
export interface EchoEvent extends EventBase<'echo'> {
  message: MessageBody
}

export interface StatusEvent extends EventBase<'status'> {
  status: {
    state: DeliveryState
    /** As sent by Meta (`played` is reported as `read`). */
    rawState: string
    recipient: Party | null
    errors: DeliveryError[]
    conversationId: string | null
    conversationOrigin: string | null
    pricingCategory: string | null
    /** `regular` was charged, `free_customer_service` and `free_entry_point` were not. */
    pricingType: string | null
    /** Meta will stop sending it: go by the type and the category. */
    billable: boolean | null
    callbackData: string | null
  }
}

/** Instagram and Messenger: everything sent before `watermark` was read. */
export interface ReadEvent extends EventBase<'read'> {
  read: { watermark: number | null; messageId: string | null }
}

export interface DeliveryEvent extends EventBase<'delivery'> {
  delivery: { watermark: number | null; messageIds: string[] }
}

export interface ReactionEvent extends EventBase<'reaction'> {
  reaction: {
    messageId: string | null
    /** `null` when the reaction was removed. */
    emoji: string | null
    action: 'react' | 'unreact'
    /** Messenger and Instagram also send a name (`love`, `smile`...). */
    name: string | null
  }
}

export interface DeletedEvent extends EventBase<'deleted'> {
  deleted: { messageId: string | null }
}

export interface EditedEvent extends EventBase<'edited'> {
  edited: { messageId: string | null; text: string | null }
}

export interface PostbackEvent extends EventBase<'postback'> {
  postback: { title: string | null; payload: string | null; referral: Referral | null }
}

/** Someone commented on a post of the Page or of the Instagram account. Not a message yet. */
export interface CommentEvent extends EventBase<'comment'> {
  comment: {
    /** What a private reply answers. */
    id: string
    /** Only Messenger reports edits and removals. */
    action: 'added' | 'edited' | 'removed'
    /** On Facebook a first level comment has the post as its parent. */
    parentId: string | null
    /** The post, or the media on Instagram. */
    postId: string | null
    /** `null` in a removal, or when the comment has only a picture. */
    text: string | null
    /** Written by the Page or by the account itself: never answer it. */
    own: boolean
    /** Instagram Live. A private reply works only during the broadcast. */
    live: boolean
    adId: string | null
    /** Epoch milliseconds. Instagram does not send it, so it is the time of the webhook. */
    createdAt: number | null
  }
}

export interface ReferralEvent extends EventBase<'referral'> {
  referral: Referral
}

export interface IdentityPair {
  /** `null` when Meta does not tell it. */
  previous: string | null
  current: string
}

export interface IdentityChangeEvent extends EventBase<'identity_change'> {
  /**
   * A new phone number brings a new user id as well. A contact found by either one has to follow
   * both, or the next message looks like it came from a stranger.
   */
  change: {
    /** `null` when Meta cannot share the number. */
    phone: IdentityPair | null
    userId: IdentityPair | null
  }
}

export interface TemplateUpdateEvent extends EventBase<'template_update'> {
  template: {
    id: string | null
    name: string | null
    language: string | null
    update: 'status' | 'category' | 'quality'
    /** `APPROVED`, `REJECTED`, `PAUSED`, `DISABLED`, `PENDING`... */
    status: string | null
    reason: string | null
    previousCategory: string | null
    newCategory: string | null
    /** Nothing changed yet: Meta will move the template to this category on its own. */
    upcomingCategory: string | null
    /** When it will happen, in milliseconds. */
    upcomingAt: number | null
    previousQuality: string | null
    newQuality: string | null
  }
}

export interface AccountUpdateEvent extends EventBase<'account_update'> {
  account: {
    /** `PARTNER_REMOVED`, `PARTNER_APP_UNINSTALLED`, `ACCOUNT_OFFBOARDED`, `PARTNER_ADDED`... */
    event: string | null
    wabaId: string | null
    phoneNumber: string | null
    reason: string | null
    initiatedBy: string | null
  }
}

export interface PhoneNumberUpdateEvent extends EventBase<'phone_number_update'> {
  phoneNumber: {
    update: 'quality' | 'username' | 'name'
    displayPhoneNumber: string | null
    /** `FLAGGED`, `UNFLAGGED`, `UPGRADE`, `DOWNGRADE`... */
    event: string | null
    /** `TIER_2K`... A different vocabulary from the quality rating: keep them apart. */
    currentLimit: string | null
    username: string | null
    status: string | null
  }
}

export interface HistoryEvent extends EventBase<'history'> {
  history: {
    phase: number | null
    chunkOrder: number | null
    /** 100 when everything was sent. Media files may still follow. `null` in those. */
    progress: number | null
    /**
     * As Meta sends them: read them with `whatsapp.readHistory`. Media files arrive later, in
     * a webhook of another shape, and become one event each with a single message inside.
     */
    threads: unknown[]
    /** The business owner refused to share the chat history (error 2593109). */
    declined: boolean
    errorCode: number | null
  }
}

export interface ContactSyncEvent extends EventBase<'contact_sync'> {
  contacts: {
    action: string | null
    /** Digits only. `null` when the person hides the number behind a username. */
    phone: string | null
    userId: string | null
    username: string | null
    fullName: string | null
    firstName: string | null
    timestamp: number | null
  }[]
}

export interface UnsupportedEvent extends EventBase<'unsupported'> {
  unsupported: {
    /** What Meta said it was (`album`, `edit`, `revoke`, `poll`...) or the unknown type itself. */
    type: string | null
    /** `true` for envelopes that carry no content of their own and are safe to drop. */
    ignorable: boolean
    errors: DeliveryError[]
  }
}

export interface UnknownEvent extends EventBase<'unknown'> {
  unknown: { reason: string; field: string | null }
}

export type MessagingEvent =
  | MessageEvent
  | EchoEvent
  | StatusEvent
  | ReadEvent
  | DeliveryEvent
  | ReactionEvent
  | DeletedEvent
  | EditedEvent
  | PostbackEvent
  | CommentEvent
  | ReferralEvent
  | IdentityChangeEvent
  | TemplateUpdateEvent
  | AccountUpdateEvent
  | PhoneNumberUpdateEvent
  | HistoryEvent
  | ContactSyncEvent
  | UnsupportedEvent
  | UnknownEvent

export type MessagingEventKind = MessagingEvent['kind']

export type EventOfKind<K extends MessagingEventKind> = Extract<MessagingEvent, { kind: K }>

/**
 * One idempotency key for a whole webhook delivery. Meta redelivers batches and may reorder the
 * items, so the key comes from every event key, sorted. `null` when any event has no stable id.
 */
export async function batchDedupeKey(events: readonly MessagingEvent[]): Promise<string | null> {
  if (events.length === 0) return null
  const keys: string[] = []
  for (const event of events) {
    if (event.dedupeKey === null) return null
    keys.push(event.dedupeKey)
  }
  keys.sort()
  return sha256Hex(keys.join('\n'))
}

// A status may only move forward: `sent` and `delivered` arrive out of order within milliseconds.
const STATE_RANK: Record<DeliveryState, number> = { sent: 1, delivered: 2, read: 3, failed: 4 }

/**
 * Decides whether an incoming delivery state replaces the stored one. States only go up and
 * `failed` overrides everything, so a late `sent` never downgrades a `read`.
 */
export function shouldApplyState(
  current: DeliveryState | null | undefined,
  incoming: DeliveryState,
): boolean {
  if (!current) return true
  if (current === 'failed') return false
  return STATE_RANK[incoming] > STATE_RANK[current]
}
