const recoveryPrefix = 'resolve:composer:';
const logoutChannel = 'resolve:composer-logout';
const generations = 'generations';
type LogoutNotice = { actors: string[]; durable: boolean };
export type ComposerGeneration = { indexed?: string | null; local?: string | null };

const localGenerationKey = (actorId: string) => `${logoutChannel}:${actorId}`;

export function composerRecoveryKey(actorId: string, ticketId: string, kind: string) {
  return `${recoveryPrefix}${actorId}:${ticketId}:${kind}`;
}

async function withGenerations<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => () => T): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(logoutChannel, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(generations); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error('Composer generation database is blocked'));
    };
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(generations, mode);
      transaction.onabort = () => reject(transaction.error);
      const result = run(transaction.objectStore(generations));
      transaction.oncomplete = () => resolve(result());
    });
  } finally {
    db.close();
  }
}

export async function composerGeneration(actorId: string): Promise<ComposerGeneration> {
  const indexed = await withGenerations<string | null>('readonly', store => {
    const request = store.get(actorId);
    return () => request.result ?? null;
  }).catch(() => undefined);
  let local: string | null | undefined;
  try { local = localStorage.getItem(localGenerationKey(actorId)); }
  catch { /* IndexedDB can still supply the generation. */ }
  if (indexed === undefined && local === undefined) throw new Error('Composer generation unavailable');
  return { indexed, local };
}

export function matchesComposerGeneration(saved: ComposerGeneration, current: ComposerGeneration) {
  // Logouts write the same marker to both stores. A readable store with a
  // different marker invalidates recovery even if the other store is stale.
  const indexed = saved.indexed === undefined ? saved.local : saved.indexed;
  const local = saved.local === undefined ? saved.indexed : saved.local;
  return (current.indexed === undefined || current.indexed === indexed)
    && (current.local === undefined || current.local === local);
}

export function currentComposerRecovery(key: string, generation: ComposerGeneration) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  try {
    if (raw.length <= 150000) {
      const saved = JSON.parse(raw)?.generation ?? null;
      // Earlier entries recorded only IndexedDB, or predated logout tracking.
      const recorded = saved === null || typeof saved === 'string' ? { indexed: saved, local: null } : saved;
      if (matchesComposerGeneration(recorded, generation)) return raw;
    }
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
    const entries = recoveryEntries();
    const actors = new Set(entries.map(({ actorId }) => actorId));
    await Promise.all([...actors].map(async actorId => {
      const generation = await composerGeneration(actorId);
      for (const entry of entries) {
        if (entry.actorId === actorId) currentComposerRecovery(entry.key, generation);
      }
    }));
  } catch { /* Recovery stays unavailable while storage cannot be checked. */ }
}

function clearTabRecovery(actorIds: string[]) {
  try {
    for (const { key, actorId } of recoveryEntries()) {
      if (actorIds.includes(actorId)) sessionStorage.removeItem(key);
    }
  } catch { /* The persisted logout generation also invalidates recovery. */ }
}

export async function clearComposerRecoveryOnLogout(actorIds: string[]) {
  clearTabRecovery(actorIds);
  window.dispatchEvent(new CustomEvent(logoutChannel, { detail: actorIds }));
  const generation = crypto.randomUUID();
  let localDurable = true;
  try {
    for (const actorId of actorIds) localStorage.setItem(localGenerationKey(actorId), generation);
  } catch { localDurable = false; }
  let indexedDurable = true;
  try {
    await withGenerations('readwrite', store => {
      for (const actorId of actorIds) store.put(generation, actorId);
      return () => undefined;
    });
  } catch { indexedDurable = false; }

  try {
    const channel = new BroadcastChannel(logoutChannel);
    try { channel.postMessage({ actors: actorIds, durable: localDurable || indexedDurable } satisfies LogoutNotice); }
    finally { channel.close(); }
  } catch { /* Returning tabs still consult the persisted generation. */ }
}

export function watchComposerLogout(check: (clearedActors?: string[], durable?: boolean) => void) {
  function onLocal(event: Event) { check((event as CustomEvent<string[]>).detail, false); }
  function onReturn() { check(); }
  function onVisibility() { if (document.visibilityState === 'visible') check(); }
  function onStorage(event: StorageEvent) {
    if (event.key?.startsWith(`${logoutChannel}:`)) check();
  }

  window.addEventListener(logoutChannel, onLocal);
  window.addEventListener('pageshow', onReturn);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(logoutChannel);
    channel.onmessage = ({ data }: MessageEvent<LogoutNotice>) => {
      if (!Array.isArray(data?.actors)) return;
      if (!data.durable) clearTabRecovery(data.actors);
      check(data.actors, data.durable);
    };
  } catch { /* Returning tabs still consult the persisted generation. */ }
  return () => {
    window.removeEventListener(logoutChannel, onLocal);
    window.removeEventListener('pageshow', onReturn);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
  };
}
