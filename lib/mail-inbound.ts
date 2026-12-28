import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { database, transaction } from './db.ts';
import { type SafeFile, fileLimit, storeFile, validateFile } from './files.ts';
import { boundedBody } from './http.ts';
import { canReopen } from './lifecycle.ts';
import { reconcileDelivery } from './mail-events.ts';
import { AppError, digest, email, text, uuid } from './security.ts';
import { refreshSla } from './sla.ts';

export type ReceivedMail = { id: string; from: string; to: string[]; subject: string; text: string; headers: Record<string, string>; authentication: { dmarc?: string } | null; files: SafeFile[]; issue?: string };
export function verifyWebhook(raw: string, headers: Headers, secret = process.env.RESEND_WEBHOOK_SECRET, now = Date.now()) {
  if (!secret || !/^whsec_[a-zA-Z0-9+/]+=*$/.test(secret)) throw new AppError('Inbound signing is not configured.', 503);
  const id = headers.get('svix-id') || '', timestamp = headers.get('svix-timestamp') || '', signatures = headers.get('svix-signature') || '';
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id) || !/^\d{1,12}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300 || signatures.length > 2048) throw new AppError('Invalid webhook authentication.', 401);
  const key = Buffer.from(secret.slice(6), 'base64');
  if (key.length < 16) throw new AppError('Inbound signing is not configured.', 503);
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${raw}`).digest();
  const valid = signatures.split(' ').some(signature => {
    const [version, encoded] = signature.split(',');
    if (version !== 'v1' || !encoded || !/^[a-zA-Z0-9+/]{43}=$/.test(encoded)) return false;
    const actual = Buffer.from(encoded, 'base64');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  });
  if (!valid) throw new AppError('Invalid webhook authentication.', 401);
  return id;
}
async function providerJson(path: string, request: typeof fetch) {
  if (!process.env.RESEND_API_KEY) throw new AppError('Receiving provider is not configured.', 503);
  const response = await request(`https://api.resend.com${path}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new AppError('Receiving provider is unavailable. Retry later.', 503);
  return JSON.parse((await boundedBody(response, 1048576)).toString('utf8'));
}
export async function retrieveReceived(id: string, request: typeof fetch = fetch): Promise<ReceivedMail> {
  const received = await providerJson(`/emails/receiving/${uuid(id)}`, request);
  if (received.id !== id || !Array.isArray(received.to) || !received.to.every((address: unknown) => typeof address === 'string') || !Array.isArray(received.attachments)) throw new AppError('Unsupported provider message.', 503);
  const mail: ReceivedMail = { id, from: email(received.from), to: received.to.map((address: string) => email(address)), subject: String(received.subject || '(No subject)').slice(0, 200), text: typeof received.text === 'string' ? received.text.slice(0, 20000) : '', headers: {}, authentication: received.authentication, files: [] };
  if (!mail.text || (received.text?.length || 0) > 20000) mail.issue = 'Plain-text body missing or exceeds 20000 characters. Manual review required.';
  for (const [name, value] of Object.entries(received.headers || {})) if (typeof value === 'string') mail.headers[name.toLowerCase()] = value.slice(0, 4000);
  if (received.attachments.length > 5) mail.issue = 'More than five attachments. Manual review required.';
  if (!mail.issue) {
    try {
      for (const item of received.attachments) {
        if (!['text/plain', 'application/pdf', 'image/jpeg', 'image/png'].includes(item.content_type) || !Number.isInteger(item.size) || item.size < 1 || item.size > fileLimit) throw new AppError('Unsupported inbound attachment.', 415);
        const attachment = await providerJson(`/emails/receiving/${id}/attachments/${uuid(item.id)}`, request);
        const url = new URL(attachment.download_url);
        const trustedLocation = (url.hostname === 'cdn.resend.app' && url.pathname === `/receiving/${id}/attachments/${item.id}`) || (url.hostname === 'inbound-cdn.resend.com' && url.pathname === `/${id}/attachments/${item.id}`);
        if (url.protocol !== 'https:' || url.port || url.username || url.password || !trustedLocation) throw new AppError('Unsupported attachment download location.', 415);
        const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new AppError('Attachment provider is unavailable.', 503);
        const file = { filename: item.filename, type: item.content_type, content: await boundedBody(response, fileLimit) };
        if (file.content.length !== item.size) throw new AppError('Attachment size mismatch.', 415);
        await validateFile(file);
        mail.files.push(file);
      }
    } catch (error) {
      if (!(error instanceof AppError) || ![400, 413, 415].includes(error.status)) throw error;
      mail.files = [];
      mail.issue = 'Unsupported or unsafe attachment. Content not imported; manual provider review required.';
    }
  }
  return mail;
}
export async function receiveWebhook(raw: string, headers: Headers, retrieve: (id: string) => Promise<ReceivedMail> = retrieveReceived) {
  const eventId = verifyWebhook(raw, headers), fingerprint = digest(raw);
  const prior = (await database().query('SELECT fingerprint FROM mail_events WHERE id=$1', [eventId])).rows[0];
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw new AppError('Webhook event identifier was reused.', 409);
    return 'duplicate';
  }
  let event;
  try { event = JSON.parse(raw); } catch { throw new AppError('Invalid webhook body.'); }
  if (!['email.received', 'email.delivered', 'email.delivery_delayed', 'email.bounced', 'email.complained'].includes(event.type)) return 'ignored';
  const provider = uuid(event.data?.email_id);
  const occurred = new Date(event.created_at);
  if (!Number.isFinite(occurred.getTime()) || occurred.getTime() > Date.now() + 300000) throw new AppError('Invalid event timestamp.');
  const received = event.type === 'email.received' ? await retrieve(provider) : null;
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283202))', [eventId]);
    const inserted = await client.query('INSERT INTO mail_events(id,fingerprint,type,provider_id,occurred_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id', [eventId, fingerprint, event.type, provider, occurred]);
    if (!inserted.rowCount) {
      if ((await client.query('SELECT fingerprint FROM mail_events WHERE id=$1', [eventId])).rows[0].fingerprint !== fingerprint) throw new AppError('Webhook event identifier was reused.', 409);
      return 'duplicate';
    }
    if (!received) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283203))', [provider]);
      await reconcileDelivery(client, provider);
      return 'recorded';
    }
    const tenant = uuid(process.env.RESEND_INBOUND_TENANT_ID);
    const domain = process.env.RESEND_RECEIVING_DOMAIN?.toLowerCase(), intake = process.env.RESEND_INBOUND_ADDRESS?.toLowerCase();
    if (!domain || !intake || email(intake).split('@')[1] !== domain) throw new AppError('Inbound routing is not configured.', 503);
    if (received.id !== provider) throw new AppError('Provider message identifier mismatch.', 503);
    const to = received.to.map(address => email(address));
    const routes = to.filter(address => address.endsWith('@'+domain) && address.startsWith('reply+'));
    const alias = routes.length === 1 ? /^reply\+([a-f0-9]{48})@/.exec(routes[0])?.[1] : undefined;
    return importReceived(client,tenant,provider,received,routes.length,alias,to.includes(intake),false);
  });
}

