import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database } from '../lib/db.ts';
import { digest, SESSION_COOKIE } from '../lib/security.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

export async function browserCollaboration({ browser, fixture, origin }) {
  requireIsolatedDatabase();
  const context = await browser.newContext(), managerContext = await browser.newContext(), customerContext = await browser.newContext();
  const page = await context.newPage(), manager = await managerContext.newPage(), customer = await customerContext.newPage();
  const marker = 'Collaboration browser ' + randomUUID(), privateText = 'Private canned note ' + marker;
  const errors = [];
  for (const current of [page, manager, customer]) current.on('pageerror', error => errors.push(error.message));
  async function login(current, key, url = '/login') {
    await current.goto(origin + url);
    await current.getByLabel('Business workspace', { exact: true }).fill(fixture.users[key].workspace);
    await current.getByLabel('Email address', { exact: true }).fill(fixture.users[key].email);
    await current.getByLabel('Password', { exact: true }).fill(fixture.password);
    await current.getByRole('button', { name: 'Sign in to Resolve', exact: false }).click();
    await current.waitForURL(url.includes('return_to=') ? /\/tickets\/[a-f0-9-]+$/ : origin + '/');
  }
  async function create(subject) {
    const response = await page.request.post(origin + '/api/actions/create-ticket', { headers: { origin }, form: { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject, body: 'Browser collaboration intake' } });
    assert.equal(response.status(), 200);
    return (await response.json()).redirect;
  }
  try {
    await login(page, 'admin');
    const primary = await create(marker + ' primary'), source = await create(marker + ' secondary'), sourceId = source.split('/').pop();
    await page.goto(origin + source);
    await page.getByText('Your personal canned replies (0)', { exact: true }).click();
    await page.getByLabel('New reply title', { exact: true }).fill(marker);
    await page.getByLabel('New reply text', { exact: true }).fill(privateText);
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.getByRole('button', { name: 'Save canned reply', exact: true }).click()]);
    await page.getByText('Add a private note', { exact: true }).click();
    const noteForm = page.locator('form').filter({ has: page.getByLabel('Private note', { exact: true }) });
    const editor = noteForm.getByLabel('Private note', { exact: true });
    await noteForm.getByLabel('Insert a personal canned reply', { exact: true }).selectOption({ label: marker });
    await noteForm.getByLabel('Notify staff privately (up to 20)', { exact: true }).selectOption(fixture.users.manager.id);
    assert.equal(await editor.inputValue(), privateText);
    await page.reload();
    await page.getByText('Add a private note', { exact: true }).click();
    assert.equal(await editor.inputValue(), privateText);
    const savePayloads = [];
    await page.route('**/api/actions/save-draft', async route => {
      savePayloads.push(route.request().postData());
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      if (savePayloads.length === 1) await route.abort('failed'); else await route.fulfill({ response });
    });
    await noteForm.getByRole('button', { name: 'Save private draft', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Could not reach Resolve.' }).waitFor();
    await page.reload();
    await page.getByText('Add a private note', { exact: true }).click();
    const session = (await context.cookies()).find(cookie => cookie.name === SESSION_COOKIE);
    await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(session.value)]);
    await page.unroute('**/api/actions/save-draft');
    await noteForm.getByRole('button', { name: 'Save private draft', exact: true }).click();
    await noteForm.getByRole('link', { name: 'Sign in again and return to this conversation', exact: true }).waitFor();
    await login(page, 'admin', '/login?return_to=' + encodeURIComponent(source));
    await page.getByText('Add a private note', { exact: true }).click();
    assert.equal(await editor.inputValue(), privateText);
    await page.route('**/api/actions/save-draft', async route => { savePayloads.push(route.request().postData()); await route.continue(); });
    await noteForm.getByRole('button', { name: 'Save private draft', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Draft saved to your account.' }).waitFor();
    assert.equal(savePayloads[1], savePayloads[0]);
    const sends = [];
    await page.route('**/api/actions/note', async route => {
      sends.push(route.request().postData());
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      if (sends.length === 1) await route.abort('failed'); else await route.fulfill({ response });
    });
    await noteForm.getByRole('button', { name: 'Save private note', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Send not confirmed.' }).waitFor();
    const savesBeforeReplay = savePayloads.length;
    await page.reload();
    await page.getByText('Add a private note', { exact: true }).click();
    assert.equal(await editor.inputValue(), privateText);
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), noteForm.getByRole('button', { name: 'Save private note', exact: true }).click()]);
    assert.equal(sends.length, 2); assert.equal(sends[1], sends[0]); assert.equal(savePayloads.length, savesBeforeReplay);
    const messages = (await database().query('SELECT id FROM messages WHERE ticket_id=$1 AND body=$2', [sourceId, privateText])).rows;
    assert.equal(messages.length, 1);
    assert.equal((await database().query('SELECT count(*)::int count FROM staff_notifications WHERE message_id=$1', [messages[0].id])).rows[0].count, 1);
    const uploaded = await page.request.post(origin + '/api/files', { headers: { origin }, multipart: { ticket: sourceId, message: messages[0].id, id: randomUUID(), file: { name: 'browser-merge.txt', mimeType: 'text/plain', buffer: Buffer.from('Private merge attachment bytes') } } });
    assert.equal(uploaded.status(), 200);
    const file = (await database().query('SELECT id FROM attachments WHERE message_id=$1', [messages[0].id])).rows[0];
    await login(manager, 'manager');
    await manager.goto(origin + source);
    await manager.getByRole('status').filter({ hasText: 'Also viewing: Avery Admin' }).waitFor();
    await manager.goto(origin + '/notifications');
    assert.equal(await manager.getByRole('link', { name: marker + ' secondary', exact: true }).count(), 1);
    await page.reload();
    await page.getByText('Merge duplicate conversation', { exact: true }).click();
    await page.getByLabel('Primary conversation', { exact: true }).selectOption(primary.split('/').pop());
    await page.getByLabel('I understand this conversation becomes read-only.', { exact: true }).check();
    await page.getByRole('button', { name: 'Merge into primary ticket', exact: true }).click();
    await page.waitForURL(origin + primary);
    await page.getByText(privateText, { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Download browser-merge.txt', exact: true }).count(), 1);
    assert.equal((await page.request.get(origin + '/api/files/' + file.id)).status(), 200);
    await page.goto(origin + source);
    assert.equal(await page.getByText('This merged conversation is read-only.', { exact: false }).count(), 1);
    assert.equal(await page.getByLabel('Public reply', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Update CC', exact: true }).count(), 0);
    const forbidden = await page.request.post(origin + '/api/actions/status', { headers: { origin }, form: { ticket_id: sourceId, actor_id: fixture.users.admin.id, version: '1', status: 'resolved', resolution_details: 'No secondary writes' } });
    assert.equal(forbidden.status(), 409);
    await login(customer, 'customer');
    await customer.goto(origin + primary);
    const html = await customer.content();
    assert.ok(!html.includes(privateText)); assert.ok(!html.includes(file.id)); assert.ok(!html.includes('Notify staff privately')); assert.ok(!html.includes('Personal canned'));
    assert.equal((await customer.request.get(origin + '/api/files/' + file.id)).status(), 404);
    assert.equal((await customer.request.get(origin + '/notifications')).status(), 404);
    assert.deepEqual(errors, []);
    console.log('PASS: collaboration Chromium journey covers personal canned text, private mentions, presence, lost draft-save response, expired-session re-login, reload-safe original-send replay and private merge-file preservation with customer exclusions.');
  } finally { await Promise.all([context.close(), managerContext.close(), customerContext.close()]); }
}
