'use client';
import { useEffect } from 'react';
import { onComposerRecoveryChange, pruneComposerRecovery } from '../lib/composer-recovery.ts';

export function ComposerRecoveryCleanup() {
  useEffect(() => {
    const stopListening = onComposerRecoveryChange(pruneComposerRecovery);
    pruneComposerRecovery();
    return stopListening;
  }, []);
  return null;
}
