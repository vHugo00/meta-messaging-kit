import { assertGraphId, type GraphClient } from '../graph.js'
import { arr, type Json, rec, str } from '../internal/guards.js'
import { normalizeRecipient, recipientField } from './identity.js'

export type WhatsAppMediaType = 'image' | 'video' | 'audio' | 'document' | 'sticker'

/**
 * Size caps of the Cloud API in bytes. Above them Meta still ACCEPTS the send and reports
 * error 131053 later through the status webhook, so check before sending.
 */
export const WHATSAPP_MEDIA_LIMITS: Record<WhatsAppMediaType, number> = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 100 * 1024 * 1024,
  sticker: 500 * 1024,
}

export function exceedsMediaLimit(type: WhatsAppMediaType, bytes: number): boolean {
  return bytes > WHATSAPP_MEDIA_LIMITS[type]
}

function envelope(to: string): Json {
  const destination = normalizeRecipient(to)
  if (destination === null) throw new TypeError('WhatsApp recipient is empty')
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...recipientField(destination),
  }
}

/**
 * `context.message_id` only accepts a Meta message id. Any other value (a local database id,
 * for instance) makes Meta refuse the whole message, so the quote is dropped instead.
 */
function context(replyTo: string | null | undefined): Json {
  return typeof replyTo === 'string' && replyTo.startsWith('wamid.')
    ? { context: { message_id: replyTo } }
    : {}
}

export interface TextInput {
  to: string
  body: string
  previewUrl?: boolean | undefined
  replyTo?: string | null | undefined
}

export function buildText(input: TextInput): Json {
  if (input.body.trim() === '') throw new TypeError('WhatsApp text body is empty')
  return {
    ...envelope(input.to),
    ...context(input.replyTo),
    type: 'text',
    text: { body: input.body, preview_url: input.previewUrl === true },
  }
}

export interface MediaInput {
  to: string
  type: WhatsAppMediaType
  /** Media id from `uploadMedia`. Preferred: with a link Meta fetches the file at send time. */
  id?: string | undefined
  /** Public or signed URL Meta can download on its own. */
  link?: string | undefined
  caption?: string | null | undefined
  /** Documents without a filename show up as "untitled". */
  filename?: string | null | undefined
  /** Send audio as a voice note. Only valid for Ogg/Opus mono files. */
  voice?: boolean | undefined
  replyTo?: string | null | undefined
}

export function buildMedia(input: MediaInput): Json {
  const hasId = typeof input.id === 'string' && input.id !== ''
  const hasLink = typeof input.link === 'string' && input.link !== ''
  // `id` and `link` are mutually exclusive: sending both is a 400.
  if (hasId === hasLink) throw new TypeError('WhatsApp media needs exactly one of id or link')
  const media: Json = hasId ? { id: input.id } : { link: input.link }
  // Stickers and audio refuse `caption`, and an empty caption becomes a blank line in the chat.
  const caption = input.caption?.trim() ? input.caption : null
  if (caption !== null && input.type !== 'sticker' && input.type !== 'audio')
    media.caption = caption
  if (input.type === 'document' && input.filename) media.filename = input.filename
  if (input.type === 'audio' && input.voice === true) media.voice = true
  return { ...envelope(input.to), ...context(input.replyTo), type: input.type, [input.type]: media }
}

export type TemplateParameter =
  | { type: 'text'; text: string }
  | { type: 'image' | 'video' | 'document'; link?: string; id?: string; filename?: string }
  | { type: 'currency'; fallbackValue: string; code: string; amount1000: number }
  | { type: 'date_time'; fallbackValue: string }
  | { type: 'payload'; payload: string }
  | { type: 'coupon_code'; couponCode: string }

export interface TemplateButtonInput {
  subType: 'quick_reply' | 'url' | 'copy_code' | 'flow' | 'catalog'
  index: number
  parameters: TemplateParameter[]
}

