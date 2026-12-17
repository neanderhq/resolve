import { Pool, type PoolClient } from 'pg';

let pool: Pool | undefined;
const commitCallbacks = new WeakMap<PoolClient, Array<() => void>>();

export function afterCommit(client: PoolClient, callback: () => void) {
  commitCallbacks.get(client)?.push(callback);
}

export function database() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured.');
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 8000, statement_timeout: 15000 });
    pool.on('error', () => console.error('Resolve database connection was interrupted.'));
  }
  return pool;
}
export async function transaction<Result>(work: (client: PoolClient) => Promise<Result>): Promise<Result> {
  const client = await database().connect();
  const callbacks: Array<() => void> = [];
  commitCallbacks.set(client, callbacks);
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    for (const callback of callbacks) queueMicrotask(callback);
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { commitCallbacks.delete(client); client.release(); }
}
export async function closeDatabase() { await pool?.end(); pool = undefined; }
