import type {
  MediaRef,
  MessageBody,
  MessageContent,
  MessagingEvent,
  Party,
  Referral,
  ReplyTo,
  UnknownEvent,
} from '../events.js'
import { arr, isRecord, type Json, num, rec, str, text, toMillis } from '../internal/guards.js'
import type { PageChannel } from './connection.js'

interface Envelope {
  channel: PageChannel
  /** `entry.id`: the Page id on Messenger, the Instagram account id on Instagram. */
  accountId: string | null
  entryTime: number | null
}

function party(id: string | null): Party | null {
  return id === null ? null : { id, phone: null, userId: null, username: null, name: null }
}

function base(env: Envelope, raw: unknown) {
  return {
    channel: env.channel,
    accountId: env.accountId,
    entryId: env.accountId,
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

function readReferral(value: unknown): Referral | null {
  if (!isRecord(value)) return null
  const ads = rec(value.ads_context_data)
  return {
    source: str(value.source),
    sourceId: str(value.ad_id),
    sourceUrl: str(value.referer_uri) ?? str(value.source_url),
    type: str(value.type),
    ref: str(value.ref),
    headline: str(ads.ad_title),
    body: null,
    mediaType: null,
    mediaUrl: str(ads.photo_url) ?? str(ads.video_url),
    thumbnailUrl: null,
    clickId: null,
    adId: str(value.ad_id),
  }
}

function mediaRef(payload: Json): MediaRef {
  return {
    id: str(payload.sticker_id),
    url: str(payload.url),
    mimeType: null,
    sha256: null,
    filename: str(payload.name),
  }
}

const MEDIA_TYPES: Record<string, 'image' | 'video' | 'audio' | 'document' | 'sticker'> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'document',
  sticker: 'sticker',
}

const SHARE_TYPES = new Set(['share', 'post', 'ig_post', 'reel', 'ig_reel'])

function templateText(payload: Json): string | null {
  const parts = [str(payload.text), str(payload.title), str(payload.subtitle)]
  // The products a customer shares come one level below.
  for (const element of [...arr(payload.elements), ...arr(rec(payload.product).elements)]) {
    parts.push(str(rec(element).title), str(rec(element).subtitle))
  }
  const joined = parts.filter((part) => part !== null).join('\n')
  return joined === '' ? null : joined
}

/** `null` for an attachment type this library does not know. */
function readAttachment(attachment: Json, stickerId: string | null): MessageContent | null {
  const type = str(attachment.type)
  const payload = rec(attachment.payload)
  if (type === null) return null
  const mediaType = MEDIA_TYPES[type]
  if (mediaType !== undefined) {
    // Until August 2026 Messenger sent a sticker as an image with a `sticker_id`.
    const isSticker =
      mediaType === 'sticker' ||
      (mediaType === 'image' && (stickerId !== null || payload.sticker_id != null))
    return {
      type: isSticker ? 'sticker' : mediaType,
      media: mediaRef(payload),
      caption: null,
      voice: false,
      animated: false,
    }
  }
  if (type === 'story_mention') return { type: 'story_mention', url: str(payload.url) }
  if (SHARE_TYPES.has(type)) {
    return { type: 'share', url: str(payload.url), title: str(payload.title) }
  }
  if (type === 'fallback') {
    return {
      type: 'share',
      url: str(attachment.url) ?? str(payload.url),
      title: str(attachment.title) ?? str(payload.title),
    }
  }
  if (type === 'location') {
    const coordinates = rec(payload.coordinates)
    return {
      type: 'location',
      latitude: num(coordinates.lat),
      longitude: num(coordinates.long),
      name: str(attachment.title),
      address: null,
      url: str(attachment.url),
    }
  }
  if (type === 'template') return { type: 'template', text: templateText(payload), payload }
  return null
}

function readReplyTo(message: Json): ReplyTo | null {
  const reply = rec(message.reply_to)
  const story = isRecord(reply.story)
    ? { id: str(reply.story.id), url: str(reply.story.url) }
    : null
  const messageId = str(reply.mid)
  return messageId === null && story === null ? null : { messageId, story }
}

type Common = ReturnType<typeof base>

function parseMessage(
  env: Envelope,
  common: Common,
  item: Json,
  message: Json,
  fromBusiness: boolean,
): MessagingEvent {
  const mid = str(message.mid)
  const key = (suffix: string): string | null =>
    mid === null ? null : `${env.channel}:${suffix}:${mid}`
  const withId = { ...common, externalId: mid }

  if (message.is_deleted === true) {
    return { ...withId, kind: 'deleted', dedupeKey: key('deleted'), deleted: { messageId: mid } }
  }
  if (message.is_unsupported === true) {
    return {
      ...withId,
      kind: 'unsupported',
      dedupeKey: key('message'),
      unsupported: { type: null, ignorable: false, errors: [] },
    }
  }

  const stickerId = str(message.sticker_id)
  const contents: MessageContent[] = []
  let unknownType: string | null = null
  let emptyTemplate = false
  const body = text(message.text)
  const quickReply = str(rec(message.quick_reply).payload)
  if (quickReply !== null) {
    contents.push({
      type: 'reply',
      source: 'quick_reply',
      id: quickReply,
      title: body,
      description: null,
      data: null,
    })
  } else if (body !== null) {
    contents.push({ type: 'text', text: body })
  }
  for (const rawAttachment of arr(message.attachments)) {
    const content = readAttachment(rec(rawAttachment), stickerId)
    if (content === null) unknownType ??= str(rec(rawAttachment).type) ?? 'attachment'
    // Instagram sends an EMPTY template attachment right after the customer types a phone
    // number. It has nothing to show and must not become a blank message.
    else if (content.type === 'template' && content.text === null) emptyTemplate = true
    else contents.push(content)
  }
  if (contents.length === 0 && stickerId !== null) {
    contents.push({
      type: 'sticker',
      media: { id: stickerId, url: null, mimeType: null, sha256: null, filename: null },
      caption: null,
      voice: false,
      animated: false,
    })
  }

  const replyTo = readReplyTo(message)
  if (contents.length === 0 && replyTo?.story) {
    // A reply to a story may carry no content of its own; the story reference is the content.
    contents.push({ type: 'share', url: replyTo.story.url, title: null })
  }
  const [first, ...rest] = contents
  if (first === undefined) {
    return {
      ...withId,
      kind: 'unsupported',
      dedupeKey: key('message'),
      unsupported: {
        type: emptyTemplate ? 'template' : unknownType,
        ignorable: emptyTemplate,
        errors: [],
      },
    }
  }

  const messageBody: MessageBody = {
    content: first,
    moreContent: rest,
    replyTo,
    referral: readReferral(message.referral) ?? readReferral(item.referral),
    forwarded: false,
  }
  if (fromBusiness) {
    return { ...withId, kind: 'echo', dedupeKey: key('echo'), message: messageBody }
  }
  return { ...withId, kind: 'message', dedupeKey: key('message'), message: messageBody }
}

function parseItem(env: Envelope, rawItem: unknown, field: string): MessagingEvent {
  if (!isRecord(rawItem)) return unknown(env, rawItem, 'malformed_item', field)
  const item = rawItem
  const senderId = str(rec(item.sender).id)
  const recipientId = str(rec(item.recipient).id)
  // Instagram timestamps arrive in seconds or in milliseconds, depending on the event.
  const timestamp = toMillis(item.timestamp) ?? env.entryTime
  // The business did this itself (Page inbox, Instagram app, another connected app).
  const fromBusiness =
    rec(item.message).is_echo === true || (senderId !== null && senderId === env.accountId)
  const common: Common = {
    ...base(env, item),
    from: party(senderId),
    to: fromBusiness ? party(recipientId) : null,
    timestamp,
  }
  const peer = fromBusiness ? recipientId : senderId

  if (isRecord(item.message)) {
    // A note to the business from an app of Meta that hands the conversation off, for example
    // its AI agent. It comes in the name of the customer, who wrote nothing.
    if (item.message.mid === undefined && str(item.message.admin_text) !== null) {
      return unknown(env, item, 'unhandled_admin_text', field)
    }
    if (fromBusiness && common.to === null && item.message.is_deleted !== true) {
      return unknown(env, item, 'echo_without_recipient', field)
    }
    return parseMessage(env, common, item, item.message, fromBusiness)
  }

  if (isRecord(item.read)) {
    const watermark = toMillis(item.read.watermark)
    const mid = str(item.read.mid)
    return {
      ...common,
      kind: 'read',
      externalId: mid,
      // Receipts have no message id of their own on Messenger: the watermark identifies them.
      dedupeKey:
        peer === null || (watermark === null && mid === null)
          ? null
          : `${env.channel}:read:${peer}:${mid ?? watermark}`,
      read: { watermark, messageId: mid },
    }
  }
  if (isRecord(item.delivery)) {
    const watermark = toMillis(item.delivery.watermark)
    const messageIds = arr(item.delivery.mids).flatMap((mid) => str(mid) ?? [])
    return {
      ...common,
      kind: 'delivery',
      dedupeKey:
        peer === null || watermark === null ? null : `${env.channel}:delivery:${peer}:${watermark}`,
      delivery: { watermark, messageIds },
    }
  }
  if (isRecord(item.reaction)) {
    const mid = str(item.reaction.mid)
    const action = str(item.reaction.action) === 'unreact' ? 'unreact' : 'react'
    const name = str(item.reaction.reaction)
    const emoji =
      action === 'unreact'
        ? null
        : (text(item.reaction.emoji) ?? (name === 'love' ? '\u2764\uFE0F' : null))
    return {
      ...common,
      kind: 'reaction',
      externalId: mid,
      dedupeKey:
        mid === null || senderId === null
          ? null
          : `${env.channel}:reaction:${mid}:${senderId}:${action}:${timestamp ?? ''}`,
      reaction: { messageId: mid, emoji, action, name },
    }
  }
  if (isRecord(item.postback)) {
    const mid = str(item.postback.mid)
    return {
      ...common,
      kind: 'postback',
      externalId: mid,
      dedupeKey: mid === null ? null : `${env.channel}:postback:${mid}`,
      postback: {
        title: str(item.postback.title),
        payload: str(item.postback.payload),
        referral: readReferral(item.postback.referral),
      },
    }
  }
  const referral = readReferral(item.referral)
  if (referral !== null) {
    return {
      ...common,
      kind: 'referral',
      dedupeKey:
        senderId === null || timestamp === null
          ? null
          : `${env.channel}:referral:${senderId}:${timestamp}`,
      referral,
    }
  }
  if (isRecord(item.message_edit)) {
    const mid = str(item.message_edit.mid)
    const edits = num(item.message_edit.num_edit)
    return {
      ...common,
      kind: 'edited',
      externalId: mid,
      dedupeKey: mid === null ? null : `${env.channel}:edited:${mid}:${edits ?? timestamp ?? ''}`,
      edited: { messageId: mid, text: text(item.message_edit.text) },
    }
  }
  const known = [
    'optin',
    'account_linking',
    'pass_thread_control',
    'take_thread_control',
    'request_thread_control',
    'policy_enforcement',
  ]
  const present = known.find((name) => name in item) ?? null
  return unknown(env, item, present === null ? 'unhandled_event' : `unhandled_${present}`, field)
}

const COMMENT_VERBS: Record<string, 'added' | 'edited' | 'removed'> = {
  add: 'added',
  edit: 'edited',
  edited: 'edited',
  remove: 'removed',
  delete: 'removed',
}

/** `null` for a change that is not about a comment: `feed` also brings posts, likes and shares. */
function parseComment(env: Envelope, change: Json, field: string | null): MessagingEvent | null {
  const value = rec(change.value)
  const onPage = env.channel === 'messenger' && field === 'feed' && value.item === 'comment'
  const live = field === 'live_comments'
  if (!onPage && !(env.channel === 'instagram' && (live || field === 'comments'))) return null
  const id = str(value.comment_id) ?? (onPage ? null : str(value.id))
  const action = onPage ? COMMENT_VERBS[str(value.verb) ?? ''] : 'added'
  if (id === null || action === undefined) return null

  const author = rec(value.from)
  const authorId = str(author.id)
  const media = rec(value.media)
  const createdAt = toMillis(value.created_time) ?? (action === 'added' ? env.entryTime : null)
  // An edit still carries the time of the comment, so when it happened is in the envelope.
  const timestamp = action === 'added' ? createdAt : (env.entryTime ?? createdAt)
  return {
    ...base(env, change),
    kind: 'comment',
    from:
      authorId === null
        ? null
        : {
            id: authorId,
            phone: null,
            userId: null,
            username: str(author.username),
            name: str(author.name),
          },
    timestamp,
    // Nothing tells two edits of the same second apart.
    dedupeKey: action === 'edited' ? null : `${env.channel}:comment:${action}:${id}`,
    comment: {
      id,
      action,
      parentId: str(value.parent_id),
      postId: onPage ? str(value.post_id) : str(media.id),
      text: action === 'removed' ? null : text(onPage ? value.message : value.text),
      own: authorId !== null && authorId === env.accountId,
      live,
      adId: str(onPage ? value.ad_id : media.ad_id),
      createdAt,
    },
  }
}

/**
 * Parses an Instagram or Messenger webhook body. Never throws: unknown shapes come back as
 * `unknown` or `unsupported` events with the raw payload attached.
 */
export function parsePageWebhook(channel: PageChannel, body: unknown): MessagingEvent[] {
  const empty: Envelope = { channel, accountId: null, entryTime: null }
  try {
    if (!isRecord(body)) return [unknown(empty, body, 'malformed_body', null)]
    const expected = channel === 'instagram' ? 'instagram' : 'page'
    if (body.object !== expected) return [unknown(empty, body, 'unexpected_object', null)]
    const events: MessagingEvent[] = []
    for (const rawEntry of arr(body.entry)) {
      const entry = rec(rawEntry)
      const env: Envelope = { channel, accountId: str(entry.id), entryTime: toMillis(entry.time) }
      for (const item of arr(entry.messaging)) events.push(parseItem(env, item, 'messaging'))
      // Events for an app that is not the thread owner (handover protocol). Reported, not parsed.
      for (const item of arr(entry.standby))
        events.push(unknown(env, item, 'standby_event', 'standby'))
      // What is not a message: comments, and whatever else the app subscribed to.
      for (const change of arr(entry.changes)) {
        const field = str(rec(change).field)
        events.push(
          parseComment(env, rec(change), field) ?? unknown(env, change, 'unhandled_field', field),
        )
      }
    }
    return events.length > 0 ? events : [unknown(empty, body, 'empty_body', null)]
  } catch {
    return [unknown(empty, body, 'parser_failure', null)]
  }
}
