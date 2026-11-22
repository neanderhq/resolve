import { AppError } from './security.ts';

export const ticketStatuses = ['new', 'open', 'pending_customer', 'resolved', 'closed'] as const;
export function expectedVersion(value: unknown, current: number) {
  if (!/^\d+$/.test(String(value)) || Number(value) !== current) throw new AppError('This conversation changed. Reload before saving; your saved draft is retained.', 409);
}
export function lifecycleRules() {
  const hours = (name: string, fallback: number) => {
    const value = process.env[name] ?? String(fallback);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 87600) throw new AppError('Ticket lifecycle rules need administrator configuration.', 503);
    return Number(value);
  };
  return { closeHours: hours('TICKET_CLOSE_AFTER_HOURS', 24), reopenHours: hours('TICKET_REOPEN_HOURS', 168) };
}
export function canReopen(ticket: { status: string; resolved_at: Date | null; closed_at: Date | null }, now = Date.now()) {
  const anchor = ticket.closed_at || ticket.resolved_at;
  return Boolean(anchor && now - anchor.getTime() <= lifecycleRules().reopenHours * 3600000);
}
