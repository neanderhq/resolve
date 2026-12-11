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
  await action('sla-policy', {
    name: 'Fictional staging service target', priority: '*', response_minutes: '1', resolution_minutes: '2',
    timezone: 'UTC', weekly: JSON.stringify(Array.from({length:7}, () => [[0,1440]])),
    holidays: '[]', enabled: 'yes', escalation_priority: 'urgent',
  });
  const customer = session(await action('login', { workspace, email: customerEmail, password: customerPassword }, { anonymous: true }));
  cookie = customer;
  const subject = `Fictional service request ${randomUUID()}`;
  const created = await (await action('create-ticket', { subject, body: 'Fictional equipment report' })).json();
  assert.match(created.redirect, /^\/tickets\/[a-f0-9-]{36}$/);
  ticketId = created.redirect.split('/').at(-1);
  await action('logout');

  cookie = adminCookie;
  const saved = await (await app(created.redirect)).text();
  assert.ok(saved.includes(subject), 'Staff can read the stored customer ticket');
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
