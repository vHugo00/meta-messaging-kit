import type { GraphClient } from '../graph.js'
import { type Json, str } from '../internal/guards.js'
import type { PageChannel } from './connection.js'

/** Instagram counts BYTES (an accented letter is 2, an emoji 4); Messenger counts characters. */
export const TEXT_LIMITS: Record<PageChannel, { max: number; unit: 'bytes' | 'characters' }> = {
  instagram: { max: 1000, unit: 'bytes' },
  messenger: { max: 2000, unit: 'characters' },
}

const encoder = new TextEncoder()

export function textSize(channel: PageChannel, value: string): number {
  return TEXT_LIMITS[channel].unit === 'bytes' ? encoder.encode(value).length : value.length
}

function fitIndex(channel: PageChannel, value: string): number {
  const { max } = TEXT_LIMITS[channel]
  let used = 0
  let index = 0
  // Iterating by code point keeps surrogate pairs (emoji) whole.
  for (const character of value) {
    const cost = textSize(channel, character)
    if (used + cost > max) break
    used += cost
    index += character.length
  }
  return index
}

function bestCut(chunk: string): number {
  const floor = Math.floor(chunk.length * 0.4)
  const paragraph = chunk.lastIndexOf('\n\n')
  if (paragraph >= floor) return paragraph
  const line = chunk.lastIndexOf('\n')
  if (line >= floor) return line
  let sentence = -1
  for (const match of chunk.matchAll(/[.!?\u2026]\s/g)) sentence = match.index + 1
  if (sentence >= floor) return sentence
  const word = chunk.lastIndexOf(' ')
  return word > 0 ? word : chunk.length
}

/**
 * Splits a long text into messages that fit the channel, cutting at a paragraph, line,
 * sentence or word when one is reasonably close to the limit.
 */
export function splitText(channel: PageChannel, value: string | null | undefined): string[] {
  const parts: string[] = []
  let rest = value ?? ''
  while (rest.trim() !== '') {
    if (textSize(channel, rest) <= TEXT_LIMITS[channel].max) {
      parts.push(rest)
      break
    }
    const fits = fitIndex(channel, rest)
    const cut = bestCut(rest.slice(0, fits))
    const head = rest.slice(0, cut).trimEnd()
    if (head === '') {
      parts.push(rest.slice(0, fits))
      rest = rest.slice(fits)
    } else {
      parts.push(head)
      rest = rest.slice(cut).trimStart()
    }
  }
  return parts
}

/** Meta refuses the tags for orders, events and accounts since 27 April 2026 (error 100). */
export type MessageTag = 'HUMAN_AGENT'

export interface SendOptions {
  recipientId: string
  /**
   * Outside the 24 hour window a message needs a tag. `HUMAN_AGENT` gives a person (never
   * automation) 7 days to answer and requires the Human Agent feature approved for the app.
   */
  tag?: MessageTag | null | undefined
  /** Meta message id (`mid`) being answered. */
  replyToMid?: string | null | undefined
}

export function withMessage(options: SendOptions, message: Json): Json {
  if (!/^\d+$/.test(options.recipientId)) {
    throw new TypeError('recipientId must be a numeric scoped id')
  }
  return {
    recipient: { id: options.recipientId },
    ...(options.tag
      ? { messaging_type: 'MESSAGE_TAG', tag: options.tag }
      : { messaging_type: 'RESPONSE' }),
    message,
    // Next to `message`. Inside it, as in the webhook, Messenger refuses the whole send.
    ...(options.replyToMid ? { reply_to: { mid: options.replyToMid } } : {}),
  }
}

export interface PageTextInput extends SendOptions {
  text: string
}

export function buildPageText(channel: PageChannel, input: PageTextInput): Json {
  if (input.text.trim() === '') throw new TypeError('Message text is empty')
  if (textSize(channel, input.text) > TEXT_LIMITS[channel].max) {
    throw new TypeError(`Text above the ${channel} limit, use splitText first`)
  }
  return withMessage(input, { text: input.text })
}

export type PageAttachmentType = 'image' | 'video' | 'audio' | 'file'

export interface PageAttachmentInput extends SendOptions {
  type: PageAttachmentType
  /** A URL Meta can download by itself. A private bucket needs a signed URL. */
  url?: string | undefined
  /** Id from `uploadAttachment`. */
  attachmentId?: string | undefined
  reusable?: boolean | undefined
}

