import { randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { transaction } from './db.ts';
import { AppError, uuid, validateOrigin } from './security.ts';
import { type ProviderMail, configuredSender, sendProviderMail } from './mail-provider.ts';
import { reconcileDelivery } from './mail-events.ts';

export async function enqueueReply(client: PoolClient, tenant: string, ticket: string, message: string) {
  await client.query(`INSERT INTO mail_outbox(id,tenant_id,ticket_id,message_id,recipient_id)
    SELECT gen_random_uuid(),t.tenant_id,t.id,$3,u.id FROM tickets t JOIN users u ON u.tenant_id=t.tenant_id
    WHERE t.tenant_id=$1 AND t.id=$2 AND u.active AND u.role='customer'
    AND (u.id=t.requester_id OR (EXISTS(SELECT 1 FROM ticket_cc cc WHERE cc.tenant_id=t.tenant_id AND cc.ticket_id=t.id AND cc.user_id=u.id)
      AND EXISTS(SELECT 1 FROM ticket_user_grants p WHERE p.tenant_id=t.tenant_id AND p.ticket_id=t.id AND p.user_id=u.id)))
    ON CONFLICT(tenant_id,message_id,recipient_id) DO NOTHING`, [tenant, ticket, message]);
}

export type MailTransport = (mail: ProviderMail) => Promise<{ id: string }>;
const terminal = ['accepted', 'suppressed', 'delivered', 'bounced', 'complained'];
async function lockedItem(client: PoolClient, id: string) {
    const tenant = await client.query('SELECT tenant_id FROM mail_outbox WHERE id=$1', [uuid(id)]);
    if (!tenant.rowCount) throw new AppError('Mail item not found.', 404);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283201))', [tenant.rows[0].tenant_id]);
    const result = await client.query(`SELECT o.*,u.email,u.active,u.role,t.subject,t.requester_id,m.body,m.private,t.archived_at,
      EXISTS(SELECT 1 FROM tickets parent WHERE parent.tenant_id=t.tenant_id AND parent.id=t.merged_into AND parent.archived_at IS NOT NULL) parent_archived,
      EXISTS(SELECT 1 FROM ticket_cc cc JOIN ticket_user_grants p USING(tenant_id,ticket_id,user_id)
        WHERE cc.tenant_id=o.tenant_id AND cc.ticket_id=o.ticket_id AND cc.user_id=o.recipient_id) cc_allowed
      FROM mail_outbox o JOIN tickets t ON t.tenant_id=o.tenant_id AND t.id=o.ticket_id
      JOIN messages m ON m.tenant_id=o.tenant_id AND m.id=o.message_id AND m.ticket_id=o.ticket_id
      JOIN users u ON u.tenant_id=o.tenant_id AND u.id=o.recipient_id WHERE o.id=$1 FOR UPDATE OF o`, [id]);
    return result.rows[0];
}
function allowed(item: Record<string, unknown>) {
  return !item.archived_at && !item.parent_archived && !item.private && item.active && item.role === 'customer' && (item.requester_id === item.recipient_id || item.cc_allowed);
}
export async function dispatchMail(id: string, transport: MailTransport = sendProviderMail) {
  const lease = randomUUID();
  const claim = await transaction(async client => {
    const item = await lockedItem(client, id);
    if (terminal.includes(item.state)) return item.state as string;
    if (item.lease_until && item.lease_until.getTime() > Date.now()) return 'busy';
    if (!allowed(item) || (item.payload && item.payload.to !== item.email)) {
      await client.query("UPDATE mail_outbox SET state='suppressed',error='Recipient access or address changed.' WHERE id=$1", [id]);
      return 'suppressed';
    }
    if (item.attempts >= 5 || (item.first_attempt_at && Date.now() - item.first_attempt_at.getTime() >= 23 * 3600000)) {
      await client.query("UPDATE mail_outbox SET state='failed',error='Retry budget or safe provider idempotency window exhausted. Operator review required.' WHERE id=$1", [id]);
      return 'failed';
    }
    let payload = item.payload;
    if (!payload) {
      validateOrigin(process.env.APP_ORIGIN || null);
      const files = await client.query(`SELECT a.id,a.filename FROM attachments a JOIN messages m
        ON m.tenant_id=a.tenant_id AND m.ticket_id=a.ticket_id AND m.id=a.message_id
        WHERE a.tenant_id=$1 AND a.ticket_id=$2 AND a.message_id=$3 AND a.archived_at IS NULL AND NOT m.private ORDER BY a.id`, [item.tenant_id, item.ticket_id, item.message_id]);
      const links = files.rows.map(file => `${file.filename}: ${process.env.APP_ORIGIN}/api/files/${file.id}`);
      const body = `${item.body}\n\nFiles and conversation (sign in required): ${process.env.APP_ORIGIN}/tickets/${item.ticket_id}${links.length ? '\n' + links.join('\n') : ''}`;
      const domain = process.env.RESEND_RECEIVING_DOMAIN;
      if (domain && !/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) throw new AppError('Receiving domain is invalid.', 503);
      const route = await client.query(`INSERT INTO mail_reply_routes(token,tenant_id,ticket_id,recipient_id) VALUES($1,$2,$3,$4)
        ON CONFLICT(tenant_id,ticket_id,recipient_id) DO UPDATE SET ticket_id=EXCLUDED.ticket_id RETURNING token`, [randomBytes(24).toString('hex'), item.tenant_id, item.ticket_id, item.recipient_id]);
      payload = { to: item.email, subject: `Resolve: ${item.subject}`, text: body, ...(process.env.EMAIL_FROM ? { from: configuredSender() } : {}),
        ...(domain ? { replyTo: `reply+${route.rows[0].token}@${domain}` } : {}) };
    }
    await client.query(`UPDATE mail_outbox SET lease_token=$2,lease_until=now()+interval '30 seconds',attempts=attempts+1,
      first_attempt_at=COALESCE(first_attempt_at,now()),payload=$3 WHERE id=$1`, [id, lease, payload]);
    return null;
  });
  if (claim) return claim;
  return transaction(async client => {
    const item = await lockedItem(client, id);
    if (item.lease_token !== lease || terminal.includes(item.state)) return item.state;
    if (!allowed(item) || item.payload.to !== item.email) {
      await client.query("UPDATE mail_outbox SET state='suppressed',lease_until=NULL,error='Recipient access or address changed.' WHERE id=$1", [id]);
      return 'suppressed';
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('Provider timeout')); }, 10000); });
      const accepted = await Promise.race([transport({ ...item.payload, idempotencyKey: id, signal: controller.signal }), timeout]);
      if (typeof accepted.id !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(accepted.id)) throw new Error('Invalid acceptance');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283203))', [accepted.id]);
      await client.query("UPDATE mail_outbox SET state='accepted',provider_id=$2,error=NULL,lease_until=NULL WHERE id=$1", [id, accepted.id]);
      await reconcileDelivery(client, accepted.id);
      return 'accepted';
    } catch {
      await client.query("UPDATE mail_outbox SET state='failed',lease_until=NULL,error='Provider did not confirm acceptance; retry uses the same delivery key.' WHERE id=$1", [id]);
      return 'failed';
    } finally { clearTimeout(timer); }
  });
}
