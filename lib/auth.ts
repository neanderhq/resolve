import { randomUUID, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { PoolClient } from 'pg';
import { database, transaction } from './db.ts';
import { AppError, digest, email, hashPassword, password, text, token, verifyPassword, workspace } from './security.ts';
import { sendProviderMail } from './mail-provider.ts';
import { passwordResetMail } from './mail-template.ts';
import { managedMailAvailable } from './managed-email-api.ts';
import { dispatchManagedRecovery, saveManagedMail } from './managed-mail-jobs.ts';

export type Actor = { id: string; tenant_id: string; organization_id: string | null; name: string; email: string; role: 'admin' | 'manager' | 'agent' | 'customer'; business_name: string; slug: string };
export const INVITATION_TOKEN_PREFIX = 'invitation:';
export const RECOVERY_TOKEN_PREFIX = 'recovery:';
async function takeRateLimit(key: string, limit: number, minutes: number, client: Pick<PoolClient, 'query'>) {
  const result = await client.query(`INSERT INTO rate_limits(key,count,resets_at) VALUES($1,1,now()+$2 * interval '1 minute')
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.resets_at<=now() THEN 1 ELSE rate_limits.count+1 END,
    resets_at=CASE WHEN rate_limits.resets_at<=now() THEN EXCLUDED.resets_at ELSE rate_limits.resets_at END
    WHERE rate_limits.resets_at<=now() OR rate_limits.count<$3 RETURNING count`, [digest(key), minutes, limit]);
  return Boolean(result.rowCount && result.rows[0].count <= limit);
}
export async function rateLimit(key: string, limit: number, minutes = 15, client: Pick<PoolClient, 'query'> = database()) {
  if (!await takeRateLimit(key, limit, minutes, client)) throw new AppError('Too many attempts. Please try again in 15 minutes.', 429);
}
export async function actor(client: PoolClient, session: string | undefined): Promise<Actor> {
  if (!session || !/^[a-f0-9]{64}$/.test(session)) throw new AppError('Please sign in to continue.', 401);
  const result = await client.query(`SELECT u.id,u.tenant_id,u.organization_id,u.name,u.email,u.role,b.name business_name,b.slug
    FROM sessions s JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id JOIN businesses b ON b.id=u.tenant_id
    WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.active FOR SHARE OF u`, [digest(session)]);
  if (!result.rowCount) throw new AppError('Your session has ended. Please sign in again.', 401);
  const activeSession = await client.query(`SELECT token_hash FROM sessions
    WHERE token_hash=$1 AND tenant_id=$2 AND user_id=$3 AND revoked_at IS NULL AND expires_at>now() FOR SHARE`, [digest(session), result.rows[0].tenant_id, result.rows[0].id]);
  if (!activeSession.rowCount) throw new AppError('Your session has ended. Please sign in again.', 401);
  return result.rows[0];
}
export async function startSession(client: PoolClient, tenant: string, user: string) {
  const session = token();
  await client.query("INSERT INTO sessions(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+interval '7 days')", [digest(session), tenant, user]);
  return session;
}
export const staff = (user: Actor) => { if (user.role === 'customer') throw new AppError('Staff access required.', 403); };
export const admin = (user: Actor) => { if (user.role !== 'admin') throw new AppError('Administrator access required.', 403); };
const signInVerificationMs = 1600;
export async function signIn(input: Record<string, unknown>, source?: string) {
  const failureDeadline = performance.now() + signInVerificationMs;
  const slug = workspace(input.workspace), address = email(input.email);
  if (typeof input.password !== 'string' || input.password.length < 1 || input.password.length > 128) throw new AppError('Enter your password (up to 128 characters).');
  const secret = input.password;
  if (source) await rateLimit(`login:source:${source}`, 25);
  const db = database();
  const result = await db.query(`SELECT u.id,u.tenant_id,u.password_hash FROM users u JOIN businesses b ON b.id=u.tenant_id
    WHERE b.slug=$1 AND u.email=$2 AND u.active`, [slug, address]);
  const user = result.rows[0];
  const hash = user?.password_hash ?? null;
  const invalid = () => new AppError('Workspace, email or password is incorrect.', 401);
  const rejectLogin = async () => {
    await delay(Math.max(0, failureDeadline - performance.now()));
    throw invalid();
  };
  if (!hash) {
    await takeRateLimit('login:global', 500, 15, db);
    return rejectLogin();
  }
  const account = `${slug}:${address}`;
  // Queue admission can time out. Once admitted a valid credential is checked to completion.
  const verificationTime = Math.ceil(failureDeadline - performance.now());
  const allocation = source ? `source:${source}` : `account:${digest(account)}`;
  const admissionDeadline = verificationTime > 0 ? AbortSignal.timeout(verificationTime) : AbortSignal.abort();
  try {
    if (!await verifyPassword(secret, hash, allocation, admissionDeadline,
      () => takeRateLimit(`login:${account}`, 10, 15, db))) return rejectLogin();
  } catch (error) {
    if (error instanceof AppError && error.status === 429) return rejectLogin();
    throw error;
  }
  return transaction(async client => {
    const current = await client.query(`SELECT id FROM users WHERE id=$1 AND tenant_id=$2 AND email=$3
      AND password_hash=$4 AND active FOR UPDATE`, [user.id, user.tenant_id, address, hash]);
    if (!current.rowCount) throw invalid();
    await rateLimit('login:verified', 500, 15, client);
    return startSession(client, user.tenant_id, user.id);
  });
}
export async function signOut(session: string | undefined) {
  if (session) await transaction(client => client.query('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1', [digest(session)]));
}
export function mailConfigured() {
  const historicalFixture = process.env.RESOLVE_ISOLATED_TEST === '1' && process.env.RESEND_API_KEY && process.env.EMAIL_FROM;
  return Boolean(process.env.APP_ORIGIN && (managedMailAvailable() || historicalFixture));
}
const activeRecoverySources = new Set<string>();
const activeRecoveryRecipients = new Set<string>();
// The shared pool has five connections. Managed delivery holds its transaction through the provider call.
const maxImmediateRecoveryDispatches = 3;

function requireRecoveryCapacity(source?: string) {
  if (activeRecoveryRecipients.size >= maxImmediateRecoveryDispatches || (source && activeRecoverySources.has(source))) {
    throw new AppError('Resolve is busy requesting recovery email. Please try again shortly.', 429);
  }
}

export async function requestRecovery(input: Record<string, unknown>, source?: string) {
  const slug = workspace(input.workspace), address = email(input.email);
  if (source) await rateLimit(`recovery:source:${source}`, 10);
  if (!mailConfigured()) throw new AppError('Password recovery email is unavailable. Ask your administrator to configure the mail provider.', 503);
  requireRecoveryCapacity(source);
  const db = database();
  const recipientQuery = `SELECT u.id,u.tenant_id FROM users u JOIN businesses b ON b.id=u.tenant_id
    WHERE b.slug=$1 AND u.email=$2 AND u.active`;
  const { rows: [candidate] } = await db.query(recipientQuery, [slug, address]);
  requireRecoveryCapacity(source);
  const addressBucket = `recovery:${slug}:${address}`;
  if (!candidate) {
    if (await takeRateLimit('recovery:global', 100, 15, db)) await takeRateLimit(addressBucket, 3, 15, db);
    return;
  }
  if (activeRecoveryRecipients.has(candidate.id)) return;
  activeRecoveryRecipients.add(candidate.id);
  if (source) activeRecoverySources.add(source);
  const managed = managedMailAvailable();
  try {
    const recipient = await transaction(async client => {
      const { rows: [user] } = await client.query(`${recipientQuery} AND u.id=$3 FOR UPDATE OF u SKIP LOCKED`, [slug, address, candidate.id]);
      if (!user || !await takeRateLimit(addressBucket, 3, 15, client)
        || !await takeRateLimit(`recovery:recipient:${user.tenant_id}`, 100, 15, client)) return null;
      const secret = token();
      const hash = digest(secret);
      const tokenHash = managed ? hash : RECOVERY_TOKEN_PREFIX + hash;
      const key = 'recovery-' + hash;
      const body = passwordResetMail(slug, `${process.env.APP_ORIGIN}/reset#token=${secret}`);
      await client.query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')`, [tokenHash, user.tenant_id, user.id]);
      if (managed) await saveManagedMail(client,key,user.tenant_id,{recovery:tokenHash},{to:address,...body});
      return { tenant_id: user.tenant_id, key, body, tokenHash };
    });
    if (!recipient) return;
    if (managed) {
      await dispatchManagedRecovery(recipient.key,recipient.tenant_id);
      return;
    }
    try {
      await sendProviderMail({ to: address, ...recipient.body, idempotencyKey: recipient.key, signal: AbortSignal.timeout(10000) });
    } catch {
      await transaction(client => client.query('UPDATE recovery_tokens SET used_at=now() WHERE token_hash=$1', [recipient.tokenHash]));
      throw new AppError('The email provider did not accept the recovery email. Please contact your administrator.', 503);
    }
  } finally {
    if (source) activeRecoverySources.delete(source);
    activeRecoveryRecipients.delete(candidate.id);
  }
}
export async function resetPassword(input: Record<string, unknown>, source?: string) {
  const secret = text(input.token, 'Recovery token', 64, 64);
  if (source) await rateLimit(`reset:source:${source}`, 10);
  const rejectLink = async () => {
    await rateLimit('reset:global', 100);
    throw new AppError('This recovery link is invalid or has expired. Request a new one.');
  };
  const newPassword = password(input.password);
  if (!/^[a-f0-9]{64}$/.test(secret)) return rejectLink();
  const hash = digest(secret);
  const found = await database().query('SELECT token_hash,tenant_id,user_id FROM recovery_tokens WHERE token_hash IN ($1,$2,$3) AND used_at IS NULL AND expires_at>now()', [hash, INVITATION_TOKEN_PREFIX + hash, RECOVERY_TOKEN_PREFIX + hash]);
  if (!found.rowCount) return rejectLink();
  await rateLimit(`reset:${hash}`, 5);
  const { token_hash: tokenHash, tenant_id: tenant, user_id: user } = found.rows[0];
  const reset = await transaction(async client => {
    await client.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND active FOR UPDATE', [tenant, user]);
    const result = await client.query(`UPDATE recovery_tokens SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now()
      AND EXISTS(SELECT 1 FROM users WHERE id=$2 AND tenant_id=$3 AND active) RETURNING user_id`, [tokenHash, user, tenant]);
    if (!result.rowCount) return false;
    const hashed = await hashPassword(newPassword);
    await rateLimit('reset:verified', 100, 15, client);
    await client.query('UPDATE users SET password_hash=$1 WHERE tenant_id=$2 AND id=$3', [hashed, tenant, user]);
    await client.query('UPDATE sessions SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL', [tenant, user]);
    await client.query('UPDATE recovery_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL', [tenant, user]);
    return true;
  });
  if (!reset) await rejectLink();
}
export async function bootstrap(input: Record<string, unknown>, authenticate = false) {
  const slug = workspace(input.workspace), name = text(input.business, 'Business name'), address = email(input.email), person = text(input.name, 'Your name');
  const hashed = await hashPassword(password(input.password));
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(74283201)');
    const existing = await client.query('SELECT id FROM businesses LIMIT 1');
    if (existing.rowCount) throw new AppError('Bootstrap is disabled because this database already contains a business. Existing accounts are preserved.', 409);
    const tenant = randomUUID();
    await client.query('INSERT INTO businesses(id,slug,name) VALUES($1,$2,$3)', [tenant, slug, name]);
    const user = randomUUID();
    await client.query(`INSERT INTO users(id,tenant_id,email,name,role,password_hash) VALUES($1,$2,$3,$4,'admin',$5)`, [user, tenant, address, person, hashed]);
    return authenticate ? startSession(client, tenant, user) : undefined;
  });
}

