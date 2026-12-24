import type {
  DeletedEvent,
  DeliveryError,
  DeliveryState,
  EditedEvent,
  IdentityPair,
  MediaRef,
  MessageBody,
  MessageContent,
  MessagingEvent,
  Party,
  Referral,
  SharedContact,
  UnknownEvent,
  UnsupportedEvent,
} from '../events.js'
import {
  arr,
  digits,
  isRecord,
  type Json,
  num,
  rec,
  str,
  text,
  toMillis,
} from '../internal/guards.js'
import { partyFromAddress, resolveSender, samePhoneLine } from './identity.js'

const CHANNEL = 'whatsapp' as const

interface Envelope {
  accountId: string | null
  entryId: string | null
  /** `entry.time`, used when the item has no timestamp of its own. */
  entryTime: number | null
}

function base(env: Envelope, raw: unknown) {
  return {
    channel: CHANNEL,
    accountId: env.accountId,
    entryId: env.entryId,
    externalId: null as string | null,
    from: null as Party | null,
    to: null as Party | null,
    timestamp: env.entryTime,
    dedupeKey: null as string | null,
    raw,
  }
}

function unknown(env: Envelope, raw: unknown, reason: string, field: string | null): UnknownEvent {
  return { ...base(env, raw), kind: 'unknown', unknown: { reason, field } }
}

function readErrors(value: unknown): DeliveryError[] {
  return arr(value)
    .filter(isRecord)
    .map((error) => ({
      code: num(error.code),
      title: str(error.title),
      message: str(error.message),
      details: str(rec(error.error_data).details),
    }))
}

function mediaRef(media: Json): MediaRef {
  return {
    id: str(media.id),
    url: str(media.url),
    mimeType: str(media.mime_type),
    sha256: str(media.sha256),
    filename: str(media.filename),
  }
}

function readContacts(value: unknown): SharedContact[] {
  return arr(value)
    .filter(isRecord)
    .map((contact) => ({
      name: str(rec(contact.name).formatted_name) ?? str(rec(contact.name).first_name),
      // `wa_id` is digits only and can open a chat; `phone` is as the person typed it.
      phones: arr(contact.phones)
        .filter(isRecord)
        .map((phone) => ({
          phone: str(phone.phone),
          waId: digits(phone.wa_id),
          type: str(phone.type),
        })),
      emails: arr(contact.emails).flatMap((email) => str(rec(email).email) ?? []),
      organization: str(rec(contact.org).company),
    }))
}

function readReferral(value: unknown): Referral | null {
  if (!isRecord(value)) return null
  return {
    source: str(value.source_type),
    sourceId: str(value.source_id),
    sourceUrl: str(value.source_url),
    type: str(value.source_type),
    ref: str(value.ref),
    headline: str(value.headline),
    body: str(value.body),
    mediaType: str(value.media_type),
    mediaUrl: str(value.image_url) ?? str(value.video_url),
    thumbnailUrl: str(value.thumbnail_url),
    clickId: str(value.ctwa_clid),
    adId: str(value.source_type) === 'ad' ? str(value.source_id) : null,
  }
}

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker'])

/** `null` when the type is not one this library knows. */
export function readContent(message: Json): MessageContent | null {
  const type = str(message.type)
  if (type === null) return null
  const part = rec(message[type])
  if (type === 'text') return { type: 'text', text: text(part.body) ?? '' }
  if (MEDIA_TYPES.has(type)) {
    return {
      type: type as 'image' | 'video' | 'audio' | 'document' | 'sticker',
      media: mediaRef(part),
      caption: text(part.caption),
      voice: part.voice === true,
      animated: part.animated === true,
    }
  }
  if (type === 'location') {
    return {
      type: 'location',
      latitude: num(part.latitude),
      longitude: num(part.longitude),
      name: str(part.name),
      address: str(part.address),
      url: str(part.url),
    }
  }
  if (type === 'contacts') return { type: 'contacts', contacts: readContacts(message.contacts) }
  if (type === 'button') {
    return {
      type: 'reply',
      source: 'template_button',
      id: str(part.payload),
      title: str(part.text),
      description: null,
      data: null,
    }
  }
  if (type === 'interactive') {
    const kind = str(part.type)
    const reply = rec(kind === null ? null : part[kind])
    // The "Stop promotions" button Meta adds to marketing templates also arrives as button_reply.
    if (kind === 'button_reply' || kind === 'list_reply') {
      return {
        type: 'reply',
        source: kind === 'button_reply' ? 'button' : 'list',
        id: str(reply.id),
        title: str(reply.title),
        description: str(reply.description),
        data: null,
      }
    }
    if (kind === 'nfm_reply') {
      let data: unknown = reply.response_json ?? null
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data)
        } catch {
          // Keep the string when Meta sends something that is not JSON.
        }
      }
      return {
        type: 'reply',
        source: 'flow',
        id: str(reply.name),
        title: str(reply.body),
        description: null,
        data,
      }
    }
    return null
  }
  if (type === 'order') {
    return {
      type: 'order',
      catalogId: str(part.catalog_id),
      text: text(part.text),
      items: arr(part.product_items)
        .filter(isRecord)
        .map((item) => ({
          productId: str(item.product_retailer_id),
          quantity: num(item.quantity),
          price: num(item.item_price),
          currency: str(item.currency),
        })),
    }
  }
  return null
}

