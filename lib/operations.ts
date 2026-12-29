import type { PoolClient } from 'pg';
import { admin, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { authorized, workOf } from './resolve.ts';
import { AppError, choice, email, text, uuid } from './security.ts';
import { noticeAssigned } from './mail-notices.ts';
import { parseImport, type ImportKind } from './csv.ts';
import { auditEvent } from './reports.ts';
import { mutateKnowledge } from './knowledge.ts';

async function importRecords(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  const kind = choice(input.kind, ['organizations', 'contacts', 'staff']) as ImportKind;
  if (typeof input.csv !== 'string') throw new AppError('CSV contents are required.');
  const rows = parseImport(kind, input.csv);
  const errors: string[] = [], seen = new Set<string>(), validated: { name: string; email?: string; role?: string; organization?: string | null }[] = [];
  for (const record of rows) {
    try {
      const name = text(record.values.name, 'Name', 200), address = kind === 'organizations' ? undefined : email(record.values.email);
      const key = (address ?? name).toLowerCase();
      if (seen.has(key)) throw new AppError('Duplicate name or email in this file.');
      seen.add(key);
      const table = kind === 'organizations' ? 'organizations' : 'users', column = kind === 'organizations' ? 'name' : 'email';
      if ((await client.query(`SELECT id FROM ${table} WHERE tenant_id=$1 AND lower(${column})=$2`, [user.tenant_id, key])).rowCount) throw new AppError('Name or email already exists in this business. No records are overwritten.');
      let organization: string | null = null;
      if (kind === 'contacts' && record.values.organization) {
        const found = (await client.query('SELECT id FROM organizations WHERE tenant_id=$1 AND name=$2', [user.tenant_id, text(record.values.organization, 'Organization', 200)])).rows;
        if (found.length !== 1) throw new AppError('Organization must exactly match an existing organization in this business.');
        organization = found[0].id;
      }
      const role = kind === 'staff' ? choice(record.values.role, ['admin', 'manager', 'agent']) : 'customer';
      validated.push({ name, email: address, role, organization });
    } catch (error) { if (!(error instanceof AppError)) throw error; errors.push(`Row ${record.row}: ${error.message}`); }
  }
  if (errors.length) throw new AppError(`Import rejected; no records saved. ${errors.slice(0, 20).join(' ')}${errors.length > 20 ? ` (${errors.length} invalid rows total.)` : ''}`);
  for (const record of validated) {
    if (kind === 'organizations') await client.query('INSERT INTO organizations(id,tenant_id,name) VALUES(gen_random_uuid(),$1,$2)', [user.tenant_id, record.name]);
    else await client.query('INSERT INTO users(id,tenant_id,name,email,role,organization_id) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5)', [user.tenant_id, record.name, record.email, record.role, record.organization]);
  }
  await auditEvent(client, user, 'csv-import', null, { kind, rows: rows.length });
}
async function depart(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  const source = uuid(input.source_id), replacement = uuid(input.replacement_id);
  if (source === user.id || source === replacement) throw new AppError('Choose a departing staff member other than yourself and a different replacement.');
  const people = (await client.query<{ id: string; role: string; active: boolean }>("SELECT id,role,active FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND role<>'customer' ORDER BY id FOR UPDATE", [user.tenant_id, [source, replacement]])).rows;
  if (people.length !== 2 || !people.find(person => person.id === source)?.active || !people.find(person => person.id === replacement)?.active) throw new AppError('Choose two active staff accounts in this business.');
  const target = people.find(person => person.id === replacement)!;
  const assigned = (await client.query<{ id: string; group_id: string | null; assignee_id: string }>('SELECT id,group_id,assignee_id FROM tickets WHERE tenant_id=$1 AND assignee_id=$2 ORDER BY id FOR UPDATE', [user.tenant_id, source])).rows;
  for (const ticket of assigned) {
    if (ticket.group_id ? !(await client.query('SELECT 1 FROM group_members WHERE tenant_id=$1 AND group_id=$2 AND user_id=$3', [user.tenant_id, ticket.group_id, replacement])).rowCount : target.role !== 'admin') throw new AppError('Replacement must belong to every assigned group; ungrouped triage requires an administrator. Nothing was changed.');
  }
  await client.query('UPDATE tickets SET assignee_id=$3 WHERE tenant_id=$1 AND assignee_id=$2', [user.tenant_id, source, replacement]);
  for (const ticket of assigned) await client.query("INSERT INTO ticket_events(id,tenant_id,ticket_id,actor_id,kind,before_data,after_data) VALUES(gen_random_uuid(),$1,$2,$3,'departing-reassignment',$4,$5)", [user.tenant_id, ticket.id, user.id, { assignee_id: source }, { assignee_id: replacement }]);
  await noticeAssigned(client, user.tenant_id, replacement, assigned.map(ticket => ticket.id), user.id);
  const articles = (await client.query<{ id: string; version: number; title: string; body: string; visibility: string; status: string; category_id: string }>('SELECT * FROM help_articles WHERE tenant_id=$1 AND owner_id=$2 ORDER BY id FOR UPDATE', [user.tenant_id, source])).rows;
  for (const article of articles) await mutateKnowledge(client, user, 'knowledge-save', { ...article, actor_id: user.id, owner_id: replacement });
  await client.query('UPDATE users SET active=false WHERE tenant_id=$1 AND id=$2', [user.tenant_id, source]);
  await client.query('UPDATE sessions SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2', [user.tenant_id, source]);
  await client.query('UPDATE recovery_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL', [user.tenant_id, source]);
  await client.query('DELETE FROM group_members WHERE tenant_id=$1 AND user_id=$2', [user.tenant_id, source]);
  await auditEvent(client, user, 'staff-departure', source, { replacement, tickets: assigned.length, articles: articles.length });
}
async function archive(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  const kind = choice(input.kind, ['ticket', 'file']), id = uuid(input.id), restore = choice(input.action, ['archive', 'restore']) === 'restore';
  const table = kind === 'ticket' ? 'tickets' : 'attachments';
  const current = (await client.query(`SELECT ${kind === 'ticket' ? '*' : 'archived_at,archive_version'} FROM ${table} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [user.tenant_id, id])).rows[0];
  if (!current) throw new AppError('Record not found.', 404);
  if (kind === 'ticket' && String(input.version) !== String(current.version)) throw new AppError('This ticket changed. Reload before archiving or restoring.', 409);
  if (kind === 'file' && String(input.expected_archived_at ?? '') !== (current.archived_at?.toISOString() ?? '')) throw new AppError('This file changed. Reload before archiving or restoring.', 409);
  if (kind === 'file' && String(input.version) !== String(current.archive_version)) throw new AppError('This file changed. Reload before archiving or restoring.', 409);
  if (restore !== Boolean(current.archived_at)) throw new AppError('This record is already in the requested state. Reload.', 409);
  if (kind === 'ticket' && current.merged_into) throw new AppError('Archive or restore the primary conversation, not a merged secondary.', 409);
  if (kind === 'ticket' && current.spam_at) throw new AppError('This ticket is in Spam. Bring it back in Email triage.', 409);
  await client.query(`UPDATE ${table} SET archived_at=${restore ? 'NULL' : 'clock_timestamp()'}${kind === 'file' ? ',archive_version=archive_version+1' : ''} WHERE tenant_id=$1 AND id=$2`, [user.tenant_id, id]);
  await auditEvent(client, user, `${kind}-${restore ? 'restore' : 'archive'}`, id, { status: current.status ?? null });
}
export async function mutateOperations(client: PoolClient, user: Actor, operation: string, input: Record<string, unknown>) {
  admin(user);
  if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
  if (operation === 'ops-import') await importRecords(client, user, input);
  else if (operation === 'ops-depart') await depart(client, user, input);
  else if (operation === 'ops-archive') await archive(client, user, input);
  else throw new AppError('Unknown operation.', 404);
  return '/settings/activity';
}
export async function operationsData(session: string | undefined, pageInput = '1') {
  if (!/^[1-9]\d{0,4}$/.test(pageInput)) throw new AppError('Invalid page.');
  return transaction(async client => {
    const user = await authorized(client, session); admin(user);
    const page = Number(pageInput), offset = (page - 1) * 25;
    const people = (await client.query<{ id: string; name: string; role: string }>("SELECT id,name,role FROM users WHERE tenant_id=$1 AND active AND role<>'customer' ORDER BY name,id", [user.tenant_id])).rows;
    const tickets = (await client.query<{ id: string; subject: string; number: string; status: string; version: number; archived_at: Date | null }>('SELECT id,subject,number,status,version,archived_at FROM tickets WHERE tenant_id=$1 AND merged_into IS NULL AND spam_at IS NULL ORDER BY number DESC LIMIT 25 OFFSET $2', [user.tenant_id, offset])).rows;
    const files = (await client.query<{ id: string; filename: string; archived_at: Date | null; archive_version: number }>('SELECT id,filename,archived_at,archive_version FROM attachments WHERE tenant_id=$1 ORDER BY created_at DESC,id LIMIT 25 OFFSET $2', [user.tenant_id, offset])).rows;
    const events = (await client.query<{ id: string; kind: string; actor_id: string; name: string; about: string | null; resource_id: string | null; detail: Record<string, unknown>; created_at: Date }>('SELECT e.*,u.name,r.name about FROM operation_events e JOIN users u ON u.tenant_id=e.tenant_id AND u.id=e.actor_id LEFT JOIN users r ON r.tenant_id=e.tenant_id AND r.id=e.resource_id WHERE e.tenant_id=$1 ORDER BY e.id DESC LIMIT 25 OFFSET $2', [user.tenant_id, offset])).rows;
    const totals = (await client.query<{ tickets: number; files: number; events: number }>(`SELECT (SELECT count(*)::int FROM tickets WHERE tenant_id=$1 AND merged_into IS NULL AND spam_at IS NULL) tickets,(SELECT count(*)::int FROM attachments WHERE tenant_id=$1) files,(SELECT count(*)::int FROM operation_events WHERE tenant_id=$1) events`, [user.tenant_id])).rows[0];
    return { user, people, work: await workOf(client, user.tenant_id), tickets, files, events, totals, page, pages: Math.max(1, Math.ceil(Math.max(totals.tickets, totals.files, totals.events) / 25)) };
  });
}
