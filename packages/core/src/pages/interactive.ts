import { assertGraphId, type GraphClient } from '../graph.js'
import { type Json, str } from '../internal/guards.js'
import type { PageChannel } from './connection.js'
import {
  buildPageText,
  type PageSendResult,
  type PageTextInput,
  type SendOptions,
  withMessage,
} from './send.js'

export type PageQuickReply =
  | {
      type?: 'text' | undefined
      /** Up to 20 characters. Instagram cuts what goes past that. */
      title: string
      /** Comes back in the webhook when the person taps. Up to 1000 characters. */
      payload: string
      /** Small icon next to the title. Messenger only. */
      imageUrl?: string | undefined
    }
  /** Offers the phone or the email of the person's own profile. Messenger only. */
  | { type: 'phone' }
  | { type: 'email' }

export interface PageQuickRepliesInput extends PageTextInput {
  replies: readonly PageQuickReply[]
}

function assertPayload(payload: string): void {
  if (payload.trim() === '' || payload.length > 1000) {
    throw new TypeError('Payload must have between 1 and 1000 characters')
  }
}

function assertUrl(url: string): void {
  if (!/^https?:\/\/\S+$/i.test(url)) throw new TypeError('Url must be http or https')
}

function toQuickReply(channel: PageChannel, reply: PageQuickReply): Json {
  if (reply.type === 'phone' || reply.type === 'email') {
    if (channel === 'instagram') {
      throw new TypeError('Instagram quick replies do not ask for phone or email')
    }
    return { content_type: reply.type === 'phone' ? 'user_phone_number' : 'user_email' }
  }
  if (reply.title.trim() === '' || reply.title.length > 20) {
    throw new TypeError('Quick reply title must have between 1 and 20 characters')
  }
  assertPayload(reply.payload)
  if (reply.imageUrl !== undefined) {
    if (channel === 'instagram') throw new TypeError('Instagram quick replies have no image')
    assertUrl(reply.imageUrl)
  }
  return {
    content_type: 'text',
    title: reply.title,
    payload: reply.payload,
    ...(reply.imageUrl === undefined ? {} : { image_url: reply.imageUrl }),
  }
}

/**
 * Text with tappable answers that disappear after the tap. The answer arrives as a `message`
 * event whose content is `reply` with source `quick_reply`. Instagram does not show them on
 * desktop, so the text must make sense alone.
 */
export function buildPageQuickReplies(channel: PageChannel, input: PageQuickRepliesInput): Json {
  if (input.replies.length < 1 || input.replies.length > 13) {
    throw new TypeError('Quick replies: between 1 and 13 replies')
  }
  const payload = buildPageText(channel, input)
  return {
    ...payload,
    message: {
      text: input.text,
      quick_replies: input.replies.map((reply) => toQuickReply(channel, reply)),
    },
  }
}

export type PageButton =
  | { type: 'url'; title: string; url: string }
  /** The tap arrives as a `postback` event. */
  | { type: 'postback'; title: string; payload: string }
  /** Starts a call. International format, with the plus sign. Messenger only. */
  | { type: 'phone'; title: string; phoneNumber: string }

// Meta recommends titles under 20 characters but documents no hard limit, so none is enforced.
function toButton(channel: PageChannel, button: PageButton): Json {
  if (button.title.trim() === '') throw new TypeError('Button title is empty')
  if (button.type === 'url') {
    assertUrl(button.url)
    return { type: 'web_url', title: button.title, url: button.url }
  }
  if (button.type === 'postback') {
    assertPayload(button.payload)
    return { type: 'postback', title: button.title, payload: button.payload }
  }
  if (channel === 'instagram') throw new TypeError('Instagram has no call button')
  if (!/^\+\d{7,15}$/.test(button.phoneNumber)) {
    throw new TypeError('Phone number must be in international format, like +15551234567')
  }
  return { type: 'phone_number', title: button.title, payload: button.phoneNumber }
}

export interface PageButtonsInput extends SendOptions {
  /** Up to 640 characters, less than a plain text message. */
  text: string
  /** Between 1 and 3. */
  buttons: readonly PageButton[]
}