function setupKey() {
  const value = process.env.RESOLVE_SETUP_KEY;
  return value && value.length >= 32 && value.length <= 128 ? value : null;
}

export async function firstSetupAvailable() {
  if (!setupKey() || !process.env.DATABASE_URL) return false;
  const result = await database().query('SELECT 1 FROM businesses LIMIT 1');
  return !result.rowCount;
}

export async function completeFirstSetup(input: Record<string, unknown>) {
  await rateLimit('setup:global', 10);
  const expected = setupKey();
  const provided = input.setup_key;
  if (!expected) throw new AppError('Ask your project owner to configure the Resolve setup key.', 503);
  if (typeof provided !== 'string' || provided.length > 128 || !sameSetupKey(provided, expected)) {
    throw new AppError('Enter the setup key assigned by your project owner.', 403);
  }
  // The existing bootstrap transaction owns the single-business creation guard.
  return bootstrap(input, true);
}

function sameSetupKey(provided: string, expected: string) {
  const candidate = Buffer.from(provided, 'utf8');
  const key = Buffer.from(expected, 'utf8');
  const paddedCandidate = Buffer.alloc(512);
  const paddedKey = Buffer.alloc(512);
  candidate.copy(paddedCandidate);
  key.copy(paddedKey);
  return timingSafeEqual(paddedCandidate, paddedKey) && candidate.length === key.length;
}
