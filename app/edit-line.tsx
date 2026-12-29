'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useWindow } from '@/components/ui/dialog';
import { ActionForm } from './forms';

/** One value that reads as text. The pencil turns it into a line to type in, in the same place. */
export function EditLine({ operation, name, value, label, fields = {}, maxLength = 200 }: { operation: string; name: string; value: string; label: string; fields?: Record<string, string>; maxLength?: number }) {
  const [editing, setEditing] = useState(false), pencil = useRef<HTMLButtonElement>(null), field = useRef<HTMLInputElement>(null), was = useRef(false), surrounding = useWindow();
  useEffect(() => {
    if (editing) { field.current?.focus(); field.current?.select(); } else if (was.current) pencil.current?.focus();
    was.current = editing;
  }, [editing]);
  const cancel = () => { surrounding?.saved(false); setEditing(false); };
  if (!editing) return <span className="flex min-h-9 min-w-0 items-center gap-1"><span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
    <Button ref={pencil} type="button" variant="ghost" size="icon" aria-label={`Edit ${label}`} onClick={() => setEditing(true)}><Pencil aria-hidden="true" /></Button></span>;
  return <div data-edit-line="" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>
    <ActionForm operation={operation} stay onSaved={() => setEditing(false)} className="flex flex-wrap items-center gap-1 [&_[aria-live]]:w-full">
      {Object.entries(fields).map(([key, own]) => <input key={key} type="hidden" name={key} value={own} />)}
      <Input ref={field} name={name} defaultValue={value} aria-label={label} maxLength={maxLength} required className="w-72 max-w-full flex-1" />
      <Button variant="ghost" size="icon" aria-label={`Save ${label}`}><Check aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon" aria-label="Cancel" onClick={cancel}><X aria-hidden="true" /></Button>
    </ActionForm></div>;
}
