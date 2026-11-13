// Switch the active session into a linked account.
//
// Refreshes the stored token on an isolated client (validating the link and
// rotating its own chain), then mints a SEPARATE session for the browser and
// writes it into the auth cookies via the SSR client — see "TWO SESSIONS". The client
// reloads after a 200 response — once cookies flip, getCurrentUser()
// resolves to the linked account on every subsequent request.
//
// NO reverse link is created — see the long note further down this file.
// (An earlier version did, which silently handed account B a session-
// capable credential for account A without A's consent.)
//
// The stored token is encrypted at rest (src/lib/linkedAccountToken.ts):
// decrypt before handing it to Supabase, re-encrypt the rotated one.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createClient as createIsolatedSupabase } from "@supabase/supabase-js";
import {
  createClient as createServerSupabase,
  supabaseAdmin,
} from "@/lib/supabase/server";
import {
  decryptRefreshToken,
  encryptRefreshToken,
} from "@/lib/linkedAccountToken";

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

  // Decrypt the stored token. Rows written before encryption-at-rest carry
  // no envelope prefix and come back verbatim, so old links keep working and
  // are re-encrypted by the rotation write below.
  const plainRefreshToken = decryptRefreshToken(row.refreshToken);
  if (!plainRefreshToken) {
    // Unreadable envelope = the key that wrote this row is absent or has
    // changed. Fail the switch so the user re-links with a password. The row
    // is left ALONE — never delete a credential row on a read error, and
    // never hand ciphertext to Supabase.
    return NextResponse.json(
      { error: "INVALID_OR_EXPIRED_LINK", detail: "TOKEN_UNREADABLE" },
      { status: 401 }
    );
  }

  // ── TWO SESSIONS, NOT ONE SHARED TOKEN ──
  // This used to setSession() the stored token straight into the browser
  // cookies AND write the rotated token back to this row. The cookie session
  // and the stored link then shared ONE refresh token: the browser's next
  // auto-refresh rotated it, the DB copy became an already-used token, and the
  // link failed ("That link expired") from the second switch on — while
  // presenting the stale token could trip Supabase's reuse detection on the
  // live session.
  //
  // Now:
  //   1. The stored token is refreshed on an ISOLATED client (no cookies, no
  //      persistence). That proves the link is still valid and yields the
  //      rotated token, which goes back to this row and is used by nothing
  //      else — the stored chain stays exclusive to the link.
  //   2. The browser gets its OWN, independent session for the same auth
  //      user, minted server-side (admin generateLink → verifyOtp with the
  //      token hash; no email is sent). Its refresh chain is separate, so
  //      browser refreshes never touch the stored token.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json({ error: "SWITCH_FAILED" }, { status: 503 });
  }
  const isolated = createIsolatedSupabase(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let switchError: string | null = null;
  let newRefreshToken: string | null = null;
  let linkedEmail: string | null = null;
  try {
    const { data, error } = await isolated.auth.refreshSession({
      refresh_token: plainRefreshToken,
    });
    if (error || !data?.session || !data.user) {
      switchError = error?.message ?? "SWITCH_FAILED";
    } else if (
      row.linked?.supabaseId &&
      data.user.id !== row.linked.supabaseId
    ) {
      // A token for a different auth user than the linked row names.
      switchError = "LINK_USER_MISMATCH";
    } else {
      newRefreshToken = data.session.refresh_token;
      linkedEmail = data.user.email ?? null;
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

  // Persist the rotated refresh token FIRST (the old one is now spent), and
  // bump lastUsedAt so the avatar order in the switcher reflects recency.
  await m.update({
    where: { id: row.id },
    data: {
      refreshToken: encryptRefreshToken(newRefreshToken),
      lastUsedAt: new Date(),
    },
  });

  if (!linkedEmail) {
    return NextResponse.json(
      { error: "SWITCH_FAILED", detail: "NO_EMAIL" },
      { status: 409 }
    );
  }

  // Mint the browser's independent session and write it into the cookies.
  try {
    const { data: link, error: linkErr } =
      await supabaseAdmin.auth.admin.generateLink({
        type: "magiclink",
        email: linkedEmail,
      });
    const tokenHash = link?.properties?.hashed_token;
    if (linkErr || !tokenHash) throw linkErr ?? new Error("NO_TOKEN_HASH");
    const sb = await createServerSupabase();
    const { data: verified, error: verifyErr } = await sb.auth.verifyOtp({
      type: "magiclink",
      token_hash: tokenHash,
    });
    if (verifyErr || !verified?.session) {
      throw verifyErr ?? new Error("NO_SESSION");
    }
  } catch (e) {
    console.error("[linked-accounts/switch] browser session mint failed:", e);
    return NextResponse.json(
      { error: "SWITCH_FAILED", detail: (e as Error).message },
      { status: 502 }
    );
  }

  // NO REVERSE LINK IS CREATED HERE — deliberately.
  //
  // This used to capture the OUTGOING account's refresh token and store it on
  // a LinkedAccount row owned by the account being switched INTO, so the user
  // could hop back without re-entering credentials. That silently handed
  // account B a session-capable credential for account A:
  //   • whoever controls B could list it (GET is scoped to ownerId=B) and
  //     POST .../switch to obtain a full authenticated session as A;
  //   • A never consented — A only ever proved they hold B's password, not
  //     the reverse;
  //   • A could not remove it — DELETE 403s unless you are the row's owner.
  // The concrete failure: an operator signs into a member's account to debug
  // and permanently grants that member one-click access to the admin account.
  //
  // Linking is an explicit, password-proving action, so hopping back is a
  // link the user can create themselves. Convenience does not justify issuing
  // a credential for an account whose owner never opted in.
  // The SSR client already wrote the new cookies during verifyOtp.
  // Touch the cookie store to make sure Next flushes them on this
  // response.
  await cookies();

  return NextResponse.json({ ok: true });
}
