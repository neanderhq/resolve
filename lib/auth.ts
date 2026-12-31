import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { database, transaction } from './db.ts';
import { AppError, digest, email, hashPassword, password, text, token, verifyPassword, workspace } from './security.ts';
import { companyBrand } from './company.ts';
import { sendProviderMail } from './mail-provider.ts';
import { passwordResetMail } from './mail-template.ts';
import { managedMailAvailable } from './managed-email-api.ts';
import { dispatchManagedRecovery, saveManagedMail } from './managed-mail-jobs.ts';
import { bindComposerBrowser, composerRecoveryTime } from './composer-logout-server.ts';

export type Actor = { id: string; tenant_id: string; organization_id: string | null; name: string; email: string; role: 'admin' | 'manager' | 'agent' | 'customer'; business_name: string; slug: string; /** Version of the company's logo. */ logo: string | null };
// Loaded only for the first set-up: the scripts in the image run without the identity package.
const publisher = () => import('./publisher.ts');
export const INVITATION_TOKEN_PREFIX = 'invitation:';
export const RECOVERY_TOKEN_PREFIX = 'recovery:';
export async function rateLimit(key: string, limit: number, minutes = 15) {
  const count = await transaction(async client => {
    const result = await client.query(`INSERT INTO rate_limits(key,count,resets_at) VALUES($1,1,now()+$2 * interval '1 minute')
      ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.resets_at<=now() THEN 1 ELSE rate_limits.count+1 END,
      resets_at=CASE WHEN rate_limits.resets_at<=now() THEN EXCLUDED.resets_at ELSE rate_limits.resets_at END RETURNING count`, [digest(key), minutes]);
    return result.rows[0].count;
  });
  if (count > limit) throw new AppError('Too many attempts. Please try again in 15 minutes.', 429);
}
export async function actor(client: PoolClient, session: string | undefined): Promise<Actor> {
  if (!session || !/^[a-f0-9]{64}$/.test(session)) throw new AppError('Please sign in to continue.', 401);
  const result = await client.query(`SELECT u.id,u.tenant_id,u.organization_id,u.name,u.email,u.role,b.name business_name,b.slug,l.version logo
    FROM sessions s JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id JOIN businesses b ON b.id=u.tenant_id LEFT JOIN business_logos l ON l.tenant_id=b.id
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
/** The app is made for one company, so nobody has to name it. */
const companies = async () => (await database().query<{ slug: string }>('SELECT slug FROM businesses ORDER BY slug LIMIT 2')).rows.map(row => row.slug);
export const asksWorkspace = async () => Boolean(process.env.DATABASE_URL) && (await companies()).length > 1;
/** Which company somebody means. With one, that one, whatever an old form still sends. With several they must say it: the server never guesses. */
async function company(input: Record<string, unknown>) {
  const all = await companies();
  if (all.length > 1 && !input.workspace) throw new AppError('This app holds more than one company. Enter your business workspace too.');
  return { slug: all.length > 1 ? workspace(input.workspace) : all[0] ?? '', several: all.length > 1 };
}
export async function signIn(input: Record<string, unknown>) {
  const address = email(input.email);
  if (typeof input.password !== 'string' || input.password.length < 1 || input.password.length > 128) throw new AppError('Enter your password (up to 128 characters).');
  const secret = input.password;
  await rateLimit('login:global', 500);
  const { slug, several } = await company(input);
  await rateLimit(`login:${slug}:${address}`, 10);
  const refused = () => new AppError(`The ${several ? 'workspace, email' : 'email'} or password is not right.`, 401);
  // The check can wait for its turn, so it holds no database connection. The account is read again before the session starts.
  const known = (await database().query('SELECT u.id,u.password_hash FROM users u JOIN businesses b ON b.id=u.tenant_id WHERE b.slug=$1 AND u.email=$2', [slug, address])).rows[0];
  if (!await verifyPassword(secret, known?.password_hash ?? null) || !known) throw refused();
  return transaction(async client => {
    const user = (await client.query('SELECT id,tenant_id FROM users WHERE id=$1 AND active AND password_hash=$2 FOR UPDATE', [known.id, known.password_hash])).rows[0];
    if (!user) throw refused();
    return startSession(client, user.tenant_id, user.id);
  });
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
export async function requestRecovery(input: Record<string, unknown>) {
  const address = email(input.email);
  await rateLimit('recovery:global', 100);
  const { slug } = await company(input);
  await rateLimit(`recovery:${slug}:${address}`, 3);
  if (!mailConfigured()) throw new AppError('Password recovery email is unavailable. Ask your administrator to configure the mail provider.', 503);
  const secret = token();
  const key = 'recovery-'+digest(secret);
  const managed = managedMailAvailable();
  const hash = managed ? digest(secret) : RECOVERY_TOKEN_PREFIX + digest(secret);
  const recipient = await transaction(async client => {
    const result = await client.query(`SELECT u.id,u.tenant_id FROM users u JOIN businesses b ON b.id=u.tenant_id WHERE b.slug=$1 AND u.email=$2 AND u.active FOR UPDATE OF u`, [slug, address]);
    if (!result.rowCount) return null;
    const user = result.rows[0];
    await client.query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')`, [hash, user.tenant_id, user.id]);
    const body = passwordResetMail(await companyBrand(client, user.tenant_id), `${process.env.APP_ORIGIN}/reset#token=${secret}`);
    const subject = body.subject.replace(/[\r\n]+/g, ' ');
    if (managed) await saveManagedMail(client,key,user.tenant_id,{recovery:hash},{to:address,...body,subject});
    return { tenant_id: user.tenant_id as string, body: { ...body, subject } };
  });
  if (!recipient) return;
  if (managed) {
    await dispatchManagedRecovery(key,recipient.tenant_id);
    return;
  }
  try {
    await sendProviderMail({ to: address, ...recipient.body, idempotencyKey: key, signal: AbortSignal.timeout(10000) });
  } catch {
    await transaction(client => client.query('UPDATE recovery_tokens SET used_at=now() WHERE token_hash=$1', [hash]));
    throw new AppError('The email provider did not accept the recovery email. Please contact your administrator.', 503);
  }
}
/** Saves the new password. Somebody who came with an invitation is signed in at once. */
const invitationOver = 'This invitation was already used or replaced by a newer one. Sign in, or ask your administrator for a new one.';
/** What the link of an invitation leads to. Only somebody who holds the link gets an answer, and nothing is used up. */
export async function invitationState(input: Record<string, unknown>): Promise<{ company: string } | { ended: string }> {
  const secret = text(input.token, 'Invitation', 64, 64), hash = digest(secret);
  await rateLimit('invitation:global', 300);
  await rateLimit(`invitation:${hash}`, 30);
  const found = (await database().query<{ company: string; open: boolean; late: boolean }>(`SELECT b.name company,r.used_at IS NULL AND r.expires_at>now() AND u.active open,r.used_at IS NULL AND r.expires_at<=now() late
    FROM recovery_tokens r JOIN users u ON u.tenant_id=r.tenant_id AND u.id=r.user_id JOIN businesses b ON b.id=r.tenant_id WHERE r.token_hash IN ($1,$2)`, [hash, INVITATION_TOKEN_PREFIX + hash])).rows[0];
  if (found?.open) return { company: found.company };
  return { ended: found?.late ? 'This invitation is too old. Ask your administrator for a new one.' : invitationOver };
}
export async function resetPassword(input: Record<string, unknown>) {
  const secret = text(input.token, 'Recovery token', 64, 64), over = input.invitation === 'yes' ? invitationOver : 'This recovery link is invalid or has expired. Request a new one.';
  await rateLimit('reset:global', 100);
  await rateLimit(`reset:${digest(secret)}`, 5);
  const hashed = await hashPassword(password(input.password));
  return transaction(async client => {
    const hash = digest(secret);
    const found = await client.query('SELECT token_hash,tenant_id,user_id FROM recovery_tokens WHERE token_hash IN ($1,$2,$3)', [hash, INVITATION_TOKEN_PREFIX + hash, RECOVERY_TOKEN_PREFIX + hash]);
    if (!found.rowCount) throw new AppError(over);
    const { token_hash: tokenHash, tenant_id: tenant, user_id: user } = found.rows[0];
    await client.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND active FOR UPDATE', [tenant, user]);
    const result = await client.query(`UPDATE recovery_tokens SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now()
      AND EXISTS(SELECT 1 FROM users WHERE id=$2 AND tenant_id=$3 AND active) RETURNING user_id`, [tokenHash, user, tenant]);
    if (!result.rowCount) throw new AppError(over);
    await client.query('UPDATE users SET password_hash=$1 WHERE tenant_id=$2 AND id=$3', [hashed, tenant, user]);
    await client.query('UPDATE sessions SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL', [tenant, user]);
    await client.query('UPDATE recovery_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL', [tenant, user]);
    return tokenHash.startsWith(INVITATION_TOKEN_PREFIX) ? startSession(client, tenant, user) : undefined;
  });
}
/** Somebody's own new password. This device stays signed in, every other one is signed out. */
export async function changePassword(session: string | undefined, input: Record<string, unknown>) {
  const user = await transaction(client => actor(client, session));
  await rateLimit(`password:${user.id}`, 8);
  const next = password(input.password), current = typeof input.current === 'string' && input.current.length <= 128 ? input.current : '';
  const stored = (await database().query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1', [user.id])).rows[0]?.password_hash ?? null;
  // A wrong password here is a mistake in the form, not an ended session.
  if (!await verifyPassword(current, stored)) throw new AppError('Your current password is not right.', 403);
  if (next === current) throw new AppError('Choose a password that is different from the current one.');
  const hashed = await hashPassword(next);
  await transaction(async client => {
    await actor(client, session);
    const saved = await client.query('UPDATE users SET password_hash=$3 WHERE tenant_id=$1 AND id=$2 AND password_hash=$4', [user.tenant_id, user.id, hashed, stored]);
    if (!saved.rowCount) throw new AppError('Your password was changed somewhere else in the meantime. Reload the page.', 409);
    await client.query('UPDATE sessions SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL AND token_hash<>$3', [user.tenant_id, user.id, digest(session!)]);
    await client.query('UPDATE recovery_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL', [user.tenant_id, user.id]);
  });
}
const bootstrapClosed = () => new AppError('Bootstrap is disabled because this database already contains a business. Existing accounts are preserved.', 409);

/** The company's place in web addresses, made from its name. People never type it. */
export const shortName = (name: string) => { const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 63).replace(/^-+|-+$/g, ''); return plain.length > 1 ? plain : 'support'; };
export async function bootstrap(input: Record<string, unknown>, confirmPublisher?: (address: string) => Promise<void>) {
  const name = text(input.business, 'Business name'), slug = workspace(input.workspace || process.env.RESOLVE_INBOUND_WORKSPACE || shortName(name)), address = email(input.email), person = text(input.name, 'Your name');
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
  if (!process.env.APP_ORIGIN) throw new AppError('Publish in Neander before setting up Neander Customer Help Desk.', 503);
  await (await publisher()).sendPublisherLink(address, process.env.APP_ORIGIN);
}

export async function completeFirstSetup(input: Record<string, unknown>) {
  const address = email(input.email);
  await rateLimit('setup:global', 100);
  await rateLimit(`setup:${address}`, 8);
  if (typeof input.code !== 'string' || !input.code || input.code.length > 2048) {
    throw new AppError('Open the sign-in link sent to your email.', 401);
  }
  const code = input.code;
  return bootstrap(input, async (verifiedAddress) => (await publisher()).verifyPublisher(verifiedAddress, code));
}
