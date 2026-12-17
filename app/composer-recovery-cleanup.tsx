'use client';

import { useEffect } from 'react';
import { pruneComposerRecovery, watchComposerLogout } from '../lib/composer-logout.ts';

export function ComposerRecoveryCleanup() {
  useEffect(() => {
    void pruneComposerRecovery();
    return watchComposerLogout(pruneComposerRecovery);
  }, []);
  return null;
}
