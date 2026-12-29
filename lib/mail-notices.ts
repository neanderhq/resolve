import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { companyBrand } from './company.ts';
import { ticketVisibility } from './collaboration.ts';
import { transaction } from './db.ts';
import { replyAddress } from './mail-outbox.ts';
import { requestReceivedMail, singleNews, staffNoticeMail } from './mail-template.ts';
import { managedMailAvailable } from './managed-email-api.ts';
import { processManagedMail, saveManagedMail } from './managed-mail-jobs.ts';
import { validateOrigin } from './security.ts';

/** What a member of staff can switch off for themselves. */
export const noticeKinds = ['new', 'assigned', 'answered'] as const;
type NoticeKind = typeof noticeKinds[number];
const working = "u.active AND u.role IN ('admin','manager','agent')";

/** Tells the right people about one ticket. `event` keeps the same news from reaching somebody twice. */
export async function noticeStaff(client: PoolClient, tenant: string, kind: NoticeKind, ticket: string, event: string, actor: string | null = null) {
  if (!managedMailAvailable()) return;
  // The group's members, or administrators when there is no group or nobody in it.
  const team = `(EXISTS(SELECT 1 FROM group_members m WHERE m.tenant_id=t.tenant_id AND m.group_id=t.group_id AND m.user_id=u.id)
    OR (u.role='admin' AND NOT EXISTS(SELECT 1 FROM group_members m JOIN users mate ON mate.tenant_id=m.tenant_id AND mate.id=m.user_id AND mate.active WHERE m.tenant_id=t.tenant_id AND m.group_id=t.group_id)))`;
  const holder = `EXISTS(SELECT 1 FROM users holder WHERE holder.tenant_id=t.tenant_id AND holder.id=t.assignee_id AND holder.active)`;
  const wanted = kind === 'assigned' ? 'u.id=t.assignee_id' : kind === 'new' ? team : `(u.id=t.assignee_id OR (NOT ${holder} AND ${team}))`;
  // News about the same answer waiting to go out is enough: one email then covers both messages.
  const waiting = kind === 'answered' ? `AND NOT EXISTS(SELECT 1 FROM mail_notices n WHERE n.tenant_id=t.tenant_id AND n.ticket_id=t.id AND n.recipient_id=u.id AND n.kind='answered' AND n.state='queued'
    AND NOT EXISTS(SELECT 1 FROM managed_mail_jobs j WHERE j.notice_id=n.id))` : '';
  await client.query(`INSERT INTO mail_notices(id,tenant_id,kind,recipient_id,ticket_id,event_key)
    SELECT gen_random_uuid(),t.tenant_id,$3,u.id,t.id,$4 FROM tickets t JOIN users u ON u.tenant_id=t.tenant_id
    WHERE t.tenant_id=$1 AND t.id=$2 AND ${working} AND NOT $3=ANY(u.muted_mail) AND u.id IS DISTINCT FROM $5::uuid
      AND ${wanted} AND ${ticketVisibility('u.role', 'u.id', 'u.organization_id')} ${waiting}
    ON CONFLICT(tenant_id,recipient_id,kind,event_key) DO NOTHING`, [tenant, ticket, kind, event, actor]);
}

/** A ticket that came by email. After the first few of one sender in a day, one summary takes the place of all others. */
export async function noticeEmailed(client: PoolClient, tenant: string, ticket: string, requester: string) {
  if (!managedMailAvailable()) return;
  const sent = (await client.query<{ n: number }>("SELECT count(*)::int n FROM tickets WHERE tenant_id=$1 AND requester_id=$2 AND channel='email' AND created_at>now()-interval '24 hours'", [tenant, requester])).rows[0].n;
  if (sent <= singleNews) return noticeStaff(client, tenant, 'new', ticket, ticket);
  await client.query(`INSERT INTO mail_notices(id,tenant_id,kind,recipient_id,about_id,event_key)
    SELECT gen_random_uuid(),u.tenant_id,'new',u.id,$2::uuid,'many:'||$3 FROM users u WHERE u.tenant_id=$1 AND u.active AND u.role='admin' AND NOT 'new'=ANY(u.muted_mail)
      AND NOT EXISTS(SELECT 1 FROM mail_notices n WHERE n.tenant_id=$1 AND n.recipient_id=u.id AND n.about_id=$2::uuid AND n.created_at>now()-interval '24 hours')
    ON CONFLICT(tenant_id,recipient_id,kind,event_key) DO NOTHING`, [tenant, requester, ticket]);
}

/** Tells somebody about tickets given to them: one email, however many there are. */
export async function noticeAssigned(client: PoolClient, tenant: string, assignee: string | null, tickets: string[], actor: string | null = null) {
  if (!assignee || assignee === actor || !tickets.length || !managedMailAvailable()) return;
  if (tickets.length === 1) return noticeStaff(client, tenant, 'assigned', tickets[0], randomUUID(), actor);
  await client.query(`INSERT INTO mail_notices(id,tenant_id,kind,recipient_id,tickets,event_key)
    SELECT gen_random_uuid(),u.tenant_id,'assigned',u.id,$3,$4 FROM users u WHERE u.tenant_id=$1 AND u.id=$2 AND ${working} AND NOT 'assigned'=ANY(u.muted_mail)`,
  [tenant, assignee, tickets.length, randomUUID()]);
}

