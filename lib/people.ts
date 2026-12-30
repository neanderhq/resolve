import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { admin, INVITATION_TOKEN_PREFIX, type Actor } from './auth.ts';
import { companyBrand } from './company.ts';
import { invitationMail } from './mail-template.ts';
import { managedMailAvailable } from './managed-email-api.ts';
import { saveManagedMail } from './managed-mail-jobs.ts';
import { auditEvent } from './reports.ts';
import { AppError, choice, digest, token, uuid } from './security.ts';

export const inviteDays = 7;
export const canEmailInvites = () => Boolean(process.env.APP_ORIGIN && managedMailAvailable());

/** A one-use way in for somebody without a password. A new one ends every earlier one. The email itself leaves after the save. */
export async function invite(client: PoolClient, user: Actor, target: string, byEmail: boolean) {
  admin(user);
  const person = (await client.query<{ email: string }>('SELECT email FROM users WHERE tenant_id=$1 AND id=$2 AND active AND password_hash IS NULL FOR UPDATE', [user.tenant_id, target])).rows[0];
  if (!person) throw new AppError('Choose an active person who has not set a password.', 404);
  if (byEmail && !canEmailInvites()) throw new AppError('Email is not set up here. Create a link and send it yourself.', 503);
  const secret = token(), hash = INVITATION_TOKEN_PREFIX + digest(secret), path = `/accept#token=${secret}`;
  // Older invitations have a bare digest. Keep recovery links identifiable by their managed delivery job.
  await client.query(`UPDATE recovery_tokens AS link SET used_at=now()
    WHERE link.tenant_id=$1 AND link.user_id=$2 AND link.used_at IS NULL
      AND (starts_with(link.token_hash,$3) OR (link.token_hash ~ '^[0-9a-f]{64}$' AND NOT EXISTS (
        SELECT 1 FROM managed_mail_jobs job WHERE job.tenant_id=link.tenant_id AND job.recovery_hash=link.token_hash
      )))`, [user.tenant_id, target, INVITATION_TOKEN_PREFIX]);
  await client.query("INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+$4*interval '1 day')", [hash, user.tenant_id, target, inviteDays]);
  await auditEvent(client, user, byEmail ? 'invite-email' : 'invite-link', target);
  if (!byEmail) return { path, job: null };
  const job = 'invite-' + digest(secret), mail = invitationMail(await companyBrand(client, user.tenant_id), user.name, user.slug, process.env.APP_ORIGIN + path, inviteDays);
  await saveManagedMail(client, job, user.tenant_id, { recovery: hash }, { to: person.email, ...mail, subject: mail.subject.replace(/[\r\n]+/g, ' ') });
  return { path: null, job };
}

export type InviteRow = { invite_expires: Date | null; invite_used: boolean | null; invite_mail: string | null };
/** Where an invitation stands, for the list of people. */
export function inviteState({ invite_expires: expires, invite_used: used, invite_mail: mail }: InviteRow, now = Date.now()) {
  if (!expires) return null;
  if (mail && ['rejected', 'expired', 'conflict'].includes(mail)) return 'failed' as const;
  if (used) return null;
  if (expires.getTime() <= now) return 'over' as const;
  return !mail ? 'link' as const : mail === 'accepted' ? 'sent' as const : mail === 'uncertain' ? 'unsure' as const : 'waiting' as const;
}

/** Between agent, manager and administrator. The caller holds the workspace's write lock, so two changes never cross. */
export async function changeRole(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  admin(user);
  const role = choice(input.role, ['agent', 'manager', 'admin']), tenant = user.tenant_id;
  const person = (await client.query<{ id: string; role: string }>('SELECT id,role FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, uuid(input.id)])).rows[0];
  if (!person) throw new AppError('Person not found.', 404);
  if (person.role === 'customer') throw new AppError('A customer cannot become staff. Add the person again with a work address.', 409);
  if (input.from !== person.role) throw new AppError('Somebody else changed this role. Reload the page and look again.', 409);
  if (role === person.role) return;
  let released = 0;
  if (person.role === 'admin') {
    const others = await client.query("SELECT id FROM users WHERE tenant_id=$1 AND id<>$2 AND role='admin' AND active AND password_hash IS NOT NULL FOR UPDATE", [tenant, person.id]);
    if (!others.rowCount) throw new AppError('This is the only administrator who can sign in. Make somebody else an administrator first.', 409);
    // Tickets without a group are for administrators. Nobody keeps one that they can no longer open.
    const loose = (await client.query<{ id: string }>(`UPDATE tickets t SET assignee_id=NULL WHERE t.tenant_id=$1 AND t.assignee_id=$2 AND t.group_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM ticket_user_grants g WHERE g.tenant_id=t.tenant_id AND g.ticket_id=t.id AND g.user_id=$2) RETURNING t.id`, [tenant, person.id])).rows;
    for (const ticket of loose) await client.query("INSERT INTO ticket_events(id,tenant_id,ticket_id,actor_id,kind,before_data,after_data) VALUES($1,$2,$3,$4,'role-change',$5,$6)", [randomUUID(), tenant, ticket.id, user.id, { assignee_id: person.id }, { assignee_id: null }]);
    released = loose.length;
  }
  await client.query('UPDATE users SET role=$3 WHERE tenant_id=$1 AND id=$2', [tenant, person.id, role]);
  await auditEvent(client, user, 'role-change', person.id, { before: person.role, after: role, ...(released ? { released } : {}) });
}
