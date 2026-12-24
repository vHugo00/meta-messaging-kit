import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import { type Channel, signature } from '@meta-messaging-kit/core'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import pino from 'pino'
import { inject } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { type AppContext, loadAccountId, pinContext, tokenContext } from '../../src/context.ts'
import { createDb, type Sql } from '../../src/db.ts'
import { type Env, loadEnv } from '../../src/env.ts'
import { loggerOptions } from '../../src/logger.ts'
import { createVault } from '../../src/vault.ts'
import { FakeGraph } from './fake-graph.ts'

export const databaseUrl = inject('databaseUrl')

export const TEST_KEY = Buffer.alloc(32, 7).toString('base64')
export const APP_ID = '100000000000001'
export const APP_SECRET = 'app-secret-for-tests-0123456789'
export const API_KEY = 'api-key-for-tests-0123456789abcdef0123'
export const PHONE_NUMBER_ID = '200000000000001'
export const WABA_ID = '300000000000001'
export const PAGE_ID = '400000000000001'
export const INSTAGRAM_ID = '500000000000001'
export const CUSTOMER = '15551230001'
/** App scoped id of the person who logs in. */
export const USER_ID = '700000000000001'

export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'info',
    DATABASE_URL: databaseUrl ?? 'postgres://kit:kit@127.0.0.1:54329/unused_test',
    PUBLIC_URL: 'https://api.example.com',
    WEB_ORIGIN: 'https://app.example.com',
    API_KEY,
    META_APP_ID: APP_ID,
    META_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: 'verify-whatsapp-0123456789',
    INSTAGRAM_VERIFY_TOKEN: 'verify-instagram-0123456789',
    MESSENGER_VERIFY_TOKEN: 'verify-messenger-0123456789',
    OAUTH_STATE_SECRET: 'state-secret-for-tests-0123456789abcdef',
    TOKEN_ENCRYPTION_KEY: TEST_KEY,
    WORKER_POLL_MS: '200',
    ...overrides,
  })
}

