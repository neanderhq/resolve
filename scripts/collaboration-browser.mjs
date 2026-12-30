import { choose, offered, saved, signOut, unfold } from './page-actions.mjs';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { database } from '../lib/db.ts';
import { COMPOSER_BROWSER_COOKIE } from '../lib/composer-logout-server.ts';
import { digest, SESSION_COOKIE } from '../lib/security.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

export async function browserSavedReplies({ browser, fixture, origin }) {
  requireIsolatedDatabase();
  const context = await browser.newContext(), otherContext = await browser.newContext();
  const page = await context.newPage(), other = await otherContext.newPage();
  const title = 'Personal reply ' + randomUUID(), text = 'Fictional saved reply text', draft = 'My unfinished public reply';
  const otherTitle = 'Another staff account ' + randomUUID(), otherText = 'Other staff private saved text';
  const errors = [], actions = [];
  for (const current of [page, other]) current.on('pageerror', error => errors.push(error.message));
  async function login(current, key) {
    await current.goto(origin + '/login');
    await current.getByLabel('Business workspace', { exact: true }).fill(fixture.users[key].workspace);
    await current.getByLabel('Email address', { exact: true }).fill(fixture.users[key].email);
    await current.getByLabel('Password', { exact: true }).fill(fixture.password);
    await current.getByRole('button', { name: 'Sign in', exact: true }).click();
    await current.waitForURL(origin + '/');
  }
  try {
    await login(other, 'admin');
    const created = await other.request.post(origin + '/api/actions/create-ticket', { headers: { origin }, form: { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject: title, body: 'Fictional saved-reply intake' } });
    assert.equal(created.status(), 200);
    const path = (await created.json()).redirect, ticketId = path.split('/').pop();
    const messageCount = async () => (await database().query('SELECT count(*)::int AS count FROM messages WHERE ticket_id=$1', [ticketId])).rows[0].count;
    const before = await messageCount();
    await login(page, 'agent');
    await login(other, 'manager');
    const stored = await other.request.post(origin + '/api/actions/save-canned', { headers: { origin }, form: { ticket_id: ticketId, actor_id: fixture.users.manager.id, title: otherTitle, body: otherText } });
    assert.equal(stored.status(), 200);
    page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/actions/')) actions.push(new URL(request.url()).pathname); });
    await page.goto(origin + path);
    const editor = page.getByRole('textbox', { name: 'Public reply', exact: true });
    const form = editor.locator('xpath=ancestor::form');
    const selector = form.getByRole('combobox', { name: 'Insert a saved reply', exact: true });
    const create = form.getByRole('button', { name: 'Create a personal saved reply', exact: true });
    await create.and(page.locator(':enabled')).waitFor();
    assert.equal(await selector.isVisible(), true);
    assert.equal(await selector.isDisabled(), true);
    assert.equal(await selector.textContent(), 'No saved replies yet');
    await editor.fill(draft);
    await create.click();
    const newTitle = page.getByLabel('New reply title', { exact: true });
    assert.equal(await newTitle.evaluate(input => input === document.activeElement), true);
    assert.equal(await editor.inputValue(), draft);
    await page.getByRole('button', { name: 'Return to public reply', exact: true }).click();
    assert.equal(await editor.evaluate(input => input === document.activeElement), true);
    assert.equal(await editor.inputValue(), draft);
    await create.click();
    await newTitle.fill(title);
    await page.getByLabel('New reply text', { exact: true }).fill(text);
    await saved(page, page.getByRole('button', { name: 'Save reply', exact: true }));
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), draft, 'Creating a personal reply preserves the unsaved composer draft');
    assert.deepEqual(await offered(selector), ['Choose saved text…', title]);
    assert.ok(!(await page.content()).includes(otherText));
    assert.ok(!(await page.content()).includes(otherTitle));
    await choose(selector, { label: title });
    assert.equal(await editor.inputValue(), draft + '\n\n' + text);
    assert.equal(await selector.textContent(), 'Choose saved text…');
    await page.reload();
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), draft + '\n\n' + text, 'Inserted text remains in tab recovery');
    await form.getByRole('button', { name: 'Manage personal saved replies', exact: true }).click();
    assert.equal(await newTitle.evaluate(input => input === document.activeElement), true);
    await page.getByRole('button', { name: 'Return to public reply', exact: true }).click();
    assert.equal(await editor.inputValue(), draft + '\n\n' + text);
    await editor.fill('x'.repeat(19999));
    await choose(selector, { label: title });
    await form.getByRole('status').filter({ hasText: 'Nothing was inserted' }).waitFor();
    assert.equal((await editor.inputValue()).length, 19999);
    assert.deepEqual(actions, ['/api/actions/save-canned'], 'Creating, returning and inserting never submits a message or saves the composer');
    assert.equal(await messageCount(), before);
    assert.equal((await database().query('SELECT count(*)::int AS count FROM mail_outbox WHERE ticket_id=$1', [ticketId])).rows[0].count, 0);
    await other.goto(origin + path);
    const otherForm = other.getByRole('textbox', { name: 'Public reply', exact: true }).locator('xpath=ancestor::form');
    assert.deepEqual(await offered(otherForm.getByRole('combobox', { name: 'Insert a saved reply', exact: true })), ['Choose saved text…', otherTitle]);
    assert.ok(!(await other.content()).includes(text));
    await login(other, 'customer');
    await other.goto(origin + path);
    assert.equal(await other.getByRole('combobox', { name: 'Insert a saved reply', exact: true }).count(), 0);
    assert.equal(await other.getByRole('button', { name: 'Create a personal saved reply', exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: saved replies in Chromium cover empty agent composer, create/return with unsaved draft, append without sending, reload recovery, length limit, personal isolation and customer exclusion.');
  } finally { await Promise.all([context.close(), otherContext.close()]); }
}

export async function browserCollaboration({ browser, fixture, origin }) {
  requireIsolatedDatabase();
  await browserSavedReplies({ browser, fixture, origin });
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
    const [response] = await Promise.all([
      current.waitForResponse(origin + '/api/actions/login'),
      current.getByRole('button', { name: 'Sign in', exact: true }).click(),
    ]);
    assert.equal(response.status(), 200);
    await current.waitForURL(url.includes('return_to=') ? /\/tickets\/[a-f0-9-]+$/ : origin + '/');
  }
  async function create(subject) {
    const response = await page.request.post(origin + '/api/actions/create-ticket', { headers: { origin }, form: { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject, body: 'Browser collaboration intake' } });
    assert.equal(response.status(), 200);
    return (await response.json()).redirect;
  }
  const recoveryKey = (ticketId, kind) => `resolve:composer:${fixture.users.admin.id}:${ticketId}:${kind}`;
  const drafts = (ticketId, kind) => database().query('SELECT body FROM ticket_drafts WHERE ticket_id=$1 AND user_id=$2 AND kind=$3', [ticketId, fixture.users.admin.id, kind]);
  async function cleanComposer(ticketId, kind) {
    const editor = page.getByRole('textbox', { name: kind === 'note' ? 'Private note' : 'Public reply', exact: true });
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), '');
    assert.equal(await editor.locator('xpath=ancestor::form').getByText('Notifies', { exact: true }).count(), 0);
    assert.equal((await drafts(ticketId, kind)).rowCount, 0);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), recoveryKey(ticketId, kind)), null);
  }
  try {
    // Simulate a browser where localStorage reads remain denied through re-login.
    await page.addInitScript(() => {
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (this === localStorage) throw new DOMException('Synthetic localStorage denial', 'SecurityError');
        return getItem.call(this, key);
      };
    });
    await login(page, 'admin');
    const primary = await create(marker + ' primary'), source = await create(marker + ' secondary'), sourceId = source.split('/').pop();
    await page.goto(origin + source);
    await unfold(page.getByText('Your personal saved replies (0)', { exact: true }));
    await page.getByLabel('New reply title', { exact: true }).fill(marker);
    await page.getByLabel('New reply text', { exact: true }).fill(privateText);
    await saved(page, page.getByRole('button', { name: 'Save reply', exact: true }));
    await unfold(page.getByText('Add a private note', { exact: true }));
    const noteForm = page.locator('form').filter({ has: page.getByRole('textbox', { name: 'Private note', exact: true }) });
    const editor = noteForm.getByRole('textbox', { name: 'Private note', exact: true });
    await choose(noteForm.getByRole('combobox', { name: 'Insert a saved reply', exact: true }), { label: marker });
    await noteForm.getByRole('button', { name: 'Notify staff', exact: true }).click();
    await page.getByRole('dialog', { name: 'Notify staff privately', exact: true }).getByRole('checkbox', { name: fixture.users.manager.name, exact: true }).check();
    await page.keyboard.press('Escape');
    assert.equal(await editor.inputValue(), privateText);
    await page.reload();
    await unfold(page.getByText('Add a private note', { exact: true }));
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), privateText);
    const savePayloads = [];
    await page.route('**/api/actions/save-draft', async route => {
      savePayloads.push(route.request().postData());
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      if (savePayloads.length === 1) await route.abort('failed'); else await route.fulfill({ response });
    });
    await noteForm.getByRole('button', { name: 'Save draft of the private note', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Could not reach Neander Customer Help Desk.' }).waitFor();
    await page.reload();
    await unfold(page.getByText('Add a private note', { exact: true }));
    const session = (await context.cookies()).find(cookie => cookie.name === SESSION_COOKIE);
    await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(session.value)]);
    await page.unroute('**/api/actions/save-draft');
    await noteForm.getByRole('button', { name: 'Save draft of the private note', exact: true }).click();
    await noteForm.getByRole('link', { name: 'Sign in again and return to this conversation', exact: true }).waitFor();
    await context.clearCookies({ name: COMPOSER_BROWSER_COOKIE });
    await login(page, 'admin', '/login?return_to=' + encodeURIComponent(source));
    await unfold(page.getByText('Add a private note', { exact: true }));
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), privateText);
    await page.route('**/api/actions/save-draft', async route => { savePayloads.push(route.request().postData()); await route.continue(); });
    await noteForm.getByRole('button', { name: 'Save draft of the private note', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Draft saved to your account.' }).waitFor();
    assert.equal(savePayloads[1], savePayloads[0]);
    const sends = [];
    await page.route('**/api/actions/note', async route => {
      sends.push(route.request().postData());
      assert.equal(await editor.isDisabled(), true);
      const response = await route.fetch();
      if (response.status() === 401) { await route.fulfill({ response }); return; }
      assert.equal(response.status(), 200);
      if (sends.length === 1) await route.abort('failed'); else await route.fulfill({ response });
    });
    await noteForm.getByRole('button', { name: 'Save private note', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Send not confirmed.' }).waitFor();
    assert.equal((await drafts(sourceId, 'note')).rowCount, 0);
    const unconfirmed = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), recoveryKey(sourceId, 'note'));
    assert.deepEqual(unconfirmed.submission, Object.fromEntries(new URLSearchParams(sends[0])));
    assert.equal(await editor.inputValue(), privateText);
    const savesBeforeReplay = savePayloads.length;
    const editedText = 'Unsent edit after unconfirmed note ' + marker;
    await editor.fill(editedText);
    await page.reload();
    await unfold(page.getByText('Add a private note', { exact: true }));
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), editedText);
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, recoveryKey(sourceId, 'note')), unconfirmed.submission);
    await noteForm.getByRole('button', { name: 'Save private note', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Restore its original text' }).waitFor();
    assert.equal(sends.length, 1); assert.equal(savePayloads.length, savesBeforeReplay);
    await noteForm.getByRole('button', { name: 'Restore original unconfirmed send', exact: true }).click();
    assert.equal(await editor.inputValue(), privateText);
    const currentSession = (await context.cookies()).find(cookie => cookie.name === SESSION_COOKIE);
    await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(currentSession.value)]);
    await noteForm.getByRole('button', { name: 'Save private note', exact: true }).click();
    await noteForm.getByRole('link', { name: 'Sign in again and return to this conversation', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, recoveryKey(sourceId, 'note')), unconfirmed.submission);
    // A legacy record has no browser binding or stored logout generation.
    await page.evaluate(key => {
      const record = JSON.parse(sessionStorage.getItem(key));
      delete record.logoutBrowser;
      delete record.logoutGeneration;
      sessionStorage.setItem(key, JSON.stringify(record));
      sessionStorage.removeItem('resolve:composer-browser');
    }, recoveryKey(sourceId, 'note'));
    await context.clearCookies({ name: COMPOSER_BROWSER_COOKIE });
    await login(page, 'admin', '/login?return_to=' + encodeURIComponent(source));
    await unfold(page.getByText('Add a private note', { exact: true }));
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), privateText);
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, recoveryKey(sourceId, 'note')), unconfirmed.submission);
    await saved(page, noteForm.getByRole('button', { name: 'Save private note', exact: true }));
    assert.equal(sends.length, 3); assert.equal(sends[1], sends[0]); assert.equal(sends[2], sends[0]); assert.equal(savePayloads.length, savesBeforeReplay);
    await unfold(page.getByText('Add a private note', { exact: true }));
    await cleanComposer(sourceId, 'note');
    await page.goto(origin + primary);
    await page.goto(origin + source);
    await unfold(page.getByText('Add a private note', { exact: true }));
    await cleanComposer(sourceId, 'note');
    await page.reload();
    await unfold(page.getByText('Add a private note', { exact: true }));
    await cleanComposer(sourceId, 'note');
    const messages = (await database().query('SELECT id FROM messages WHERE ticket_id=$1 AND body=$2', [sourceId, privateText])).rows;
    assert.equal(messages.length, 1);
    assert.equal((await database().query('SELECT count(*)::int count FROM messages WHERE ticket_id=$1 AND body=$2', [sourceId, editedText])).rows[0].count, 0);
    assert.equal((await database().query('SELECT count(*)::int count FROM staff_notifications WHERE message_id=$1', [messages[0].id])).rows[0].count, 1);
    const uploaded = await page.request.post(origin + '/api/files', { headers: { origin }, multipart: { ticket: sourceId, message: messages[0].id, id: randomUUID(), file: { name: 'browser-merge.txt', mimeType: 'text/plain', buffer: Buffer.from('Private merge attachment bytes') } } });
    assert.equal(uploaded.status(), 200);
    const file = (await database().query('SELECT id FROM attachments WHERE message_id=$1', [messages[0].id])).rows[0];
    await login(manager, 'manager');
    await manager.goto(origin + source);
    await manager.getByRole('status').filter({ hasText: 'Also viewing: Avery Admin' }).waitFor();
    // The old address opens the start page with the drawer. A press marks it as read and opens the note.
    await manager.goto(origin + '/notifications');
    assert.equal(manager.url(), origin + '/?open=notifications');
    const notifications = manager.getByRole('dialog', { name: 'Notifications', exact: true }), mention = notifications.getByRole('link').filter({ hasText: marker + ' secondary' });
    await mention.waitFor();
    assert.equal(await mention.count(), 1);
    await mention.click();
    await manager.waitForURL(origin + source + '#message-' + messages[0].id);
    await notifications.waitFor({ state: 'detached' });
    await manager.locator('#message-' + messages[0].id).getByText(privateText, { exact: true }).waitFor();
    for (let i = 0; i < 40 && !(await database().query('SELECT read_at FROM staff_notifications WHERE message_id=$1', [messages[0].id])).rows[0].read_at; i++) await manager.waitForTimeout(100);
    assert.ok((await database().query('SELECT read_at FROM staff_notifications WHERE message_id=$1', [messages[0].id])).rows[0].read_at);
    // Pressed while a slow page loads, they open at once and the page still arrives behind them.
    const slowly = url => url.pathname === '/reports' && url.searchParams.has('_rsc');
    await manager.route(slowly, async route => { await new Promise(done => setTimeout(done, 1500)); await route.continue(); });
    const side = manager.locator('[data-app-sidebar]');
    await side.getByRole('link', { name: 'Reports', exact: true }).click();
    await manager.locator('[data-page-loader]').waitFor({ state: 'attached' });
    await side.getByRole('link', { name: /^Notifications/ }).click();
    await mention.waitFor();
    await manager.waitForURL(origin + '/reports?open=notifications');
    await manager.locator('[data-page-loader]').waitFor({ state: 'detached' });
    await manager.keyboard.press('Escape');
    await notifications.waitFor({ state: 'detached' });
    assert.equal(manager.url(), origin + '/reports');
    await manager.unroute(slowly);
    // The page beside them stays usable. A press on a link closes them and opens its page, and Back needs one step.
    const entry = side.getByRole('link', { name: /^Notifications/ });
    await entry.click();
    await notifications.waitFor();
    assert.equal(await entry.getAttribute('aria-expanded'), 'true');
    await side.getByRole('link', { name: 'Knowledge base', exact: true }).click();
    await manager.waitForURL(origin + '/manage/knowledge');
    await notifications.waitFor({ state: 'detached' });
    // The address alone says nothing: the page itself has to be there, without the logo of the wait over it.
    await manager.locator('[data-page-loader]').waitFor({ state: 'detached' });
    assert.ok(await manager.getByRole('heading', { name: 'Knowledge base', level: 1 }).isVisible());
    await manager.goBack();
    await manager.waitForURL(origin + '/reports');
    await entry.click();
    await notifications.waitFor();
    await entry.click();
    await notifications.waitFor({ state: 'detached' });
    await manager.waitForURL(origin + '/reports');
    await page.reload();
    await page.getByText('Merge duplicate conversation', { exact: true }).click();
    await choose(page.getByRole('combobox', { name: 'Primary conversation', exact: true }), primary.split('/').pop());
    await page.getByLabel('I understand this conversation becomes read-only.', { exact: true }).check();
    await page.getByRole('button', { name: 'Merge into primary ticket', exact: true }).click();
    await page.waitForURL(origin + primary);
    await page.locator('article.message').getByText(privateText, { exact: true }).waitFor();
    assert.equal(await page.locator('article.message').getByText(privateText, { exact: true }).count(), 1);
    await unfold(page.getByText('Add a private note', { exact: true }));
    await cleanComposer(primary.split('/').pop(), 'note');
    assert.equal((await drafts(sourceId, 'note')).rowCount, 0);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), recoveryKey(sourceId, 'note')), null);
    assert.equal(await page.getByRole('textbox', { name: 'Reply text', exact: true, includeHidden: true }).inputValue(), privateText);
    assert.equal(await page.getByRole('link', { name: 'Download browser-merge.txt', exact: true }).count(), 1);
    assert.equal((await page.request.get(origin + '/api/files/' + file.id)).status(), 200);
    await page.goto(origin + source);
    assert.equal(await page.getByText('This merged conversation is read-only.', { exact: false }).count(), 1);
    assert.equal(await page.getByLabel('Public reply', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Update CC', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Recover previous send result', exact: true }).count(), 0);
    assert.equal(await page.getByRole('textbox', { name: 'Private note', exact: true }).count(), 0);
    const forbidden = await page.request.post(origin + '/api/actions/status', { headers: { origin }, form: { ticket_id: sourceId, actor_id: fixture.users.admin.id, version: '1', status: 'resolved', resolution_details: 'No secondary writes' } });
    assert.equal(forbidden.status(), 409);
    await page.goto(origin + primary);
    const publicBody = 'Confirmed public reply ' + marker, primaryId = primary.split('/').pop();
    const publicEditor = page.getByRole('textbox', { name: 'Public reply', exact: true });
    await publicEditor.and(page.locator(':enabled')).waitFor();
    await publicEditor.fill(publicBody);
    await page.getByRole('button', { name: 'Save draft of the public reply', exact: true }).click();
    await publicEditor.locator('xpath=ancestor::form').getByRole('status').filter({ hasText: 'Draft saved to your account.' }).waitFor();
    assert.equal((await drafts(primaryId, 'reply')).rows[0].body, publicBody);
    await saved(page, page.getByRole('button', { name: 'Send public reply', exact: true }));
    await cleanComposer(primaryId, 'reply');
    await page.goto(origin + source);
    await page.goto(origin + primary);
    await cleanComposer(primaryId, 'reply');
    await page.reload();
    await cleanComposer(primaryId, 'reply');
    assert.equal(await page.locator('article.message').getByText(publicBody, { exact: true }).count(), 1);
    assert.equal((await database().query('SELECT count(*)::int count FROM messages WHERE ticket_id=$1 AND body=$2', [primaryId, publicBody])).rows[0].count, 1);
    await login(customer, 'customer');
    await customer.goto(origin + primary);
    const html = await customer.content();
    assert.ok(!html.includes(privateText)); assert.ok(!html.includes(file.id)); assert.ok(!html.includes('Notify staff privately')); assert.ok(!html.includes('Personal canned'));
    assert.equal((await customer.request.get(origin + '/api/files/' + file.id)).status(), 404);
    assert.equal((await customer.request.get(origin + '/notifications')).status(), 404);
    assert.equal((await customer.request.get(origin + '/api/notifications')).status(), 403);

    const unbound = await browser.newContext();
    try {
      const rowCount = async () => (await database().query('SELECT count(*)::int AS count FROM composer_logouts')).rows[0].count;
      const before = await rowCount();
      const status = await unbound.request.get(origin + '/api/composer-logout');
      assert.equal(status.status(), 409);
      const logout = await unbound.request.post(origin + '/api/actions/logout', {
        headers: { origin }, form: { composer_actor_id: fixture.users.admin.id },
      });
      assert.equal(logout.status(), 200);
      assert.equal(await rowCount(), before);
    } finally { await unbound.close(); }

    const open = await context.newPage(), returning = await context.newPage(), legacy = await context.newPage();
    for (const tab of [open, returning, legacy]) tab.on('pageerror', error => errors.push(error.message));
    const draftTicket = await create(marker + ' sign-out draft'), sendTicket = await create(marker + ' sign-out send');
    const draftKey = recoveryKey(draftTicket.split('/').pop(), 'note');
    const sendTicketId = sendTicket.split('/').pop();
    const sendKey = recoveryKey(sendTicketId, 'note');
    const unrelatedKey = `resolve:composer:${fixture.users.customer.id}:${sendTicketId}:reply`;
    const draftRecord = { body: 'Unsent note ' + marker, mentions: [], baseVersion: 1, draftVersion: 0, submission: null, saveAttempt: null };
    const pendingRecord = { ...draftRecord, submission: {
      ticket_id: sendTicketId, actor_id: fixture.users.admin.id, kind: 'note',
      body: draftRecord.body, version: '1', submission_id: randomUUID(), mentions: '[]',
    } };
    const legacyContext = await browser.newContext();
    try {
      const legacySession = randomBytes(32).toString('hex');
      const adminId = fixture.users.admin.id;
      await database().query(`INSERT INTO sessions(token_hash,tenant_id,user_id,expires_at)
        SELECT $1,tenant_id,id,now()+interval '5 minutes' FROM users WHERE id=$2`, [digest(legacySession), adminId]);
      await legacyContext.addCookies([{ name: SESSION_COOKIE, value: legacySession, url: origin }]);
      const legacySignOut = await legacyContext.newPage(), dormant = await legacyContext.newPage();
      await legacyContext.route('**/api/composer-logout', route => route.fulfill({ status: 409, json: {} }));
      await legacySignOut.goto(origin + '/');
      await legacySignOut.getByRole('button', { name: /^User menu/ }).waitFor();
      await dormant.goto(origin + '/login');
      await dormant.evaluate(entries => {
        for (const [key, record] of entries) sessionStorage.setItem(key, JSON.stringify(record));
      }, [[draftKey, draftRecord], [sendKey, pendingRecord], [unrelatedKey, draftRecord]]);
      await dormant.goto('about:blank');
      await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(legacySession)]);
      // The page leaves right after the answer, so the answer is read before it gets there.
      let status, result;
      await legacySignOut.route(origin + '/api/actions/logout', async route => {
        const answer = await route.fetch();
        status = answer.status(); result = await answer.json();
        await route.fulfill({ response: answer });
      });
      await signOut(legacySignOut);
      await legacySignOut.waitForURL(origin + '/login');
      assert.equal(status, 200);
      assert.deepEqual(result.composerLogouts, []);
      assert.deepEqual(result.legacyActors, [adminId]);
      await legacySignOut.waitForURL(origin + '/login');
      await dormant.goto(origin + '/login');
      await dormant.waitForFunction(keys => keys.every(key => sessionStorage.getItem(key) === null), [draftKey, sendKey]);
      assert.ok(await dormant.evaluate(key => sessionStorage.getItem(key), unrelatedKey));
    } finally { await legacyContext.close(); }
    for (const tab of [page, open, returning]) {
      await tab.goto(origin + '/login');
      await tab.waitForFunction(() => sessionStorage.getItem('resolve:composer-browser'));
      await tab.evaluate(entries => {
        for (const [key, record] of entries) sessionStorage.setItem(key, JSON.stringify(record));
      }, [[draftKey, draftRecord], [sendKey, pendingRecord], [unrelatedKey, draftRecord]]);
    }
    await returning.goto('about:blank');
    // Emulate a pre-deployment tab that never received a recovery binding.
    await legacy.route('**/api/composer-logout', route => route.fulfill({ status: 409, json: {} }));
    await legacy.goto(origin + '/login');
    await legacy.evaluate(entries => {
      sessionStorage.removeItem('resolve:composer-browser');
      for (const [key, record] of entries) sessionStorage.setItem(key, JSON.stringify(record));
    }, [[draftKey, draftRecord], [sendKey, pendingRecord], [unrelatedKey, draftRecord]]);
    await legacy.goto('about:blank');
    await legacy.unroute('**/api/composer-logout');
    await legacy.addInitScript(() => {
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (this === localStorage && key.startsWith('resolve:composer-legacy-logout:')) {
          throw new DOMException('Synthetic legacy evidence read denial', 'SecurityError');
        }
        return getItem.call(this, key);
      };
    });
    await page.goto(origin + draftTicket);
    await unfold(page.getByText('Add a private note', { exact: true }));
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), draftRecord.body);
    await editor.fill(draftRecord.body + ' edited');
    await open.goto(origin + sendTicket);
    await unfold(open.getByText('Add a private note', { exact: true }));
    await open.getByRole('button', { name: 'Restore original unconfirmed send', exact: true }).waitFor();
    const logoutPath = '**/api/actions/logout';
    const clickSignOut = () => signOut(page);
    await page.route(logoutPath, route => route.fulfill({ status: 503, json: { error: 'Synthetic sign-out failure' } }));
    await clickSignOut();
    await page.getByRole('alert').filter({ hasText: 'Synthetic sign-out failure' }).waitFor();
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Synthetic sign-out failure' }).waitFor({ state: 'detached' });
    assert.equal(await editor.inputValue(), draftRecord.body + ' edited');
    await page.unroute(logoutPath);
    await open.route('**/api/composer-logout', route => route.fulfill({ status: 503, json: {} }));
    assert.equal(await open.evaluate(async () => (await fetch('/api/composer-logout')).status), 503);

    // Lose browser and session cookies, then sign in from a fresh tab while
    // the original admin tabs still hold their old server-registered binding.
    const staleBinding = await page.evaluate(() => sessionStorage.getItem('resolve:composer-browser'));
    assert.ok(staleBinding);
    await context.clearCookies({ name: COMPOSER_BROWSER_COOKIE });
    await context.clearCookies({ name: SESSION_COOKIE });
    const switcher = await context.newPage();
    await login(switcher, 'manager');
    await switcher.waitForFunction(() => sessionStorage.getItem('resolve:composer-browser'));
    const currentBinding = await switcher.evaluate(() => sessionStorage.getItem('resolve:composer-browser'));
    assert.notEqual(currentBinding, staleBinding);
    const switchedDraftKey = `resolve:composer:${fixture.users.manager.id}:${draftTicket.split('/').pop()}:note`;
    const switchedSendKey = `resolve:composer:${fixture.users.manager.id}:${sendTicketId}:note`;
    // Reuse a tab that retained the admin binding. Recovery produced by the
    // manager's composer is scoped to the manager's current registration.
    await returning.goto(origin + draftTicket);
    await unfold(returning.getByText('Add a private note', { exact: true }));
    await returning.getByRole('textbox', { name: 'Private note', exact: true }).fill('Manager draft ' + marker);
    await returning.evaluate(([draft, pending, oldBinding, managerId]) => {
      const saved = JSON.parse(sessionStorage.getItem(draft));
      if (sessionStorage.getItem('resolve:composer-browser') !== oldBinding || saved.logoutBrowser === oldBinding) {
        throw new Error('The fixture did not switch bindings');
      }
      sessionStorage.setItem(pending, JSON.stringify({ ...saved, submission: {
        ticket_id: pending.split(':')[3], actor_id: managerId, kind: 'note',
        body: saved.body, version: '1', submission_id: crypto.randomUUID(), mentions: '[]',
      } }));
    }, [switchedDraftKey, switchedSendKey, staleBinding, fixture.users.manager.id]);
    await returning.goto('about:blank');
    const managerSession = (await context.cookies(origin)).find(cookie => cookie.name === SESSION_COOKIE);
    assert.ok(managerSession);
    const managerKey = `resolve:composer:${fixture.users.manager.id}:${sendTicketId}:note`;
    await switcher.evaluate(([key, record]) => sessionStorage.setItem(key, JSON.stringify(record)), [
      managerKey, { ...draftRecord, logoutBrowser: currentBinding, logoutGeneration: 0 },
    ]);
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key === 'resolve:composer-logout') throw new DOMException('Synthetic notification denial', 'SecurityError');
        return setItem.call(this, key, value);
      };
    });
    await clickSignOut();
    await page.waitForURL(origin + '/login');
    await open.getByRole('textbox', { name: 'Private note', exact: true }).waitFor({ state: 'detached' });
    await context.clearCookies({ name: COMPOSER_BROWSER_COOKIE });
    assert.ok(!(await context.cookies(origin)).some(cookie => cookie.name === COMPOSER_BROWSER_COOKIE));
    await returning.goto(origin + '/login');
    await returning.waitForFunction(keys => keys.every(key => sessionStorage.getItem(key) === null), [switchedDraftKey, switchedSendKey]);
    await legacy.goto(origin + '/login');
    assert.equal(await legacy.evaluate(() => sessionStorage.getItem('resolve:composer-browser')), null);
    for (const tab of [page, open, returning, legacy]) {
      await tab.waitForFunction(keys => keys.every(key => sessionStorage.getItem(key) === null), [draftKey, sendKey]);
      assert.ok(await tab.evaluate(key => sessionStorage.getItem(key), unrelatedKey));
    }
    await switcher.waitForFunction(key => sessionStorage.getItem(key) === null, managerKey);
    assert.equal((await database().query('SELECT revoked_at IS NOT NULL AS revoked FROM sessions WHERE token_hash=$1', [digest(managerSession.value)])).rows[0]?.revoked, true);
    const isolated = await (await manager.request.get(origin + '/api/composer-logout')).json();
    assert.deepEqual(isolated.generations, { [fixture.users.manager.id]: 0 });
    console.log('PASS: explicit sign-out clears dormant legacy records after an unregistered session expires and verifies returning recovery against each record’s binding. Incidental expiry preserves the original note and send key.');

    const reboundContext = await browser.newContext();
    try {
      const oldTab = await reboundContext.newPage(), dormant = await reboundContext.newPage();
      const noteEditor = tab => tab.getByRole('textbox', { name: 'Private note', exact: true });
      const openNote = async (tab, ticket) => {
        await tab.goto(origin + ticket);
        await unfold(tab.getByText('Add a private note', { exact: true }));
      };
      await login(oldTab, 'manager');
      await openNote(oldTab, draftTicket);
      await noteEditor(oldTab).fill('Draft from the original binding ' + marker);
      const oldRecord = await oldTab.evaluate(key => JSON.parse(sessionStorage.getItem(key)), switchedDraftKey);
      assert.ok(oldRecord.logoutBrowser && oldRecord.openedAt);
      await dormant.goto(origin + '/login');
      await dormant.evaluate(([key, record, ticketId, actorId]) => sessionStorage.setItem(key, JSON.stringify({
        ...record, submission: { ticket_id: ticketId, actor_id: actorId, kind: 'note', body: record.body,
          version: '1', submission_id: crypto.randomUUID(), mentions: '[]' },
      })), [switchedSendKey, oldRecord, sendTicketId, fixture.users.manager.id]);
      await dormant.goto('about:blank');

      await reboundContext.clearCookies({ name: COMPOSER_BROWSER_COOKIE });
      await reboundContext.clearCookies({ name: SESSION_COOKIE });
      const newTab = await reboundContext.newPage();
      await login(newTab, 'manager');
      await newTab.waitForFunction(() => sessionStorage.getItem('resolve:composer-browser'));
      assert.notEqual(await newTab.evaluate(() => sessionStorage.getItem('resolve:composer-browser')), oldRecord.logoutBrowser);
      const [reboundLogout] = await Promise.all([
        newTab.waitForResponse(origin + '/api/actions/logout'),
        signOut(newTab),
      ]);
      assert.equal(reboundLogout.status(), 200);
      await newTab.waitForURL(origin + '/login');
      await noteEditor(oldTab).waitFor({ state: 'detached' });
      assert.equal(await oldTab.evaluate(key => sessionStorage.getItem(key), switchedDraftKey), null);

      await dormant.goto(origin + '/login');
      await dormant.waitForFunction(key => sessionStorage.getItem(key) === null, switchedSendKey);
      await login(newTab, 'manager');
      await openNote(newTab, draftTicket);
      const freshDraft = 'Draft written after sign-out ' + marker;
      await noteEditor(newTab).fill(freshDraft);
      await newTab.reload();
      await unfold(newTab.getByText('Add a private note', { exact: true }));
      await noteEditor(newTab).and(newTab.locator(':enabled')).waitFor();
      assert.equal(await noteEditor(newTab).inputValue(), freshDraft);
      console.log('PASS: same-account sign-out after rebinding clears the old editor and a dormant original send, and preserves a subsequent draft across reload.');

      await newTab.route('**/api/composer-logout', route => route.fulfill({ status: 503, json: {} }));
      const firstStatus = newTab.waitForResponse(origin + '/api/composer-logout');
      await openNote(newTab, sendTicket);
      assert.equal((await firstStatus).status(), 503);
      assert.equal(await newTab.evaluate(key => sessionStorage.getItem(key), switchedSendKey), null);
      const newNote = 'Private note composed during a status outage ' + marker;
      await noteEditor(newTab).fill(newNote);
      const [noteResponse] = await Promise.all([
        newTab.waitForResponse(origin + '/api/actions/note'),
        newTab.getByRole('button', { name: 'Save private note', exact: true }).click(),
      ]);
      assert.equal(noteResponse.status(), 200);
      await newTab.getByText(newNote, { exact: true }).waitFor();

      await openNote(newTab, draftTicket);
      await newTab.getByRole('status').filter({ hasText: 'Browser recovery could not be verified.' }).waitFor();
      assert.equal(await noteEditor(newTab).isEnabled(), false);
      assert.equal(await noteEditor(newTab).inputValue(), '');
      assert.ok(await newTab.evaluate(key => sessionStorage.getItem(key), switchedDraftKey));
      console.log('PASS: an initial logout-status 503 allows a fresh authorized composer to send while saved recovery remains withheld.');
    } finally { await reboundContext.close(); }
    assert.deepEqual(errors, []);
    console.log('PASS: collaboration Chromium journey covers personal canned text, private mentions, presence, lost draft-save response, expired-session re-login, reload-safe original-send replay, confirmed public/note draft clearing in DB/tab/composer after navigation/reload, and private merge-file preservation with read-only/customer exclusions and no duplicates. Repeated private text is saved canned text, not a revived composer draft.');
  } finally { await Promise.all([context.close(), managerContext.close(), customerContext.close()]); }
}