/** Text with up to 3 buttons that stay in the conversation (Meta's button template). */
export function buildPageButtons(channel: PageChannel, input: PageButtonsInput): Json {
  if (input.text.trim() === '' || input.text.length > 640) {
    throw new TypeError('Text with buttons must have between 1 and 640 characters')
  }
  if (input.buttons.length < 1 || input.buttons.length > 3) {
    throw new TypeError('Buttons: between 1 and 3 buttons')
  }
  return withMessage(input, {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: input.text,
        buttons: input.buttons.map((button) => toButton(channel, button)),
      },
    },
  })
}

export interface PageCard {
  /** Up to 80 characters. A card needs something else besides the title. */
  title: string
  /** Up to 80 characters. */
  subtitle?: string | undefined
  imageUrl?: string | undefined
  /** Opened when the person taps the card outside the buttons. */
  url?: string | undefined
  /** Up to 3. */
  buttons?: readonly PageButton[] | undefined
}

export interface PageCardsInput extends SendOptions {
  /** Between 1 and 10. Two or more become a carousel. */
  cards: readonly PageCard[]
}

function toCard(channel: PageChannel, card: PageCard): Json {
  if (card.title.trim() === '' || card.title.length > 80) {
    throw new TypeError('Card title must have between 1 and 80 characters')
  }
  if ((card.subtitle?.length ?? 0) > 80) {
    throw new TypeError('Card subtitle limit is 80 characters')
  }
  const buttons = card.buttons ?? []
  if (buttons.length > 3) throw new TypeError('Card: up to 3 buttons')
  if (!card.subtitle && !card.imageUrl && !card.url && buttons.length === 0) {
    throw new TypeError('Card needs a subtitle, an image, a url or a button besides the title')
  }
  if (card.imageUrl) assertUrl(card.imageUrl)
  if (card.url) assertUrl(card.url)
  return {
    title: card.title,
    ...(card.subtitle ? { subtitle: card.subtitle } : {}),
    ...(card.imageUrl ? { image_url: card.imageUrl } : {}),
    ...(card.url ? { default_action: { type: 'web_url', url: card.url } } : {}),
    ...(buttons.length > 0 ? { buttons: buttons.map((button) => toButton(channel, button)) } : {}),
  }
}

/** One card or a carousel, with image, link and buttons (Meta's generic template). */
export function buildPageCards(channel: PageChannel, input: PageCardsInput): Json {
  if (input.cards.length < 1 || input.cards.length > 10) {
    throw new TypeError('Cards: between 1 and 10 cards')
  }
  return withMessage(input, {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'generic',
        elements: input.cards.map((card) => toCard(channel, card)),
      },
    },
  })
}

export interface PagePrivateReplyInput {
  /** The comment being answered. */
  commentId?: string | undefined
  /** A post a visitor made on the Page. Messenger only. */
  postId?: string | undefined
  text: string
}

/**
 * Answers a comment in private. Meta accepts one message per comment, within 7 days (on an
 * Instagram Live, only during the broadcast). It does not open the 24 hour window: only the
 * person's answer does. Send it with `sendPagePrivateReply`.
 */
export function buildPagePrivateReply(channel: PageChannel, input: PagePrivateReplyInput): Json {
  if ((input.commentId === undefined) === (input.postId === undefined)) {
    throw new TypeError('Private reply needs exactly one of commentId or postId')
  }
  if (channel === 'instagram' && input.postId !== undefined) {
    throw new TypeError('Instagram private replies answer comments only')
  }
  const id = input.commentId ?? input.postId ?? ''
  if (!/^\d+(_\d+)*$/.test(id)) throw new TypeError('Invalid comment or post id')
  // Only for the checks on the text. This send has no scoped id and no messaging_type.
  const { message } = buildPageText(channel, { recipientId: '0', text: input.text })
  return {
    recipient: input.commentId === undefined ? { post_id: id } : { comment_id: id },
    message,
  }
}

/** Private replies go to `/{page-id}/messages`, on Instagram too, and not to `/me/messages`. */
export async function sendPagePrivateReply(
  pageClient: GraphClient,
  pageId: string,
  payload: Json,
): Promise<PageSendResult> {
  assertGraphId(pageId, 'pageId')
  const response = await pageClient.post(`${pageId}/messages`, { body: payload })
  return { messageId: str(response.message_id), recipientId: str(response.recipient_id), response }
}
