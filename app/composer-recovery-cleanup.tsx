'use client';
import { useEffect } from 'react';
import { clearComposerRecovery, composerLogoutPrefix } from '../lib/composer-recovery.ts';

export function ComposerRecoveryCleanup() {
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.newValue && event.key?.startsWith(composerLogoutPrefix)) {
        clearComposerRecovery(event.key.slice(composerLogoutPrefix.length));
      }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return null;
}
