import { describe, expect, it } from 'vitest'
import { GraphNetworkError, toGraphApiError } from '../src/graph.js'
import {
  classifyRefreshFailure,
  expiryFromDebugToken,
  expiryFromExpiresIn,
  needsReconnect,
  shouldRefreshToken,
  tokenStatus,
} from '../src/tokens.js'
import {
  CUSTOMER_SERVICE_WINDOW_MS,
  canSend,
  HUMAN_AGENT_WINDOW_MS,
  messagingWindow,
} from '../src/window.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const now = Date.UTC(2026, 2, 10, 12, 0, 0)

describe('messagingWindow', () => {
  it('is open for 24 hours after the last customer message', () => {
    const status = messagingWindow({ channel: 'whatsapp', lastInboundAt: now - 23 * HOUR, now })
    expect(status).toEqual({
      state: 'open',
      expiresAt: now + HOUR,
      humanAgentExpiresAt: null,
      remainingMs: HOUR,
    })
  })

  it('closes exactly at 24 hours on WhatsApp', () => {
    expect(
      messagingWindow({ channel: 'whatsapp', lastInboundAt: now - CUSTOMER_SERVICE_WINDOW_MS, now })
        .state,
    ).toBe('closed')
    expect(
      messagingWindow({
        channel: 'whatsapp',
        lastInboundAt: now - CUSTOMER_SERVICE_WINDOW_MS + 1,
        now,
      }).state,
    ).toBe('open')
    expect(
      messagingWindow({ channel: 'whatsapp', lastInboundAt: now - 3 * DAY, now }).remainingMs,
    ).toBe(0)
  })

  it('offers the 7 day human agent period on Instagram and Messenger', () => {
    for (const channel of ['instagram', 'messenger'] as const) {
      const status = messagingWindow({ channel, lastInboundAt: now - 2 * DAY, now })
      expect(status.state).toBe('human_agent')
      expect(status.humanAgentExpiresAt).toBe(now - 2 * DAY + HUMAN_AGENT_WINDOW_MS)
      expect(status.remainingMs).toBe(5 * DAY)
      expect(messagingWindow({ channel, lastInboundAt: now - 7 * DAY, now }).state).toBe('closed')
    }
  })

  it('is closed when the customer never wrote or the date is unreadable', () => {
    for (const lastInboundAt of [null, undefined, 'not a date', Number.NaN]) {
      expect(messagingWindow({ channel: 'messenger', lastInboundAt, now })).toEqual({
        state: 'closed',
        expiresAt: null,
        humanAgentExpiresAt: null,
        remainingMs: 0,
      })
    }
  })

  it('accepts Date, ISO strings and a safety margin for queued sends', () => {
    const last = new Date(now - 23.75 * HOUR)
    expect(
      messagingWindow({ channel: 'whatsapp', lastInboundAt: last, now: new Date(now) }).state,
    ).toBe('open')
    expect(
      messagingWindow({
        channel: 'whatsapp',
        lastInboundAt: last.toISOString(),
        now,
        safetyMarginMs: 30 * 60_000,
      }).state,
    ).toBe('closed')
    expect(messagingWindow({ channel: 'whatsapp', lastInboundAt: Date.now() - HOUR }).state).toBe(
      'open',
    )
  })
})

describe('canSend', () => {
  it('lets free form and reactions through inside the window', () => {
    for (const channel of ['whatsapp', 'instagram', 'messenger'] as const) {
      expect(canSend({ channel, kind: 'free_form', lastInboundAt: now - HOUR, now })).toEqual({
        allowed: true,
        tag: null,
      })
      expect(canSend({ channel, kind: 'reaction', lastInboundAt: now - HOUR, now })).toEqual({
        allowed: true,
        tag: null,
      })
    }
  })

  it('points WhatsApp to a template outside the window, and always allows templates', () => {
    expect(
      canSend({ channel: 'whatsapp', kind: 'free_form', lastInboundAt: now - 2 * DAY, now }),
    ).toEqual({
      allowed: false,
      reason: 'outside_window',
      alternative: 'template',
    })
    expect(
      canSend({ channel: 'whatsapp', kind: 'reaction', lastInboundAt: now - 2 * DAY, now }),
    ).toEqual({
      allowed: false,
      reason: 'outside_window',
      alternative: null,
    })
    expect(canSend({ channel: 'whatsapp', kind: 'template', lastInboundAt: null, now })).toEqual({
      allowed: true,
      tag: null,
    })
    expect(
      canSend({ channel: 'whatsapp', kind: 'human_agent', lastInboundAt: now - HOUR, now }),
    ).toEqual({
      allowed: false,
      reason: 'not_supported',
      alternative: 'template',
    })
  })

  it('requires the HUMAN_AGENT tag between 24 hours and 7 days on the Page channels', () => {
    const base = { channel: 'instagram', lastInboundAt: now - 3 * DAY, now } as const
    expect(canSend({ ...base, kind: 'free_form' })).toEqual({
      allowed: false,
      reason: 'outside_window',
      alternative: 'human_agent',
    })
    expect(canSend({ ...base, kind: 'human_agent' })).toEqual({ allowed: true, tag: 'HUMAN_AGENT' })
    expect(canSend({ ...base, kind: 'reaction' })).toEqual({
      allowed: false,
      reason: 'outside_window',
      alternative: null,
    })
    expect(canSend({ ...base, kind: 'human_agent', lastInboundAt: now - HOUR })).toEqual({
      allowed: true,
      tag: null,
    })
  })

  it('refuses everything after 7 days and has no templates on the Page channels', () => {
    expect(
      canSend({ channel: 'messenger', kind: 'human_agent', lastInboundAt: now - 8 * DAY, now }),
    ).toEqual({
      allowed: false,
      reason: 'outside_window',
      alternative: null,
    })
    expect(canSend({ channel: 'messenger', kind: 'template', lastInboundAt: now, now })).toEqual({
      allowed: false,
      reason: 'not_supported',
      alternative: null,
    })
  })
})

