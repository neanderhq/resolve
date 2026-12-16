import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database } from '../lib/db.ts';
import { composerGenerationCookie } from '../lib/composer-logout.ts';
import { digest, SESSION_COOKIE } from '../lib/security.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

export async function browserCollaboration({ browser, fixture, origin }) {
  requireIsolatedDatabase();
  const context = await browser.newContext(), managerContext = await browser.newContext(), customerContext = await browser.newContext();
  const page = await context.newPage(), manager = await managerContext.newPage(), customer = await customerContext.newPage();
  const marker = 'Collaboration browser ' + randomUUID(), privateText = 'Private canned note ' + marker;
  const accounts = { ...fixture.users };
  const errors = [];
  for (const current of [page, manager, customer]) current.on('pageerror', error => errors.push(error.message));
  async function login(current, key, url = '/login') {
    await current.goto(origin + url);
    await current.getByLabel('Business workspace', { exact: true }).fill(accounts[key].workspace);
    await current.getByLabel('Email address', { exact: true }).fill(accounts[key].email);
    await current.getByLabel('Password', { exact: true }).fill(fixture.password);
    const [response] = await Promise.all([
      current.waitForResponse(response => response.url() === origin + '/api/actions/login' && response.request().method() === 'POST'),
      current.getByRole('button', { name: 'Sign in', exact: true }).click(),
    ]);
    assert.equal(response.status(), 200, `Sign-in for ${key} must succeed before navigation`);
    await current.waitForURL(url.includes('return_to=') ? /\/tickets\/[a-f0-9-]+$/ : origin + '/');
  }
  async function create(subject) {
    const response = await page.request.post(origin + '/api/actions/create-ticket', { headers: { origin }, form: { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject, body: 'Browser collaboration intake' } });
    assert.equal(response.status(), 200);
    return (await response.json()).redirect;
  }
  const recoveryKey = (ticketId, kind, actor = 'admin') => `resolve:composer:${accounts[actor].id}:${ticketId}:${kind}`;
  const drafts = (ticketId, kind) => database().query('SELECT body FROM ticket_drafts WHERE ticket_id=$1 AND user_id=$2 AND kind=$3', [ticketId, fixture.users.admin.id, kind]);
  async function cleanComposer(ticketId, kind) {
    const editor = page.getByRole('textbox', { name: kind === 'note' ? 'Private note' : 'Public reply', exact: true });
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), '');
    assert.deepEqual(await editor.locator('xpath=ancestor::form').getByRole('listbox').evaluateAll(elements => elements.flatMap(element => Array.from(element.selectedOptions, option => option.value))), []);
    assert.equal((await drafts(ticketId, kind)).rowCount, 0);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), recoveryKey(ticketId, kind)), null);
  }
  async function checkLogoutRecovery(deniedStore) {
    for (const [key, role] of [['logoutAdmin', 'admin'], ['logoutManager', 'manager']]) {
      const id = randomUUID(), email = `${key.toLowerCase()}-${id}@example.invalid`;
      const fixtureUser = fixture.users[role];
      const created = await database().query(`INSERT INTO users(id,tenant_id,email,name,role,password_hash)
        SELECT $1,tenant_id,$2,$2,role,password_hash FROM users WHERE id=$3`, [id, email, fixtureUser.id]);
      assert.equal(created.rowCount, 1);
      await database().query(`INSERT INTO group_members(tenant_id,group_id,user_id)
        SELECT tenant_id,group_id,$1 FROM group_members WHERE user_id=$2`, [id, fixtureUser.id]);
      accounts[key] = { id, email, workspace: fixtureUser.workspace };
    }
    await login(page, 'logoutAdmin');
    const draftTicket = await create(marker + ' sign-out draft');
    const sendTicket = await create(marker + ' sign-out send');
    const returningSendTicket = await create(marker + ' returning sign-out send');
    const draftId = draftTicket.split('/').pop();
    const sendId = sendTicket.split('/').pop();
    const draftKey = recoveryKey(draftId, 'note', 'logoutAdmin');
    const sendKey = recoveryKey(sendId, 'note', 'logoutAdmin');
    const returningSendKey = recoveryKey(returningSendTicket.split('/').pop(), 'note', 'logoutAdmin');
    const managerKey = recoveryKey(draftId, 'note', 'logoutManager');
    const customerKey = recoveryKey(draftId, 'note', 'customer');
    const draftText = 'Browser-only private note ' + marker;
    const open = await context.newPage();
    const returning = await context.newPage();
    for (const tab of [open, returning]) tab.on('pageerror', error => errors.push(error.message));

    async function fillPrivateNote(tab, ticket, text) {
      await tab.goto(origin + ticket);
      await tab.getByText('Add a private note', { exact: true }).click();
      await tab.getByRole('textbox', { name: 'Private note', exact: true }).fill(text);
    }
    async function leaveUnconfirmedSend(tab, ticket, key) {
      await fillPrivateNote(tab, ticket, 'Unconfirmed private note ' + marker);
      await tab.route('**/api/actions/note', async route => {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        await route.abort('failed');
      });
      await tab.getByRole('button', { name: 'Save private note', exact: true }).click();
      await tab.getByRole('status').filter({ hasText: 'Send not confirmed.' }).waitFor();
      assert.ok(JSON.parse(await stored(tab, key)).submission.submission_id);
      await tab.unroute('**/api/actions/note');
    }
    const stored = (tab, key) => tab.evaluate(key => sessionStorage.getItem(key), key);
    const signOut = () => page.getByRole('button', { name: 'Sign out', exact: true }).click();
    const denyReads = (store) => returning.evaluate(store => {
      if (store) sessionStorage.setItem('fixture:deny-composer-reads', store);
      else sessionStorage.removeItem('fixture:deny-composer-reads');
    }, store);
    await fillPrivateNote(page, draftTicket, draftText);
    await fillPrivateNote(open, draftTicket, draftText);
    await fillPrivateNote(returning, draftTicket, draftText);
    assert.equal(JSON.parse(await stored(open, draftKey)).body, draftText);
    assert.equal(JSON.parse(await stored(returning, draftKey)).body, draftText);
    await leaveUnconfirmedSend(returning, returningSendTicket, returningSendKey);
    await returning.addInitScript(({ appOrigin, keys }) => {
      if (location.origin !== appOrigin) return;
      window.hadRecoveryOnArrival = keys.every(key => sessionStorage.getItem(key) !== null);
      const denied = sessionStorage.getItem('fixture:deny-composer-reads');
      if (denied === 'IndexedDB') {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, ...args) {
          if (name === 'resolve:composer-logout') throw new DOMException('Synthetic IndexedDB read denial', 'SecurityError');
          return open.call(this, name, ...args);
        };
      } else if (denied === 'localStorage') {
        const getItem = Storage.prototype.getItem;
        Storage.prototype.getItem = function (...args) {
          if (this === localStorage) throw new DOMException('Synthetic localStorage read denial', 'SecurityError');
          return getItem.apply(this, args);
        };
      }
    }, { appOrigin: origin, keys: [draftKey, returningSendKey] });
    // The returning tab can read only the store that could not record logout.
    await denyReads(deniedStore === 'IndexedDB' ? 'localStorage' : 'IndexedDB');
    await returning.goto('about:blank');

    await leaveUnconfirmedSend(page, sendTicket, sendKey);
    assert.equal(JSON.parse(await stored(page, draftKey)).body, draftText);

    await page.route('**/api/actions/logout', route => route.fulfill({ status: 503, json: { error: 'Synthetic sign-out failure' } }));
    await signOut();
    await page.getByRole('alert').filter({ hasText: 'Synthetic sign-out failure' }).waitFor();
    assert.ok(await stored(page, sendKey));
    assert.ok(await stored(open, draftKey));
    await page.unroute('**/api/actions/logout');

    // Switch the shared session while the initiating tab still displays the admin page.
    const switcher = await context.newPage();
    switcher.on('pageerror', error => errors.push(error.message));
    await login(switcher, 'logoutManager');
    await fillPrivateNote(switcher, draftTicket, 'Manager private note ' + marker);
    assert.ok(await stored(switcher, managerKey));
    const unrelatedGeneration = randomUUID();
    const secure = origin.startsWith('https:');
    await context.addCookies([{ name: composerGenerationCookie(accounts.customer.id, secure), value: unrelatedGeneration, url: origin, secure }]);
    await page.evaluate(({ key, deniedStore, unrelatedGeneration }) => {
      sessionStorage.setItem(key, JSON.stringify({ body: 'Unrelated browser recovery fixture', logoutGeneration: unrelatedGeneration }));
      if (deniedStore === 'IndexedDB') {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          if (this.transaction.db.name === 'resolve:composer-logout') {
            throw new DOMException('Synthetic IndexedDB write denial', 'QuotaExceededError');
          }
          return put.apply(this, args);
        };
      } else {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (this === localStorage) throw new DOMException('Synthetic localStorage write denial', 'QuotaExceededError');
          return setItem.call(this, key, value);
        };
      }
    }, { key: customerKey, deniedStore, unrelatedGeneration });
    await signOut();
    await page.waitForURL(origin + '/login');
    assert.equal(await stored(page, draftKey), null);
    assert.equal(await stored(page, sendKey), null);
    assert.ok(await stored(page, customerKey));
    for (const [tab, key] of [[open, draftKey], [switcher, managerKey]]) {
      await tab.waitForFunction(key => sessionStorage.getItem(key) === null, key);
      await tab.getByRole('textbox', { name: 'Private note', exact: true }).waitFor({ state: 'detached' });
    }
    await returning.goto(origin + '/login');
    assert.equal(await returning.evaluate(() => window.hadRecoveryOnArrival), true);
    await returning.waitForFunction(keys => keys.every(key => sessionStorage.getItem(key) === null), [draftKey, returningSendKey]);
    // Save fresh recovery while only the store that could record logout is readable.
    await denyReads(deniedStore);
    await login(returning, 'logoutAdmin', '/login?return_to=' + encodeURIComponent(draftTicket));
    await returning.getByText('Add a private note', { exact: true }).click();
    const editor = returning.getByRole('textbox', { name: 'Private note', exact: true });
    await editor.and(returning.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), '');
    const newDraft = 'Private note written after signing in again ' + marker;
    await editor.fill(newDraft);
    await returning.reload();
    await returning.getByText('Add a private note', { exact: true }).click();
    await editor.and(returning.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), newDraft);
    await leaveUnconfirmedSend(returning, draftTicket, draftKey);
    const pendingSend = JSON.parse(await stored(returning, draftKey)).submission;
    await editor.fill(newDraft);
    assert.equal((await database().query('SELECT 1 FROM ticket_drafts WHERE ticket_id=$1 AND user_id=$2', [draftId, accounts.logoutAdmin.id])).rowCount, 0);
    const session = (await context.cookies()).find(cookie => cookie.name === SESSION_COOKIE);
    await database().query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [digest(session.value)]);
    await denyReads(null);
    await login(returning, 'logoutAdmin', '/login?return_to=' + encodeURIComponent(draftTicket));
    await returning.getByText('Add a private note', { exact: true }).click();
    await editor.and(returning.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), newDraft);
    assert.deepEqual(JSON.parse(await stored(returning, draftKey)).submission, pendingSend);
    await Promise.all([open.close(), returning.close(), switcher.close()]);
    console.log(`PASS: explicit sign-out clears private composer recovery across tabs with ${deniedStore} writes denied and a returning read denial. Same-account expiry recovery preserves edited text and the original send key when both stores return.`);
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
    await editor.and(page.locator(':enabled')).waitFor();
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
    await editor.and(page.locator(':enabled')).waitFor();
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
    await page.evaluate(() => sessionStorage.setItem('fixture:deny-composer-indexeddb', 'true'));
    await page.addInitScript(() => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, ...args) {
        if (name === 'resolve:composer-logout' && sessionStorage.getItem('fixture:deny-composer-indexeddb')) {
          throw new DOMException('Synthetic IndexedDB unavailability', 'SecurityError');
        }
        return open.call(this, name, ...args);
      };
    });
    await page.reload();
    await page.getByText('Add a private note', { exact: true }).click();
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
    await editor.fill(editedText);
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).submission, recoveryKey(sourceId, 'note')), unconfirmed.submission);
    await login(page, 'admin', '/login?return_to=' + encodeURIComponent(source));
    await page.getByText('Add a private note', { exact: true }).click();
    await editor.and(page.locator(':enabled')).waitFor();
    assert.equal(await editor.inputValue(), editedText);
    await noteForm.getByRole('button', { name: 'Restore original unconfirmed send', exact: true }).click();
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
    await page.evaluate(() => sessionStorage.removeItem('fixture:deny-composer-indexeddb'));
    await checkLogoutRecovery('IndexedDB');
    await checkLogoutRecovery('localStorage');
    assert.deepEqual(errors, []);
    console.log('PASS: collaboration Chromium journey covers personal canned text, private mentions, presence, lost draft-save response, expired-session re-login, reload-safe original-send replay, confirmed public/note draft clearing in DB/tab/composer after navigation/reload, and private merge-file preservation with read-only/customer exclusions and no duplicates. Repeated private text is saved canned text, not a revived composer draft.');
  } finally { await Promise.all([context.close(), managerContext.close(), customerContext.close()]); }
}
