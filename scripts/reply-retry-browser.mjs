import assert from 'node:assert/strict';
import { database } from '../lib/db.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

export async function browserReplyRetry({ page, fixture, origin }) {
  requireIsolatedDatabase();
  const created = await page.request.post(origin + '/api/actions/create-ticket', {
    headers: { origin },
    form: { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject: 'Lost response retry (synthetic)', body: 'Synthetic retry intake' },
  });
  assert.equal(created.status(), 200);
  const { redirect } = await created.json();
  const ticketId = redirect.split('/').pop(), tenant = fixture.businesses.cedar;
  await database().query('INSERT INTO ticket_user_grants(tenant_id,ticket_id,user_id,granted_by) VALUES($1,$2,$3,$4)', [tenant, ticketId, fixture.users.colleague.id, fixture.users.admin.id]);
  await database().query('INSERT INTO ticket_cc(tenant_id,ticket_id,user_id) VALUES($1,$2,$3)', [tenant, ticketId, fixture.users.colleague.id]);
  await page.goto(origin + redirect);
  const body = 'Synthetic committed reply with a lost HTTP response';
  const changedBody = 'Synthetic changed text must not become another send';
  const editor = page.getByLabel('Public reply');
  const send = page.getByRole('button', { name: 'Send public reply' });
  for (const text of ['Synthetic existing saved draft', body]) {
    await editor.fill(text);
    const saved = page.waitForResponse(response => response.url() === origin + '/api/actions/save-draft');
    await page.getByRole('button', { name: 'Save public draft', exact: true }).click();
    assert.equal((await saved).status(), 200);
  }
  await page.reload();
  assert.equal(await editor.inputValue(), body);
  const drafts = () => database().query("SELECT version FROM ticket_drafts WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3 AND kind='reply'", [tenant, ticketId, fixture.users.agent.id]);
  assert.equal((await drafts()).rows[0].version, 2);
  const sends = [], actions = [], documents = [];
  let recoveredRedirect;
  const recordAction = request => {
    if (request.method() === 'POST' && request.url().startsWith(origin + '/api/actions/')) actions.push(request.url().split('/').pop());
    if (request.isNavigationRequest() && request.resourceType() === 'document' && request.frame() === page.mainFrame()) documents.push({ method: request.method(), url: request.url() });
  };
  const intercept = async route => {
    sends.push(route.request().postData());
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    const result = await response.json();
    assert.equal(result.redirect, redirect);
    assert.equal((await drafts()).rowCount, 0);
    if (sends.length === 1) {
      assert.equal((await database().query('SELECT count(*)::int count FROM ticket_submissions WHERE tenant_id=$1 AND ticket_id=$2', [tenant, ticketId])).rows[0].count, 1);
      await route.abort('failed');
    } else {
      recoveredRedirect = result.redirect;
      await route.fulfill({ response });
    }
  };
  page.on('request', recordAction);
  await page.route('**/api/actions/reply', intercept);
  try {
    await send.click();
    await page.getByRole('status').filter({ hasText: 'Send not confirmed.' }).waitFor();
    assert.equal(page.url(), origin + redirect);
    assert.equal(sends.length, 1);
    await editor.fill(changedBody);
    await send.click();
    await page.getByRole('status').filter({ hasText: 'Restore its original text' }).waitFor();
    assert.equal(await editor.inputValue(), changedBody);
    assert.deepEqual(actions, ['save-draft', 'reply']);
    const changed = await page.request.post(origin + '/api/actions/reply', {
      headers: { origin }, form: { ...Object.fromEntries(new URLSearchParams(sends[0])), body: changedBody },
    });
    assert.equal(changed.status(), 409);
    assert.equal((await changed.json()).error, 'This send key was already used for a different message.');
    assert.deepEqual(documents, []);
    await editor.fill(body);
    const recoveredDocument = page.waitForResponse(response => response.request().isNavigationRequest() && response.request().resourceType() === 'document' && response.request().frame() === page.mainFrame());
    const [documentResponse] = await Promise.all([
      recoveredDocument,
      page.waitForNavigation({ waitUntil: 'load' }),
      send.click(),
    ]);
    assert.equal(documentResponse.status(), 200);
    assert.equal(documentResponse.url(), origin + redirect);
    await page.locator('article.message').getByText(body, { exact: true }).waitFor();
    assert.equal(recoveredRedirect, redirect);
    assert.equal(sends.length, 2);
    assert.equal(sends[1], sends[0]);
    assert.deepEqual(actions, ['save-draft', 'reply', 'reply']);
    assert.equal(await page.locator('article.message').getByText(body, { exact: true }).count(), 1);
    const messages = await database().query('SELECT id FROM messages WHERE tenant_id=$1 AND ticket_id=$2 AND body=$3', [tenant, ticketId, body]);
    assert.equal(messages.rowCount, 1);
    assert.equal((await database().query('SELECT count(*)::int count FROM messages WHERE tenant_id=$1 AND ticket_id=$2 AND body=$3', [tenant, ticketId, changedBody])).rows[0].count, 0);
    const submissions = await database().query('SELECT submission_id,redirect FROM ticket_submissions WHERE tenant_id=$1 AND ticket_id=$2', [tenant, ticketId]);
    assert.deepEqual(submissions.rows, [{ submission_id: new URLSearchParams(sends[0]).get('submission_id'), redirect }]);
    const outbox = await database().query('SELECT recipient_id,count(*)::int count FROM mail_outbox WHERE tenant_id=$1 AND ticket_id=$2 AND message_id=$3 GROUP BY recipient_id ORDER BY recipient_id', [tenant, ticketId, messages.rows[0].id]);
    assert.deepEqual(outbox.rows, [fixture.users.customer.id, fixture.users.colleague.id].sort().map(recipient => ({ recipient_id: recipient, count: 1 })));
    assert.equal((await drafts()).rowCount, 0);
    assert.deepEqual(documents, [{ method: 'GET', url: origin + redirect }]);
    console.log('PASS: Chromium lost committed reply response; original payload/key replay recovered exactly one main-frame document GET/200, one message/submission and one outbox row per authorized To/CC recipient; changed-body reuse rejected.');
  } finally {
    await page.unroute('**/api/actions/reply', intercept);
    page.off('request', recordAction);
  }
}
