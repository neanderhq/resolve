'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Checkbox, Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ActionForm, SubmitButton } from './forms';

type Canned = { id: string; title: string; body: string; version: number };
export function CannedReplies({ ticketId, actorId, replies }: { ticketId: string; actorId: string; replies: Canned[] }) {
  const fields = <><input type="hidden" name="ticket_id" value={ticketId} /><input type="hidden" name="actor_id" value={actorId} /></>;
  return <Fold id="personal-canned-replies" title={<span>Your personal saved replies ({replies.length})</span>}>
    <p className="text-xs text-muted-foreground">Saved text belongs only to you. Inserting it never sends it. Replies for everybody are in <Link data-text-link="" href="/settings/replies">Team replies</Link>.</p>
    {replies.map(reply => <Fold inline key={reply.id} title={reply.title}><div className="grid gap-3">
      <ActionForm operation="save-canned" className="gap-3" actions={<SubmitButton variant="secondary">Update saved reply</SubmitButton>}>{fields}<input type="hidden" name="id" value={reply.id} /><input type="hidden" name="canned_version" value={reply.version} /><Field label="Reply title"><Input name="title" maxLength={100} defaultValue={reply.title} required /></Field><Field label="Reply text"><Textarea name="body" maxLength={20000} defaultValue={reply.body} required /></Field></ActionForm>
      <ActionForm operation="delete-canned" actions={<SubmitButton variant="ghost" pending="Deleting…" className="max-w-full text-destructive">{`Delete ${reply.title}`}</SubmitButton>}>{fields}<input type="hidden" name="id" value={reply.id} /><input type="hidden" name="canned_version" value={reply.version} /></ActionForm>
    </div></Fold>)}
    <div data-new-reply=""><ActionForm operation="save-canned" className="gap-3" actions={<><SubmitButton variant="secondary">Save reply</SubmitButton><Button type="button" variant="ghost" onClick={() => document.getElementById(`composer-${ticketId}-reply`)?.focus()}>Return to public reply</Button></>}>{fields}
      <Field label="New reply title"><Input name="title" maxLength={100} required /></Field><Field label="New reply text"><Textarea name="body" maxLength={20000} required /></Field></ActionForm></div>
  </Fold>;
}
export function MergeTicket({ ticketId, actorId, version, choices }: { ticketId: string; actorId: string; version: number; choices: { id: string; number: string; subject: string; version: number }[] }) {
  const [primary, setPrimary] = useState('');
  return <Fold title={<span>Merge duplicate conversation</span>}>
    <p className="text-xs text-muted-foreground">This ticket becomes read-only and keeps its history, files and email routes. Both tickets must have the same requester, organization, group, access and CC.</p>
    {choices.length ? <ActionForm operation="merge" className="gap-3" actions={<SubmitButton variant="secondary" pending="Merging…">Merge into primary ticket</SubmitButton>}>
      <input type="hidden" name="ticket_id" value={ticketId} /><input type="hidden" name="actor_id" value={actorId} /><input type="hidden" name="version" value={version} /><input type="hidden" name="primary_version" value={choices.find(choice => choice.id === primary)?.version ?? ''} />
      <Field label="Primary conversation" hint="The latest 100 possible duplicates."><Select name="primary_id" required value={primary} onValueChange={value => setPrimary(value)} options={[{ value: '', label: 'Choose a possible duplicate…' }, ...choices.map(choice => ({ value: choice.id, label: `#${choice.number} · ${choice.subject}` }))]} /></Field>
      <label className="flex items-start gap-2"><Checkbox required className="mt-0.5" /> I understand this conversation becomes read-only.</label>
    </ActionForm> : <p>No possible duplicates in this group and organization.</p>}
  </Fold>;
}
