import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { database } from '../lib/db.ts';
import { reportSlaWorkLimit } from '../lib/reports.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

export async function browserOperations({ browser, fixture, origin }) {
  requireIsolatedDatabase();
  await database().query('DELETE FROM rate_limits');
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext()));
  const pages = await Promise.all(contexts.map(context => context.newPage())), [admin, agent, customer, foreign] = pages;
  const errors = [], marker = 'Operations ' + randomUUID(), staffEmail = `ops-${randomUUID()}@example.invalid`;
  for (const page of pages) page.on('pageerror', error => errors.push(error.message));
  async function login(page, key) {
    await page.goto(origin + '/login');
    await page.getByLabel('Business workspace', { exact: true }).fill(fixture.users[key].workspace);
    await page.getByLabel('Email address', { exact: true }).fill(fixture.users[key].email);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await Promise.all([page.waitForURL(origin + '/'), page.getByRole('button', { name: 'Sign in', exact: true }).click()]);
  }
  async function action(page, key, operation, input, expected = 200) {
    const response = await page.request.post(origin + '/api/actions/' + operation, { headers: { origin }, form: { actor_id: fixture.users[key].id, ...input } });
    assert.equal(response.status(), expected, `${operation}: ${await response.text()}`); return response.json();
  }
  async function importCsv(kind, csv, succeeds = true) {
    const form = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Validate and import', exact: true }) });
    await form.getByRole('combobox', { name: 'Import type', exact: true }).selectOption(kind);
    await form.getByLabel('CSV file (UTF-8, up to 100 KB)', { exact: true }).setInputFiles({ name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await admin.waitForFunction(value => document.querySelector('textarea[name="csv"]').value === value, csv);
    assert.equal(await form.getByRole('textbox', { name: 'CSV contents', exact: true }).inputValue(), csv);
    const responsePromise = admin.waitForResponse(response => new URL(response.url()).pathname === '/api/actions/ops-import');
    const navigation = succeeds ? admin.waitForNavigation({ waitUntil: 'load' }) : null;
    await form.getByRole('button', { name: 'Validate and import', exact: true }).click();
    const response = await responsePromise; assert.equal(response.status(), succeeds ? 200 : 400);
    if (succeeds) await navigation;
    else await form.getByRole('alert').filter({ hasText: 'no records saved' }).waitFor();
  }
  try {
    for (const [page, key] of [[admin, 'admin'], [agent, 'agent'], [customer, 'customer'], [foreign, 'otherAdmin']]) await login(page, key);
    const created = await action(admin, 'admin', 'create-ticket', { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject: '=SUM(1,2) ' + marker, body: 'Operations browser conversation', priority: 'normal' });
    const ticketId = created.redirect.split('/').pop();
    await action(admin, 'admin', 'create-ticket', { requester_id: fixture.users.customer.id, group_id: fixture.groups.restricted, subject: 'Hidden ' + marker, body: 'Restricted report input', priority: 'normal' });
    const reportsLink = agent.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: /^(?:▤\s*)?Reports$/ });
    assert.equal(await reportsLink.getAttribute('href'), '/reports');
    await reportsLink.click();
    await agent.getByRole('heading', { name: 'Reports', exact: true }).waitFor();
    await agent.getByRole('heading', { name: 'Definitions and denominators', exact: true }).waitFor();
    const exportButtons = agent.getByRole('button', { name: /^Download ticket page \d+$/ });
    const exportCount = await exportButtons.count();
    assert.ok(exportCount > 0);
    let exported = '';
    for (let index = 0; index < exportCount; index++) {
      const exportUrl = origin + '/api/reports/export?page=' + (index + 1);
      const [response, download] = await Promise.all([
        agent.waitForResponse(result => result.url() === exportUrl && result.request().method() === 'POST'),
        agent.waitForEvent('download'),
        exportButtons.nth(index).click(),
      ]);
      assert.equal(response.status(), 200);
      assert.equal(response.headers()['cache-control'], 'private, no-store');
      assert.equal(download.suggestedFilename(), 'resolve-tickets.csv');
      exported += await readFile(await download.path(), 'utf8');
    }
    assert.ok(exported.includes("'=SUM(1,2) " + marker)); assert.ok(!exported.includes('Hidden ' + marker));
    const summary = await agent.request.post(origin + '/api/reports/export?kind=summary', { headers: { Origin: origin } }); assert.equal(summary.status(), 200); assert.ok((await summary.text()).includes('"satisfaction_answered"'));
    const historyFixture = randomUUID();
    await database().query(`INSERT INTO sla_events(tenant_id,ticket_id,snapshot)
      SELECT tenant_id,id,jsonb_build_object('status','open','merged',false,'policy',null,'fixture',$2::text)
      FROM tickets CROSS JOIN generate_series(1,$3::int) WHERE id=$1`, [ticketId, historyFixture, reportSlaWorkLimit + 1]);
    try {
      const oversized = await agent.goto(origin + '/reports');
      assert.equal(oversized.status(), 200);
      await agent.getByRole('alert').filter({ hasText: 'SLA history work limit' }).waitFor();
      assert.equal(await agent.getByRole('heading', { name: 'Ticket counts', exact: true }).count(), 0);
      assert.equal(await exportButtons.count(), 0);
    } finally {
      await database().query("DELETE FROM sla_events WHERE ticket_id=$1 AND snapshot->>'fixture'=$2", [ticketId, historyFixture]);
    }
    for (const path of ['/reports', '/manage/operations']) assert.equal((await customer.goto(origin + path)).status(), 404);
    assert.equal((await customer.request.post(origin + '/api/reports/export', { headers: { Origin: origin } })).status(), 403);
    assert.equal((await agent.goto(origin + '/manage/operations')).status(), 404);
    await action(customer, 'customer', 'ops-import', { kind: 'organizations', csv: 'name\nForbidden' }, 403);
    await action(agent, 'agent', 'ops-archive', { kind: 'ticket', id: ticketId, version: 1, action: 'archive' }, 403);
    const foreignExport = await foreign.request.post(origin + '/api/reports/export', { headers: { Origin: origin } }); assert.equal(foreignExport.status(), 200); assert.ok(!(await foreignExport.text()).includes(marker));
    await admin.getByRole('link', { name: 'Operations & audit', exact: true }).click();
    await admin.getByRole('heading', { name: 'Operations & audit', exact: true }).waitFor();
    for (const name of ['organizations', 'contacts', 'staff']) {
      const sample = await admin.request.get(origin + `/samples/${name}.csv`); assert.equal(sample.status(), 200);
      assert.equal(await sample.text(), await readFile(new URL(`../public/samples/${name}.csv`, import.meta.url), 'utf8'));
    }
    await importCsv('organizations', `name\n${marker}\n`);
    await importCsv('contacts', `name,email,organization\nValid row,valid-${staffEmail},\nInvalid,not-an-email,\n`, false);
    assert.equal((await database().query('SELECT id FROM users WHERE email=$1', ['valid-' + staffEmail])).rowCount, 0);
    await importCsv('contacts', `name,email,organization\nImported Customer,customer-${staffEmail},${marker}\n`);
    await importCsv('staff', `name,email,role\n${marker} Leaver,${staffEmail},agent\n`);
    const source = (await database().query('SELECT id FROM users WHERE email=$1', [staffEmail])).rows[0].id;
    await action(admin, 'admin', 'membership', { group_id: fixture.groups.cedar, user_id: source });
    const currentVersion = async () => (await database().query('SELECT version FROM tickets WHERE id=$1', [ticketId])).rows[0].version;
    await action(admin, 'admin', 'assign', { ticket_id: ticketId, version: await currentVersion(), group_id: fixture.groups.cedar, assignee_id: source, priority: 'normal' });
    await admin.reload();
    await admin.getByRole('tab', { name: 'Departing staff', exact: true }).click();
    const departure = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Reassign and deactivate', exact: true }) });
    await departure.getByRole('combobox', { name: 'Departing staff', exact: true }).selectOption(source); await departure.getByRole('combobox', { name: 'Replacement', exact: true }).selectOption(fixture.users.manager.id);
    await Promise.all([admin.waitForNavigation({ waitUntil: 'load' }), departure.getByRole('button', { name: 'Reassign and deactivate', exact: true }).click()]);
    assert.equal((await database().query('SELECT active FROM users WHERE id=$1', [source])).rows[0].active, false);
    assert.equal((await database().query('SELECT assignee_id FROM tickets WHERE id=$1', [ticketId])).rows[0].assignee_id, fixture.users.manager.id);
    await admin.goto(origin + created.redirect);
    const upload = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Upload file', exact: true }) }).first();
    await admin.getByText('Attach a file to this message', { exact: true }).first().click();
    await upload.getByLabel('Attachment', { exact: true }).setInputFiles({ name: 'operations.txt', mimeType: 'text/plain', buffer: Buffer.from('Protected browser archive bytes\n') });
    const uploadResponse = admin.waitForResponse(response => new URL(response.url()).pathname === '/api/files' && response.request().method() === 'POST');
    await upload.getByRole('button', { name: 'Upload file', exact: true }).click(); const uploaded = await uploadResponse; assert.equal(uploaded.status(), 200); const fileId = (await uploaded.json()).id;
    await action(admin, 'admin', 'status', { ticket_id: ticketId, version: await currentVersion(), status: 'resolved', resolution_details: 'Archived without reopening' });
    await admin.goto(origin + '/manage/operations');
    await admin.getByRole('tab', { name: /^Files/ }).click();
    const fileDetails = admin.locator('tr').filter({ has: admin.locator(`input[name="id"][value="${fileId}"]`) });
    await Promise.all([admin.waitForNavigation({ waitUntil: 'load' }), fileDetails.getByRole('button', { name: 'Archive file', exact: true }).click()]);
    assert.equal((await customer.request.get(origin + '/api/files/' + fileId)).status(), 404);
    await Promise.all([admin.waitForNavigation({ waitUntil: 'load' }), fileDetails.getByRole('button', { name: 'Restore file', exact: true }).click()]);
    assert.equal(await (await customer.request.get(origin + '/api/files/' + fileId)).text(), 'Protected browser archive bytes\n');
    await admin.getByRole('tab', { name: /^Tickets/ }).click();
    const ticketDetails = admin.locator('tr').filter({ has: admin.locator(`input[name="id"][value="${ticketId}"]`) });
    await Promise.all([admin.waitForNavigation({ waitUntil: 'load' }), ticketDetails.getByRole('button', { name: 'Archive ticket', exact: true }).click()]);
    assert.equal((await customer.goto(origin + created.redirect)).status(), 404); assert.equal((await customer.request.get(origin + '/api/files/' + fileId)).status(), 404);
    await Promise.all([admin.waitForNavigation({ waitUntil: 'load' }), ticketDetails.getByRole('button', { name: 'Restore ticket', exact: true }).click()]);
    assert.equal((await customer.goto(origin + created.redirect)).status(), 200);
    assert.equal((await database().query('SELECT status FROM tickets WHERE id=$1', [ticketId])).rows[0].status, 'resolved');
    await customer.locator('article.message').getByText('Operations browser conversation', { exact: true }).waitFor();
    await admin.getByRole('tab', { name: /^Audit/ }).click();
    await admin.getByRole('heading', { name: 'Audit history', exact: true }).waitFor();
    await admin.screenshot({ path: 'test-results/operations-admin.png', fullPage: true });
    await agent.goto(origin + '/reports'); await agent.screenshot({ path: 'test-results/operations-reports.png', fullPage: true });
    assert.deepEqual(errors, []);
    console.log('PASS: production Chromium scoped reports/CSV exports, strict atomic imports and samples, departing reassignment, reversible ticket/file archive with preserved status/bytes, audit UI and customer/staff/foreign denials.');
  } finally { await Promise.all(contexts.map(context => context.close())); }
}