export interface Harness {
  ctx: AppContext
  sql: Sql
  app: FastifyInstance
  graph: FakeGraph
  /** Everything the server logged, as text. */
  logs(): string
  reset(): Promise<void>
  close(): Promise<void>
  addConnection(input?: Partial<ConnectionSeed>): Promise<string>
  /** A second tenant, whose rows nothing here may touch. Lasts until the next `reset`. */
  addOtherAccount(): Promise<string>
  postWebhook(channel: Channel, body: unknown): Promise<{ statusCode: number; body: string }>
  api(
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<LightMyRequestResponse>
}

interface ConnectionSeed {
  channel: Channel
  externalAccountId: string
  externalParentId: string | null
  token: string
  tokenExpiresAt: Date | null
  authorizedByUserId: string | null
  /** `false` when `debug_token` did not answer at the login. */
  tokenChecked: boolean
  status: string
  statusReason: string | null
  /** WhatsApp two step PIN, stored encrypted. */
  pin: string | null
}

export async function createHarness(): Promise<Harness> {
  if (databaseUrl === null) throw new Error('no test database')
  const env = testEnv()
  const sql = createDb(databaseUrl, { max: 20 })
  const lines: string[] = []
  const sink = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  const graph = new FakeGraph()
  const ctx: AppContext = {
    env,
    sql,
    vault: createVault({ currentKeyId: 'k1', keys: { k1: TEST_KEY } }),
    fetch: graph.fetch,
    log: pino(loggerOptions('info'), sink),
    accountId: await loadAccountId(sql),
  }
  const app = await buildApp(ctx)
  await app.ready()

  const harness: Harness = {
    ctx,
    sql,
    app,
    graph,
    logs: () => lines.join(''),
    async reset() {
      graph.reset()
      lines.length = 0
      await sql`
        truncate comments, connections, app_syncs, contacts, oauth_nonces, page_selections, conversations, messages,
          pending_statuses, queue_lanes, inbox, outbox, deletion_requests restart identity cascade`
      await sql`delete from accounts where id <> ${ctx.accountId}`
    },
    async close() {
      await app.close()
      await sql.end({ timeout: 5 })
    },
    async addConnection(input = {}) {
      const id = randomUUID()
      const seed: ConnectionSeed = {
        channel: 'whatsapp',
        externalAccountId: PHONE_NUMBER_ID,
        externalParentId: WABA_ID,
        token: 'TOKEN_OF_THE_CONNECTION',
        tokenExpiresAt: null,
        authorizedByUserId: null,
        tokenChecked: true,
        status: 'active',
        statusReason: null,
        pin: null,
        ...input,
      }
      await sql`
        insert into connections
          (id, account_id, channel, external_account_id, external_parent_id, encrypted_token,
           encrypted_pin, token_expires_at, token_checked_at, authorized_by_user_id, status,
           status_reason)
        values
          (${id}, ${ctx.accountId}, ${seed.channel}, ${seed.externalAccountId},
           ${seed.externalParentId}, ${ctx.vault.encrypt(seed.token, tokenContext(id))},
           ${seed.pin === null ? null : ctx.vault.encrypt(seed.pin, pinContext(id))},
           ${seed.tokenExpiresAt}, ${seed.tokenChecked ? new Date() : null},
           ${seed.authorizedByUserId}, ${seed.status}, ${seed.statusReason})`
      return id
    },
    async addOtherAccount() {
      const id = randomUUID()
      await sql`insert into accounts (id, name) values (${id}, 'other')`
      return id
    },
    async postWebhook(channel, body) {
      const payload = typeof body === 'string' ? body : JSON.stringify(body)
      const response = await app.inject({
        method: 'POST',
        url: `/webhooks/${channel}`,
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': await signature.signPayload(payload, APP_SECRET),
        },
        payload,
      })
      return { statusCode: response.statusCode, body: response.body }
    },
    async api(method, url, body, headers = {}) {
      return app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${API_KEY}`, ...headers },
        ...(body === undefined ? {} : { payload: body as object }),
      })
    },
  }
  return harness
}

/** What `debug_token` answers for a good token of this app. `0` means it never expires. */
export function debugTokenAnswer(expiresAt: number, override: Record<string, unknown> = {}) {
  return {
    data: {
      app_id: APP_ID,
      type: 'USER',
      is_valid: true,
      user_id: USER_ID,
      expires_at: Math.floor(expiresAt / 1000),
      scopes: [
        'pages_show_list',
        'pages_messaging',
        'pages_manage_metadata',
        'instagram_basic',
        'instagram_manage_messages',
      ],
      ...override,
    },
  }
}

let sequence = 0

/** `type` and the part it names, as they come inside a message of WhatsApp. */
type WhatsAppContent = { type: string } & Record<string, unknown>

/** A WhatsApp webhook the way Meta sends it: a text message, unless `content` says otherwise. */
export function whatsappMessage(
  options: {
    id?: string
    from?: string
    /** Names the person by this id alone, as Meta does when the phone number is hidden. */
    userId?: string
    text?: string
    content?: WhatsAppContent
    at?: number
    phoneNumberId?: string
  } = {},
) {
  sequence += 1
  const from = options.from ?? CUSTOMER
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA_ID,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '15550001111',
                phone_number_id: options.phoneNumberId ?? PHONE_NUMBER_ID,
              },
              contacts: [
                {
                  profile: { name: 'Maria Example' },
                  ...(options.userId ? { user_id: options.userId } : { wa_id: from }),
                },
              ],
              messages: [
                {
                  ...(options.userId ? { from_user_id: options.userId } : { from }),
                  id: options.id ?? `wamid.TEST${sequence}`,
                  timestamp: String(Math.floor((options.at ?? Date.now()) / 1000)),
                  ...(options.content ?? { type: 'text', text: { body: options.text ?? 'Hello' } }),
                },
              ],
            },
          },
        ],
      },
    ],
  }
}

export function whatsappStatus(
  id: string,
  status: string,
  options: { recipient?: string; at?: number; errorCode?: number } = {},
) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA_ID,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550001111', phone_number_id: PHONE_NUMBER_ID },
              statuses: [
                {
                  id,
                  status,
                  timestamp: String(Math.floor((options.at ?? Date.now()) / 1000)),
                  recipient_id: options.recipient ?? CUSTOMER,
                  ...(options.errorCode
                    ? { errors: [{ code: options.errorCode, title: 'Simulated' }] }
                    : {}),
                },
              ],
            },
          },
        ],
      },
    ],
  }
}

/**
 * An event about the whole WhatsApp Business Account: it names no phone number. `PARTNER_*`
 * comes under the id of the partner's business; the others, under the id of the WABA.
 */
export function whatsappAccountUpdate(event: string, options: { at?: number } = {}) {
  const forPartner = event.startsWith('PARTNER_')
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: forPartner ? '900000000000009' : WABA_ID,
        time: Math.floor((options.at ?? Date.now()) / 1000),
        changes: [
          {
            field: 'account_update',
            value: forPartner ? { event, waba_info: { waba_id: WABA_ID } } : { event },
          },
        ],
      },
    ],
  }
}

export function messengerMessage(options: { mid?: string; from?: string; at?: number } = {}) {
  sequence += 1
  const at = options.at ?? Date.now()
  return {
    object: 'page',
    entry: [
      {
        id: PAGE_ID,
        time: at,
        messaging: [
          {
            sender: { id: options.from ?? '600000000000001' },
            recipient: { id: PAGE_ID },
            timestamp: at,
            message: { mid: options.mid ?? `m_TEST${sequence}`, text: 'Hi there' },
          },
        ],
      },
    ],
  }
}

/** One `messaging` item wrapped the way Meta delivers it for a Page or an Instagram account. */
export function pageWebhook(channel: 'messenger' | 'instagram', item: Record<string, unknown>) {
  const id = channel === 'messenger' ? PAGE_ID : INSTAGRAM_ID
  return {
    object: channel === 'messenger' ? 'page' : 'instagram',
    entry: [{ id, time: item.timestamp ?? Date.now(), messaging: [item] }],
  }
}

/**
 * What the business did in the WhatsApp Business app (coexistence): a text message, unless
 * `content` says otherwise.
 */
export function whatsappEcho(options: {
  id: string
  to?: string
  at?: number
  content?: WhatsAppContent
}) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA_ID,
        changes: [
          {
            field: 'smb_message_echoes',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550001111', phone_number_id: PHONE_NUMBER_ID },
              message_echoes: [
                {
                  from: '15550001111',
                  to: options.to ?? CUSTOMER,
                  id: options.id,
                  timestamp: String(Math.floor((options.at ?? Date.now()) / 1000)),
                  ...(options.content ?? { type: 'text', text: { body: 'Typed on the phone' } }),
                },
              ],
            },
          },
        ],
      },
    ],
  }
}
