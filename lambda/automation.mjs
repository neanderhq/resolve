export async function handler(event) {
  if (!process.env.RESOLVE_AUTOMATION_URL || !/^[a-f0-9]{64}$/.test(event?.token ?? '') || typeof event?.tenant !== 'string') {
    throw new Error('Invalid Resolve scheduled invocation');
  }
  const url = new URL(process.env.RESOLVE_AUTOMATION_URL);
  url.searchParams.set('tenant', event.tenant);
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer '+event.token },
    signal: AbortSignal.timeout(12000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Resolve automation failed ('+response.status+')');
  return response.json();
}
