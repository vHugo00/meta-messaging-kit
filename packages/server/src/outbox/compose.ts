import {
  type Channel,
  instagram,
  type Json,
  type window as messagingWindow,
  messenger,
  whatsapp,
} from '@meta-messaging-kit/core'
import { z } from 'zod'

const title = z.string().min(1).max(256)
/** What comes back in the webhook when the person taps. */
const id = z.string().min(1).max(1000)
const httpUrl = z.url({ protocol: /^https?$/ })

const buttonSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reply'), id, title }),
  z.object({ type: z.literal('url'), title, url: httpUrl }),
  /** Messenger only. */
  z.object({ type: z.literal('call'), title, phoneNumber: z.string().max(32) }),
])

export const sendRequestSchema = z.object({
  connectionId: z.uuid(),
  /** Phone number or business scoped user id on WhatsApp, scoped user id on Page channels. */
  to: z.string().min(1).max(128),
  /** Instagram and Messenger: a person (never automation) is answering, up to 7 days later. */
  humanAgent: z.boolean().default(false),
  message: z.discriminatedUnion('type', [
    z.object({ type: z.literal('text'), text: z.string().min(1).max(4096) }),
    z.object({
      type: z.literal('media'),
      mediaType: z.enum(['image', 'video', 'audio', 'document']),
      link: z.url({ protocol: /^https$/ }),
      caption: z.string().max(1024).optional(),
    }),
    z.object({
      type: z.literal('template'),
      name: z.string().min(1).max(512),
      language: z.string().min(2).max(16),
      body: z.array(z.string()).max(32).optional(),
    }),
    z.object({
      type: z.literal('reaction'),
      messageId: z.string().min(1).max(512),
      emoji: z.string().max(16).nullable(),
    }),
    /** Answers that go away after the tap. Instagram and Messenger. */
    z.object({
      type: z.literal('quick_replies'),
      text: z.string().min(1).max(4096),
      replies: z.array(z.object({ id, title })).min(1).max(13),
    }),
    /** On WhatsApp, up to 3 of type `reply` or a single `url`. */
    z.object({
      type: z.literal('buttons'),
      text: z.string().min(1).max(4096),
      buttons: z.array(buttonSchema).min(1).max(3),
    }),
    /** WhatsApp only. */
    z.object({
      type: z.literal('list'),
      text: z.string().min(1).max(4096),
      button: title,
      sections: z
        .array(
          z.object({
            title: title.optional(),
            rows: z
              .array(z.object({ id, title, description: z.string().max(256).optional() }))
              .min(1)
              .max(10),
          }),
        )
        .min(1)
        .max(10),
    }),
    /** Instagram and Messenger. */
    z.object({
      type: z.literal('cards'),
      cards: z
        .array(
          z.object({
            title,
            subtitle: z.string().max(256).optional(),
            imageUrl: httpUrl.optional(),
            url: httpUrl.optional(),
            buttons: z.array(buttonSchema).max(3).optional(),
          }),
        )
        .min(1)
        .max(10),
    }),
  ]),
})

export type SendRequest = z.infer<typeof sendRequestSchema>

export class ComposeError extends Error {
  override readonly name = 'ComposeError'
  readonly reason: 'invalid_recipient' | 'invalid_message' | 'not_supported'

  constructor(reason: ComposeError['reason']) {
    super(`cannot compose message: ${reason}`)
    this.reason = reason
  }
}

export function outboundKind(request: SendRequest): messagingWindow.OutboundKind {
  if (request.message.type === 'template') return 'template'
  if (request.message.type === 'reaction') return 'reaction'
  return request.humanAgent ? 'human_agent' : 'free_form'
}

/** The recipient the way conversations store it, plus spellings that mean the same line. */
export function recipientCandidates(channel: Channel, to: string): string[] {
  if (channel !== 'whatsapp') return [to]
  const normalized = whatsapp.normalizeRecipient(to)
  if (normalized === null) throw new ComposeError('invalid_recipient')
  // Meta stores Brazilian mobile numbers without the ninth digit while people type it.
  const variants = /^\d+$/.test(normalized) ? whatsapp.brazilianNumberVariants(normalized) : []
  return [...new Set([normalized, ...variants])]
}

type Message = SendRequest['message']
type Button = z.infer<typeof buttonSchema>

/** One message for Meta, and what is stored about it. */
export interface MessagePart {
  message: Message
  payload: Json
}

function toPageButton(channel: 'instagram' | 'messenger', button: Button): instagram.PageButton {
  switch (button.type) {
    case 'reply':
      return { type: 'postback', title: button.title, payload: button.id }
    case 'url':
      return button
    case 'call':
      if (channel !== 'messenger') throw new ComposeError('not_supported')
      return { type: 'phone', title: button.title, phoneNumber: button.phoneNumber }
  }
}

