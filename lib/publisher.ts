import { createRequire } from "node:module";
import { GoogleAuth } from "google-auth-library";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { AppError } from "./security.ts";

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

const google = new GoogleAuth();
const requireRuntime = createRequire("/run/secrets/package.json");
const providerTimeout = 8000;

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

const credentialModes = new Set(["google-id-token", "app-pass"]);

async function firstPublisherEmail() {
  const address = process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  if (!address) throw new AppError("Publish in Neander before setting up Resolve.", 503);
  // Absent means the legacy binding. Reject anything else Neander did not define
  // before any credential is requested, so an unknown mode never falls back.
  const mode = process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  if (mode !== undefined && !credentialModes.has(mode)) throw unavailable();
  const url = URL.parse(address);
  const local = mode === undefined && url?.protocol === "http:" && url.hostname === "127.0.0.1"
    && Boolean(managedAuth().emulator);
  if (!url || (!local && url.protocol !== "https:") || url.pathname !== "/cloud/auth/first-publisher" ||
      url.username || url.password || url.search || url.hash) throw unavailable();
  let response: Response;
  try {
    if (mode === "app-pass") {
      const runtime = URL.parse(process.env.NEANDER_PUBLISHED_RUNTIME_URL ?? "");
      if (url.protocol !== "https:" || runtime?.href !== `${url.origin}/`) {
        throw unavailable();
      }
      const { requestFirstPublisher } = requireRuntime("./publisher.cjs") as {
        requestFirstPublisher: () => Promise<Response>;
      };
      response = await withProviderDeadline(requestFirstPublisher());
    } else {
      const token = local ? undefined : await withProviderDeadline(google.getIdTokenClient(url.href)
        .then(client => client.idTokenProvider.fetchIdToken(url.href)));
      response = await fetch(url, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : undefined,
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(providerTimeout) });
    }
  } catch { throw unavailable(); }
  if (response.status === 409) throw new AppError("The original publisher needs to verify their account in Neander.", 409);
  if (!response.ok) throw unavailable();
  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== "object" || body === null || !("email" in body)
    || typeof body.email !== "string" || !body.email.trim()) throw unavailable();
  return body.email;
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
