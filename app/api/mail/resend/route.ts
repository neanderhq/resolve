import { boundedBody, requestError } from '../../../../lib/http.ts';
import { receiveWebhook } from '../../../../lib/mail-inbound.ts';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    const raw = (await boundedBody(request, 65536)).toString('utf8');
    await receiveWebhook(raw, request.headers);
    return Response.json({ received: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return requestError(error); }
}
