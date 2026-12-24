import {
  type Channel,
  instagram,
  type Json,
  type window as messagingWindow,
  messenger,
  whatsapp,
} from '@meta-messaging-kit/core'
import { z } from 'zod'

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

/**
 * Builds the body for Meta with the core builders, which validate it. Doing it when the
 * request arrives means a bad message is refused with a 4xx instead of dying in the queue.
 */
export function composePayload(
  channel: Channel,
  request: SendRequest,
  tag: 'HUMAN_AGENT' | null,
): Json {
  const { message } = request
  try {
    if (channel === 'whatsapp') {
      const to = whatsapp.normalizeRecipient(request.to)
      if (to === null) throw new ComposeError('invalid_recipient')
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
          return whatsapp.buildTemplate({
            to,
            name: message.name,
            language: message.language,
            body: message.body,
          })
        case 'reaction':
          return whatsapp.buildReaction({ to, messageId: message.messageId, emoji: message.emoji })
      }
    }
    const pages = channel === 'instagram' ? instagram : messenger
    switch (message.type) {
      case 'text':
        return pages.buildText({ recipientId: request.to, text: message.text, tag })
      case 'media':
        return pages.buildAttachment({
          recipientId: request.to,
          type: message.mediaType === 'document' ? 'file' : message.mediaType,
          url: message.link,
          tag,
        })
      case 'reaction': {
        // Instagram only accepts the heart: the builder answers null for anything else.
        const payload = pages.buildReaction({
          recipientId: request.to,
          messageId: message.messageId,
          emoji: message.emoji,
        })
        if (payload === null) throw new ComposeError('not_supported')
        return payload
      }
      case 'template':
        throw new ComposeError('not_supported')
    }
  } catch (error) {
    if (error instanceof ComposeError) throw error
    if (error instanceof TypeError) throw new ComposeError('invalid_message')
    throw error
  }
}