function composeWhatsAppButtons(to: string, text: string, buttons: readonly Button[]): Json {
  const [first] = buttons
  if (first?.type === 'url' && buttons.length === 1) {
    return whatsapp.buildCtaUrl({ to, body: text, displayText: first.title, url: first.url })
  }
  const replies = buttons.filter((button) => button.type === 'reply')
  if (replies.length !== buttons.length) throw new ComposeError('not_supported')
  return whatsapp.buildButtons({ to, body: text, buttons: replies })
}

function composeWhatsApp(to: string, message: Message): Json {
  switch (message.type) {
    case 'text':
      return whatsapp.buildText({ to, body: message.text })
    case 'media':
      return whatsapp.buildMedia({
        to,
        type: message.mediaType,
        link: message.link,
        caption: message.caption,
      })
    case 'template':
      return whatsapp.buildTemplate({ ...message, to })
    case 'reaction':
      return whatsapp.buildReaction({ to, messageId: message.messageId, emoji: message.emoji })
    case 'buttons':
      return composeWhatsAppButtons(to, message.text, message.buttons)
    case 'list':
      return whatsapp.buildList({ ...message, to, body: message.text })
    case 'quick_replies':
    case 'cards':
      throw new ComposeError('not_supported')
  }
}

function composePage(
  channel: 'instagram' | 'messenger',
  options: { recipientId: string; tag: 'HUMAN_AGENT' | null },
  message: Message,
): Json {
  const pages = channel === 'instagram' ? instagram : messenger
  switch (message.type) {
    case 'text':
      return pages.buildText({ ...options, text: message.text })
    case 'media':
      return pages.buildAttachment({
        ...options,
        type: message.mediaType === 'document' ? 'file' : message.mediaType,
        url: message.link,
      })
    case 'reaction': {
      // Instagram only accepts the heart: the builder answers null for anything else.
      const payload = pages.buildReaction({
        recipientId: options.recipientId,
        messageId: message.messageId,
        emoji: message.emoji,
      })
      if (payload === null) throw new ComposeError('not_supported')
      return payload
    }
    case 'quick_replies':
      return pages.buildQuickReplies({
        ...options,
        text: message.text,
        replies: message.replies.map((reply) => ({ title: reply.title, payload: reply.id })),
      })
    case 'buttons':
      return pages.buildButtons({
        ...options,
        text: message.text,
        buttons: message.buttons.map((button) => toPageButton(channel, button)),
      })
    case 'cards':
      return pages.buildCards({
        ...options,
        cards: message.cards.map((card) => ({
          ...card,
          buttons: card.buttons?.map((button) => toPageButton(channel, button)),
        })),
      })
    case 'template':
    case 'list':
      throw new ComposeError('not_supported')
  }
}

/**
 * What one request becomes on this channel. A text above the limit goes in pieces, and a caption
 * the channel does not have goes as a text right after the file.
 */
function split(channel: Channel, message: Message): Message[] {
  if (message.type === 'media' && message.caption !== undefined) {
    if (channel === 'whatsapp' && message.mediaType !== 'audio') return [message]
    const { caption, ...media } = message
    return caption.trim() === ''
      ? [media]
      : [media, ...split(channel, { type: 'text', text: caption })]
  }
  if (message.type !== 'text' || channel === 'whatsapp') return [message]
  const pages = channel === 'instagram' ? instagram : messenger
  const pieces = pages.splitText(message.text)
  // Blank text has no pieces. Kept whole, the builder refuses it like any other bad message.
  return pieces.length === 0 ? [message] : pieces.map((text) => ({ type: 'text', text }))
}

/**
 * Builds what goes to Meta with the core builders, which validate it. Doing it when the request
 * arrives means a bad message is refused with a 4xx instead of dying in the queue.
 */
export function composeParts(
  channel: Channel,
  request: SendRequest,
  tag: 'HUMAN_AGENT' | null,
): MessagePart[] {
  try {
    return split(channel, request.message).map((message) => {
      if (channel !== 'whatsapp') {
        return { message, payload: composePage(channel, { recipientId: request.to, tag }, message) }
      }
      const to = whatsapp.normalizeRecipient(request.to)
      if (to === null) throw new ComposeError('invalid_recipient')
      return { message, payload: composeWhatsApp(to, message) }
    })
  } catch (error) {
    if (error instanceof ComposeError) throw error
    if (error instanceof TypeError) throw new ComposeError('invalid_message')
    throw error
  }
}
