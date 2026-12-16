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
  catch { return undefined; }
}

export function readComposerLogout(actorId: string) {
  const prefix = composerLogoutCookie(actorId, location.protocol === 'https:') + '=';
  let cookieGeneration: string | null | undefined;
  try {
    cookieGeneration = validGeneration(document.cookie.split(';').map(cookie => cookie.trim())
      .find(cookie => cookie.startsWith(prefix))?.slice(prefix.length));
  } catch { /* An unreadable cookie store cannot vouch for a missing marker. */ }
  const localGeneration = storedLogoutGeneration(actorId);
  return {
    generation: newerGeneration(cookieGeneration ?? null, localGeneration ?? null),
    verified: cookieGeneration !== undefined && localGeneration !== undefined,
  };
}

export function composerLoggedOutSince(generation: string | null, openedAt: number) {
  return generation !== null && Number(generation.slice(0, 16)) >= openedAt;
}

export function currentComposerRecovery(key: string, logout: ReturnType<typeof readComposerLogout>) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  try {
    if (logout.verified && raw.length <= 150000) {
      const recovery = JSON.parse(raw);
      const openedAt = recovery?.openedAt;
      // New records use the authenticated page's server time. A marker that
      // predates that page remains old even if it only became readable later.
      if (Number.isSafeInteger(openedAt) && openedAt > 0) {
        if (!composerLoggedOutSince(logout.generation, openedAt)) return raw;
      } else if ((recovery?.logoutGeneration ?? null) === logout.generation) {
        return raw;
      }
    }
  } catch { /* Remove unreadable recovery. */ }
  sessionStorage.removeItem(key);
  return null;
}

export function pruneComposerRecovery(actors: readonly string[] = [], generation?: string, returning = true) {
  try {
    const markers = new Map<string, ReturnType<typeof readComposerLogout>>();
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(recoveryPrefix)) continue;
      const actorId = key.slice(recoveryPrefix.length).split(':', 1)[0];
      if (actors.includes(actorId) && generation === undefined) {
        sessionStorage.removeItem(key);
        continue;
      }
      let logout = markers.get(actorId);
      if (!logout) {
        logout = readComposerLogout(actorId);
        markers.set(actorId, logout);
      }
      if (!logout.verified && !returning && !actors.includes(actorId)) continue;
      currentComposerRecovery(key, generation && actors.includes(actorId)
        ? { ...logout, generation: newerGeneration(logout.generation, generation) }
        : logout);
    }
  } catch { /* Browser storage may be unavailable. */ }
}

export function notifyComposerLogout(actors: string[], generation: string) {
  pruneComposerRecovery(actors);
  for (const actorId of actors) {
    try {
      const previous = storedLogoutGeneration(actorId) ?? null;
      if (newerGeneration(previous, generation) !== previous) localStorage.setItem(logoutMarkerPrefix + actorId, generation);
    } catch { /* The server cookie can still be used by returning tabs. */ }
  }
  window.dispatchEvent(new CustomEvent(logoutEvent, { detail: actors }));
  try {
    localStorage.setItem(logoutEvent, JSON.stringify({ generation, actors }));
    localStorage.removeItem(logoutEvent);
  } catch { /* BroadcastChannel also reaches open tabs. */ }
  try {
    const channel = new BroadcastChannel(logoutEvent);
    try { channel.postMessage({ generation, actors }); }
    finally { channel.close(); }
  } catch { /* Returning tabs check the cookie directly. */ }
}

export function watchComposerLogout(check: (actors: string[], generation: string | undefined, returning: boolean) => void) {
  function onLocal(event: Event) { check((event as CustomEvent<string[]>).detail, undefined, false); }
  function onPageShow(event: PageTransitionEvent) { check([], undefined, event.persisted); }
  function onFocus() { check([], undefined, false); }
  function onVisibility() { if (document.visibilityState === 'visible') check([], undefined, true); }
  function onMessage(data: { generation?: string; actors?: string[] } | null) {
    if (Array.isArray(data?.actors) && validGeneration(data.generation)) check(data.actors, data.generation, false);
  }
  function onStorage(event: StorageEvent) {
    if (event.key?.startsWith(logoutMarkerPrefix) && event.newValue) {
      check([], undefined, false);
      return;
    }
    if (event.key !== logoutEvent || !event.newValue) return;
    try { onMessage(JSON.parse(event.newValue)); } catch { /* Ignore malformed notices. */ }
  }
  window.addEventListener(logoutEvent, onLocal);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('focus', onFocus);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(logoutEvent);
    channel.onmessage = event => onMessage(event.data);
  } catch { /* Returning tabs read the persistent markers. */ }
  return () => {
    window.removeEventListener(logoutEvent, onLocal);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
  };
}
