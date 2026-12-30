import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from '@playwright/test';
import pg from 'pg';
import sharp from 'sharp';
import { closeDatabase, database } from '../lib/db.ts';
import { migrate } from './migrate.mjs';
import { seedTemplate } from './seed-template.mjs';
import { freePort, waitReady } from './test-server.mjs';
import { people, workspace } from './template-fixtures.mjs';
import { openSetup, openSetupClaim, openTemplateView, templateInbox, templateViews } from './gallery-journeys.mjs';

const exec = promisify(execFile);
const fixedTime = '2026-06-18T12:00:00.000Z';
const viewport = { width: 1500, height: 1000 };
const setupFile = 'setup.png';
const files = [templateInbox.file, setupFile, ...templateViews.map(view => view.file)];
// Only the standalone gallery server uses the frozen JavaScript date.
const serverClock = 'data:text/javascript,' + encodeURIComponent(
  `import { mock } from 'node:test'; mock.timers.enable({ apis: ['Date'], now: new Date('${fixedTime}') });`,
);
const cleanEnv = {
  PATH: process.env.PATH,
  TZ: 'UTC',
  LANG: 'C.UTF-8',
  NEXT_TELEMETRY_DISABLED: '1',
  CI: 'true',
};

async function waitForPostgres(url) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 500 });
    try {
      await client.connect();
      return;
    } catch {
      await delay(500);
    } finally {
      await client.end();
    }
  }
  throw new Error('Disposable gallery PostgreSQL did not become ready');
}

async function installFixtureClock(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // Resolve uses both now() defaults and clock_timestamp() for report snapshots.
    // Bind both to the same time only in the disposable gallery database.
    await client.query(`
      CREATE SCHEMA gallery_clock;
      CREATE FUNCTION gallery_clock.now() RETURNS timestamptz
        LANGUAGE SQL STABLE AS $$ SELECT TIMESTAMPTZ '${fixedTime}' $$;
      CREATE FUNCTION gallery_clock.clock_timestamp() RETURNS timestamptz
        LANGUAGE SQL STABLE AS $$ SELECT gallery_clock.now() $$;
    `);
  } finally {
    await client.end();
  }
}

async function capture(page, directory, name, passwords) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth));
  // Account screens use the system font. Every page inside the app uses the bundled one.
  assert.ok(name === setupFile || await page.locator('body').evaluate(body =>
    getComputedStyle(body).fontFamily.includes('Inter') &&
    [...document.fonts].some(font => font.family === 'Inter' && font.status === 'loaded'),
  ), 'The bundled Inter font must be visible');
  const visible = await page.locator('body').innerText();
  assert.ok(!passwords.some(password => visible.includes(password)), 'Gallery exposed a fixture password');
  assert.ok((visible.match(/[\w.+-]+@[\w.-]+\.[a-z]+/gi) ?? []).every(email => email.endsWith('@example.invalid')),
    'Gallery contains an email outside the fictional fixture domain');
  assert.equal(await page.locator('input[type=password]').evaluateAll(fields =>
    fields.filter(field => field.value).length), 0, 'Gallery contains a filled password field');
  // The highlight of the open tab is placed after the page starts. Draw the finished page once in full,
  // so that rounded corners never mix an earlier drawing with a later one.
  await page.waitForFunction(() => [...document.querySelectorAll('[data-slide-track]')].every(track => 'slideReady' in track.dataset));
  await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const root = document.documentElement;
    root.style.visibility = 'hidden';
    await frame();
    root.style.visibility = '';
    await frame();
  });
  await page.screenshot({ path: join(directory, name), animations: 'disabled', caret: 'hide', fullPage: true });
}

