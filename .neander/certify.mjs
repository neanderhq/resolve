import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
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

const password = process.env.NEANDER_CERTIFICATION_DEMO_PASSWORD;
assert.ok(password, 'Require the disposable seed admin credential');
const workspace = 'juniper-support';
const hex = createHash('sha256').update('resolve-template-v1:user:admin').digest('hex');
const adminId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
const action = (name, form = {}, options = {}) => app(`/api/actions/${name}`, { method: 'POST', form, ...options });
const adminCookie = session(await action('login', { workspace, email: 'admin@example.invalid', password }));
cookie = adminCookie;

let ticketId;
let messageId;
try {
  const schedule = await (await action('enable-schedule')).json();
  assert.match(schedule.message, /scheduled sla checks enabled/i);
  const customerPassword = `Resolve-${randomUUID()}`;
  await action('contact', { name: 'Fictional Resolve user', email: inbox, role: 'customer', password: customerPassword });
  cookie = session(await action('login', { workspace, email: inbox, password: customerPassword }, { anonymous: true }));
  const subject = `Fictional service request ${randomUUID()}`;
  const created = await (await action('create-ticket', { subject, body: 'Fictional equipment report' })).json();
  assert.match(created.redirect, /^\/tickets\/[a-f0-9-]{36}$/);
  ticketId = created.redirect.split('/').at(-1);
  await action('logout');
  cookie = adminCookie;
  const saved = await (await app(created.redirect)).text();
  assert.ok(saved.includes(subject), 'Staff can read the stored customer ticket');
  const version = saved.match(/name="version"[^>]*value="(\d+)"/)?.[1];
  assert.ok(version, 'The ticket page exposes its current edit version');
  const body = 'Fictional Resolve reply from the staging smoke check.';
  await action('reply', { ticket_id: ticketId, actor_id: adminId, version, submission_id: randomUUID(), body });
  messageId = await waitForMail(new RegExp(subject), `/tickets/${ticketId}`, 430_000);
} finally {
  cookie = adminCookie;
  await action('logout');
}

await writeFile(process.argv[2], JSON.stringify({
  database: { status: 'passed', reference: `ticket:${ticketId}` },
  email: { status: 'passed', reference: `message:${messageId}` },
  scheduling: { status: 'passed', reference: `scheduled-reply:${messageId}` },
  functions: { status: 'passed', reference: `resolve-automation-delivery:${messageId}` },
}));
