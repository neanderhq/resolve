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

export async function recordLegacyComposerLogout(actors: string[]) {
  if (!actors.length) return;
  for (const actor of actors) {
    try { localStorage.setItem(legacyLogoutPrefix + actor, '1'); } catch { /* IndexedDB is independent. */ }
  }
  try {
    await evidenceTransaction('readwrite', async store => {
      for (const actor of actors) store.put(true, actor);
    });
  } catch { /* localStorage or the bound server state may still verify logout. */ }
}

export async function readLegacyComposerLogouts(actors: string[]) {
  const signedOut = new Set<string>();
  const remaining = [...new Set(actors)].filter(actor => {
    try {
      if (localStorage.getItem(legacyLogoutPrefix + actor) === '1') {
        signedOut.add(actor);
        return false;
      }
    } catch { /* Check IndexedDB when localStorage is unavailable. */ }
    return true;
  });
  if (remaining.length) {
    try {
      await evidenceTransaction('readonly', async store => {
        await Promise.all(remaining.map(actor => new Promise<void>((resolve, reject) => {
          const request = store.get(actor);
          request.onsuccess = () => {
            if (request.result === true) signedOut.add(actor);
            resolve();
          };
          request.onerror = () => reject(request.error);
        })));
      });
    } catch { /* Unavailable evidence alone does not establish a logout. */ }
  }
  return signedOut;
}
