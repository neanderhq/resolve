import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('Publish adapters append raw migrations without rewriting existing entries; stale and modified input fail', async () => {
  const root = await mkdtemp(join(tmpdir(), 'resolve-adapter-test-'));
  try {
    await mkdir(join(root, 'scripts')); await mkdir(join(root, 'migrations'));
    await copyFile(new URL('../scripts/generate-publish-migrations.mjs', import.meta.url), join(root, 'scripts/generate-publish-migrations.mjs'));
    await writeFile(join(root, 'migrations/001_first.sql'), 'CREATE TABLE fictional_example(id integer PRIMARY KEY);\n');
    const generate = (...args) => spawnSync(process.execPath, ['scripts/generate-publish-migrations.mjs', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(generate().status, 0); assert.equal(generate('--check').status, 0);
    const first = await readFile(join(root, 'drizzle/001_first.sql'), 'utf8');
    const firstJournal = JSON.parse(await readFile(join(root, 'drizzle/meta/_journal.json'), 'utf8'));
    await writeFile(join(root, 'migrations/002_second.sql'), "INSERT INTO fictional_example VALUES(1);\n");
    assert.notEqual(generate('--check').status, 0, 'ordinary build must refuse stale adapters');
    assert.equal(generate().status, 0); assert.equal(generate('--check').status, 0);
    assert.equal(await readFile(join(root, 'drizzle/001_first.sql'), 'utf8'), first);
    const journal = JSON.parse(await readFile(join(root, 'drizzle/meta/_journal.json'), 'utf8'));
    assert.deepEqual(journal.entries[0], firstJournal.entries[0]); assert.equal(journal.entries.length, 2);
    assert.ok(journal.entries[1].when > journal.entries[0].when);
    await writeFile(join(root, 'migrations/001_first.sql'), 'SELECT 1;\n');
    assert.notEqual(generate().status, 0, 'existing migration inputs stay immutable');
    assert.equal(await readFile(join(root, 'drizzle/001_first.sql'), 'utf8'), first);
  } finally { await rm(root, { recursive: true, force: true }); }
});
