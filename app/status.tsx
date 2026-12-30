import { Badge, type Tone } from '@/components/ui/display';

export const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
export const roleLabel = (role: string) => ({ customer: 'Customer', agent: 'Support agent', manager: 'Support manager', admin: 'Administrator' })[role] ?? words(role);
export const channelLabel = (channel: string) => channel === 'walk_up' ? 'Walk-up' : words(channel);
/** "45 min", "8 h", "2 h 30 min" or, from two days on, "3 days". `business` never turns hours into days: a business day has no fixed length. */
export function duration(minutes: number, business = false) {
  const all = Math.round(minutes), hours = Math.floor(all / 60), rest = all % 60;
  if (all < 60) return `${all} min`;
  if (!business && hours >= 48) return `${Math.round(hours / 24)} days`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

const statusTone: Record<string, Tone> = { open: 'info', pending_customer: 'warning', resolved: 'success', closed: 'success' };
export function Status({ status }: { status: string }) { return <Badge tone={statusTone[status]}>{words(status)}</Badge>; }
export { DateLabel } from './date-label';

/** 1 ticket, 2 tickets, 1,200 tickets. */
export const amount = (count: number, noun: string) => `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
