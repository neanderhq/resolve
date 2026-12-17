const legacyLogoutPrefix = 'resolve:composer-legacy-logout:';

function openEvidence(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('resolve-composer-legacy-logout', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('signed-out'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function evidenceTransaction<Result>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<Result>): Promise<Result> {
  const db = await openEvidence();
  try {
    const tx = db.transaction('signed-out', mode);
    const complete = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const [result] = await Promise.all([work(tx.objectStore('signed-out')), complete]);
    return result;
  } finally { db.close(); }
}

function logoutTime(value: unknown) {
  const time = value === true ? 1 : Number(value);
  return Number.isSafeInteger(time) && time > 0 ? time : 0;
}

export async function recordComposerLogout(actors: string[], signedOutAt: number) {
  if (!actors.length) return;
  for (const actor of actors) {
    try {
      const key = legacyLogoutPrefix + actor;
      if (logoutTime(localStorage.getItem(key)) < signedOutAt) localStorage.setItem(key, String(signedOutAt));
    } catch { /* IndexedDB is independent. */ }
  }
  try {
    await evidenceTransaction('readwrite', async store => {
      await Promise.all(actors.map(actor => new Promise<void>((resolve, reject) => {
        const request = store.get(actor);
        request.onsuccess = () => {
          if (logoutTime(request.result) < signedOutAt) store.put(signedOutAt, actor);
          resolve();
        };
        request.onerror = () => reject(request.error);
      })));
    });
  } catch { /* localStorage or the bound server state may still verify logout. */ }
}

export async function readBrowserComposerLogouts(actors: string[]) {
  const signedOut = new Map<string, number>();
  const uniqueActors = [...new Set(actors)];
  for (const actor of uniqueActors) {
    try {
      signedOut.set(actor, logoutTime(localStorage.getItem(legacyLogoutPrefix + actor)));
    } catch { /* Check IndexedDB when localStorage is unavailable. */ }
  }
  if (uniqueActors.length) {
    try {
      await evidenceTransaction('readonly', async store => {
        await Promise.all(uniqueActors.map(actor => new Promise<void>((resolve, reject) => {
          const request = store.get(actor);
          request.onsuccess = () => {
            signedOut.set(actor, Math.max(signedOut.get(actor) ?? 0, logoutTime(request.result)));
            resolve();
          };
          request.onerror = () => reject(request.error);
        })));
      });
    } catch { /* Unavailable evidence alone does not establish a logout. */ }
  }
  return signedOut;
}