function managedAddress(address: string) {
  if (address.includes('\0')) return null;
  try {
    return email(address);
  } catch (error) {
    if (!(error instanceof AppError) || error.status !== 400) throw error;
    return null;
  }
}

async function managedIntakeWorkspace(client: PoolClient): Promise<string | null> {
  const workspace = process.env.RESOLVE_INBOUND_WORKSPACE;
  const { rows: businesses } = workspace
    ? await client.query('SELECT id FROM businesses WHERE slug=$1', [workspace])
    : await client.query('SELECT id FROM businesses LIMIT 2');
  return businesses.length === 1 ? businesses[0].id : null;
}

export async function receiveManagedText(client: PoolClient, tenant: string, intake: string, raw: unknown) {
    const message = raw as Record<string,unknown> | null;
    if (!message || typeof message.receipt_id !== 'string' || !/^[a-z0-9]{16,128}$/.test(message.receipt_id) ||
        typeof message.from !== 'string' || typeof message.text !== 'string' || typeof message.subject !== 'string' ||
        typeof message.text_truncated !== 'boolean' || typeof message.sender_authenticated !== 'boolean' ||
        !Array.isArray(message.to) || !message.to.every(address => typeof address === 'string')) {
      throw new AppError('Invalid managed inbox message.',503);
    }
    const [local,domain] = email(intake).split('@');
    const id = 'ses:'+message.receipt_id;
    const from = managedAddress(message.from);
    const to = message.to.map(managedAddress).filter((address): address is string => address !== null);
    const suffixes = to.filter(address=>address.startsWith(local+'+')&&address.endsWith('@'+domain));
    const direct = to.includes(intake);
    if (!from || to.length !== message.to.length) {
      const aliases = suffixes.map(address => address.slice(local.length + 1).split('@')[0])
        .filter(alias => /^[a-f0-9]{24}$/.test(alias));
      const owners = new Set<string>();
      if (aliases.length) {
        const {rows} = await client.query('SELECT DISTINCT tenant_id FROM mail_reply_routes WHERE managed_alias=ANY($1)', [aliases]);
        for (const row of rows) owners.add(row.tenant_id);
      }
      if (direct) {
        const owner = await managedIntakeWorkspace(client);
        if (owner) owners.add(owner);
      }
      // Every workspace polls this inbox. Only a unique recipient workspace may claim the receipt.
      const owner = owners.size === 1 ? [...owners][0] : null;
      if (owner && owner !== tenant) return 'ignored-scope';
      await client.query("INSERT INTO mail_received(provider_id,tenant_id,outcome) VALUES($1,$2,'rejected-address') ON CONFLICT (provider_id) DO NOTHING", [id, owner]);
      return 'rejected-address';
    }
    const alias = suffixes.length===1 ? suffixes[0].slice(local.length+1).split('@')[0] : '';
    const safeAlias = /^[a-f0-9]{24}$/.test(alias) ? alias : undefined;
    if (safeAlias) {
      const {rows:[owner]} = await client.query('SELECT tenant_id FROM mail_reply_routes WHERE managed_alias=$1',[safeAlias]);
      if (owner && owner.tenant_id!==tenant) return 'ignored-scope';
    }
    if ((!safeAlias || direct) && await managedIntakeWorkspace(client) !== tenant) return 'ignored-scope';
    const headers: Record<string,string> = {};
    for (const [name, value] of Object.entries(message.headers ?? {})) {
      const field = name.toLowerCase();
      if ((field === 'auto-submitted' || field === 'precedence') && typeof value === 'string') headers[field] = value;
    }
    const received = {
      id, from, to, headers, files:[],
      subject:message.subject.slice(0,200).replaceAll('\0', '\uFFFD'),
      text:message.text.slice(0,20000).replaceAll('\0', '\uFFFD'),
      authentication:{dmarc:message.sender_authenticated ? 'pass' : 'fail'},
      issue:message.text_truncated || !message.text.trim() || message.text.length>20000
        ? 'Plain-text body missing or exceeds 20000 characters. Manual review required.' : undefined,
    };
    return importReceived(client,tenant,id,received,suffixes.length + (direct && suffixes.length ? 1 : 0),safeAlias,direct,true);
}

