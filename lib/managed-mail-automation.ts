import { database, transaction } from './db.ts';
import { managedInboxPage, managedMailAvailable } from './managed-email-api.ts';
import { receiveManagedText } from './mail-inbound.ts';
import { dispatchManagedRecovery } from './managed-mail-jobs.ts';
import { dispatchNotice } from './mail-notices.ts';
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

/** Sends what waits, answers to customers first. `fresh` takes only what nobody has tried yet. */
async function sendWaiting(tenant: string, until: number, fresh = false) {
  const {rows:jobs}=await database().query(`
    SELECT j.id,j.outbox_id,j.notice_id,j.checked_at,j.created_at,(j.notice_id IS NOT NULL) notice FROM managed_mail_jobs j
    WHERE j.tenant_id=$1 AND j.status IN ('unconfirmed','queued','uncertain') AND NOT $2::boolean
      AND j.error_code IS DISTINCT FROM 'request_conflict'
      AND (j.checked_at IS NULL OR j.checked_at < now() - CASE
        WHEN j.created_at < now() - interval '1 hour' THEN interval '1 hour' ELSE interval '30 seconds' END)
    UNION ALL
    SELECT NULL,o.id,NULL,NULL,o.created_at,false FROM mail_outbox o
    WHERE o.tenant_id=$1 AND o.managed AND o.state='queued' AND NOT EXISTS(SELECT 1 FROM managed_mail_jobs j WHERE j.outbox_id=o.id)
    UNION ALL
    SELECT NULL,NULL,n.id,NULL,n.created_at,true FROM mail_notices n
    WHERE n.tenant_id=$1 AND n.state='queued' AND NOT EXISTS(SELECT 1 FROM managed_mail_jobs j WHERE j.notice_id=n.id)
    ORDER BY checked_at NULLS FIRST,notice,created_at LIMIT 40`,[tenant,fresh]);
  for (const job of jobs) {
    if (Date.now()>until) break;
    if (job.outbox_id) await dispatchManagedReply(job.outbox_id,tenant);
    else if (job.notice_id) await dispatchNotice(job.notice_id,tenant);
    else await dispatchManagedRecovery(job.id,tenant);
  }
}

export async function runManagedMail(tenant: string) {
  if (!managedMailAvailable()) return;
  const until=Date.now()+6000;
  const inbox=pollManagedInbox(tenant).then(()=>true,()=>false);
  try {
    await sendWaiting(tenant,until);
  } finally {
    if (!await inbox) throw new Error('Managed inbox poll did not complete.');
  }
  // What just came in is confirmed and passed on now, not at the next check.
  await sendWaiting(tenant,until,true);
}
