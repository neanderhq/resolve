'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function ReportExportButton({ url, filename, children }: { url: string; filename: string; children: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function download() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(url, { method: 'POST' });
      if (!response.ok) throw new Error('Report export failed');
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid gap-1"><Button type="button" variant="secondary" disabled={busy} aria-busy={busy} onClick={download}><Download aria-hidden="true" />{children}</Button>
    {failed && <p role="alert" className="text-xs text-destructive">Could not download the report. Try again.</p>}</div>;
}