describe('tokens', () => {
  it('reads debug_token seconds, where 0 means never', () => {
    expect(expiryFromDebugToken(1767268800)?.toISOString()).toBe('2026-01-01T12:00:00.000Z')
    expect(expiryFromDebugToken(0)).toBeNull()
    expect(expiryFromDebugToken(null)).toBeNull()
    expect(expiryFromDebugToken(undefined)).toBeNull()
  })

  it('turns expires_in into a date', () => {
    expect(expiryFromExpiresIn(60, now)?.getTime()).toBe(now + 60_000)
    expect(expiryFromExpiresIn(null, now)).toBeNull()
    expect(expiryFromExpiresIn(0, now)).toBeNull()
    expect(expiryFromExpiresIn(10)?.getTime()).toBeGreaterThan(Date.now())
  })

  it('classifies the life of a token', () => {
    expect(tokenStatus({ expiresAt: null, now })).toEqual({
      state: 'never_expires',
      remainingMs: null,
    })
    expect(tokenStatus({ expiresAt: now + 30 * DAY, now })).toEqual({
      state: 'valid',
      remainingMs: 30 * DAY,
    })
    expect(tokenStatus({ expiresAt: now + 10 * DAY, now }).state).toBe('expiring')
    expect(tokenStatus({ expiresAt: new Date(now + 5 * DAY), now: new Date(now) }).state).toBe(
      'expiring',
    )
    expect(tokenStatus({ expiresAt: now + 5 * DAY, now, thresholdDays: 3 }).state).toBe('valid')
    expect(tokenStatus({ expiresAt: now - 1, now })).toEqual({ state: 'expired', remainingMs: 0 })
    expect(tokenStatus({ expiresAt: new Date(now + DAY).toISOString() }).state).toBeDefined()
  })

  it('refreshes only tokens that are close to expiring', () => {
    expect(shouldRefreshToken({ expiresAt: now + 9 * DAY, now })).toBe(true)
    expect(shouldRefreshToken({ expiresAt: now + 40 * DAY, now })).toBe(false)
    expect(shouldRefreshToken({ expiresAt: null, now })).toBe(false)
    expect(shouldRefreshToken({ expiresAt: now - DAY, now })).toBe(false)
    expect(needsReconnect({ expiresAt: now - DAY, now })).toBe(true)
    expect(needsReconnect({ expiresAt: null, now })).toBe(false)
  })

  it('only calls a token dead on codes 190 and 102, never on a transient failure', () => {
    expect(
      classifyRefreshFailure(toGraphApiError(401, { error: { code: 190, error_subcode: 460 } })),
    ).toBe('token_dead')
    expect(classifyRefreshFailure(toGraphApiError(400, { error: { code: 102 } }))).toBe(
      'token_dead',
    )
    expect(classifyRefreshFailure(toGraphApiError(400, { error: { code: 4 } }))).toBe('transient')
    expect(classifyRefreshFailure(toGraphApiError(503, null))).toBe('transient')
    expect(classifyRefreshFailure(toGraphApiError(400, { error: { code: 100 } }))).toBe('unknown')
    // The exchange answers 101 to an app id Meta does not know. That is not about the token.
    expect(classifyRefreshFailure(toGraphApiError(400, { error: { code: 101 } }))).toBe('unknown')
    expect(classifyRefreshFailure(new GraphNetworkError('timeout', 'GET', 'me'))).toBe('transient')
    expect(classifyRefreshFailure(new Error('x'))).toBe('unknown')
    expect(classifyRefreshFailure(null)).toBe('unknown')
  })
})
