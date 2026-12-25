// GET /api/theses/by-token?chain=&address=
// GET /api/theses/by-token?subject=
//
// Every thesis on one token, newest first, for the phone token page's Thesis
// tab and the thesis under a holder's row. lib/thesis/byToken.ts has which
// theses those are, what each is made of, and who is shown to whom.
//
// `subject` is the key one thesis is filed under (lib/thesis/types
// thesisSubjectId): how a perp or an NFT collection is asked for.
//
// Read-only. A signed-out reader gets the public ones; the answer is the
// viewer's own (their likes, their blocks), so nobody caches it.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { CHAINS } from "@/lib/marketTokens/dexscreener";
import { isTokenAddress } from "@/lib/marketTokens/priceHistory";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { thesesOnSubject, thesesOnToken } from "@/lib/thesis/byToken";
import type { TokenThesesAnswer } from "@/lib/thesis/tokenTheses";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 90, windowMs: 60_000 };
const SUBJECT = /^(meme|stock|perp|nft):[\w:-]{1,120}$/;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const chain = q.get("chain") ?? "";
  const address = (q.get("address") ?? "").trim();
  const subject = q.get("subject");
  if (subject !== null ? !SUBJECT.test(subject) : !(CHAINS as readonly string[]).includes(chain) || !isTokenAddress(chain, address)) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  const user = await getCurrentUser().catch(() => null);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`theses-by-token:${user?.id ?? ip}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const viewer = user?.id ?? null;
    const demo = await getDemoMode();
    const theses = subject !== null ? await thesesOnSubject(subject, viewer, demo) : await thesesOnToken(chain, address, viewer, demo);
    return NextResponse.json({ theses } satisfies TokenThesesAnswer, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.warn(`[/api/theses/by-token] ${subject ?? `${chain}:${address}`}`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
