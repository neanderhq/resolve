import type { Invitation } from '../lib/satisfaction.ts';
import { ActionForm } from './forms';
import { DateLabel } from './ui';

export function TicketSatisfaction({ invitations, actorId }: { invitations: Invitation[]; actorId: string }) {
  if (!invitations.length) return null;
  return <section className="panel satisfaction"><h2>How did we do?</h2><p className="muted">One response for each resolution. Invitations appear here in Neander Customer Help Desk; no satisfaction email is sent. Your response is private, not a conversation message.</p>{invitations.map(invitation => <article key={invitation.id} data-invitation={invitation.id}><h3>Resolution {invitation.cycle}</h3><p className="muted">Resolved <DateLabel date={invitation.resolved_at} /></p>{invitation.rating !== null ? <><p>Thank you · {invitation.rating}/5</p><p className="article-text">{invitation.comment}</p></> : <ActionForm operation="satisfaction-answer"><input type="hidden" name="actor_id" value={actorId} /><input type="hidden" name="invitation_id" value={invitation.id} /><label>Rating<select name="rating" required defaultValue=""><option value="">Choose 1–5</option>{[1, 2, 3, 4, 5].map(rating => <option key={rating} value={rating}>{rating} · {rating === 1 ? 'Very dissatisfied' : rating === 5 ? 'Very satisfied' : rating === 3 ? 'Neutral' : rating === 2 ? 'Dissatisfied' : 'Satisfied'}</option>)}</select></label><label>Comment (optional)<textarea name="comment" maxLength={2000} rows={3} /></label><button className="primary">Send satisfaction response</button></ActionForm>}</article>)}</section>;
}
