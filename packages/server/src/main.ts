import pino from 'pino'
import { buildApp } from './app.ts'
import { requestAppSyncs } from './connections/appSync.ts'
import { lookupNames } from './connections/names.ts'
import { forgetExpiredSelections } from './connections/pages.ts'
import { housekeeping, refreshTokens } from './connections/refresh.ts'
import { type AppContext, loadAccountId } from './context.ts'
import { createDb } from './db.ts'
import { loadEnv, parseOldKeys } from './env.ts'
import { createInboxWorker } from './inbox/worker.ts'
import { loggerOptions } from './logger.ts'
import { createOutboxWorker } from './outbox/sender.ts'
import { createVault } from './vault.ts'

const env = loadEnv()
const log = pino(loggerOptions(env.LOG_LEVEL))
const sql = createDb(env.DATABASE_URL)
const vault = createVault({
  currentKeyId: env.TOKEN_ENCRYPTION_KEY_ID,
  keys: {
    ...parseOldKeys(env.TOKEN_ENCRYPTION_OLD_KEYS),
    [env.TOKEN_ENCRYPTION_KEY_ID]: env.TOKEN_ENCRYPTION_KEY,
  },
})
const ctx: AppContext = {
  env,
  sql,
  vault,
  fetch: (input, init) => fetch(input, init),
  log,
  accountId: await loadAccountId(sql),
}

const runApi = env.RUN_MODE !== 'worker'
const runWorkers = env.RUN_MODE !== 'api'

const app = runApi ? await buildApp(ctx) : null
const workers = runWorkers ? [createInboxWorker(ctx), createOutboxWorker(ctx)] : []
const timers: NodeJS.Timeout[] = []

/** Runs now and then at every interval, for as long as the process lives. */
function every(ms: number, name: string, job: () => Promise<void>): void {
  const run = () => job().catch((error) => log.error({ job: name, err: error }, 'job failed'))
  void run()
  timers.push(setInterval(run, ms).unref())
}

if (app) await app.listen({ host: env.HOST, port: env.PORT })
for (const worker of workers) await worker.start()
if (runWorkers) {
  every(60 * 1000, 'page_selections', () => forgetExpiredSelections(ctx))
  every(15 * 1000, 'names', async () => void (await lookupNames(ctx)))
  every(60 * 1000, 'app_syncs', () => requestAppSyncs(ctx))
  every(env.TOKEN_REFRESH_INTERVAL_HOURS * 60 * 60 * 1000, 'token_refresh', async () => {
    const summary = await refreshTokens(ctx)
    await housekeeping(ctx)
    log.info(summary, 'token refresh finished')
  })
}

let shuttingDown = false
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  log.info({ signal }, 'shutting down')
  for (const timer of timers) clearInterval(timer)
  // Stop taking requests first, then let the jobs in flight finish, then close the pool.
  await app?.close()
  await Promise.all(workers.map((worker) => worker.stop()))
  await sql.end({ timeout: 5 })
  process.exit(0)
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
