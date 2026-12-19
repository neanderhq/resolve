import { followupLocalTime, followupOffset, followupReminderTime, type TicketFollowup } from '../lib/ticket-followup.ts';
import { ActionForm } from './forms';

export function TicketFollowupPanel({ followup, editable, ticketId, actorId }: {
  followup: TicketFollowup | null;
  editable: boolean;
  ticketId: string;
  actorId: string;
}) {
  const due = followup?.due_at;
  const offsetMinutes = followup?.utc_offset_minutes ?? 0;
  const offset = followupOffset(offsetMinutes);
  const local = due ? followupLocalTime(due, offsetMinutes) : '';
  const reminder = due && followup?.remind_day_before ? followupReminderTime(due) : null;
  const fields = <>
    <input type="hidden" name="ticket_id" value={ticketId} />
    <input type="hidden" name="actor_id" value={actorId} />
    <input type="hidden" name="followup_revision" value={followup?.revision ?? ''} />
  </>;

  return <section className="panel" aria-label="Staff follow-up">
    <h2>Staff follow-up</h2>
    {due ? <p>Due <time dateTime={due.toISOString()}>{local.replace('T', ' ')} (UTC{offset})</time></p> : <p>No follow-up scheduled.</p>}
    {reminder && <p>Reminder scheduled for <time dateTime={reminder.toISOString()}>{followupLocalTime(reminder, offsetMinutes).replace('T', ' ')} (UTC{offset})</time>.</p>}
    {editable && <ActionForm operation="save-followup">
      {fields}
      <label>Follow-up due<input type="datetime-local" name="due_local" defaultValue={local} required /></label>
      <label>UTC offset at the due time<input name="utc_offset" defaultValue={offset} pattern="[+\-][0-9]{2}:[0-5][0-9]" placeholder="+00:00" required /></label>
      <label>Staff reminder<select name="reminder" defaultValue={followup?.remind_day_before ? 'day-before' : 'none'}>
        <option value="none">No reminder</option>
        <option value="day-before">24 hours before the due time</option>
      </select></label>
      <p className="muted">Scheduled checks record reminders in staff-only Automation activity.</p>
      <button className="secondary">Save follow-up</button>
    </ActionForm>}
    {editable && due && <ActionForm operation="cancel-followup">
      {fields}
      <button className="secondary">Cancel follow-up</button>
    </ActionForm>}
  </section>;
}
