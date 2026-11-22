import { randomUUID } from 'node:crypto';
import { mutate as submit, workspaceData } from '../lib/resolve.ts';
import { database } from '../lib/db.ts';

export async function mutate(session, operation, input) {
  if (['reply', 'note', 'status', 'assign'].includes(operation)) {
    const { user } = await workspaceData(session);
    const result = /^[a-f0-9-]{36}$/i.test(input.ticket_id || '') ? await database().query('SELECT version FROM tickets WHERE tenant_id=$1 AND id=$2', [user.tenant_id, input.ticket_id]) : { rows: [] };
    input = { actor_id: user.id, version: result.rows[0]?.version ?? 0, submission_id: randomUUID(), resolution_details: 'Synthetic verified resolution.', ...input };
  }
  return submit(session, operation, input);
}