export function readBody(message: Json, content: MessageContent): MessageBody {
  const context = rec(message.context)
  const replyId = str(context.id)
  return {
    content,
    moreContent: [],
    replyTo: replyId === null ? null : { messageId: replyId, story: null },
    referral: readReferral(message.referral),
    forwarded: context.forwarded === true || context.frequently_forwarded === true,
  }
}

/**
 * Edits and deletions, which quote the message they are about. Meta sends them only for numbers
 * in coexistence; the others get an empty `unsupported` envelope.
 */
function readRevision(
  message: Json,
): Pick<EditedEvent, 'kind' | 'edited'> | Pick<DeletedEvent, 'kind' | 'deleted'> | null {
  const type = str(message.type)
  if (type === 'edit') {
    const edit = rec(message.edit)
    const updated = rec(edit.message ?? message.message)
    const part = rec(updated[str(updated.type) ?? 'text'])
    return {
      kind: 'edited',
      edited: {
        messageId: str(edit.original_message_id) ?? str(message.original_message_id),
        text: text(part.body) ?? text(part.caption) ?? text(rec(message.text).body),
      },
    }
  }
  if (type === 'revoke') {
    return {
      kind: 'deleted',
      deleted: {
        messageId:
          str(rec(message.revoke).original_message_id) ??
          str(message.original_message_id) ??
          str(message.id),
      },
    }
  }
  return null
}

const IDENTITY_CHANGE_TYPES = new Set([
  'user_changed_number',
  'customer_changed_number',
  'user_changed_user_id',
])
// Envelopes Meta sends as "unsupported" that carry nothing: the photos of an album arrive
// afterwards as normal messages, and edits and deletions have no content to show.
const IGNORABLE_UNSUPPORTED = new Set(['album', 'edit', 'revoke'])

function readUnsupported(message: Json): UnsupportedEvent['unsupported'] {
  const type = str(message.type)
  const declared = type === 'unsupported' ? str(rec(message.unsupported).type) : null
  return {
    type: type === 'unsupported' ? declared : type,
    ignorable: declared !== null && IGNORABLE_UNSUPPORTED.has(declared),
    errors: readErrors(message.errors),
  }
}

function identityPair(
  previous: string | null | undefined,
  current: string | null | undefined,
): IdentityPair | null {
  return current == null || current === previous ? null : { previous: previous ?? null, current }
}

function parseSystemMessage(env: Envelope, message: Json, sender: Party | null): MessagingEvent {
  const system = rec(message.system)
  const type = str(system.type)
  const id = str(message.id)
  const common = {
    ...base(env, message),
    externalId: id,
    from: sender,
    timestamp: toMillis(message.timestamp) ?? env.entryTime,
  }
  if (type !== null && IDENTITY_CHANGE_TYPES.has(type)) {
    // `from` is the OLD number and `system.wa_id` the new one. Treated as a normal message it
    // would create a duplicate contact.
    const before = partyFromAddress(message.from ?? system.customer, system.previous_user_id)
    const after = partyFromAddress(system.wa_id, system.user_id)
    const phone = identityPair(before?.phone, after?.phone)
    const userId = identityPair(before?.userId, after?.userId)
    if (phone !== null || userId !== null) {
      return {
        ...common,
        kind: 'identity_change',
        dedupeKey: id === null ? null : `whatsapp:identity:${id}`,
        change: { phone, userId },
      }
    }
  }
  return {
    ...common,
    kind: 'unknown',
    dedupeKey: id === null ? null : `whatsapp:system:${id}`,
    unknown: { reason: 'unhandled_system_message', field: 'messages' },
  }
}

