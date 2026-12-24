import {
  type Channel,
  createGraphClient,
  type FetchLike,
  type GraphClient,
} from '@meta-messaging-kit/core'
import type { Logger } from 'pino'
import type { Sql } from './db.ts'
import type { Env } from './env.ts'
import type { Vault } from './vault.ts'

export interface AppContext {
  env: Env
  sql: Sql
  vault: Vault
  /** Every call to Meta goes through this, so tests replace it with a fake Graph API. */
  fetch: FetchLike
  log: Logger
  /** The single tenant. Every query filters by it. */
  accountId: string
}

export function graphClient(ctx: AppContext, accessToken: string): GraphClient {
  return createGraphClient({
    accessToken,
    fetch: ctx.fetch,
    version: ctx.env.META_GRAPH_VERSION,
  })
}

export function metaCallOptions(ctx: AppContext) {
  return {
    appId: ctx.env.META_APP_ID,
    appSecret: ctx.env.META_APP_SECRET,
    fetch: ctx.fetch,
    version: ctx.env.META_GRAPH_VERSION,
  }
}

export function tokenContext(connectionId: string): string {
  return `connection:${connectionId}`
}

export function pinContext(connectionId: string): string {
  return `pin:${connectionId}`
}

export async function loadAccountId(sql: Sql): Promise<string> {
  const [row] = await sql<{ id: string }[]>`select id from accounts where name = 'default'`
  if (!row) throw new Error('No default account. Run the migrations first.')
  return row.id
}

export const CHANNELS: readonly Channel[] = ['whatsapp', 'instagram', 'messenger']