async function renderGallery(origin, directory) {
  const passwords = Object.fromEntries(people.map(person => [person.passwordEnv, randomBytes(24).toString('hex')]));
  const admin = people.find(person => person.role === 'admin');
  const browser = await chromium.launch({ args: ['--disable-partial-raster'] });
  try {
    const context = await browser.newContext({
      viewport, deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'UTC',
      colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    await context.addInitScript(() => {
      let state = 1;
      Math.random = () => {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        return state / 4294967296;
      };
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(fixedTime));
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    const screenshot = filename => capture(page, directory, filename, Object.values(passwords));

    // The setup screen requires an empty workspace. Capture it before seeding.
    await openSetup(page, origin);
    await openSetupClaim(page, origin);
    await page.getByLabel('Business name', { exact: true }).blur();
    await screenshot(setupFile);

    assert.equal(await seedTemplate(passwords), 'initialized');
    // The seed runs outside the app server's frozen JS clock. Pin its completed
    // tickets inside this disposable database before measuring resolution time.
    await database().query(`
      UPDATE tickets SET resolved_at = now() WHERE resolved_at IS NOT NULL
    `);
    // The normal seed uses a single transaction. Give attachments an explicit
    // relative order so the ticket query never depends on ties in created_at.
    await database().query(`
      WITH ranked AS (SELECT id, row_number() OVER (ORDER BY filename) AS position FROM attachments)
      UPDATE attachments SET created_at = now() + ranked.position * interval '1 second'
      FROM ranked WHERE attachments.id = ranked.id
    `);
    const login = await context.request.post(origin + '/api/actions/login', {
      headers: { origin },
      form: { workspace, email: admin.email, password: passwords[admin.passwordEnv] },
    });
    assert.equal(login.status(), 200, 'Fictional administrator signed in');
    await openTemplateView(page, origin, templateInbox);
    await screenshot(templateInbox.file);
    for (const view of templateViews) {
      await openTemplateView(page, origin, view);
      if (view.file === 'conversation.png') {
        await page.locator('button:enabled', { hasText: 'Send public reply' }).waitFor();
      }
      if (view.file === 'reports.png') {
        const snapshot = page.locator('[data-page-heading] time');
        assert.equal(await snapshot.getAttribute('datetime'), fixedTime, 'The report uses the fixture database clock');
      }
      await screenshot(view.file);
    }
    assert.deepEqual(errors, [], 'Gallery pages render without browser exceptions');
  } finally {
    await browser.close();
  }
}

async function renderInIsolation(directory) {
  const name = 'resolve-gallery-' + randomUUID();
  const password = randomBytes(24).toString('hex');
  await exec('docker', [
    'run', '--detach', '--rm', '--name', name, '--publish', '127.0.0.1::5432',
    '-e', 'POSTGRES_PASSWORD', 'postgres:16-alpine',
  ], { env: { ...process.env, POSTGRES_PASSWORD: password }, timeout: 120_000 });
  try {
    const { stdout } = await exec('docker', ['port', name, '5432/tcp']);
    const address = stdout.trim();
    assert.match(address, /^127\.0\.0\.1:\d+$/);
    const url = new URL(`postgres://postgres:${password}@${address}/postgres`);
    await waitForPostgres(url.href);
    await installFixtureClock(url.href);
    url.searchParams.set('options', '-c search_path=public,gallery_clock,pg_catalog -c timezone=UTC');

    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const env = { ...cleanEnv, DATABASE_URL: url.href, APP_ORIGIN: origin, HOSTNAME: '127.0.0.1', PORT: String(port) };
    // Only the harness and its child see the disposable connection string.
    process.env.DATABASE_URL = url.href;
    await migrate();
    const server = spawn(process.execPath, ['--import', serverClock, '.next/standalone/server.js'], {
      env, stdio: ['ignore', 'inherit', 'inherit'],
    });
    const stopped = once(server, 'close');
    try {
      await waitReady(origin, () => server.exitCode !== null || server.signalCode !== null);
      await renderGallery(origin, directory);
    } finally {
      server.kill();
      const forceStop = setTimeout(() => server.kill('SIGKILL'), 5000).unref();
      try { await stopped; } finally { clearTimeout(forceStop); }
    }
  } finally {
    try { await closeDatabase(); } finally {
      await exec('docker', ['rm', '--force', name], { timeout: 30_000 });
    }
  }
}

async function imageSignatures(directory) {
  const signatures = [];
  for (const file of files) {
    const image = sharp(join(directory, file));
    const { format, width, height } = await image.metadata();
    assert.equal(format, 'png', file);
    assert.equal(width, viewport.width, file);
    assert.ok(height >= viewport.height && width * height <= 24_000_000, `Readable dimensions for ${file}`);
    const { channels } = await image.stats();
    assert.ok(channels.some(channel => channel.min !== channel.max), `Nonblank capture for ${file}`);
    const pixels = await image.toColourspace('srgb').removeAlpha().raw().toBuffer();
    const hash = createHash('sha256').update(pixels).digest('hex');
    signatures.push({ file, dimensions: `${width}x${height}`, hash });
  }
  assert.equal(new Set(signatures.map(image => image.hash)).size, files.length, 'Each gallery capture is unique');
  return signatures;
}

async function main() {
  const args = process.argv.slice(2);
  assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--verify'), 'Usage: pnpm gallery [--verify]');
  // Next loads these implicitly. A clean checkout keeps provider configuration
  // and local development data out of both the build and the gallery.
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    assert.ok(!existsSync(file), `Run the gallery in a clean checkout without ${file}`);
  }
  const directory = await mkdtemp(join(tmpdir(), 'resolve-gallery-'));
  try {
    const { stdout } = await exec('pnpm', ['build'], { env: cleanEnv, timeout: 240_000 });
    console.log(stdout.trim());
    await renderInIsolation(directory);
    const signatures = await imageSignatures(directory);
    if (args.length) {
      const replay = join(directory, 'replay');
      await mkdir(replay);
      await renderInIsolation(replay);
      assert.deepEqual(await imageSignatures(replay), signatures, 'Fresh gallery replays must have identical pixels');
      console.log('Two isolated app, database and browser runs yielded identical gallery pixels.');
    } else {
      const destination = '.neander/screenshots';
      await mkdir(destination, { recursive: true });
      for (const file of files) await copyFile(join(directory, file), join(destination, file));
    }
    for (const { file, dimensions, hash } of signatures) console.log(`${file} ${dimensions} ${hash}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
});