async function importReceived(client: PoolClient, tenant: string, provider: string, received: ReceivedMail,
  routes: number, alias: string | undefined, addressedToIntake: boolean, managed: boolean) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283201))', [tenant]);
    if ((await client.query('SELECT 1 FROM mail_received WHERE provider_id=$1', [provider])).rowCount) return 'duplicate';
    const route = routes===1 && alias && (await client.query(managed
      ? 'SELECT * FROM mail_reply_routes WHERE tenant_id=$1 AND managed_alias=$2'
      : 'SELECT * FROM mail_reply_routes WHERE tenant_id=$1 AND token=$2',[tenant,alias])).rows[0];
    const record = async (outcome: string) => { await client.query('INSERT INTO mail_received(provider_id,tenant_id,outcome) VALUES($1,$2,$3)', [provider, tenant, outcome]); return outcome; };
    if (routes && (!route || routes !== 1)) return record('rejected-route');
    if (!route && !addressedToIntake) return record('rejected-recipient');
    const sender = email(received.from);
    const configuredSender = managed ? process.env.NEANDER_EMAIL_FROM : process.env.EMAIL_FROM;
    const blocked = (received.headers['auto-submitted'] && received.headers['auto-submitted'].toLowerCase() !== 'no') || /bulk|junk|list/i.test(received.headers.precedence || '') || received.headers['x-resolve-loop'] || received.headers['x-auto-response-suppress'] || received.headers['return-path'] === '<>' || /multipart\/report/i.test(received.headers['content-type'] || '') || /^(mailer-daemon|postmaster)@/i.test(sender) || sender === configuredSender?.toLowerCase();
    if (blocked) return record('suppressed-automatic');
    const user = (await client.query("SELECT * FROM users WHERE tenant_id=$1 AND email=$2 AND active AND role='customer'", [tenant, sender])).rows[0];
    let reason = received.issue || (received.authentication?.dmarc !== 'pass' ? 'Sender authentication not confirmed.' : !user ? 'Unknown or inactive sender; identity not verified.' : '');
    let ticket;
    if (route) {
      ticket = (await client.query('SELECT * FROM tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, route.ticket_id])).rows[0];
      if (ticket?.archived_at) reason = 'Archived conversations require staff review; email does not restore them.';
      const cc = user && (await client.query('SELECT 1 FROM ticket_cc cc JOIN ticket_user_grants g USING(tenant_id,ticket_id,user_id) WHERE cc.tenant_id=$1 AND cc.ticket_id=$2 AND cc.user_id=$3', [tenant, route.ticket_id, user.id])).rowCount;
      if (!ticket || !user || route.recipient_id !== user.id || (ticket.requester_id !== user.id && !cc)) reason = 'Sender is not authorized for this reply route.';
      if (ticket?.merged_into && !reason) {
        ticket = (await client.query('SELECT * FROM tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, ticket.merged_into])).rows[0];
        if (ticket?.archived_at) reason = 'Archived conversations require staff review; email does not restore them.';
        const primaryCc = ticket && (await client.query('SELECT 1 FROM ticket_cc cc JOIN ticket_user_grants g USING(tenant_id,ticket_id,user_id) WHERE cc.tenant_id=$1 AND cc.ticket_id=$2 AND cc.user_id=$3', [tenant, ticket.id, user.id])).rowCount;
        if (!ticket || ticket.merged_into || (ticket.requester_id !== user.id && !primaryCc)) reason = 'Sender is not authorized for the merged reply destination.';
      }
    }
    if (reason) {
      await client.query('INSERT INTO mail_intake(id,tenant_id,provider_id,sender,subject,body,reason) VALUES($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), tenant, provider, sender, String(received.subject).slice(0, 200), String(received.text).slice(0, 20000), reason]);
      return record('triage');
    }
    let destination = ticket?.id;
    if (ticket && ['closed', 'resolved'].includes(ticket.status) && !canReopen(ticket)) {
      if (ticket.requester_id !== user.id) return record('rejected-late-participant');
      destination = undefined;
    }
    if (!destination) {
      destination = randomUUID();
      await client.query("INSERT INTO tickets(id,tenant_id,requester_id,organization_id,subject,followup_of,channel) VALUES($1,$2,$3,$4,$5,$6,'email')", [destination, tenant, user.id, user.organization_id, text(received.subject.trim() || '(No subject)', 'Subject', 200), ticket?.id || null]);
    } else await client.query("UPDATE tickets SET status='open',closed_at=NULL WHERE tenant_id=$1 AND id=$2", [tenant, destination]);
    const message = randomUUID();
    await client.query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body) VALUES($1,$2,$3,$4,$5)', [message, tenant, destination, user.id, text(received.text, 'Email body', 20000)]);
    for (const file of received.files) await storeFile(client, tenant, destination, message, user.id, randomUUID(), file);
    await refreshSla(client, tenant, destination);
    return record('imported');
}
