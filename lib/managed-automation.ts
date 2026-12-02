import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { CreateScheduleCommand, SchedulerClient, UpdateScheduleCommand } from '@aws-sdk/client-scheduler';
import { AppError } from './security.ts';

function scheduleToken(tenant: string) {
  if (!process.env.APP_ORIGIN || !process.env.RESOLVE_AUTOMATION_KEY) return null;
  return createHmac('sha256', process.env.RESOLVE_AUTOMATION_KEY).update('resolve:automation:'+new URL(process.env.APP_ORIGIN).origin + ':' + tenant).digest('hex');
}

export function authorizedAutomation(header: string | null, tenant: string) {
  const token = scheduleToken(tenant);
  const presented = /^Bearer ([a-f0-9]{64})$/.exec(header ?? '')?.[1];
  return Boolean(token && presented && timingSafeEqual(Buffer.from(presented, 'hex'), Buffer.from(token, 'hex')));
}

export async function enableManagedAutomation(tenant: string) {
  const token = scheduleToken(tenant);
  const GroupName = process.env.AWS_SCHEDULER_GROUP;
  const Arn = process.env.RESOLVE_AUTOMATION_FUNCTION_ARN;
  const RoleArn = process.env.AWS_SCHEDULER_EXECUTION_ROLE_ARN;
  if (!token || !GroupName || !Arn || !RoleArn || !process.env.AWS_REGION) throw new AppError('Managed scheduling is unavailable for this workspace.', 503);
  const target = createHash('sha256').update(process.env.APP_ORIGIN! + ':' + tenant).digest('hex').slice(0, 20);
  const options = {
    GroupName, Name: 'resolve-sla-'+target, ScheduleExpression: 'rate(5 minutes)',
    FlexibleTimeWindow: { Mode: 'OFF' as const }, State: 'ENABLED' as const,
    Target: { Arn, RoleArn, Input: JSON.stringify({ tenant, token }),
      RetryPolicy: { MaximumRetryAttempts: 2, MaximumEventAgeInSeconds: 300 } },
  };
  // Endpoint overrides are only allowed for local protocol tests.
  const app = new URL(process.env.APP_ORIGIN!);
  const local = app.protocol === 'http:' && ['127.0.0.1','localhost'].includes(app.hostname);
  const fixture = local && process.env.RESOLVE_SCHEDULER_TEST_ENDPOINT ? new URL(process.env.RESOLVE_SCHEDULER_TEST_ENDPOINT) : null;
  const endpoint = fixture?.protocol === 'http:' && fixture.hostname === '127.0.0.1' ? fixture.origin : undefined;
  const client = new SchedulerClient({ region: process.env.AWS_REGION, endpoint, maxAttempts: 1 });
  try {
    try { await client.send(new CreateScheduleCommand(options), { abortSignal: AbortSignal.timeout(5000) }); }
    catch (error) {
      if (!(error instanceof Error) || error.name !== 'ConflictException') throw error;
      await client.send(new UpdateScheduleCommand(options), { abortSignal: AbortSignal.timeout(5000) });
    }
  } catch { throw new AppError('Could not confirm the schedule. Try again to update the same schedule.', 502); }
  finally { client.destroy(); }
}
