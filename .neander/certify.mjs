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
  database: { status: 'passed', reference: `ticket:${ticketId}` },
  email: { status: 'passed', reference: `message:${messageId}` },
  scheduling: { status: 'passed', reference: `scheduled-sla:${ticketId}` },
  functions: { status: 'passed', reference: `resolve-sla-escalation:${ticketId}` },
}));