/**
 * Builds an attachment message. The Send API has no caption: media and text are two messages,
 * so send the text right after.
 */
export function buildPageAttachment(input: PageAttachmentInput): Json {
  const withUrl = typeof input.url === 'string' && input.url !== ''
  const withId = typeof input.attachmentId === 'string' && input.attachmentId !== ''
  if (withUrl === withId) throw new TypeError('Attachment needs exactly one of url or attachmentId')
  if (withUrl && !/^https:\/\//i.test(input.url as string))
    throw new TypeError('Attachment url must be https')
  const payload: Json = withId
    ? { attachment_id: input.attachmentId }
    : { url: input.url, is_reusable: input.reusable !== false }
  return withMessage(input, { attachment: { type: input.type, payload } })
}

const HEART = '\u2764'

export interface PageReactionInput {
  recipientId: string
  messageId: string
  /** `null` or empty removes the reaction. */
  emoji: string | null
}

/**
 * Reactions are a `sender_action` on the same send endpoint. Instagram only has `love`, so any
 * other emoji returns `null` there instead of a payload Meta would refuse.
 */
export function buildPageReaction(channel: PageChannel, input: PageReactionInput): Json | null {
  if (!/^\d+$/.test(input.recipientId))
    throw new TypeError('recipientId must be a numeric scoped id')
  const recipient = { id: input.recipientId }
  if (!input.emoji)
    return { recipient, sender_action: 'unreact', payload: { message_id: input.messageId } }
  const isHeart = input.emoji.replace(/\uFE0F/g, '') === HEART
  if (channel === 'instagram' && !isHeart) return null
  return {
    recipient,
    sender_action: 'react',
    payload: {
      message_id: input.messageId,
      reaction: channel === 'instagram' ? 'love' : input.emoji,
    },
  }
}

export function buildSenderAction(
  recipientId: string,
  action: 'typing_on' | 'typing_off' | 'mark_seen',
): Json {
  if (!/^\d+$/.test(recipientId)) throw new TypeError('recipientId must be a numeric scoped id')
  return { recipient: { id: recipientId }, sender_action: action }
}

export interface PageSendResult {
  messageId: string | null
  recipientId: string | null
  response: Json
}

/**
 * Sends a payload with a Page token. Both channels use `POST /me/messages`: Instagram through
 * a Facebook Page does not accept `/{ig-user-id}/messages`. The token travels in the
 * `Authorization` header, never in the query string.
 */
export async function sendPageMessage(
  pageClient: GraphClient,
  payload: Json,
): Promise<PageSendResult> {
  const response = await pageClient.post('me/messages', { body: payload })
  return { messageId: str(response.message_id), recipientId: str(response.recipient_id), response }
}

/** Audio containers Instagram plays. Ogg/Opus is refused (error 100/2534080): convert first. */
export const INSTAGRAM_AUDIO_TYPES = [
  'audio/aac',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
] as const

export function instagramPlaysAudio(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().split(';')[0]?.trim() ?? ''
  return (INSTAGRAM_AUDIO_TYPES as readonly string[]).includes(normalized)
}

export interface UploadAttachmentInput {
  type: PageAttachmentType
  data: Uint8Array | ArrayBuffer | Blob
  mimeType: string
  filename: string
}

/** Uploads a file to Meta and returns an `attachment_id`, for files that have no public URL. */
export async function uploadAttachment(
  pageClient: GraphClient,
  channel: PageChannel,
  input: UploadAttachmentInput,
): Promise<string> {
  const blob =
    input.data instanceof Blob
      ? input.data
      : new Blob([input.data as BlobPart], { type: input.mimeType })
  const form = new FormData()
  form.set(
    'message',
    JSON.stringify({ attachment: { type: input.type, payload: { is_reusable: true } } }),
  )
  form.set('filedata', blob, input.filename)
  const response = await pageClient.post('me/message_attachments', {
    query: { platform: channel === 'instagram' ? 'instagram' : undefined },
    form,
  })
  const id = str(response.attachment_id)
  if (id === null) throw new TypeError('uploadAttachment: Meta answered without an attachment id')
  return id
}
