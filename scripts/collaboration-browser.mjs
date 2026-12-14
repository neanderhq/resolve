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
    await current.getByRole('button', { name: 'Sign in', exact: true }).click();
    await current.waitForURL(url.includes('return_to=') ? /\/tickets\/[a-f0-9-]+$/ : origin + '/');
  }
  async function create(subject) {
    const response = await page.request.post(origin + '/api/actions/create-ticket', { headers: { origin }, form: { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject, body: 'Browser collaboration intake' } });
    assert.equal(response.status(), 200);
    return (await response.json()).redirect;
  }
  const recoveryKey = (ticketId, kind, actor = 'admin') => `resolve:composer:${fixture.users[actor].id}:${ticketId}:${kind}`;
  const drafts = (ticketId, kind) => database().query('SELECT body FROM ticket_drafts WHERE ticket_id=$1 AND user_id=$2 AND kind=$3', [ticketId, fixture.users.admin.id, kind]);
  async function cleanComposer(ticketId, kind) {
    const editor = page.getByRole('textbox', { name: kind === 'note' ? 'Private note' : 'Public reply', exact: true });
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), '');
    assert.deepEqual(await editor.locator('xpath=ancestor::form').getByRole('listbox').evaluateAll(elements => elements.flatMap(element => Array.from(element.selectedOptions, option => option.value))), []);
    assert.equal((await drafts(ticketId, kind)).rowCount, 0);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), recoveryKey(ticketId, kind)), null);
  }
  async function checkLogoutRecovery() {
    const draftTicket = await create(marker + ' logout draft'), sendTicket = await create(marker + ' logout send');
    const draftKey = recoveryKey(draftTicket.split('/').pop(), 'note');
    const sendKey = recoveryKey(sendTicket.split('/').pop(), 'note');
    const managerKey = recoveryKey(draftTicket.split('/').pop(), 'note', 'manager');
    const managerOffscreenKey = recoveryKey(sendTicket.split('/').pop(), 'note', 'manager');
    const otherTab = await context.newPage();
    const awayTab = await context.newPage();
    for (const tab of [otherTab, awayTab]) tab.on('pageerror', error => errors.push(error.message));
    async function openNote(tab, ticket) {
      await tab.goto(origin + ticket);
      await tab.getByText('Add a private note', { exact: true }).click();
      return tab.getByRole('textbox', { name: 'Private note', exact: true }).and(tab.locator(':enabled'));
    }
    try {
      await (await openNote(page, draftTicket)).fill('Unsent private note ' + marker);
      const otherEditor = await openNote(otherTab, draftTicket);
      await otherEditor.fill('Private note in another tab ' + marker);
      await (await openNote(awayTab, draftTicket)).fill('Private note in the tab leaving Resolve ' + marker);
      await awayTab.goto('about:blank');
      await (await openNote(page, sendTicket)).fill('Private note awaiting confirmation ' + marker);
      await page.route('**/api/actions/note', async route => {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        await route.abort('failed');
      });
      await page.getByRole('button', { name: 'Save private note', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Send not confirmed.' }).waitFor();
      await page.unroute('**/api/actions/note');
      const recovery = (tab, key) => tab.evaluate(key => JSON.parse(sessionStorage.getItem(key)), key);
      assert.equal((await recovery(page, draftKey)).body, 'Unsent private note ' + marker);
      assert.ok((await recovery(page, sendKey)).submission?.submission_id);
      assert.equal((await recovery(otherTab, draftKey)).body, 'Private note in another tab ' + marker);

      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await page.waitForURL(origin + '/login');
      assert.equal(await recovery(page, draftKey), null);
      assert.equal(await recovery(page, sendKey), null);
      await otherTab.getByRole('textbox', { name: 'Private note', exact: true }).waitFor({ state: 'detached' });
      assert.equal(await recovery(otherTab, draftKey), null);

      await login(page, 'admin');
      for (const ticket of [draftTicket, sendTicket]) {
        await openNote(page, ticket);
        await cleanComposer(ticket.split('/').pop(), 'note');
      }
      await awayTab.addInitScript(key => {
        window.hadComposerRecoveryOnLoad = sessionStorage.getItem(key) !== null;
      }, draftKey);
      const returningEditor = await openNote(awayTab, draftTicket);
      await returningEditor.waitFor();
      assert.equal(await awayTab.evaluate(() => window.hadComposerRecoveryOnLoad), true);
      assert.equal(await returningEditor.inputValue(), '');
      assert.equal(await recovery(awayTab, draftKey), null);

      await (await openNote(page, draftTicket)).fill('Private note on the stale staff page ' + marker);
      await login(otherTab, 'manager');
      const managerEditor = await openNote(otherTab, draftTicket);
      await managerEditor.fill('Private note for the current session ' + marker);
      assert.ok(await recovery(page, draftKey));
      assert.ok(await recovery(otherTab, managerKey));
      assert.equal(await page.locator('.profile strong').textContent(), fixture.users.admin.name);

      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await page.waitForURL(origin + '/login');
      assert.equal(await recovery(page, draftKey), null);
      await otherTab.getByRole('textbox', { name: 'Private note', exact: true }).waitFor({ state: 'detached' });
      assert.equal(await recovery(otherTab, managerKey), null);

      await login(page, 'manager');
      await (await openNote(page, draftTicket)).fill('Private note with shared storage restricted ' + marker);
      await (await openNote(otherTab, sendTicket)).fill('Private note on a previous ticket with shared storage restricted ' + marker);
      await (await openNote(otherTab, draftTicket)).fill('Private note in an open tab with shared storage restricted ' + marker);
      await (await openNote(awayTab, draftTicket)).fill('Private note in a returning tab with shared storage restricted ' + marker);
      assert.ok(await recovery(page, managerKey));
      assert.ok(await recovery(otherTab, managerKey));
      assert.ok(await recovery(otherTab, managerOffscreenKey));
      assert.ok(await recovery(awayTab, managerKey));
      await awayTab.goto('about:blank');
      await page.evaluate(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (this === window.localStorage) throw new DOMException('Shared storage write denied', 'SecurityError');
          setItem.call(this, key, value);
        };
      });
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await page.waitForURL(origin + '/login');
      assert.equal(await recovery(page, managerKey), null);
      await otherTab.getByRole('textbox', { name: 'Private note', exact: true, includeHidden: true }).waitFor({ state: 'detached' });
      assert.equal(await recovery(otherTab, managerKey), null);
      await otherTab.waitForFunction(key => sessionStorage.getItem(key) === null, managerOffscreenKey);

      await login(page, 'manager');
      await awayTab.addInitScript(key => {
        window.hadManagerComposerRecoveryOnLoad = sessionStorage.getItem(key) !== null;
      }, managerKey);
      const returningManagerEditor = await openNote(awayTab, draftTicket);
      await returningManagerEditor.waitFor();
      assert.equal(await awayTab.evaluate(() => window.hadManagerComposerRecoveryOnLoad), true);
      assert.equal(await returningManagerEditor.inputValue(), '');
      assert.equal(await recovery(awayTab, managerKey), null);
    } finally { await Promise.all([otherTab.close(), awayTab.close()]); }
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
    const noteForm = page.locator('form').filter({ has: page.getByRole('textbox', { name: 'Private note', exact: true }) });
    const editor = noteForm.getByRole('textbox', { name: 'Private note', exact: true });
    await noteForm.getByRole('combobox', { name: 'Insert a personal canned reply', exact: true }).selectOption({ label: marker });
    await noteForm.getByRole('listbox', { name: 'Notify staff privately (up to 20)', exact: true }).selectOption(fixture.users.manager.id);
    assert.equal(await editor.inputValue(), privateText);
    await page.reload();
    await page.getByText('Add a private note', { exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Recovered your draft from this browser tab.' }).waitFor();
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
    const browserOnlyText = 'Unsaved private note edit ' + marker;
    await editor.fill(browserOnlyText);
    const session = (await context.cookies()).find(cookie => cookie.name === SESSION_COOKIE);
    await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(session.value)]);
    await page.unroute('**/api/actions/save-draft');
    await noteForm.getByRole('button', { name: 'Save private draft', exact: true }).click();
    await noteForm.getByRole('link', { name: 'Sign in again and return to this conversation', exact: true }).waitFor();
    await login(page, 'admin', '/login?return_to=' + encodeURIComponent(source));
    await page.getByText('Add a private note', { exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Recovered your draft from this browser tab.' }).waitFor();
    assert.equal(await editor.inputValue(), browserOnlyText);
    await editor.fill(privateText);
    await page.route('**/api/actions/save-draft', async route => { savePayloads.push(route.request().postData()); await route.continue(); });
    await noteForm.getByRole('button', { name: 'Save private draft', exact: true }).click();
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
    await page.getByText('Add a private note', { exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Recovered an unconfirmed send.' }).waitFor();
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
    await login(page, 'admin', '/login?return_to=' + encodeURIComponent(source));
    await page.getByText('Add a private note', { exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Recovered an unconfirmed send.' }).waitFor();
    assert.equal(await editor.inputValue(), privateText);
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), noteForm.getByRole('button', { name: 'Save private note', exact: true }).click()]);
    assert.equal(sends.length, 3); assert.equal(sends[1], sends[0]); assert.equal(sends[2], sends[0]); assert.equal(savePayloads.length, savesBeforeReplay);
    await page.getByText('Add a private note', { exact: true }).click();
    await cleanComposer(sourceId, 'note');
    await page.goto(origin + primary);
    await page.goto(origin + source);
    await page.getByText('Add a private note', { exact: true }).click();
    await cleanComposer(sourceId, 'note');
    await page.reload();
    await page.getByText('Add a private note', { exact: true }).click();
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
    await manager.goto(origin + '/notifications');
    assert.equal(await manager.getByRole('link', { name: marker + ' secondary', exact: true }).count(), 1);
    await page.reload();
    await page.getByText('Merge duplicate conversation', { exact: true }).click();
    await page.getByRole('combobox', { name: 'Primary conversation', exact: true }).selectOption(primary.split('/').pop());
    await page.getByLabel('I understand this conversation becomes read-only.', { exact: true }).check();
    await page.getByRole('button', { name: 'Merge into primary ticket', exact: true }).click();
    await page.waitForURL(origin + primary);
    await page.locator('article.message').getByText(privateText, { exact: true }).waitFor();
    assert.equal(await page.locator('article.message').getByText(privateText, { exact: true }).count(), 1);
    await page.getByText('Add a private note', { exact: true }).click();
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
    await page.getByRole('button', { name: 'Save public draft', exact: true }).click();
    await publicEditor.locator('xpath=ancestor::form').getByRole('status').filter({ hasText: 'Draft saved to your account.' }).waitFor();
    assert.equal((await drafts(primaryId, 'reply')).rows[0].body, publicBody);
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.getByRole('button', { name: 'Send public reply ↗', exact: true }).click()]);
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
    await checkLogoutRecovery();
    assert.deepEqual(errors, []);
    console.log('PASS: collaboration Chromium journey covers personal canned text, private mentions, presence, lost draft-save response, expired-session re-login, explicit sign-out recovery cleanup in stale-account pages and across current, open and returning tabs with normal or denied shared storage writes, reload-safe original-send replay, confirmed public/note draft clearing in DB/tab/composer after navigation/reload, and private merge-file preservation with read-only/customer exclusions and no duplicates.');
  } finally { await Promise.all([context.close(), managerContext.close(), customerContext.close()]); }
}
