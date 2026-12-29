import type { PoolClient } from 'pg';
import { admin, staff, type Actor } from './auth.ts';
import { writableTicket } from './collaboration.ts';
import { expectedVersion } from './lifecycle.ts';
import { emailContact, openEmailTicket, storeEmail } from './mail-inbound.ts';
import { noticeKinds, noticeStaff } from './mail-notices.ts';
import { auditEvent } from './reports.ts';
import { AppError, choice, uuid } from './security.ts';
import { refreshSla } from './sla.ts';
import type { Ticket } from './resolve.ts';

async function block(client: PoolClient, user: Actor, address: string, verified: boolean) {
  const colleague = await client.query("SELECT 1 FROM users WHERE tenant_id=$1 AND email=$2 AND role<>'customer'", [user.tenant_id, address]);
  if (colleague.rowCount) throw new AppError('This is a colleague’s address, so it cannot be marked as spam.', 409);
  await client.query(`INSERT INTO mail_blocked_senders(tenant_id,email,verified,blocked_by) VALUES($1,$2,$3,$4)
    ON CONFLICT(tenant_id,email) DO UPDATE SET verified=mail_blocked_senders.verified OR EXCLUDED.verified`, [user.tenant_id, address, verified, user.id]);
}
const unblock = (client: PoolClient, user: Actor, address: string) => client.query('DELETE FROM mail_blocked_senders WHERE tenant_id=$1 AND email=$2', [user.tenant_id, address]);

