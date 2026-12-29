'use client';
import { useState } from 'react';
import { Field } from '@/components/ui/field';
import { Select, Textarea } from '@/components/ui/input';
import { ticketStatuses } from '../lib/ticket-options.ts';
import { SubmitButton } from './forms';
import { words } from './status';

/** The resolution is only asked for when the chosen status ends the ticket. Otherwise the saved text goes along unchanged. */
export function TicketState({ status, details }: { status: string; details: string }) {
  const [next, setNext] = useState(status), ends = ['resolved', 'closed'].includes(next);
  return <>
    <div className="flex items-center gap-2"><label className="min-w-0 flex-1"><span className="sr-only">Lifecycle state</span><Select name="status" value={next} onChange={event => setNext(event.target.value)}>{ticketStatuses.map(value => <option key={value} value={value}>{words(value)}</option>)}</Select></label>
      <SubmitButton variant="secondary" className="max-md:h-11">Update state</SubmitButton></div>
    {ends ? <Field label="Resolution details"><Textarea name="resolution_details" maxLength={4000} defaultValue={details} /></Field> : <input type="hidden" name="resolution_details" value={details} />}
  </>;
}
