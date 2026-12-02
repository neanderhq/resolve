import { database, transaction } from './db.ts';
import { managedInboxPage, managedMailAvailable } from './managed-email-api.ts';
import { receiveManagedText } from './mail-inbound.ts';
import { dispatchManagedRecovery } from './managed-mail-jobs.ts';
import { dispatchManagedReply } from './mail-outbox.ts';
import { email } from './security.ts';

export async function pollManagedInbox(tenant: string) {
  if (!process.env.NEANDER_EMAIL_INBOUND_ADDRESS) return;
  const address=email(process.env.NEANDER_EMAIL_INBOUND_ADDRESS);
  await transaction(async client=>{
    const {rows:[lock]}=await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,74283204)) AS mine',[tenant]);
    if (!lock.mine) return;
    const {rows:[position]}=await client.query('SELECT cursor FROM managed_mail_inbox_cursor WHERE tenant_id=$1',[tenant]);
    const cursor=position?.cursor ?? null;
    const page=await managedInboxPage(cursor);
    if (cursor && page.cursor===cursor) throw new Error('Managed inbox cursor did not advance.');
    for (const message of page.messages) await receiveManagedText(client,tenant,address,message);
    if (page.cursor) await client.query('INSERT INTO managed_mail_inbox_cursor(tenant_id,cursor) VALUES($1,$2) ON CONFLICT(tenant_id) DO UPDATE SET cursor=EXCLUDED.cursor',[tenant,page.cursor]);
    else await client.query('DELETE FROM managed_mail_inbox_cursor WHERE tenant_id=$1',[tenant]);
  });
}

export async function runManagedMail(tenant: string) {
  if (!managedMailAvailable()) return;
  const started=Date.now();
  const {rows:jobs}=await database().query(`
    SELECT j.id,j.outbox_id,j.checked_at,j.created_at FROM managed_mail_jobs j
    WHERE j.tenant_id=$1 AND j.status IN ('unconfirmed','queued','uncertain')
      AND j.error_code IS DISTINCT FROM 'request_conflict'
      AND (j.checked_at IS NULL OR j.checked_at < now() - CASE
        WHEN j.created_at < now() - interval '1 hour' THEN interval '1 hour' ELSE interval '30 seconds' END)
    UNION ALL
    SELECT NULL,o.id,NULL,o.created_at FROM mail_outbox o
    WHERE o.tenant_id=$1 AND o.managed AND o.state='queued' AND NOT EXISTS(SELECT 1 FROM managed_mail_jobs j WHERE j.outbox_id=o.id)
    ORDER BY checked_at NULLS FIRST,created_at LIMIT 12`,[tenant]);
  const inbox=pollManagedInbox(tenant).catch(()=>false);
  try {
    for (const job of jobs) {
      if (Date.now()-started>6000) break;
      if (job.outbox_id) await dispatchManagedReply(job.outbox_id,tenant);
      else await dispatchManagedRecovery(job.id,tenant);
    }
  } finally {
    if (await inbox === false) throw new Error('Managed inbox poll did not complete.');
  }
}