function parseMessage(env: Envelope, rawMessage: unknown, contacts: unknown): MessagingEvent {
  if (!isRecord(rawMessage)) return unknown(env, rawMessage, 'malformed_message', 'messages')
  const message = rawMessage
  const id = str(message.id)
  const type = str(message.type)
  const sender = resolveSender(message, contacts)
  if (type === 'system') return parseSystemMessage(env, message, sender)

  const common = {
    ...base(env, message),
    externalId: id,
    from: sender,
    // Meta's own timestamp: deliveries can be hours late, so arrival time is not the send time.
    timestamp: toMillis(message.timestamp) ?? env.entryTime,
  }

  const revision = readRevision(message)
  if (revision !== null) {
    // The type is part of the key: if an edit repeats the id of the original, it is another fact.
    return {
      ...common,
      ...revision,
      dedupeKey: id === null ? null : `whatsapp:message:${id}:${type}`,
    }
  }
  if (type === 'reaction') {
    const reaction = rec(message.reaction)
    const emoji = text(reaction.emoji)
    const target = str(reaction.message_id)
    return {
      ...common,
      kind: 'reaction',
      dedupeKey: id === null ? null : `whatsapp:reaction:${id}`,
      // A removed reaction arrives with an empty emoji.
      reaction: {
        messageId: target,
        emoji,
        action: emoji === null ? 'unreact' : 'react',
        name: null,
      },
    }
  }

  const content = readContent(message)
  if (content === null) {
    return {
      ...common,
      kind: 'unsupported',
      // A key of its own: Meta may still deliver the message itself, with the same id.
      dedupeKey: id === null ? null : `whatsapp:unsupported:${id}`,
      unsupported: readUnsupported(message),
    }
  }
  return {
    ...common,
    kind: 'message',
    dedupeKey: id === null ? null : `whatsapp:message:${id}`,
    message: readBody(message, content),
  }
}

// `played` exists since voice notes report playback. Anything else unknown is not a state.
const STATE_MAP: Record<string, DeliveryState> = {
  sent: 'sent',
  delivered: 'delivered',
  read: 'read',
  played: 'read',
  failed: 'failed',
}

function parseStatus(env: Envelope, rawStatus: unknown): MessagingEvent {
  if (!isRecord(rawStatus)) return unknown(env, rawStatus, 'malformed_status', 'messages')
  const id = str(rawStatus.id)
  const rawState = str(rawStatus.status)
  const state = rawState === null ? undefined : STATE_MAP[rawState]
  const timestamp = toMillis(rawStatus.timestamp) ?? env.entryTime
  if (state === undefined || rawState === null) {
    return { ...unknown(env, rawStatus, 'unknown_status', 'messages'), externalId: id, timestamp }
  }
  const conversation = rec(rawStatus.conversation)
  const pricing = rec(rawStatus.pricing)
  return {
    ...base(env, rawStatus),
    kind: 'status',
    externalId: id,
    timestamp,
    // The state is part of the key: sent, delivered and read of one message are three facts.
    dedupeKey: id === null ? null : `whatsapp:status:${id}:${rawState}`,
    status: {
      state,
      rawState,
      recipient: partyFromAddress(rawStatus.recipient_id, rawStatus.recipient_user_id),
      // The refusal reason only exists here, after the send was accepted. Persist it.
      errors: readErrors(rawStatus.errors),
      conversationId: str(conversation.id),
      conversationOrigin: str(rec(conversation.origin).type),
      pricingCategory: str(pricing.category),
      pricingType: str(pricing.type),
      billable: typeof pricing.billable === 'boolean' ? pricing.billable : null,
      callbackData: str(rawStatus.biz_opaque_callback_data),
    },
  }
}

