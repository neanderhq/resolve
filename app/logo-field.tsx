'use client';
import { useEffect, useRef, useState } from 'react';
import { ImageUp, Trash2 } from 'lucide-react';
import { PendingLabel } from '@/components/house/motion';
import { SettingRow } from '@/components/house/setting-row';
import { Button } from '@/components/ui/button';
import { Confirm } from '@/components/ui/dialog';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { PictureButton } from '@/components/ui/picture-button';
import { useSettle } from './settle.ts';
import { say } from './toast';

const unreadable = 'This file cannot be opened as a picture. Choose a PNG, JPEG or WebP file.', most = 131072;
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
  const shown = picked ?? logo;
  // Before it is saved a new picture only needs another choice or Cancel. A saved logo cannot come back, so removing it asks first.
  const menu = shown ? <>
    <DropdownMenuItem onSelect={() => file.current?.click()}><ImageUp aria-hidden="true" />Choose another</DropdownMenuItem>
    {logo && <DropdownMenuItem onSelect={() => { choose.current?.focus(); setAsking(true); }}><Trash2 aria-hidden="true" />Remove logo</DropdownMenuItem>}</> : undefined;
  return <SettingRow id="logo" label="Logo" control="switch" help="Shown in the side panel, the help centre and your emails. PNG, JPEG or WebP, up to 20 MB. A square picture works best." error={error || undefined}>
    <div className="max-md:contents md:flex md:flex-row-reverse md:items-center md:gap-4">
      <PictureButton ref={choose} id="logo" aria-describedby={error ? 'logo-help logo-error' : 'logo-help'} label={shown ? 'Change logo' : 'Add logo'} busy={busy !== null} menu={menu} onPress={() => file.current?.click()}>
        <span className="grid size-14 place-items-center overflow-hidden rounded-lg border border-edge bg-muted text-lg font-semibold">{shown ? <img src={shown} alt="" className="size-full bg-white object-contain" /> : <span aria-hidden="true">{(name.trim()[0] ?? '').toUpperCase()}</span>}</span>
      </PictureButton>
      {picked && <div className="flex flex-wrap justify-end gap-2 max-md:col-span-full max-md:mt-2">
        <Button type="button" variant="secondary" disabled={busy !== null} onClick={drop}>Cancel</Button>
        <Button ref={save} type="button" disabled={busy !== null} onClick={() => void send('save')}><PendingLabel busy={busy === 'save'} label="Save logo" pending="Saving…" /></Button></div>}
      <Confirm open={asking} onOpenChange={setAsking} title="Remove the logo?" action="Remove logo" onConfirm={() => { setAsking(false); void send('remove'); }}>{picked ? 'The saved logo and the new picture both go away.' : 'The side panel, the help centre and your emails show your company without it.'}</Confirm>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo file" tabIndex={-1} className="sr-only" onChange={event => { void open(event.target.files?.[0]); event.target.value = ''; }} />
    </div></SettingRow>;
}
