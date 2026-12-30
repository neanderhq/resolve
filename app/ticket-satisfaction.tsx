import { PanelHeading } from '@/components/house/app-shell';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import type { Invitation } from '../lib/satisfaction.ts';
import { ActionForm, SubmitButton } from './forms';
import { DateLabel } from './ui';

const ratings = ['Very dissatisfied', 'Dissatisfied', 'Neutral', 'Satisfied', 'Very satisfied'];
export function TicketSatisfaction({ invitations, actorId }: { invitations: Invitation[]; actorId: string }) {
  if (!invitations.length) return null;
  return <section data-panel="" className="satisfaction"><PanelHeading title="How did we do?" description="Your answer is private. It does not appear in the conversation." />
    <div className="divide-y divide-edge">{invitations.map(invitation => <article key={invitation.id} data-invitation={invitation.id} className="grid gap-3 px-6 py-4">
      <div><h3 className="font-medium">Resolution {invitation.cycle}</h3><p className="text-xs text-muted-foreground">Resolved <DateLabel date={invitation.resolved_at} /></p></div>
      {invitation.rating !== null ? <><p>Thank you · {invitation.rating}/5</p>{invitation.comment && <p className="article-text">{invitation.comment}</p>}</> : <ActionForm operation="satisfaction-answer" className="max-w-md" actions={<SubmitButton pending="Sending…">Send satisfaction response</SubmitButton>}>
        <input type="hidden" name="actor_id" value={actorId} /><input type="hidden" name="invitation_id" value={invitation.id} />
        <Field label="Rating"><Select name="rating" required defaultValue="" options={[{ value: '', label: 'Choose 1–5' }, ...ratings.map((name, index) => ({ value: String(index + 1), label: `${index + 1} · ${name}` }))]} /></Field>
        <Field label="Comment (optional)"><Textarea name="comment" maxLength={2000} rows={3} /></Field></ActionForm>}
    </article>)}</div></section>;
}
