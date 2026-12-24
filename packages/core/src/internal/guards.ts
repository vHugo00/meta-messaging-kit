export type Json = Record<string, unknown>

export function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function rec(value: unknown): Json {
  return isRecord(value) ? value : {}
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** Trimmed, non empty string. Numbers are accepted because Meta sends ids both ways. */
export function str(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** String content kept exactly as received (message bodies must not be trimmed). */
export function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

export function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function digits(value: unknown): string | null {
  const raw = str(value)
  if (raw === null) return null
  const only = raw.replace(/\D/g, '')
  return only === '' ? null : only
}

/**
 * Meta sends epoch seconds in some webhooks and milliseconds in others (Instagram does both),
 * as a number or as a string. Anything below 1e12 is taken as seconds.
 */
export function toMillis(value: unknown): number | null {
  const parsed = num(value)
  if (parsed === null || parsed <= 0) return null
  return parsed < 1e12 ? Math.round(parsed * 1000) : Math.round(parsed)
}