function parseMessagesField(env: Envelope, value: Json): MessagingEvent[] {
  const events: MessagingEvent[] = []
  // One `value` can carry messages AND statuses. Routing by "has messages?" drops the statuses.
  for (const message of arr(value.messages)) events.push(parseMessage(env, message, value.contacts))
  for (const status of arr(value.statuses)) events.push(parseStatus(env, status))
  if (events.length === 0) {
    events.push(
      unknown(
        env,
        value,
        arr(value.errors).length > 0 ? 'account_error' : 'empty_change',
        'messages',
      ),
    )
  }
  return events
}

// Documented shape. Coexistence payloads have not been checked against live traffic yet.
function parseEcho(env: Envelope, rawEcho: unknown): MessagingEvent {
  if (!isRecord(rawEcho)) return unknown(env, rawEcho, 'malformed_echo', 'smb_message_echoes')
  const id = str(rawEcho.id)
  const type = str(rawEcho.type)
  const common = {
    ...base(env, rawEcho),
    externalId: id,
    from: partyFromAddress(rawEcho.from),
    to: partyFromAddress(rawEcho.to, rawEcho.to_user_id),
    timestamp: toMillis(rawEcho.timestamp) ?? env.entryTime,
  }
  const revision = readRevision(rawEcho)
  if (revision !== null) {
    return {
      ...common,
      ...revision,
      dedupeKey: id === null ? null : `whatsapp:echo:${id}:${type}`,
    }
  }
  if (type === 'reaction') {
    const reaction = rec(rawEcho.reaction)
    const emoji = text(reaction.emoji)
    return {
      ...common,
      kind: 'reaction',
      dedupeKey: id === null ? null : `whatsapp:echo:${id}:reaction`,
      reaction: {
        messageId: str(reaction.message_id),
        emoji,
        action: emoji === null ? 'unreact' : 'react',
        name: null,
      },
    }
  }
  if (common.to === null) {
    return unknown(env, rawEcho, 'echo_without_recipient', 'smb_message_echoes')
  }
  const content = readContent(rawEcho)
  if (content === null) {
    return {
      ...common,
      kind: 'unsupported',
      dedupeKey: id === null ? null : `whatsapp:echo:${id}:${type ?? 'unknown'}`,
      unsupported: readUnsupported(rawEcho),
    }
  }
  return {
    ...common,
    kind: 'echo',
    dedupeKey: id === null ? null : `whatsapp:echo:${id}:${type}`,
    message: readBody(rawEcho, content),
  }
}

function parseTemplateUpdate(env: Envelope, field: string, value: Json): MessagingEvent {
  const id = str(value.message_template_id)
  const update =
    field === 'message_template_status_update'
      ? 'status'
      : field === 'template_category_update'
        ? 'category'
        : 'quality'
  const status = update === 'status' ? str(value.event) : null
  // Meta answers reason "NONE" for approved templates.
  const reason = str(value.reason)
  // In a notice of what is about to change, `new_category` is the category the template still has.
  const upcoming = update === 'category' ? str(value.correct_category) : null
  const newCategory = update === 'category' && upcoming === null ? str(value.new_category) : null
  const next =
    update === 'category'
      ? (upcoming ?? newCategory)
      : update === 'quality'
        ? str(value.new_quality_score)
        : status
  return {
    ...base(env, value),
    kind: 'template_update',
    // These callbacks have no id of their own; template, change and envelope time identify one.
    dedupeKey:
      id === null || env.entryTime === null
        ? null
        : `whatsapp:template:${id}:${update}:${next ?? ''}:${env.entryTime}`,
    template: {
      id,
      name: str(value.message_template_name),
      language: str(value.message_template_language),
      update,
      status,
      reason: reason === null || reason.toUpperCase() === 'NONE' ? null : reason,
      previousCategory: update === 'category' ? str(value.previous_category) : null,
      newCategory,
      upcomingCategory: upcoming,
      upcomingAt: upcoming === null ? null : toMillis(value.category_update_timestamp),
      previousQuality: update === 'quality' ? str(value.previous_quality_score) : null,
      newQuality: update === 'quality' ? str(value.new_quality_score) : null,
    },
  }
}

