export type ComposerInput = Record<string, string>;
export type ComposerRecovery = { body: string; mentions: string[]; baseVersion: number; draftVersion: number; submission: ComposerInput | null; saveAttempt: ComposerInput | null };
const composerPrefix = 'resolve:composer:';
const composerLogoutPrefix = 'resolve:composer-logout:';
const composerLogoutEvent = 'resolve:composer-logout';
const logoutStore = 'generations';
const maxRecoveryLength = 150000;

export function composerLocalLogoutGeneration(actorId: string) {
  try { return window.localStorage.getItem(composerLogoutPrefix + actorId); }
  catch { return undefined; }
}

async function storedFallbackGeneration(actorId: string, generation?: string) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(composerLogoutEvent, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(logoutStore); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const transaction = database.transaction(logoutStore, generation === undefined ? 'readonly' : 'readwrite');
      const store = transaction.objectStore(logoutStore);
      const request = generation === undefined ? store.get(actorId) : store.put(generation, actorId);
      transaction.oncomplete = () => resolve(typeof request.result === 'string' ? request.result : null);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

export async function composerLogoutGeneration(actorId: string) {
  try {
    const fallback = await storedFallbackGeneration(actorId);
    const local = composerLocalLogoutGeneration(actorId);
    if (local === undefined) return undefined;
    // Either store can advance independently, and both invalidate earlier recovery.
    return fallback === null ? local : `fallback:${fallback}:${local ?? ''}`;
  } catch { return undefined; }
}

export function readCurrentComposerRecovery(storage: Storage, key: string, generation: string | null | undefined) {
  if (generation === undefined) return null;
  const raw = storage.getItem(key);
  if (raw === null) return null;
  try {
    // Legacy entries belong to the generation before the first explicit logout.
    if (raw.length <= maxRecoveryLength && (JSON.parse(raw)?.logoutGeneration ?? null) === generation) return raw;
  } catch { /* Discard malformed recovery. */ }
  storage.removeItem(key);
  return null;
}

export async function pruneComposerRecovery(actorId?: string) {
  const prefix = actorId ? `${composerPrefix}${actorId}:` : composerPrefix;
  try {
    const storage = window.sessionStorage;
    const generations = new Map<string, ReturnType<typeof composerLogoutGeneration>>();
    await Promise.all(Object.keys(storage).filter(key => key.startsWith(prefix)).map(async key => {
      const owner = actorId ?? key.slice(composerPrefix.length).split(':', 1)[0];
      let generation = generations.get(owner);
      if (!generation) {
        generation = composerLogoutGeneration(owner);
        generations.set(owner, generation);
      }
      readCurrentComposerRecovery(storage, key, await generation);
    }));
  } catch { /* Storage may be unavailable. */ }
}

export async function publishComposerLogout(actorId: string) {
  try {
    const storage = window.sessionStorage;
    const prefix = `${composerPrefix}${actorId}:`;
    for (const key of Object.keys(storage)) {
      if (key.startsWith(prefix)) storage.removeItem(key);
    }
  } catch { /* Still clear active composers when tab storage is unavailable. */ }
  window.dispatchEvent(new CustomEvent(composerLogoutEvent, { detail: actorId }));

  let generation: string | undefined;
  try {
    generation = crypto.randomUUID();
    window.localStorage.setItem(composerLogoutPrefix + actorId, generation);
  } catch {
    if (!generation) return;
    // Wait for the durable write before notifying other tabs or navigating away.
    try { await storedFallbackGeneration(actorId, generation); }
    catch { return; }
    try {
      const channel = new BroadcastChannel(composerLogoutEvent);
      try { channel.postMessage(actorId); }
      finally { channel.close(); }
    } catch { /* Returning tabs still check the stored generation. */ }
  }
}

export function onComposerRecoveryChange(check: (actorId?: string) => void) {
  function onStorage(event: StorageEvent) {
    if (event.newValue && event.key?.startsWith(composerLogoutPrefix)) {
      check(event.key.slice(composerLogoutPrefix.length));
    }
  }
  function onPageShow() { check(); }
  function onVisibilityChange() {
    if (document.visibilityState === 'visible') check();
  }
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('visibilitychange', onVisibilityChange);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(composerLogoutEvent);
    channel.onmessage = event => { if (typeof event.data === 'string') check(event.data); };
  } catch { /* Storage and page lifecycle checks still apply. */ }
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    channel?.close();
  };
}

export function onComposerLogout(actorId: string, clear: () => void) {
  function onLogout(event: Event) {
    if ((event as CustomEvent<string>).detail === actorId) clear();
  }
  window.addEventListener(composerLogoutEvent, onLogout);
  return () => window.removeEventListener(composerLogoutEvent, onLogout);
}

const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export function recoverComposer(raw: string | null, ticket: string, actor: string, kind: string): ComposerRecovery | null {
  if (!raw || raw.length > maxRecoveryLength) return null;
  try {
    const saved = JSON.parse(raw);
    if (!saved || typeof saved.body !== 'string' || saved.body.length > 20000 || !Array.isArray(saved.mentions) || saved.mentions.length > 20 || !saved.mentions.every(validId) || new Set(saved.mentions).size !== saved.mentions.length) return null;
    if (!Number.isSafeInteger(saved.baseVersion) || saved.baseVersion < 1 || !Number.isSafeInteger(saved.draftVersion) || saved.draftVersion < 0) return null;
    for (const [field, key] of [['submission', 'submission_id'], ['saveAttempt', 'draft_save_id']]) {
      const input = saved[field];
      if (input === null) continue;
      if (!input || typeof input !== 'object' || Object.values(input).some(value => typeof value !== 'string') || input.ticket_id !== ticket || input.actor_id !== actor || input.kind !== kind || !validId(input[key]) || typeof input.body !== 'string' || input.body.length > 20000 || !/^[1-9]\d*$/.test(input.version)) return null;
      const mentions = JSON.parse(input.mentions ?? '[]');
      if (!Array.isArray(mentions) || mentions.length > 20 || !mentions.every(validId) || new Set(mentions).size !== mentions.length) return null;
      if (field === 'saveAttempt' && !/^\d+$/.test(input.draft_version)) return null;
    }
    return { body: saved.body, mentions: saved.mentions.sort(), baseVersion: saved.baseVersion, draftVersion: saved.draftVersion, submission: saved.submission, saveAttempt: saved.saveAttempt };
  } catch { return null; }
}
