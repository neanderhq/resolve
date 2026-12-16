const recoveryPrefix = 'resolve:composer:';
const logoutChannel = 'resolve:composer-logout';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const composerGenerationMaxAge = 400 * 24 * 60 * 60;
type LogoutNotice = { actors: string[]; uncertain: string[] };

export function composerGenerationCookie(actorId: string, secure: boolean) {
  return `${secure ? '__Host-' : ''}resolve_composer_${actorId}`;
}

export function composerLogoutActors(...ids: unknown[]) {
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && uuid.test(id)))];
}

export function composerRecoveryKey(actorId: string, ticketId: string, kind: string) {
  return `${recoveryPrefix}${actorId}:${ticketId}:${kind}`;
}

export function readComposerGeneration(actorId: string) {
  const prefix = composerGenerationCookie(actorId, location.protocol === 'https:') + '=';
  try {
    const value = document.cookie.split(';').map(cookie => cookie.trim()).find(cookie => cookie.startsWith(prefix))?.slice(prefix.length);
    if (value && uuid.test(value)) return value;
  } catch { /* Recovery requires a readable generation. */ }
}

function writeComposerGeneration(actorId: string, generation: string) {
  const secure = location.protocol === 'https:';
  document.cookie = `${composerGenerationCookie(actorId, secure)}=${generation}; Max-Age=${composerGenerationMaxAge}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function composerGeneration(actorId: string) {
  const current = readComposerGeneration(actorId);
  if (current) return current;
  // Missing or expired cookies invalidate earlier records, including entries
  // from before cookie tracking.
  writeComposerGeneration(actorId, crypto.randomUUID());
  const observed = readComposerGeneration(actorId);
  if (!observed) throw new Error('Composer generation unavailable');
  return observed;
}

export function currentComposerRecovery(key: string, generation: string | undefined) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  try {
    if (generation && raw.length <= 150000 && JSON.parse(raw)?.logoutGeneration === generation) return raw;
  } catch { /* Discard malformed recovery. */ }
  sessionStorage.removeItem(key);
  return null;
}

function recoveryEntries() {
  return Object.keys(sessionStorage).filter(key => key.startsWith(recoveryPrefix))
    .map(key => ({ key, actorId: key.slice(recoveryPrefix.length).split(':', 1)[0] }));
}

export function pruneComposerRecovery(actors?: string[], uncertain: string[] = []) {
  try {
    const generations = new Map<string, string | undefined>();
    for (const { key, actorId } of recoveryEntries()) {
      if (actors && !actors.includes(actorId)) continue;
      if (!generations.has(actorId)) generations.set(actorId, readComposerGeneration(actorId));
      currentComposerRecovery(key, uncertain.includes(actorId) ? undefined : generations.get(actorId));
    }
  } catch { /* Account drafts remain available. */ }
}

export function clearComposerRecoveryOnLogout(actors: string[], generation: string) {
  // The logout response has already rotated the cookie. Live notices also clear
  // affected tabs if the browser rejected the response cookie.
  const uncertain = actors.filter(actorId => readComposerGeneration(actorId) !== generation);
  const notice: LogoutNotice = { actors, uncertain };
  pruneComposerRecovery(actors, actors);
  window.dispatchEvent(new CustomEvent(logoutChannel, { detail: notice }));
  try {
    localStorage.setItem(logoutChannel, JSON.stringify({ ...notice, generation }));
    localStorage.removeItem(logoutChannel);
  } catch { /* BroadcastChannel can still deliver the notice. */ }
  try {
    const channel = new BroadcastChannel(logoutChannel);
    try { channel.postMessage(notice); }
    finally { channel.close(); }
  } catch { /* Returning tabs check the cookie directly. */ }
}

export function watchComposerLogout(check: (actors?: string[], uncertain?: string[]) => void) {
  function onNotice(data: LogoutNotice) {
    if (Array.isArray(data?.actors) && Array.isArray(data?.uncertain)) check(data.actors, data.uncertain);
  }
  function onLocal(event: Event) { onNotice((event as CustomEvent<LogoutNotice>).detail); }
  function onReturn() { check(); }
  function onVisibility() { if (document.visibilityState === 'visible') check(); }
  function onStorage(event: StorageEvent) {
    if (event.key !== logoutChannel || !event.newValue) return;
    try { onNotice(JSON.parse(event.newValue)); } catch { /* Ignore invalid notices. */ }
  }

  window.addEventListener(logoutChannel, onLocal);
  window.addEventListener('pageshow', onReturn);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(logoutChannel);
    channel.onmessage = ({ data }: MessageEvent<LogoutNotice>) => onNotice(data);
  } catch { /* Returning tabs check the cookie directly. */ }
  return () => {
    window.removeEventListener(logoutChannel, onLocal);
    window.removeEventListener('pageshow', onReturn);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
  };
}
