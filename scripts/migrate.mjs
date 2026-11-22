import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { database, closeDatabase } from '../lib/db.ts';

export async function migrate() {
  const client = await database().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(74283200)');
    await client.query('CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    const files = (await readdir(new URL('../migrations/', import.meta.url))).filter(name => name.endsWith('.sql')).sort();
    for (const name of files) {
      const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const applied = await client.query('SELECT checksum FROM resolve_migrations WHERE name=$1', [name]);
      if (applied.rowCount) {
        if (applied.rows[0].checksum !== checksum) throw new Error('Applied migration changed: ' + name);
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO resolve_migrations(name,checksum) VALUES($1,$2)', [name, checksum]);
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  try { await migrate(); console.log('Resolve migrations applied. Existing records preserved.'); }
  catch { console.error('Migration failed. Check DATABASE_URL, database permissions, and migration history. No credentials are logged.'); process.exitCode = 1; }
  finally { await closeDatabase(); }
}