export interface TemplateInput {
  to: string
  name: string
  /** Language code exactly as approved, for example `pt_BR`. */
  language: string
  /**
   * Media headers must be sent on EVERY message: the file given when the template was created
   * is only a sample for the review, Meta does not keep it.
   */
  header?: TemplateParameter | undefined
  /** Values for `{{1}}`, `{{2}}`... in order. A repeated `{{1}}` still counts as one. */
  body?: readonly string[] | undefined
  buttons?: readonly TemplateButtonInput[] | undefined
}

function toParameter(parameter: TemplateParameter): Json {
  switch (parameter.type) {
    case 'text':
      return { type: 'text', text: parameter.text }
    case 'image':
    case 'video':
    case 'document': {
      const media: Json = parameter.id ? { id: parameter.id } : { link: parameter.link }
      if (parameter.type === 'document' && parameter.filename) media.filename = parameter.filename
      return { type: parameter.type, [parameter.type]: media }
    }
    case 'currency':
      return {
        type: 'currency',
        currency: {
          fallback_value: parameter.fallbackValue,
          code: parameter.code,
          amount_1000: parameter.amount1000,
        },
      }
    case 'date_time':
      return { type: 'date_time', date_time: { fallback_value: parameter.fallbackValue } }
    case 'payload':
      return { type: 'payload', payload: parameter.payload }
    case 'coupon_code':
      return { type: 'coupon_code', coupon_code: parameter.couponCode }
  }
}

export function buildTemplate(input: TemplateInput): Json {
  const components: Json[] = []
  if (input.header) components.push({ type: 'header', parameters: [toParameter(input.header)] })
  if (input.body && input.body.length > 0) {
    components.push({
      type: 'body',
      parameters: input.body.map((value) => ({ type: 'text', text: value })),
    })
  }
  for (const button of input.buttons ?? []) {
    components.push({
      type: 'button',
      sub_type: button.subType,
      index: String(button.index),
      parameters: button.parameters.map(toParameter),
    })
  }
  const template: Json = { name: input.name, language: { code: input.language } }
  // A body component with an empty parameter list is refused: leave `components` out instead.
  if (components.length > 0) template.components = components
  return { ...envelope(input.to), type: 'template', template }
}

export interface ReactionInput {
  to: string
  messageId: string
  /** Empty string or `null` removes the reaction. */
  emoji: string | null
}

/**
 * Reactions are service messages: they only go out inside the 24 hour window, on a message up
 * to 30 days old that was not deleted and is not itself a reaction.
 */
export function buildReaction(input: ReactionInput): Json {
  return {
    ...envelope(input.to),
    type: 'reaction',
    reaction: { message_id: input.messageId, emoji: input.emoji ?? '' },
  }
}

export interface ReplyButton {
  id: string
  title: string
}

export interface ButtonsInput {
  to: string
  body: string
  buttons: readonly ReplyButton[]
  header?: string | undefined
  footer?: string | undefined
  replyTo?: string | null | undefined
}

function assertLength(what: string, value: string | undefined, max: number): void {
  if (value !== undefined && (value.trim() === '' || value.length > max)) {
    throw new TypeError(`WhatsApp ${what} must have between 1 and ${max} characters`)
  }
}

function assertUnique(what: string, ids: readonly string[]): void {
  if (new Set(ids).size !== ids.length) throw new TypeError(`WhatsApp ${what} must be unique`)
}

function optionalParts(header: string | undefined, footer: string | undefined): Json {
  const parts: Json = {}
  if (header) assertLength('header', header, 60)
  if (footer) assertLength('footer', footer, 60)
  if (header) parts.header = { type: 'text', text: header }
  if (footer) parts.footer = { text: footer }
  return parts
}

export function buildButtons(input: ButtonsInput): Json {
  if (input.buttons.length < 1 || input.buttons.length > 3) {
    throw new TypeError('WhatsApp reply buttons: between 1 and 3 buttons')
  }
  assertLength('text with buttons', input.body, 1024)
  for (const button of input.buttons) {
    assertLength('button title', button.title, 20)
    assertLength('button id', button.id, 256)
  }
  assertUnique(
    'button ids',
    input.buttons.map((button) => button.id),
  )
  assertUnique(
    'button titles',
    input.buttons.map((button) => button.title),
  )
  return {
    ...envelope(input.to),
    ...context(input.replyTo),
    type: 'interactive',
    interactive: {
      type: 'button',
      ...optionalParts(input.header, input.footer),
      body: { text: input.body },
      action: {
        buttons: input.buttons.map((button) => ({
          type: 'reply',
          reply: { id: button.id, title: button.title },
        })),
      },
    },
  }
}

