// Connected Apps (founder, 2026-12-21): the welcome tour's slide right after
// MAXX AI. X is always live (the existing X data authorization behind the
// pre-launch mechanics). ChatGPT, Grok and Claude are the MAXX AI harness:
// they unlock only for a Max AI subscriber, decided on the server
// (access.ts) and checked again by every write, never from client state.
// Until Max AI checkout exists, only admins unlock. Every tile reads
// "Connect" (the action, never the build status: founder, 2026-12-21).
// ChatGPT's OAuth is not wired until OpenAI registers Sigma's Sign in with
// ChatGPT client, so its tap answers with an error state; Grok and Claude
// take an API key, checked with the provider and stored encrypted
// (keyCrypto.ts, store.ts).
//
// This file is the shared vocabulary: no "use client" and no server-only
// imports, so the tour (client), the routes and the server page all use it.

export type ConnectedAppId = "x" | "chatgpt" | "grok" | "claude";

/** The apps that take an API key. */
export type KeyProvider = "grok" | "claude";
export const KEY_PROVIDERS: readonly KeyProvider[] = ["grok", "claude"];

export function isKeyProvider(v: unknown): v is KeyProvider {
  return v === "grok" || v === "claude";
}

export const APP_LABEL: Record<ConnectedAppId, string> = {
  x: "X",
  chatgpt: "ChatGPT",
  grok: "Grok",
  claude: "Claude",
};

/** The makers' marks: the same files the Platforms step shows. */
export const APP_LOGO: Record<Exclude<ConnectedAppId, "x">, { src: string; w: number; h: number }> = {
  chatgpt: { src: "/signin/platforms/chatgpt.png", w: 66, h: 66 },
  grok: { src: "/signin/platforms/grok.png", w: 68, h: 66 },
  claude: { src: "/signin/platforms/claude.png", w: 66, h: 66 },
};

/** One stored key as the browser may see it: never the key itself. */
export interface KeyStatus {
  connected: boolean;
  /** The key's last four characters, shown as ••••abcd. */
  hint: string | null;
}

/** Whether keys can be saved: the table's SQL is applied ("not_migrated"
 *  until then) and the encryption key is set ("no_key" until then). */
export type KeyStorage = "ready" | "not_migrated" | "no_key";

/** Everything the Connected Apps slide shows, as the server decides it. */
export interface ConnectedAppsState {
  /** MAXX AI unlocks ChatGPT, Grok and Claude (access.ts). */
  unlocked: boolean;
  /** It does not, and one of them has a wallet from before: what is in that stays
   *  theirs, so Maxx's drawer, the only way to it, opens all the same. */
  modelWallet?: true;
  x: {
    /** The deployment can link X (/api/x/connect would not answer 503). */
    configured: boolean;
    connected: boolean;
  };
  storage: KeyStorage;
  /** Always both providers; NO_KEY when locked or unread. */
  keys: Record<KeyProvider, KeyStatus>;
}

export const NO_KEY: KeyStatus = { connected: false, hint: null };

/** What the slide shows without the server's answer: everything gated stays
 *  locked. Never unlocked by default. */
export const FALLBACK_STATE: ConnectedAppsState = {
  unlocked: false,
  x: { configured: true, connected: false },
  storage: "not_migrated",
  keys: { grok: NO_KEY, claude: NO_KEY },
};

/** GET: the signed-in viewer's ConnectedAppsState. */
export const CONNECTED_APPS_URL = "/api/me/connected-apps";

/** POST { key } saves a key (after the provider accepts it); DELETE removes it. */
export function aiKeyUrl(provider: KeyProvider): string {
  return `/api/me/ai-keys/${provider}`;
}

export const KEY_MIN_LENGTH = 20;
export const KEY_MAX_LENGTH = 512;

/** The pasted key, trimmed, or null when it cannot be a key at all
 *  (printable ASCII, no spaces, 20 to 512 characters). */
export function normalizeKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim();
  if (key.length < KEY_MIN_LENGTH || key.length > KEY_MAX_LENGTH) return null;
  if (!/^[\x21-\x7e]+$/.test(key)) return null;
  return key;
}

/** The provider's own key shape. xAI keys start "xai-"; Claude Console API
 *  keys start "sk-ant-api". Claude.ai sign-in tokens (sk-ant-oat…) and admin
 *  keys (sk-ant-admin…) are refused: Anthropic forbids apps from collecting
 *  Claude.ai credentials, and an admin key is not for inference. */
export function looksLikeProviderKey(provider: KeyProvider, key: string): boolean {
  if (provider === "grok") return key.startsWith("xai-");
  return key.startsWith("sk-ant-api");
}

/** Why the provider would not take the key (validate.ts). */
export type KeyCheckError =
  | "INVALID_KEY"
  | "KEY_BLOCKED"
  | "NO_PERMISSION"
  | "PROVIDER_UNREACHABLE"
  | "RATE_LIMITED";

/** Every error the key routes answer with. */
export type KeyRouteError =
  | KeyCheckError
  | "UNAUTHENTICATED"
  | "FORBIDDEN_ORIGIN"
  | "NOT_FOUND"
  | "BAD_REQUEST"
  | "WRONG_PROVIDER"
  | "NOT_SUBSCRIBED"
  | "NOT_MIGRATED"
  | "NOT_CONFIGURED"
  | "SERVER_ERROR";

export type KeySaveResponse =
  | { ok: true; status: KeyStatus }
  | { ok: false; error: KeyRouteError; retryAfterSeconds?: number };

export type KeyRemoveResponse = { ok: true } | { ok: false; error: KeyRouteError };
