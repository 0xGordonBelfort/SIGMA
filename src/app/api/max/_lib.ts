// Max with a connected model: the steps each of his routes takes first, once and in one
// order. (The leading underscore keeps Next from routing this file.)
//
//   1. WHO IS ASKING. The session, and nothing else. Nobody signed in is 401. What would
//      change something and was sent by another site's page is 403.
//   2. WHETHER HE IS THEIRS. MAXX AI, asked of the account on the server every time
//      (connected-apps/access.ts), is 403 without it. Not where money a model still holds
//      is looked at, sold or sent back: that is theirs, whatever they pay for.
//   3. HOW OFTEN. Counted per account. Listening and speaking cost Sigma money, and
//      thinking costs the person's own.
//
// A refusal is { error, message }, and its message can be shown. None of them is a 502 or
// above unless the same request can simply be sent again: that is what the drawer does
// with those.

import "server-only";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
import type { MaxError, MaxRefusal } from "@/lib/max/agent/types";
import { rateLimit } from "@/lib/rateLimit";

const LIMITS = {
  /** What the drawer shows. */
  read: { max: 120, windowMs: 60_000 },
  turn: { max: 60, windowMs: 5 * 60_000 },
  /** An action is asked after until it is over. */
  act: { max: 240, windowMs: 5 * 60_000 },
  set: { max: 30, windowMs: 10 * 60_000 },
};

export const answer = <T extends object>(body: T, status = 200): NextResponse => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export const refuse = (status: number, error: MaxError, message: string): NextResponse => answer<MaxRefusal>({ error, message }, status);
export const unreadable = (): NextResponse => refuse(400, "BAD_REQUEST", "That request could not be read. Nothing was done.");

/** Sent by a page of another site. Every browser that can be made to do that says so in one
 *  of the two headers. */
function fromElsewhere(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return true;
  const origin = req.headers.get("origin");
  if (origin === null) return false;
  try {
    return new URL(origin).host !== new URL(req.url).host;
  } catch {
    return true;
  }
}

type SignedIn = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

/** `anyway`: an account without MAXX AI passes too, and `unlocked` says that it has none. */
export async function maxGate(req: Request, call: keyof typeof LIMITS, anyway = false): Promise<{ ok: true; user: SignedIn; unlocked: boolean } | { ok: false; res: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, res: refuse(401, "UNAUTHENTICATED", "Sign in to talk to Maxx.") };
  if (req.method !== "GET" && fromElsewhere(req)) return { ok: false, res: unreadable() };
  const { unlocked } = await getMaxAiAccess(user);
  if (!unlocked && !anyway) return { ok: false, res: refuse(403, "NOT_SUBSCRIBED", "Talking to Maxx comes with MAXX AI.") };
  const limit = await rateLimit(`max-${call}:${user.id}`, LIMITS[call]);
  if (!limit.ok) return { ok: false, res: refuse(429, "RATE_LIMITED", "That was a lot at once. Give me a moment.") };
  return { ok: true, user, unlocked };
}

/** A route's own work. What goes wrong in it is one line in the log, and an answer that
 *  says nothing about it. */
export async function working(name: string, work: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await work();
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    console.error(`[max/${name}]`, e instanceof Error ? `${e.name}${typeof code === "string" ? ` (${code})` : ""}: ${e.message.slice(0, 300)}` : typeof e);
    return refuse(500, "SERVER_ERROR", "I can't do that right now. Try again in a moment.");
  }
}

/** The JSON object in a body, or null: there is none, or it is far too long to be one of
 *  ours. */
export async function bodyOf(req: Request, most = 8_192): Promise<Record<string, unknown> | null> {
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return null;
  const text = await req.text().catch(() => "");
  if (!text || text.length > most) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
