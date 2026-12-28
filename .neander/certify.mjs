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

const staffReminder = 'Staff follow-up reminder. The ticket follow-up is due within 24 hours or is overdue.';
const reminderCount = html => html.split(`<p>${staffReminder}`).length - 1;

async function prepareFollowups(customerCookie) {
  const customerOptions = { headers: { Cookie: customerCookie } };
  const create = async subject => {
    const response = await action('create-ticket', { subject, body: 'Fictional staff follow-up fixture' }, customerOptions);
    const { redirect } = await response.json();
    assert.match(redirect, /^\/tickets\/[a-f0-9-]{36}$/);
    return redirect;
  };
  const ticket = async (path, options) => (await app(path, options)).text();
  const followupPanel = html => {
    const panel = html.match(/<section\b[^>]*aria-label="Staff follow-up"[^>]*>[\s\S]*?<\/section>/)?.[0];
    assert.ok(panel, 'Scoped staff can see the follow-up form');
    return panel;
  };
  const finance = await create('Fictional Finance follow-up');
  const cancelled = await create('Fictional cancelled Finance follow-up');
  const pending = await create('Fictional Pending Customer follow-up');
  const user = { email: 'fictional-finance-agent@example.invalid', password: `Resolve-${randomUUID()}` };
  await action('contact', { ...user, name: 'Fictional Finance agent', role: 'agent' });
  const agent = session(await action('login', { workspace, ...user }, { anonymous: true }));
  const agentOptions = { headers: { Cookie: agent } };
  const { composer_actor_id: agentId } = formFields(await ticket('/', agentOptions), ['composer_actor_id']);

  // The due time is still tomorrow. Its 24-hour reminder is already eligible on the first tick.
  const minute = 60_000;
  const due = new Date(Math.floor(Date.now() / minute) * minute + 23 * 60 * minute);
  const financeSettings = {
    due_local: new Date(due.getTime() - 4 * 60 * minute).toISOString().slice(0, 16), utc_offset: '-04:00', reminder: 'day-before', followup_revision: '',
  };
  await app(finance, { ...agentOptions, status: 404 });
  await action('save-followup', { ...financeSettings, ticket_id: finance.split('/').at(-1), actor_id: agentId }, { ...agentOptions, status: 404 });
  await action('ticket-grant', { ticket_id: finance.split('/').at(-1), kind: 'user', target_id: agentId });
  const financeFields = formFields(followupPanel(await ticket(finance, agentOptions)), ['ticket_id', 'actor_id']);
  await action('save-followup', { ...financeFields, ...financeSettings }, agentOptions);
  const savedFinance = followupPanel(await ticket(finance, agentOptions));
  assert.ok(savedFinance.includes(`dateTime="${due.toISOString()}"`), 'Finance due time reloads at the selected offset');
  const reminderAt = new Date(due.getTime() - 24 * 60 * minute);
  assert.ok(savedFinance.includes(`dateTime="${reminderAt.toISOString()}"`), 'Finance reminder is anchored exactly 24 hours before the due time');

  const saveDueReminder = async path => {
    const fields = formFields(followupPanel(await ticket(path)), ['ticket_id', 'actor_id']);
    await action('save-followup', { ...fields, ...financeSettings });
  };
  await saveDueReminder(cancelled);
  await action('cancel-followup', formFields(followupPanel(await ticket(cancelled)), ['ticket_id', 'actor_id', 'followup_revision']));
  assert.ok(followupPanel(await ticket(cancelled)).includes('No follow-up scheduled.'));

  await action('status', { ...formFields(await ticket(pending), ['ticket_id', 'actor_id', 'version']), status: 'pending_customer' });
  const serviceTargets = html => html.match(/<section\b[^>]*aria-label="Service targets"[^>]*>[\s\S]*?<\/section>/)?.[0]
    ?.replace(/<p>Calculated at <time\b[^>]*>[^<]*<\/time>\.<\/p>/, '');
  const before = await ticket(pending);
  assert.match(serviceTargets(before), /Paused/);
  const pendingFields = formFields(followupPanel(before), ['ticket_id', 'actor_id']);
  await action('save-followup', { ...pendingFields, ...financeSettings, reminder: 'none' });
  const after = await ticket(pending);
  assert.ok(followupPanel(after).includes(`dateTime="${due.toISOString()}"`), 'Pending Customer follow-up survives reload');
  assert.equal(serviceTargets(after), serviceTargets(before), 'Pending Customer SLA timing and policy stay unchanged');
  await action('logout', {}, agentOptions);

  return async () => {
    async function waitForReminder(path) {
      const deadline = Date.now() + 380_000;
      while (Date.now() < deadline) {
        const count = reminderCount(await ticket(path));
        if (count) { assert.equal(count, 1, 'Scheduled check records exactly one staff reminder'); return; }
        await pause(5_000);
      }
      assert.fail('The scheduled check did not record the staff follow-up reminder');
    }
    await waitForReminder(finance);
    // A newly scheduled due ticket shows that the real scheduler ran again after the Finance reminder.
    const witness = await create('Fictional next scheduled check');
    await saveDueReminder(witness);
    await waitForReminder(witness);
    const financePage = await ticket(finance);
    assert.equal(reminderCount(financePage), 1, 'A subsequent scheduled check does not duplicate the Finance reminder');
    assert.equal(reminderCount(await ticket(cancelled)), 0, 'Cancellation prevents the scheduled check from recording a reminder');
    assert.match(financePage, /<h3>Email queue<\/h3><p>No queued mail\.<\/p>/, 'Finance reminder does not enqueue customer mail');
    const customerPage = await ticket(finance, customerOptions);
    assert.ok(!customerPage.includes('aria-label="Staff follow-up"') && !customerPage.includes(staffReminder), 'Customer sees neither the staff date nor the reminder');
    assert.equal((customerPage.match(/<article id="message-/g) ?? []).length, 1, 'The Finance reminder adds no public reply');
    console.info('PASS: hosted staff follow-ups preserve timezone and Pending Customer SLA timing, enforce ticket scope, and produce one Finance reminder across scheduled checks without customer contact.');
  };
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
  const verifyFollowups = await prepareFollowups(customer);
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
  await verifyFollowups();
  await action('logout', {}, { headers: { Cookie: customer } });
} finally {
  cookie = adminCookie;
  await action('logout');
}

await writeFile(process.argv[2], JSON.stringify({
  auth: { status: 'passed', reference: `workspace:${workspace}` },
  database: { status: 'passed', reference: `ticket:${ticketId}` },
  email: { status: 'passed', reference: `message:${messageId}` },
  scheduling: { status: 'passed', reference: `scheduled-sla:${ticketId}` },
  functions: { status: 'passed', reference: `resolve-sla-escalation:${ticketId}` },
}));
