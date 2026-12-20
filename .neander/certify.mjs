import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

const origin = new URL(process.env.NEANDER_CERTIFICATION_ORIGIN);
const inbox = process.env.NEANDER_CERTIFICATION_INBOX;
const mailToken = process.env.NEANDER_CERTIFICATION_MAIL_TOKEN;
assert.equal(origin.href, `${origin.origin}/`);
assert.equal(origin.protocol, 'https:');
assert.ok(inbox && mailToken, 'Require the disposable staging inbox');

let cookie;
async function app(path, { status = 200, method = 'GET', body, form, headers = {}, anonymous = false } = {}) {
  const response = await fetch(new URL(path, origin), {
    method, redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: {
      Origin: origin.origin,
      ...(!anonymous && cookie ? { Cookie: cookie } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: form ? new URLSearchParams(form) : JSON.stringify(body),
  });
  assert.equal(response.status, status, `${method} ${path}`);
  return response;
}

function session(response) {
  const value = response.headers.getSetCookie().map(part => part.split(';', 1)[0]).join('; ');
  assert.ok(value, 'Sign-in establishes a session');
  return value;
}

async function mailbox(path) {
  const response = await fetch(new URL(path, 'https://api.mail.tm'), {
    headers: { Authorization: `Bearer ${mailToken}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, 200, 'Read the disposable mailbox');
  return response.json();
}

async function waitForMail(subject, link, timeout = 180_000) {
  const inspected = new Set();
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const listed of (await mailbox('/messages'))['hydra:member']) {
      if (inspected.has(listed.id) || !subject.test(listed.subject)) continue;
      const message = await mailbox(`/messages/${encodeURIComponent(listed.id)}`);
      const content = [message.text, ...(message.html || [])].join('\n');
      if (message.to.some(item => item.address === inbox) && content.includes(origin.origin + link)) return message.id;
      inspected.add(listed.id);
    }
    await pause(3_000);
  }
  throw new Error('No matching email arrived from this deployment');
}

const ready = await app('/ready');
assert.equal(await ready.text(), '');
assert.equal(ready.headers.has('set-cookie'), false);

const password = `Resolve-${randomUUID()}`;
const workspace = 'resolve-staging';
const action = (name, form = {}, options = {}) => app(`/api/actions/${name}`, { method: 'POST', form, ...options });
const escalationPolicy = {
  priority: '*', response_minutes: '1', resolution_minutes: '2',
  timezone: 'UTC', weekly: JSON.stringify(Array.from({ length: 7 }, () => [[0, 1440]])),
  holidays: '[]', enabled: 'yes', escalation_priority: 'urgent',
};

function formFields(html, names) {
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  return Object.fromEntries(names.map(name => {
    const input = inputs.find(tag => tag.includes(`name="${name}"`));
    const value = input?.match(/\bvalue="([^"]+)"/)?.[1];
    assert.ok(value, `The staff form includes ${name}`);
    return [name, value];
  }));
}

async function verifyServiceHandoff(path, subject, customerCookie) {
  await action('group', { name: 'Fictional intake group' });
  await action('group', { name: 'Fictional specialist group' });
  const settingsPage = await (await app('/manage/service-check')).text();
  const intake = settingsPage.match(/value="([a-f0-9-]{36})"[^>]*>Fictional intake group<\/option>/)?.[1];
  const specialist = settingsPage.match(/value="([a-f0-9-]{36})"[^>]*>Fictional specialist group<\/option>/)?.[1];
  assert.ok(intake && specialist, 'Staff settings offer both fictional support groups');
  const label = 'Fictional equipment progress';
  const policyName = 'Fictional specialist SLA';
  await action('service-check-settings', { label, specialist_group_id: specialist });
  await action('sla-policy', { ...escalationPolicy, name: policyName, group_id: specialist });

  const ticket = async () => (await app(path)).text();
  const fields = html => {
    const section = html.match(/<section[^>]*aria-label="Staff service check"[^>]*>[\s\S]*?<\/section>/)?.[0];
    assert.ok(section, 'The staff ticket renders its service check panel');
    return formFields(section, ['ticket_id', 'actor_id', 'version', 'settings_revision', 'submission_id']);
  };
  const inGroup = async group => (await (await app(`/?queue=all&group=${group}`)).text()).includes(`href="${path}"`);
  const initial = fields(await ticket());
  await action('assign', {
    ticket_id: initial.ticket_id, actor_id: initial.actor_id, version: initial.version, group_id: intake, priority: 'normal',
  });
  await action('service-check', { ...fields(await ticket()), outcome: 'passed' });
  assert.ok((await ticket()).includes('Progress: Passed'), 'Passed persists on the original ticket');
  assert.equal(await inGroup(intake), true, 'Passed leaves the ticket in the intake group');
  assert.equal(await inGroup(specialist), false, 'Passed does not route the ticket to specialists');

  const failure = { ...fields(await ticket()), outcome: 'failed' };
  // Discard the first response and replay the same submission as a client would after losing it.
  await (await action('service-check', failure)).body.cancel();
  const repeated = await (await action('service-check', failure)).json();
  assert.equal(repeated.redirect, path, 'Failed replay acknowledges the original ticket');
  assert.equal(await inGroup(intake), false, 'Failed removes the original ticket from intake');
  assert.equal(await inGroup(specialist), true, 'Failed routes the original ticket to the specialist group');
  const staffPage = await ticket();
  const note = 'Service check failed. Handed off to the specialist group.';
  assert.ok(staffPage.includes('Progress: Failed'), 'Failed persists on the original ticket');
  assert.ok(staffPage.includes(policyName), 'Staff ticket shows the specialist SLA policy');
  assert.equal((staffPage.match(/<article\b[^>]*class="message private-note"[^>]*>[\s\S]*?<\/article>/g) ?? [])
    .filter(article => article.includes(note)).length, 1, 'Failed replay leaves exactly one private handoff note');
  const customerOptions = { headers: { Cookie: customerCookie } };
  const customerInbox = await (await app('/?queue=all', customerOptions)).text();
  const customerPage = await (await app(path, customerOptions)).text();
  assert.ok(customerInbox.includes(`href="${path}"`), 'Customer inbox still links to the original ticket after handoff');
  assert.ok(customerPage.includes(subject), 'Customer can still read the original ticket after handoff');
  assert.ok(customerPage.includes('First human response:'), 'Customer still sees public SLA timing');
  for (const [page, html] of [['inbox', customerInbox], ['ticket', customerPage]]) {
    for (const internal of ['Fictional intake group', 'Fictional specialist group', intake, specialist, policyName, label, note]) {
      assert.ok(!html.includes(internal), `Customer ${page} excludes ${internal}`);
    }
  }
  console.info('PASS: hosted service check moved the original ticket once, kept it visible to the customer with SLA timing, and kept routing labels, progress, and the private handoff staff-only.');
}

async function verifyRequesterHistory(customerCookie) {
  const email = 'fictional-history-agent@example.invalid';
  const password = `Resolve-${randomUUID()}`;
  const login = { workspace, email, password };
  await action('contact', { name: 'Fictional history agent', email, role: 'agent', password });
  const agentCookie = session(await action('login', login, { anonymous: true }));
  const agentHeaders = { Cookie: agentCookie };
  const directory = await (await app('/manage')).text();
  const people = [...directory.matchAll(/<details\b[^>]*class="person"[^>]*>[\s\S]*?<\/details>/g)]
    .map(match => match[0]).filter(person => person.includes(email));
  assert.equal(people.length, 1, 'The admin directory contains the newly created fictional agent');
  const { id: agentId } = formFields(people[0], ['id']);

  const subjects = ['Fictional purchase conversation', 'Fictional refund conversation', 'Fictional restricted conversation'];
  const create = async subject => {
    const response = await action('create-ticket', { subject, body: 'Fictional purchase dispute' }, { headers: { Cookie: customerCookie } });
    const { redirect } = await response.json();
    assert.match(redirect, /^\/tickets\/[a-f0-9-]{36}$/);
    return redirect;
  };
  const first = await create(subjects[0]);
  const shared = await create(subjects[1]);
  const restricted = await create(subjects[2]);
  const current = await create('Fictional duplicate purchase dispute');
  const note = 'Fictional staff-only refund note';
  const fields = formFields(await (await app(shared)).text(), ['ticket_id', 'actor_id', 'version']);
  await action('note', { ...fields, body: note, submission_id: randomUUID() });
  for (const path of [first, shared, current]) {
    await action('ticket-grant', { ticket_id: path.split('/').at(-1), kind: 'user', target_id: agentId });
  }
  const readHistory = async () => {
    const html = await (await app(current, { headers: agentHeaders })).text();
    const panel = html.match(/<section\b[^>]*aria-labelledby="requester-history-heading"[^>]*>[\s\S]*?<\/section>/)?.[0];
    assert.ok(panel, 'Agent ticket renders requester history');
    const links = [...panel.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(links, [shared, first], 'History contains exactly the authorized prior conversations');
    for (const hidden of [restricted, subjects[2], note]) assert.ok(!html.includes(hidden), 'Agent ticket excludes restricted history and private note text');
    return links;
  };
  const links = await readHistory();
  for (const [path, subject] of [[links[0], subjects[1]], [links[1], subjects[0]]]) {
    const html = await (await app(path, { headers: agentHeaders })).text();
    assert.ok(html.includes(subject), 'History link opens its conversation');
    if (path === shared) assert.ok(html.includes(note), 'Private note is present on its own authorized conversation');
  }
  assert.deepEqual(await readHistory(), links, 'Authorized links persist after reloading the original ticket');
  await app(restricted, { status: 404, headers: agentHeaders });
  const customerPage = await (await app(current, { headers: { Cookie: customerCookie } })).text();
  assert.ok(!customerPage.includes('requester-history-heading'), 'Requester history is staff-only');
  await action('logout', {}, { headers: agentHeaders });
  console.info('PASS: hosted requester history shows exactly two authorized links after reload, opens both conversations, and omits the restricted conversation and private note.');
}

async function verifyLowRatings(customerCookie) {
  async function staffAccount(role) {
    const email = `fictional-ratings-${role}@example.invalid`;
    const password = `Resolve-${randomUUID()}`;
    await action('contact', { name: `Fictional ratings ${role}`, email, role, password });
    const signedIn = session(await action('login', { workspace, email, password }, { anonymous: true }));
    return { Cookie: signedIn };
  }
  const manager = await staffAccount('manager');
  const agent = await staffAccount('agent');
  const customer = { Cookie: customerCookie };
  const directory = await (await app('/manage')).text();
  const managerEntry = [...directory.matchAll(/<details\b[^>]*class="person"[^>]*>[\s\S]*?<\/details>/g)]
    .find(([entry]) => entry.includes('fictional-ratings-manager@example.invalid'));
  assert.ok(managerEntry, 'The fictional support manager is in the directory');
  const { id: managerId } = formFields(managerEntry[0], ['id']);

  async function createTicket(subject, share = true) {
    const response = await action('create-ticket', { subject, body: 'Fictional rating fixture conversation' }, { headers: customer });
    const { redirect } = await response.json();
    assert.match(redirect, /^\/tickets\/[a-f0-9-]{36}$/);
    if (share) await action('ticket-grant', { ticket_id: redirect.split('/').at(-1), kind: 'user', target_id: managerId });
    return redirect;
  }
  async function setStatus(path, status) {
    const html = await (await app(path)).text();
    const fields = formFields(html, ['ticket_id', 'actor_id', 'version']);
    await action('status', { ...fields, status, resolution_details: 'Fictional resolution' });
  }
  const comment = 'Fictional confidential feedback';
  async function answer(path, rating) {
    const html = await (await app(path, { headers: customer })).text();
    const section = html.match(/<section\b[^>]*class="panel satisfaction"[^>]*>[\s\S]*?<\/section>/)?.[0];
    assert.ok(section, 'The requester has a satisfaction panel');
    await action('satisfaction-answer', { ...formFields(section, ['actor_id', 'invitation_id']), rating, comment }, { headers: customer });
  }
  const lowSubject = 'Fictional reopened ratings ticket';
  const low = await createTicket(lowSubject);
  const positive = await createTicket('Fictional satisfied rating ticket');
  const unanswered = await createTicket('Fictional unanswered rating ticket');
  const restricted = await createTicket('Fictional restricted rating ticket', false);
  const from = new Date().toISOString().slice(0, 10);
  await setStatus(low, 'resolved'); await answer(low, '1');
  await setStatus(low, 'open');
  await setStatus(low, 'resolved'); await answer(low, '2');
  await setStatus(positive, 'resolved'); await answer(positive, '5');
  await setStatus(unanswered, 'resolved');
  await setStatus(restricted, 'resolved'); await answer(restricted, '1');
  const through = new Date().toISOString().slice(0, 10);
  const reportPath = `/reports?from=${from}&through=${through}`;
  const section = html => html.match(/<section\b[^>]*aria-labelledby="low-ratings-heading"[^>]*>[\s\S]*?<\/section>/)?.[0];
  const invalidThrough = '2000-01-01';
  const invalidPage = await (await app(`/reports?from=${from}&through=${invalidThrough}`, { headers: manager })).text();
  assert.ok(invalidPage.includes('<h1>Reports</h1>') && invalidPage.includes('<h2>Satisfaction</h2>'), 'An invalid date range preserves Reports and its aggregates');
  const invalid = section(invalidPage);
  assert.ok(invalid?.includes('The start date must be on or before the end date.'), 'An invalid range shows an inline error');
  assert.deepEqual(formFields(invalid, ['from', 'through']), { from, through: invalidThrough }, 'Both entered dates remain available for correction');
  const report = section(await (await app(reportPath, { headers: manager })).text());
  assert.ok(report, 'A support manager can open the low ratings report');
  assert.ok(!report.includes('low-ratings-range-error'), 'Correcting the dates clears the error');
  const rows = [...report.matchAll(/<tr><td><a\b[^>]*href="([^"]+)"[^>]*>#(\d+)<\/a><\/td><td>([1-5])\/5<\/td><td><time datetime="([^"]+)">([\d-]+)<\/time><\/td><td>(\d+)<\/td><\/tr>/gi)];
  assert.deepEqual(rows.map(([, path, , rating, , , cycle]) => [path, rating, cycle]).sort((a, b) => a[2] - b[2]),
    [[low, '1', '1'], [low, '2', '2']], 'Only the team’s two answered low ratings appear with their own resolution cycles');
  for (const [, , , , timestamp, date] of rows) {
    assert.ok(date >= from && date <= through && timestamp.startsWith(date), 'Both rows show their UTC response dates');
  }
  for (const hidden of [positive, unanswered, restricted, comment]) assert.ok(!report.includes(hidden), 'Excluded fixture data stays out of the report');
  const conversation = await (await app(rows[0][1], { headers: manager })).text();
  assert.ok(conversation.includes(lowSubject) && conversation.includes('Fictional rating fixture conversation'), 'Report link opens the ticket history');
  await app(restricted, { headers: manager, status: 404 });
  const old = section(await (await app('/reports?through=2000-01-01', { headers: manager })).text());
  assert.ok(old?.includes('No low ratings on this page.'), 'Earlier response dates exclude the fictional ratings');
  assert.equal(section(await (await app(reportPath, { headers: agent })).text()), undefined, 'Agent keeps aggregate Reports only');
  await app(reportPath, { headers: customer, status: 404 });
  await action('logout', {}, { headers: manager });
  await action('logout', {}, { headers: agent });
  console.info('PASS: hosted low ratings report filters UTC response dates, shows both reopened resolution cycles, opens ticket history and respects staff roles and ticket grants.');
}

const seen = new Set((await mailbox('/messages'))['hydra:member'].map(message => message.id));
await action('setup-link', { email: inbox });
const deadline = Date.now() + 150_000;
let code;
while (!code && Date.now() < deadline) {
  for (const listed of (await mailbox('/messages'))['hydra:member']) {
    if (seen.has(listed.id)) continue;
    const message = await mailbox(`/messages/${encodeURIComponent(listed.id)}`);
    seen.add(listed.id);
    if (!message.to.some(item => item.address === inbox)) continue;
    for (const raw of message.text?.match(/https:\/\/[^\s<>]+/g) || []) {
      const url = URL.parse(raw);
      const link = url && URL.parse(url.searchParams.get('link') ?? raw);
      const next = link && URL.parse(link.searchParams.get('continueUrl') ?? '');
      if (next?.origin !== origin.origin || next.pathname !== '/setup') continue;
      code = link.searchParams.get('oobCode');
      if (code) break;
    }
    if (code) break;
  }
  if (!code) await pause(3_000);
}
assert.ok(code, 'The verified publisher receives the staging sign-in link');
cookie = session(await action('setup', {
  workspace, business: 'Fictional Resolve staging', name: 'Fictional support administrator',
  email: inbox, password, code,
}));
await action('logout');
const adminCookie = session(await action('login', { workspace, email: inbox, password }, { anonymous: true }));
cookie = adminCookie;

let ticketId;
let messageId;
try {
  const customerEmail = 'fictional-resolve-customer@example.invalid';
  const customerPassword = `Resolve-${randomUUID()}`;
  await action('contact', { name: 'Fictional Resolve customer', email: customerEmail, role: 'customer', password: customerPassword });
  await action('sla-policy', { ...escalationPolicy, name: 'Fictional staging service target' });
  const customer = session(await action('login', { workspace, email: customerEmail, password: customerPassword }, { anonymous: true }));
  cookie = customer;
  const subject = `Fictional service request ${randomUUID()}`;
  const created = await (await action('create-ticket', { subject, body: 'Fictional equipment report' })).json();
  assert.match(created.redirect, /^\/tickets\/[a-f0-9-]{36}$/);
  ticketId = created.redirect.split('/').at(-1);
  cookie = adminCookie;
  const saved = await (await app(created.redirect)).text();
  assert.ok(saved.includes(subject), 'Staff can read the stored customer ticket');
  await verifyServiceHandoff(created.redirect, subject, customer);
  await verifyRequesterHistory(customer);
  await verifyLowRatings(customer);
  cookie = customer;
  await action('logout');
  cookie = adminCookie;
  const schedule = await (await action('enable-schedule')).json();
  assert.match(schedule.message, /scheduled sla checks enabled/i);
  await action('recover', { workspace, email: inbox }, { anonymous: true });
  messageId = await waitForMail(/reset|password/i, '/reset#token=');

  const deadline = Date.now() + 430_000;
  let escalated = false;
  while (!escalated && Date.now() < deadline) {
    escalated = (await (await app(created.redirect)).text()).includes('SLA breach raised priority to urgent.');
    if (!escalated) await pause(5_000);
  }
  assert.ok(escalated, 'The scheduled function applies the configured escalation after an SLA breach');
} finally {
  cookie = adminCookie;
  await action('logout');
}

await writeFile(process.argv[2], JSON.stringify({
  auth: { status: 'passed', reference: `workspace:${workspace}` },
  database: { status: 'passed', reference: `ticket:${ticketId}; low-ratings:utc-dates,resolution-cycles,history,roles,ticket-grants` },
  email: { status: 'passed', reference: `message:${messageId}` },
  scheduling: { status: 'passed', reference: `scheduled-sla:${ticketId}` },
  functions: { status: 'passed', reference: `resolve-sla-escalation:${ticketId}` },
}));
