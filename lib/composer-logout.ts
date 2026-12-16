const recoveryPrefix = 'resolve:composer:';
const logoutEvent = 'resolve:composer-logout';
const logoutMarkerPrefix = logoutEvent + ':';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const generationFormat = /^\d{16}-[a-f0-9-]{36}$/;
export const composerLogoutMaxAge = 400 * 24 * 60 * 60;

export function composerLogoutActors(...ids: unknown[]) {
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && uuid.test(id)))];
}

export function composerLogoutCookie(actorId: string, secure: boolean) {
  return `${secure ? '__Host-' : ''}resolve_composer_logout_${actorId}`;
}

export function newComposerLogoutGeneration() {
  return `${String(Date.now()).padStart(16, '0')}-${crypto.randomUUID()}`;
}

function newerGeneration(first: string | null, second: string | null) {
  if (first === null) return second;
  if (second === null) return first;
  return first > second ? first : second;
}

function validGeneration(value: string | null | undefined) {
  return value && generationFormat.test(value) ? value : null;
}

function storedLogoutGeneration(actorId: string) {
  try { return validGeneration(localStorage.getItem(logoutMarkerPrefix + actorId)); }
  catch { return null; }
}

export function composerLogoutGeneration(actorId: string): string | null {
  const prefix = composerLogoutCookie(actorId, location.protocol === 'https:') + '=';
  let cookieGeneration: string | null = null;
  try {
    cookieGeneration = validGeneration(document.cookie.split(';').map(cookie => cookie.trim())
      .find(cookie => cookie.startsWith(prefix))?.slice(prefix.length));
  } catch { /* The persistent browser marker can still be read. */ }
  // When both stores are readable, a stale value in either store must not hide a later logout.
  return newerGeneration(cookieGeneration, storedLogoutGeneration(actorId));
}

export function currentComposerRecovery(key: string, generation: string | null) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  try {
    // Legacy records predate the first logout marker and remain valid until it changes.
    if (raw.length <= 150000 && (JSON.parse(raw)?.logoutGeneration ?? null) === generation) return raw;
  } catch { /* Remove unreadable recovery. */ }
  sessionStorage.removeItem(key);
  return null;
}

export function pruneComposerRecovery(forceActors: readonly string[] = []) {
  try {
    const generations = new Map<string, string | null>();
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(recoveryPrefix)) continue;
      const actorId = key.slice(recoveryPrefix.length).split(':', 1)[0];
      if (forceActors.includes(actorId)) {
        sessionStorage.removeItem(key);
        continue;
      }
      let generation = generations.get(actorId);
      if (generation === undefined) {
        generation = composerLogoutGeneration(actorId);
        generations.set(actorId, generation);
      }
      currentComposerRecovery(key, generation);
    }
  } catch { /* Browser storage may be unavailable. */ }
}

export function notifyComposerLogout(actors: string[], generation: string) {
  pruneComposerRecovery(actors);
  for (const actorId of actors) {
    try {
      const previous = storedLogoutGeneration(actorId);
      if (newerGeneration(previous, generation) !== previous) localStorage.setItem(logoutMarkerPrefix + actorId, generation);
    } catch { /* The server cookie can still be used by returning tabs. */ }
  }
  // Live notices also clear open tabs when neither persistent write succeeds.
  const forceActors = actors.filter(actorId => composerLogoutGeneration(actorId) !== generation);
  window.dispatchEvent(new CustomEvent(logoutEvent, { detail: actors }));
  try {
    localStorage.setItem(logoutEvent, JSON.stringify({ generation, forceActors }));
    localStorage.removeItem(logoutEvent);
  } catch { /* BroadcastChannel also reaches open tabs. */ }
  try {
    const channel = new BroadcastChannel(logoutEvent);
    try { channel.postMessage({ forceActors }); }
    finally { channel.close(); }
  } catch { /* Returning tabs check the cookie directly. */ }
}

export function watchComposerLogout(check: (forceActors?: string[]) => void) {
  function onLocal(event: Event) { check((event as CustomEvent<string[]>).detail); }
  function onReturn() { check(); }
  function onVisibility() { if (document.visibilityState === 'visible') check(); }
  function onMessage(data: { forceActors?: string[] } | null) {
    if (Array.isArray(data?.forceActors)) check(data.forceActors);
  }
  function onStorage(event: StorageEvent) {
    if (event.key?.startsWith(logoutMarkerPrefix) && event.newValue) {
      check();
      return;
    }
    if (event.key !== logoutEvent || !event.newValue) return;
    try { onMessage(JSON.parse(event.newValue)); } catch { /* Ignore malformed notices. */ }
  }
  window.addEventListener(logoutEvent, onLocal);
  window.addEventListener('pageshow', onReturn);
  window.addEventListener('focus', onReturn);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(logoutEvent);
    channel.onmessage = event => onMessage(event.data);
  } catch { /* Returning tabs read the persistent markers. */ }
  return () => {
    window.removeEventListener(logoutEvent, onLocal);
    window.removeEventListener('pageshow', onReturn);
    window.removeEventListener('focus', onReturn);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
  };
}
