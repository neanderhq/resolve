'use client';
import { useState } from 'react';
import { SettingRow } from '@/components/house/setting-row';
import { Switch } from '@/components/ui/switch';
import { useSettle } from './settle.ts';
import { say } from './toast';

/** One setting that is on or off. It moves at once, and moves back when it could not be saved. */
export function SavingSwitch({ operation, name, on, id, label, help, fields = {} }: { operation: string; name: string; on: boolean; id: string; label: string; help?: string; fields?: Record<string, string> }) {
  const [shown, setShown] = useState(on), [seen, setSeen] = useState(on), [error, setError] = useState(''), [busy, setBusy] = useState(false), [, settle] = useSettle();
  if (seen !== on) { setSeen(on); setShown(on); }
  async function save(next: boolean) {
    if (busy) return;
    setShown(next); setError(''); setBusy(true);
    let problem = '';
    try {
      const reply = await fetch(`/api/actions/${operation}`, { method: 'POST', body: new URLSearchParams({ ...fields, [name]: next ? 'yes' : 'no' }) });
      if (!reply.ok) problem = (await reply.json()).error || 'Something went wrong. Please try again.';
    } catch { problem = 'Could not reach Neander Customer Help Desk. Check your connection and try again.'; }
    if (problem) { setBusy(false); setShown(!next); setError(problem); return; }
    settle(window.location.pathname + window.location.search, () => { setBusy(false); say('Saved'); });
  }
  return <SettingRow id={id} label={label} help={help} error={error || undefined} control="switch"><Switch id={id} aria-describedby={help ? `${id}-help` : undefined} aria-busy={busy} checked={shown} onCheckedChange={next => void save(next)} /></SettingRow>;
}
