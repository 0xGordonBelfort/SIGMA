// The browser's side of Connected Apps: what the server decided, and saving or
// removing a Grok or Claude key. The welcome tour's slide and its key sheet use
// it (components/tour/ConnectedApps, KeyModal), and the phone profile's Connect
// apps drawer (components/profile/phone/ConnectApps).
//
// A key passes through on its way to the server and stays nowhere: the browser
// only ever has its last four characters afterwards.

import {
  APP_LABEL,
  aiKeyUrl,
  type ConnectedAppsState,
  type KeyProvider,
  type KeyRouteError,
  type KeyStatus,
  type KeyStorage,
} from "./providers";

const STORAGE_VALUES: ReadonlySet<string> = new Set<KeyStorage>(["ready", "not_migrated", "no_key"]);

const ROUTE_ERRORS: ReadonlySet<string> = new Set<KeyRouteError>([
  "INVALID_KEY",
  "KEY_BLOCKED",
  "NO_PERMISSION",
  "PROVIDER_UNREACHABLE",
  "RATE_LIMITED",
  "UNAUTHENTICATED",
  "FORBIDDEN_ORIGIN",
  "NOT_FOUND",
  "BAD_REQUEST",
  "WRONG_PROVIDER",
  "NOT_SUBSCRIBED",
  "NOT_MIGRATED",
  "NOT_CONFIGURED",
  "SERVER_ERROR",
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** A KeyStatus as the contract shapes it. */
export function isKeyStatus(v: unknown): v is KeyStatus {
  return (
    isRecord(v) &&
    typeof v.connected === "boolean" &&
    (v.hint === null || typeof v.hint === "string")
  );
}

/** GET /api/me/connected-apps's answer, rebuilt from the contract's fields
 *  only, or null when it is not in that shape. */
export function parseState(v: unknown): ConnectedAppsState | null {
  if (!isRecord(v)) return null;
  const { unlocked, x, storage, keys } = v;
  if (typeof unlocked !== "boolean" || !isRecord(x) || !isRecord(keys)) return null;
  const { configured, connected } = x;
  if (typeof configured !== "boolean" || typeof connected !== "boolean") return null;
  if (typeof storage !== "string" || !STORAGE_VALUES.has(storage)) return null;
  const { grok, claude } = keys;
  if (!isKeyStatus(grok) || !isKeyStatus(claude)) return null;
  return {
    unlocked,
    x: { configured, connected },
    storage: storage as KeyStorage,
    keys: {
      grok: { connected: grok.connected, hint: grok.hint },
      claude: { connected: claude.connected, hint: claude.hint },
    },
  };
}

/** "Too many tries", with the wait the server gave (its limit runs ten
 *  minutes, so "a minute" would often be wrong), or none when it gave none
 *  (the provider's own limit). */
function rateLimitedText(retryAfterSeconds: number | null): string {
  if (retryAfterSeconds === null || !(retryAfterSeconds > 0)) {
    return "Too many tries. Try again in a few minutes.";
  }
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes <= 1
    ? "Too many tries. Try again in a minute."
    : `Too many tries. Try again in ${minutes} minutes.`;
}

/** Why a save failed, in the slide's words. Anything unknown, or no answer
 *  at all, is the plain "Couldn't save". */
export function saveErrorText(
  provider: KeyProvider,
  code: KeyRouteError | null,
  retryAfterSeconds: number | null = null
): string {
  const name = APP_LABEL[provider];
  switch (code) {
    case "WRONG_PROVIDER":
      return provider === "grok"
        ? "Grok API keys start with xai-."
        : "Use an API key from the Claude Console. It starts with sk-ant-api.";
    case "INVALID_KEY":
      return "That key didn\u2019t work. Check it and try again.";
    case "KEY_BLOCKED":
      return "That key is blocked or disabled.";
    case "NO_PERMISSION":
      return "That key doesn\u2019t have the access Sigma needs.";
    case "PROVIDER_UNREACHABLE":
      return `Couldn\u2019t reach ${name} to check the key. Try again.`;
    case "RATE_LIMITED":
      return rateLimitedText(retryAfterSeconds);
    case "NOT_SUBSCRIBED":
      return `Connecting ${name} needs MAXX AI.`;
    case "NOT_MIGRATED":
    case "NOT_CONFIGURED":
      return "Saving keys isn\u2019t available yet.";
    case "UNAUTHENTICATED":
      return "Sign in again to connect.";
    case "BAD_REQUEST":
      return "Paste the whole key.";
    default:
      return "Couldn\u2019t save the key. Try again.";
  }
}

export const REMOVE_FAILED = "Couldn\u2019t remove the key. Try again.";

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** The route's error code, or, when the body says nothing, what the status
 *  alone can say. */
function routeError(body: unknown, status: number): KeyRouteError | null {
  const code = isRecord(body) && body.ok === false ? body.error : null;
  if (typeof code === "string" && ROUTE_ERRORS.has(code)) return code as KeyRouteError;
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 429) return "RATE_LIMITED";
  return null;
}

/** What came of a save: the stored key's status, or why there is none (null:
 *  no answer that says). */
export type KeySaved =
  | { status: KeyStatus }
  | { status: null; error: KeyRouteError | null; retryAfterSeconds: number | null };

/** Send a pasted key: the server checks it with the provider and stores it
 *  encrypted. Never throws. */
export async function saveKey(provider: KeyProvider, key: string): Promise<KeySaved> {
  try {
    const res = await fetch(aiKeyUrl(provider), {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ key }),
    });
    const body = await readJson(res);
    const answered = isRecord(body) && body.ok === true ? body.status : null;
    if (res.ok && isKeyStatus(answered)) return { status: answered };
    return {
      status: null,
      error: routeError(body, res.status),
      retryAfterSeconds:
        isRecord(body) && typeof body.retryAfterSeconds === "number" ? body.retryAfterSeconds : null,
    };
  } catch {
    return { status: null, error: null, retryAfterSeconds: null };
  }
}

/** Remove the stored key: true once the server has. Never throws. */
export async function removeKey(provider: KeyProvider): Promise<boolean> {
  try {
    const res = await fetch(aiKeyUrl(provider), {
      method: "DELETE",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    const body = await readJson(res);
    return res.ok && isRecord(body) && body.ok === true;
  } catch {
    return false;
  }
}
