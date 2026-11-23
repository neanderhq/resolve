import { mkdir, writeFile } from 'node:fs/promises';
import { fixtures } from './fixtures.mjs';
import { closeDatabase } from '../lib/db.ts';
try {
  if (!process.argv.includes('--confirm-isolated')) throw new Error('Explicit isolated-fixture confirmation required.');
  const fixture = await fixtures();
  await mkdir('test-results', { recursive: true, mode: 0o700 });
  await writeFile('test-results/synthetic-roles.json', JSON.stringify(fixture, null, 2), { mode: 0o600, flag: 'wx' });
  console.log('Synthetic test roles saved privately in ignored test-results/synthetic-roles.json. No credentials printed.');
} catch { console.error('Fixture setup refused or failed. Use an empty isolated localhost resolve_synthetic database, RESOLVE_ISOLATED_TEST=1, and remove any previous private fixture output before retrying.'); process.exitCode = 1; }
finally { await closeDatabase(); }
