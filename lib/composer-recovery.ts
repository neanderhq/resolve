export type ComposerInput = Record<string, string>;
export type ComposerRecovery = { body: string; mentions: string[]; baseVersion: number; draftVersion: number; submission: ComposerInput | null; saveAttempt: ComposerInput | null };
const composerPrefix = 'resolve:composer:';
const composerLogoutPrefix = 'resolve:composer-logout:';
const composerLogoutEvent = 'resolve:composer-logout';
const maxRecoveryLength = 150000;

export function composerLogoutGeneration(actorId: string) {
  try { return window.localStorage.getItem(composerLogoutPrefix + actorId); }
  catch { return undefined; }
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

export function pruneComposerRecovery(actorId?: string) {
  const prefix = actorId ? `${composerPrefix}${actorId}:` : composerPrefix;
  try {
    const storage = window.sessionStorage;
    for (const key of Object.keys(storage)) {
      if (key.startsWith(prefix)) {
        const owner = actorId ?? key.slice(composerPrefix.length).split(':', 1)[0];
        readCurrentComposerRecovery(storage, key, composerLogoutGeneration(owner));
      }
    }
  } catch { /* Storage may be unavailable. */ }
}

export function publishComposerLogout(actorId: string) {
  try { window.localStorage.setItem(composerLogoutPrefix + actorId, crypto.randomUUID()); }
  catch { /* Still clear the current tab when shared storage is unavailable. */ }
  try {
    const storage = window.sessionStorage;
    const prefix = `${composerPrefix}${actorId}:`;
    for (const key of Object.keys(storage)) {
      if (key.startsWith(prefix)) storage.removeItem(key);
    }
  } catch { /* Still clear active composers when tab storage is unavailable. */ }
  window.dispatchEvent(new CustomEvent(composerLogoutEvent, { detail: actorId }));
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
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', onVisibilityChange);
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
