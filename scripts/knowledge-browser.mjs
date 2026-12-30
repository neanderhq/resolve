import { choose, chosen, saved } from './page-actions.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database } from '../lib/db.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

export async function browserKnowledge({ browser, fixture, origin }) {
  requireIsolatedDatabase();
  await database().query('DELETE FROM rate_limits');
  const contexts = await Promise.all(Array.from({ length: 5 }, () => browser.newContext()));
  const [adminContext, customerContext, anonymousContext, foreignContext, colleagueContext] = contexts;
  const admin = await adminContext.newPage(), customer = await customerContext.newPage(), anonymous = await anonymousContext.newPage(), foreign = await foreignContext.newPage(), colleague = await colleagueContext.newPage();
  const marker = 'Knowledge ' + randomUUID(), root = '/help/synthetic-cedar';
  const errors = [];
  for (const page of [admin, customer, anonymous, foreign, colleague]) page.on('pageerror', error => errors.push(error.message));
  async function login(page, key) {
    await page.goto(origin + '/login');
    await page.getByLabel('Business workspace', { exact: true }).fill(fixture.users[key].workspace);
    await page.getByLabel('Email address', { exact: true }).fill(fixture.users[key].email);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await Promise.all([page.waitForURL(origin + '/'), page.getByRole('button', { name: 'Sign in', exact: true }).click()]);
  }
  async function action(page, key, operation, data, expected = 200) {
    const response = await page.request.post(origin + '/api/actions/' + operation, { headers: { origin }, form: { actor_id: fixture.users[key].id, ...data } });
    assert.equal(response.status(), expected, `${operation} status`);
    return response.json();
  }
  async function saveEditor(status) {
    if (status) await choose(admin.getByRole('combobox', { name: 'Status', exact: true }), status);
    await saved(admin, admin.getByRole('button', { name: 'Save article', exact: true }));
  }
  async function absent(page, path, secrets) {
    const response = await page.request.get(origin + path);
    const html = await response.text();
    for (const secret of secrets) assert.equal(html.includes(secret), false, 'No forbidden data in HTML');
    const rsc = await page.request.get(origin + path, { headers: { RSC: '1' } });
    const payload = await rsc.text();
    for (const secret of secrets) assert.equal(payload.includes(secret), false, 'No forbidden data in RSC');
  }
  try {
    await login(admin, 'admin'); await login(customer, 'customer'); await login(foreign, 'otherAdmin'); await login(colleague, 'colleague');
    await admin.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Knowledge base', exact: false }).click();
    await admin.getByRole('tab', { name: /^Categories/ }).click();
    await admin.getByRole('button', { name: 'Add category', exact: true }).click();
    await admin.getByRole('textbox', { name: 'Category name', exact: true }).fill(marker);
    await saved(admin, admin.getByRole('dialog').getByRole('button', { name: 'Add category', exact: true }));
    await admin.getByRole('tab', { name: /^Articles/ }).click();
    await admin.getByRole('button', { name: 'New article', exact: true }).click();
    await admin.getByRole('textbox', { name: 'Article title', exact: true }).fill(marker + ' original');
    await choose(admin.getByRole('combobox', { name: 'Category', exact: true }), { label: marker });
    await choose(admin.getByRole('combobox', { name: 'Owner', exact: true }), fixture.users.agent.id);
    await choose(admin.getByRole('combobox', { name: 'Visibility', exact: true }), 'public');
    const unsafe = '<script>window.knowledgeUnsafe=1</script> Plain text, not executable.';
    await admin.getByRole('textbox', { name: 'Article text', exact: true }).fill(unsafe);
    await saveEditor();
    const id = new URL(admin.url()).pathname.split('/').pop();
    const category = (await database().query('SELECT category_id FROM help_articles WHERE id=$1', [id])).rows[0].category_id;
    assert.equal((await anonymous.request.get(origin + root + '/' + id)).status(), 404);
    await saveEditor('review');
    assert.equal((await customer.request.get(origin + root + '/' + id)).status(), 404);
    await saveEditor('published');
    await anonymous.goto(origin + '/help');
    await anonymous.getByRole('textbox', { name: 'Business workspace', exact: true }).fill('synthetic-cedar');
    await Promise.all([anonymous.waitForURL(origin + root), anonymous.getByRole('button', { name: 'Open help centre', exact: true }).click()]);
    await anonymous.getByRole('searchbox', { name: 'Search help', exact: true }).fill(marker);
    await anonymous.waitForURL(/[?&]q=/);
    await anonymous.getByRole('link', { name: marker + ' original', exact: true }).click();
    await anonymous.locator('.help-article').getByText(unsafe, { exact: true }).waitFor();
    assert.equal(await anonymous.locator('.help-article script').count(), 0);
    assert.equal(await anonymous.evaluate(() => window.knowledgeUnsafe), undefined);
    const base = { category_id: category, owner_id: fixture.users.admin.id, status: 'published', visibility: 'public' };
    const records = {};
    for (const [kind, changes] of Object.entries({ customer: { visibility: 'customer' }, staff: { visibility: 'staff' }, draft: { status: 'draft' }, review: { status: 'review' }, archived: { status: 'archived' } })) {
      const title = marker + ' ' + kind + ' secret';
      const result = await action(admin, 'admin', 'knowledge-save', { ...base, ...changes, title, body: title + ' body' });
      records[kind] = { id: result.redirect.split('/').pop(), title };
    }
    for (const [page, forbidden] of [[anonymous, ['customer', 'staff', 'draft', 'review', 'archived']], [customer, ['staff', 'draft', 'review', 'archived']], [foreign, ['customer', 'staff', 'draft', 'review', 'archived']], [admin, ['draft', 'review', 'archived']]]) {
      const secrets = forbidden.map(kind => records[kind].title);
      await absent(page, root + '?q=' + encodeURIComponent(marker), secrets);
      for (const kind of forbidden) {
        assert.equal((await page.request.get(origin + root + '/' + records[kind].id)).status(), 404);
        await absent(page, root + '/' + records[kind].id, secrets);
      }
    }
    await customer.goto(origin + root + '/' + records.customer.id);
    await customer.getByRole('heading', { name: records.customer.title, exact: true }).waitFor();
    await customer.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Help centre', exact: false }).click();
    await customer.getByRole('heading', { name: 'How can we help?', exact: true }).waitFor();
    await absent(customer, '/manage/knowledge/' + records.staff.id, [records.staff.title]);
    assert.equal((await customer.request.get(origin + '/manage/knowledge/' + records.staff.id)).status(), 404);
    assert.equal((await foreign.request.get(origin + '/manage/knowledge/' + id)).status(), 404);
    assert.equal((await anonymous.request.get(origin + '/help/synthetic-harbor/' + id)).status(), 404);
    await action(customer, 'customer', 'knowledge-restore', { id, version: '3', revision: '1' }, 403);
    await action(admin, 'admin', 'knowledge-save', { ...base, id, version: '3', title: marker + ' concurrent', body: unsafe });
    await admin.locator('summary').filter({ hasText: /^Version 1 ·/ }).click();
    await admin.getByRole('button', { name: 'Restore version 1 as draft', exact: true }).click();
    await admin.getByRole('alert').getByText('This article changed. Reload before saving.', { exact: true }).waitFor();
    await admin.reload();
    await admin.locator('summary').filter({ hasText: /^Version 1 ·/ }).click();
    await saved(admin, admin.getByRole('button', { name: 'Restore version 1 as draft', exact: true }));
    assert.equal(await admin.getByRole('textbox', { name: 'Article title', exact: true }).inputValue(), marker + ' original');
    assert.equal(await chosen(admin.getByRole('combobox', { name: 'Status', exact: true })), 'draft');
    assert.equal((await anonymous.request.get(origin + root + '/' + id)).status(), 404);
    await saveEditor('archived');
    assert.equal((await customer.request.get(origin + root + '/' + id)).status(), 404);
    await saveEditor('published');
    const revisions = (await database().query('SELECT version,body,status,restored_from FROM help_revisions WHERE article_id=$1 ORDER BY version', [id])).rows;
    assert.equal(revisions.length, 7); assert.equal(revisions[0].body, unsafe); assert.equal(revisions[4].restored_from, 1);

    const created = await action(customer, 'customer', 'create-ticket', { subject: marker + ' satisfaction', body: 'Please help', priority: 'normal' });
    const ticket = created.redirect.split('/').pop();
    async function status(next) {
      const version = (await database().query('SELECT version FROM tickets WHERE id=$1', [ticket])).rows[0].version;
      return action(admin, 'admin', 'status', { ticket_id: ticket, version: String(version), status: next, resolution_details: 'Resolved in synthetic browser check' });
    }
    const mailBefore = (await database().query('SELECT count(*)::int count FROM mail_outbox WHERE ticket_id=$1', [ticket])).rows[0].count;
    await status('resolved'); await status('resolved');
    await customer.goto(origin + created.redirect);
    await customer.getByRole('heading', { name: 'How did we do?', exact: true }).waitFor();
    const first = (await database().query('SELECT id FROM satisfaction_invitations WHERE ticket_id=$1 ORDER BY cycle', [ticket])).rows[0];
    await action(admin, 'admin', 'ticket-grant', { ticket_id: ticket, kind: 'user', target_id: fixture.users.colleague.id });
    await colleague.goto(origin + created.redirect);
    assert.equal(await colleague.locator('.satisfaction').count(), 0);
    await action(colleague, 'colleague', 'satisfaction-answer', { invitation_id: first.id, rating: '5' }, 404);
    const comment = marker + ' private feedback';
    await choose(customer.getByRole('combobox', { name: 'Rating', exact: true }), '5');
    await customer.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill(comment);
    await saved(customer, customer.getByRole('button', { name: 'Send satisfaction response', exact: true }));
    await customer.getByText('Thank you · 5/5', { exact: true }).waitFor();
    await customer.reload();
    assert.equal(await customer.getByRole('button', { name: 'Send satisfaction response', exact: true }).count(), 0);
    const answer = { invitation_id: first.id, rating: '5', comment };
    await action(customer, 'customer', 'satisfaction-answer', answer);
    await action(customer, 'customer', 'satisfaction-answer', { ...answer, comment: 'Changed' }, 409);
    const recorded = (await database().query('SELECT * FROM satisfaction_invitations WHERE id=$1', [first.id])).rows[0];
    await status('open'); await status('resolved');
    await customer.reload();
    await customer.getByRole('heading', { name: 'Resolution 2', exact: true }).waitFor();
    await customer.getByText('Thank you · 5/5', { exact: true }).waitFor();
    await choose(customer.getByRole('combobox', { name: 'Rating', exact: true }), '3');
    await saved(customer, customer.getByRole('button', { name: 'Send satisfaction response', exact: true }));
    await customer.getByText('Thank you · 3/5', { exact: true }).waitFor();
    const invitations = (await database().query('SELECT * FROM satisfaction_invitations WHERE ticket_id=$1 ORDER BY cycle', [ticket])).rows;
    assert.equal(invitations.length, 2); assert.deepEqual(invitations[0], recorded); assert.equal(invitations[1].comment, '');
    assert.equal((await database().query('SELECT count(*)::int count FROM mail_outbox WHERE ticket_id=$1', [ticket])).rows[0].count, mailBefore);
    for (const page of [admin, colleague, foreign, anonymous]) await absent(page, created.redirect, [comment, first.id]);
    await customer.setViewportSize({ width: 390, height: 844 });
    await customer.goto(origin + root);
    assert.ok(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Responsive help has no horizontal overflow');
    await admin.goto(origin + '/manage/knowledge'); await admin.locator('tbody a').first().click(); await admin.waitForURL(/knowledge\/[a-f0-9-]{36}/);
    // Text that is not saved is never lost without a question.
    const text = admin.getByRole('textbox', { name: 'Article text', exact: true }), kept = await text.inputValue(), address = admin.url();
    await text.fill('Not saved yet'); await admin.getByRole('link', { name: 'Reports', exact: true }).click();
    await admin.getByRole('button', { name: 'Keep editing', exact: true }).click(); assert.equal(await text.inputValue(), 'Not saved yet'); assert.equal(admin.url(), address);
    await admin.getByRole('link', { name: 'Reports', exact: true }).click(); await admin.getByRole('button', { name: 'Leave', exact: true }).click(); await admin.waitForURL(origin + '/reports');
    await admin.goto(address); assert.equal(await text.inputValue(), kept);
    assert.deepEqual(errors, []);
    console.log('PASS: knowledge Chromium covers anonymous/customer/staff/business HTML/RSC isolation, plain-text safety, categories/owners, draft/review/publish/archive, immutable restore/conflicts and requester-only satisfaction cycles/replay/privacy without queued mail.');
  } finally { await Promise.all(contexts.map(context => context.close())); }
}
