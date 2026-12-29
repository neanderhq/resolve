import type { PoolClient } from 'pg';
import { database } from './db.ts';

export type ScheduleState = 'on' | 'waiting' | 'failing' | 'stopped' | 'off';
const every = 5 * 60000, late = 3 * every;
type Row = { enabled_at: Date | null; started_at: Date | null; finished_at: Date | null };

/** What the last runs say, not what somebody once switched on. */
export function scheduleState(row: Row | undefined, now = Date.now()): ScheduleState {
  const recent = (time: Date | null | undefined) => Boolean(time && now - time.getTime() < late);
  if (recent(row?.finished_at)) return 'on';
  if (recent(row?.started_at) && now - row!.started_at!.getTime() > 60000) return 'failing';
  if (recent(row?.started_at) || recent(row?.enabled_at)) return 'waiting';
  return row?.enabled_at || row?.started_at ? 'stopped' : 'off';
}
export async function scheduleStatus(client: Pick<PoolClient, 'query'>, tenant: string) {
  const row = (await client.query<Row>('SELECT enabled_at,started_at,finished_at FROM automation_status WHERE tenant_id=$1', [tenant])).rows[0];
  return { state: scheduleState(row), last: row?.finished_at ?? null };
}
/** `enabled` when an administrator switched it on, `started` and `finished` around each run. */
export async function markSchedule(tenant: string, step: 'enabled' | 'started' | 'finished') {
  await database().query(`INSERT INTO automation_status(tenant_id,${step}_at) SELECT id,now() FROM businesses WHERE id=$1 ON CONFLICT(tenant_id) DO UPDATE SET ${step}_at=now()`, [tenant]);
}
