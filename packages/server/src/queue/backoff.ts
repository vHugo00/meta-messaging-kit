export interface BackoffOptions {
  baseMs?: number
  maxMs?: number
  random?: () => number
}

/**
 * Exponential backoff with jitter: attempt 1 waits around `baseMs`, each next one doubles, up
 * to `maxMs`. The wait is drawn between half and the full value, so events that failed
 * together do not come back together.
 */
export function backoffDelay(attempt: number, options: BackoffOptions = {}): number {
  const base = options.baseMs ?? 2000
  const max = options.maxMs ?? 10 * 60 * 1000
  const random = options.random ?? Math.random
  const ceiling = Math.min(max, base * 2 ** Math.max(0, attempt - 1))
  return Math.round(ceiling / 2 + random() * (ceiling / 2))
}
