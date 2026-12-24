import postgres from 'postgres'
import type { TestProject } from 'vitest/node'
import { migrate } from '../../src/migrate.ts'

declare module 'vitest' {
  export interface ProvidedContext {
    /** The test database URL, or null when the integration tests must be skipped. */
    databaseUrl: string | null
  }
}

async function prepare(url: string): Promise<void> {
  const target = new URL(url)
  const name = target.pathname.slice(1)
  if (!/^[a-z0-9_]*test[a-z0-9_]*$/.test(name)) {
    // The suite drops the public schema. Refuse anything that does not look like a test db.
    throw new Error('DATABASE_URL_TEST must point at a database with "test" in its name')
  }
  const admin = new URL(url)
  admin.pathname = '/postgres'
  const root = postgres(admin.toString(), { max: 1, onnotice: () => {}, connect_timeout: 5 })
  try {
    const existing = await root`select 1 from pg_database where datname = ${name}`
    if (existing.length === 0) await root.unsafe(`create database ${name}`)
  } finally {
    await root.end()
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await sql.unsafe('drop schema public cascade; create schema public;')
    await migrate(sql)
  } finally {
    await sql.end()
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const url = process.env.DATABASE_URL_TEST
  if (!url) {
    // Skipping there would paint green a run that proved nothing.
    if (process.env.CI) throw new Error('DATABASE_URL_TEST is required on CI')
    console.warn(
      '\n[server tests] DATABASE_URL_TEST is not set: the integration tests are SKIPPED.\n' +
        '  Start Postgres with `docker compose up -d --wait` and run:\n' +
        '  DATABASE_URL_TEST=postgres://kit:kit@127.0.0.1:54329/meta_messaging_kit_test pnpm test\n',
    )
    project.provide('databaseUrl', null)
    return
  }
  // From here on a problem fails the run: it may be the migrations that are broken.
  await prepare(url)
  project.provide('databaseUrl', url)
}
