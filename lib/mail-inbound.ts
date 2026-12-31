import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { database, transaction } from './db.ts';
import { type SafeFile, fileLimit, storeFile, validateFile } from './files.ts';
import { boundedBody } from './http.ts';
import { canReopen } from './lifecycle.ts';
import { reconcileDelivery } from './mail-events.ts';
import { confirmRequest, noticeCheck, noticeEmailed, noticeStaff } from './mail-notices.ts';
import { AppError, digest, email, uuid } from './security.ts';
import { refreshSla } from './sla.ts';

export type ReceivedMail = { id: string; from: string; to: string[]; subject: string; text: string; headers: Record<string, string>; authentication: { dmarc?: string } | null; files: SafeFile[]; /** Names of files that could not be kept. */ lost?: string[]; /** The text was longer than a message can be. */ shortened?: boolean };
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
/** A file's name as sent, made safe to show. */
const fileLabel = (name: unknown) => String(name || 'Unnamed file').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, '').slice(0, 120) || 'Unnamed file';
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
  mail.shortened = (received.text?.length || 0) > 20000;
  for (const [name, value] of Object.entries(received.headers || {})) if (typeof value === 'string') mail.headers[name.toLowerCase()] = value.slice(0, 4000);
  const lost: string[] = mail.lost = [];
  for (const [index, item] of received.attachments.entries()) {
    try {
      if (index >= 5 || !['text/plain', 'application/pdf', 'image/jpeg', 'image/png'].includes(item.content_type) || !Number.isInteger(item.size) || item.size < 1 || item.size > fileLimit) throw new AppError('Unsupported inbound attachment.', 415);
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
    } catch (error) {
      if (!(error instanceof AppError) || ![400, 413, 415].includes(error.status)) throw error;
      if (lost.length < 20) lost.push(fileLabel(item.filename));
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
    // One odd address among the others is no reason to lose the email.
    if (!from || !to.length) {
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
    const {rows:[owner]} = safeAlias ? await client.query('SELECT tenant_id FROM mail_reply_routes WHERE managed_alias=$1',[safeAlias]) : {rows:[]};
    // An answer belongs to its ticket's workspace. Everything else is new mail for the workspace that owns the inbox.
    if ((owner ? owner.tenant_id : await managedIntakeWorkspace(client)) !== tenant) return 'ignored-scope';
    const headers: Record<string,string> = {};
    for (const [name, value] of Object.entries(message.headers ?? {})) {
      const field = name.toLowerCase();
      if (['auto-submitted', 'precedence', 'message-id'].includes(field) && typeof value === 'string') headers[field] = value;
    }
    const received = {
      id, from, to, headers, files:[],
      subject:message.subject.slice(0,200).replaceAll('\0', '\uFFFD'),
      text:message.text.slice(0,20000).replaceAll('\0', '\uFFFD'),
      authentication:{dmarc:message.sender_authenticated ? 'pass' : 'fail'},
      shortened:message.text_truncated || message.text.length>20000,
    };
    return importReceived(client,tenant,id,received,owner ? 1 : 0,owner ? safeAlias : undefined,true,true);
}

const newMailInAnHour = 20;
/** The addresses this app sends from and receives at. */
function ownAddress(sender: string, managed: boolean) {
  const bare = (value = '') => (/<([^<>]+)>\s*$/.exec(value)?.[1] ?? value).trim().toLowerCase();
  const own = (managed ? [process.env.NEANDER_EMAIL_FROM, process.env.NEANDER_EMAIL_INBOUND_ADDRESS] : [process.env.EMAIL_FROM, process.env.RESEND_INBOUND_ADDRESS]).map(bare).filter(Boolean);
  const receiving = process.env.RESEND_RECEIVING_DOMAIN?.toLowerCase();
  if (!managed && receiving && sender.startsWith('reply+') && sender.endsWith('@' + receiving)) return true;
  // Reply addresses are the inbox address with a +code.
  return own.includes(sender) || own.includes(sender.replace(/\+[^@]*@/, '@'));
}
/** Machines get no "we got your request": nobody reads it, and it could answer itself. */
const machine = (sender: string, subject: string) => /^(no-?reply|do-?not-?reply|bounces?|notifications?|alerts?|mailer|daemon|automated)([+._-]|@)/i.test(sender)
  || /^\s*(auto(matic|matische|mated)?[ -]?(reply|response|antwort)|out of (the )?office|abwesenheit|undeliver|delivery status|mail delivery|returned mail|failure notice)/i.test(subject);
const mentionsFiles = (body: string) => /\[(image|cid)\s*:|\battach(ed|ment|ments)\b|\bscreenshots?\b/i.test(body.split('\n').filter(line => !line.startsWith('>')).join('\n'));
function personName(address: string) {
  const name = address.split('@')[0].split('+')[0].split(/[._-]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join(' ');
  return /\p{L}/u.test(name) ? name : address;
}

export type EmailNotes = { verified: boolean; separate?: boolean; shortened: boolean; maybe_files: boolean; lost_files: string[] };
/** One email as a message of a ticket, together with what staff should know about it. */
export async function storeEmail(client: PoolClient, tenant: string, ticket: string, author: string, body: string, files: SafeFile[], notes: EmailNotes) {
  const message = randomUUID(), lost = [...notes.lost_files];
  await client.query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body) VALUES($1,$2,$3,$4,$5)', [message, tenant, ticket, author, body.slice(0, 20000).trim() || '(This email had no text.)']);
  for (const file of files) {
    try { await storeFile(client, tenant, ticket, message, author, randomUUID(), file); }
    catch (error) {
      if (!(error instanceof AppError) || ![409, 413, 415].includes(error.status)) throw error;
      lost.push(fileLabel(file.filename));
    }
  }
  await client.query('INSERT INTO message_mail(message_id,tenant_id,ticket_id,verified,separate,shortened,maybe_files,lost_files) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [message, tenant, ticket, notes.verified, notes.separate ?? false, notes.shortened, notes.maybe_files, lost]);
  return message;
}
export async function openEmailTicket(client: PoolClient, tenant: string, requester: { id: string; organization_id: string | null }, subject: string, followup: string | null = null) {
  const id = randomUUID();
  await client.query("INSERT INTO tickets(id,tenant_id,requester_id,organization_id,subject,followup_of,channel) VALUES($1,$2,$3,$4,$5,$6,'email')",
    [id, tenant, requester.id, requester.organization_id, subject.trim().slice(0, 200) || '(No subject)', followup]);
  return id;
}
export async function emailContact(client: PoolClient, tenant: string, address: string) {
  const { rows: [contact] } = await client.query<{ id: string; organization_id: string | null }>("INSERT INTO users(id,tenant_id,name,email,role) VALUES($1,$2,$3,$4,'customer') RETURNING id,organization_id", [randomUUID(), tenant, personName(address).slice(0, 200), address]);
  return contact;
}

type Contact = { id: string; organization_id: string | null; role: string; active: boolean; password_hash: string | null };
type StoredTicket = { id: string; requester_id: string; merged_into: string | null; archived_at: Date | null; status: string; resolved_at: Date | null; closed_at: Date | null };
/** The ticket this email may join. Only a confirmed sender who is part of the conversation gets one. */
async function answeredTicket(client: PoolClient, tenant: string, route: { ticket_id: string; recipient_id: string }, contact: Contact | undefined): Promise<StoredTicket | null> {
  if (!contact?.active || contact.role !== 'customer' || route.recipient_id !== contact.id) return null;
  const read = async (id: string) => (await client.query<StoredTicket>('SELECT id,requester_id,merged_into,archived_at,status,resolved_at,closed_at FROM tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, id])).rows[0];
  const partOf = async (ticket: StoredTicket | undefined) => Boolean(ticket && (ticket.requester_id === contact.id ||
    (await client.query('SELECT 1 FROM ticket_cc cc JOIN ticket_user_grants g USING(tenant_id,ticket_id,user_id) WHERE cc.tenant_id=$1 AND cc.ticket_id=$2 AND cc.user_id=$3', [tenant, ticket.id, contact.id])).rowCount));
  let ticket = await read(route.ticket_id);
  if (!await partOf(ticket)) return null;
  if (ticket.merged_into) {
    ticket = await read(ticket.merged_into);
    if (!await partOf(ticket) || ticket.merged_into) return null;
  }
  return ticket;
}

async function importReceived(client: PoolClient, tenant: string, provider: string, received: ReceivedMail,
  routes: number, alias: string | undefined, addressedToIntake: boolean, managed: boolean) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283201))', [tenant]);
    if ((await client.query('SELECT 1 FROM mail_received WHERE provider_id=$1', [provider])).rowCount) return 'duplicate';
    const route = routes===1 && alias ? (await client.query(managed
      ? 'SELECT * FROM mail_reply_routes WHERE tenant_id=$1 AND managed_alias=$2'
      : 'SELECT * FROM mail_reply_routes WHERE tenant_id=$1 AND token=$2',[tenant,alias])).rows[0] : undefined;
    let fingerprint: string | null = null;
    const record = async (outcome: string) => { await client.query('INSERT INTO mail_received(provider_id,tenant_id,outcome,fingerprint) VALUES($1,$2,$3,$4)', [provider, tenant, outcome, fingerprint]); return outcome; };
    if (routes && !route) return record('rejected-route');
    if (!route && !addressedToIntake) return record('rejected-recipient');
    const sender = email(received.from), subject = String(received.subject).trim().slice(0, 200), body = String(received.text);
    const blocked = (received.headers['auto-submitted'] && received.headers['auto-submitted'].toLowerCase() !== 'no') || /bulk|junk|list/i.test(received.headers.precedence || '') || received.headers['x-resolve-loop'] || received.headers['x-auto-response-suppress'] || received.headers['return-path'] === '<>' || /multipart\/report/i.test(received.headers['content-type'] || '') || /^(mailer-daemon|postmaster)@/i.test(sender)
      || ownAddress(sender, managed) || (!route && /(^|: )We got your request \(#\d+\)$/.test(subject));
    if (blocked) return record('suppressed-automatic');

    const verified = received.authentication?.dmarc === 'pass';
    const messageId = received.headers['message-id']?.trim();
    // The same email can arrive again under a new receipt. Its own number tells, or the same words within the hour.
    if (messageId || !route) {
      fingerprint = digest(JSON.stringify(messageId ? [verified, sender, messageId] : [verified, sender, subject, body]));
      const again = await client.query("SELECT 1 FROM mail_received WHERE tenant_id=$1 AND fingerprint=$2 AND ($3::boolean OR received_at>now()-interval '1 hour') LIMIT 1", [tenant, fingerprint, Boolean(messageId)]);
      if (again.rowCount) return record('duplicate-message');
    }

    const contact = (await client.query<Contact>('SELECT id,organization_id,role,active,password_hash FROM users WHERE tenant_id=$1 AND email=$2 FOR UPDATE', [tenant, sender])).rows[0];
    const notes = { verified, shortened: Boolean(received.shortened), maybe_files: managed && mentionsFiles(body), lost_files: received.lost ?? [] };
    const hold = async (reason: string, state = 'pending') => {
      const lost = [...notes.lost_files, ...received.files.map(file => fileLabel(file.filename))];
      await client.query('INSERT INTO mail_intake(id,tenant_id,provider_id,sender,subject,body,reason,state,verified,shortened,maybe_files,lost_files) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [randomUUID(), tenant, provider, sender, subject, body.slice(0, 20000), reason, state, verified, notes.shortened, notes.maybe_files, lost]);
      return record(state === 'spam' ? 'spam' : 'triage');
    };
    if ((await client.query('SELECT 1 FROM mail_blocked_senders WHERE tenant_id=$1 AND email=$2 AND (verified OR NOT $3::boolean)', [tenant, sender, verified])).rowCount) return hold('This address was marked as spam.', 'spam');

    const joined = route && verified ? await answeredTicket(client, tenant, route, contact) : null;
    const late = joined && (joined.archived_at || (['closed', 'resolved'].includes(joined.status) && !canReopen(joined)));
    if (joined && !late) {
      await client.query("UPDATE tickets SET status='open',closed_at=NULL WHERE tenant_id=$1 AND id=$2", [tenant, joined.id]);
      const message = await storeEmail(client, tenant, joined.id, contact.id, body, received.files, notes);
      await refreshSla(client, tenant, joined.id);
      await noticeStaff(client, tenant, 'answered', joined.id, message);
      return record('imported');
    }

    // Everything else opens a ticket of its own, unless a person has to look first.
    const problem = contact && contact.role !== 'customer' ? 'A colleague sent this. Choose the customer it is about.'
      : contact && !contact.active ? 'This person’s account is switched off.'
        : contact?.password_hash && !verified ? 'It says it is from this customer, but that could not be confirmed.' : '';
    if (problem) {
      await noticeCheck(client, tenant);
      return hold(problem);
    }
    if (contact && (await client.query("SELECT count(*)::int n FROM tickets WHERE tenant_id=$1 AND requester_id=$2 AND channel='email' AND created_at>now()-interval '1 hour'", [tenant, contact.id])).rows[0].n >= newMailInAnHour) {
      return hold(`More than ${newMailInAnHour} new emails from this address in one hour.`);
    }
    const requester = contact ?? await emailContact(client, tenant, sender);
    const ticket = await openEmailTicket(client, tenant, requester, subject, joined?.requester_id === requester.id ? joined.id : null);
    await storeEmail(client, tenant, ticket, requester.id, body, received.files, { ...notes, separate: Boolean(route && !joined) });
    await refreshSla(client, tenant, ticket);
    if (verified && !machine(sender, subject)) await confirmRequest(client, tenant, ticket, requester.id);
    await noticeEmailed(client, tenant, ticket, requester.id);
    return record('imported');
}
