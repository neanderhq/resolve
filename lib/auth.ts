import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { PoolClient } from 'pg';
import { database, transaction } from './db.ts';
import { AppError, digest, email, hashPassword, password, text, token, verifyPassword, workspace } from './security.ts';
import { sendProviderMail } from './mail-provider.ts';
import { passwordResetMail } from './mail-template.ts';
import { managedMailAvailable } from './managed-email-api.ts';
import { dispatchManagedRecovery, saveManagedMail } from './managed-mail-jobs.ts';
import { sendPublisherLink, verifyPublisher } from './publisher.ts';
import { bindComposerBrowser, composerRecoveryTime } from './composer-logout-server.ts';

export type Actor = { id: string; tenant_id: string; organization_id: string | null; name: string; email: string; role: 'admin' | 'manager' | 'agent' | 'customer'; business_name: string; slug: string };
export const INVITATION_TOKEN_PREFIX = 'invitation:';
export const RECOVERY_TOKEN_PREFIX = 'recovery:';
class RateLimitError extends AppError {
  constructor() { super('Too many attempts. Please try again in 15 minutes.', 429); }
}
export async function rateLimit(key: string, limit: number, minutes = 15, client?: PoolClient) {
  // Skip locking an exhausted counter and keep the atomic check for concurrent charges.
  const result = await (client ?? database()).query(`INSERT INTO rate_limits(key,count,resets_at)
    SELECT $1,1,now()+$2 * interval '1 minute'
    WHERE NOT EXISTS (SELECT 1 FROM rate_limits WHERE key=$1 AND count >= $3 AND resets_at > now())
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.resets_at<=now() THEN 1 ELSE rate_limits.count+1 END,
    resets_at=CASE WHEN rate_limits.resets_at<=now() THEN EXCLUDED.resets_at ELSE rate_limits.resets_at END
    WHERE rate_limits.resets_at<=now() OR rate_limits.count<$3 RETURNING count`, [digest(key), minutes, limit]);
  if (!result.rowCount) throw new RateLimitError();
}

const authLimits = {
  login: { pending: 0, maxPending: 8, attemptsPerSource: 25, sources: new Set<string>() },
  // Managed delivery holds a connection while submitting. Leave two of five for other work.
  recovery: { pending: 0, maxPending: 3, attemptsPerSource: 10, sources: new Set<string>() },
  reset: { pending: 0, maxPending: 4, attemptsPerSource: 10, sources: new Set<string>() },
};
const authBusy = () => new AppError('Resolve is busy. Please try again shortly.', 429);
// Each source check can hold one connection. Leave at least one of five for other work.
const maxPendingSourceChecks = 4;
let pendingSourceChecks = 0;