function parseAccountUpdate(env: Envelope, value: Json): MessagingEvent {
  const info = rec(value.waba_info)
  const disconnection = rec(value.disconnection_info)
  const event = str(value.event)
  // The docs show two shapes: the WABA id inside `waba_info` or at the root, and the phone in
  // either place. `entry.id` is not always the WABA, so it is only a fallback.
  const wabaId = str(info.waba_id) ?? str(value.waba_id)
  const phoneNumber = digits(value.phone_number) ?? digits(info.phone_number)
  return {
    ...base(env, value),
    kind: 'account_update',
    accountId: wabaId ?? env.entryId,
    dedupeKey:
      event === null || env.entryTime === null
        ? null
        : `whatsapp:account:${event}:${wabaId ?? env.entryId ?? '-'}:${phoneNumber ?? '-'}:${env.entryTime}`,
    account: {
      event,
      wabaId,
      phoneNumber,
      reason: str(disconnection.reason) ?? str(rec(value.ban_info).waba_ban_state),
      initiatedBy: str(disconnection.initiated_by),
    },
  }
}

function parsePhoneNumberUpdate(env: Envelope, field: string, value: Json): MessagingEvent {
  const update =
    field === 'phone_number_quality_update'
      ? 'quality'
      : field === 'phone_number_name_update'
        ? 'name'
        : 'username'
  const displayPhoneNumber = digits(value.display_phone_number)
  const event = str(value.event) ?? str(value.decision)
  const status = str(value.status)
  return {
    ...base(env, value),
    kind: 'phone_number_update',
    // These callbacks bring no phone_number_id, only the display number: match it by digits.
    dedupeKey:
      displayPhoneNumber === null || env.entryTime === null
        ? null
        : `whatsapp:number:${update}:${displayPhoneNumber}:${event ?? status ?? ''}:${env.entryTime}`,
    phoneNumber: {
      update,
      displayPhoneNumber,
      event,
      currentLimit: str(value.max_daily_conversations_per_business) ?? str(value.current_limit),
      username: status === 'deleted' ? null : str(value.username),
      status,
    },
  }
}

function historyMedia(env: Envelope, message: unknown, context: Json): MessagingEvent {
  const id = str(rec(message).id)
  return {
    ...base(env, message),
    // The time stays the one of the delivery, as in the chunks: by the time of the message, a
    // queue would take the file before the placeholder it fills.
    kind: 'history',
    externalId: id,
    dedupeKey: id === null ? null : `whatsapp:history_media:${id}`,
    history: {
      phase: null,
      chunkOrder: null,
      progress: null,
      threads: [{ context, messages: [message] }],
      declined: false,
      errorCode: null,
    },
  }
}

function parseHistory(env: Envelope, value: Json): MessagingEvent[] {
  const events: MessagingEvent[] = []
  for (const chunk of arr(value.history)) {
    const meta = rec(rec(chunk).metadata)
    const errors = arr(rec(chunk).errors)
    const errorCode = num(rec(errors[0]).code)
    const threads = arr(rec(chunk).threads)
    const phase = num(meta.phase)
    const chunkOrder = num(meta.chunk_order)
    const progress = num(meta.progress)
    const ids: string[] = []
    for (const thread of threads) {
      for (const message of arr(rec(thread).messages)) {
        const id = str(rec(message).id)
        if (id !== null) ids.push(id)
      }
    }
    ids.sort()
    let dedupeKey: string | null = null
    if (errorCode !== null && phase === null) {
      dedupeKey =
        env.entryTime === null
          ? null
          : `whatsapp:history:${env.accountId}:error:${errorCode}:${env.entryTime}`
    } else if (ids.length > 0) {
      // Message ids are part of the key: onboarding the number again restarts phases and orders.
      dedupeKey = `whatsapp:history:${env.accountId}:${phase}:${chunkOrder}:${progress}:${ids.length}:${ids[0]}:${ids[ids.length - 1]}`
    }
    events.push({
      ...base(env, chunk),
      kind: 'history',
      dedupeKey,
      history: { phase, chunkOrder, progress, threads, declined: errorCode === 2593109, errorCode },
    })
  }
  // The files of `media_placeholder` messages: same field, but no phase and no threads.
  const business = digits(rec(value.metadata).display_phone_number)
  for (const message of arr(value.messages)) {
    const { from, from_user_id: userId } = rec(message)
    const phone = digits(from)
    const byBusiness =
      str(userId) === null && phone !== null && business !== null && samePhoneLine(phone, business)
    events.push(historyMedia(env, message, byBusiness ? {} : { wa_id: from, user_id: userId }))
  }
  for (const echo of arr(value.message_echoes)) {
    const { to, to_user_id: userId } = rec(echo)
    events.push(historyMedia(env, echo, { wa_id: to, user_id: userId }))
  }
  if (events.length === 0) events.push(unknown(env, value, 'empty_change', 'history'))
  return events
}

