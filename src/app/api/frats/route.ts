// Frats API — the real persistence behind the Create Frat flow and the
// unified Frats board (founder vision 2026-08-27: Frats are creator-owned
// team spaces with a profile page, an optional subscription gate, and an
// opt-in P&L/payouts system).
//
//   POST /api/frats          create a frat (auth; creator becomes FOUNDER)
//   GET  /api/frats          board list (public); ?mine=1 → only the
//                            caller's frats (founded or member of), each
//                            with the last thing said in it; one committed
//                            snapshot per response (lib/frats/read)
//
// Enforcement lives HERE, not in the client meter:
//   • payoutsEnabled requires ≥ PAYOUT_MIN_VERIFIED (3) registered
//     teammates passing the ONE eligibility predicate (Matrix badge or
//     higher = isSyndicateEligible). Re-derived server-side from badges
//     for handles that resolve to real users; under DEMO_MODE the demo
//     cast's attestation (isVerifiedHandle — itself flag-gated) covers
//     the fixture handles so the walkthrough flow still works, and a
//     flag-off deploy gets the strict real-badge rule only.
//   • Roster caps mirror the client: 3..32 total members, the founder
//     included (MIN_MEMBERS, lib/frats/roster).
//
// Ids use the historical slug grammar `sq-<slug>-<suffix>` (NOT cuid) so
// /sq/[id] routes, sq-* chat keys, and the chats dropdown keep working.

import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { getBadgesForUsers } from "@/lib/badges";
import { isSyndicateEligible } from "@/lib/syndicates/demo";
import { isVerifiedHandle, PAYOUT_MIN_VERIFIED } from "@/lib/frats/demo";
import { meetsMinMembers, NEED_TWO_WORDS } from "@/lib/frats/roster";
import { serializeFrat, type FratWithMembers } from "@/lib/frats/serialize";
import { readFratBoard } from "@/lib/frats/read";
import { lastSaidIn } from "@/lib/frats/last";
import { getCreatorSubSettings } from "@/lib/creatorSubs";

export const dynamic = "force-dynamic";

const NAME_MIN = 3;
const NAME_MAX = 32;
const TAGLINE_MAX = 60;
const MAX_MEMBERS = 32; // total, including the founder
const HANDLE_RE = /^[a-z0-9_]{1,30}$/;

type PostBody = {
  name?: unknown;
  tagline?: unknown;
  imageUrl?: unknown;
  bannerUrl?: unknown;
  subscriberGated?: unknown;
  payoutsEnabled?: unknown;
  members?: unknown; // string[] of @handles (without the founder)
};

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

/** Loose https-URL shape check — mirrors the launchpad metadata route's
 *  approach (S3 publicUrls; no fetch, just parseability + protocol). */
