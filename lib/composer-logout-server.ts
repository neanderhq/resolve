import type { PoolClient } from 'pg';
import { database } from './db.ts';
import { digest, token } from './security.ts';

export const COMPOSER_BROWSER_COOKIE = 'resolve_composer_browser';
export const composerBrowserMaxAge = 400 * 24 * 60 * 60;

export async function composerRecoveryTime(client: PoolClient) {
  // Use the same clock for page loads and sign-outs across application instances.
  const { rows: [row] } = await client.query<{ micros: string }>(
    'SELECT floor(extract(epoch FROM clock_timestamp()) * 1000000)::bigint AS micros',
  );
  return Number(row.micros);
}

// This cookie scopes recovery invalidation to one browser and grants no account access.
export function composerBrowserToken(value: string | undefined) {
  return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}

export async function composerLogoutSnapshot(browser: string | undefined, client?: PoolClient) {
  if (!browser) return null;
  const { rows } = await (client ?? database()).query<{ actor_id: string; generation: number }>(
    'SELECT actor_id, generation FROM composer_logouts WHERE browser_hash=$1', [digest(browser)],
  );
  return rows.length ? { browser, generations: Object.fromEntries(rows.map(row => [row.actor_id, row.generation])) } : null;
}

export async function bindComposerBrowser(client: PoolClient, session: string, proposed?: string) {
  const { rows: [active] } = await client.query<{ user_id: string; composer_browser_token: string | null }>(
    `SELECT s.user_id, s.composer_browser_token FROM sessions s
      JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id
      WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.active FOR UPDATE OF s`, [digest(session)],
  );
  if (!active) return undefined;
  if (active.composer_browser_token) return active.composer_browser_token;
  const registered = await composerLogoutSnapshot(proposed, client);
  const browser = registered?.browser ?? token();
  // Only an authenticated session can enroll an account in a browser scope.
  await client.query(`INSERT INTO composer_logouts(browser_hash, actor_id)
    VALUES ($1,$2) ON CONFLICT (browser_hash,actor_id) DO NOTHING`, [digest(browser), active.user_id]);
  await client.query('UPDATE sessions SET composer_browser_token=$2 WHERE token_hash=$1', [digest(session), browser]);
  return browser;
}
