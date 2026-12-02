import { runAutomation } from '../../../../lib/automation.ts';
import { authorizedAutomation } from '../../../../lib/managed-automation.ts';
import { runManagedMail } from '../../../../lib/managed-mail-automation.ts';

export async function POST(request: Request) {
  const tenant = new URL(request.url).searchParams.get('tenant') ?? '';
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(tenant) ||
      !authorizedAutomation(request.headers.get('authorization'), tenant)) {
    return Response.json({ error: 'Scheduled invocation required.' }, { status: 401 });
  }
  const result = await runAutomation(25, tenant);
  await runManagedMail(tenant);
  return Response.json(result);
}
