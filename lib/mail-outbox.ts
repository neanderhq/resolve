import { randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { companyBrand, type Brand } from './company.ts';
import { ticketVisibility } from './collaboration.ts';
import { transaction } from './db.ts';
import { AppError, email, uuid, validateOrigin } from './security.ts';
import { type ProviderMail, configuredSender, sendProviderMail } from './mail-provider.ts';
import { ticketReplyMail } from './mail-template.ts';
import { managedMailAvailable } from './managed-email-api.ts';
import { processManagedMail, saveManagedMail } from './managed-mail-jobs.ts';
import { reconcileDelivery } from './mail-events.ts';

export async function enqueueReply(client: PoolClient, tenant: string, ticket: string, message: string) {
  await client.query(`INSERT INTO mail_outbox(id,tenant_id,ticket_id,message_id,recipient_id,managed)
    SELECT gen_random_uuid(),t.tenant_id,t.id,$3,u.id,$4 FROM tickets t JOIN users u ON u.tenant_id=t.tenant_id
    WHERE t.tenant_id=$1 AND t.id=$2 AND u.active AND u.role='customer'
    AND (u.id=t.requester_id OR (EXISTS(SELECT 1 FROM ticket_cc cc WHERE cc.tenant_id=t.tenant_id AND cc.ticket_id=t.id AND cc.user_id=u.id)
      AND EXISTS(SELECT 1 FROM ticket_user_grants p WHERE p.tenant_id=t.tenant_id AND p.ticket_id=t.id AND p.user_id=u.id)))
    ON CONFLICT(tenant_id,message_id,recipient_id) DO NOTHING`, [tenant, ticket, message, managedMailAvailable()]);
}

export type MailTransport = (mail: ProviderMail) => Promise<{ id: string }>;
const terminal = ['accepted', 'suppressed', 'delivered', 'bounced', 'complained'];
async function lockedItem(client: PoolClient, id: string) {
    const tenant = await client.query('SELECT tenant_id FROM mail_outbox WHERE id=$1', [uuid(id)]);
    if (!tenant.rowCount) throw new AppError('Mail item not found.', 404);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283201))', [tenant.rows[0].tenant_id]);
    const result = await client.query(`SELECT o.*,u.email,u.active,u.role,t.subject,t.requester_id,m.body,m.private,
      (${ticketVisibility('u.role', 'u.id', 'u.organization_id')}) ticket_visible,
      EXISTS(SELECT 1 FROM ticket_cc cc JOIN ticket_user_grants p USING(tenant_id,ticket_id,user_id)
        WHERE cc.tenant_id=o.tenant_id AND cc.ticket_id=o.ticket_id AND cc.user_id=o.recipient_id) cc_allowed,
      (t.merged_into IS NULL OR EXISTS(
        SELECT 1 FROM tickets primary_ticket
        WHERE primary_ticket.tenant_id=t.tenant_id AND primary_ticket.id=t.merged_into
        AND primary_ticket.merged_into IS NULL
        AND (primary_ticket.requester_id=o.recipient_id OR EXISTS(
          SELECT 1 FROM ticket_cc cc JOIN ticket_user_grants p USING(tenant_id,ticket_id,user_id)
          WHERE cc.tenant_id=primary_ticket.tenant_id AND cc.ticket_id=primary_ticket.id AND cc.user_id=o.recipient_id
        ))
      )) primary_mail_allowed
      FROM mail_outbox o JOIN tickets t ON t.tenant_id=o.tenant_id AND t.id=o.ticket_id
      JOIN messages m ON m.tenant_id=o.tenant_id AND m.id=o.message_id AND m.ticket_id=o.ticket_id
      JOIN users u ON u.tenant_id=o.tenant_id AND u.id=o.recipient_id WHERE o.id=$1 FOR UPDATE OF o`, [id]);
    return result.rows[0];
}
function allowed(item: Record<string, unknown>) {
  return item.ticket_visible === true && item.primary_mail_allowed === true && !item.private && item.active === true && item.role === 'customer'
    && (item.requester_id === item.recipient_id || item.cc_allowed === true);
}
async function replyContent(client: PoolClient, item: { tenant_id: string; ticket_id: string; message_id: string; subject: string; body: string }, company: Brand, signedUp: boolean, answerable: boolean) {
  validateOrigin(process.env.APP_ORIGIN || null);
  const files = await client.query(`SELECT a.id,a.filename FROM attachments a JOIN messages m
    ON m.tenant_id=a.tenant_id AND m.ticket_id=a.ticket_id AND m.id=a.message_id
    WHERE a.tenant_id=$1 AND a.ticket_id=$2 AND a.message_id=$3 AND a.archived_at IS NULL AND NOT m.private ORDER BY a.id`, [item.tenant_id, item.ticket_id, item.message_id]);
  const links = files.rows.map(file => ({ name: file.filename, url: process.env.APP_ORIGIN + '/api/files/' + file.id }));
  return ticketReplyMail(company, item.subject, item.body, process.env.APP_ORIGIN + '/tickets/' + item.ticket_id, links, signedUp, answerable);
}

