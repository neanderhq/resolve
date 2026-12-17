import { readLegacyComposerLogouts, recordLegacyComposerLogout } from './composer-legacy-logout.ts';

const recoveryPrefix = 'resolve:composer:';
const browserKey = 'resolve:composer-browser';
const logoutEvent = 'resolve:composer-logout';

export type ComposerLogoutSnapshot = { browser: string; generations: Record<string, number> };

export function storedComposerBrowser() {
  try { return sessionStorage.getItem(browserKey) ?? undefined; }
  catch { return undefined; }
}

export async function readComposerLogouts(browser = storedComposerBrowser()): Promise<ComposerLogoutSnapshot> {
  const headers = browser ? { 'X-Resolve-Composer-Browser': browser } : undefined;
  const response = await fetch('/api/composer-logout', { cache: 'no-store', headers });
  if (!response.ok) throw new Error('Browser recovery could not be verified.');
  const snapshot: ComposerLogoutSnapshot = await response.json();
  try {
    if (!storedComposerBrowser()) sessionStorage.setItem(browserKey, snapshot.browser);
  } catch { /* The same-origin cookie may still identify this browser. */ }
  return snapshot;
}

export function currentComposerRecovery(key: string, browser: string, generation: number) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  try {
    if (raw.length <= 150000) {
      const record = JSON.parse(raw);
      const savedGeneration = record?.logoutGeneration ?? 0;
      if (record?.logoutBrowser && record.logoutBrowser !== browser) return null;
      if (savedGeneration === generation) return raw;
      // A delayed status response or notification must not delete a newer draft.
      if (typeof savedGeneration === 'number' && savedGeneration > generation) return null;
    }
  } catch { /* Discard malformed recovery. */ }
  sessionStorage.removeItem(key);
  return null;
}

function recoveryEntries() {
  return Object.keys(sessionStorage).filter(key => key.startsWith(recoveryPrefix))
    .map(key => ({ key, actorId: key.slice(recoveryPrefix.length).split(':', 1)[0] }));
}

function recoveryBinding(raw: string | null): string | undefined {
  if (!raw || raw.length > 150000) return undefined;
  try {
    const binding: unknown = JSON.parse(raw)?.logoutBrowser;
    if (typeof binding === 'string' && /^[a-f0-9]{64}$/.test(binding)) return binding;
  } catch { /* Invalid records have no verifiable binding. */ }
}

function isLegacyRecovery(raw: string | null) {
  if (!raw || raw.length > 150000) return false;
  try {
    const record = JSON.parse(raw);
    return Boolean(record && !record.logoutBrowser && (record.logoutGeneration ?? null) === null);
  } catch { return false; }
}

export async function discardLegacyComposerRecovery(key: string, actorId: string) {
  const raw = sessionStorage.getItem(key);
  if (!isLegacyRecovery(raw)) return;
  const signedOut = await readLegacyComposerLogouts([actorId]);
  if (signedOut.has(actorId) && sessionStorage.getItem(key) === raw) sessionStorage.removeItem(key);
}

export async function pruneComposerRecovery(notice?: ComposerLogoutSnapshot) {
  try {
    const entries = recoveryEntries().map(entry => ({ ...entry, raw: sessionStorage.getItem(entry.key) }));
    if (!entries.length) {
      if (!notice && !storedComposerBrowser()) await readComposerLogouts();
      return;
    }
    const legacy = entries.filter(({ raw }) => isLegacyRecovery(raw));
    const signedOut = notice ? new Set(Object.keys(notice.generations)) : await readLegacyComposerLogouts(legacy.map(entry => entry.actorId));
    for (const { key, actorId, raw } of legacy) {
      if (signedOut.has(actorId) && sessionStorage.getItem(key) === raw) sessionStorage.removeItem(key);
    }
    const byBinding = new Map<string | undefined, typeof entries>();
    for (const entry of entries) {
      const binding = recoveryBinding(entry.raw);
      if (notice && binding !== notice.browser) continue;
      const group = byBinding.get(binding) ?? [];
      group.push(entry);
      byBinding.set(binding, group);
    }
    await Promise.allSettled([...byBinding].map(async ([binding, records]) => {
      const { browser, generations } = notice ?? await readComposerLogouts(binding);
      if (binding !== undefined && browser !== binding) return;
      for (const { key, actorId, raw } of records) {
        const generation = generations[actorId];
        if (generation !== undefined && sessionStorage.getItem(key) === raw) currentComposerRecovery(key, browser, generation);
      }
    }));
  } catch { /* Preserve unverified recovery during storage or network failures. */ }
}

export async function notifyComposerLogout(notices: ComposerLogoutSnapshot[], legacyActors: string[]) {
  const evidence = recordLegacyComposerLogout(legacyActors);
  for (const notice of notices) publishComposerLogout(notice);
  await evidence;
  // Legacy-only sign-out has no bound notification. Clear this tab before the
  // redirect, and let dormant tabs read the persisted marker on return.
  try {
    for (const { key, actorId } of recoveryEntries()) {
      if (legacyActors.includes(actorId) && isLegacyRecovery(sessionStorage.getItem(key))) sessionStorage.removeItem(key);
    }
  } catch { /* Account and bound server state remain available. */ }
}

function publishComposerLogout(notice: ComposerLogoutSnapshot) {
  void pruneComposerRecovery(notice);
  window.dispatchEvent(new CustomEvent(logoutEvent, { detail: notice }));
  try {
    localStorage.setItem(logoutEvent, JSON.stringify(notice));
    localStorage.removeItem(logoutEvent);
  } catch { /* BroadcastChannel can still reach open tabs. */ }
  try {
    const channel = new BroadcastChannel(logoutEvent);
    channel.postMessage(notice);
    channel.close();
  } catch { /* Pages verify when they become visible again. */ }
}

export function watchComposerLogout(check: (notice?: ComposerLogoutSnapshot) => void) {
  function onMessage(data: unknown) {
    if (!data || typeof data !== 'object' || !('browser' in data) || typeof data.browser !== 'string'
      || !('generations' in data) || !data.generations || typeof data.generations !== 'object') return;
    const generations = Object.fromEntries(Object.entries(data.generations)
      .filter(([, generation]) => Number.isSafeInteger(generation) && generation > 0));
    check({ browser: data.browser, generations });
  }
  function onLocal(event: Event) { onMessage((event as CustomEvent).detail); }
  function onStorage(event: StorageEvent) {
    if (event.key !== logoutEvent || !event.newValue) return;
    try { onMessage(JSON.parse(event.newValue)); } catch { /* Ignore malformed notices. */ }
  }
  function onReturn() { check(); }
  function onVisibility() { if (document.visibilityState === 'visible') check(); }
  window.addEventListener(logoutEvent, onLocal);
  window.addEventListener('pageshow', onReturn);
  window.addEventListener('focus', onReturn);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(logoutEvent);
    channel.onmessage = event => onMessage(event.data);
  } catch { /* Storage events can still reach open tabs. */ }
  return () => {
    window.removeEventListener(logoutEvent, onLocal);
    window.removeEventListener('pageshow', onReturn);
    window.removeEventListener('focus', onReturn);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
  };
}
