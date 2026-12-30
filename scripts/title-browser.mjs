import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { settingsMenu } from '../app/settings-menu.ts';
import { database } from '../lib/db.ts';
import { tabTitle } from '../lib/page-title.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

/** The browser tab names the page and its place, on every page and after every step inside the app. */
export async function browserTitles({ browser, fixture, origin }) {
  requireIsolatedDatabase();
  await database().query('DELETE FROM rate_limits');
  const company = 'Cedar Support (synthetic)', secret = 'Secret parcel ' + randomUUID(), errors = [];
  const open = async key => {
    const page = await (await browser.newContext()).newPage(); page.on('pageerror', error => errors.push(error.message));
    if (key) { const reply = await page.request.post(origin + '/api/actions/login', { headers: { origin }, form: { workspace: fixture.users[key].workspace, email: fixture.users[key].email, password: fixture.password } }); assert.equal(reply.status(), 200); }
    return page;
  };
  const says = async (page, title) => { await page.waitForFunction(expected => document.title === expected, title, { timeout: 15000 }).catch(async () => assert.equal(await page.title(), title, page.url())); await page.waitForTimeout(250); assert.equal(await page.title(), title, page.url()); assert.equal(await page.locator('title').count(), 1, page.url()); };
  const visit = async (page, path, title) => { await page.goto(origin + path); await says(page, title); };
  const act = async (page, key, operation, form) => { const reply = await page.request.post(origin + '/api/actions/' + operation, { headers: { origin }, form: { actor_id: fixture.users[key].id, ...form } }); assert.equal(reply.status(), 200, await reply.text()); return (await reply.json()).redirect; };

  const nobody = await open();
  for (const [path, word] of [['/', 'Sign in'], ['/login', 'Sign in'], ['/recover', 'Reset your password'], ['/reset', 'Choose a new password'], ['/setup', 'Workspace setup is complete'], ['/help', 'Find your help centre'],
    ['/accept', 'Open the link in your invitation'], ['/accept#token=' + 'a'.repeat(64), 'This invitation no longer works'], ['/no-such-page', 'Page not found'], ['/help/no-such-company', 'Page not found']]) { await nobody.goto('about:blank'); await visit(nobody, path, tabTitle(word)); }
  await visit(nobody, '/help/synthetic-cedar', tabTitle('Help centre', company));

  const admin = await open('admin'), customer = await open('customer');
  const ticket = await act(customer, 'customer', 'create-ticket', { subject: secret, body: 'Text' });
  const { number } = (await database().query('SELECT number FROM tickets WHERE id=$1', [ticket.split('/').pop()])).rows[0], ticketTitle = tabTitle(`#${number} ${secret}`);
  // In a group, so staff of other groups cannot open it.
  await database().query('UPDATE tickets SET group_id=$2 WHERE id=$1', [ticket.split('/').pop(), fixture.groups.cedar]);
  for (const [path, word] of [['/', 'Tickets'], ['/tickets/new', 'New ticket'], ['/notifications', 'Mentions'], ['/intake', 'Email triage'], ['/manage/knowledge', 'Knowledge base'], ['/reports', 'Reports'], ['/settings', 'Profile'],
    ...settingsMenu('admin').flatMap(group => group.items.map(item => [item.href, item.label]))]) await visit(admin, path, tabTitle(word));
  await visit(admin, ticket, ticketTitle); await visit(customer, ticket, ticketTitle);

  // An article, for its writers and in the company's help centre.
  const [{ id: category }] = (await database().query("INSERT INTO help_categories(id,tenant_id,name) VALUES($1,$2,$3) RETURNING id", [randomUUID(), fixture.businesses.cedar, 'Titles ' + randomUUID()])).rows, article = randomUUID();
  await database().query("INSERT INTO help_articles(id,tenant_id,category_id,owner_id,title,body,status,visibility) VALUES($1,$2,$3,$4,'Tab opening hours','Text','published','staff')", [article, fixture.businesses.cedar, category, fixture.users.admin.id]);
  await visit(admin, '/manage/knowledge/' + article, tabTitle('Tab opening hours'));
  await visit(admin, '/help/synthetic-cedar/' + article, tabTitle('Tab opening hours', company));

  // Whoever cannot open a record does not learn its name from the tab, nor from the page behind it.
  for (const [page, path] of [[await open('otherAdmin'), ticket], [await open('outsideAgent'), ticket], [customer, '/help/synthetic-cedar/' + article], [nobody, '/help/synthetic-cedar/' + article]]) {
    await visit(page, path, tabTitle('Page not found'));
    const source = await (await page.request.get(origin + path)).text(); assert.ok(!source.includes(secret) && !source.includes('Tab opening hours'), path);
  }
  await nobody.goto(origin + ticket); await says(nobody, tabTitle('Sign in')); assert.ok(!(await (await nobody.request.get(origin + ticket)).text()).includes(secret));
  for (const path of ['/reports', '/intake', '/settings/activity', '/manage/knowledge']) await visit(customer, path, tabTitle('Page not found'));

  // Inside the app, without loading a page again.
  await visit(admin, '/', tabTitle('Tickets'));
  await admin.evaluate(() => { window.sameVisit = true; });
  const side = admin.locator('[data-app-sidebar]'), go = async (link, title) => { await link.click(); await says(admin, title); };
  await go(admin.locator('.ticket-row').getByText(secret, { exact: true }), ticketTitle);
  await go(side.getByRole('link', { name: 'Reports', exact: true }), tabTitle('Reports'));
  await go(side.getByRole('link', { name: 'Help centre', exact: true }), tabTitle('Help centre', company));
  await go(side.getByRole('link', { name: 'Settings', exact: true }), tabTitle('Profile'));
  await go(admin.getByRole('link', { name: 'Team replies', exact: true }), tabTitle('Team replies'));
  for (const title of [tabTitle('Profile'), tabTitle('Help centre', company), tabTitle('Reports'), ticketTitle, tabTitle('Tickets')]) { await admin.goBack(); await says(admin, title); }
  for (const title of [ticketTitle, tabTitle('Reports')]) { await admin.goForward(); await says(admin, title); }
  assert.equal(await admin.evaluate(() => window.sameVisit), true);
  assert.deepEqual(errors, []);
  for (const context of browser.contexts()) if ([nobody, admin, customer].some(page => page.context() === context)) await context.close();
  console.log('PASS: browser tabs name page and place on every page, after links, back and forward, on missing pages, and never a record to somebody without access.');
}