/** The address that brings one person's answer back to one ticket. */
export async function replyAddress(client: PoolClient, tenant: string, ticket: string, recipient: string) {
  const address = process.env.NEANDER_EMAIL_INBOUND_ADDRESS;
  if (!address) return undefined;
  const [local,domain] = email(address).split('@');
  if (local.length + 25 > 64 || local.includes('+')) throw new AppError('Managed inbox address is invalid.',503);
  const { rows:[route] } = await client.query(`INSERT INTO mail_reply_routes(token,tenant_id,ticket_id,recipient_id,managed_alias) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(tenant_id,ticket_id,recipient_id) DO UPDATE SET managed_alias=COALESCE(mail_reply_routes.managed_alias,EXCLUDED.managed_alias)
    RETURNING managed_alias`, [randomBytes(24).toString('hex'),tenant,ticket,recipient,randomBytes(12).toString('hex')]);
  return local+'+'+route.managed_alias+'@'+domain;
}

export async function dispatchManagedReply(id: string, tenant: string) {
  const key = 'reply:'+id;
  const saved = await transaction(async client => {
    const item = await lockedItem(client,id);
    if (!item.managed || item.tenant_id !== tenant || item.state !== 'queued') return false;
    if ((await client.query('SELECT 1 FROM managed_mail_jobs WHERE id=$1',[key])).rowCount) return true;
    if (!allowed(item)) {
      await client.query("UPDATE mail_outbox SET state='suppressed',error='Recipient access or address changed.' WHERE id=$1",[id]);
      return false;
    }
    const reply_to = await replyAddress(client,tenant,item.ticket_id,item.recipient_id);
    const { rows:[person] } = await client.query('SELECT password_hash IS NOT NULL AS signed_up FROM users WHERE tenant_id=$1 AND id=$2',[tenant,item.recipient_id]);
    const content = await replyContent(client,item,await companyBrand(client,tenant),person.signed_up,Boolean(reply_to));
    const subject = content.subject.replace(/[\r\n]+/g, ' ');
    await saveManagedMail(client,key,tenant,{outbox:id},{to:item.email,...content,subject,...(reply_to ? {reply_to} : {})});
    return true;
  });
  if (!saved) return;
  await transaction(async client => {
    const item = await lockedItem(client,id);
    const { rows:[job] } = await client.query('SELECT recipient FROM managed_mail_jobs WHERE id=$1',[key]);
    if (job) await processManagedMail(client,key,allowed(item) && item.email===job.recipient);
  });
}
export async function dispatchMail(id: string, transport: MailTransport = sendProviderMail) {
  const lease = randomUUID();
  const claim = await transaction(async client => {
    const item = await lockedItem(client, id);
    if (item.managed) return 'managed';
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
      const domain = process.env.RESEND_RECEIVING_DOMAIN;
      if (domain && !/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) throw new AppError('Receiving domain is invalid.', 503);
      // This worker's database role sees neither company settings nor passwords, so its emails carry the app's own name.
      const content = await replyContent(client,item,{ name: 'Neander Customer Help Desk', logo: null },true,Boolean(domain));
      const route = await client.query(`INSERT INTO mail_reply_routes(token,tenant_id,ticket_id,recipient_id) VALUES($1,$2,$3,$4)
        ON CONFLICT(tenant_id,ticket_id,recipient_id) DO UPDATE SET ticket_id=EXCLUDED.ticket_id RETURNING token`, [randomBytes(24).toString('hex'), item.tenant_id, item.ticket_id, item.recipient_id]);
      payload = { to: item.email, ...content, ...(process.env.EMAIL_FROM ? { from: configuredSender() } : {}),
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
