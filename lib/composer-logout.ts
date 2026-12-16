const recoveryPrefix = 'resolve:composer:';
const logoutEvent = 'resolve:composer-logout';

export async function readComposerLogouts(): Promise<Record<string, string>> {
  const response = await fetch('/api/composer-logout', { cache: 'no-store' });
  if (!response.ok) throw new Error('Browser recovery could not be verified.');
  return response.json();
}

export function currentComposerRecovery(key: string, generation: string | null) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  try {
    // Existing drafts have no generation and remain eligible until explicit logout.
    if (raw.length <= 150000 && (JSON.parse(raw)?.logoutGeneration ?? null) === generation) return raw;
  } catch { /* Discard malformed recovery. */ }
  sessionStorage.removeItem(key);
  return null;
}

function recoveryEntries() {
  return Object.keys(sessionStorage).filter(key => key.startsWith(recoveryPrefix))
    .map(key => ({ key, actorId: key.slice(recoveryPrefix.length).split(':', 1)[0] }));
}

export async function pruneComposerRecovery() {
  try {
    const entries = recoveryEntries().map(entry => ({ ...entry, raw: sessionStorage.getItem(entry.key) }));
    if (!entries.length) return;
    const generations = await readComposerLogouts();
    for (const { key, actorId, raw } of entries) {
      if (sessionStorage.getItem(key) === raw) currentComposerRecovery(key, generations[actorId] ?? null);
    }
  } catch { /* Keep recovery when the server or browser storage is unavailable. */ }
}

export function notifyComposerLogout(actors: string[]) {
  try {
    for (const { key, actorId } of recoveryEntries()) {
      if (actors.includes(actorId)) sessionStorage.removeItem(key);
    }
  } catch { /* Returning pages can still verify with the server. */ }
  window.dispatchEvent(new Event(logoutEvent));
  try { localStorage.setItem(logoutEvent, crypto.randomUUID()); }
  catch { /* BroadcastChannel can still reach open tabs. */ }
  try {
    const channel = new BroadcastChannel(logoutEvent);
    channel.postMessage(null);
    channel.close();
  } catch { /* Pages verify when they become visible again. */ }
}

export function watchComposerLogout(check: () => void) {
  function onStorage(event: StorageEvent) { if (event.key === logoutEvent) check(); }
  function onVisibility() { if (document.visibilityState === 'visible') check(); }
  window.addEventListener(logoutEvent, check);
  window.addEventListener('pageshow', check);
  window.addEventListener('focus', check);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(logoutEvent);
    channel.onmessage = check;
  } catch { /* Storage events can still reach open tabs. */ }
  return () => {
    window.removeEventListener(logoutEvent, check);
    window.removeEventListener('pageshow', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
  };
}
