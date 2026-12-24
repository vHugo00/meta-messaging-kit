import postgres from 'postgres'

export type Sql = postgres.Sql
export type Tx = postgres.TransactionSql
/** For statements that run the same way inside and outside a transaction. */
export type Queryable = postgres.ISql

export function createDb(url: string, options: { max?: number } = {}): Sql {
  return postgres(url, {
    max: options.max ?? 10,
    onnotice: () => {},
  })
}

const DEADLOCK = '40P01'

/** Runs a transaction again when Postgres cancels it to break a deadlock. */
export async function retryOnDeadlock<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== DEADLOCK || attempt >= attempts) {
        throw error
      }
    }
  }
}
