import type { ReactNode } from 'react';
import { Notice } from '@/components/ui/display';

type Notes = { verified: boolean; separate?: boolean; shortened: boolean; maybe_files: boolean; lost_files: string[] };
/** What staff should know about one email: who sent it, and what did not arrive. */
export function MailNotes({ notes }: { notes: Notes }) {
  const lines: ReactNode[] = [
    !notes.verified && <Notice key="sender" tone="warning">We could not confirm who sent this email. Check before you share anything private.</Notice>,
    notes.separate && <Notice key="separate">This email answered another ticket, but its sender is not part of that one. So it opened its own ticket.</Notice>,
    notes.shortened && <Notice key="short" tone="warning">This email was too long. The end is missing.</Notice>,
    notes.lost_files.length > 0 && <Notice key="lost" tone="warning">{notes.lost_files.length === 1 ? 'One file did not arrive' : `${notes.lost_files.length} files did not arrive`}: {notes.lost_files.join(', ')}. Only TXT, PDF, JPEG and PNG up to 256 KB are kept, five in one email.</Notice>,
    notes.maybe_files && <Notice key="files" tone="warning">This email seems to come with files. Files do not arrive by email yet, so ask the customer what they show.</Notice>,
  ].filter(Boolean);
  return lines.length ? <div className="grid gap-2">{lines}</div> : null;
}