function urlOk(v: unknown): v is string | null | undefined {
  if (v === undefined || v === null) return true;
  if (typeof v !== "string" || v.length > 2048) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return slug || "frat";
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = await rateLimit(`frats:create:${user.id}`, {
    max: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  let body: PostBody;
  try {
    body = (await req.json()) as PostBody;
  } catch {
    return bad("INVALID_JSON");
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < NAME_MIN || name.length > NAME_MAX) {
    return bad("NAME_LENGTH");
  }
  const tagline =
    typeof body.tagline === "string" ? body.tagline.trim().slice(0, TAGLINE_MAX) : null;
  if (!urlOk(body.imageUrl) || !urlOk(body.bannerUrl)) return bad("BAD_URL");
  const imageUrl = (body.imageUrl as string | null | undefined) ?? null;
  const bannerUrl = (body.bannerUrl as string | null | undefined) ?? null;
  const subscriberGated = body.subscriberGated === true;
  // A frat may only advertise "subscribers only" if the founder actually HAS
  // a subscription product. This was accepted as a bare boolean, so a creator
  // with creator-subs switched off could ship a frat whose profile rendered
  // the Subscribers badge and whose chat showed a subscribe wall that nobody
  // could ever satisfy — the flag was a label with no product behind it.
  //
  // Same check, same error code, as the two sibling routes that already got
  // this right: POST /api/posts:150-159 and POST /api/streams:226-234.
  //
  // Scope note, recorded rather than overstated: this makes the LABEL honest,
  // it does not add a new access gate. Server-side frat room access is and
  // remains roster-only (rooms/[roomKey]/messages/route.ts:116-128) — a
  // non-member is already refused with MEMBERS_ONLY regardless of this flag,
  // and `subscriberGated` gates the CLIENT join/subscribe wall in
  // MarketChatAccess.tsx (which is still a localStorage demo grant). Enforcing
  // it against existing roster members would lock a frat's own team out of
  // their room, which is not what the toggle means.
  if (subscriberGated) {
    const settings = await getCreatorSubSettings(user.id);
    if (!settings?.enabled) {
      return NextResponse.json({ error: "CREATOR_SUBS_NOT_ENABLED" }, { status: 403 });
    }
  }
  const payoutsEnabled = body.payoutsEnabled === true;

  // ── Roster ──
  const founderHandle = user.username.toLowerCase();
  const rawMembers = Array.isArray(body.members) ? body.members : [];
  const handles: string[] = [];
  for (const m of rawMembers) {
    if (typeof m !== "string") return bad("BAD_MEMBER");
    const h = m.trim().replace(/^@/, "").toLowerCase();
    if (!HANDLE_RE.test(h)) return bad("BAD_MEMBER_HANDLE");
    if (h === founderHandle) continue; // founder rides its own row
    if (!handles.includes(h)) handles.push(h);
  }
  // The founder and two others at least (founder 2026-12-30).
  if (!meetsMinMembers(handles.length + 1)) {
    return NextResponse.json({ ok: false, error: "NEED_TWO_MEMBERS", message: NEED_TWO_WORDS }, { status: 400 });
  }
  if (handles.length > MAX_MEMBERS - 1) return bad("TOO_MANY_MEMBERS", 422);

  // Resolve @handles to real accounts where they exist (username is the
  // handle). Unresolved handles stay as display-only rows (demo cast /
  // not-yet-registered teammates) with userId null.
  const users = await prisma.user.findMany({
    where: { username: { in: handles, mode: "insensitive" } },
    select: { id: true, username: true },
  });
  const idByHandle = new Map(users.map((u) => [u.username.toLowerCase(), u.id]));

  // ── Payouts gate: 3 verified teammates, re-derived server-side ──
  if (payoutsEnabled) {
    const resolvedIds = [...idByHandle.values()];
    const badgeMap = await getBadgesForUsers([user.id, ...resolvedIds]);
    let verified = 0;
    if (isSyndicateEligible(badgeMap.get(user.id) ?? [])) verified += 1;
    for (const h of handles) {
      const uid = idByHandle.get(h);
      if (uid) {
        if (isSyndicateEligible(badgeMap.get(uid) ?? [])) verified += 1;
      } else if (isVerifiedHandle(h)) {
        // Demo-cast attestation — isVerifiedHandle is gated to a plain
        // local `next dev` and returns false on every deployed build
        // (DEMO_MODE beta included), so deploys stay strictly real-badge.
        verified += 1;
      }
    }
    if (verified < PAYOUT_MIN_VERIFIED) {
      return bad("PAYOUTS_NEEDS_3_VERIFIED", 422);
    }
  }

  // ── Slug id in the historical grammar; retry on the (unlikely) clash ──
  const baseSlug = slugify(name);
  let created: FratWithMembers | null = null;
  for (let attempt = 0; attempt < 3 && !created; attempt++) {
    const id = `sq-${baseSlug}-${randomBytes(3).toString("hex")}`;
    try {
      created = await prisma.frat.create({
        data: {
          id,
          name,
          tagline,
          imageUrl,
          bannerUrl,
          creatorId: user.id,
          subscriberGated,
          payoutsEnabled,
          members: {
            create: [
              { handle: founderHandle, userId: user.id, role: "FOUNDER" },
              ...handles.map((h) => ({
                handle: h,
                userId: idByHandle.get(h) ?? null,
                role: "MEMBER" as const,
              })),
            ],
          },
        },
        include: {
          members: {
            include: {
              user: {
                select: { username: true, displayName: true, avatarUrl: true },
              },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      });
    } catch (e) {
      // P2002 on the id → regenerate the suffix and retry.
      if ((e as { code?: string })?.code !== "P2002") throw e;
    }
  }
  if (!created) return bad("ID_COLLISION", 500);

  return NextResponse.json({ ok: true, frat: serializeFrat(created) });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mine = url.searchParams.get("mine") === "1";

  let where: Prisma.FratWhereInput = {};
  let readerId: string | null = null;
  if (mine) {
    let user;
    try {
      user = await requireUser();
    } catch {
      return bad("UNAUTHORIZED", 401);
    }
    where = {
      OR: [{ creatorId: user.id }, { members: { some: { userId: user.id } } }],
    };
    readerId = user.id;
  }

  // ── ONE COMMITTED SNAPSHOT PER BOARD ──
  // The frat rows, their rosters and the members' accounts are separate
  // SELECTs; read in one REPEATABLE READ, read-only transaction, a roster
  // save, Kick, Ban or Leave committing mid-read is in this response entirely
  // or not at all — never a frat counted against half of one, nor a roster
  // beside a payouts flag it no longer earns (Leave clears the flag in the
  // same commit as its removal) (lib/frats/read).
  const frats = await readFratBoard(where);
  if (readerId === null) return NextResponse.json({ ok: true, frats: frats.map(serializeFrat) });

  // What was said stays with the members: only ?mine=1 has it. Without it the
  // list still stands.
  const last = await lastSaidIn(frats.map((f) => f.id), readerId).catch((err) => {
    console.warn("[frats] last messages failed:", err instanceof Error ? err.message : err);
    return null;
  });
  return NextResponse.json({ ok: true, frats: frats.map((f) => ({ ...serializeFrat(f), last: last?.get(f.id) ?? null })) });
}
