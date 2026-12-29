import { Badge, type Tone } from '@/components/ui/display';

export const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
export const roleLabel = (role: string) => ({ customer: 'Customer', agent: 'Support agent', manager: 'Support manager', admin: 'Administrator' })[role] ?? words(role);
export const channelLabel = (channel: string) => channel === 'walk_up' ? 'Walk-up' : words(channel);

const statusTone: Record<string, Tone> = { new: 'info', open: 'info', pending_customer: 'warning', resolved: 'success' };
const priorityTone: Record<string, Tone> = { high: 'warning', urgent: 'critical' };
export function Status({ status }: { status: string }) { return <Badge tone={statusTone[status]}>{words(status)}</Badge>; }
export function Priority({ priority }: { priority: string }) { return <Badge tone={priorityTone[priority]}>{words(priority)}</Badge>; }
export function DateLabel({ date }: { date: Date }) {
  return <time dateTime={date.toISOString()} className="whitespace-nowrap">{date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} UTC</time>;
}
