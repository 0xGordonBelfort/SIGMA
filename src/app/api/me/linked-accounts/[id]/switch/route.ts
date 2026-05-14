// Switch the active session into a linked account.
//
// Reads the stored refresh token, asks Supabase for a fresh session,
// and writes the new auth cookies via the SSR client. The client
// reloads after a 200 response — once cookies flip, getCurrentUser()
// resolves to the linked account on every subsequent request.
//
// Reciprocity: when account A switches into B, we also create a
// reverse LinkedAccount row pointing B → A (with B's NEW refresh
// token) so the user can switch back from B without re-auth. We use
// the previous session's existing refresh token, captured before the
// cookie swap.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createClient as createServerSupabase } from "@/lib/supabase/server";

function linkedModel() {
  const m = (prisma as any).linkedAccount;
  return m && typeof m.findUnique === "function" ? m : null;
}

export async function POST(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

  const { id } = await params;
  const row = await m.findUnique({
    where: { id },
    include: { linked: { select: { id: true, supabaseId: true } } },
  });
  if (!row || row.ownerId !== me.id) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  // Capture the OUTGOING (current) account's refresh token so we can
  // build a reverse link before swapping cookies.
  const sb = await createServerSupabase();
  const { data: outgoing } = await sb.auth.getSession();
  const outgoingRefreshToken = outgoing.session?.refresh_token ?? null;

  // Trade the stored refresh token for a fresh session on the linked
  // account. Supabase's setSession with a refresh_token + expired
  // access_token transparently mints a new access token.
  let switchError: string | null = null;
  let newRefreshToken: string | null = null;
  try {
    const { data, error } = await sb.auth.setSession({
      access_token: "expired",
      refresh_token: row.refreshToken,
    });
    if (error || !data?.session) {
      switchError = error?.message ?? "SWITCH_FAILED";
    } else {
      newRefreshToken = data.session.refresh_token;
    }
  } catch (e) {
    switchError = (e as Error).message;
  }

  if (switchError || !newRefreshToken) {
    return NextResponse.json(
      { error: "INVALID_OR_EXPIRED_LINK", detail: switchError },
      { status: 401 }
    );
  }

  // Persist the rotated refresh token on this row + bump lastUsedAt
  // so the avatar order in the switcher reflects recency.
  await m.update({
    where: { id: row.id },
    data: {
      refreshToken: newRefreshToken,
      lastUsedAt: new Date(),
    },
  });

  // Create / refresh the reverse link (B → A) so the user can hop
  // back without re-entering credentials. We only do this when we
  // captured a refresh token from the outgoing session.
  if (outgoingRefreshToken && row.linked.id) {
    try {
      await m.upsert({
        where: {
          ownerId_linkedUserId: {
            ownerId: row.linked.id,
            linkedUserId: me.id,
          },
        },
        update: {
          refreshToken: outgoingRefreshToken,
          lastUsedAt: new Date(),
        },
        create: {
          ownerId: row.linked.id,
          linkedUserId: me.id,
          refreshToken: outgoingRefreshToken,
        },
      });
    } catch {
      // Best-effort — reverse link missing isn't fatal.
    }
  }

  // The SSR client already wrote the new cookies during setSession.
  // Touch the cookie store to make sure Next flushes them on this
  // response.
  await cookies();

  return NextResponse.json({ ok: true });
}
