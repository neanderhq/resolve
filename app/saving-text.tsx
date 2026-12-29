'use client';
import { InlineText } from '@/components/house/inline-text';
import { useWindow } from '@/components/ui/dialog';
import { useSettle } from './settle.ts';
import { say } from './toast';

/** A short text of one record, edited where it stands and saved by itself. */
export function SavingText({ operation, name, value, label, help, fields = {}, maxLength = 200 }: { operation: string; name: string; value: string; label: string; help?: string; fields?: Record<string, string>; maxLength?: number }) {
  const surrounding = useWindow(), [, settle] = useSettle();
  async function save(text: string) {
    let reply: Response, result: { error?: string };
    try { reply = await fetch(`/api/actions/${operation}`, { method: 'POST', body: new URLSearchParams({ ...fields, [name]: text }) }); result = await reply.json(); }
    catch { throw new Error('Could not reach Neander Customer Help Desk. Check your connection and try again.'); }
    if (!reply.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
    // Stay busy until the page shows the new text.
    await new Promise<void>(done => settle(window.location.pathname + window.location.search, done));
    say('Saved');
  }
  return <InlineText id={`${operation}-${name}-${fields.id ?? ''}`} label={label} help={help} value={value} maxLength={maxLength} onSave={save} onDirty={dirty => { if (!dirty) surrounding?.saved(false); }} />;
}