/** An email waits for an administrator. At most one of these goes out in an hour. */
export async function noticeCheck(client: PoolClient, tenant: string) {
  if (!managedMailAvailable()) return;
  await client.query(`INSERT INTO mail_notices(id,tenant_id,kind,recipient_id,event_key)
    SELECT gen_random_uuid(),u.tenant_id,'check',u.id,to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD-HH24') FROM users u
    WHERE u.tenant_id=$1 AND u.active AND u.role='admin' AND NOT 'new'=ANY(u.muted_mail)
    ON CONFLICT(tenant_id,recipient_id,kind,event_key) DO NOTHING`, [tenant]);
}

const confirmationsADay = 3;
/** "We got your request." The caller has checked that the sender is real and not a machine. */
export async function confirmRequest(client: PoolClient, tenant: string, ticket: string, requester: string) {
  if (!managedMailAvailable()) return;
  await client.query(`INSERT INTO mail_notices(id,tenant_id,kind,recipient_id,ticket_id,event_key)
    SELECT gen_random_uuid(),$1::uuid,'received',$3::uuid,$2::uuid,($2::uuid)::text
    WHERE (SELECT count(*) FROM mail_notices WHERE tenant_id=$1::uuid AND recipient_id=$3::uuid AND kind='received' AND created_at>now()-interval '24 hours')<$4
    ON CONFLICT(tenant_id,recipient_id,kind,event_key) DO NOTHING`, [tenant, ticket, requester, confirmationsADay]);
}

type Notice = { id: string; kind: 'received' | 'check' | NoticeKind; recipient_id: string; ticket_id: string | null; tickets: number; state: string; created_at: Date;
  email: string; active: boolean; role: string; muted_mail: string[]; number: string | null; subject: string | null; requester_id: string | null; requester: string | null; assignee_id: string | null; visible: boolean | null };
async function lockedNotice(client: PoolClient, id: string, tenant: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283201))', [tenant]);
  return (await client.query<Notice>(`SELECT n.*,u.email,u.active,u.role,u.muted_mail,t.number,t.subject,t.requester_id,t.assignee_id,r.name requester,
      (${ticketVisibility('u.role', 'u.id', 'u.organization_id')}) visible
    FROM mail_notices n JOIN users u ON u.tenant_id=n.tenant_id AND u.id=n.recipient_id
    LEFT JOIN tickets t ON t.tenant_id=n.tenant_id AND t.id=n.ticket_id LEFT JOIN users r ON r.tenant_id=n.tenant_id AND r.id=coalesce(t.requester_id,n.about_id)
    WHERE n.id=$1 AND n.tenant_id=$2 FOR UPDATE OF n`, [id, tenant])).rows[0];
}
/** Asked again right before sending: access, role or the person's own choice may have changed. */
function permitted(item: Notice) {
  if (!item.active || Date.now() - item.created_at.getTime() > 24 * 3600000) return false;
  if (item.kind === 'received') return item.role === 'customer' && item.requester_id === item.recipient_id && item.visible === true;
  if (item.role === 'customer' || item.muted_mail.includes(item.kind === 'check' ? 'new' : item.kind)) return false;
  if (item.kind === 'check' || (item.kind === 'new' && !item.ticket_id)) return item.role === 'admin';
  if (!item.ticket_id) return true;
  return item.visible === true && (item.kind !== 'assigned' || item.assignee_id === item.recipient_id);
}
export async function dispatchNotice(id: string, tenant: string) {
  const key = 'notice:' + id;
  const saved = await transaction(async client => {
    const item = await lockedNotice(client, id, tenant);
    if (!item || item.state !== 'queued') return false;
    if ((await client.query('SELECT 1 FROM managed_mail_jobs WHERE id=$1', [key])).rowCount) return true;
    if (!permitted(item)) {
      await client.query("UPDATE mail_notices SET state='suppressed' WHERE id=$1", [id]);
      return false;
    }
    validateOrigin(process.env.APP_ORIGIN || null);
    const origin = process.env.APP_ORIGIN!;
    const reply_to = item.kind === 'received' ? await replyAddress(client, tenant, item.ticket_id!, item.recipient_id) : undefined;
    const company = await companyBrand(client, tenant);
    const content = item.kind === 'received' ? requestReceivedMail(company, item.number!, Boolean(reply_to))
      : staffNoticeMail(company, item.kind, { number: item.number, subject: item.subject, requester: item.requester, tickets: item.tickets },
        origin + (item.kind === 'check' ? '/intake' : item.ticket_id ? '/tickets/' + item.ticket_id : item.kind === 'new' ? '/?queue=unassigned' : '/?queue=mine'), origin + '/settings/profile');
    await saveManagedMail(client, key, tenant, { notice: id }, { to: item.email, ...content, subject: content.subject.replace(/[\r\n]+/g, ' '), ...(reply_to ? { reply_to } : {}) });
    return true;
  });
  if (!saved) return;
  await transaction(async client => {
    const item = await lockedNotice(client, id, tenant);
    const { rows: [job] } = await client.query('SELECT recipient FROM managed_mail_jobs WHERE id=$1', [key]);
    if (job) await processManagedMail(client, key, permitted(item) && item.email === job.recipient);
  });
}
