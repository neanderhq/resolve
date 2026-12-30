'use client';
import { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { FilePicker } from '@/components/ui/file-picker';
import { Select } from '@/components/ui/select';
import { ActionForm, SubmitButton } from './forms';

type Kind = 'organizations' | 'contacts' | 'staff';
const names: Record<Kind, string> = { organizations: 'Organizations', contacts: 'Customers', staff: 'Staff' };
const columns: Record<Kind, string> = { organizations: 'One column: name.', contacts: 'Columns: name, email, organization. Import organizations first.', staff: 'Columns: name, email, role.' };

/** The Import button of a list, and its window. */
export function CsvImport({ actorId, label, kinds }: { actorId: string; label: string; kinds: Kind[] }) {
  return <Modal at="import" look="secondary" label={label} icon={<Upload aria-hidden="true" />} title={label} description="From a CSV file with up to 500 rows. One wrong row stops the whole import, so nothing is half done."><ImportForm actorId={actorId} kinds={kinds} /></Modal>;
}
function ImportForm({ actorId, kinds }: { actorId: string; kinds: Kind[] }) {
  const [kind, setKind] = useState(kinds[0]), [csv, setCsv] = useState(''), [error, setError] = useState('');
  const rows = csv.split(/\r?\n/).filter(line => line.trim()).length - 1;
  async function read(file: File | null) {
    setError(''); setCsv('');
    if (!file) return;
    try { if (file.size > 100000) throw new Error('Too large'); setCsv(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())); }
    catch { setError('Choose a CSV file with text only, up to 100 KB.'); }
  }
  return <ActionForm operation="ops-import" stay layout="window" actions={<SubmitButton pending="Importing…" disabled={!csv}>Import</SubmitButton>}>
    <input type="hidden" name="actor_id" value={actorId} /><input type="hidden" name="csv" value={csv} />
    {kinds.length > 1 ? <Field label="Who is in the file"><Select name="kind" value={kind} onValueChange={value => setKind(value as Kind)} options={kinds.map(value => ({ value, label: names[value] }))} /></Field> : <input type="hidden" name="kind" value={kind} />}
    <FilePicker label="CSV file" hint={`${columns[kind]} Up to 100 KB.`} accept=".csv,text/csv" note={rows > 0 ? `${rows} ${rows === 1 ? 'row' : 'rows'}` : undefined} onPick={read} />
    {error && <Notice tone="critical" role="alert">{error}</Notice>}
    <Button variant="secondary" className="w-fit" asChild><a href={`/samples/${kind}.csv`} download><Download aria-hidden="true" />Download a sample</a></Button>
    {kind !== 'organizations' && <p className="text-xs text-muted-foreground">New accounts have no password, and no email is sent.</p>}
  </ActionForm>;
}