async function authAttempt<T>(operation: keyof typeof authLimits, source: string | undefined, work: () => Promise<T>) {
  const limit = authLimits[operation];
  if (source && limit.sources.has(source)) throw authBusy();
  if (source) limit.sources.add(source);
  try {
    if (source) {
      if (pendingSourceChecks >= maxPendingSourceChecks) throw authBusy();
      pendingSourceChecks++;
      try {
        await rateLimit(`${operation}:source:${source}`, limit.attemptsPerSource);
      } finally {
        pendingSourceChecks--;
      }
    }
    if (limit.pending >= limit.maxPending) throw authBusy();
    limit.pending++;
    try {
      return await work();
    } finally {
      limit.pending--;
    }
  } finally {
    if (source) limit.sources.delete(source);
  }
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
const invalidLogin = () => new AppError('Workspace, email or password is incorrect.', 401);
const loginAccountLimit = 10;
let verifyingAccount: string | undefined;
let waitingLogin: { account: string; resume: () => void } | undefined;
let delayedLoginFailures = 0;

function finishLoginVerification() {
  const next = waitingLogin;
  waitingLogin = undefined;
  verifyingAccount = next?.account;
  next?.resume();
}

async function verifyLogin(account: string, secret: string, hash: string) {
  if (verifyingAccount === account) throw invalidLogin();
  // One verifier and one waiter bound contention and leave a scrypt slot for password changes.
  if (verifyingAccount) {
    await new Promise<void>(resume => { waitingLogin = { account, resume }; });
  } else {
    verifyingAccount = account;
  }
  try {
    // Recheck and charge atomically in case another instance admitted this account.
    await rateLimit(account, loginAccountLimit);
    if (!await verifyPassword(secret, hash)) throw invalidLogin();
  } catch (error) {
    if (error instanceof RateLimitError) throw invalidLogin();
    throw error;
  } finally {
    finishLoginVerification();
  }
}

export async function signIn(input: Record<string, unknown>, source?: string) {
  const slug = workspace(input.workspace), address = email(input.email);
  if (typeof input.password !== 'string' || input.password.length < 1 || input.password.length > 128) throw new AppError('Enter your password (up to 128 characters).');
  const secret = input.password;
  const failureDeadline = performance.now() + 1600;
  try {
    return await authAttempt('login', source, async () => {
      // Give all inputs the same retry response when the verification queue is full.
      if (waitingLogin) throw authBusy();
      const account = `login:${slug}:${address}`;
      const { rows: [user] } = await database().query(`SELECT u.id,u.tenant_id,u.password_hash FROM users u
        JOIN businesses b ON b.id=u.tenant_id WHERE b.slug=$1 AND u.email=$2 AND u.active
        AND NOT EXISTS (SELECT 1 FROM rate_limits WHERE key=$3 AND count>=$4 AND resets_at>now())`,
      [slug, address, digest(account), loginAccountLimit]);
      if (waitingLogin) throw authBusy();
      if (!user?.password_hash) throw invalidLogin();
      await verifyLogin(account, secret, user.password_hash);

      return transaction(async client => {
        const current = await client.query(`SELECT id FROM users WHERE id=$1 AND tenant_id=$2 AND email=$3
          AND password_hash=$4 AND active FOR UPDATE`, [user.id, user.tenant_id, address, user.password_hash]);
        if (!current.rowCount) throw invalidLogin();
        await rateLimit('login:verified', 500, 15, client);
        return startSession(client, user.tenant_id, user.id);
      });
    });
  } catch (error) {
    // Smooth ordinary credential failures without holding an admission slot or DB connection.
    if (error instanceof AppError && error.status === 401 && delayedLoginFailures < 16) {
      delayedLoginFailures++;
      try { await delay(Math.max(0, failureDeadline - performance.now())); }
      finally { delayedLoginFailures--; }
    }
    throw error;
  }
}
export async function signOut(session: string | undefined, browser?: string, pageActor?: unknown, pageBrowser?: string) {
  if (!session && !browser && !pageBrowser) return null;
  return transaction(async client => {
    // A pre-deployment session may reach the logout form before its first
    // recovery check. Only a still-authenticated session can enroll here.
    if (session && pageActor !== undefined) await bindComposerBrowser(client, session, browser ?? pageBrowser);
    const result = session ? await client.query<{ user_id: string; composer_browser_token: string | null }>(
      'UPDATE sessions SET revoked_at=now() WHERE token_hash=$1 RETURNING user_id, composer_browser_token', [digest(session)],
    ) : undefined;
    const revoked = result?.rows[0];
    const currentBinding = revoked?.composer_browser_token ?? browser ?? pageBrowser;
    const displayedBinding = pageBrowser ?? currentBinding;
    const scopes = new Map<string, Set<string>>();
    if (revoked && currentBinding) scopes.set(currentBinding, new Set([revoked.user_id]));
    if (displayedBinding && typeof pageActor === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(pageActor)) {
      const actors = scopes.get(displayedBinding) ?? new Set<string>();
      actors.add(pageActor.toLowerCase());
      scopes.set(displayedBinding, actors);
    }
    const notices: Array<{ browser: string; generations: Record<string, number> }> = [];
    // Existing registrations attest both the binding and accounts previously
    // authenticated in it. Only these registrations can be invalidated.
    for (const binding of [...scopes.keys()].sort()) {
      const generations: Record<string, number> = {};
      for (const actorId of [...(scopes.get(binding) ?? [])].sort()) {
        const { rows: [row] } = await client.query<{ generation: number }>(
          'UPDATE composer_logouts SET generation=generation+1 WHERE browser_hash=$1 AND actor_id=$2 RETURNING generation',
          [digest(binding), actorId],
        );
        if (row) generations[actorId] = row.generation;
      }
      if (Object.keys(generations).length) notices.push({ browser: binding, generations });
    }
    // A verified session token can identify the legacy account even if its
    // session expired before browser registration existed.
    const legacyActors = [...new Set([
      ...notices.flatMap(notice => Object.keys(notice.generations)),
      ...(revoked ? [revoked.user_id] : []),
    ])];
    return legacyActors.length
      ? { browser: notices.length ? currentBinding : undefined, notices, legacyActors, signedOutAt: await composerRecoveryTime(client) }
      : null;
  });
}
export function mailConfigured() {
  const historicalFixture = process.env.RESOLVE_ISOLATED_TEST === '1' && process.env.RESEND_API_KEY && process.env.EMAIL_FROM;
  return Boolean(process.env.APP_ORIGIN && (managedMailAvailable() || historicalFixture));
}
export async function requestRecovery(input: Record<string, unknown>, source?: string) {
  const slug = workspace(input.workspace), address = email(input.email);
  return authAttempt('recovery', source, () => deliverRecovery(slug, address));
}

async function deliverRecovery(slug: string, address: string) {
  if (!mailConfigured()) throw new AppError('Password recovery email is unavailable. Ask your administrator to configure the mail provider.', 503);
  const secret = token();
  const key = 'recovery-'+digest(secret);
  const body = passwordResetMail(slug, `${process.env.APP_ORIGIN}/reset#token=${secret}`);
  const managed = managedMailAvailable();
  const hash = managed ? digest(secret) : RECOVERY_TOKEN_PREFIX + digest(secret);
  const recipient = await transaction(async client => {
    const result = await client.query(`SELECT u.id,u.tenant_id FROM users u JOIN businesses b ON b.id=u.tenant_id WHERE b.slug=$1 AND u.email=$2 AND u.active FOR UPDATE OF u`, [slug, address]);
    if (!result.rowCount) return null;
    const user = result.rows[0];
    // If either limit refuses issuance, the transaction rolls back both counters.
    await rateLimit(`recovery:${slug}:${address}`, 3, 15, client);
    await rateLimit(`recovery:eligible:${user.tenant_id}`, 100, 15, client);
    await client.query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')`, [hash, user.tenant_id, user.id]);
    if (managed) await saveManagedMail(client,key,user.tenant_id,{recovery:hash},{to:address,...body});
    return user;
  }).catch((error: unknown) => {
    if (error instanceof RateLimitError) return null;
    throw error;
  });
  if (!recipient) return;
  if (managed) {
    await dispatchManagedRecovery(key,recipient.tenant_id);
    return;
  }
  try {
    await sendProviderMail({ to: address, ...body, idempotencyKey: key, signal: AbortSignal.timeout(10000) });
  } catch {
    await transaction(client => client.query('UPDATE recovery_tokens SET used_at=now() WHERE token_hash=$1', [hash]));
    throw new AppError('The email provider did not accept the recovery email. Please contact your administrator.', 503);
  }
}
const invalidRecoveryLink = () => new AppError('This recovery link is invalid or has expired. Request a new one.');
export async function resetPassword(input: Record<string, unknown>, source?: string) {
  const secret = text(input.token, 'Recovery token', 64, 64);
  const newPassword = password(input.password);
  return authAttempt('reset', source, () => redeemRecovery(secret, newPassword));
}

async function redeemRecovery(secret: string, newPassword: string) {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw invalidRecoveryLink();
  const hash = digest(secret);
  const found = await database().query(`SELECT r.token_hash,r.tenant_id,r.user_id FROM recovery_tokens r
    JOIN users u ON u.id=r.user_id AND u.tenant_id=r.tenant_id AND u.active
    WHERE r.token_hash IN ($1,$2,$3) AND r.used_at IS NULL AND r.expires_at>now()`, [hash, INVITATION_TOKEN_PREFIX + hash, RECOVERY_TOKEN_PREFIX + hash]);
  if (!found.rowCount) throw invalidRecoveryLink();
  const { token_hash: tokenHash, tenant_id: tenant, user_id: user } = found.rows[0];
  await rateLimit(`reset:${hash}`, 5);
  const hashed = await hashPassword(newPassword);
  await transaction(async client => {
    await client.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND active FOR UPDATE', [tenant, user]);
    const result = await client.query(`UPDATE recovery_tokens SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now()
      AND EXISTS(SELECT 1 FROM users WHERE id=$2 AND tenant_id=$3 AND active) RETURNING user_id`, [tokenHash, user, tenant]);
    if (!result.rowCount) throw invalidRecoveryLink();
    await client.query('UPDATE users SET password_hash=$1 WHERE tenant_id=$2 AND id=$3', [hashed, tenant, user]);
    await client.query('UPDATE sessions SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL', [tenant, user]);
    await client.query('UPDATE recovery_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL', [tenant, user]);
  });
}
const bootstrapClosed = () => new AppError('Bootstrap is disabled because this database already contains a business. Existing accounts are preserved.', 409);

export async function bootstrap(input: Record<string, unknown>, confirmPublisher?: (address: string) => Promise<void>) {
  const slug = workspace(input.workspace), name = text(input.business, 'Business name'), address = email(input.email), person = text(input.name, 'Your name');
  const hashed = await hashPassword(password(input.password));
  if (confirmPublisher) {
    if (!await firstSetupAvailable()) throw bootstrapClosed();
    await confirmPublisher(address);
  }
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(74283201)');
    const existing = await client.query('SELECT id FROM businesses LIMIT 1');
    if (existing.rowCount) throw bootstrapClosed();
    const tenant = randomUUID();
    await client.query('INSERT INTO businesses(id,slug,name) VALUES($1,$2,$3)', [tenant, slug, name]);
    const user = randomUUID();
    await client.query(`INSERT INTO users(id,tenant_id,email,name,role,password_hash) VALUES($1,$2,$3,$4,'admin',$5)`, [user, tenant, address, person, hashed]);
    return confirmPublisher ? startSession(client, tenant, user) : undefined;
  });
}

export async function firstSetupAvailable() {
  if (!process.env.DATABASE_URL) return false;
  const result = await database().query('SELECT 1 FROM businesses LIMIT 1');
  return !result.rowCount;
}

export async function requestFirstSetupLink(input: Record<string, unknown>) {
  const address = email(input.email);
  await rateLimit('setup-link:global', 100);
  await rateLimit(`setup-link:${address}`, 5);
  if (!await firstSetupAvailable()) throw new AppError('This app already has a workspace. Sign in to continue.', 409);
  if (!process.env.APP_ORIGIN) throw new AppError('Publish in Neander before setting up Resolve.', 503);
  await sendPublisherLink(address, process.env.APP_ORIGIN);
}

export async function completeFirstSetup(input: Record<string, unknown>) {
  const address = email(input.email);
  await rateLimit('setup:global', 100);
  await rateLimit(`setup:${address}`, 8);
  if (typeof input.code !== 'string' || !input.code || input.code.length > 2048) {
    throw new AppError('Open the sign-in link sent to your email.', 401);
  }
  const code = input.code;
  return bootstrap(input, (verifiedAddress) => verifyPublisher(verifiedAddress, code));
}
