import { CircleAlert } from 'lucide-react';

type Delivery = { state: string; managed_status: string | null };
const one = ({ state, managed_status: status }: Delivery) =>
  status === 'accepted' || (!status && ['accepted', 'delivered'].includes(state)) ? 'sent'
    : status === 'uncertain' ? 'unsure'
    : ['rejected', 'expired', 'conflict'].includes(status ?? '') || (state !== 'queued' && state !== 'accepted') ? 'failed' : 'waiting';
const said = { failed: 'Email not sent', unsure: 'Not certain that the email was sent', waiting: 'Email waiting to be sent', sent: 'Email sent' };
/** What happened to the email of one answer. With several recipients the worst news counts. */
export function EmailState({ deliveries }: { deliveries: Delivery[] }) {
  const states = deliveries.map(one), shown = (['failed', 'unsure', 'waiting', 'sent'] as const).find(state => states.includes(state));
  if (!shown) return null;
  if (shown === 'sent' || shown === 'waiting') return <span data-email-state={shown}>{said[shown]}</span>;
  return <span data-email-state={shown} className={`inline-flex items-center gap-1 font-medium ${shown === 'failed' ? 'text-destructive' : 'text-foreground'}`}><CircleAlert aria-hidden="true" className="size-3.5" />{said[shown]}</span>;
}
