import type { PoolClient } from 'pg';
import { database } from './db.ts';
import { digest } from './security.ts';

export const COMPOSER_BROWSER_COOKIE = 'resolve_composer_browser';
export const composerBrowserMaxAge = 400 * 24 * 60 * 60;

// This cookie scopes recovery invalidation to one browser and grants no account access.
export function composerBrowserToken(value: string | undefined) {
  return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}

export async function composerLogoutGenerations(browser: string | undefined, client?: PoolClient): Promise<Record<string, string>> {
  if (!browser) return {};
  const { rows } = await (client ?? database()).query<{ actor_id: string; generation: string }>(
    'SELECT actor_id, generation FROM composer_logouts WHERE browser_hash=$1', [digest(browser)],
  );
  return Object.fromEntries(rows.map(row => [row.actor_id, row.generation]));
}
