// The provider's own answer on a pasted key, asked before anything is stored.
// Both checks are reads that run no model and bill nothing.
//
// GROK (xAI): GET <base>/v1/api-key with the key as a Bearer token: xAI's
// "tell me about the key I am using" endpoint.
//   200 → api_key_blocked, team_blocked or api_key_disabled true → KEY_BLOCKED;
//         an `acls` list with no "api-key:endpoint:…" entry (the key may call
//         no endpoint) → NO_PERMISSION; otherwise ok.
//   400, 401 → INVALID_KEY (xAI answers a wrong key with 400 invalid-argument)
//   403 → KEY_BLOCKED · 429 → RATE_LIMITED
//   anything else, a thrown fetch, the 8 s timeout or a body that is not a
//   JSON object → PROVIDER_UNREACHABLE.
// The base is https://api.x.ai unless XAI_API_BASE_URL says otherwise; every
// pasted key goes to it, so a deployment's value must be https (plain http
// only on loopback) or the check refuses to send the key at all.
//
// CLAUDE (Anthropic): the official SDK (@anthropic-ai/sdk), one page of one
// model from models.list. The client is built per call from the member's key
// and nothing of this server's own Anthropic setup:
//   apiKey: key        the only credential, so the SDK reads neither
//                      ANTHROPIC_API_KEY (Max chat's key) nor a profile
//   authToken: null    ANTHROPIC_AUTH_TOKEN is never sent alongside
//   baseURL pinned     ANTHROPIC_BASE_URL can never route a member's key
//                      anywhere but api.anthropic.com
//   maxRetries: 0, 8 s one bounded attempt: the member is waiting
//   logLevel "off", openTelemetry false: a key check leaves no SDK log line
//                      and no trace span
//   fetchOptions       no-store (never Next's data cache), redirect "error"
// One environment variable still reaches the request: the SDK merges
// ANTHROPIC_CUSTOM_HEADERS into every request after its auth header. Nothing
// in this app sets it; keep it unset, or an Authorization line there would be
// checked in place of the member's key.
// Mapped by the SDK's typed errors (instanceof, never the message):
//   AuthenticationError (401) → INVALID_KEY
//   PermissionDeniedError (403) → NO_PERMISSION
//   BadRequestError (400: an organization-wide key sent without a workspace,
//     an organization on hold) → NO_PERMISSION
//   RateLimitError (429) → RATE_LIMITED
//   APIConnectionError, its timeout subclass → PROVIDER_UNREACHABLE
//   any other APIError: 5xx, 408, 499 or no status → PROVIDER_UNREACHABLE;
//     any other 4xx → NO_PERMISSION
//   anything that is not an APIError → PROVIDER_UNREACHABLE
//
// NEVER log a key. Nothing here logs a request, a header or a response body.

import "server-only";
import Anthropic, {
  APIConnectionError,
  APIError,
  AuthenticationError,
  BadRequestError,
  ClientClosedRequestError,
  PermissionDeniedError,
  RateLimitError,
  RequestTimeoutError,
} from "@anthropic-ai/sdk";
import type { KeyCheckError, KeyProvider } from "./providers";

export type KeyCheck = { ok: true } | { ok: false; error: KeyCheckError };

const CHECK_TIMEOUT_MS = 8_000;
const XAI_DEFAULT_BASE_URL = "https://api.x.ai";
const ANTHROPIC_API_BASE_URL = "https://api.anthropic.com";

