import { GraphApiError } from './graph.js'
import type { Instant } from './window.js'

export const LONG_LIVED_TOKEN_DAYS = 60
export const DEFAULT_REFRESH_THRESHOLD_DAYS = 10

const DAY_MS = 24 * 60 * 60 * 1000

function toMs(value: Instant): number | null {
  if (value === null || value === undefined) return null
  const ms =
    value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

/** `debug_token.expires_at` is in seconds and `0` means the token never expires. */
export function expiryFromDebugToken(expiresAtSeconds: number | null | undefined): Date | null {
  if (
    typeof expiresAtSeconds !== 'number' ||
    !Number.isFinite(expiresAtSeconds) ||
    expiresAtSeconds <= 0
  ) {
    return null
  }
  return new Date(expiresAtSeconds * 1000)
}

/** Turns the `expires_in` of a token response into a date. Missing means it does not expire. */
export function expiryFromExpiresIn(
  expiresInSeconds: number | null | undefined,
  now: Instant = Date.now(),
): Date | null {
  if (
    typeof expiresInSeconds !== 'number' ||
    !Number.isFinite(expiresInSeconds) ||
    expiresInSeconds <= 0
  ) {
    return null
  }
  return new Date((toMs(now) ?? Date.now()) + expiresInSeconds * 1000)
}

export type TokenState = 'never_expires' | 'valid' | 'expiring' | 'expired'

export interface TokenStatus {
  state: TokenState
  /** `null` for tokens that never expire. */
  remainingMs: number | null
}

export interface TokenStatusInput {
  /** `null` means the token never expires (system user tokens, some business tokens). */
  expiresAt: Instant
  now?: Instant
  thresholdDays?: number | undefined
}

export function tokenStatus(input: TokenStatusInput): TokenStatus {
  const expiresAt = toMs(input.expiresAt)
  if (expiresAt === null) return { state: 'never_expires', remainingMs: null }
  const remainingMs = expiresAt - (toMs(input.now) ?? Date.now())
  if (remainingMs <= 0) return { state: 'expired', remainingMs: 0 }
  const threshold = (input.thresholdDays ?? DEFAULT_REFRESH_THRESHOLD_DAYS) * DAY_MS
  return { state: remainingMs <= threshold ? 'expiring' : 'valid', remainingMs }
}

/**
 * `true` when a 60 day token should be renewed now. An expired token cannot be exchanged any
 * more, so it is not "refreshable": the account has to connect again.
 */
export function shouldRefreshToken(input: TokenStatusInput): boolean {
  return tokenStatus(input).state === 'expiring'
}

export function needsReconnect(input: TokenStatusInput): boolean {
  return tokenStatus(input).state === 'expired'
}

export type RefreshFailure = 'token_dead' | 'transient' | 'unknown'

// 190: expired, revoked or password changed. 102: the login session behind the token is gone.
const DEAD_TOKEN_CODES: ReadonlySet<number> = new Set([190, 102])

/**
 * Tells a dead token from a bad day at Meta. Only `token_dead` justifies deactivating a
 * connection; a rate limit or a 5xx during the refresh job must leave it alone and try again
 * later.
 */
export function classifyRefreshFailure(error: unknown): RefreshFailure {
  if (error instanceof GraphApiError) {
    if (error.code !== null && DEAD_TOKEN_CODES.has(error.code)) return 'token_dead'
    return error.isTransient ? 'transient' : 'unknown'
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { isTransient?: unknown }).isTransient === true
  ) {
    return 'transient'
  }
  return 'unknown'
}
