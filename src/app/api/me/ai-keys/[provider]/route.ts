// POST   /api/me/ai-keys/[provider]  { key }  check a Grok or Claude API key
//        with the provider, store it encrypted, answer its status
//        (connected + last four characters), never the key.
// DELETE /api/me/ai-keys/[provider]           remove the stored key (soft
//        revoke: the row stays, its envelope is blanked).
// [provider] is "grok" | "claude"; anything else is 404.
//
// Both methods, in this order:
//   1. signed in, else 401 UNAUTHENTICATED;
//   2. same origin, else 403 FORBIDDEN_ORIGIN. This app has no CSRF token
//      and the session is a cookie, so without this a cross-site form or
//      script could make a signed-in member's browser swap their key for an
//      attacker's, and every later AI call would bill, and be readable by,
//      the attacker. Sec-Fetch-Site when the browser sends it, then Origin;
//   3. a known provider, else 404 NOT_FOUND.
// POST then:
//   4. Content-Type application/json, else 400 BAD_REQUEST (no HTML form
//      can send that type);
//   5. MAXX AI unlocked for this account, asked again here (access.ts),
//      else 403 NOT_SUBSCRIBED;
//   6. at most 10 saves per account per 10 minutes, else 429 RATE_LIMITED
//      with retryAfterSeconds: each save calls the provider;
//   7. storage ready, else 503 NOT_CONFIGURED (no encryption key) or
//      NOT_MIGRATED (no table); a probe that throws is 503 SERVER_ERROR;
//   8. a JSON body { key } that can be a key at all, else 400 BAD_REQUEST;
//   9. the provider's own key shape, else 422 WRONG_PROVIDER;
//  10. the provider accepts it (validate.ts), else 422 INVALID_KEY /
//      KEY_BLOCKED / NO_PERMISSION, 429 RATE_LIMITED or 502
//      PROVIDER_UNREACHABLE;
//  11. saved: 200 { ok: true, status }.
// DELETE then, with no subscription check (anyone may remove their own key):
//   no table → 200 { ok: true } (nothing can be stored); otherwise the soft
//   revoke, then 200 { ok: true }. It revokes whenever the table exists,
//   even with the encryption key unset or malformed: a key saved before that
//   is still in its row and must stay removable. A probe that throws is
//   503 SERVER_ERROR.
//
// Anything unexpected is 500 SERVER_ERROR, logged as the error's name and
// code only: never the key, never the body. Every answer is JSON
// (KeySaveResponse / KeyRemoveResponse), never echoes the key and is never
// cached.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rateLimit";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
import {
  keyStorage,
  keyTableExists,
  revokeProviderKey,
  saveProviderKey,
} from "@/lib/connected-apps/store";
import { checkProviderKey } from "@/lib/connected-apps/validate";
import {
  isKeyProvider,
  looksLikeProviderKey,
  normalizeKey,
  type KeyCheckError,
  type KeyProvider,
  type KeyRemoveResponse,
  type KeyRouteError,
  type KeySaveResponse,
  type KeyStorage,
} from "@/lib/connected-apps/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ provider: string }> };

const SAVE_LIMIT = { max: 10, windowMs: 600_000 };

/** A key is at most 512 characters: a body far past that is not one. */
const MAX_BODY_CHARS = 4_096;

const CHECK_STATUS: Record<KeyCheckError, number> = {
  INVALID_KEY: 422,
  KEY_BLOCKED: 422,
  NO_PERMISSION: 422,
  RATE_LIMITED: 429,
  PROVIDER_UNREACHABLE: 502,
};