const MAX_KEY_LENGTH = 500

function parseContactSync(env: Envelope, value: Json): MessagingEvent {
  const contacts = arr(value.state_sync)
    .filter(isRecord)
    .map((item) => {
      const contact = rec(item.contact)
      const party = partyFromAddress(contact.phone_number, contact.user_id)
      return {
        action: str(item.action),
        phone: party?.phone ?? null,
        userId: party?.userId ?? null,
        username: str(contact.username),
        fullName: str(contact.full_name),
        firstName: str(contact.first_name),
        timestamp: toMillis(rec(item.metadata).timestamp),
      }
    })
  if (contacts.length === 0) return unknown(env, value, 'empty_change', 'smb_app_state_sync')
  const keys = contacts
    .map((c) => `${c.userId ?? c.phone ?? ''}:${c.action ?? ''}:${c.timestamp ?? ''}`)
    .sort()
  const key = `whatsapp:contacts:${env.accountId}:${keys.join(',')}`
  return {
    ...base(env, value),
    kind: 'contact_sync',
    // Hundreds of contacts do not fit in a database index, and naming only some of them would
    // take one batch for another.
    dedupeKey: key.length > MAX_KEY_LENGTH ? null : key,
    contacts,
  }
}

const TEMPLATE_FIELDS = new Set([
  'message_template_status_update',
  'template_category_update',
  'message_template_quality_update',
])
const PHONE_NUMBER_FIELDS = new Set([
  'phone_number_quality_update',
  'phone_number_name_update',
  'business_username_updates',
])

function parseChange(
  entryId: string | null,
  entryTime: number | null,
  change: Json,
): MessagingEvent[] {
  const field = str(change.field)
  const value = rec(change.value)
  const env: Envelope = {
    accountId: str(rec(value.metadata).phone_number_id) ?? entryId,
    entryId,
    entryTime,
  }
  if (field === 'messages') return parseMessagesField(env, value)
  if (field === 'smb_message_echoes') {
    const echoes = arr(value.message_echoes).map((echo) => parseEcho(env, echo))
    return echoes.length > 0 ? echoes : [unknown(env, value, 'empty_change', field)]
  }
  if (field !== null && TEMPLATE_FIELDS.has(field)) return [parseTemplateUpdate(env, field, value)]
  if (field !== null && PHONE_NUMBER_FIELDS.has(field))
    return [parsePhoneNumberUpdate(env, field, value)]
  if (field === 'account_update') return [parseAccountUpdate(env, value)]
  if (field === 'history') return parseHistory(env, value)
  if (field === 'smb_app_state_sync') return [parseContactSync(env, value)]
  return [unknown(env, change, 'unhandled_field', field)]
}

/**
 * Turns a WhatsApp Cloud API webhook body into normalized events. It never throws: anything it
 * does not recognize comes back as an `unknown` or `unsupported` event carrying the raw payload.
 */
export function parseWhatsAppWebhook(body: unknown): MessagingEvent[] {
  const empty: Envelope = { accountId: null, entryId: null, entryTime: null }
  try {
    if (!isRecord(body)) return [unknown(empty, body, 'malformed_body', null)]
    if (body.object !== 'whatsapp_business_account')
      return [unknown(empty, body, 'unexpected_object', null)]
    const events: MessagingEvent[] = []
    for (const rawEntry of arr(body.entry)) {
      const entry = rec(rawEntry)
      const entryId = str(entry.id)
      const entryTime = toMillis(entry.time)
      for (const change of arr(entry.changes))
        events.push(...parseChange(entryId, entryTime, rec(change)))
    }
    return events.length > 0 ? events : [unknown(empty, body, 'empty_body', null)]
  } catch {
    return [unknown(empty, body, 'parser_failure', null)]
  }
}

/** Webhook fields worth subscribing in the app dashboard. Each one has to be enabled there. */
export const WHATSAPP_WEBHOOK_FIELDS = [
  'messages',
  'message_template_status_update',
  'message_template_quality_update',
  'template_category_update',
  'phone_number_quality_update',
  'account_update',
  'smb_message_echoes',
  'history',
  'smb_app_state_sync',
] as const
