import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';

const name = 'resolve-db-check-' + randomUUID(), password = randomBytes(24).toString('hex');
try {
  execFileSync('docker', ['run', '--detach', '--name', name, '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_DB=resolve_synthetic', '--publish', '127.0.0.1::5432', 'postgres:17-alpine'], { stdio: 'pipe' });
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (spawnSync('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'resolve_synthetic'], { stdio: 'pipe' }).status === 0) { ready = true; break; }
    await setTimeout(500);
  }
  if (!ready) throw new Error('Isolated Postgres did not become ready.');
  const port = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0].NetworkSettings.Ports['5432/tcp'][0].HostPort;
  const targets = process.argv.includes('--finding-only') ? ['tests/finding.integration.mjs'] : process.argv.includes('--team-only') ? ['tests/team.integration.mjs'] : process.argv.includes('--mail-only') ? ['tests/managed-mail.integration.mjs', 'tests/open-intake.integration.mjs'] : process.argv.includes('--operations-only') ? ['tests/operations.integration.mjs'] : process.argv.includes('--sla-only') ? ['tests/sla.integration.mjs'] : process.argv.includes('--knowledge-only') ? ['tests/knowledge.integration.mjs'] : ['tests/phase.integration.mjs', 'tests/sla.integration.mjs', 'tests/knowledge.integration.mjs', 'tests/operations.integration.mjs', 'tests/managed-mail.integration.mjs', 'tests/open-intake.integration.mjs', 'tests/team.integration.mjs', 'tests/finding.integration.mjs'];
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...targets], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: `postgres://postgres:${password}@127.0.0.1:${port}/resolve_synthetic`, RESOLVE_ISOLATED_TEST: '1', APP_ORIGIN: 'https://resolve.example.invalid', RESEND_API_KEY: '', EMAIL_FROM: '' } });
  if (result.status !== 0) process.exitCode = 1;
} catch { console.error('Resolve phase verification could not complete. Check Docker and the test output; credentials are not logged.'); process.exitCode = 1; }
finally {
  if (spawnSync('docker', ['rm', '--force', '--volumes', name], { stdio: 'pipe' }).status !== 0) { console.error('Isolated test container cleanup failed: ' + name); process.exitCode = 1; }
}
