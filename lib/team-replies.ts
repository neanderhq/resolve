import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { staff, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { expectedVersion } from './lifecycle.ts';
import { authorized } from './resolve.ts';
import { AppError, text, uuid } from './security.ts';

export type TeamReply = { id: string; title: string; body: string; version: number; editor: string; editor_id: string; updated_at: Date };
/** Everybody on the staff uses them. Administrators and managers look after them. */
export const keepsReplies = (role: string) => role === 'admin' || role === 'manager';

export async function teamReplies(client: PoolClient, tenant: string) {
  return (await client.query<TeamReply>(`SELECT r.id,r.title,r.body,r.version,r.updated_at,u.id editor_id,u.name editor FROM team_replies r
    JOIN users u ON u.tenant_id=r.tenant_id AND u.id=r.updated_by WHERE r.tenant_id=$1 ORDER BY lower(r.title),r.id`, [tenant])).rows;
}
export async function teamReplyData(session: string | undefined) {
  return transaction(async client => {
    const user = await authorized(client, session); staff(user);
    return { user, replies: await teamReplies(client, user.tenant_id) };
  });
}
export async function mutateTeamReplies(client: PoolClient, user: Actor, operation: string, input: Record<string, unknown>) {
  staff(user);
  if (!keepsReplies(user.role)) throw new AppError('Administrators and managers change the team replies.', 403);
  const current = input.id ? (await client.query<{ version: number }>('SELECT version FROM team_replies WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [user.tenant_id, uuid(input.id)])).rows[0] : undefined;
  if (input.id && !current) throw new AppError('This team reply is not there any more. Reload the page.', 404);
  if (current) {
    if (String(input.reply_version) !== String(current.version)) throw new AppError('Somebody else changed this reply. Reload the page and look at the new text first.', 409);
    expectedVersion(input.reply_version, current.version);
  }
  if (operation === 'delete-team-reply') {
    if (!current) throw new AppError('Choose a team reply.');
    await client.query('DELETE FROM team_replies WHERE tenant_id=$1 AND id=$2', [user.tenant_id, input.id]);
    return '/settings/replies';
  }
  const title = text(input.title, 'Title', 100), body = text(input.body, 'Text', 20000);
  const twin = await client.query('SELECT 1 FROM team_replies WHERE tenant_id=$1 AND lower(title)=lower($2) AND id IS DISTINCT FROM $3::uuid', [user.tenant_id, title, input.id || null]);
  if (twin.rowCount) throw new AppError('There is already a team reply with this title.', 409);
  if (current) await client.query('UPDATE team_replies SET title=$3,body=$4,version=version+1,updated_by=$5,updated_at=now() WHERE tenant_id=$1 AND id=$2', [user.tenant_id, input.id, title, body, user.id]);
  else {
    if ((await client.query<{ count: number }>('SELECT count(*)::int count FROM team_replies WHERE tenant_id=$1', [user.tenant_id])).rows[0].count >= 200) throw new AppError('A team keeps up to 200 replies. Delete one you no longer need.', 409);
    await client.query('INSERT INTO team_replies(id,tenant_id,title,body,updated_by) VALUES($1,$2,$3,$4,$5)', [randomUUID(), user.tenant_id, title, body, user.id]);
  }
  return '/settings/replies';
}
