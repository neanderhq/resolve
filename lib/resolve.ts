import { changesSince, Overtaken, unchanged } from './overtaken.ts';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { actor, admin, staff, rateLimit, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { AppError, choice, digest, email, hashPassword, password, text, uuid } from './security.ts';
import { canReopen, expectedVersion, lifecycleRules, ticketStatuses } from './lifecycle.ts';
import { mutateCompany, readLogo } from './company.ts';
import { claimFiles, fileIds } from './files.ts';
import { excerpt, messageWords, searchWords, wordQuery, type Excerpt } from './search.ts';
import { mutateTeamReplies, teamReplies } from './team-replies.ts';
import { canEmailInvites, changeRole, invite, inviteState, type InviteRow } from './people.ts';
import { dispatchManagedRecovery } from './managed-mail-jobs.ts';
import { enqueueReply } from './mail-outbox.ts';
import { noticeAssigned, noticeStaff } from './mail-notices.ts';
import { chooseNotice, markSpam, reviewMail, unmarkSpam } from './mail-review.ts';
import { scheduleStatus } from './schedule-status.ts';
import { bulkSelection, priorities, ticketTags, workspaceFilters, type WorkspaceFilters } from './workspace.ts';
import { compatibleAccess, mentionIds, ticketVisibility, writableTicket } from './collaboration.ts';
import { refreshSla, saveSlaPolicy, type PolicyRecord } from './sla.ts';
import { mutateKnowledge } from './knowledge.ts';
import { answerSatisfaction, inviteSatisfaction, ticketSatisfaction } from './satisfaction.ts';
import { mutateOperations } from './operations.ts';
import { auditEvent } from './reports.ts';
import { bindComposerBrowser, composerLogoutSnapshot, composerRecoveryTime } from './composer-logout-server.ts';

export type Ticket = { id: string; number: string; subject: string; status: string; priority: string; requester_id: string; organization_id: string | null; group_id: string | null; assignee_id: string | null; requester: string; organization: string | null; group_name: string | null; assignee: string | null; updated_at: Date; created_at: Date; version: number; resolution_details: string; resolved_at: Date | null; closed_at: Date | null; followup_of: string | null; category: string; product: string; tags: string[]; channel: string; merged_into: string | null; support_tier: string };
export type Message = { id: string; ticket_id: string; author_id: string; body: string; private: boolean; author: string; role: string; created_at: Date };
export type Contact = { id: string; name: string; email: string; role: string; organization_id: string | null; organization: string | null; active: boolean; can_invite: boolean; invite: ReturnType<typeof inviteState>; invite_expires: Date | null };
export type Named = { id: string; name: string };
type ServiceCheckSettings = { label: string; specialist_group_id: string | null; revision: string };
export const visibility = ticketVisibility('$2::text', '$3', '$4');
const ticketSelect = `SELECT t.*,u.name requester,o.name organization,g.name group_name,a.name assignee FROM tickets t
  JOIN users u ON u.tenant_id=t.tenant_id AND u.id=t.requester_id
  LEFT JOIN organizations o ON o.tenant_id=t.tenant_id AND o.id=t.organization_id
  LEFT JOIN groups g ON g.tenant_id=t.tenant_id AND g.id=t.group_id
  LEFT JOIN users a ON a.tenant_id=t.tenant_id AND a.id=t.assignee_id`;
export const scope = (user: Actor) => [user.tenant_id, user.role, user.id, user.organization_id];

function customerTicket(ticket: Ticket): Ticket {
  return { ...ticket, group_id: null, group_name: null, support_tier: '' };
}

export async function authorized(client: PoolClient, session: string | undefined, write = false) {
  if (session) await client.query(`SELECT ${write ? 'pg_advisory_xact_lock' : 'pg_advisory_xact_lock_shared'}(hashtextextended(tenant_id::text,74283201)) FROM sessions WHERE token_hash=$1`, [digest(session)]);
  return actor(client, session);
}
async function permittedGroups(client: PoolClient, user: Actor) {
  return (await client.query<Named>(`SELECT g.id,g.name FROM groups g WHERE g.tenant_id=$1 AND
    ($2::text='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.tenant_id=g.tenant_id AND gm.group_id=g.id AND gm.user_id=$3)) ORDER BY g.name`, [user.tenant_id, user.role, user.id])).rows;
}
async function permittedGroup(client: PoolClient, user: Actor, id: unknown) {
  const group = await reference(client, 'groups', user.tenant_id, id);
  if (user.role !== 'admin' && (!group || !(await permittedGroups(client, user)).some(item => item.id === group))) throw new AppError('Group not found or unavailable to your account.', 404);
  return group;
}
/** Who may pass a ticket on: administrators, the members of its group, and all staff while it has none. */
async function mayRoute(client: PoolClient, user: Actor, group: string | null) {
  staff(user);
  if (group) await permittedGroup(client, user, group);
}
async function visibleContacts(client: PoolClient, user: Actor): Promise<Contact[]> {
  const { rows } = await client.query<Omit<Contact, 'invite'> & InviteRow>(`SELECT u.id,u.name,u.email,u.role,u.active,u.organization_id,o.name organization,
    ($2::text='admin' AND u.active AND u.password_hash IS NULL) can_invite,i.* FROM users u
    LEFT JOIN organizations o ON o.id=u.organization_id AND o.tenant_id=u.tenant_id
    LEFT JOIN LATERAL (SELECT r.expires_at invite_expires,(r.used_at IS NOT NULL) invite_used,CASE WHEN j.error_code='request_conflict' THEN 'conflict' ELSE j.status END invite_mail FROM recovery_tokens r
      LEFT JOIN managed_mail_jobs j ON j.recovery_hash=r.token_hash WHERE r.tenant_id=u.tenant_id AND r.user_id=u.id AND starts_with(r.token_hash,'invitation:')
      ORDER BY r.expires_at DESC LIMIT 1) i ON $2::text='admin' AND u.active AND u.password_hash IS NULL
    WHERE u.tenant_id=$1
    AND (u.password_hash IS NOT NULL OR u.role<>'customer' OR NOT EXISTS(SELECT 1 FROM mail_blocked_senders s WHERE s.tenant_id=u.tenant_id AND s.email=u.email)) AND
    ($2::text='admin' OR u.id=$3 OR EXISTS(SELECT 1 FROM tickets t WHERE t.tenant_id=$1 AND t.requester_id=u.id AND ${visibility})
    OR EXISTS(SELECT 1 FROM group_members mine JOIN group_members theirs ON theirs.tenant_id=mine.tenant_id AND theirs.group_id=mine.group_id
      WHERE mine.tenant_id=$1 AND mine.user_id=$3 AND theirs.user_id=u.id)) ORDER BY u.name`, scope(user));
  return rows.map(({ invite_used, invite_mail, ...person }) => ({ ...person, invite: inviteState({ invite_expires: person.invite_expires, invite_used, invite_mail }) }));
}

export async function accessibleTicket(client: PoolClient, user: Actor, id: string, lock = false): Promise<Ticket> {
  const found = await client.query(`${ticketSelect} WHERE t.tenant_id=$1 AND ${visibility} AND t.id=$5 ${lock ? 'FOR UPDATE OF t' : ''}`, [...scope(user), uuid(id)]);
  if (!found.rowCount) throw new AppError('Ticket not found or unavailable to your account.', 404);
  return found.rows[0];
}
/** The ticket somebody is about to change, locked. Staff who had it open hear that it is out of reach now, and nothing about where it went. */
async function ticketToChange(client: PoolClient, user: Actor, id: string) {
  try { return await accessibleTicket(client, user, id, true); }
  catch (error) { if (user.role !== 'customer' && error instanceof AppError && error.status === 404) throw new Overtaken('', 'gone'); throw error; }
}
/** What a browser tab calls a ticket, under the same rule as opening it. It only reads, since lists may load it ahead. */
export const ticketName = (session: string | undefined, id: string) => transaction(async client => { const { number, subject } = await accessibleTicket(client, await authorized(client, session), id); return `#${number} ${subject}`; });
async function ticketStaff(client: PoolClient, user: Actor, id: string) {
  staff(user);
  const candidateVisibility = ticketVisibility('u.role', 'u.id', 'u.organization_id');
  return (await client.query<Named>(`SELECT u.id,u.name FROM users u JOIN tickets t ON t.tenant_id=u.tenant_id
    WHERE t.tenant_id=$1 AND t.id=$2 AND u.active AND u.role IN ('admin','manager','agent') AND ${candidateVisibility} ORDER BY u.name,u.id`, [user.tenant_id, id])).rows;
}
export async function collaborationData(session: string | undefined, id: string) {
  return transaction(async client => {
    const user = await authorized(client, session); staff(user);
    const ticket = await accessibleTicket(client, user, id);
    const visible = await ticketStaff(client, user, ticket.id);
    const presence = (await client.query<Named>(`SELECT u.id,u.name FROM ticket_presence p JOIN users u ON u.tenant_id=p.tenant_id AND u.id=p.user_id
      WHERE p.tenant_id=$1 AND p.ticket_id=$2 AND p.expires_at>clock_timestamp() AND u.id=ANY($3::uuid[]) AND u.id<>$4 ORDER BY u.name`, [user.tenant_id, ticket.id, visible.map(person => person.id), user.id])).rows;
    return { presence };
  });
}
/** How many of the listed notifications are new to this person. Customers have none. */
export async function unreadNotifications(client: PoolClient, user: Actor): Promise<number> {
  if (user.role === 'customer') return 0;
  return (await client.query<{ count: number }>(`SELECT count(*)::int count FROM (SELECT n.read_at FROM staff_notifications n JOIN tickets t ON t.tenant_id=n.tenant_id AND t.id=n.ticket_id
    WHERE n.tenant_id=$1 AND n.recipient_id=$3 AND ${visibility} ORDER BY n.created_at DESC,n.id LIMIT 100) listed WHERE read_at IS NULL`, scope(user))).rows[0].count;
}
export async function notificationData(session: string | undefined) {
  return transaction(async client => {
    const user = await authorized(client, session); staff(user);
    const notifications = (await client.query<{ id: string; ticket_id: string; message_id: string; subject: string; actor: string; read_at: Date | null; created_at: Date }>(`SELECT n.id,n.ticket_id,n.message_id,t.subject,u.name actor,n.read_at,n.created_at FROM staff_notifications n
      JOIN tickets t ON t.tenant_id=n.tenant_id AND t.id=n.ticket_id JOIN users u ON u.tenant_id=n.tenant_id AND u.id=n.actor_id
      WHERE n.tenant_id=$1 AND n.recipient_id=$3 AND ${visibility} ORDER BY n.created_at DESC,n.id LIMIT 100`, scope(user))).rows;
    return { user, notifications };
  });
}
/** One word of a search: in the subject, the number, the requester, or at the start of a word in a message this person may read. */
const wordFound = (at: number) => `(strpos(lower(t.subject),$${at})>0 OR t.number::text=$${at}
  OR EXISTS(SELECT 1 FROM users r WHERE r.tenant_id=t.tenant_id AND r.id=t.requester_id AND (strpos(lower(r.name),$${at})>0 OR ($2::text<>'customer' AND strpos(lower(r.email),$${at})>0)))
  OR t.id IN (SELECT coalesce(t.merged_into,t.id) FROM messages m JOIN tickets t ON t.tenant_id=m.tenant_id AND t.id=m.ticket_id
    WHERE m.tenant_id=$1 AND ($2::text<>'customer' OR NOT m.private) AND ${messageWords} @@ to_tsquery('simple',$${at + 1}) AND ${visibility}))`;
export async function workspaceData(session: string | undefined, filter: string | Record<string, unknown> = 'open', groupId = '') {
  return transaction(async client => {
    const user = await authorized(client, session);
    const requested = typeof filter === 'string' ? { queue: filter, group: groupId } : filter;
    const views = (await client.query<{ id: string; name: string; filters: WorkspaceFilters }>('SELECT id,name,filters FROM saved_views WHERE tenant_id=$1 AND user_id=$2 ORDER BY name,id', [user.tenant_id, user.id])).rows;
    const view = requested.view ? views.find(item => item.id === uuid(requested.view)) : undefined;
    if (requested.view && !view) throw new AppError('Saved view not found.', 404);
    const filters = workspaceFilters(view ? { ...view.filters, ...requested } : requested);
    const queue = filters.queue;
    if (filters.group) { staff(user); await permittedGroup(client, user, filters.group); }
    const rawPage = requested.page || '1';
    if (!/^[1-9]\d{0,6}$/.test(String(rawPage))) throw new AppError('Invalid page.');
    const words = searchWords(filters.search);
    const where = `WHERE t.tenant_id=$1 AND ${visibility} AND ($5='all' OR t.merged_into IS NULL)
      AND ($5='all' OR ($5='open' AND t.status IN ('new','open','pending_customer')) OR ($5='resolved' AND t.status IN ('resolved','closed'))
      OR ($5='mine' AND t.assignee_id=$3 AND t.status IN ('new','open','pending_customer')) OR ($5='unassigned' AND t.assignee_id IS NULL AND t.status IN ('new','open','pending_customer')))
      AND ($6::uuid IS NULL OR t.group_id=$6) AND ($7='' OR t.status=ANY(string_to_array($7,','))) AND ($8='' OR t.priority=ANY(string_to_array($8,',')))
      AND ($9='' OR ($9='none' AND t.assignee_id IS NULL) OR t.assignee_id::text=$9)
      AND ($10='' OR t.category=$10) AND ($11='' OR t.product=$11) AND t.tags @> $12::text[]
      AND ($13='' OR t.channel=$13)${filters.search ? ` AND (strpos(lower(t.subject),lower($14))>0${words.length ? ` OR (${words.map((_, index) => wordFound(15 + index * 2)).join(' AND ')})` : ''})` : ''}`;
    const values = [...scope(user), queue, filters.group || null, filters.status, filters.priority, filters.assignee, filters.category, filters.product, ticketTags(filters.tags), filters.channel, ...(filters.search ? [filters.search, ...words.flatMap(word => [word, wordQuery([word])])] : [])];
    const total = (await client.query<{ count: number }>(`SELECT count(*)::int count FROM tickets t ${where}`, values)).rows[0].count;
    const pageSize = Number(filters.page_size), pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Number(rawPage), pages);
    const ordering = { updated_desc: 't.updated_at DESC', created_desc: 't.created_at DESC', created_asc: 't.created_at ASC', priority_desc: `CASE t.priority WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'normal' THEN 2 ELSE 1 END DESC`, number_desc: 't.number DESC' }[filters.sort];
    const tickets = await client.query<Ticket>(`${ticketSelect} ${where} ORDER BY ${ordering},t.id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, pageSize, (page - 1) * pageSize]);
    // What the same search finds in all tickets, and where in the messages the words are.
    const everywhere = filters.search && queue !== 'all' ? (await client.query<{ count: number }>(`SELECT count(*)::int count FROM tickets t ${where}`, values.map((value, index) => index === 4 ? 'all' : value))).rows[0].count : total;
    const excerpts: Record<string, Excerpt> = {};
    if (words.length && tickets.rows.length) for (const { ticket, id, body } of (await client.query<{ ticket: string; id: string; body: string }>(`SELECT DISTINCT ON (coalesce(t.merged_into,t.id)) coalesce(t.merged_into,t.id) ticket,m.id,m.body FROM messages m JOIN tickets t ON t.tenant_id=m.tenant_id AND t.id=m.ticket_id
      WHERE m.tenant_id=$1 AND ($2::text<>'customer' OR NOT m.private) AND ${visibility} AND coalesce(t.merged_into,t.id)=ANY($5::uuid[]) AND ${messageWords} @@ to_tsquery('simple',$6)
      ORDER BY coalesce(t.merged_into,t.id),ts_rank(${messageWords},to_tsquery('simple',$6)) DESC,m.created_at DESC`, [...scope(user), tickets.rows.map(ticket => ticket.id), wordQuery(words)])).rows) {
      const found = excerpt(id, body, words); if (found) excerpts[ticket] = found;
    }
    const counts = await client.query(`SELECT count(*) FILTER(WHERE t.status IN ('new','open','pending_customer'))::int open,
      count(*) FILTER(WHERE t.status IN ('resolved','closed'))::int resolved,
      count(*) FILTER(WHERE t.status IN ('new','open','pending_customer') AND t.assignee_id=$3)::int mine,
      count(*) FILTER(WHERE t.status IN ('new','open','pending_customer') AND t.assignee_id IS NULL)::int unassigned
      FROM tickets t WHERE t.tenant_id=$1 AND ${visibility} AND t.merged_into IS NULL AND ($5::uuid IS NULL OR t.group_id=$5)`, [...scope(user), filters.group || null]);
    const groups = user.role !== 'customer' ? await permittedGroups(client, user) : [];
    const assignees = user.role === 'customer' ? [] : (await visibleContacts(client, user)).filter(person => person.active && person.role !== 'customer').map(person => ({ id: person.id, name: person.name }));
    const visibleTickets = user.role === 'customer' ? tickets.rows.map(customerTicket) : tickets.rows;
    // What the filters offer: only values from tickets this person may see.
    const used = (await client.query<{ category: string[]; product: string[] }>(`SELECT coalesce(array_agg(DISTINCT t.category) FILTER(WHERE t.category<>''),'{}') category,
      coalesce(array_agg(DISTINCT t.product) FILTER(WHERE t.product<>''),'{}') product FROM tickets t WHERE t.tenant_id=$1 AND ${visibility}`, scope(user))).rows[0];
    const tags = (await client.query<{ tag: string }>(`SELECT DISTINCT tag FROM tickets t CROSS JOIN unnest(t.tags) tag WHERE t.tenant_id=$1 AND ${visibility} ORDER BY tag`, scope(user))).rows.map(row => row.tag);
    return { user, used: { ...used, tags }, tickets: visibleTickets, counts: counts.rows[0] as Record<string, number>, groups, filters, views, total, everywhere, excerpts, page, pages, pageSize, assignees };
  });
}
/** What each person of the staff still holds: tickets given to them and articles they own. */
export async function workOf(client: PoolClient, tenant: string) {
  const { rows } = await client.query<{ id: string; tickets: number; articles: number }>(`SELECT u.id,(SELECT count(*)::int FROM tickets t WHERE t.tenant_id=u.tenant_id AND t.assignee_id=u.id) tickets,
    (SELECT count(*)::int FROM help_articles a WHERE a.tenant_id=u.tenant_id AND a.owner_id=u.id) articles FROM users u WHERE u.tenant_id=$1 AND u.role<>'customer'`, [tenant]);
  return Object.fromEntries(rows.map(({ id, ...work }) => [id, work]));
}
export async function directory(session: string | undefined) {
  return transaction(async client => {
    const user = await authorized(client, session); staff(user);
    const contacts = await visibleContacts(client, user);
    const organizations = await client.query<Named>(`SELECT o.id,o.name FROM organizations o WHERE o.tenant_id=$1 AND
      ($2::text='admin' OR EXISTS(SELECT 1 FROM tickets t WHERE t.tenant_id=$1 AND t.organization_id=o.id AND ${visibility})) ORDER BY o.name`, scope(user));
    const groups = await permittedGroups(client, user);
    const members = await client.query<{ group_id: string; user_id: string }>('SELECT group_id,user_id FROM group_members WHERE tenant_id=$1 AND group_id=ANY($2::uuid[])', [user.tenant_id, groups.map(group => group.id)]);
    return { user, contacts, organizations: organizations.rows, groups, members: members.rows, work: user.role === 'admin' ? await workOf(client, user.tenant_id) : {}, emailInvites: canEmailInvites() };
  });
}
export async function slaPolicyData(session: string | undefined) {
  return transaction(async client => {
    const user = await authorized(client, session); admin(user);
    const policies = (await client.query<PolicyRecord>('SELECT * FROM sla_policies WHERE tenant_id=$1 ORDER BY name,id', [user.tenant_id])).rows;
    return { user, policies, groups: await permittedGroups(client, user), schedule: await scheduleStatus(client, user.tenant_id) };
  });
}
async function serviceCheckSettings(client: PoolClient, tenant: string) {
  const { rows } = await client.query<ServiceCheckSettings>(
    'SELECT label,specialist_group_id,revision FROM service_check_settings WHERE tenant_id=$1', [tenant],
  );
  return rows[0] ?? null;
}
export async function serviceCheckManagement(session: string | undefined) {
  return transaction(async client => {
    const user = await authorized(client, session); admin(user);
    return { user, groups: await permittedGroups(client, user), settings: await serviceCheckSettings(client, user.tenant_id) };
  });
}
export async function ticketData(session: string | undefined, id: string, composerBrowser?: string | null) {
  const boundBrowser = session && composerBrowser !== undefined
    ? await transaction(client => bindComposerBrowser(client, session, composerBrowser ?? undefined))
    : undefined;
  return transaction(async client => {
    // Bind this page to the recovery generation observed before session authorization.
    const composerOpenedAt = composerBrowser !== undefined ? await composerRecoveryTime(client) : 0;
    const composerLogout = await composerLogoutSnapshot(boundBrowser, client);
    const user = await authorized(client, session), ticket = await accessibleTicket(client, user, id);
    const requesterHistory = user.role === 'customer' ? [] : (await client.query<Pick<Ticket, 'id' | 'number' | 'subject' | 'status'>>(
      `SELECT t.id,t.number,t.subject,t.status FROM tickets t
      WHERE t.tenant_id=$1 AND ${visibility} AND t.requester_id=$5 AND t.number<$6
      ORDER BY t.number DESC LIMIT 10`, [...scope(user), ticket.requester_id, ticket.number],
    )).rows;
    const sources = (await client.query<{ id: string }>(`SELECT t.id FROM tickets t WHERE t.tenant_id=$1 AND ${visibility} AND (t.id=$5 OR t.merged_into=$5)`, [...scope(user), ticket.id])).rows.map(source => source.id);
    const messages = await client.query<Message>(`SELECT m.id,m.ticket_id,m.author_id,m.body,m.private,m.created_at,u.name author,u.role FROM messages m
      JOIN users u ON u.id=m.author_id AND u.tenant_id=m.tenant_id WHERE m.tenant_id=$1 AND m.ticket_id=ANY($2::uuid[])
      AND ($3::text <> 'customer' OR NOT m.private) ORDER BY m.created_at,m.id`, [user.tenant_id, sources, user.role]);
    const mailNotes = user.role === 'customer' ? [] : (await client.query<{ message_id: string; verified: boolean; separate: boolean; shortened: boolean; maybe_files: boolean; lost_files: string[] }>(
      'SELECT message_id,verified,separate,shortened,maybe_files,lost_files FROM message_mail WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[])', [user.tenant_id, sources])).rows;
    const confirmation = user.role === 'customer' ? undefined : (await client.query<{ state: string }>(`SELECT CASE WHEN n.state='suppressed' THEN 'expired' ELSE coalesce(j.status,'unconfirmed') END state FROM mail_notices n
      LEFT JOIN managed_mail_jobs j ON j.notice_id=n.id WHERE n.tenant_id=$1 AND n.ticket_id=$2 AND n.kind='received'`, [user.tenant_id, ticket.id])).rows[0]?.state;
    const groups = user.role === 'customer' ? [] : await permittedGroups(client, user);
    const canAssign = user.role === 'admin' || (user.role !== 'customer' && (!ticket.group_id || groups.some(group => group.id === ticket.group_id)));
    let serviceCheck: { label: string; outcome: string | null; revision: string | null } | null = null;
    if (user.role !== 'customer') {
      const settings = await serviceCheckSettings(client, user.tenant_id);
      if (settings) {
        const { rows } = await client.query<{ outcome: string }>(
          'SELECT outcome FROM ticket_service_checks WHERE tenant_id=$1 AND ticket_id=$2', [user.tenant_id, ticket.id],
        );
        const revision = canAssign && settings.specialist_group_id && !ticket.merged_into && ticket.status !== 'closed' ? settings.revision : null;
        if (revision || rows[0]) serviceCheck = { label: settings.label, outcome: rows[0]?.outcome ?? null, revision };
      }
    }
    // Passing a ticket on needs the names of the other groups, and nothing else about them.
    const allGroups = !canAssign || user.role === 'customer' ? [] : (await client.query<Named>('SELECT id,name FROM groups WHERE tenant_id=$1 ORDER BY name', [user.tenant_id])).rows;
    const teams = !canAssign || user.role === 'customer' ? [] : (await client.query<Named & { group_id: string | null }>(`SELECT gm.group_id,u.id,u.name FROM group_members gm JOIN users u ON u.tenant_id=gm.tenant_id AND u.id=gm.user_id
      WHERE gm.tenant_id=$1 AND gm.group_id=ANY($2::uuid[]) AND u.active AND u.role IN ('admin','manager','agent')
      UNION ALL SELECT NULL,u.id,u.name FROM users u WHERE $3::boolean AND u.tenant_id=$1 AND u.active AND u.role IN ('admin','manager','agent') ORDER BY name`, [user.tenant_id, groups.map(group => group.id), user.role === 'admin' || !ticket.group_id])).rows;
    const keepsAccess = user.role === 'admin' || Boolean((await client.query('SELECT 1 FROM ticket_user_grants WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3', [user.tenant_id, ticket.id, user.id])).rowCount);
    const grants = user.role === 'admin' ? {
      users: (await client.query<{ id: string; name: string }>(`SELECT u.id,u.name FROM ticket_user_grants p JOIN users u ON u.tenant_id=p.tenant_id AND u.id=p.user_id WHERE p.tenant_id=$1 AND p.ticket_id=$2`, [user.tenant_id, ticket.id])).rows,
      organizations: (await client.query<Named>(`SELECT o.id,o.name FROM ticket_organization_grants p JOIN organizations o ON o.tenant_id=p.tenant_id AND o.id=p.organization_id WHERE p.tenant_id=$1 AND p.ticket_id=$2`, [user.tenant_id, ticket.id])).rows,
    } : null;
    const drafts = (await client.query<{ kind: string; body: string; version: number; base_version: number; mentions: string[] }>(`SELECT kind,body,version,base_version,CASE WHEN $4::text='customer' THEN '{}'::uuid[] ELSE mentions END mentions FROM ticket_drafts WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3 AND ($4::text<>'customer' OR kind='reply')`, [user.tenant_id, ticket.id, user.id, user.role])).rows;
    const files = (await client.query<{ id: string; message_id: string; filename: string; size: number }>(`SELECT a.id,a.message_id,a.filename,octet_length(a.content) size FROM attachments a
      JOIN messages m ON m.tenant_id=a.tenant_id AND m.ticket_id=a.ticket_id AND m.id=a.message_id
      WHERE a.tenant_id=$1 AND a.archived_at IS NULL AND a.ticket_id=ANY($2::uuid[]) AND ($3::text<>'customer' OR NOT m.private) ORDER BY a.created_at,a.id`, [user.tenant_id, sources, user.role])).rows;
    const recipients = user.role === 'customer' ? [] : (await client.query<{ id: string; name: string; email: string; kind: string }>(`SELECT u.id,u.name,u.email,CASE WHEN u.id=t.requester_id THEN 'To' ELSE 'CC' END kind
      FROM tickets t JOIN users u ON u.tenant_id=t.tenant_id WHERE t.tenant_id=$1 AND t.id=$2 AND u.active AND u.role='customer'
      AND (u.id=t.requester_id OR (EXISTS(SELECT 1 FROM ticket_cc cc WHERE cc.tenant_id=t.tenant_id AND cc.ticket_id=t.id AND cc.user_id=u.id)
        AND EXISTS(SELECT 1 FROM ticket_user_grants p WHERE p.tenant_id=t.tenant_id AND p.ticket_id=t.id AND p.user_id=u.id))) ORDER BY kind DESC,u.name`, [user.tenant_id, ticket.id])).rows;
    const deliveries = user.role === 'customer' ? [] : (await client.query<{ message_id: string; state: string; error: string | null; managed_status: string | null }>(`SELECT o.message_id,o.state,o.error,CASE WHEN j.error_code='request_conflict' THEN 'conflict' ELSE j.status END AS managed_status FROM mail_outbox o
      LEFT JOIN managed_mail_jobs j ON j.outbox_id=o.id AND j.tenant_id=o.tenant_id
      WHERE o.tenant_id=$1 AND o.ticket_id=ANY($2::uuid[]) ORDER BY o.created_at DESC`, [user.tenant_id, sources])).rows;
    const ccChoices = user.role !== 'admin' ? [] : (await client.query<Named>(`SELECT u.id,u.name FROM users u WHERE u.tenant_id=$1 AND u.role='customer' AND u.id<>$3
      AND (EXISTS(SELECT 1 FROM ticket_user_grants p WHERE p.tenant_id=u.tenant_id AND p.ticket_id=$2 AND p.user_id=u.id)
        OR EXISTS(SELECT 1 FROM ticket_cc cc WHERE cc.tenant_id=u.tenant_id AND cc.ticket_id=$2 AND cc.user_id=u.id)) ORDER BY u.name`, [user.tenant_id, ticket.id, ticket.requester_id])).rows;
    const events = user.role === 'customer' ? [] : (await client.query<{ id: string; kind: string; actor: string; created_at: Date; before_data: Record<string, unknown>; after_data: Record<string, unknown> }>(`SELECT e.id,e.kind,u.name actor,e.created_at,e.before_data,e.after_data FROM ticket_events e
      JOIN users u ON u.tenant_id=e.tenant_id AND u.id=e.actor_id WHERE e.tenant_id=$1 AND e.ticket_id=ANY($2::uuid[]) ORDER BY e.created_at,e.id`, [user.tenant_id, sources])).rows;
    await nameEvents(client, user.tenant_id, events);
    const canned = user.role === 'customer' ? [] : (await client.query<{ id: string; title: string; body: string; version: number }>('SELECT id,title,body,version FROM canned_replies WHERE tenant_id=$1 AND user_id=$2 ORDER BY title,id', [user.tenant_id, user.id])).rows;
    const shared = user.role === 'customer' ? [] : await teamReplies(client, user.tenant_id);
    const filesReach = user.role === 'customer' || Boolean((await client.query('SELECT 1 FROM users WHERE tenant_id=$1 AND id=$2 AND password_hash IS NOT NULL', [user.tenant_id, ticket.requester_id])).rowCount);
    const mentionChoices = user.role === 'customer' ? [] : await ticketStaff(client, user, ticket.id);
    const mergeChoices = !['admin', 'manager'].includes(user.role) || ticket.merged_into ? [] : (await client.query<{ id: string; number: string; subject: string; version: number }>(`SELECT t.id,t.number,t.subject,t.version FROM tickets t WHERE t.tenant_id=$1 AND ${visibility}
      AND t.id<>$5 AND t.requester_id=$6 AND t.organization_id IS NOT DISTINCT FROM $7::uuid AND t.group_id IS NOT DISTINCT FROM $8::uuid
      AND t.merged_into IS NULL ORDER BY t.updated_at DESC,t.id LIMIT 100`, [...scope(user), ticket.id, ticket.requester_id, ticket.organization_id, ticket.group_id])).rows;
    const sla = await refreshSla(client, user.tenant_id, ticket.id);
    // Stored policy snapshots also carry internal group and routing fields.
    const visibleSla = user.role === 'customer' && sla?.policy ? {
      ...sla,
      policy: {
        id: sla.policy.id,
        name: null,
        timezone: sla.policy.timezone,
        response_minutes: sla.policy.response_minutes,
        resolution_minutes: sla.policy.resolution_minutes,
      },
    } : sla;
    const automation = user.role === 'customer' ? [] : (await client.query<{ id: string; kind: string; detail: string; created_at: Date }>('SELECT id,kind,detail,created_at FROM automation_actions WHERE tenant_id=$1 AND ticket_id=$2 ORDER BY created_at,id', [user.tenant_id, ticket.id])).rows;
    const satisfaction = await ticketSatisfaction(client, user, ticket);
    return { user, ticket: user.role === 'customer' ? customerTicket(ticket) : ticket, requesterHistory, sla: visibleSla, automation, satisfaction, serviceCheck, messages: messages.rows, mailNotes, confirmation, groups, allGroups, teams, keepsAccess, canAssign, grants, drafts, recipients, deliveries, ccChoices, files, filesReach, events, canned, shared, mentionChoices, mergeChoices, composerBrowser: boundBrowser, composerGeneration: composerLogout?.generations[user.id] ?? 0, composerOpenedAt };
  });
}
/** The history names groups and people instead of showing their IDs. */
async function nameEvents(client: PoolClient, tenant: string, events: { before_data: Record<string, unknown>; after_data: Record<string, unknown> }[]) {
  const sides = events.flatMap(event => [event.before_data, event.after_data]);
  for (const [key, table] of [['group_id', 'groups'], ['assignee_id', 'users']] as const) {
    const ids = [...new Set(sides.map(side => side[key]).filter((id): id is string => typeof id === 'string'))];
    const names = new Map((ids.length ? (await client.query<Named>(`SELECT id,name FROM ${table} WHERE tenant_id=$1 AND id=ANY($2::uuid[])`, [tenant, ids])).rows : []).map(item => [item.id, item.name]));
    for (const side of sides) if (key in side) { side[key.slice(0, -3)] = side[key] === null ? null : names.get(String(side[key])) ?? 'Removed'; delete side[key]; }
  }
}
async function customer(client: PoolClient, tenant: string, id: unknown, active = true) {
  const result = await client.query(`SELECT id,organization_id FROM users WHERE tenant_id=$1 AND id=$2 AND role='customer' AND (NOT $3::boolean OR active) FOR SHARE`, [tenant, uuid(id), active]);
  if (!result.rowCount) throw new AppError('Choose an active customer in this business.');
  return result.rows[0] as { id: string; organization_id: string | null };
}
async function reference(client: PoolClient, table: 'organizations' | 'groups', tenant: string, id: unknown) {
  if (!id) return null;
  const result = await client.query(`SELECT id FROM ${table} WHERE tenant_id=$1 AND id=$2`, [tenant, uuid(id)]);
  if (!result.rowCount) throw new AppError('The selected record is not in your business.');
  return id as string;
}
async function endAccess(client: PoolClient, tenant: string, person: string) {
  await client.query('UPDATE sessions SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL', [tenant, person]);
  await client.query('UPDATE recovery_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL', [tenant, person]);
}
async function setStatus(client: PoolClient, user: Actor, ticket: Ticket, input: Record<string, unknown>) {
  const status = choice(input.status, ticketStatuses);
  if (user.role === 'customer' && !['open', 'resolved'].includes(status)) throw new AppError('Staff manage this ticket state.', 403);
  if (['resolved', 'closed'].includes(ticket.status) && ![ticket.status, 'open', 'closed'].includes(status)) throw new AppError('Reopen the conversation before choosing another active state.', 409);
  if (['resolved', 'closed'].includes(ticket.status) && status !== ticket.status && status !== 'closed' && !canReopen(ticket)) throw new AppError('The reopen window ended. Send a public reply to create a linked follow-up.', 409);
  if (status === 'closed' && (ticket.status !== 'resolved' || !ticket.resolved_at || Date.now() - ticket.resolved_at.getTime() < lifecycleRules().closeHours * 3600000)) throw new AppError(`A ticket can be closed ${lifecycleRules().closeHours} hours after it was resolved.`, 409);
  const resolution = status === 'resolved' ? text(input.resolution_details, 'Resolution details', 4000) : ticket.resolution_details;
  await client.query(`UPDATE tickets SET status=$1,resolution_details=$2,
    resolved_at=CASE WHEN $1='resolved' AND status<>'resolved' THEN now() ELSE resolved_at END,
    closed_at=CASE WHEN $1='closed' THEN now() WHEN $1 IN ('new','open','pending_customer') THEN NULL ELSE closed_at END
    WHERE tenant_id=$3 AND id=$4`, [status, resolution, user.tenant_id, ticket.id]);
  await inviteSatisfaction(client, user.tenant_id, ticket, status);
}
async function setAssignment(client: PoolClient, user: Actor, ticket: Ticket, input: Record<string, unknown>) {
  const group = await reference(client, 'groups', user.tenant_id, input.group_id), moved = group !== ticket.group_id;
  if (user.role !== 'admin') {
    await mayRoute(client, user, ticket.group_id);
    if (moved && !group) throw new AppError('Only administrators can take a ticket out of its group.', 403);
    if (moved && !(await permittedGroups(client, user)).some(item => item.id === group)) {
      if (input.assignee_id) throw new AppError('The new group decides who takes this ticket. Leave “Assigned to” empty.', 403);
      const kept = await client.query('SELECT 1 FROM ticket_user_grants WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3', [user.tenant_id, ticket.id, user.id]);
      if (!kept.rowCount && input.leaving !== 'yes') throw new AppError('You are not in that group, so you can no longer open this ticket afterwards. Reload the page and confirm that.', 409);
    }
  }
  const assignee = input.assignee_id ? uuid(input.assignee_id) : null;
  if (assignee) {
    const valid = await client.query(`SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND role IN ('admin','manager','agent') AND active
      AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM group_members WHERE tenant_id=$1 AND group_id=$3 AND user_id=$2))`, [user.tenant_id, assignee, group]);
    if (!valid.rowCount) throw new AppError('Choose active staff in the selected group, or leave the assignee empty.');
  }
  await client.query('UPDATE tickets SET group_id=$1,assignee_id=$2,priority=$3 WHERE tenant_id=$4 AND id=$5', [group, assignee, choice(input.priority, priorities), user.tenant_id, ticket.id]);
  // Merged conversations are part of this ticket, so its new group reads them too.
  if (moved) await client.query('UPDATE tickets SET group_id=$1 WHERE tenant_id=$2 AND merged_into=$3', [group, user.tenant_id, ticket.id]);
  // A ticket that reaches a group without an assignee is new for that group.
  if (group && moved && !assignee) await noticeStaff(client, user.tenant_id, 'new', ticket.id, randomUUID(), user.id);
  return assignee !== ticket.assignee_id;
}
async function recordServiceCheck(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  staff(user);
  if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
  const tenant = user.tenant_id;
  const id = uuid(input.ticket_id), submission = uuid(input.submission_id), revision = uuid(input.settings_revision);
  const outcome = choice(input.outcome, ['passed', 'failed']);
  const fingerprint = digest(JSON.stringify([id, 'service-check', outcome, revision]));

  // Only the original actor can replay this receipt, even after the move removes ticket access.
  const previous = await client.query<{ fingerprint: string; redirect: string }>(
    'SELECT fingerprint,redirect FROM ticket_submissions WHERE tenant_id=$1 AND user_id=$2 AND submission_id=$3',
    [tenant, user.id, submission],
  );
  if (previous.rows[0]) {
    if (previous.rows[0].fingerprint !== fingerprint) throw new AppError('This submission key was already used for a different action.', 409);
    return previous.rows[0].redirect;
  }

  const ticket = await ticketToChange(client, user, id);
  await mayRoute(client, user, ticket.group_id);
  writableTicket(ticket);
  if (ticket.status === 'closed') throw new AppError('Closed conversations are read-only.', 409);
  await unchanged(client, user, ticket, input.version);
  const settings = await serviceCheckSettings(client, tenant);
  if (!settings?.specialist_group_id || settings.revision !== revision) {
    throw new AppError('Service check settings changed. Reload before saving.', 409);
  }

  const progress = await client.query<{ handed_off: boolean }>(
    'SELECT handed_off FROM ticket_service_checks WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id],
  );
  const alreadyHandedOff = progress.rows[0]?.handed_off ?? false;
  const handoff = outcome === 'failed' && !alreadyHandedOff;
  const move = handoff && ticket.group_id !== settings.specialist_group_id;
  await client.query(`INSERT INTO ticket_service_checks (tenant_id,ticket_id,outcome,handed_off) VALUES($1,$2,$3,$4)
    ON CONFLICT (tenant_id,ticket_id) DO UPDATE SET outcome=EXCLUDED.outcome,handed_off=EXCLUDED.handed_off`,
  [tenant, id, outcome, alreadyHandedOff || handoff]);
  if (move) {
    await client.query('UPDATE tickets SET group_id=$1,assignee_id=NULL WHERE tenant_id=$2 AND id=$3', [settings.specialist_group_id, tenant, id]);
    await noticeStaff(client, tenant, 'new', id, id, user.id);
    await refreshSla(client, tenant, id);
  } else {
    await client.query('UPDATE tickets SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2', [tenant, id]);
  }
  if (handoff) {
    await client.query(`INSERT INTO messages (id,tenant_id,ticket_id,author_id,body,private)
      VALUES($1,$2,$3,$4,'Service check failed. Handed off to the specialist group.',true)`, [randomUUID(), tenant, id, user.id]);
  }
  const redirect = move && user.role !== 'admin' ? '/' : `/tickets/${id}`;
  await client.query('INSERT INTO ticket_submissions(tenant_id,ticket_id,user_id,submission_id,fingerprint,redirect) VALUES($1,$2,$3,$4,$5,$6)',
    [tenant, id, user.id, submission, fingerprint, redirect]);
  return redirect;
}
async function recordEvent(client: PoolClient, user: Actor, ticket: Ticket, kind: string) {
  const current = (await client.query('SELECT status,priority,group_id,assignee_id,category,product,tags,channel,support_tier,version FROM tickets WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.id])).rows[0];
  const previous = Object.fromEntries(Object.keys(current).map(key => [key, ticket[key as keyof Ticket]]));
  await client.query('INSERT INTO ticket_events(id,tenant_id,ticket_id,actor_id,kind,before_data,after_data) VALUES($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), user.tenant_id, ticket.id, user.id, kind, previous, current]);
  await refreshSla(client, user.tenant_id, ticket.id);
}
/** A link to pass on, or nothing when the invitation went out by email. */
export async function issueInvitation(session: string | undefined, input: Record<string, unknown>) {
  const authenticated = await transaction(client => actor(client, session));
  admin(authenticated);
  await rateLimit(`invite:${authenticated.tenant_id}:${uuid(input.user_id)}`, 10);
  const { tenant, path, job } = await transaction(async client => {
    const user = await authorized(client, session, true);
    return { tenant: user.tenant_id, ...await invite(client, user, uuid(input.user_id), input.by === 'email') };
  });
  if (job) await dispatchManagedRecovery(job, tenant);
  return path;
}

export async function mutate(session: string | undefined, operation: string, input: Record<string, unknown>) {
  const authenticated = await transaction(client => actor(client, session));
  await rateLimit(`${operation === 'presence' ? 'presence' : 'write'}:${authenticated.tenant_id}:${authenticated.id}`, 120);
  let logo: Buffer | null = null, invited: string | null = null;
  if (operation === 'company-logo') { admin(authenticated); logo = await readLogo(input.image); }
  const redirect = await transaction(async client => {
    const user = await authorized(client, session, true);
    if (operation.startsWith('company-')) return mutateCompany(client, user, operation, input, logo);
    if (operation === 'own-name') {
      await client.query('UPDATE users SET name=$3 WHERE tenant_id=$1 AND id=$2', [user.tenant_id, user.id, text(input.name, 'Name')]);
      return '/settings/profile';
    }
    if (operation.startsWith('ops-')) return mutateOperations(client, user, operation, input);
    if (operation.startsWith('knowledge-')) return mutateKnowledge(client, user, operation, input);
    if (operation === 'satisfaction-answer') return answerSatisfaction(client, user, input);
    if (operation === 'service-check') return recordServiceCheck(client, user, input);
    if (operation === 'service-check-settings') {
      admin(user);
      const tenant = user.tenant_id;
      const label = text(input.label, 'Field label', 80);
      const group = await reference(client, 'groups', tenant, input.specialist_group_id);
      await client.query(`INSERT INTO service_check_settings (tenant_id,label,specialist_group_id,revision) VALUES($1,$2,$3,$4)
        ON CONFLICT (tenant_id) DO UPDATE SET label=EXCLUDED.label,specialist_group_id=EXCLUDED.specialist_group_id,revision=EXCLUDED.revision`,
      [tenant, label, group, randomUUID()]);
      return '/settings/service-check';
    }
    if (operation === 'sla-policy') {
      admin(user);
      await saveSlaPolicy(client, user.tenant_id, input);
      return '/settings/sla';
    }
    if (operation === 'sla-tier') {
      admin(user);
      const ticket = await ticketToChange(client, user, uuid(input.ticket_id));
      writableTicket(ticket); await unchanged(client, user, ticket, input.version);
      await client.query('UPDATE tickets SET support_tier=$1 WHERE tenant_id=$2 AND id=$3', [text(input.support_tier ?? '', 'Tier', 80, 0), user.tenant_id, ticket.id]);
      await recordEvent(client, user, ticket, 'sla-tier');
      return `/tickets/${ticket.id}`;
    }
    if (['save-team-reply', 'delete-team-reply'].includes(operation)) return mutateTeamReplies(client, user, operation, input);
    if (['save-canned', 'delete-canned'].includes(operation)) {
      staff(user);
      if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
      const ticket = await accessibleTicket(client, user, uuid(input.ticket_id));
      writableTicket(ticket);
      if (input.id) {
        const existing = (await client.query('SELECT version FROM canned_replies WHERE tenant_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE', [user.tenant_id, user.id, uuid(input.id)])).rows[0];
        if (!existing) throw new AppError('Saved reply not found.', 404);
        expectedVersion(input.canned_version, existing.version);
        if (operation === 'delete-canned') await client.query('DELETE FROM canned_replies WHERE tenant_id=$1 AND user_id=$2 AND id=$3', [user.tenant_id, user.id, input.id]);
        else await client.query('UPDATE canned_replies SET title=$1,body=$2,version=version+1 WHERE tenant_id=$3 AND user_id=$4 AND id=$5', [text(input.title, 'Title', 100), text(input.body, 'Saved reply', 20000), user.tenant_id, user.id, input.id]);
      } else {
        if (operation === 'delete-canned') throw new AppError('Choose a saved reply.');
        const count = (await client.query('SELECT count(*)::int count FROM canned_replies WHERE tenant_id=$1 AND user_id=$2', [user.tenant_id, user.id])).rows[0].count;
        if (count >= 100) throw new AppError('Keep up to 100 personal saved replies.', 409);
        await client.query('INSERT INTO canned_replies(id,tenant_id,user_id,title,body) VALUES($1,$2,$3,$4,$5)', [randomUUID(), user.tenant_id, user.id, text(input.title, 'Title', 100), text(input.body, 'Saved reply', 20000)]);
      }
      return `/tickets/${ticket.id}`;
    }
    if (operation === 'read-notification') {
      staff(user);
      const notification = (await client.query('SELECT ticket_id FROM staff_notifications WHERE tenant_id=$1 AND recipient_id=$2 AND id=$3', [user.tenant_id, user.id, uuid(input.id)])).rows[0];
      if (!notification) throw new AppError('Notification not found.', 404);
      await accessibleTicket(client, user, notification.ticket_id);
      await client.query('UPDATE staff_notifications SET read_at=COALESCE(read_at,clock_timestamp()) WHERE tenant_id=$1 AND recipient_id=$2 AND id=$3', [user.tenant_id, user.id, input.id]);
      return '/notifications';
    }
    if (operation === 'read-all-notifications') {
      staff(user);
      // Only up to the newest one on their screen: what arrived since stays new.
      const seen = await client.query(`UPDATE staff_notifications n SET read_at=clock_timestamp() FROM staff_notifications newest,tickets t
        WHERE newest.tenant_id=$1 AND newest.recipient_id=$3 AND newest.id=$5 AND n.tenant_id=$1 AND n.recipient_id=$3 AND n.read_at IS NULL AND n.created_at<=newest.created_at
          AND t.tenant_id=n.tenant_id AND t.id=n.ticket_id AND ${visibility} RETURNING n.id`, [...scope(user), uuid(input.newest)]);
      if (!seen.rowCount && !(await client.query('SELECT 1 FROM staff_notifications WHERE tenant_id=$1 AND recipient_id=$2 AND id=$3', [user.tenant_id, user.id, input.newest])).rowCount) throw new AppError('Notification not found.', 404);
      return '/notifications';
    }
    if (operation === 'presence') {
      staff(user);
      const ticket = await accessibleTicket(client, user, uuid(input.ticket_id));
      writableTicket(ticket);
      if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
      await client.query(`INSERT INTO ticket_presence(tenant_id,ticket_id,user_id,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '60 seconds')
        ON CONFLICT(tenant_id,ticket_id,user_id) DO UPDATE SET expires_at=EXCLUDED.expires_at`, [user.tenant_id, ticket.id, user.id]);
      return `/tickets/${ticket.id}`;
    }
    if (operation === 'merge') {
      staff(user);
      if (user.role === 'agent') throw new AppError('Only administrators and group managers can merge conversations.', 403);
      if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
      const sourceId = uuid(input.ticket_id), primaryId = uuid(input.primary_id);
      if (sourceId === primaryId) throw new AppError('Choose a different primary ticket.');
      const pair: Record<string, Ticket> = {};
      for (const id of [sourceId, primaryId].sort()) pair[id] = await ticketToChange(client, user, id);
      const source = pair[sourceId], primary = pair[primaryId];
      writableTicket(source); writableTicket(primary);
      await unchanged(client, user, source, input.version);
      if (Number(input.primary_version) !== primary.version) throw new Overtaken();
      await mayRoute(client, user, source.group_id); await mayRoute(client, user, primary.group_id);
      if (source.requester_id !== primary.requester_id || source.organization_id !== primary.organization_id || source.group_id !== primary.group_id) throw new AppError('Merge requires the same requester, organization and group. Access must not widen.', 409);
      const children = (await client.query<{ id: string }>('SELECT id FROM tickets WHERE tenant_id=$1 AND merged_into=$2 ORDER BY id', [user.tenant_id, source.id])).rows;
      const family = [source];
      for (const child of children) family.push(await accessibleTicket(client, user, child.id, true));
      for (const member of family) {
        if (member.requester_id !== primary.requester_id || member.organization_id !== primary.organization_id || member.group_id !== primary.group_id) throw new AppError('A merged source has incompatible requester, organization or group access.', 409);
        await compatibleAccess(client, user.tenant_id, member.id, primary.id);
      }
      await client.query('UPDATE tickets SET merged_into=$1,merged_at=COALESCE(merged_at,clock_timestamp()),merged_by=COALESCE(merged_by,$2) WHERE tenant_id=$3 AND id=ANY($4::uuid[])', [primary.id, user.id, user.tenant_id, family.map(member => member.id)]);
      await client.query('UPDATE tickets SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2', [user.tenant_id, primary.id]);
      for (const ticket of [...family, primary]) await client.query('INSERT INTO ticket_events(id,tenant_id,ticket_id,actor_id,kind,before_data,after_data) VALUES($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), user.tenant_id, ticket.id, user.id, 'merge', { primary: ticket.merged_into }, { primary: primary.id, secondary: source.id }]);
      return `/tickets/${primary.id}`;
    }
    if (operation === 'save-view') {
      if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
      const filters = workspaceFilters(input);
      if (filters.group) { staff(user); await permittedGroup(client, user, filters.group); }
      const id = randomUUID();
      const saved = await client.query<{ id: string }>(`INSERT INTO saved_views(id,tenant_id,user_id,name,filters) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(tenant_id,user_id,name) DO UPDATE SET filters=EXCLUDED.filters RETURNING id`, [id, user.tenant_id, user.id, text(input.name, 'View name', 80), filters]);
      return `/?view=${saved.rows[0].id}`;
    }
    if (operation === 'delete-view') {
      const removed = await client.query('DELETE FROM saved_views WHERE tenant_id=$1 AND user_id=$2 AND id=$3', [user.tenant_id, user.id, uuid(input.id)]);
      if (!removed.rowCount) throw new AppError('Saved view not found.', 404);
      return '/';
    }
    if (operation === 'bulk-update') {
      staff(user);
      if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
      const selection = bulkSelection(input.tickets);
      const field = choice(input.field, ['status', 'priority', 'assignment']);
      // One ticket that cannot change stops them all. The answer names every ticket that stood in the way.
      const refusals: { number: number | null; why: AppError }[] = [];
      const attempt = async <Result>(number: () => number | null, work: () => Promise<Result>) => {
        try { return await work(); } catch (why) { if (!(why instanceof AppError)) throw why; refusals.push({ number: number(), why }); }
      };
      const refuse = () => {
        if (!refusals.length) return;
        const gone = refusals.filter(item => item.why instanceof Overtaken).length, reasons = [...new Set(refusals.filter(item => !(item.why instanceof Overtaken)).map(item => item.why.message))];
        const said = [refusals.length < selection.length ? `Nothing was changed, because ${refusals.length} of ${selection.length} tickets could not be.` : 'Nothing was changed.'];
        if (gone) said.push(`You can no longer open ${gone === 1 ? 'one' : gone} of them.`);
        throw new AppError([...said, ...reasons.map(reason => {
          const named = refusals.filter(item => item.why.message === reason), numbers = named.map(item => item.number).filter(number => number !== null).sort((a, b) => a - b);
          return (numbers.length ? numbers.map(number => `#${number}`).join(', ') + ': ' : '') + reason;
        })].join(' '), refusals[0].why.status);
      };
      const tickets: Ticket[] = [];
      for (const selected of selection) {
        let number: number | null = null;
        await attempt(() => number, async () => {
          const ticket = await ticketToChange(client, user, selected.id);
          number = Number(ticket.number);
          writableTicket(ticket);
          if (selected.version !== ticket.version) {
            if (field === 'assignment' && (input.assignee_id || null) === ticket.assignee_id) return;
            const changes = await changesSince(client, user, ticket, selected.version);
            throw new AppError(changes.length ? `${changes.map(change => change.short).join(', ')}.` : 'changed meanwhile.', 409);
          }
          tickets.push(ticket);
        });
      }
      refuse();
      const given: string[] = [];
      for (const ticket of tickets) await attempt(() => Number(ticket.number), async () => {
        if (field === 'status') await setStatus(client, user, ticket, input);
        if (field === 'priority') {
          await mayRoute(client, user, ticket.group_id);
          await client.query('UPDATE tickets SET priority=$1 WHERE tenant_id=$2 AND id=$3', [choice(input.priority, priorities), user.tenant_id, ticket.id]);
        }
        if (field === 'assignment' && await setAssignment(client, user, ticket, { ...input, group_id: ticket.group_id, priority: ticket.priority })) given.push(ticket.id);
        await recordEvent(client, user, ticket, `bulk-${field}`);
      });
      refuse();
      if (given.length) await noticeAssigned(client, user.tenant_id, input.assignee_id ? uuid(input.assignee_id) : null, given, user.id);
      return '/';
    }
    if (operation === 'review-mail') return reviewMail(client, user, input);
    if (operation === 'not-spam') return unmarkSpam(client, user, input);
    if (operation === 'mail-choice') return chooseNotice(client, user, input);
    if (operation === 'mark-spam') {
      staff(user);
      const ticket = await ticketToChange(client, user, uuid(input.ticket_id));
      await mayRoute(client, user, ticket.group_id);
      return markSpam(client, user, ticket, input.version);
    }
    if (operation === 'create-ticket') {
      const requester = user.role === 'customer' ? user : await customer(client, user.tenant_id, input.requester_id);
      if (user.role !== 'customer' && user.role !== 'admin' && !(await visibleContacts(client, user)).some(person => person.id === requester.id)) throw new AppError('Customer not found or unavailable to your account.', 404);
      const group = user.role === 'customer' ? null : await permittedGroup(client, user, input.group_id);
      const id = randomUUID(), message = randomUUID();
      const channel = choice(input.channel || 'portal', ['portal', 'phone', 'walk_up']);
      if (user.role === 'customer' && (channel !== 'portal' || input.category || input.product || input.tags)) throw new AppError('Staff manage intake channels and classification.', 403);
      await client.query(`INSERT INTO tickets(id,tenant_id,requester_id,organization_id,subject,priority,group_id,channel,category,product,tags) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [id, user.tenant_id, requester.id, requester.organization_id, text(input.subject, 'Subject', 200), choice(input.priority || 'normal', priorities), group, channel, text(input.category ?? '', 'Category', 80, 0), text(input.product ?? '', 'Product', 80, 0), ticketTags(input.tags)]);
      await client.query(`INSERT INTO messages(id,tenant_id,ticket_id,author_id,body) VALUES($1,$2,$3,$4,$5)`, [message, user.tenant_id, id, user.id, text(input.body, 'Description', 20000)]);
      await claimFiles(client, user, id, message, fileIds(input.files));
      await refreshSla(client, user.tenant_id, id);
      await noticeStaff(client, user.tenant_id, 'new', id, id, user.id);
      return `/tickets/${id}`;
    }
    if (['reply', 'note', 'status', 'assign', 'classify', 'save-draft', 'participant'].includes(operation)) {
      if (['note', 'assign', 'classify'].includes(operation)) staff(user);
      const ticket = await ticketToChange(client, user, uuid(input.ticket_id));
      if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
      if (operation === 'save-draft') {
        const kind = choice(input.kind, ['reply', 'note']);
        if (kind === 'note') staff(user);
        const body = text(input.body, 'Draft', 20000, 0);
        const mentions = mentionIds(input.mentions);
        if (mentions.length) staff(user);
        const baseVersion = input.version === undefined ? ticket.version : Number(input.version);
        if (!Number.isSafeInteger(baseVersion) || baseVersion < 1 || baseVersion > ticket.version) throw new AppError('Invalid draft conversation version.', 409);
        let saveId = '';
        const fingerprint = digest(JSON.stringify([ticket.id, kind, body, mentions, baseVersion, String(input.draft_version)]));
        if (input.draft_save_id) {
          saveId = uuid(input.draft_save_id);
          const previous = (await client.query('SELECT fingerprint FROM draft_saves WHERE tenant_id=$1 AND user_id=$2 AND save_id=$3', [user.tenant_id, user.id, saveId])).rows[0];
          if (previous) {
            if (previous.fingerprint !== fingerprint) throw new AppError('This draft save key was already used for different text.', 409);
            return `/tickets/${ticket.id}`;
          }
        }
        writableTicket(ticket);
        if (mentions.length) {
          const choices = await ticketStaff(client, user, ticket.id);
          if (mentions.some(id => !choices.some(person => person.id === id))) throw new AppError('Mentioned staff no longer have access to this ticket.', 409);
        }
        const existing = await client.query('SELECT version FROM ticket_drafts WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3 AND kind=$4 FOR UPDATE', [user.tenant_id, ticket.id, user.id, kind]);
        expectedVersion(input.draft_version, existing.rows[0]?.version ?? 0);
        await client.query(`INSERT INTO ticket_drafts(tenant_id,ticket_id,user_id,kind,body,base_version,mentions) VALUES($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT(tenant_id,ticket_id,user_id,kind) DO UPDATE SET body=EXCLUDED.body,base_version=EXCLUDED.base_version,mentions=EXCLUDED.mentions,version=ticket_drafts.version+1`, [user.tenant_id, ticket.id, user.id, kind, body, baseVersion, mentions]);
        if (saveId) await client.query('INSERT INTO draft_saves(tenant_id,ticket_id,user_id,save_id,fingerprint) VALUES($1,$2,$3,$4,$5)', [user.tenant_id, ticket.id, user.id, saveId, fingerprint]);
        return `/tickets/${ticket.id}`;
      }
      if (operation === 'participant') {
        writableTicket(ticket);
        admin(user);
        await unchanged(client, user, ticket, input.version);
        const target = await customer(client, user.tenant_id, input.user_id, input.remove !== 'yes');
        if (target.id === ticket.requester_id) throw new AppError('The requester remains the To recipient.');
        if (input.remove === 'yes') await client.query('DELETE FROM ticket_cc WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3', [user.tenant_id, ticket.id, target.id]);
        else {
          const grant = await client.query('SELECT 1 FROM ticket_user_grants WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3', [user.tenant_id, ticket.id, target.id]);
          if (!grant.rowCount) throw new AppError('CC requires an existing explicit person grant; membership or domain is not enough.', 403);
          await client.query('INSERT INTO ticket_cc(tenant_id,ticket_id,user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [user.tenant_id, ticket.id, target.id]);
        }
        await client.query('UPDATE tickets SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.id]);
        return `/tickets/${ticket.id}`;
      }
      let redirect = `/tickets/${ticket.id}`;
      let fingerprint = '', submission = '';
      if (operation === 'reply' || operation === 'note') {
        const body = text(input.body, 'Message', 20000);
        submission = uuid(input.submission_id);
        const mentions = mentionIds(input.mentions), files = fileIds(input.files);
        if (mentions.length) staff(user);
        fingerprint = digest(JSON.stringify([ticket.id, operation, body, ...(mentions.length || files.length ? [mentions] : []), ...(files.length ? [files] : [])]));
        const previous = await client.query('SELECT fingerprint,redirect FROM ticket_submissions WHERE tenant_id=$1 AND user_id=$2 AND submission_id=$3', [user.tenant_id, user.id, submission]);
        if (previous.rowCount) {
          if (previous.rows[0].fingerprint !== fingerprint) throw new AppError('This send key was already used for a different message.', 409);
          return previous.rows[0].redirect as string;
        }
      }
      writableTicket(ticket);
      // Two people who choose the same get what they chose.
      if (operation === 'assign' && String(input.version) !== String(ticket.version) && (input.group_id || null) === ticket.group_id && (input.assignee_id || null) === ticket.assignee_id && input.priority === ticket.priority) return `/tickets/${ticket.id}`;
      await unchanged(client, user, ticket, input.version);
      if (operation === 'classify') {
        await client.query('UPDATE tickets SET category=$1,product=$2,tags=$3 WHERE tenant_id=$4 AND id=$5', [text(input.category ?? '', 'Category', 80, 0), text(input.product ?? '', 'Product', 80, 0), ticketTags(input.tags), user.tenant_id, ticket.id]);
      }
      if (operation === 'reply' || operation === 'note') {
        const body = text(input.body, 'Message', 20000), message = randomUUID();
        let destination = ticket.id;
        if (operation === 'reply' && (ticket.status === 'closed' || (ticket.status === 'resolved' && !canReopen(ticket)))) {
          if (user.role !== 'customer' || user.id !== ticket.requester_id) throw new AppError('Only the requester can create a late-reply follow-up. Create an independently authorized ticket instead.', 403);
          destination = randomUUID();
          await client.query(`INSERT INTO tickets(id,tenant_id,requester_id,organization_id,subject,followup_of) VALUES($1,$2,$3,$4,$5,$6)`, [destination, user.tenant_id, user.id, user.organization_id, ticket.subject, ticket.id]);
          redirect = `/tickets/${destination}`;
        } else if (operation === 'note' && ticket.status === 'closed') throw new AppError('Closed conversations are read-only.');
        else if (operation === 'reply') await client.query(`UPDATE tickets SET status=CASE WHEN status IN ('new','pending_customer','resolved') THEN 'open' ELSE status END WHERE tenant_id=$1 AND id=$2`, [user.tenant_id, ticket.id]);
        await client.query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,private,human_response) VALUES($1,$2,$3,$4,$5,$6,$7)', [message, user.tenant_id, destination, user.id, body, operation === 'note', operation === 'reply' && user.role !== 'customer']);
        await claimFiles(client, user, destination, message, fileIds(input.files));
        await refreshSla(client, user.tenant_id, destination);
        const mentions = mentionIds(input.mentions);
        if (mentions.length) {
          const choices = await ticketStaff(client, user, destination);
          if (mentions.some(id => !choices.some(person => person.id === id))) throw new AppError('Mentioned staff no longer have access to this ticket.', 409);
          for (const id of mentions) await client.query('INSERT INTO staff_notifications(id,tenant_id,ticket_id,message_id,recipient_id,actor_id) VALUES($1,$2,$3,$4,$5,$6)', [randomUUID(), user.tenant_id, destination, message, id, user.id]);
        }
        if (operation === 'reply' && user.role !== 'customer') await enqueueReply(client, user.tenant_id, destination, message);
        if (operation === 'reply' && user.role === 'customer') await (destination === ticket.id ? noticeStaff(client, user.tenant_id, 'answered', destination, message, user.id) : noticeStaff(client, user.tenant_id, 'new', destination, destination, user.id));
        await client.query('INSERT INTO ticket_submissions(tenant_id,ticket_id,user_id,submission_id,fingerprint,redirect) VALUES($1,$2,$3,$4,$5,$6)', [user.tenant_id, ticket.id, user.id, submission, fingerprint, redirect]);
        await client.query('DELETE FROM ticket_drafts WHERE tenant_id=$1 AND ticket_id=$2 AND user_id=$3 AND kind=$4 AND body=$5 AND mentions=$6::uuid[]', [user.tenant_id, ticket.id, user.id, operation, body, mentions]);
      }
      if (operation === 'status') {
        await setStatus(client, user, ticket, input);
      }
      if (operation === 'assign') {
        if (await setAssignment(client, user, ticket, input)) await noticeAssigned(client, user.tenant_id, input.assignee_id ? uuid(input.assignee_id) : null, [ticket.id], user.id);
      }
      await client.query('UPDATE tickets SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.id]);
      if (['classify', 'status', 'assign'].includes(operation)) await recordEvent(client, user, ticket, operation);
      // Whoever passed it on to a group they are not in cannot open it any more.
      if (operation === 'assign' && !(await client.query(`SELECT 1 FROM tickets t WHERE t.tenant_id=$1 AND ${visibility} AND t.id=$5`, [...scope(user), ticket.id])).rowCount) return '/';
      return redirect;
    }
    admin(user);
    if (operation === 'ticket-grant') {
      const ticket = await ticketToChange(client, user, uuid(input.ticket_id));
      writableTicket(ticket);
      const kind = choice(input.kind, ['user', 'organization']);
      const target = uuid(input.target_id);
      const table = kind === 'user' ? 'ticket_user_grants' : 'ticket_organization_grants';
      const column = kind === 'user' ? 'user_id' : 'organization_id';
      const source = kind === 'user' ? 'users' : 'organizations';
      const found = await client.query(`SELECT id FROM ${source} WHERE tenant_id=$1 AND id=$2 ${kind === 'user' && input.remove !== 'yes' ? 'AND active' : ''}`, [user.tenant_id, target]);
      if (!found.rowCount) throw new AppError('Grant target not found in this business.', 404);
      if (input.remove === 'yes') await client.query(`DELETE FROM ${table} WHERE tenant_id=$1 AND ticket_id=$2 AND ${column}=$3`, [user.tenant_id, ticket.id, target]);
      else await client.query(`INSERT INTO ${table}(tenant_id,ticket_id,${column},granted_by) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [user.tenant_id, ticket.id, target, user.id]);
      await client.query('UPDATE tickets SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.id]);
      return `/tickets/${ticket.id}`;
    }
    if (operation === 'organization' || operation === 'group') {
      if (operation === 'group') admin(user);
      const table = operation === 'group' ? 'groups' : 'organizations';
      if (input.id) {
        const result = await client.query(`UPDATE ${table} SET name=$1 WHERE tenant_id=$2 AND id=$3`, [text(input.name, 'Name'), user.tenant_id, uuid(input.id)]);
        if (!result.rowCount) throw new AppError('Record not found.', 404);
      } else await client.query(`INSERT INTO ${table}(id,tenant_id,name) VALUES($1,$2,$3)`, [randomUUID(), user.tenant_id, text(input.name, 'Name')]);
    } else if (operation === 'contact') {
      const role = choice(input.role || 'customer', ['customer', 'agent', 'manager', 'admin']);
      if (role !== 'customer' || input.password) admin(user);
      const organization = role === 'customer' ? await reference(client, 'organizations', user.tenant_id, input.organization_id) : null;
      const hashed = input.password ? await hashPassword(password(input.password), false) : null;
      const id = randomUUID();
      await client.query(`INSERT INTO users(id,tenant_id,name,email,role,organization_id,password_hash) VALUES($1,$2,$3,$4,$5,$6,$7)`, [id, user.tenant_id, text(input.name, 'Name'), email(input.email), role, organization, hashed]);
      await auditEvent(client, user, 'person-add', id, { role });
      if (input.invite === 'yes' && !hashed) invited = (await invite(client, user, id, true)).job;
    } else if (operation === 'change-role') {
      await changeRole(client, user, input);
    } else if (operation === 'update-contact') {
      const target = await client.query('SELECT role FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [user.tenant_id, uuid(input.id)]);
      if (!target.rowCount) throw new AppError('Contact not found.', 404);
      if (target.rows[0].role !== 'customer') admin(user);
      const organization = target.rows[0].role === 'customer' ? await reference(client, 'organizations', user.tenant_id, input.organization_id) : null;
      await client.query('UPDATE users SET name=$1,organization_id=$2 WHERE tenant_id=$3 AND id=$4', [text(input.name, 'Name'), organization, user.tenant_id, input.id]);
    } else if (operation === 'deactivate-contact') {
      admin(user);
      const target = uuid(input.id);
      if (target === user.id) throw new AppError('You cannot deactivate your own account.');
      const ownsWork = await client.query(`SELECT 1 FROM users u WHERE u.tenant_id=$1 AND u.id=$2 AND u.role<>'customer' AND
        (EXISTS(SELECT 1 FROM tickets WHERE tenant_id=$1 AND assignee_id=$2) OR EXISTS(SELECT 1 FROM help_articles WHERE tenant_id=$1 AND owner_id=$2))`, [user.tenant_id, target]);
      if (ownsWork.rowCount) throw new AppError('Hand over this person’s tickets and articles first, in Settings → Departing staff, before deactivating this account.', 409);
      const updated = await client.query('UPDATE users SET active=false WHERE tenant_id=$1 AND id=$2', [user.tenant_id, target]);
      if (!updated.rowCount) throw new AppError('Contact not found.', 404);
      await endAccess(client, user.tenant_id, target);
      await auditEvent(client, user, 'account-deactivate', target);
    } else if (operation === 'activate-contact') {
      admin(user);
      const target = uuid(input.id);
      const updated = await client.query('UPDATE users SET active=true WHERE tenant_id=$1 AND id=$2 AND NOT active', [user.tenant_id, target]);
      if (!updated.rowCount) throw new AppError('This account is already active. Reload the page.', 409);
      // Only a new sign-in counts. Whatever was open or sent before stays ended.
      await endAccess(client, user.tenant_id, target);
      await auditEvent(client, user, 'account-activate', target);
    } else if (operation === 'membership') {
      admin(user);
      const group = await reference(client, 'groups', user.tenant_id, input.group_id);
      if (!group) throw new AppError('Choose a group.');
      const target = await client.query(`SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND role IN ('admin','manager','agent') AND active`, [user.tenant_id, uuid(input.user_id)]);
      if (!target.rowCount) throw new AppError('Choose active staff in your business.');
      if (input.remove === 'yes') {
        await client.query('DELETE FROM group_members WHERE tenant_id=$1 AND group_id=$2 AND user_id=$3', [user.tenant_id, group, input.user_id]);
        await client.query('UPDATE tickets SET assignee_id=NULL WHERE tenant_id=$1 AND group_id=$2 AND assignee_id=$3', [user.tenant_id, group, input.user_id]);
      } else await client.query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [user.tenant_id, group, input.user_id]);
    } else throw new AppError('Unknown action.', 404);
    return operation === 'organization' ? '/settings/organizations' : ['group', 'membership'].includes(operation) ? '/settings/groups' : '/settings/people';
  });
  if (invited) await dispatchManagedRecovery(invited, authenticated.tenant_id);
  return redirect;
}
