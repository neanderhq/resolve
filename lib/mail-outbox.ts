import type { PoolClient } from 'pg';
import { transaction } from './db.ts';
import { AppError, uuid } from './security.ts';

export async function enqueueReply(client: PoolClient, tenant: string, ticket: string, message: string) {
  await client.query(`INSERT INTO mail_outbox(id,tenant_id,ticket_id,message_id,recipient_id)
    SELECT gen_random_uuid(),t.tenant_id,t.id,$3,u.id FROM tickets t JOIN users u ON u.tenant_id=t.tenant_id
    WHERE t.tenant_id=$1 AND t.id=$2 AND u.active AND u.role='customer'
    AND (u.id=t.requester_id OR (EXISTS(SELECT 1 FROM ticket_cc cc WHERE cc.tenant_id=t.tenant_id AND cc.ticket_id=t.id AND cc.user_id=u.id)
      AND EXISTS(SELECT 1 FROM ticket_user_grants p WHERE p.tenant_id=t.tenant_id AND p.ticket_id=t.id AND p.user_id=u.id)))
    ON CONFLICT(tenant_id,message_id,recipient_id) DO NOTHING`, [tenant, ticket, message]);
}

export type MailTransport = (mail: { to: string; subject: string; text: string; idempotencyKey: string; signal: AbortSignal }) => Promise<{ id: string }>;
export async function dispatchMail(id: string, transport: MailTransport) {
  return transaction(async client => {
    const tenant = await client.query('SELECT tenant_id FROM mail_outbox WHERE id=$1', [uuid(id)]);
    if (!tenant.rowCount) throw new AppError('Mail item not found.', 404);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283201))', [tenant.rows[0].tenant_id]);
    const result = await client.query(`SELECT o.*,u.email,u.active,u.role,t.subject,t.requester_id,m.body,m.private,
      EXISTS(SELECT 1 FROM ticket_cc cc JOIN ticket_user_grants p USING(tenant_id,ticket_id,user_id)
        WHERE cc.tenant_id=o.tenant_id AND cc.ticket_id=o.ticket_id AND cc.user_id=o.recipient_id) cc_allowed
      FROM mail_outbox o JOIN tickets t ON t.tenant_id=o.tenant_id AND t.id=o.ticket_id
      JOIN messages m ON m.tenant_id=o.tenant_id AND m.id=o.message_id AND m.ticket_id=o.ticket_id
      JOIN users u ON u.tenant_id=o.tenant_id AND u.id=o.recipient_id WHERE o.id=$1 FOR UPDATE OF o`, [id]);
    const item = result.rows[0];
    if (!item || ['accepted', 'suppressed'].includes(item.state)) return item?.state;
    if (item.private || !item.active || item.role !== 'customer' || (item.requester_id !== item.recipient_id && !item.cc_allowed)) {
      await client.query("UPDATE mail_outbox SET state='suppressed',error='Recipient access revoked.' WHERE id=$1", [id]);
      return 'suppressed';
    }
    if (item.attempts >= 5) return 'failed';
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('Provider timeout')); }, 10000); });
      const accepted = await Promise.race([transport({ to: item.email, subject: `Resolve: ${item.subject}`, text: item.body, idempotencyKey: item.id, signal: controller.signal }), timeout]);
      if (!accepted.id || accepted.id.length > 500) throw new Error('Invalid acceptance');
      await client.query("UPDATE mail_outbox SET state='accepted',attempts=attempts+1,provider_id=$2,error=NULL WHERE id=$1", [id, accepted.id]);
      return 'accepted';
    } catch {
      await client.query("UPDATE mail_outbox SET state='failed',attempts=attempts+1,error='Provider did not confirm acceptance; retry uses the same delivery key.' WHERE id=$1", [id]);
      return 'failed';
    } finally { clearTimeout(timer); }
  });
}
