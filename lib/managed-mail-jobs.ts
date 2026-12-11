import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { transaction } from './db.ts';
import { ManagedMailConflict, managedReceipt, type ManagedMailRequest } from './managed-email-api.ts';

function encryptionKey() {
  const secret = process.env.RESOLVE_AUTOMATION_KEY;
  if (!secret || secret.length < 32) throw new Error('Managed email encryption is unavailable.');
  return createHash('sha256').update('resolve:managed-email:').update(secret).digest();
}

export async function saveManagedMail(client: PoolClient, id: string, tenant: string, linkage: { outbox?: string; recovery?: string }, request: ManagedMailRequest) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(id));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(request),'utf8'),cipher.final()]);
  await client.query('INSERT INTO managed_mail_jobs(id,tenant_id,outbox_id,recovery_hash,recipient,request) VALUES($1,$2,$3,$4,$5,$6)',
    [id,tenant,linkage.outbox ?? null,linkage.recovery ?? null,request.to,Buffer.concat([iv,cipher.getAuthTag(),ciphertext])]);
}

export async function processManagedMail(client: PoolClient, id: string, permitted: boolean) {
  const { rows:[job] } = await client.query('SELECT * FROM managed_mail_jobs WHERE id=$1 FOR UPDATE',[id]);
  if (!job || job.error_code === 'request_conflict' || !['unconfirmed','queued','uncertain'].includes(job.status) ||
      (job.checked_at && Date.now() - job.checked_at.getTime() < 30_000)) return;
  const canSubmit = permitted && Date.now() - job.created_at.getTime() < 3_600_000;
  if (!canSubmit && job.request) {
    await client.query('UPDATE managed_mail_jobs SET request=NULL WHERE id=$1', [id]);
  }
  let receipt;
  try {
    let body: string | undefined;
    if (job.status === 'unconfirmed' && canSubmit && job.request) {
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), job.request.subarray(0, 12));
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(job.request.subarray(12, 28));
      body = Buffer.concat([decipher.update(job.request.subarray(28)), decipher.final()]).toString('utf8');
    }
    receipt = await managedReceipt(id, body);
  } catch (error) {
    if (error instanceof ManagedMailConflict) {
      await client.query("UPDATE managed_mail_jobs SET checked_at=now(),request=NULL,error_code='request_conflict' WHERE id=$1", [id]);
      return;
    }
    // A failed POST may have reached Neander. Replay keeps the same key and bytes.
    await client.query("UPDATE managed_mail_jobs SET checked_at=now(),error_code='receipt_unconfirmed' WHERE id=$1", [id]);
    return;
  }
  if (!receipt) {
    await client.query("UPDATE managed_mail_jobs SET checked_at=now(),error_code='receipt_unavailable' WHERE id=$1", [id]);
    return;
  }
  // Once a saved receipt exists, future calls only observe the same key.
  await client.query('UPDATE managed_mail_jobs SET status=$2,provider_message_id=$3,retry_at=to_timestamp($4),error_code=$5,checked_at=now(),request=NULL WHERE id=$1',
    [id, receipt.status, receipt.provider_message_id ?? null, receipt.retry_at ?? null, receipt.error_code ?? null]);
  if (job.recovery_hash && (receipt.status === 'rejected' || receipt.status === 'expired')) {
    await client.query('UPDATE recovery_tokens SET used_at=COALESCE(used_at,now()) WHERE token_hash=$1', [job.recovery_hash]);
  }
}

export async function dispatchManagedRecovery(id: string, tenant: string, { waitForUser = true } = {}) {
  await transaction(async client => {
    const lock = waitForUser ? 'FOR UPDATE OF u' : 'FOR UPDATE OF u NOWAIT';
    const { rows:[record] } = await client.query(
      `SELECT u.active,u.email,j.recipient,j.recovery_hash FROM managed_mail_jobs j JOIN recovery_tokens r ON r.token_hash=j.recovery_hash AND r.tenant_id=j.tenant_id JOIN users u ON u.id=r.user_id AND u.tenant_id=r.tenant_id WHERE j.id=$1 AND j.tenant_id=$2 ${lock}`,
      [id,tenant]);
    if (!record) return;
    const {rowCount} = await client.query('SELECT 1 FROM recovery_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now()',[record.recovery_hash]);
    await processManagedMail(client,id,Boolean(record.active && record.email===record.recipient && rowCount));
  }).catch((error: unknown) => {
    if (!waitForUser && (error as { code?: string })?.code === '55P03') return;
    throw error;
  });
}
