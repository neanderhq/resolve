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
    const legacy = entries.filter(({ raw }) => isLegacyRecovery(raw));
    const signedOut = notice ? new Set(Object.keys(notice.generations)) : await readLegacyComposerLogouts(legacy.map(entry => entry.actorId));
    for (const { key, actorId, raw } of legacy) {
      if (signedOut.has(actorId) && sessionStorage.getItem(key) === raw) sessionStorage.removeItem(key);
    }
    const { browser, generations } = notice ?? await readComposerLogouts();
    for (const { key, actorId, raw } of entries) {
      const generation = generations[actorId];
      if (generation === undefined || sessionStorage.getItem(key) !== raw) continue;
      if (notice && notice.browser !== storedComposerBrowser()) {
        try { if (!raw || JSON.parse(raw)?.logoutBrowser !== browser) continue; }
        catch { continue; }
      }
      currentComposerRecovery(key, browser, generation);
    }
  } catch { /* Preserve unverified recovery during storage or network failures. */ }
}

export async function notifyComposerLogout(notices: ComposerLogoutSnapshot[]) {
  const evidence = recordLegacyComposerLogout([...new Set(notices.flatMap(notice => Object.keys(notice.generations)))]);
  for (const notice of notices) publishComposerLogout(notice);
  await evidence;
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
