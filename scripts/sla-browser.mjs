import { choose, chosen, saved, unfold } from './page-actions.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { database } from '../lib/db.ts';
import { refreshSla } from '../lib/sla.ts';
import { requireIsolatedDatabase } from './fixtures.mjs';

async function verifySlaRestart(tenant, id, policy, restartWeb) {
  const opened = Date.now() - 3600000;
  const snapshot = { status: 'open', merged: false, policy };
  const client = await database().connect();
  try {
    // Commit a real foreground deferral without delivering its process-local wakeup.
    await client.query('BEGIN');
    await client.query('DELETE FROM sla_events WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id]);
    await client.query(`INSERT INTO sla_events(tenant_id,ticket_id,occurred_at,snapshot)
      SELECT $1,$2,$3,$4 FROM generate_series(1,1100)`, [tenant, id, new Date(opened), snapshot]);
    assert.equal(await refreshSla(client, tenant, id), null);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  const read = async () => (await database().query('SELECT state,replay_pending FROM ticket_sla WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id])).rows[0];
  assert.equal((await read()).replay_pending, true);
  await restartWeb();
  // Read PostgreSQL only. Ticket traffic or an automation tick could hide a missed startup wakeup.
  const expires = Date.now() + 10000;
  let replay = await read();
  while (replay.replay_pending && Date.now() < expires) {
    await delay(50);
    replay = await read();
  }
  assert.equal(replay.replay_pending, false, 'Deferred SLA replay should finish after web restart');
  const responseDue = new Date(opened + policy.response_minutes * 60000).toISOString();
  const resolutionDue = new Date(opened + policy.resolution_minutes * 60000).toISOString();
  assert.equal(replay.state.responseDue, responseDue);
  assert.equal(replay.state.resolutionDue, resolutionDue);
  const { rows } = await database().query(`SELECT metric,breached_at,policy_id FROM sla_breaches
    WHERE tenant_id=$1 AND ticket_id=$2 ORDER BY metric`, [tenant, id]);
  assert.deepEqual(rows, [
    { metric: 'resolution', breached_at: new Date(resolutionDue), policy_id: policy.id },
    { metric: 'response', breached_at: new Date(responseDue), policy_id: policy.id }
  ]);
  assert.equal((await database().query('SELECT 1 FROM automation_actions WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id])).rowCount, 0);
  console.log('PASS: packaged web restart finishes committed SLA replay and persists exact breaches without a ticket visit or automation tick.');
}

export async function browserSla({ browser, fixture, origin, runJob, restartWeb }) {
  requireIsolatedDatabase();
  const contexts = [], errors = [], marker = `Browser SLA ${randomUUID()}`;
  const login = async role => {
    const context = await browser.newContext(); contexts.push(context);
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/login');
    await page.getByLabel('Business workspace').fill(fixture.users[role].workspace);
    await page.getByLabel('Email address').fill(fixture.users[role].email);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await Promise.all([page.waitForURL(origin + '/'), page.getByRole('button', { name: 'Sign in', exact: true }).click()]);
    return page;
  };
  const save = async (page, operation, button) => {
    const response = await saved(page, button);
    assert.equal(new URL(response.request().url()).pathname.split('/')[3], operation === 'note' || operation === 'reply' ? 'save-draft' : operation);
    assert.equal(response.status(), 200);
  };
  try {
    const tenant = fixture.businesses.cedar, group = randomUUID(), extraAgent = randomUUID(), inactive = randomUUID();
    await database().query('INSERT INTO groups(id,tenant_id,name) VALUES($1,$2,$3)', [group, tenant, marker]);
    await database().query("INSERT INTO users(id,tenant_id,name,email,role,active) VALUES($1,$3,'Second SLA browser agent',$4,'agent',true),($2,$3,'Inactive SLA browser agent',$5,'agent',false)", [extraAgent, inactive, tenant, `${extraAgent}@example.invalid`, `${inactive}@example.invalid`]);
    for (const member of [fixture.users.agent.id, fixture.users.manager.id, extraAgent, inactive]) await database().query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3)', [tenant, group, member]);
    const admin = await login('admin'), customer = await login('customer'), foreign = await login('otherAdmin');
    await admin.goto(origin + '/manage');
    await admin.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link', { name: 'SLA policies', exact: true }).click();
    await admin.getByRole('heading', { name: 'SLA policies', exact: true }).waitFor();
    const newPolicy = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Create SLA policy', exact: true }) });
    const configure = async (name, scopedGroup = '') => {
      await admin.getByRole('button', { name: 'New policy', exact: true }).click();
      await newPolicy.getByLabel('Policy name', { exact: true }).fill(name);
      await newPolicy.getByLabel('Support tier', { exact: true }).fill(marker);
      await choose(newPolicy.getByRole('combobox', { name: 'Group', exact: true }), scopedGroup);
      await newPolicy.getByLabel('First human response (business minutes)', { exact: true }).fill('1');
      await newPolicy.getByLabel('Resolution (business minutes)', { exact: true }).fill('2');
      await newPolicy.getByLabel('Time zone', { exact: true }).fill('America/New_York');
      for (const day of ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) await newPolicy.getByLabel(day + ' hours', { exact: true }).fill('00:00-24:00');
      await newPolicy.getByRole('textbox', { name: 'Holidays', exact: true }).fill('2099-12-25');
      await choose(newPolicy.getByRole('combobox', { name: 'Hand unassigned tickets to a group, in turn', exact: true }), group);
      await choose(newPolicy.getByRole('combobox', { name: 'Priority after a missed target', exact: true }), 'urgent');
      await newPolicy.getByLabel('Remind staff when a customer is silent (minutes)', { exact: true }).fill('1');
      await newPolicy.getByLabel('Remind staff to close a resolved ticket (minutes)', { exact: true }).fill('1');
    };
    await configure(marker);
    await newPolicy.getByLabel('Time zone', { exact: true }).fill('Not/AZone');
    const [invalid] = await Promise.all([admin.waitForResponse(response => new URL(response.url()).pathname === '/api/actions/sla-policy'), newPolicy.getByRole('button', { name: 'Create SLA policy', exact: true }).click()]);
    assert.equal(invalid.status(), 400);
    await newPolicy.getByRole('alert').waitFor();
    assert.equal(await newPolicy.getByRole('alert').textContent(), 'Enter a valid time zone, for example Europe/Paris.');
    await newPolicy.getByLabel('Time zone', { exact: true }).fill('America/New_York');
    await save(admin, 'sla-policy', newPolicy.getByRole('button', { name: 'Create SLA policy', exact: true }));
    const groupedName = 'Grouped ' + marker;
    await configure(groupedName, group);
    await save(admin, 'sla-policy', newPolicy.getByRole('button', { name: 'Create SLA policy', exact: true }));
    const stored = (await database().query('SELECT * FROM sla_policies WHERE tenant_id=$1 AND name=$2', [tenant, groupedName])).rows[0];
    assert.deepEqual(stored.weekly, Array.from({ length: 7 }, () => [[0, 1440]]));
    assert.deepEqual(stored.holidays, ['2099-12-25']); assert.equal(stored.timezone, 'America/New_York');
    assert.equal(stored.route_group_id, group); assert.equal(stored.escalation_priority, 'urgent');
    const create = async suffix => {
      await customer.goto(origin + '/');
      await customer.getByRole('button', { name: 'New ticket', exact: true }).click();
      const subject = customer.getByRole('textbox', { name: 'Subject', exact: true });
      await subject.fill(marker + ' ' + suffix);
      await customer.getByLabel('Tell us more', { exact: true }).fill('Synthetic SLA browser request');
      assert.equal(await subject.inputValue(), marker + ' ' + suffix);
      await save(customer, 'create-ticket', customer.getByRole('button', { name: 'Create ticket', exact: true }));
      const id = new URL(customer.url()).pathname.split('/').pop();
      await admin.goto(origin + '/tickets/' + id);
      await admin.getByRole('button', { name: 'Edit support tier', exact: true }).click();
      await admin.getByLabel('Tier', { exact: true }).fill(marker);
      await save(admin, 'sla-tier', admin.getByRole('button', { name: 'Save support tier', exact: true }));
      await admin.getByRole('region', { name: 'Service targets' }).getByText(marker + ' · America/New_York', { exact: true }).waitFor();
      return id;
    };
    const ids = [await create('one'), await create('two')];
    for (const id of ids) await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '10 minutes' WHERE ticket_id=$1", [id]);
    runJob(); runJob();
    const routed = (await database().query('SELECT id,group_id,assignee_id,priority FROM tickets WHERE id=ANY($1::uuid[])', [ids])).rows;
    assert.equal(new Set(routed.map(ticket => ticket.assignee_id)).size, 2);
    for (const ticket of routed) { assert.equal(ticket.group_id, group); assert.equal(ticket.priority, 'urgent'); assert.ok([fixture.users.agent.id, extraAgent].includes(ticket.assignee_id)); }
    assert.equal((await database().query('SELECT count(*)::int count FROM automation_actions WHERE ticket_id=ANY($1::uuid[])', [ids])).rows[0].count, 4);
    const id = ids[0], ticketUrl = origin + '/tickets/' + id;
    await admin.goto(ticketUrl);
    const targets = admin.getByRole('region', { name: 'Service targets' });
    await targets.getByText(groupedName + ' · America/New_York', { exact: true }).waitFor();
    await targets.getByText('Response target missed on', { exact: false }).waitFor();
    await targets.getByText('Resolution target missed on', { exact: false }).waitFor();
    await admin.getByRole('heading', { name: 'Automation activity', exact: true }).waitFor();
    await admin.getByText('SLA breach raised priority to urgent.', { exact: false }).waitFor();
    await unfold(admin.getByText('Add a private note', { exact: true }));
    await admin.getByLabel('Private note', { exact: true }).fill(marker + ' private note');
    await save(admin, 'note', admin.getByRole('button', { name: 'Save private note', exact: true }));
    assert.equal((await database().query('SELECT state FROM ticket_sla WHERE ticket_id=$1', [id])).rows[0].state.responseAt, null);
    await admin.getByLabel('Public reply', { exact: true }).fill(marker + ' human reply');
    await save(admin, 'reply', admin.getByRole('button', { name: 'Send public reply', exact: true }));
    await targets.getByText('First replied', { exact: false }).waitFor();
    const replied = (await database().query('SELECT state FROM ticket_sla WHERE ticket_id=$1', [id])).rows[0].state;
    assert.ok(replied.responseAt);
    const setStatus = async status => {
      const list = admin.getByRole('combobox', { name: 'Status', exact: true });
      if (status !== 'resolved') {
        await save(admin, 'status', { click: () => choose(list, status) });
        // The keyboard stays on the field, ready for the next step.
        return assert.equal(await list.evaluate(element => element === document.activeElement), true);
      }
      // Resolving asks for the details first.
      await choose(list, status);
      const window = admin.getByRole('dialog', { name: 'Resolve this ticket?' });
      await window.getByLabel('Resolution details', { exact: true }).fill('Synthetic SLA browser resolution.');
      await save(admin, 'status', window.getByRole('button', { name: 'Resolve ticket', exact: true }));
      // The window is gone for good: opening the ticket again must not bring it back.
      await admin.waitForURL(url => !url.searchParams.has('open')); assert.equal(await window.count(), 0);
    };
    await setStatus('pending_customer');
    await targets.getByText('Paused — waiting for customer', { exact: true }).waitFor();
    const paused = (await database().query('SELECT state FROM ticket_sla WHERE ticket_id=$1', [id])).rows[0].state;
    await admin.reload();
    assert.equal((await database().query('SELECT state FROM ticket_sla WHERE ticket_id=$1', [id])).rows[0].state.resolutionElapsed, paused.resolutionElapsed);
    await customer.goto(ticketUrl); await customer.getByLabel('Public reply', { exact: true }).fill(marker + ' customer resumes');
    await save(customer, 'reply', customer.getByRole('button', { name: 'Send public reply', exact: true }));
    await admin.goto(ticketUrl); await targets.getByText('Running in business hours', { exact: true }).waitFor();
    await setStatus('resolved'); await targets.getByText('Stopped — completed or merged', { exact: true }).waitFor();
    await setStatus('open');
    const reopened = (await database().query('SELECT state FROM ticket_sla WHERE ticket_id=$1', [id])).rows[0].state;
    assert.equal(reopened.responseAt, replied.responseAt); assert.ok(reopened.resolutionElapsed >= replied.resolutionElapsed); assert.deepEqual(reopened.breaches, replied.breaches);
    await admin.goto(origin + '/settings/sla');
    await admin.getByRole('button', { name: groupedName, exact: true }).click();
    const existing = admin.getByRole('dialog', { name: groupedName, exact: true }).locator('form');
    assert.equal(await existing.getByLabel('Sunday hours', { exact: true }).inputValue(), '00:00-24:00');
    assert.equal(await existing.getByRole('textbox', { name: 'Holidays', exact: true }).inputValue(), '2099-12-25');
    await existing.getByLabel('First human response (business minutes)', { exact: true }).fill('60');
    await existing.getByLabel('Resolution (business minutes)', { exact: true }).fill('120');
    await save(admin, 'sla-policy', existing.getByRole('button', { name: 'Save SLA policy', exact: true }));
    await admin.goto(ticketUrl);
    const relaxed = (await database().query('SELECT state FROM ticket_sla WHERE ticket_id=$1', [id])).rows[0].state;
    assert.deepEqual(relaxed.breaches, replied.breaches); assert.equal(relaxed.responseAt, replied.responseAt);
    const assignment = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Save details', exact: true }) });
    await admin.getByRole('button', { name: 'Edit details', exact: true }).click();
    await choose(assignment.getByRole('combobox', { name: 'Assigned to', exact: true }), '');
    await choose(assignment.getByRole('combobox', { name: 'Group', exact: true }), '');
    await choose(assignment.getByRole('combobox', { name: 'Priority', exact: true }), 'low');
    await save(admin, 'assign', assignment.getByRole('button', { name: 'Save details', exact: true }));
    await admin.getByRole('button', { name: 'Edit details', exact: true }).click();
    assert.equal(await chosen(assignment.getByRole('combobox', { name: 'Group', exact: true })), '');
    assert.equal(await chosen(assignment.getByRole('combobox', { name: 'Priority', exact: true })), 'low');
    const reassigned = (await database().query('SELECT state FROM ticket_sla WHERE ticket_id=$1', [id])).rows[0].state;
    assert.equal(reassigned.responseAt, replied.responseAt); assert.deepEqual(reassigned.breaches, replied.breaches);
    assert.ok(reassigned.resolutionElapsed >= reopened.resolutionElapsed);
    for (const [suffix, status, kind] of [['followup', 'pending_customer', 'followup'], ['closure', 'resolved', 'closure-reminder']]) {
      const reminderId = await create(suffix);
      await setStatus(status);
      await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '2 minutes' WHERE ticket_id=$1", [reminderId]);
      runJob(); runJob(); await admin.reload();
      const reminder = kind === 'followup' ? 'Customer follow-up is due.' : 'Resolved conversation is due for closure review.';
      await admin.getByText(reminder, { exact: false }).waitFor();
      assert.equal((await database().query('SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1 AND kind=$2', [reminderId, kind])).rows[0].count, 1);
      await customer.goto(origin + '/tickets/' + reminderId);
      assert.equal(await customer.getByRole('heading', { name: 'Automation activity', exact: true }).count(), 0);
      assert.ok(!(await customer.content()).includes(reminder));
    }
    await customer.goto(ticketUrl); assert.ok(!(await customer.content()).includes(marker + ' private note'));
    assert.equal((await customer.goto(origin + '/settings/sla')).status(), 404);
    assert.equal((await customer.request.post(origin + '/api/actions/sla-policy', { headers: { origin }, form: { name: 'Denied policy' } })).status(), 403);
    await foreign.goto(origin + '/settings/sla'); assert.ok(!(await foreign.content()).includes(marker));
    assert.equal((await foreign.goto(ticketUrl)).status(), 404);
    await admin.goto(origin + '/settings/sla'); await admin.setViewportSize({ width: 390, height: 844 });
    assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await admin.screenshot({ path: 'test-results/sla-policy-mobile.png', fullPage: true });
    await admin.setViewportSize({ width: 1440, height: 1000 }); await admin.goto(ticketUrl);
    await admin.screenshot({ path: 'test-results/sla-ticket-desktop.png', fullPage: true });
    await verifySlaRestart(tenant, await create('web restart'), stored, restartWeb);
    assert.deepEqual(errors, []);
    console.log('PASS: Chromium SLA policy validation/editing, tier/group matching, packaged active-agent round robin/escalation/reminders, private-note exclusion, first human reply, pause/resume/reopen, durable breaches, authorization and responsive policy UI.');
  } finally { await Promise.all(contexts.map(context => context.close())); }
}
