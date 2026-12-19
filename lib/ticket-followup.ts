import { AppError } from './security.ts';

export type TicketFollowup = {
  revision: string;
  due_at: Date | null;
  utc_offset_minutes: number;
  remind_day_before: boolean;
};

const minute = 60_000;

export function parseFollowupDue(local: unknown, offset: unknown) {
  const offsetMatch = typeof offset === 'string' && /^([+-])(\d{2}):([0-5]\d)$/.exec(offset);
  if (!offsetMatch) throw new AppError('Enter a UTC offset such as +00:00 or -05:00.');
  const [, sign, hours, minutes] = offsetMatch;
  const offsetMinutes = (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
  if (Math.abs(offsetMinutes) > 14 * 60) throw new AppError('The UTC offset must be between -14:00 and +14:00.');

  const wallTime = typeof local === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) && !local.startsWith('0000-')
    ? new Date(`${local}:00Z`) : new Date(NaN);
  if (!Number.isFinite(wallTime.getTime()) || wallTime.toISOString().slice(0, 16) !== local) {
    throw new AppError('Enter a valid follow-up date and time.');
  }
  const due = new Date(wallTime.getTime() - offsetMinutes * minute);
  if (due.getUTCFullYear() < 1 || due.getUTCFullYear() > 9999) throw new AppError('Enter a valid follow-up date and time.');
  return { due, offsetMinutes };
}

export function followupLocalTime(instant: Date, offsetMinutes: number) {
  return new Date(instant.getTime() + offsetMinutes * minute).toISOString().slice(0, 16);
}

export function followupOffset(offsetMinutes: number) {
  const absoluteMinutes = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absoluteMinutes / 60)).padStart(2, '0');
  const minutes = String(absoluteMinutes % 60).padStart(2, '0');
  return `${offsetMinutes < 0 ? '-' : '+'}${hours}:${minutes}`;
}

export function followupReminderTime(due: Date) {
  return new Date(due.getTime() - 24 * 60 * minute);
}
