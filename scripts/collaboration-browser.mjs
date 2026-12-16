import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database } from '../lib/db.ts';
import { composerLogoutCookie } from '../lib/composer-logout.ts';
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
    assert.deepEqual(await editor.locator('xpath=ancestor::form').getByRole('listbox').evaluateAll(elements => elements.flatMap(element => Array.from(element.selectedOptions, option => option.value))), []);
    assert.equal((await drafts(ticketId, kind)).rowCount, 0);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), recoveryKey(ticketId, kind)), null);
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
    assert.equal(await editor.inputValue(), editedText);
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, recoveryKey(sourceId, 'note')), unconfirmed.submission);
    await noteForm.getByRole('button', { name: 'Save private note', exact: true }).click();
    await noteForm.getByRole('status').filter({ hasText: 'Restore its original text' }).waitFor();
    assert.equal(sends.length, 1); assert.equal(savePayloads.length, savesBeforeReplay);
    await noteForm.getByRole('button', { name: 'Restore original unconfirmed send', exact: true }).click();
    assert.equal(await editor.inputValue(), privateText);
    // Use the record format written before logout tracking shipped.
    await page.evaluate(key => {
      const legacy = JSON.parse(sessionStorage.getItem(key));
      delete legacy.openedAt;
      sessionStorage.setItem(key, JSON.stringify(legacy));
    }, recoveryKey(sourceId, 'note'));
    const currentSession = (await context.cookies()).find(cookie => cookie.name === SESSION_COOKIE);
    await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(currentSession.value)]);
    await noteForm.getByRole('button', { name: 'Save private note', exact: true }).click();
    await noteForm.getByRole('link', { name: 'Sign in again and return to this conversation', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, recoveryKey(sourceId, 'note')), unconfirmed.submission);
    await login(page, 'admin', '/login?return_to=' + encodeURIComponent(source));
    await page.getByText('Add a private note', { exact: true }).click();
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), privateText);
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, recoveryKey(sourceId, 'note')), unconfirmed.submission);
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

    const open = await context.newPage(), returning = await context.newPage(), switcher = await context.newPage();
    const unverifiedReturning = await context.newPage();
    for (const tab of [open, returning, switcher, unverifiedReturning]) tab.on('pageerror', error => errors.push(error.message));
    const draftTicket = await create(marker + ' sign-out draft'), sendTicket = await create(marker + ' sign-out send');
    const draftKey = recoveryKey(draftTicket.split('/').pop(), 'note');
    const sendTicketId = sendTicket.split('/').pop(), sendKey = recoveryKey(sendTicketId, 'note');
    const managerId = fixture.users.manager.id;
    const managerDraftKey = `resolve:composer:${managerId}:${draftTicket.split('/').pop()}:note`;
    const managerSendKey = `resolve:composer:${managerId}:${sendTicketId}:note`;
    const unrelatedKey = `resolve:composer:${fixture.users.customer.id}:${sendTicketId}:reply`;
    const draftText = 'Unsent private note ' + marker, sendText = 'Unconfirmed private note ' + marker;
    const legacyDraft = { body: draftText, mentions: [], baseVersion: 1, draftVersion: 0, submission: null, saveAttempt: null };
    const legacySend = { ...legacyDraft, body: sendText, submission: {
      ticket_id: sendTicketId, actor_id: fixture.users.admin.id, kind: 'note',
      body: sendText, version: '1', submission_id: randomUUID(), mentions: '[]',
    } };
    const managerSend = { ...legacySend, submission: { ...legacySend.submission, actor_id: managerId, submission_id: randomUUID() } };
    const recoveryEntries = [[draftKey, legacyDraft], [sendKey, legacySend], [managerDraftKey, legacyDraft], [managerSendKey, managerSend], [unrelatedKey, legacyDraft]];
    const olderGeneration = String(Date.now() - 60_000).padStart(16, '0') + '-' + randomUUID();
    for (const tab of [page, open, returning, switcher, unverifiedReturning]) {
      await tab.goto(origin + '/login');
      await tab.evaluate(entries => {
        for (const [key, record] of entries) sessionStorage.setItem(key, JSON.stringify(record));
      }, tab === unverifiedReturning ? recoveryEntries.map(([key, record]) => [
        key, key === unrelatedKey ? record : { ...record, logoutGeneration: olderGeneration },
      ]) : recoveryEntries);
    }
    await returning.goto('about:blank');
    await unverifiedReturning.goto('about:blank');
    await page.goto(origin + draftTicket);
    await page.getByText('Add a private note', { exact: true }).click();
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), draftText);
    await editor.fill(draftText + ' edited in this tab');
    await open.goto(origin + sendTicket);
    await open.getByText('Add a private note', { exact: true }).click();
    const openEditor = open.getByRole('textbox', { name: 'Private note', exact: true });
    await open.getByRole('button', { name: 'Restore original unconfirmed send', exact: true }).waitFor();
    assert.equal(await openEditor.inputValue(), sendText);

    async function clickSignOut() {
      const action = page.getByRole('menuitem', { name: 'Sign out' });
      if (!await action.isVisible()) await page.getByRole('button', { name: /Account menu/ }).click();
      await action.click();
    }
    await page.route('**/api/actions/logout', route => route.fulfill({ status: 503, json: { error: 'Synthetic sign-out failure' } }));
    await clickSignOut();
    await page.getByRole('alert').filter({ hasText: 'Synthetic sign-out failure' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('menuitem', { name: 'Sign out' }).waitFor({ state: 'hidden' });
    assert.equal(await editor.inputValue(), draftText + ' edited in this tab');
    assert.deepEqual(await open.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, sendKey), legacySend.submission);
    await page.unroute('**/api/actions/logout');

    // Replace the shared session while leaving the original admin page open.
    await login(switcher, 'manager', '/login?return_to=' + encodeURIComponent(sendTicket));
    const managerSession = (await context.cookies(origin)).find(cookie => cookie.name === SESSION_COOKIE);
    assert.ok(managerSession);
    await switcher.getByText('Add a private note', { exact: true }).click();
    const managerEditor = switcher.getByRole('textbox', { name: 'Private note', exact: true });
    await switcher.getByRole('button', { name: 'Restore original unconfirmed send', exact: true }).waitFor();
    assert.equal(await managerEditor.inputValue(), sendText);

    const secure = origin.startsWith('https:');
    const affectedActors = [fixture.users.admin.id, managerId];
    const rejectedMarkers = affectedActors.map(id => composerLogoutCookie(id, secure));
    const markerKeys = affectedActors.map(id => 'resolve:composer-logout:' + id);
    const denyMarkerReads = (keys) => {
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (this === localStorage && keys.includes(key)) throw new DOMException('Synthetic marker read denial', 'SecurityError');
        return getItem.call(this, key);
      };
    };
    await page.route('**/api/actions/logout', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      const cookies = response.headersArray().filter(header => header.name.toLowerCase() === 'set-cookie');
      for (const name of rejectedMarkers) {
        assert.ok(cookies.some(header => header.value.startsWith(name + '=')));
        await context.clearCookies({ name });
      }
      // Retain session-cookie deletion while rejecting the composer markers.
      const sessionDeletion = cookies.find(header => header.value.startsWith(SESSION_COOKIE + '='));
      assert.ok(sessionDeletion);
      await route.fulfill({ response, headers: { ...response.headers(), 'set-cookie': sessionDeletion.value } });
    });
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key === 'resolve:composer-logout') throw new DOMException('Synthetic write denial', 'SecurityError');
        return setItem.call(this, key, value);
      };
    });
    await clickSignOut();
    await page.waitForURL(origin + '/login');
    await openEditor.waitFor({ state: 'detached' });
    await managerEditor.waitFor({ state: 'detached' });
    assert.ok(!(await context.cookies(origin)).some(cookie => rejectedMarkers.includes(cookie.name) || cookie.name === SESSION_COOKIE));
    assert.equal((await database().query('SELECT revoked_at IS NOT NULL AS revoked FROM sessions WHERE token_hash=$1', [digest(managerSession.value)])).rows[0]?.revoked, true);
    await returning.goto(origin + '/login');
    // This tab missed live delivery and can only read its older cookie marker.
    await context.addCookies(rejectedMarkers.map(name => ({ name, value: olderGeneration, url: origin + '/' })));
    await unverifiedReturning.addInitScript(denyMarkerReads, markerKeys);
    await unverifiedReturning.goto(origin + '/login');
    const affectedKeys = [draftKey, sendKey, managerDraftKey, managerSendKey];
    for (const tab of [page, open, switcher, returning, unverifiedReturning]) {
      await tab.waitForFunction(keys => keys.every(key => sessionStorage.getItem(key) === null), affectedKeys);
      assert.ok(await tab.evaluate(key => sessionStorage.getItem(key), unrelatedKey));
    }
    console.log('PASS: same-account expiry restores pre-deployment recovery and its original send key. Stale-page sign-out revokes the current session and clears both accounts’ private drafts and pending sends in initiating, open, and returning Chromium tabs despite a rejected marker cookie and denied notification write.');
    console.log('PASS: returning Chromium tab clears private drafts and pending sends when the store that recorded logout is unreadable.');

    // A new authenticated page starts after the earlier logout. Its draft and
    // send key must survive when that earlier marker becomes readable.
    const fresh = await context.newPage();
    fresh.on('pageerror', error => errors.push(error.message));
    await fresh.bringToFront();
    const managerMarkerKey = markerKeys[1];
    await fresh.goto(origin + '/login');
    const priorLogout = await fresh.evaluate(key => localStorage.getItem(key), managerMarkerKey);
    assert.ok(priorLogout);
    assert.ok(priorLogout > olderGeneration);
    await fresh.addInitScript(key => {
      if (!sessionStorage.getItem('deny-composer-marker')) return;
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (name) {
        if (this === localStorage && name === key && sessionStorage.getItem('deny-composer-marker')) {
          throw new DOMException('Synthetic marker read denial', 'SecurityError');
        }
        return getItem.call(this, name);
      };
    }, managerMarkerKey);
    await fresh.evaluate(() => sessionStorage.setItem('deny-composer-marker', '1'));
    const returnToNote = '/login?return_to=' + encodeURIComponent(sendTicket);
    await login(fresh, 'manager', returnToNote);
    await fresh.getByText('Add a private note', { exact: true }).click();
    const freshEditor = fresh.getByRole('textbox', { name: 'Private note', exact: true });
    const freshForm = freshEditor.locator('xpath=ancestor::form');
    await freshEditor.and(fresh.locator(':enabled')).waitFor();
    const browserOnlyNote = 'Browser-only note after earlier logout ' + marker;
    await freshEditor.fill(browserOnlyNote);
    await fresh.route('**/api/actions/save-draft', route => route.fulfill({ status: 200, json: { version: 1 } }));
    await fresh.route('**/api/actions/note', route => route.abort('failed'));
    await freshForm.getByRole('button', { name: 'Save private note', exact: true }).click();
    await freshForm.getByRole('status').filter({ hasText: 'Send not confirmed.' }).waitFor();
    const pending = await fresh.evaluate(key => JSON.parse(sessionStorage.getItem(key)), managerSendKey);
    assert.ok(pending.submission.submission_id);
    assert.ok(pending.openedAt > Number(priorLogout.slice(0, 16)));
    assert.equal((await database().query(
      'SELECT 1 FROM ticket_drafts WHERE ticket_id=$1 AND user_id=$2 AND kind=$3', [sendTicketId, managerId, 'note'],
    )).rowCount, 0);
    const expiring = (await context.cookies(origin)).find(cookie => cookie.name === SESSION_COOKIE);
    assert.ok(expiring);
    await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(expiring.value)]);
    await fresh.evaluate(() => sessionStorage.removeItem('deny-composer-marker'));
    await login(fresh, 'manager', returnToNote);
    await fresh.getByText('Add a private note', { exact: true }).click();
    await freshForm.getByRole('button', { name: 'Restore original unconfirmed send', exact: true }).waitFor();
    assert.equal(await freshEditor.inputValue(), browserOnlyNote);
    assert.deepEqual(await fresh.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, managerSendKey), pending.submission);
    console.log('PASS: expiry and same-account re-login restore a browser-only draft and original send key when an earlier logout marker becomes readable.');
    assert.deepEqual(errors, []);
    console.log('PASS: collaboration Chromium journey covers personal canned text, private mentions, presence, lost draft-save response, expired-session re-login, reload-safe original-send replay, confirmed public/note draft clearing in DB/tab/composer after navigation/reload, and private merge-file preservation with read-only/customer exclusions and no duplicates. Repeated private text is saved canned text, not a revived composer draft.');
  } finally { await Promise.all([context.close(), managerContext.close(), customerContext.close()]); }
}
