'use client';
import { useRef } from 'react';
import { Select, type Option } from '@/components/ui/select';
import { ActionForm } from './forms';

/** A setting that is saved as soon as it is chosen. */
export function SavingSelect({ operation, name, value, label, options, fields }: { operation: string; name: string; value: string; label: string; options: Option[]; fields: Record<string, string> }) {
  const send = useRef<HTMLButtonElement>(null);
  return <ActionForm operation={operation} stay className="gap-2 sm:w-72">
    {Object.entries(fields).map(([key, own]) => <input key={key} type="hidden" name={key} value={own} />)}
    <Select name={name} aria-label={label} defaultValue={value} options={options} onValueChange={() => setTimeout(() => send.current?.click())} />
    <button ref={send} hidden />
  </ActionForm>;
}
