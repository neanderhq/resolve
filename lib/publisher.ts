import { isAbsolute } from "node:path";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { AppError, email as normalizeEmail } from "./security.ts";

function managedAuth() {
  const projectId = process.env.NEANDER_AUTH_PROJECT_ID;
  const tenantId = process.env.NEANDER_AUTH_TENANT_ID;
  const apiKey = process.env.NEANDER_AUTH_API_KEY;
  if (!projectId || !tenantId || !apiKey) throw unavailable();
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (emulator && (!projectId.startsWith("demo-resolve-") || apiKey !== "resolve-fixture-key" ||
      !/^127\.0\.0\.1:\d+$/.test(emulator))) {
    throw unavailable();
  }
  const app = getApps().find(item => item.name === "resolve")
    ?? initializeApp({ projectId, credential: applicationDefault() }, "resolve");
  const auth = getAuth(app).tenantManager().authForTenant(tenantId);
  const host = "identitytoolkit.googleapis.com";
  const root = emulator ? `http://${emulator}/${host}` : `https://${host}`;
  return { emulator, tenantId, auth, apiKey, root };
}

// The platform mounts these modules outside the standalone application bundle.
const requireRuntime = process.getBuiltinModule("node:module")!.createRequire("/run/secrets/package.json");
const providerTimeout = 8000;
const publisherPath = "/cloud/auth/first-publisher";

function unavailable() {
  return new AppError("Publisher verification is temporarily unavailable. Try again in a moment.", 503);
}

// The SDK calls do not accept an abort signal at these entry points.
async function withProviderDeadline<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(unavailable()), providerTimeout);
    })]);
  } catch { throw unavailable(); }
  finally { clearTimeout(timer); }
}

async function firstPublisherEmail() {
  const address = process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  const mode = process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  if (!address && mode === undefined) {
    const helper = process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER;
    if (!helper) throw new AppError("Publish or open a managed Preview in Neander before setting up Neander Customer Help Desk.", 503);
    if (!isAbsolute(helper)) throw unavailable();
    let owner: unknown;
    try {
      const { requestPreviewOwner } = requireRuntime(helper) as { requestPreviewOwner: () => Promise<string | null> };
      owner = await withProviderDeadline(requestPreviewOwner());
    } catch { throw unavailable(); }
    if (owner === null) throw new AppError("Only the project owner can set up Neander Customer Help Desk in Preview.", 403);
    return publisherEmail(owner);
  }

  const url = URL.parse(address ?? "");
  const local = mode === undefined && url?.protocol === "http:" && url.hostname === "127.0.0.1"
    && Boolean(managedAuth().emulator);
  if (!url || url.pathname !== publisherPath ||
      url.username || url.password || url.search || url.hash) throw unavailable();
  if (!local) {
    const runtime = URL.parse(process.env.NEANDER_PUBLISHED_RUNTIME_URL ?? "");
    if (mode !== "app-pass" || runtime?.protocol !== "https:" || runtime.href !== `${runtime.origin}/` ||
        url.href !== new URL(publisherPath, runtime).href) throw unavailable();
  }

  let response: Response;
  try {
    if (local) {
      response = await fetch(url, { method: "POST", redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(providerTimeout) });
    } else {
      const { requestFirstPublisher } = requireRuntime("./publisher.cjs") as {
        requestFirstPublisher: () => Promise<Response>;
      };
      response = await withProviderDeadline(requestFirstPublisher());
    }
  } catch { throw unavailable(); }
  if (response.status === 409) throw new AppError("The original publisher needs to verify their account in Neander.", 409);
  if (!response.ok) throw unavailable();
  const body = await response.json().catch(() => null);
  return publisherEmail(body?.email);
}

function publisherEmail(value: unknown) {
  try { return normalizeEmail(value); }
  catch { throw unavailable(); }
}

async function providerRequest(action: string, body: Record<string, unknown>) {
  const { root, apiKey, tenantId } = managedAuth();
  const response = await fetch(`${root}/v1/accounts:${action}?key=${encodeURIComponent(apiKey)}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, tenantId }), redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(providerTimeout),
  }).catch(() => { throw unavailable(); });
  if (response.status >= 500) throw unavailable();
  return response;
}

export async function sendPublisherLink(email: string, origin: string) {
  if (email !== await firstPublisherEmail()) return;
  const sent = await providerRequest("sendOobCode", {
    email, requestType: "EMAIL_SIGNIN", continueUrl: new URL("/setup", origin).href, canHandleCodeInApp: true,
  });
  if (!sent.ok) throw unavailable();
}

export async function verifyPublisher(email: string, code: string) {
  const publisherMismatch = () => new AppError("Use the email address you published with in Neander.", 403);
  if (email !== await firstPublisherEmail()) throw publisherMismatch();
  const signedIn = await providerRequest("signInWithEmailLink", { email, oobCode: code });
  if (!signedIn.ok) throw new AppError("This sign-in link is invalid or expired. Request a new link.", 401);
  const body = await signedIn.json().catch(() => null);
  if (typeof body?.idToken !== "string") throw unavailable();
  const { auth, tenantId } = managedAuth();
  const token = await withProviderDeadline(auth.verifyIdToken(body.idToken, true));
  if (token.email?.toLowerCase() !== email || !token.email_verified || token.firebase.tenant !== tenantId) {
    throw publisherMismatch();
  }
}
