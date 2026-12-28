import { z } from 'zod'

const base64Key = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32 bytes in base64')

const int = (fallback: number, min = 1) => z.coerce.number().int().min(min).default(fallback)

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'silent']).default('info'),
    HOST: z.string().default('127.0.0.1'),
    PORT: int(3000),
    RUN_MODE: z.enum(['all', 'api', 'worker']).default('all'),
    DATABASE_URL: z.url(),
    PUBLIC_URL: z.url(),
    WEB_ORIGIN: z.url(),
    API_KEY: z.string().min(32),
    META_APP_ID: z.string().regex(/^\d+$/, 'must be the numeric app id'),
    META_APP_SECRET: z.string().min(16),
    META_GRAPH_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .optional(),
    META_PAGES_LOGIN_CONFIG_ID: z.string().regex(/^\d+$/).optional(),
    PAGE_COMMENTS: z.stringbool().default(false),
    PAGE_PORTFOLIOS: z.stringbool().default(true),
    WHATSAPP_VERIFY_TOKEN: z.string().min(16),
    INSTAGRAM_VERIFY_TOKEN: z.string().min(16),
    MESSENGER_VERIFY_TOKEN: z.string().min(16),
    OAUTH_STATE_SECRET: z.string().min(32),
    TOKEN_ENCRYPTION_KEY: base64Key,
    TOKEN_ENCRYPTION_KEY_ID: z
      .string()
      .regex(/^[a-z0-9]{1,16}$/)
      .default('k1'),
    TOKEN_ENCRYPTION_OLD_KEYS: z.string().default(''),
    WEBHOOK_BODY_LIMIT_BYTES: int(3 * 1024 * 1024),
    WORKER_CONCURRENCY: int(8),
    WORKER_POLL_MS: int(2000, 50),
    QUEUE_MAX_ATTEMPTS: int(6),
    INBOX_RETENTION_DAYS: int(30),
    HISTORY_IMPORT_DAYS: int(180),
    TOKEN_REFRESH_INTERVAL_HOURS: int(24),
  })
  .refine((env) => env.OAUTH_STATE_SECRET !== env.META_APP_SECRET, {
    path: ['OAUTH_STATE_SECRET'],
    message: 'must not be the app secret',
  })
  .refine((env) => env.API_KEY !== env.META_APP_SECRET, {
    path: ['API_KEY'],
    message: 'must not be the app secret',
  })

export type Env = z.infer<typeof schema>

/** Parses the environment. The error lists variable names only, never values. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source)
  if (parsed.success) return parsed.data
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
  throw new Error(`Invalid environment:\n  ${problems.join('\n  ')}`)
}

/** `id:base64key,id:base64key` into a map. Used for keys kept only to decrypt old values. */
export function parseOldKeys(value: string): Record<string, string> {
  const keys: Record<string, string> = {}
  for (const pair of value.split(',')) {
    const trimmed = pair.trim()
    if (trimmed === '') continue
    const separator = trimmed.indexOf(':')
    if (separator <= 0) throw new Error('TOKEN_ENCRYPTION_OLD_KEYS: expected id:key pairs')
    keys[trimmed.slice(0, separator)] = trimmed.slice(separator + 1)
  }
  return keys
}
