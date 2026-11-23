import { workspace } from '../../../lib/security.ts';
import { requestError } from '../../../lib/http.ts';

export function GET(request: Request) {
  try { return new Response(null, { status: 303, headers: { Location: `/help/${workspace(new URL(request.url).searchParams.get('workspace'))}`, 'Cache-Control': 'no-store' } }); }
  catch (error) { return requestError(error); }
}
