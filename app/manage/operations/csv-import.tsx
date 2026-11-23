'use client';
import { useState } from 'react';
import { ActionForm } from '../../forms';

export function CsvImport({ actorId }: { actorId: string }) {
  const [csv, setCsv] = useState(''), [error, setError] = useState('');
  return <ActionForm operation="ops-import"><input type="hidden" name="actor_id" value={actorId} /><label>Import type<select name="kind"><option value="organizations">Organizations</option><option value="contacts">Customer contacts</option><option value="staff">Staff</option></select></label><label>CSV file (UTF-8, up to 100 KB)<input type="file" accept=".csv,text/csv" onChange={async event => {
    const file = event.target.files?.[0]; setError(''); if (!file) return;
    try { if (file.size > 100000) throw new Error('Use a file up to 100 KB.'); setCsv(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())); }
    catch { setCsv(''); setError('Choose a valid UTF-8 CSV file up to 100 KB.'); }
  }} /></label><label>CSV contents<textarea name="csv" value={csv} onChange={event => setCsv(event.target.value)} rows={8} maxLength={100000} required /></label>{error && <p role="alert">{error}</p>}<p>Insert only, 1–500 rows per batch. Exact headers, all-or-nothing validation, no password columns or account overwrites. Existing organizations must be imported first. New accounts have no password: use the existing recovery flow after approved mail setup; no invitation mail is sent by importing.</p><button className="primary">Validate and import</button></ActionForm>;
}
