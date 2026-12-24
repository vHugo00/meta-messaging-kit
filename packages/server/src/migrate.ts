import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Sql } from './db.ts'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

/**
 * Applies the `.sql` files of `migrations/` in name order inside one transaction and records
 * them in `schema_migrations`. An advisory lock keeps two processes from racing.
 */
export async function migrate(sql: Sql, directory = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()
  const applied: string[] = []
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727274)`
    await tx`
      create table if not exists schema_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )`
    const rows = await tx<{ name: string }[]>`select name from schema_migrations`
    const done = new Set(rows.map((row) => row.name))
    for (const name of files) {
      if (done.has(name)) continue
      await tx.unsafe(await readFile(`${directory}/${name}`, 'utf8'))
      await tx`insert into schema_migrations (name) values (${name})`
      applied.push(name)
    }
  })
  return applied
}
