import type { MessagingEvent } from './events.js'
import type { GraphClient } from './graph.js'
import type { Json } from './internal/guards.js'
import {
  INSTAGRAM_DEFAULT_FIELDS,
  getUserProfile as lookupProfile,
  type UserProfile,
} from './pages/connection.js'
import {
  buildPageButtons,
  buildPageCards,
  buildPagePrivateReply,
  buildPageQuickReplies,
  type PageButtonsInput,
  type PageCardsInput,
  type PagePrivateReplyInput,
  type PageQuickRepliesInput,
} from './pages/interactive.js'
import {
  buildPageAttachment,
  buildPageReaction,
  buildPageText,
  type PageAttachmentInput,
  type PageReactionInput,
  type PageTextInput,
  splitText as splitForChannel,
  type UploadAttachmentInput,
  uploadAttachment as uploadForChannel,
} from './pages/send.js'
import { parsePageWebhook } from './pages/webhook.js'

export * from './pages/connection.js'
export {
  type PageButton,
  type PageButtonsInput,
  type PageCard,
  type PageCardsInput,
  type PagePrivateReplyInput,
  type PageQuickRepliesInput,
  type PageQuickReply,
  sendPagePrivateReply as sendPrivateReply,
} from './pages/interactive.js'
export {
  buildSenderAction,
  type MessageTag,
  type PageAttachmentInput,
  type PageAttachmentType,
  type PageReactionInput,
  type PageSendResult,
  type PageTextInput,
  type SendOptions,
  sendPageMessage as sendMessage,
  TEXT_LIMITS,
  type UploadAttachmentInput,
} from './pages/send.js'

const CHANNEL = 'instagram' as const

/** Value of `object` in Instagram webhook bodies. */
export const WEBHOOK_OBJECT = 'instagram'

export const DEFAULT_SUBSCRIBED_FIELDS = INSTAGRAM_DEFAULT_FIELDS

/** Parses an Instagram webhook body into normalized events. Never throws. */
export function parseWebhook(body: unknown): MessagingEvent[] {
  return parsePageWebhook(CHANNEL, body)
}

export function splitText(value: string | null | undefined): string[] {
  return splitForChannel(CHANNEL, value)
}

export function buildText(input: PageTextInput): Json {
  return buildPageText(CHANNEL, input)
}

export function buildAttachment(input: PageAttachmentInput): Json {
  return buildPageAttachment(input)
}

export function buildQuickReplies(input: PageQuickRepliesInput): Json {
  return buildPageQuickReplies(CHANNEL, input)
}

export function buildButtons(input: PageButtonsInput): Json {
  return buildPageButtons(CHANNEL, input)
}

export function buildCards(input: PageCardsInput): Json {
  return buildPageCards(CHANNEL, input)
}

export function buildPrivateReply(input: PagePrivateReplyInput): Json {
  return buildPagePrivateReply(CHANNEL, input)
}

export function buildReaction(input: PageReactionInput): Json | null {
  return buildPageReaction(CHANNEL, input)
}

export function getUserProfile(
  pageClient: GraphClient,
  scopedUserId: string,
): Promise<UserProfile | null> {
  return lookupProfile(pageClient, CHANNEL, scopedUserId)
}

export function uploadAttachment(
  pageClient: GraphClient,
  input: UploadAttachmentInput,
): Promise<string> {
  return uploadForChannel(pageClient, CHANNEL, input)
}

export { INSTAGRAM_AUDIO_TYPES, instagramPlaysAudio } from './pages/send.js'
