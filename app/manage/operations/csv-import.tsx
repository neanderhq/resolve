'use client';
import { useState } from 'react';
import { Notice } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ActionForm, SubmitButton } from '../../forms';

export function CsvImport({ actorId }: { actorId: string }) {
  const [csv, setCsv] = useState(''), [error, setError] = useState('');
  return <ActionForm operation="ops-import" className="max-w-2xl" actions={<SubmitButton pending="Importing…">Validate and import</SubmitButton>}><input type="hidden" name="actor_id" value={actorId} />
    <Field label="Import type"><Select name="kind" options={[{ value: 'organizations', label: 'Organizations' }, { value: 'contacts', label: 'Customer contacts' }, { value: 'staff', label: 'Staff' }]} /></Field>
    <Field label="CSV file (UTF-8, up to 100 KB)"><Input type="file" accept=".csv,text/csv" onChange={async event => {
    const file = event.target.files?.[0]; setError(''); if (!file) return;
    try { if (file.size > 100000) throw new Error('Use a file up to 100 KB.'); setCsv(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())); }
    catch { setCsv(''); setError('Choose a valid UTF-8 CSV file up to 100 KB.'); }
  }} /></Field>
    <Field label="CSV contents"><Textarea name="csv" value={csv} onChange={event => setCsv(event.target.value)} rows={8} maxLength={100000} required /></Field>
    {error && <Notice tone="critical" role="alert">{error}</Notice>}
    <p className="text-xs text-muted-foreground">Up to 500 rows, with the exact column names of the samples. One wrong row stops the whole import. Import organizations before their contacts. New accounts have no password and get no email.</p>
  </ActionForm>;
}