/** Takes an emailed ticket out of every list and sends the sender's later email to Spam. The caller has locked the ticket and checked access. */
export async function markSpam(client: PoolClient, user: Actor, ticket: Ticket, version: unknown) {
  staff(user); writableTicket(ticket); expectedVersion(version, ticket.version);
  const mail = (await client.query<{ verified: boolean; email: string }>(`SELECT i.verified,u.email FROM message_mail i JOIN messages m ON m.tenant_id=i.tenant_id AND m.id=i.message_id
    JOIN users u ON u.tenant_id=m.tenant_id AND u.id=m.author_id WHERE i.tenant_id=$1 AND i.ticket_id=$2 AND m.author_id=$3 ORDER BY m.created_at LIMIT 1`, [user.tenant_id, ticket.id, ticket.requester_id])).rows[0];
  if (ticket.channel !== 'email' || !mail) throw new AppError('Only a ticket that came by email can be marked as spam.', 409);
  await block(client, user, mail.email, mail.verified);
  await client.query('UPDATE tickets SET archived_at=clock_timestamp(),spam_at=clock_timestamp(),spam_by=$3 WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.id, user.id]);
  await auditEvent(client, user, 'ticket-spam', ticket.id, { number: ticket.number });
  return '/';
}
export async function unmarkSpam(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  staff(user);
  const id = uuid(input.id);
  if (choice(input.kind, ['ticket', 'email']) === 'email') {
    admin(user);
    const item = (await client.query<{ sender: string }>("UPDATE mail_intake SET state='pending',reviewed_by=$3,reason='It was marked as spam before.' WHERE tenant_id=$1 AND id=$2 AND state='spam' RETURNING sender", [user.tenant_id, id, user.id])).rows[0];
    if (!item) throw new AppError('This email is no longer in Spam. Reload the page.', 404);
    await unblock(client, user, item.sender);
    return '/intake';
  }
  // The person who marked it may take it back; otherwise an administrator decides.
  const found = (await client.query<{ spam_by: string; number: string; email: string }>(`SELECT t.spam_by,t.number,u.email FROM tickets t JOIN users u ON u.tenant_id=t.tenant_id AND u.id=t.requester_id
    WHERE t.tenant_id=$1 AND t.id=$2 AND t.spam_at IS NOT NULL FOR UPDATE OF t`, [user.tenant_id, id])).rows[0];
  if (!found || (user.role !== 'admin' && found.spam_by !== user.id)) throw new AppError('This ticket is not in Spam, or only an administrator can bring it back.', 404);
  await client.query('UPDATE tickets SET archived_at=NULL,spam_at=NULL,spam_by=NULL WHERE tenant_id=$1 AND id=$2', [user.tenant_id, id]);
  await unblock(client, user, found.email);
  await auditEvent(client, user, 'ticket-not-spam', id, { number: found.number });
  return `/tickets/${id}`;
}

export type Waiting = { id: string; sender: string; subject: string; body: string; reason: string; state: string; verified: boolean; shortened: boolean; maybe_files: boolean; lost_files: string[]; ticket_id: string | null; created_at: Date; contact_id: string | null; contact_role: string | null; contact_active: boolean | null };
export async function reviewMail(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  admin(user);
  const id = uuid(input.id), state = choice(input.state, ['reviewed', 'dismissed', 'spam', 'ticket']);
  const item = (await client.query<Waiting>('SELECT * FROM mail_intake WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [user.tenant_id, id])).rows[0];
  if (!item) throw new AppError('Intake item not found.', 404);
  if (item.ticket_id) throw new AppError('This email already became a ticket. Reload the page.', 409);
  if (state === 'spam') await block(client, user, item.sender, item.verified);
  let ticket: string | null = null;
  if (state === 'ticket') {
    let requester;
    if (input.requester_id) {
      requester = (await client.query<{ id: string; organization_id: string | null }>("SELECT id,organization_id FROM users WHERE tenant_id=$1 AND id=$2 AND role='customer' AND active FOR SHARE", [user.tenant_id, uuid(input.requester_id)])).rows[0];
      if (!requester) throw new AppError('Choose an active customer in this business.');
    } else {
      if ((await client.query('SELECT 1 FROM users WHERE tenant_id=$1 AND email=$2', [user.tenant_id, item.sender])).rowCount) throw new AppError('Choose the customer this ticket is for.');
      requester = await emailContact(client, user.tenant_id, item.sender);
    }
    ticket = await openEmailTicket(client, user.tenant_id, requester, item.subject);
    await storeEmail(client, user.tenant_id, ticket, requester.id, item.body, [], item);
    await refreshSla(client, user.tenant_id, ticket);
    await noticeStaff(client, user.tenant_id, 'new', ticket, ticket, user.id);
  }
  await client.query('UPDATE mail_intake SET state=$3,reviewed_by=$4,ticket_id=$5 WHERE tenant_id=$1 AND id=$2', [user.tenant_id, id, state, user.id, ticket]);
  return ticket ? `/tickets/${ticket}` : '/intake';
}

export async function mailReviewData(client: PoolClient, user: Actor) {
  admin(user);
  const items = (await client.query<Waiting>(`SELECT i.*,u.id contact_id,u.role contact_role,u.active contact_active FROM mail_intake i LEFT JOIN users u ON u.tenant_id=i.tenant_id AND u.email=i.sender
    WHERE i.tenant_id=$1 ORDER BY (i.state='pending') DESC,i.created_at DESC LIMIT 200`, [user.tenant_id])).rows;
  const spam = (await client.query<{ id: string; number: string; subject: string; sender: string; body: string; spam_at: Date; marked_by: string }>(`SELECT t.id,t.number,t.subject,u.email sender,t.spam_at,b.name marked_by,
      coalesce((SELECT m.body FROM messages m WHERE m.tenant_id=t.tenant_id AND m.ticket_id=t.id AND NOT m.private ORDER BY m.created_at,m.id LIMIT 1),'') body
    FROM tickets t JOIN users u ON u.tenant_id=t.tenant_id AND u.id=t.requester_id JOIN users b ON b.tenant_id=t.tenant_id AND b.id=t.spam_by
    WHERE t.tenant_id=$1 AND t.spam_at IS NOT NULL ORDER BY t.spam_at DESC LIMIT 200`, [user.tenant_id])).rows;
  const customers = (await client.query<{ id: string; name: string; email: string }>("SELECT id,name,email FROM users WHERE tenant_id=$1 AND role='customer' AND active ORDER BY name,id", [user.tenant_id])).rows;
  return { items, spam, customers };
}

export async function chooseNotice(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  staff(user);
  const kind = choice(input.kind, noticeKinds), on = choice(input.on, ['yes', 'no']) === 'yes';
  await client.query(`UPDATE users SET muted_mail=CASE WHEN $4::boolean THEN array_remove(muted_mail,$3) ELSE array_append(array_remove(muted_mail,$3),$3) END WHERE tenant_id=$1 AND id=$2`, [user.tenant_id, user.id, kind, on]);
  return '/settings/profile';
}
export async function noticeChoices(client: PoolClient, user: Actor) {
  return (await client.query<{ muted_mail: string[] }>('SELECT muted_mail FROM users WHERE tenant_id=$1 AND id=$2', [user.tenant_id, user.id])).rows[0].muted_mail;
}
