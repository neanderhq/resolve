import { boundedBody } from './http.ts';

export type ManagedMailRequest = { to: string; subject: string; text: string; html?: string; reply_to?: string };
export type ManagedReceipt = { status: 'queued' | 'accepted' | 'uncertain' | 'rejected' | 'expired'; provider_message_id?: string; retry_at?: number; error_code?: string };

export function managedMailAvailable() {
  return Boolean(process.env.NEANDER_EMAIL_API_URL && process.env.AWS_REGION &&
    (process.env.RESOLVE_AUTOMATION_KEY?.length ?? 0) >= 32);
}

export class ManagedMailConflict extends Error {}

type CredentialProvider = ReturnType<typeof import('@aws-sdk/credential-provider-node').defaultProvider>;
let credentials: CredentialProvider | undefined;

async function signedRequest(path: string, query: Record<string,string>, body?: string, key?: string) {
  const url = new URL(process.env.NEANDER_EMAIL_API_URL!);
  const fixture = process.env.RESOLVE_ISOLATED_TEST === '1' && url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if ((!fixture && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid managed email binding.');
  }
  url.pathname = url.pathname.replace(/\/$/, '') + path;
  for (const [name,value] of Object.entries(query)) url.searchParams.set(name,value);
  const method = body === undefined ? 'GET' : 'POST';
  // The standalone image also copies historical CLI modules outside the Next
  // bundle. Only an actual managed request needs the bundled AWS packages.
  const [{ defaultProvider }, { SignatureV4 }, { Sha256 }] = await Promise.all([
    import('@aws-sdk/credential-provider-node'),
    import('@smithy/signature-v4'),
    import('@aws-crypto/sha256-js'),
  ]);
  credentials ??= defaultProvider();
  const signer = new SignatureV4({ credentials, service: 'execute-api', region: process.env.AWS_REGION!, sha256: Sha256 });
  const request = await signer.sign({
    method, protocol: url.protocol, hostname: url.hostname, port: url.port ? Number(url.port) : undefined,
    path: url.pathname, query, body,
    headers: { host: url.host, ...(key ? { 'idempotency-key': key, 'content-type': 'application/json' } : {}) },
  });
  return fetch(url,{method,body,headers:request.headers,redirect:'error',signal:AbortSignal.timeout(2500)});
}

export async function managedReceipt(key: string, serialized?: string): Promise<ManagedReceipt | null> {
  const response = serialized === undefined
    ? await signedRequest('/v1/send/'+encodeURIComponent(key),{})
    : await signedRequest('/v1/send',{},serialized,key);
  if (response.status === 404 && serialized === undefined) return null;
  if ((response.status === 400 || response.status === 413) && serialized !== undefined) {
    return {status:'rejected',error_code:'invalid_request'};
  }
  if (response.status === 409 && serialized !== undefined) throw new ManagedMailConflict('Managed email key conflicts with another request.');
  if (!response.ok) throw new Error('Managed email receipt unavailable.');
  const value = JSON.parse((await boundedBody(response, 4096)).toString('utf8')) as ManagedReceipt;
  if (!['queued','accepted','uncertain','rejected','expired'].includes(value?.status) ||
      (value.status === 'accepted' && !/^[a-zA-Z0-9_-]{1,128}$/.test(value.provider_message_id ?? '')) ||
      (value.status === 'rejected' && !/^[a-zA-Z0-9_-]{1,128}$/.test(value.error_code ?? '')) ||
      (value.retry_at !== undefined && (!Number.isSafeInteger(value.retry_at) || value.retry_at < 0))) {
    throw new Error('Invalid managed email receipt.');
  }
  return value;
}

export async function managedInboxPage(cursor: string | null) {
  const response = await signedRequest('/v1/inbox',cursor ? {cursor} : {});
  if (!response.ok) throw new Error('Managed inbox is unavailable.');
  const page = JSON.parse((await boundedBody(response, 8 * 1024 * 1024)).toString('utf8'));
  if (!Array.isArray(page?.messages) || page.messages.length > 20 ||
      (page.cursor !== null && (typeof page.cursor !== 'string' || !/^[a-z0-9]{16,128}$/.test(page.cursor)))) {
    throw new Error('Invalid managed inbox page.');
  }
  return page as {messages: unknown[]; cursor: string | null};
}