export interface ListSection {
  title?: string | undefined
  rows: readonly { id: string; title: string; description?: string | undefined }[]
}

export interface ListInput {
  to: string
  body: string
  /** Label of the button that opens the list. Up to 20 characters. */
  button: string
  sections: readonly ListSection[]
  header?: string | undefined
  footer?: string | undefined
  replyTo?: string | null | undefined
}

export function buildList(input: ListInput): Json {
  const rows = input.sections.reduce((total, section) => total + section.rows.length, 0)
  if (rows < 1 || rows > 10) throw new TypeError('WhatsApp list: between 1 and 10 rows in total')
  assertLength('text with a list', input.body, 4096)
  assertLength('list button label', input.button, 20)
  for (const section of input.sections) {
    assertLength('list section title', section.title, 24)
    if (section.title === undefined && input.sections.length > 1) {
      throw new TypeError('WhatsApp list: with more than one section, each one needs a title')
    }
    for (const row of section.rows) {
      assertLength('list row id', row.id, 200)
      assertLength('list row title', row.title, 24)
      if (row.description) assertLength('list row description', row.description, 72)
    }
  }
  assertUnique(
    'list row ids',
    input.sections.flatMap((section) => section.rows.map((row) => row.id)),
  )
  return {
    ...envelope(input.to),
    ...context(input.replyTo),
    type: 'interactive',
    interactive: {
      type: 'list',
      ...optionalParts(input.header, input.footer),
      body: { text: input.body },
      action: {
        button: input.button,
        sections: input.sections.map((section) => ({
          ...(section.title ? { title: section.title } : {}),
          rows: section.rows.map((row) => ({
            id: row.id,
            title: row.title,
            ...(row.description ? { description: row.description } : {}),
          })),
        })),
      },
    },
  }
}

export interface CtaUrlInput {
  to: string
  body: string
  displayText: string
  url: string
  header?: string | undefined
  footer?: string | undefined
}

export function buildCtaUrl(input: CtaUrlInput): Json {
  assertLength('text with a button', input.body, 1024)
  assertLength('button title', input.displayText, 20)
  if (!/^https?:\/\//i.test(input.url)) throw new TypeError('WhatsApp button url must be http(s)')
  return {
    ...envelope(input.to),
    type: 'interactive',
    interactive: {
      type: 'cta_url',
      ...optionalParts(input.header, input.footer),
      body: { text: input.body },
      action: { name: 'cta_url', parameters: { display_text: input.displayText, url: input.url } },
    },
  }
}

export interface MarkAsReadInput {
  /** Id of the last message received. Marking it also marks every earlier one. */
  messageId: string
  /**
   * Show "typing" for up to 25 seconds or until the next message. Only use it when an answer
   * is really coming.
   */
  typing?: boolean | undefined
}

export function buildMarkAsRead(input: MarkAsReadInput): Json {
  return {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: input.messageId,
    ...(input.typing === true ? { typing_indicator: { type: 'text' } } : {}),
  }
}

export interface SendResult {
  /** A 2xx means "accepted", not "delivered". Store the message as `sent` and wait for statuses. */
  messageId: string | null
  /** The `wa_id` Meta resolved for the recipient. */
  recipientWaId: string | null
  response: Json
}

/** Posts a payload built by one of the `build*` functions to `/{phone-number-id}/messages`. */
export async function sendMessage(
  client: GraphClient,
  phoneNumberId: string,
  payload: Json,
): Promise<SendResult> {
  const response = await client.post(`${assertGraphId(phoneNumberId, 'phoneNumberId')}/messages`, {
    body: payload,
  })
  return {
    messageId: str(rec(arr(response.messages)[0]).id),
    recipientWaId: str(rec(arr(response.contacts)[0]).wa_id),
    response,
  }
}
