'use client';
import { useEffect, useRef, useState } from 'react';
import { PendingLabel } from '@/components/house/motion';
import { SettingRow } from '@/components/house/setting-row';
import { Button } from '@/components/ui/button';
import { Confirm } from '@/components/ui/dialog';
import { useSettle } from './settle.ts';
import { say } from './toast';

const unreadable = 'This file cannot be opened as a picture. Choose a PNG or JPEG file.', most = 131072;
/** Draws the chosen picture anew as a small PNG, so nothing else from the file is kept. */
async function toLogo(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error('This file is larger than 20 MB. Choose a smaller picture.');
  const address = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = address;
    await picture.decode().catch(() => { throw new Error(unreadable); });
    const { naturalWidth: width, naturalHeight: height } = picture;
    if (!width || !height) throw new Error(unreadable);
    for (const side of [512, 384, 256, 128]) {
      const scale = Math.min(1, side / Math.max(width, height)), canvas = document.createElement('canvas'), pen = canvas.getContext('2d');
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      if (!pen) break;
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/png');
      if ((data.length - data.indexOf(',')) * .75 <= most) return data;
    }
    throw new Error(unreadable);
  } finally { URL.revokeObjectURL(address); }
}

export function LogoField({ name, logo }: { name: string; logo: string | null }) {
  const file = useRef<HTMLInputElement>(null), choose = useRef<HTMLButtonElement>(null), save = useRef<HTMLButtonElement>(null), next = useRef<'choose' | 'save' | null>(null);
  const [picked, setPicked] = useState<string | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState<'open' | 'save' | 'remove' | null>(null), [asking, setAsking] = useState(false), [, settle] = useSettle();
  // The buttons trade places, so the keyboard moves on to the next one.
  useEffect(() => { if (busy || !next.current) return; (next.current === 'save' ? save : choose).current?.focus(); next.current = null; }, [busy, picked]);
  async function open(chosen: File | undefined) {
    if (!chosen) return;
    setBusy('open'); setError(''); setPicked(null);
    try { setPicked(await toLogo(chosen)); next.current = 'save'; }
    catch (failure) { setError(failure instanceof Error ? failure.message : unreadable); next.current = 'choose'; }
    setBusy(null);
  }
  async function send(kind: 'save' | 'remove') {
    setBusy(kind); setError('');
    let problem = '';
    try {
      const reply = await fetch(`/api/actions/company-logo${kind === 'remove' ? '-remove' : ''}`, { method: 'POST', body: new URLSearchParams(kind === 'save' ? { image: picked!.slice(picked!.indexOf(',') + 1) } : {}) });
      if (!reply.ok) problem = (await reply.json()).error || 'Something went wrong. Please try again.';
    } catch { problem = 'Could not reach Neander Customer Help Desk. Check your connection and try again.'; }
    if (problem) { setBusy(null); setError(problem); return; }
    settle(window.location.pathname, () => { next.current = 'choose'; setBusy(null); setPicked(null); say(kind === 'save' ? 'Logo saved' : 'Logo removed'); });
  }
  const drop = () => { next.current = 'choose'; setPicked(null); setError(''); };
  // Nothing saved is lost when only a new picture goes away. A saved logo cannot come back, so that asks first.
  const remove = <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => logo ? setAsking(true) : drop()}><PendingLabel busy={busy === 'remove'} label="Remove" pending="Removing…" /></Button>;
  const shown = picked ?? logo;
  return <SettingRow id="logo" label="Logo" help="Shown in the side panel, the help centre and your emails. A square picture works best." error={error || undefined}>
    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-3 max-md:justify-start">
      <span className="grid size-14 flex-none place-items-center overflow-hidden rounded-lg border border-edge bg-muted text-lg font-semibold">{shown ? <img src={shown} alt={picked ? 'Preview of the new logo' : 'Current logo'} className="size-full bg-white object-contain" /> : <span aria-hidden="true">{(name.trim()[0] ?? '').toUpperCase()}</span>}</span>
      <div className="flex flex-wrap gap-2">{picked ? <>
        <Button ref={save} type="button" disabled={busy !== null} onClick={() => void send('save')}><PendingLabel busy={busy === 'save'} label="Save logo" pending="Saving…" /></Button>
        {logo && <Button type="button" variant="secondary" disabled={busy !== null} onClick={drop}>Cancel</Button>}{remove}</> : <>
        <Button ref={choose} type="button" variant="secondary" disabled={busy !== null} onClick={() => file.current?.click()}><PendingLabel busy={busy === 'open'} label={logo ? 'Replace' : 'Upload logo'} pending="Opening…" /></Button>
        {logo && remove}</>}</div>
      <Confirm open={asking} onOpenChange={setAsking} title="Remove the logo?" action="Remove logo" onConfirm={() => { setAsking(false); void send('remove'); }}>{picked ? 'The saved logo and the new picture both go away.' : 'The side panel, the help centre and your emails show your company without it.'}</Confirm>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo file" tabIndex={-1} className="sr-only" onChange={event => { void open(event.target.files?.[0]); event.target.value = ''; }} />
    </div></SettingRow>;
}
