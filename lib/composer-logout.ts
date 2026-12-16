const recoveryPrefix = 'resolve:composer:';
const logoutChannel = 'resolve:composer-logout';
const generations = 'generations';
type LogoutNotice = { actors: string[]; durable: boolean };

export function composerRecoveryKey(actorId: string, ticketId: string, kind: string) {
  return `${recoveryPrefix}${actorId}:${ticketId}:${kind}`;
}

async function withGenerations<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => () => T): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(logoutChannel, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(generations); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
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

export function composerGeneration(actorId: string): Promise<string | null> {
  return withGenerations('readonly', store => {
    const request = store.get(actorId);
    return () => request.result ?? null;
  });
}

export function currentComposerRecovery(key: string, generation: string | null) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  try {
    // Entries written before logout tracking belong to the initial generation.
    if (raw.length <= 150000 && (JSON.parse(raw)?.generation ?? null) === generation) return raw;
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
  let durable = true;
  try {
    const generation = crypto.randomUUID();
    await withGenerations('readwrite', store => {
      for (const actorId of actorIds) store.put(generation, actorId);
      return () => undefined;
    });
  } catch { durable = false; }

  try {
    const channel = new BroadcastChannel(logoutChannel);
    try { channel.postMessage({ actors: actorIds, durable } satisfies LogoutNotice); }
    finally { channel.close(); }
  } catch { /* Returning tabs still consult the persisted generation. */ }
}

export function watchComposerLogout(check: (clearedActors?: string[], durable?: boolean) => void) {
  function onLocal(event: Event) { check((event as CustomEvent<string[]>).detail, false); }
  function onReturn() { check(); }
  function onVisibility() { if (document.visibilityState === 'visible') check(); }

  window.addEventListener(logoutChannel, onLocal);
  window.addEventListener('pageshow', onReturn);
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
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
  };
}
