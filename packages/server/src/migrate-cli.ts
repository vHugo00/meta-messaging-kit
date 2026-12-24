import { createDb } from './db.ts'
import { migrate } from './migrate.ts'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}
const sql = createDb(url, { max: 1 })
try {
  const applied = await migrate(sql)
  console.log(applied.length === 0 ? 'Nothing to migrate.' : `Applied: ${applied.join(', ')}`)
} finally {
  await sql.end()
}
