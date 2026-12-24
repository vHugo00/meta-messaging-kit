import type { Party } from '../events.js'
import { arr, digits, rec, str } from '../internal/guards.js'

// Business scoped user id: country prefix, a dot and an opaque id. Three segments (for example
// "BR.ENT.x") is a parent id from another programme and must not be used as identity.
const BSUID = /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/

export function isBsuid(value: unknown): value is string {
  return typeof value === 'string' && BSUID.test(value.trim())
}

function bsuid(value: unknown): string | null {
  const raw = str(value)
  return raw !== null && isBsuid(raw) ? raw : null
}

/**
 * Resolves who sent a message. When the user has a username Meta OMITS `from` and
 * `contacts[].wa_id` and sends only the BSUID (`from_user_id`, `contacts[].user_id`), so an
 * integration keyed on phone alone silently loses those messages.
 */
export function resolveSender(message: unknown, contacts: unknown): Party | null {
  const msg = rec(message)
  const phoneOfMessage = digits(msg.from)
  const userIdOfMessage = bsuid(msg.from_user_id)
  const list = arr(contacts).map(rec)

  let contact = list.find((c) => userIdOfMessage !== null && bsuid(c.user_id) === userIdOfMessage)
  contact ??= list.find((c) => phoneOfMessage !== null && digits(c.wa_id) === phoneOfMessage)
  if (contact === undefined && list.length === 1) {
    const only = list[0] ?? {}
    const otherUser = bsuid(only.user_id)
    const otherPhone = digits(only.wa_id)
    const conflict =
      (userIdOfMessage !== null && otherUser !== null && otherUser !== userIdOfMessage) ||
      (phoneOfMessage !== null && otherPhone !== null && otherPhone !== phoneOfMessage)
    if (!conflict) contact = only
  }

  const phone = phoneOfMessage ?? digits(contact?.wa_id)
  const userId = userIdOfMessage ?? bsuid(contact?.user_id)
  const id = phone ?? userId
  if (id === null) return null
  const profile = rec(contact?.profile)
  return { id, phone, userId, username: str(profile.username), name: str(profile.name) }
}

/** Builds a `Party` for a recipient given as phone number or BSUID. */
export function partyFromAddress(phoneValue: unknown, userIdValue?: unknown): Party | null {
  const userId = bsuid(userIdValue) ?? bsuid(phoneValue)
  const phone = bsuid(phoneValue) === null ? digits(phoneValue) : null
  const id = phone ?? userId
  return id === null ? null : { id, phone, userId, username: null, name: null }
}

/**
 * Cleans a destination typed by a person. Returns digits for a phone number, or the BSUID
 * untouched. `null` when nothing usable is left.
 */
export function normalizeRecipient(value: unknown): string | null {
  const raw = str(value)
  if (raw === null) return null
  return isBsuid(raw) ? raw : digits(raw)
}

/** A BSUID goes in `recipient`; a phone number goes in `to`. */
export function recipientField(destination: string): { to: string } | { recipient: string } {
  return isBsuid(destination) ? { recipient: destination.trim() } : { to: destination }
}

/**
 * Both spellings of a Brazilian mobile number. Meta normalizes inbound `wa_id` to 12 digits
 * (without the ninth digit) and lists numbers that way, while people type 13 digits, so plain
 * equality misses the match.
 */
export function brazilianNumberVariants(phone: string): string[] {
  const only = phone.replace(/\D/g, '')
  if (!only.startsWith('55')) return [only]
  const area = only.slice(2, 4)
  const local = only.slice(4)
  if (only.length === 13 && local.startsWith('9')) return [only, `55${area}${local.slice(1)}`]
  if (only.length === 12 && /^[6-9]/.test(local)) return [only, `55${area}9${local}`]
  return [only]
}

export function samePhoneLine(a: string, b: string): boolean {
  const left = brazilianNumberVariants(a)
  return brazilianNumberVariants(b).some((variant) => left.includes(variant))
}