function answer(
  body: KeySaveResponse | KeyRemoveResponse,
  status: number,
  headers?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function refused(error: KeyRouteError, status: number): NextResponse {
  return answer({ ok: false, error }, status);
}

/** The error's name and code (a Prisma "P2002", say): never its message,
 *  which could quote what was sent. */
function errorTag(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" ? `${e.name} (${code})` : e.name;
}

/** Fetch Metadata first (every current browser sends it); Origin for the
 *  ones that do not. A request with neither is not a browser's cross-site
 *  one: browsers send Origin on every cross-site POST and DELETE, and no
 *  HTML form can send a JSON body (step 4) or a DELETE. */
function isSameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    // "null" (a sandboxed frame, a privacy redirect) or garbage.
    return false;
  }
}

function isJsonRequest(req: Request): boolean {
  const type = req.headers.get("content-type");
  return !!type && type.split(";")[0]!.trim().toLowerCase() === "application/json";
}

type SignedInUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

type Gate =
  | { ok: true; userId: string; user: SignedInUser; provider: KeyProvider }
  | { ok: false; response: NextResponse };

/** Steps 1 to 3, the same for both methods. */
async function gate(req: Request, ctx: RouteContext): Promise<Gate> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, response: refused("UNAUTHENTICATED", 401) };
  if (!isSameOrigin(req)) return { ok: false, response: refused("FORBIDDEN_ORIGIN", 403) };
  const { provider } = await ctx.params;
  if (!isKeyProvider(provider)) return { ok: false, response: refused("NOT_FOUND", 404) };
  return { ok: true, userId: user.id, user, provider };
}

/** The pasted key from a JSON body { key }, or null when there is none that
 *  could be a key. */
async function readKey(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_CHARS) return null;
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return null;
  }
  if (raw.length > MAX_BODY_CHARS) return null;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return normalizeKey((body as { key?: unknown }).key);
}

export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  try {
    const g = await gate(req, ctx);
    if (!g.ok) return g.response;
    const { user, userId, provider } = g;

    if (!isJsonRequest(req)) return refused("BAD_REQUEST", 400);

    const access = await getMaxAiAccess(user);
    if (!access.unlocked) return refused("NOT_SUBSCRIBED", 403);

    const limit = await rateLimit(`ai-key:${userId}`, SAVE_LIMIT);
    if (!limit.ok) {
      const retryAfterSeconds = Math.max(1, Math.ceil(limit.retryAfterMs / 1000));
      return answer({ ok: false, error: "RATE_LIMITED", retryAfterSeconds }, 429, {
        "Retry-After": String(retryAfterSeconds),
      });
    }

    let storage: KeyStorage;
    try {
      storage = await keyStorage();
    } catch (e) {
      console.error("[me/ai-keys] storage probe failed:", errorTag(e));
      return refused("SERVER_ERROR", 503);
    }
    if (storage === "no_key") return refused("NOT_CONFIGURED", 503);
    if (storage === "not_migrated") return refused("NOT_MIGRATED", 503);

    const key = await readKey(req);
    if (!key) return refused("BAD_REQUEST", 400);
    if (!looksLikeProviderKey(provider, key)) return refused("WRONG_PROVIDER", 422);

    const check = await checkProviderKey(provider, key);
    if (!check.ok) return refused(check.error, CHECK_STATUS[check.error]);

    const status = await saveProviderKey(userId, provider, key);
    return answer({ ok: true, status }, 200);
  } catch (e) {
    console.error("[me/ai-keys] POST failed:", errorTag(e));
    return refused("SERVER_ERROR", 500);
  }
}

export async function DELETE(req: Request, ctx: RouteContext): Promise<NextResponse> {
  try {
    const g = await gate(req, ctx);
    if (!g.ok) return g.response;

    let tableExists: boolean;
    try {
      tableExists = await keyTableExists();
    } catch (e) {
      console.error("[me/ai-keys] storage probe failed:", errorTag(e));
      return refused("SERVER_ERROR", 503);
    }
    if (tableExists) await revokeProviderKey(g.userId, g.provider);
    return answer({ ok: true }, 200);
  } catch (e) {
    console.error("[me/ai-keys] DELETE failed:", errorTag(e));
    return refused("SERVER_ERROR", 500);
  }
}