function refuse(error: KeyCheckError): KeyCheck {
  return { ok: false, error };
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

/** https anywhere; plain http only to this machine. No userinfo. */
function isSafeKeyDestination(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return (
    u.protocol === "http:" &&
    (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]")
  );
}

let warnedUnsafeXaiBase = false;

/** Where Grok keys are checked, or null to refuse. `opts.baseUrl` comes from
 *  code (a test's stub) and is taken as given; XAI_API_BASE_URL comes from the
 *  deployment and must pass isSafeKeyDestination. Empty counts as unset. */
export function xaiBaseUrl(fromOpts: string | undefined): string | null {
  if (fromOpts != null) return stripTrailingSlashes(fromOpts.trim());
  const fromEnv = process.env.XAI_API_BASE_URL?.trim();
  if (!fromEnv) return XAI_DEFAULT_BASE_URL;
  if (!isSafeKeyDestination(fromEnv)) {
    if (!warnedUnsafeXaiBase) {
      warnedUnsafeXaiBase = true;
      console.error(
        "[connected-apps] XAI_API_BASE_URL is not an https URL: Grok keys are not sent to it and every Grok check answers PROVIDER_UNREACHABLE."
      );
    }
    return null;
  }
  return stripTrailingSlashes(fromEnv);
}

/** Let go of a response body nobody will read. */
function discardBody(res: Response): void {
  const body = res.body;
  if (body && !body.locked) body.cancel().catch(() => {});
}

export async function checkGrokKey(
  key: string,
  opts: { fetchImpl?: typeof fetch; baseUrl?: string } = {}
): Promise<KeyCheck> {
  if (!key) return refuse("INVALID_KEY");
  const base = xaiBaseUrl(opts.baseUrl);
  if (base === null) return refuse("PROVIDER_UNREACHABLE");
  const fetchImpl = opts.fetchImpl ?? fetch;

  let res: Response;
  try {
    res = await fetchImpl(`${base}/v1/api-key`, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
  } catch {
    return refuse("PROVIDER_UNREACHABLE");
  }

  if (res.status !== 200) {
    discardBody(res);
    if (res.status === 400 || res.status === 401) return refuse("INVALID_KEY");
    if (res.status === 403) return refuse("KEY_BLOCKED");
    if (res.status === 429) return refuse("RATE_LIMITED");
    return refuse("PROVIDER_UNREACHABLE");
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return refuse("PROVIDER_UNREACHABLE");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return refuse("PROVIDER_UNREACHABLE");
  const info = body as Record<string, unknown>;
  if (info.api_key_blocked === true || info.team_blocked === true || info.api_key_disabled === true) {
    return refuse("KEY_BLOCKED");
  }
  if (
    Array.isArray(info.acls) &&
    !info.acls.some((acl) => typeof acl === "string" && acl.startsWith("api-key:endpoint:"))
  ) {
    return refuse("NO_PERMISSION");
  }
  return { ok: true };
}

/** An error from the Claude check, as the slide's vocabulary. Most specific
 *  first: a connection error is itself an APIError, with no status. */
function claudeCheckError(err: unknown): KeyCheckError {
  if (err instanceof APIConnectionError) return "PROVIDER_UNREACHABLE";
  if (err instanceof AuthenticationError) return "INVALID_KEY";
  if (err instanceof PermissionDeniedError) return "NO_PERMISSION";
  if (err instanceof BadRequestError) return "NO_PERMISSION";
  if (err instanceof RateLimitError) return "RATE_LIMITED";
  // Timeouts that arrive as a status are the provider not answering, not a
  // refusal of the key.
  if (err instanceof RequestTimeoutError || err instanceof ClientClosedRequestError) {
    return "PROVIDER_UNREACHABLE";
  }
  if (err instanceof APIError) {
    const status = err.status;
    return typeof status === "number" && status >= 400 && status < 500
      ? "NO_PERMISSION"
      : "PROVIDER_UNREACHABLE";
  }
  // Not an API answer at all (a fetch the SDK did not wrap, a client that
  // could not be built). The name only: never a message.
  console.warn(
    "[connected-apps] Claude key check failed outside the API:",
    err instanceof Error ? err.name : typeof err
  );
  return "PROVIDER_UNREACHABLE";
}

export async function checkClaudeKey(key: string): Promise<KeyCheck> {
  if (!key) return refuse("INVALID_KEY");
  try {
    const client = new Anthropic({
      apiKey: key,
      authToken: null,
      baseURL: ANTHROPIC_API_BASE_URL,
      maxRetries: 0,
      timeout: CHECK_TIMEOUT_MS,
      fetchOptions: { cache: "no-store", redirect: "error" },
      logLevel: "off",
      openTelemetry: false,
    });
    await client.models.list({ limit: 1 });
    return { ok: true };
  } catch (err) {
    return refuse(claudeCheckError(err));
  }
}

export function checkProviderKey(provider: KeyProvider, key: string): Promise<KeyCheck> {
  if (provider === "grok") return checkGrokKey(key);
  if (provider === "claude") return checkClaudeKey(key);
  // Unreachable through the routes (isKeyProvider first); never send a key
  // anywhere for a provider this file does not know.
  return Promise.resolve(refuse("PROVIDER_UNREACHABLE"));
}
