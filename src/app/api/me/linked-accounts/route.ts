// Multi-account support — list / add linked accounts for the current user.
//
//   GET   → returns every account this user has linked (with display
//           name + @handle + avatar) so the mobile drawer's switcher
//           can render their avatars.
//   POST  → adds a new linked account. Body: { email, password }.
//           Validates the credentials against Supabase, stores the
//           resulting refresh token, and creates a LinkedAccount row.
//           Does NOT switch into the account — that's a separate call
//           to /switch so the UX can wait for an explicit tap.
//
// Refresh tokens are ENCRYPTED AT REST before they reach the database —
// see src/lib/linkedAccountToken.ts. No migration was needed: the column
// stays TEXT and holds a self-describing "sgenc.<ver>.…" envelope. Rows
// written before this landed carry no prefix, are still accepted on read,
// and re-encrypt on their next rotation in ./[id]/switch/route.ts.

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { encryptRefreshToken } from "@/lib/linkedAccountToken";

/** Returns the prisma model accessor or null when the client hasn't
 *  been regenerated against the new schema yet. Lets the API degrade
 *  gracefully (returns empty list) rather than 500ing. */
function linkedModel() {
  const m = (prisma as any).linkedAccount;
  return m && typeof m.findMany === "function" ? m : null;
}

/* ── Attempt limiter ──────────────────────────────────────────────
 * POST validates arbitrary email+password against Supabase, so without
 * a cap it is a server-side credential-stuffing oracle (and originates
 * from our own IP, risking Supabase per-IP auth throttling of ALL
 * users). Cap link attempts per signed-in owner. In-memory sliding
 * window mirrors the Max chat limiter; per-process + cold-start-
 * resetting — a multi-instance deploy needs a shared store (Redis). */
const LINK_WINDOW_MS = 10 * 60_000;
const LINK_MAX_PER_WINDOW = 5;
const linkAttempts = new Map<string, number[]>();

function checkLinkRateLimit(
  ownerId: string
): { ok: true } | { ok: false; retryAfterMs: number } {
  const now = Date.now();
  // Opportunistic eviction of stale buckets (bounded memory).
  for (const [id, stamps] of linkAttempts) {
    const newest = stamps[stamps.length - 1];
    if (newest === undefined || now - newest >= LINK_WINDOW_MS) {
      linkAttempts.delete(id);
    }
  }
  const fresh = (linkAttempts.get(ownerId) ?? []).filter(
    (t) => now - t < LINK_WINDOW_MS
  );
  if (fresh.length >= LINK_MAX_PER_WINDOW) {
    return { ok: false, retryAfterMs: LINK_WINDOW_MS - (now - fresh[0]) };
  }
  fresh.push(now);
  linkAttempts.set(ownerId, fresh);
  return { ok: true };
}

export async function GET() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const m = linkedModel();
  if (!m) return NextResponse.json({ accounts: [] });
  const rows = await m.findMany({
    where: { ownerId: me.id },
    orderBy: { lastUsedAt: "desc" },
    // select, not include: an include drags the session-capable
    // refreshToken column into this handler for no reason.
    select: {
      id: true,
      lastUsedAt: true,
      linked: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
    },
  });
  return NextResponse.json({
    accounts: rows.map((r: any) => ({
      id: r.id,
      user: r.linked,
      lastUsedAtIso: r.lastUsedAt?.toISOString?.() ?? null,
    })),
  });
}

const PostSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const m = linkedModel();
  if (!m) {
    return NextResponse.json(
      { error: "LINKED_ACCOUNTS_NOT_AVAILABLE" },
      { status: 503 }
    );
  }

  // Throttle password-check attempts per owner before touching Supabase.
  const limit = checkLinkRateLimit(me.id);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "RATE_LIMITED", retryAfterMs: limit.retryAfterMs },
      { status: 429 }
    );
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof PostSchema>;
  try {
    body = PostSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    return NextResponse.json(
      { error: "SUPABASE_NOT_CONFIGURED" },
      { status: 500 }
    );
  }

  // Use a fresh anon-key client (NOT the user's existing session) so
  // the password-check doesn't disturb the current Supabase cookie.
  const sb = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.auth.signInWithPassword({
    email: body.email.trim().toLowerCase(),
    password: body.password,
  });
  if (error || !data?.session || !data?.user) {
    return NextResponse.json(
      { error: "INVALID_CREDENTIALS" },
      { status: 400 }
    );
  }

  // Find the linked user in our DB by their Supabase id.
  const linkedUser = await prisma.user.findUnique({
    where: { supabaseId: data.user.id },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
    },
  });
  if (!linkedUser) {
    return NextResponse.json(
      { error: "USER_NOT_PROVISIONED" },
      { status: 404 }
    );
  }
  if (linkedUser.id === me.id) {
    return NextResponse.json(
      { error: "CANNOT_LINK_SELF" },
      { status: 400 }
    );
  }

  // Upsert by (ownerId, linkedUserId) — re-adding the same account
  // refreshes the stored refresh token + lastUsedAt instead of
  // erroring on the unique constraint.
  // Encrypt once, use for both branches. Together with the rotation write
  // in ./[id]/switch/route.ts this is the ONLY path a token enters the table.
  const storedToken = encryptRefreshToken(data.session.refresh_token);
  const row = await m.upsert({
    where: {
      ownerId_linkedUserId: {
        ownerId: me.id,
        linkedUserId: linkedUser.id,
      },
    },
    update: {
      refreshToken: storedToken,
      lastUsedAt: new Date(),
    },
    create: {
      ownerId: me.id,
      linkedUserId: linkedUser.id,
      refreshToken: storedToken,
    },
  });

  return NextResponse.json({
    ok: true,
    account: {
      id: row.id,
      user: linkedUser,
    },
  });
}
