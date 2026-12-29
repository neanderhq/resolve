import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Fold } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/input';
import { directory, type Named } from '../lib/resolve.ts';
import { ActionForm, SubmitButton } from './forms';

export async function TicketGrants({ session, ticketId, grants }: { session: string | undefined; ticketId: string; grants: { users: Named[]; organizations: Named[] } }) {
  const { user, contacts, organizations } = await directory(session);
  if (user.role !== 'admin') return null;
  return <Fold title={`Ticket access (${grants.users.length + grants.organizations.length})`}>
    <p className="text-xs text-muted-foreground">Customers you add see public messages and can reply, resolve and reopen. They never see private notes. An organization covers its current active members.</p>
    {(['user', 'organization'] as const).map(kind => {
      const person = kind === 'user', current = person ? grants.users : grants.organizations;
      return <div key={kind} className="grid gap-2"><h3 className="font-medium">{person ? 'People' : 'Organizations'}</h3>
        {current.map(target => <ActionForm key={target.id} operation="ticket-grant" className="flex items-center gap-2" actions={<SubmitButton variant="ghost" size="sm" pending="Revoking…" className="text-destructive" aria-label={`Revoke ${target.name}`}>Revoke</SubmitButton>}>
          <input type="hidden" name="ticket_id" value={ticketId} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="target_id" value={target.id} /><input type="hidden" name="remove" value="yes" />
          {person && <InitialsAvatar id={target.id} name={target.name} size="tiny" />}<span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{target.name}</span></ActionForm>)}
        <ActionForm operation="ticket-grant" className="gap-3" actions={<SubmitButton variant="secondary">{person ? 'Grant person access' : 'Grant organization access'}</SubmitButton>}>
          <input type="hidden" name="ticket_id" value={ticketId} /><input type="hidden" name="kind" value={kind} />
          <Field label={person ? 'Grant person' : 'Grant organization'}><Select name="target_id" required><option value="">{person ? 'Choose a person' : 'Choose an organization'}</option>{(person ? contacts.filter(contact => contact.active) : organizations).map(target => <option key={target.id} value={target.id}>{target.name}</option>)}</Select></Field></ActionForm></div>;
    })}
  </Fold>;
}
