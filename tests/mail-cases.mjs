import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { database, transaction } from '../lib/db.ts';
import { readFile } from 'node:fs/promises';
import { uploadFile, downloadFile } from '../lib/files.ts';
import { receiveWebhook } from '../lib/mail-inbound.ts';
import { dispatchMail } from '../lib/mail-outbox.ts';
import { signIn, signOut } from '../lib/auth.ts';
import { ticketData, mutate as submit } from '../lib/resolve.ts';
import { mutate } from './ticket-actions.mjs';
import { attachmentFixtures } from './attachment-fixtures.mjs';

const rejected = (promise, status) => assert.rejects(promise, error => error.status === status);
export function signEvent(raw, key, id = 'msg_' + randomUUID()) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Headers({ 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': 'v1,' + createHmac('sha256', Buffer.from(key.slice(6), 'base64')).update(`${id}.${timestamp}.${raw}`).digest('base64') });
}
export async function mailCases(fixture, sessions) {
  const saved = { ...process.env }, tenant = fixture.businesses.cedar;
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_' + Buffer.alloc(32, 9).toString('base64');
  process.env.RESEND_RECEIVING_DOMAIN = 'mail.example.invalid'; process.env.RESEND_INBOUND_ADDRESS = 'support@mail.example.invalid'; process.env.RESEND_INBOUND_TENANT_ID = tenant;
  try {
    const id = (await mutate(sessions.admin, 'create-ticket', { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject: 'Mail and files synthetic', body: 'Public request' })).split('/').pop();
    await mutate(sessions.agent, 'note', { ticket_id: id, body: 'PRIVATE FILE NOTE' });
    await mutate(sessions.agent, 'reply', { ticket_id: id, body: 'Public emailed reply' });
    const data = await ticketData(sessions.agent, id), note = data.messages.find(message => message.private), reply = data.messages.find(message => message.body === 'Public emailed reply');
    const file = { filename: 'public-log.txt', type: 'text/plain', content: Buffer.from('Exact immutable support log\n') };
    const upload = { ticket: id, message: reply.id, id: randomUUID(), file };
    const publicFile = await uploadFile(sessions.agent, upload);
    assert.equal(await uploadFile(sessions.agent, upload), publicFile);
    await rejected(uploadFile(sessions.agent, { ...upload, file: { ...file, content: Buffer.from('Changed') } }), 409);
    await transaction(async client => {
      const before = (await client.query('SELECT * FROM attachments ORDER BY id')).rows;
      await client.query("ALTER TABLE attachments DROP CONSTRAINT attachments_content_type_check; ALTER TABLE attachments ADD CONSTRAINT attachments_content_type_check CHECK (content_type='text/plain')");
      await client.query(await readFile(new URL('../migrations/011_attachment_formats.sql', import.meta.url), 'utf8'));
      assert.deepEqual((await client.query('SELECT * FROM attachments ORDER BY id')).rows, before);
    });
    const privateFile = await uploadFile(sessions.agent, { ticket: id, message: note.id, id: randomUUID(), file: { ...file, filename: 'private-log.txt' } });
    assert.deepEqual((await downloadFile(sessions.customer, publicFile)).content, file.content);
    for (const key of ['colleague', 'otherOrg', 'otherCustomer', 'otherAgent', 'outsideAgent', 'outsideManager']) for (const attachment of [publicFile, privateFile]) await rejected(downloadFile(sessions[key], attachment), 404);
    await rejected(downloadFile(sessions.customer, privateFile), 404);
    await rejected(uploadFile(sessions.customer, { ...upload, id: randomUUID() }), 404);
    await rejected(downloadFile(undefined, publicFile), 401);
    const ended = await signIn({ ...fixture.users.agent, password: fixture.password });
    await signOut(ended); await rejected(downloadFile(ended, publicFile), 401);
    for (const key of ['admin', 'manager', 'agent']) assert.equal((await downloadFile(sessions[key], privateFile)).filename, 'private-log.txt');
    const customerPayload = JSON.stringify(await ticketData(sessions.customer, id));
    assert.ok(!customerPayload.includes('private-log.txt')); assert.ok(!customerPayload.includes(privateFile));
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: id, kind: 'user', target_id: fixture.users.colleague.id });
    assert.equal((await downloadFile(sessions.colleague, publicFile)).filename, 'public-log.txt');
    await rejected(downloadFile(sessions.colleague, privateFile), 404);
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: id, kind: 'user', target_id: fixture.users.colleague.id, remove: 'yes' });
    await rejected(downloadFile(sessions.colleague, publicFile), 404);
    for (let index = 0; index < 4; index++) await uploadFile(sessions.agent, { ...upload, id: randomUUID() });
    await rejected(uploadFile(sessions.agent, { ...upload, id: randomUUID() }), 409);
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: id, kind: 'organization', target_id: fixture.orgs.atlas });
    assert.equal((await downloadFile(sessions.colleague, publicFile)).filename, 'public-log.txt');
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: id, kind: 'organization', target_id: fixture.orgs.atlas, remove: 'yes' });
    await rejected(downloadFile(sessions.colleague, publicFile), 404);
    const item = (await database().query('SELECT * FROM mail_outbox WHERE ticket_id=$1', [id])).rows[0], mails = [];
    const transport = async mail => { mails.push(mail); assert.ok(!JSON.stringify(mail).includes('PRIVATE')); return { id: randomUUID() }; };
    await Promise.all(Array.from({ length: 6 }, () => dispatchMail(item.id, transport)));
    assert.equal(mails.length, 1); assert.equal(mails[0].idempotencyKey, item.id); assert.ok(mails[0].replyTo.split('@')[0].length <= 64);
    assert.ok(mails[0].text.includes(`${process.env.APP_ORIGIN}/api/files/${publicFile}`));
    assert.ok(mails[0].text.includes(`${process.env.APP_ORIGIN}/tickets/${id}`));
    assert.ok(!mails[0].text.includes(privateFile)); assert.ok(!mails[0].text.includes('private-log.txt'));
    const stored = (await database().query('SELECT * FROM mail_outbox WHERE id=$1', [item.id])).rows[0];
    assert.equal(stored.attempts, 1); assert.equal(stored.state, 'accepted');
    const rawEvent = (type, provider) => JSON.stringify({ type, created_at: new Date().toISOString(), data: { email_id: provider } });
    const delay = rawEvent('email.delivery_delayed', stored.provider_id);
    assert.equal(await receiveWebhook(delay, signEvent(delay, process.env.RESEND_WEBHOOK_SECRET)), 'recorded');
    const delayed = (await database().query('SELECT state,error FROM mail_outbox WHERE id=$1', [item.id])).rows[0];
    assert.equal(delayed.state, 'accepted'); assert.match(delayed.error, /delayed delivery/);
    assert.equal(await dispatchMail(item.id, () => assert.fail('Do not resend delayed mail')), 'accepted');
    for (const type of ['email.delivered', 'email.bounced', 'email.delivered', 'email.complained']) {
      const raw = rawEvent(type, stored.provider_id);
      assert.equal(await receiveWebhook(raw, signEvent(raw, process.env.RESEND_WEBHOOK_SECRET)), 'recorded');
      const delivery = (await database().query('SELECT state,error FROM mail_outbox WHERE id=$1', [item.id])).rows[0];
      if (type === 'email.bounced') assert.equal(delivery.state, 'bounced');
      if (type === 'email.delivered' && delivery.state === 'delivered') assert.equal(delivery.error, null);
    }
    const reordered = JSON.stringify({ type: 'email.delivery_delayed', created_at: new Date(Date.now() - 86400000).toISOString(), data: { email_id: stored.provider_id } });
    assert.equal(await receiveWebhook(reordered, signEvent(reordered, process.env.RESEND_WEBHOOK_SECRET)), 'recorded');
    assert.equal((await database().query('SELECT state FROM mail_outbox WHERE id=$1', [item.id])).rows[0].state, 'complained');
    assert.equal(await dispatchMail(item.id, () => assert.fail('Never resend a complaint')), 'complained');
    let incoming = { id: randomUUID(), from: fixture.users.customer.email, to: [mails[0].replyTo], subject: 'Re: mail', text: 'Inbound authorized reply', headers: {}, authentication: { dmarc: 'pass' }, files: [{ ...file, filename: 'incoming.txt' }] };
    const deliver = async (overrides = {}) => {
      incoming = { ...incoming, id: randomUUID(), files: [], ...overrides };
      const snapshot = incoming, raw = rawEvent('email.received', incoming.id), headers = signEvent(raw, process.env.RESEND_WEBHOOK_SECRET);
      return { raw, headers, result: await receiveWebhook(raw, headers, async () => snapshot) };
    };
    const first = await deliver({ files: [{ ...file, filename: 'incoming.txt' }] });
    assert.equal(first.result, 'imported');
    assert.equal(await receiveWebhook(first.raw, first.headers, async () => assert.fail('Replay must not fetch content')), 'duplicate');
    const changed = first.raw.replace('email.received', 'email.delivered');
    await rejected(receiveWebhook(changed, signEvent(changed, process.env.RESEND_WEBHOOK_SECRET, first.headers.get('svix-id'))), 409);
    const sameMail = incoming, otherRaw = rawEvent('email.received', incoming.id);
    assert.deepEqual(await Promise.all([receiveWebhook(otherRaw, signEvent(otherRaw, process.env.RESEND_WEBHOOK_SECRET), async () => sameMail), receiveWebhook(otherRaw, signEvent(otherRaw, process.env.RESEND_WEBHOOK_SECRET), async () => sameMail)]), ['duplicate', 'duplicate']);
    assert.equal((await ticketData(sessions.customer, id)).messages.filter(message => message.body === 'Inbound authorized reply').length, 1);
    assert.equal((await ticketData(sessions.customer, id)).files.filter(file => file.filename === 'incoming.txt').length, 1);
    const incomingFile = (await ticketData(sessions.customer, id)).files.find(file => file.filename === 'incoming.txt');
    assert.deepEqual((await downloadFile(sessions.customer, incomingFile.id)).content, file.content);
    await rejected(downloadFile(sessions.otherCustomer, incomingFile.id), 404);
    const before = (await database().query('SELECT count(*)::int count FROM users')).rows[0].count;
    const ticketsBeforeTriage = (await database().query('SELECT count(*)::int count FROM tickets')).rows[0].count;
    const filesBeforeTriage = (await database().query('SELECT count(*)::int count FROM attachments')).rows[0].count;
    const conversation = async () => (await ticketData(sessions.agent, id)).messages.length;
    const messagesBefore = await conversation();
    // Anybody opens a ticket of their own.
    assert.equal((await deliver({ from: 'unknown.person@example.invalid', to: [process.env.RESEND_INBOUND_ADDRESS], files: [file], lost: ['film.mp4'] })).result, 'imported');
    const stranger = (await database().query("SELECT t.*,u.name,u.role,u.password_hash FROM tickets t JOIN users u ON u.id=t.requester_id WHERE t.tenant_id=$1 AND u.email='unknown.person@example.invalid'", [tenant])).rows;
    assert.equal(stranger.length, 1); assert.equal(stranger[0].name, 'Unknown Person'); assert.equal(stranger[0].role, 'customer'); assert.equal(stranger[0].password_hash, null);
    assert.equal(stranger[0].group_id, null); assert.equal(stranger[0].channel, 'email');
    assert.deepEqual((await ticketData(sessions.admin, stranger[0].id)).mailNotes[0].lost_files, ['film.mp4']);
    assert.equal((await database().query('SELECT count(*)::int count FROM attachments')).rows[0].count, filesBeforeTriage + 1);
    assert.equal((await database().query('SELECT count(*)::int count FROM tickets')).rows[0].count, ticketsBeforeTriage + 1);
    for (const key of ['customer', 'otherAdmin', 'otherAgent']) await rejected(ticketData(sessions[key], stranger[0].id), 404);
    for (const key of ['agent', 'outsideAgent']) assert.equal((await ticketData(sessions[key], stranger[0].id)).ticket.id, stranger[0].id);
    // Somebody else on this ticket's reply address: a ticket of their own, and nothing added here.
    assert.equal((await deliver({ from: 'forwarded@example.invalid', to: [mails[0].replyTo], subject: 'Re: forwarded' })).result, 'imported');
    const own = (await database().query("SELECT id,followup_of FROM tickets WHERE tenant_id=$1 AND subject='Re: forwarded'", [tenant])).rows[0];
    assert.equal(own.followup_of, null); assert.equal((await ticketData(sessions.admin, own.id)).mailNotes[0].separate, true);
    // A customer with a sign-in is never impersonated by an unconfirmed email.
    assert.equal((await deliver({ from: fixture.users.customer.email, to: [mails[0].replyTo], authentication: { dmarc: 'fail' } })).result, 'triage');
    assert.equal(await conversation(), messagesBefore);
    assert.equal((await deliver({ authentication: { dmarc: 'pass' }, to: ['reply+' + 'a'.repeat(48) + '@mail.example.invalid'] })).result, 'rejected-route');
    const foreign = (await mutate(sessions.otherAdmin, 'create-ticket', { requester_id: fixture.users.otherCustomer.id, subject: 'Harbor mail route synthetic', body: 'Foreign business request' })).split('/').pop();
    const foreignToken = 'b'.repeat(48);
    await database().query('INSERT INTO mail_reply_routes(token,tenant_id,ticket_id,recipient_id) VALUES($1,$2,$3,$4)', [foreignToken, fixture.businesses.harbor, foreign, fixture.users.otherCustomer.id]);
    assert.equal((await deliver({ to: [`reply+${foreignToken}@mail.example.invalid`] })).result, 'rejected-route');
    assert.equal((await deliver({ to: [mails[0].replyTo], headers: { 'auto-submitted': 'auto-replied' } })).result, 'suppressed-automatic');
    assert.equal((await deliver({ headers: { 'return-path': '<>' } })).result, 'suppressed-automatic');
    assert.equal((await deliver({ headers: { 'x-resolve-loop': 'outbound' } })).result, 'suppressed-automatic');
    assert.equal((await deliver({ headers: {}, from: fixture.users.agent.email, authentication: { dmarc: 'pass' } })).result, 'triage');
    assert.equal((await database().query('SELECT count(*)::int count FROM users')).rows[0].count, before + 2);
    const triage = (await database().query('SELECT * FROM mail_intake WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 1', [tenant])).rows[0];
    for (const key of ['customer', 'agent', 'manager']) await rejected(submit(sessions[key], 'review-mail', { id: triage.id, state: 'reviewed' }), 403);
    await rejected(submit(sessions.otherAdmin, 'review-mail', { id: triage.id, state: 'reviewed' }), 404);
    assert.equal(await submit(sessions.admin, 'review-mail', { id: triage.id, state: 'reviewed' }), '/intake');
    assert.equal((await deliver({ to: [process.env.RESEND_INBOUND_ADDRESS], text: 'Fresh verified customer email', subject: 'Re: mail', from: fixture.users.customer.email, files: [file] })).result, 'imported');
    const fresh = (await database().query("SELECT * FROM tickets WHERE tenant_id=$1 AND subject='Re: mail' ORDER BY created_at DESC LIMIT 1", [tenant])).rows[0];
    assert.equal(fresh.group_id, null); assert.equal((await ticketData(sessions.agent, fresh.id)).ticket.id, fresh.id); await rejected(ticketData(sessions.colleague, fresh.id), 404);
    const freshFile = (await ticketData(sessions.customer, fresh.id)).files[0];
    assert.deepEqual((await downloadFile(sessions.customer, freshFile.id)).content, file.content);
    await rejected(downloadFile(sessions.otherCustomer, freshFile.id), 404);
    for (const original of attachmentFixtures) {
      const formatTicket = (await mutate(sessions.customer, 'create-ticket', { subject: `Format ${original.filename}`, body: 'Customer file regression' })).split('/').pop();
      const customerMessage = (await ticketData(sessions.customer, formatTicket)).messages[0];
      const attachment = await uploadFile(sessions.customer, { ticket: formatTicket, message: customerMessage.id, id: randomUUID(), file: original });
      const storedFile = await downloadFile(sessions.customer, attachment);
      assert.deepEqual(storedFile.content, original.content); assert.equal(storedFile.type, original.type);
      await rejected(downloadFile(undefined, attachment), 401);
      await rejected(downloadFile(sessions.otherCustomer, attachment), 404);
      await rejected(uploadFile(sessions.customer, { ticket: formatTicket, message: customerMessage.id, id: randomUUID(), file: { ...original, type: 'application/octet-stream' } }), 415);
      // Separate staff note: customers cannot discover or download its file.
      await mutate(sessions.admin, 'note', { ticket_id: formatTicket, body: 'Private format file' });
      const privateMessage = (await ticketData(sessions.admin, formatTicket)).messages.find(message => message.private);
      const privateAttachment = await uploadFile(sessions.admin, { ticket: formatTicket, message: privateMessage.id, id: randomUUID(), file: original });
      assert.deepEqual((await downloadFile(sessions.admin, privateAttachment)).content, original.content);
      await rejected(downloadFile(sessions.customer, privateAttachment), 404);
      assert.ok(!(await ticketData(sessions.customer, formatTicket)).files.some(file => file.id === privateAttachment));
      const before = (await database().query('SELECT count(*)::int count FROM tickets')).rows[0].count;
      assert.equal((await deliver({ to: [process.env.RESEND_INBOUND_ADDRESS], files: [original], subject: `Inbound ${original.filename}` })).result, 'imported');
      assert.equal((await database().query('SELECT count(*)::int count FROM tickets')).rows[0].count, before + 1);
      const imported = (await database().query('SELECT id FROM tickets WHERE subject=$1', [`Inbound ${original.filename}`])).rows[0];
      const importedFile = (await ticketData(sessions.customer, imported.id)).files[0];
      assert.deepEqual((await downloadFile(sessions.customer, importedFile.id)).content, original.content);
      await rejected(downloadFile(sessions.otherCustomer, importedFile.id), 404);
    }
    const countTicket = (await mutate(sessions.customer, 'create-ticket', { subject: 'Attachment ticket cap', body: 'Ticket cap regression' })).split('/').pop();
    const capMessage = (await ticketData(sessions.customer, countTicket)).messages[0].id;
    // Isolated fixture: 99 originals across twenty messages, each within its cap.
    await database().query(`WITH seeded AS (
      INSERT INTO messages(id,tenant_id,ticket_id,author_id,body)
      SELECT gen_random_uuid(),$1,$2,$3,'Cap fixture' FROM generate_series(1,20) RETURNING id
    ), numbered AS (SELECT id,row_number() OVER () n FROM seeded)
    INSERT INTO attachments(id,tenant_id,ticket_id,message_id,author_id,filename,content_type,content,checksum)
      SELECT gen_random_uuid(),$1,$2,numbered.id,$3,a.filename,a.content_type,a.content,a.checksum
      FROM numbered CROSS JOIN generate_series(1,5) i CROSS JOIN attachments a
      WHERE a.id=$4 AND (numbered.n < 20 OR i < 5)`, [tenant, countTicket, fixture.users.customer.id, publicFile]);
    const lastFile = await uploadFile(sessions.customer, { ticket: countTicket, message: capMessage, id: randomUUID(), file });
    assert.deepEqual((await downloadFile(sessions.customer, lastFile)).content, file.content);
    await rejected(uploadFile(sessions.customer, { ticket: countTicket, message: capMessage, id: randomUUID(), file: attachmentFixtures[1] }), 409);
    assert.equal((await database().query('SELECT count(*)::int count FROM attachments WHERE ticket_id=$1', [countTicket])).rows[0].count, 100);
    await database().query('UPDATE users SET active=false WHERE id=$1', [fixture.users.customer.id]);
    await rejected(downloadFile(sessions.customer, publicFile), 401);
    assert.equal((await deliver({ to: [mails[0].replyTo] })).result, 'triage');
    await database().query('UPDATE users SET active=true WHERE id=$1', [fixture.users.customer.id]);
    await mutate(sessions.agent, 'reply', { ticket_id: id, body: 'Crash retry bounded' });
    const retry = (await database().query("SELECT id FROM mail_outbox WHERE ticket_id=$1 AND state='queued'", [id])).rows[0];
    await database().query("UPDATE mail_outbox SET lease_until=now()+interval '30 seconds',lease_token=$2,attempts=1,first_attempt_at=now() WHERE id=$1", [retry.id, randomUUID()]);
    assert.equal(await dispatchMail(retry.id, () => assert.fail('Active lease')), 'busy');
    await database().query("UPDATE mail_outbox SET lease_until=now()-interval '1 second' WHERE id=$1", [retry.id]);
    assert.equal(await dispatchMail(retry.id, transport), 'accepted');
    await mutate(sessions.agent, 'reply', { ticket_id: id, body: 'Old ambiguity must not resend' });
    const old = (await database().query("SELECT id FROM mail_outbox WHERE ticket_id=$1 AND state='queued'", [id])).rows[0];
    await database().query("UPDATE mail_outbox SET first_attempt_at=now()-interval '24 hours' WHERE id=$1", [old.id]);
    assert.equal(await dispatchMail(old.id, () => assert.fail('Expired provider dedupe window')), 'failed');
    await mutate(sessions.agent, 'reply', { ticket_id: id, body: 'Early delivery event' });
    const early = (await database().query("SELECT id FROM mail_outbox WHERE ticket_id=$1 AND state='queued'", [id])).rows[0];
    const earlyProvider = randomUUID(), earlyEvent = rawEvent('email.delivered', earlyProvider);
    const earlyDelay = rawEvent('email.delivery_delayed', earlyProvider);
    await receiveWebhook(earlyDelay, signEvent(earlyDelay, process.env.RESEND_WEBHOOK_SECRET));
    await receiveWebhook(earlyEvent, signEvent(earlyEvent, process.env.RESEND_WEBHOOK_SECRET));
    assert.equal(await dispatchMail(early.id, async () => ({ id: earlyProvider })), 'accepted');
    assert.equal((await database().query('SELECT state FROM mail_outbox WHERE id=$1', [early.id])).rows[0].state, 'delivered');
    await database().query("UPDATE tickets SET status='closed',resolved_at=now()-interval '40 days',closed_at=now()-interval '30 days' WHERE id=$1", [id]);
    assert.equal((await deliver({ text: 'Late authorized follow-up', from: fixture.users.customer.email, to: [mails[0].replyTo] })).result, 'imported');
    const followup = (await database().query('SELECT * FROM tickets WHERE followup_of=$1', [id])).rows[0];
    assert.equal(followup.group_id, null); assert.equal(followup.requester_id, fixture.users.customer.id);
    assert.equal((await database().query('SELECT status FROM tickets WHERE id=$1', [id])).rows[0].status, 'closed');
    await rejected(ticketData(sessions.colleague, followup.id), 404); assert.equal((await ticketData(sessions.agent, followup.id)).ticket.id, followup.id);
  } finally { process.env = saved; }
}
