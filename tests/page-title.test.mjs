import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { tabTitle } from '../lib/page-title.ts';

const pages = readdirSync('app', { recursive: true }).map(String).filter(file => /(^|\/)(page|not-found)\.tsx$/.test(file)).sort();

test('every page says in the browser tab what it is', () => {
  assert.ok(pages.length > 25);
  // A page that only sends people on is never on screen.
  const silent = pages.filter(file => { const text = readFileSync('app/' + file, 'utf8'); return !/export const (metadata = |generateMetadata = )[^\n]*(\n(?!export)[^\n]*)*?titled\(/.test(text) && !/export default function \w+\(\) \{ redirect\([^)]*\); \}/.test(text); });
  assert.deepEqual(silent, [], 'These pages need `export const metadata = titled(…)`');
});
test('a tab title is "Page · Place" and never repeats a name', () => {
  assert.equal(tabTitle('Tickets'), 'Tickets · Neander Customer Help Desk');
  assert.equal(tabTitle('Opening hours', 'Juniper Support'), 'Opening hours · Juniper Support');
  assert.equal(tabTitle('Juniper Support', 'Juniper Support'), 'Juniper Support');
});
test('settings pages use the word of the settings menu', async () => {
  const { settingsMenu } = await import('../app/settings-menu.ts');
  for (const { href, label } of settingsMenu('admin').flatMap(group => group.items)) assert.ok(readFileSync(`app${href}/page.tsx`, 'utf8').includes(`titled('${label}')`), href);
});
