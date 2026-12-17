import { readBrowserComposerLogouts, recordComposerLogout } from './composer-legacy-logout.ts';

const recoveryPrefix = 'resolve:composer:';
const browserKey = 'resolve:composer-browser';
const logoutEvent = 'resolve:composer-logout';

export type ComposerLogoutSnapshot = { browser: string; generations: Record<string, number> };
export type ComposerLogoutNotice = { snapshots: ComposerLogoutSnapshot[]; actors: string[]; signedOutAt: number };

export function composerPredatesLogout(openedAt: number, signedOutAt: number) {
  return signedOutAt > 1 && openedAt <= signedOutAt;
}

export async function browserComposerLogout(actorId: string) {
  return (await readBrowserComposerLogouts([actorId])).get(actorId) ?? 0;
}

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

function discardRecoveryBeforeLogout(key: string, raw: string | null, signedOutAt: number) {
  if (!raw || !signedOutAt || raw.length > 150000 || sessionStorage.getItem(key) !== raw) return;
  try {
    const parsed = JSON.parse(raw);
    const openedAt = typeof parsed?.openedAt === 'number' ? parsed.openedAt : 0;
    if (composerPredatesLogout(openedAt, signedOutAt) || isLegacyRecovery(raw)) sessionStorage.removeItem(key);
  } catch { /* Unreadable recovery cannot be restored. */ }
}

export function discardSignedOutComposerRecovery(key: string, signedOutAt: number) {
  discardRecoveryBeforeLogout(key, sessionStorage.getItem(key), signedOutAt);
}

export async function pruneComposerRecovery(notice?: ComposerLogoutNotice) {
  try {
    const entries = recoveryEntries().map(entry => ({ ...entry, raw: sessionStorage.getItem(entry.key) }));
    if (!entries.length) {
      if (!notice && !storedComposerBrowser()) await readComposerLogouts();
      return;
    }
    const signOuts = notice
      ? new Map(notice.actors.map(actor => [actor, notice.signedOutAt]))
      : await readBrowserComposerLogouts(entries.map(entry => entry.actorId));
    const byBinding = new Map<string | undefined, typeof entries>();
    for (const entry of entries) {
      discardRecoveryBeforeLogout(entry.key, entry.raw, signOuts.get(entry.actorId) ?? 0);
      if (sessionStorage.getItem(entry.key) !== entry.raw) continue;
      const binding = recoveryBinding(entry.raw);
      const group = byBinding.get(binding) ?? [];
      group.push(entry);
      byBinding.set(binding, group);
    }
    await Promise.allSettled([...byBinding].map(async ([binding, records]) => {
      const snapshot = notice ? notice.snapshots.find(item => item.browser === binding) : await readComposerLogouts(binding);
      if (!snapshot || (binding !== undefined && snapshot.browser !== binding)) return;
      for (const { key, actorId, raw } of records) {
        const generation = snapshot.generations[actorId];
        if (generation !== undefined && sessionStorage.getItem(key) === raw) currentComposerRecovery(key, snapshot.browser, generation);
      }
    }));
  } catch { /* Preserve unverified recovery during storage or network failures. */ }
}

export async function notifyComposerLogout(notice: ComposerLogoutNotice) {
  const evidence = recordComposerLogout(notice.actors, notice.signedOutAt);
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
  await evidence;
}

export function watchComposerLogout(check: (notice?: ComposerLogoutNotice) => void) {
  function onMessage(data: unknown) {
    if (!data || typeof data !== 'object') return;
    const { snapshots, actors, signedOutAt } = data as Partial<ComposerLogoutNotice>;
    if (!Array.isArray(snapshots) || !Array.isArray(actors) || actors.some(actor => typeof actor !== 'string')
      || typeof signedOutAt !== 'number' || !Number.isSafeInteger(signedOutAt) || signedOutAt <= 1) return;
    const verified = snapshots.filter(snapshot => snapshot && typeof snapshot.browser === 'string' && snapshot.generations
      && typeof snapshot.generations === 'object');
    check({ snapshots: verified, actors, signedOutAt });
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
