import type { LoggerOptions } from 'pino'

const SECRET_PATHS = [
  'authorization',
  'cookie',
  'x-hub-signature',
  'x-hub-signature-256',
  'accessToken',
  'access_token',
  'token',
  'encryptedToken',
  'encrypted_token',
  'appSecret',
  'signature',
  'signedRequest',
  'signed_request',
  'code',
  'state',
  // Message bodies and webhook payloads carry names, phone numbers and text.
  'body',
  'rawBody',
  'payload',
  'content',
  'text',
  'event',
  'raw',
]

function quote(path: string): string {
  return /^[a-zA-Z_]\w*$/.test(path) ? path : `["${path}"]`
}

/**
 * Logs carry ids and codes only. The redaction list is a safety net for objects passed by
 * mistake; the request serializer below is what keeps query strings out, since they hold the
 * verify token of the webhook handshake and the OAuth code.
 */
export function loggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: {
      paths: SECRET_PATHS.flatMap((path) => {
        const key = quote(path)
        const nested = key.startsWith('[') ? key : `.${key}`
        return [key, `*${nested}`, `*.*${nested}`, `req.headers${nested}`]
      }),
      censor: '[redacted]',
    },
    serializers: {
      req(request: { method?: string; url?: string; id?: unknown }) {
        return {
          id: request.id,
          method: request.method,
          path: typeof request.url === 'string' ? request.url.split('?')[0] : undefined,
        }
      },
      err(error: unknown) {
        // Never the message of an arbitrary error: drivers and HTTP clients put values in it.
        const e = error as { name?: unknown; code?: unknown; reason?: unknown } | null
        return { name: e?.name, code: e?.code, reason: e?.reason }
      },
    },
  }
}
