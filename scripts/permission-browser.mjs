import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { database } from '../lib/db.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

export function contactExposure(source, contact) {
  let decoded = source;
  for (let pass = 0; pass < 3; pass++) {
    decoded = decoded.replace(/\\u([a-f0-9]{4})/gi, (_, digits) => String.fromCharCode(parseInt(digits, 16)))
      .replace(/\\([\\"/])/g, '$1')
      .replace(/&#(x[a-f0-9]+|[0-9]+);/gi, (_, digits) => {
        const point = digits[0].toLowerCase() === 'x' ? parseInt(digits.slice(1), 16) : parseInt(digits, 10);
        return point <= 0x10ffff ? String.fromCodePoint(point) : '';
      })
      .replace(/&(amp|quot|apos|lt|gt|commat|period);/g, (_, entity) => ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', commat: '@', period: '.' })[entity])
      .replace(/<!--[^]*?-->/g, '');
  }
  const emails = decoded.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) || [];
  return { uuid: decoded.toLowerCase().includes(contact.id.toLowerCase()), email: emails.some(value => value.toLowerCase() === contact.email.toLowerCase()) };
}

export async function browserPermissions({ browser, fixture, origin, ticketUrl }) {
  requireIsolatedDatabase();
  const contexts = [];
  const roles = {};
  let current = { role: 'setup', url: '/', status: 'not requested' };
  let payloadEvidence = [];
  const safeUrl = value => {
    const url = new URL(value, origin);
    return url.origin + url.pathname;
  };
  const screenshot = (page, path) => page.screenshot({ path, fullPage: true, mask: [page.locator('input,textarea,pre,code,a[href*="token="]'), page.getByText(/[a-f0-9]{64}/i)] });
  const navigate = async (key, url, expected = 200) => {
    payloadEvidence = [];
    current = { role: key, url: safeUrl(url), status: 'pending' };
    const response = await roles[key].page.goto(url);
    current.status = response?.status() ?? 'no response';
    assert.equal(current.status, expected, `${key} ${safeUrl(url)} status=${current.status}`);
    return response;
  };
  const hiddenContact = async (key, path, contact, permittedContact) => {
    payloadEvidence = [];
    const { page, context } = roles[key];
    const response = await navigate(key, origin + path);
    const html = await response.text();
    const rendered = await page.locator('body').innerText();
    const dom = await page.content();
    current = { role: key, url: safeUrl(origin + path), status: 'pending RSC' };
    const rsc = await context.request.get(origin + path, { headers: { RSC: '1' } });
    current.status = rsc.status();
    assert.equal(rsc.status(), 200, `${key} ${path} RSC status=${rsc.status()}`);
    assert.ok(rsc.headers()['content-type']?.includes('text/x-component'), `${key} ${path} must return a full RSC payload`);
    for (const [surface, content] of [['rendered records', rendered], ['full DOM', dom], ['server HTML including inline RSC', html], ['server RSC', await rsc.text()]]) {
      const permitted = permittedContact ? contactExposure(content, permittedContact) : undefined;
      payloadEvidence.push({ surface, ...contactExposure(content, contact), permittedEmail: permitted?.email, permittedUuid: permitted?.uuid });
    }
    for (const evidence of payloadEvidence) {
      assert.equal(evidence.uuid, false, `${key} ${path} status=${current.status} ${evidence.surface}: forbidden contact UUID`);
      assert.equal(evidence.email, false, `${key} ${path} status=${current.status} ${evidence.surface}: forbidden exact contact email`);
      if (permittedContact) {
        assert.equal(evidence.permittedEmail, true, `${key} ${path} ${evidence.surface}: permitted overlapping email remains present`);
        if (evidence.surface !== 'rendered records') assert.equal(evidence.permittedUuid, true, `${key} ${path} ${evidence.surface}: permitted contact UUID remains present`);
      }
    }
  };
  try {
    for (const key of ['admin', 'agent', 'manager', 'outsideAgent', 'outsideManager', 'customer', 'colleague', 'otherOrg', 'otherAdmin', 'otherAgent', 'otherManager', 'otherCustomer']) {
      const context = await browser.newContext(); contexts.push(context);
      current = { role: key, url: safeUrl(origin + '/api/actions/login'), status: 'pending' };
      const login = await context.request.post(origin + '/api/actions/login', { headers: { origin }, form: { ...fixture.users[key], password: fixture.password } });
      current.status = login.status();
      assert.equal(login.status(), 200, `${key} real account login`);
      roles[key] = { context, page: await context.newPage() };
    }
    const post = async (key, operation, form) => {
      if (['reply', 'note', 'status', 'assign'].includes(operation)) {
        const { database } = await import('../lib/db.ts');
        const version = (await database().query('SELECT version FROM tickets WHERE id=$1', [form.ticket_id])).rows[0]?.version ?? 0;
        form = { ...form, actor_id: fixture.users[key].id, version: String(version), submission_id: randomUUID(), resolution_details: 'Synthetic browser resolution.' };
      }
      payloadEvidence = [];
      current = { role: key, url: safeUrl(origin + '/api/actions/' + operation), status: 'pending' };
      const response = await roles[key].context.request.post(origin + '/api/actions/' + operation, { headers: { origin }, form });
      current.status = response.status();
      return response;
    };
    const ticketId = ticketUrl.split('/').pop();
    const recordInput = { ticket_id: ticketId, body: 'HTTP permission probe', status: 'open', group_id: fixture.groups.cedar, assignee_id: fixture.users.agent.id, priority: 'normal' };
    const triageResponse = await post('customer', 'create-ticket', { subject: 'HTTP triage scope', body: 'Ungrouped customer intake' });
    assert.equal(triageResponse.status(), 200);
    const triagePath = (await triageResponse.json()).redirect;
    for (const key of ['agent', 'manager', 'outsideAgent', 'outsideManager']) {
      await navigate(key, origin + triagePath, 404);
      for (const operation of ['reply', 'note', 'status', 'assign']) assert.equal((await post(key, operation, { ...recordInput, ticket_id: triagePath.split('/').pop() })).status(), 404);
    }
    const unavailable = async key => {
      const { page } = roles[key];
      await navigate(key, ticketUrl, 404);
      assert.ok(!(await page.content()).includes('SYNTHETIC-PRIVATE-STAFF-ONLY'));
      for (const queue of ['all', 'open', 'mine', 'unassigned', 'resolved']) {
        await navigate(key, `${origin}/?queue=${queue}`);
        assert.equal(await page.locator(`a[href="/tickets/${ticketId}"]`).count(), 0, `${key} queue ${queue}`);
        assert.ok(!(await page.content()).includes('SYNTHETIC-PRIVATE-STAFF-ONLY'));
        assert.equal(await page.locator('.stat-card strong').nth(0).innerText(), '0');
        assert.equal(await page.locator('.stat-card strong').nth(1).innerText(), '0');
      }
      for (const operation of ['reply', 'note', 'status', 'assign']) {
        const expected = fixture.users[key].role === 'customer' && ['note', 'assign'].includes(operation) ? 403 : 404;
        assert.equal((await post(key, operation, recordInput)).status(), expected, `${key} ${operation}`);
      }
    };
    for (const key of ['colleague', 'otherOrg', 'outsideAgent', 'outsideManager', 'otherAdmin', 'otherAgent', 'otherManager', 'otherCustomer']) await unavailable(key);
    for (const key of ['outsideAgent', 'outsideManager', 'otherAdmin', 'otherAgent', 'otherManager', 'otherCustomer']) {
      const { page } = roles[key];
      await navigate(key, `${origin}/?group=${fixture.groups.cedar}`, 404);
      await hiddenContact(key, '/tickets/new', fixture.users.customer);
      assert.equal(await page.locator(`option[value="${fixture.users.customer.id}"]`).count(), 0);
      if (fixture.users[key].role !== 'customer') {
        await hiddenContact(key, '/manage', fixture.users.customer, key === 'otherAdmin' ? fixture.users.otherCustomer : undefined);
      }
    }
    for (const key of ['agent', 'manager', 'outsideAgent', 'outsideManager', 'customer', 'colleague', 'otherOrg', 'otherAgent', 'otherManager', 'otherCustomer']) {
      for (const operation of ['organization', 'group', 'contact', 'update-contact', 'deactivate-contact', 'membership', 'ticket-grant']) assert.equal((await post(key, operation, recordInput)).status(), 403, `${key} ${operation} admin only`);
    }
    for (const key of ['agent', 'manager']) {
      const { page } = roles[key];
      await navigate(key, ticketUrl);
      assert.ok((await page.content()).includes('SYNTHETIC-PRIVATE-STAFF-ONLY'));
      for (const operation of ['reply', 'note', 'status', 'assign']) assert.equal((await post(key, operation, recordInput)).status(), 200, `${key} authorized ${operation}`);
      assert.equal((await post(key, 'assign', { ...recordInput, group_id: fixture.groups.restricted })).status(), 403);
      assert.equal((await post(key, 'assign', { ...recordInput, group_id: '' })).status(), 403);
      await hiddenContact(key, '/manage', fixture.users.outsideAgent);
      await navigate(key, origin + '/tickets/new');
      assert.equal(await page.locator(`option[value="${fixture.groups.restricted}"]`).count(), 0);
      assert.equal((await post(key, 'create-ticket', { subject: 'No foreign requester', body: 'Denied', requester_id: fixture.users.otherCustomer.id, group_id: fixture.groups.cedar })).status(), 400);
      assert.equal((await post(key, 'create-ticket', { subject: 'No unscoped intake', body: 'Denied', requester_id: fixture.users.customer.id })).status(), 404);
      assert.equal((await post(key, 'create-ticket', { subject: 'Permitted staff intake', body: 'Member group only', requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar })).status(), 200);
      assert.equal((await post(key, 'create-ticket', { subject: 'No outside group intake', body: 'Denied', requester_id: fixture.users.customer.id, group_id: fixture.groups.restricted })).status(), 404);
    }
    const adminPage = roles.admin.page;
    await navigate('admin', origin + '/manage');
    assert.equal(await adminPage.locator('select[name="role"] option[value="manager"]').count(), 1);
    await navigate('admin', ticketUrl);
    await adminPage.getByRole('combobox', { name: 'Grant organization', exact: true }).selectOption(fixture.orgs.atlas);
    await adminPage.getByRole('button', { name: 'Grant organization access', exact: true }).click();
    await adminPage.getByRole('button', { name: 'Revoke Atlas Studio (synthetic)', exact: true }).waitFor();
    await screenshot(adminPage, 'test-results/ticket-explicit-grants.png');
    const colleaguePage = roles.colleague.page;
    await navigate('colleague', ticketUrl);
    assert.ok(!(await colleaguePage.content()).includes('SYNTHETIC-PRIVATE-STAFF-ONLY'));
    for (const operation of ['reply', 'status']) assert.equal((await post('colleague', operation, recordInput)).status(), 200);
    current = { role: 'admin', url: safeUrl(ticketUrl), status: 200 };
    await adminPage.getByRole('button', { name: 'Revoke Atlas Studio (synthetic)', exact: true }).click();
    await adminPage.getByRole('button', { name: 'Revoke Atlas Studio (synthetic)', exact: true }).waitFor({ state: 'detached' });
    await unavailable('colleague');
    for (const key of ['outsideAgent', 'outsideManager', 'colleague']) {
      assert.equal((await post('admin', 'ticket-grant', { ticket_id: ticketId, kind: 'user', target_id: fixture.users[key].id })).status(), 200);
      await navigate(key, ticketUrl);
      const content = await roles[key].page.content();
      assert.equal(content.includes('SYNTHETIC-PRIVATE-STAFF-ONLY'), fixture.users[key].role !== 'customer');
      assert.equal(await roles[key].page.locator('select[name="assignee_id"]').count(), 0);
      for (const operation of ['reply', 'status']) assert.equal((await post(key, operation, recordInput)).status(), 200);
      assert.equal((await post(key, 'note', recordInput)).status(), fixture.users[key].role === 'customer' ? 403 : 200);
      assert.equal((await post(key, 'assign', recordInput)).status(), fixture.users[key].role === 'customer' ? 403 : 404);
      assert.equal((await post('admin', 'ticket-grant', { ticket_id: ticketId, kind: 'user', target_id: fixture.users[key].id, remove: 'yes' })).status(), 200);
      await unavailable(key);
    }
    for (const key of ['agent', 'manager']) {
      assert.equal((await post('admin', 'membership', { group_id: fixture.groups.cedar, user_id: fixture.users[key].id, remove: 'yes' })).status(), 200);
      await unavailable(key);
      await hiddenContact(key, '/manage', fixture.users.customer);
      assert.equal((await post('admin', 'membership', { group_id: fixture.groups.cedar, user_id: fixture.users[key].id })).status(), 200);
    }
    for (const [kind, target] of [['user', fixture.users.otherCustomer.id], ['organization', fixture.orgs.harbor]]) assert.equal((await post('admin', 'ticket-grant', { ticket_id: ticketId, kind, target_id: target })).status(), 404);
    await navigate('manager', origin + '/');
    await screenshot(roles.manager.page, 'test-results/manager-permissions-desktop.png');
    try {
      assert.equal((await post('admin', 'deactivate-contact', { id: fixture.users.manager.id })).status(), 200);
      for (const operation of ['reply', 'note', 'status', 'assign', 'ticket-grant', 'contact', 'organization', 'group', 'membership', 'update-contact', 'deactivate-contact', 'create-ticket']) assert.equal((await post('manager', operation, recordInput)).status(), 401);
      for (const path of ['/', '/manage', '/tickets/new', '/tickets/' + ticketId]) {
        await navigate('manager', origin + path);
        assert.ok(roles.manager.page.url().includes('/login'));
      }
    } finally {
      await database().query('UPDATE users SET active=true WHERE tenant_id=$1 AND id=$2', [fixture.businesses.cedar, fixture.users.manager.id]);
    }
  } catch (error) {
    await mkdir('test-results', { recursive: true });
    const evidence = { ...current, assertion: error.code || error.name, payloads: payloadEvidence };
    const page = roles[current.role]?.page;
    if (page) {
      try {
        await screenshot(page, 'test-results/permission-failure.png');
        evidence.screenshot = 'permission-failure.png';
      } catch { evidence.screenshot = 'unavailable'; }
    }
    await writeFile('test-results/permission-failure.json', JSON.stringify(evidence, null, 2));
    throw new Error(`Permission check failed: role=${current.role} URL=${current.url} status=${current.status} assertion=${evidence.assertion}. Sanitized evidence: test-results/permission-failure.json`);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
}
