import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { Pool } from 'pg';
import { database, closeDatabase } from '../lib/db.ts';
import { migrate } from './migrate.mjs';
import { fixtures } from './fixtures.mjs';
import { signIn } from '../lib/auth.ts';
import { downloadFile, uploadFile } from '../lib/files.ts';
import { mutate, ticketData } from '../lib/resolve.ts';

if (!process.argv.includes('--confirm-isolated')) throw new Error('Pass --confirm-isolated to create and destroy disposable LOCAL synthetic databases. No configured database is used.');
const name = 'resolve-recovery-' + randomUUID(), secret = randomBytes(24).toString('hex'), started = performance.now();
let restored;
let stage = 'local database startup';
try {
  execFileSync('docker', ['run', '--detach', '--name', name, '-e', `POSTGRES_PASSWORD=${secret}`, '-e', 'POSTGRES_DB=resolve_synthetic', '--publish', '127.0.0.1::5432', 'postgres:17-alpine'], { stdio: 'pipe' });
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    // The init-only Unix socket can be ready before the TCP server used below.
    if (spawnSync('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'resolve_synthetic'], { stdio: 'pipe' }).status === 0) { ready = true; break; }
    await setTimeout(500);
  }
  if (!ready) throw new Error('Disposable local Postgres was not ready.');
  const port = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0].NetworkSettings.Ports['5432/tcp'][0].HostPort;
  await closeDatabase();
  process.env.DATABASE_URL = `postgres://postgres:${secret}@127.0.0.1:${port}/resolve_synthetic`;
  process.env.RESOLVE_ISOLATED_TEST = '1'; process.env.RESEND_API_KEY = ''; process.env.EMAIL_FROM = ''; process.env.APP_ORIGIN = 'https://resolve.example.invalid';
  stage = 'migrations and synthetic fixtures';
  await migrate(); const fixture = await fixtures();
  stage = 'synthetic conversation, protected file and configuration';
  const adminSession = await signIn({ ...fixture.users.admin, password: fixture.password });
  const path = await mutate(adminSession, 'create-ticket', { requester_id: fixture.users.customer.id, subject: 'Recovery conversation', body: 'Preserve this public conversation', group_id: fixture.groups.cedar, priority: 'normal', channel: 'portal' });
  const id = path.split('/').pop(), data = await ticketData(adminSession, id), file = randomUUID(), bytes = Buffer.from('Byte-identical synthetic backup file\nUnicode: café\n');
  await uploadFile(adminSession, { ticket: id, message: data.messages[0].id, id: file, file: { filename: 'recovery.txt', type: 'text/plain', content: bytes } });
  await mutate(adminSession, 'knowledge-category', { actor_id: fixture.users.admin.id, name: 'Recovery category' });
  const category = (await database().query('SELECT id FROM help_categories LIMIT 1')).rows[0].id;
  await mutate(adminSession, 'knowledge-save', { actor_id: fixture.users.admin.id, title: 'Restored knowledge', body: 'Configuration and publication survive restore.', visibility: 'staff', status: 'published', category_id: category, owner_id: fixture.users.admin.id });
  await database().query(`INSERT INTO sla_policies(id,tenant_id,name,priority,response_minutes,resolution_minutes,timezone,weekly) VALUES(gen_random_uuid(),$1,'Recovery policy','*',60,120,'UTC',$2)`, [fixture.businesses.cedar, JSON.stringify(Array.from({ length: 7 }, () => [[540, 1020]]))]);
  const tables = (await database().query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(row => row.tablename);
  async function fingerprints(pool) {
    const result = {};
    for (const table of tables) {
      assert.match(table, /^[a-z_]+$/);
      const rows = (await pool.query(`SELECT row_to_json(record)::text value FROM public."${table}" record ORDER BY 1`)).rows;
      result[table] = { rows: rows.length, sha256: createHash('sha256').update(JSON.stringify(rows)).digest('hex') };
    }
    return result;
  }
  stage = 'source fingerprints';
  const before = await fingerprints(database()), dumpStarted = performance.now();
  stage = 'pg_dump and pg_restore';
  const dump = execFileSync('docker', ['exec', name, 'pg_dump', '-U', 'postgres', '--format=custom', '--no-owner', '--no-acl', 'resolve_synthetic'], { maxBuffer: 32 * 1024 * 1024 });
  execFileSync('docker', ['exec', name, 'createdb', '-U', 'postgres', 'resolve_restored'], { stdio: 'pipe' });
  execFileSync('docker', ['exec', '-i', name, 'pg_restore', '-U', 'postgres', '--dbname=resolve_restored', '--no-owner', '--no-acl', '--exit-on-error'], { input: dump, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 });
  const restoreMs = performance.now() - dumpStarted;
  restored = new Pool({ connectionString: `postgres://postgres:${secret}@127.0.0.1:${port}/resolve_restored` });
  stage = 'restored fingerprints and protected bytes';
  assert.deepEqual(await fingerprints(restored), before);
  const content = (await restored.query('SELECT content,checksum FROM attachments WHERE id=$1', [file])).rows[0];
  assert.deepEqual(content.content, bytes); assert.equal(createHash('sha256').update(bytes).digest('hex'), content.checksum);
  const sequence = (await restored.query("SELECT last_value FROM tickets_number_seq")).rows[0].last_value;
  assert.equal(String(sequence), String((await database().query('SELECT max(number) number FROM tickets')).rows[0].number));
  stage = 'restored application access';
  await closeDatabase(); process.env.DATABASE_URL = `postgres://postgres:${secret}@127.0.0.1:${port}/resolve_restored`;
  const customerSession = await signIn({ ...fixture.users.customer, password: fixture.password });
  assert.deepEqual((await downloadFile(customerSession, file)).content, bytes);
  const foreign = await signIn({ ...fixture.users.otherCustomer, password: fixture.password });
  await assert.rejects(downloadFile(foreign, file), error => error.status === 404);
  assert.equal((await ticketData(customerSession, id)).messages[0].body, 'Preserve this public conversation');
  console.log(JSON.stringify({ result: 'PASS', environment: 'disposable local Postgres only', postgres: (await restored.query('SHOW server_version')).rows[0].server_version, tables: tables.length, rows: Object.values(before).reduce((sum, table) => sum + table.rows, 0), dump_bytes: dump.length, protected_file_bytes: bytes.length, protected_file_sha256: content.checksum, byte_identical: true, public_conversation: true, database_configuration: true, restored_access_denial: true, dump_restore_ms: Math.round(restoreMs), total_ms: Math.round(performance.now() - started), limitations: 'Not a managed-provider/PITR drill, encrypted offsite retention, external environment-secret restore or production approval.' }));
} catch (error) {
  const code = typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : error.name;
  console.error(`Local synthetic recovery drill failed during ${stage} (${code}): ` + (error instanceof assert.AssertionError ? 'restore assertion failed' : 'check Docker and the current migrations; no credentials are logged'));
  process.exitCode = 1;
} finally {
  await closeDatabase(); await restored?.end();
  if (spawnSync('docker', ['rm', '--force', '--volumes', name], { stdio: 'pipe' }).status !== 0) { console.error('Disposable recovery container cleanup failed: ' + name); process.exitCode = 1; }
}
