import type { Channel } from './events.js'

export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000
export const HUMAN_AGENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export type Instant = Date | number | string | null | undefined

function toMs(value: Instant): number | null {
  if (value === null || value === undefined) return null
  const ms =
    value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export interface WindowInput {
  channel: Channel
  /**
   * When the CUSTOMER last wrote to this business account (phone number, Page or Instagram
   * account). Messages sent by the business do not open or extend the window.
   */
  lastInboundAt: Instant
  now?: Instant
  /**
   * Treat the window as closed this long before it really ends. Use it when the send goes
   * through a queue: a message accepted at 23h59 may reach Meta after the window closed.
   */
  safetyMarginMs?: number | undefined
}

export type WindowState = 'open' | 'human_agent' | 'closed'

export interface WindowStatus {
  /**
   * `open`: free form messages allowed. `human_agent`: Instagram and Messenger only, a human
   * may still answer with the HUMAN_AGENT tag. `closed`: WhatsApp needs an approved template,
   * the other channels cannot send at all.
   */
  state: WindowState
  /** Epoch milliseconds when free form messaging ends. `null` when the customer never wrote. */
  expiresAt: number | null
  humanAgentExpiresAt: number | null
  remainingMs: number
}

export function messagingWindow(input: WindowInput): WindowStatus {
  const last = toMs(input.lastInboundAt)
  const now = toMs(input.now) ?? Date.now()
  const margin = Math.max(0, input.safetyMarginMs ?? 0)
  if (last === null) {
    return { state: 'closed', expiresAt: null, humanAgentExpiresAt: null, remainingMs: 0 }
  }
  const expiresAt = last + CUSTOMER_SERVICE_WINDOW_MS
  // WhatsApp has no human agent extension: outside 24 hours only a template reopens the chat.
  const humanAgentExpiresAt = input.channel === 'whatsapp' ? null : last + HUMAN_AGENT_WINDOW_MS
  const effectiveNow = now + margin
  let state: WindowState = 'closed'
  if (effectiveNow < expiresAt) state = 'open'
  else if (humanAgentExpiresAt !== null && effectiveNow < humanAgentExpiresAt) state = 'human_agent'
  const end = state === 'human_agent' ? (humanAgentExpiresAt as number) : expiresAt
  return { state, expiresAt, humanAgentExpiresAt, remainingMs: Math.max(0, end - effectiveNow) }
}

export type OutboundKind = 'free_form' | 'template' | 'reaction' | 'human_agent'

export type SendDecision =
  | { allowed: true; tag: 'HUMAN_AGENT' | null }
  | {
      allowed: false
      reason: 'outside_window' | 'not_supported'
      /** What would make the send possible. */
      alternative: 'template' | 'human_agent' | null
    }

export interface CanSendInput extends WindowInput {
  kind: OutboundKind
}

/**
 * Applies the 24 hour rule before a send. `human_agent` means a person (never automation) is
 * answering on Instagram or Messenger, which Meta allows for 7 days with the HUMAN_AGENT tag.
 */
export function canSend(input: CanSendInput): SendDecision {
  const { channel, kind } = input
  const status = messagingWindow(input)
  if (kind === 'template') {
    return channel === 'whatsapp'
      ? { allowed: true, tag: null }
      : { allowed: false, reason: 'not_supported', alternative: null }
  }
  if (kind === 'human_agent' && channel === 'whatsapp') {
    return { allowed: false, reason: 'not_supported', alternative: 'template' }
  }
  if (status.state === 'open') return { allowed: true, tag: null }
  if (channel === 'whatsapp') {
    // Reactions are service messages too: they only go out inside the window.
    return {
      allowed: false,
      reason: 'outside_window',
      alternative: kind === 'reaction' ? null : 'template',
    }
  }
  if (status.state === 'human_agent') {
    return kind === 'human_agent'
      ? { allowed: true, tag: 'HUMAN_AGENT' }
      : {
          allowed: false,
          reason: 'outside_window',
          alternative: kind === 'reaction' ? null : 'human_agent',
        }
  }
  return { allowed: false, reason: 'outside_window', alternative: null }
}
