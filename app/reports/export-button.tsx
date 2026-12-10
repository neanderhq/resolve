'use client';

import { useState } from 'react';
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

  return <div><Button type="button" variant="outline" className="report-export-control min-h-11" disabled={busy} onClick={download}>{children}</Button>
    {failed && <p role="alert">Could not download the report. Try again.</p>}</div>;
}
