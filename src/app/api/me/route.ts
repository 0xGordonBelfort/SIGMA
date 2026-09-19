import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  isValidSolana,
  isValidBitcoin,
  isValidEthereum,
  isValidDogecoin,
} from "@/lib/wallets";
import { validateHandleFull } from "@/lib/handle-validation";

/** JSON-safe user row: greenDiamonds becomes BigInt post-migration and
 *  BigInt doesn't JSON.stringify — Number()-wrap it (values ≪ 2^53).
 *  Works identically against the pre-migration Int column. */
function jsonSafeUser<T extends { greenDiamonds?: unknown }>(u: T) {
  return { ...u, greenDiamonds: Number(u.greenDiamonds ?? 0) };
}

/** True only for a unique-constraint violation that names the `username`
 *  column. Prisma reports the offending column(s) in `meta.target` — an
 *  array of field names on most connectors, a raw constraint name
 *  ("User_username_key") on some, so we match on substring across both
 *  shapes. Deliberately narrow: the wallet columns are unique too, and
 *  answering a wallet collision with "that handle is already taken" would
 *  be a lie the profile editor renders straight into the handle field. */
function isUsernameConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code !== "P2002") return false;
  const target = (err.meta as { target?: unknown } | undefined)?.target;
  const names = Array.isArray(target)
    ? target.map((t) => String(t))
    : typeof target === "string"
      ? [target]
      : [];
  return names.some((n) => n.toLowerCase().includes("username"));
}

/** Which unique WALLET column a P2002 names, or null when it names none.
 *  Wallet addresses are 1:1 with accounts (every wallet column on User is
 *  @unique), so re-pairing an address that another account already holds is
 *  a legitimate, reachable outcome — a user pasting the address they use
 *  elsewhere, or re-pairing after signing up twice. It used to bubble as an
 *  unhandled P2002 and surface as a generic 500, which reads as "the app is
 *  broken" rather than "that wallet belongs to another account". Same
 *  substring matching as isUsernameConflict, for the same connector reasons. */
const WALLET_FIELD_LABELS: Record<string, string> = {
  embeddedwalletaddress: "Sigma Wallet address",
  walletaddress: "Solana wallet",
  bitcoinaddress: "Bitcoin address",
  ethereumaddress: "Ethereum address",
  dogecoinaddress: "Dogecoin address",
};

function walletConflictLabel(err: unknown): string | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return null;
  if (err.code !== "P2002") return null;
  const target = (err.meta as { target?: unknown } | undefined)?.target;
  const names = Array.isArray(target)
    ? target.map((t) => String(t))
    : typeof target === "string"
      ? [target]
      : [];
  for (const [field, label] of Object.entries(WALLET_FIELD_LABELS)) {
    if (names.some((n) => n.toLowerCase().includes(field))) return label;
  }
  return null;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  // Follow counts ride along so the shell's wallet dropdown can show the
  // viewer's own identity card (banner + avatar + following/followers) from
  // the ONE lazy read it already makes when the panel opens, instead of
  // threading four more props from the (app) layout through AppShell and
  // TopBarContext. Both sides of Follow are indexed, and this route is only
  // hit on demand — never on first paint.
  const [followersCount, followingCount] = await Promise.all([
    prisma.follow.count({ where: { followingId: user.id } }),
    prisma.follow.count({ where: { followerId: user.id } }),
  ]);
  return NextResponse.json({
    user: jsonSafeUser(user),
    followersCount,
    followingCount,
  });
}

const PatchSchema = z.object({
  username: z.string().min(3).max(20).optional(),
  displayName: z.string().max(80).optional(),
  bio: z.string().max(280).optional(),
  websiteUrl: z
    .string()
    .max(200)
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || v === "" || /^https?:\/\//i.test(v),
      "Website must start with http:// or https://"
    ),
  // Image fields accept "" as an explicit "clear this" sentinel — the
  // profile editor sends an empty string to remove an image, and the
  // PATCH loop below coerces "" → null so a bare z.string().url() doesn't
  // reject the clear.
  avatarUrl: z.string().url().or(z.literal("")).nullable().optional(),
  bannerUrl: z.string().url().or(z.literal("")).nullable().optional(),
  founderBadgeUrl: z.string().url().or(z.literal("")).nullable().optional(),
  // Embedded Sigma Wallet — Privy-provisioned. Settable so the
  // client can backfill the address after late wallet creation
  // (e.g. an account that completed Supabase signup before Privy
  // returned an address). Validates the same way as the legacy
  // Solana wallet field — Privy uses standard Solana base58.
  embeddedWalletAddress: z
    .string()
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || v === "" || isValidSolana(v),
      "Invalid Sigma Wallet address"
    ),
  walletAddress: z
    .string()
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || v === "" || isValidSolana(v),
      "Invalid Solana wallet"
    ),
  bitcoinAddress: z
    .string()
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || v === "" || isValidBitcoin(v),
      "Invalid Bitcoin wallet"
    ),
  ethereumAddress: z
    .string()
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || v === "" || isValidEthereum(v),
      "Invalid Ethereum wallet"
    ),
  dogecoinAddress: z
    .string()
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || v === "" || isValidDogecoin(v),
      "Invalid Dogecoin wallet"
    ),

  // Notification preferences — booleans, all optional. Mirrors User columns.
  notifLikes: z.boolean().optional(),
  notifComments: z.boolean().optional(),
  notifReposts: z.boolean().optional(),
  notifQuotes: z.boolean().optional(),
  notifMentions: z.boolean().optional(),
  notifFollowsLive: z.boolean().optional(),
  notifNewFollower: z.boolean().optional(),

  // Privacy — a CONTENT gate. When true the follow API rejects new
  // follow rows against this user AND the author-scoped read surfaces
  // (the mini-profile endpoint, /profile/[username], /posts/[id] and
  // GET /api/posts/[id]) serve this account's posts only to the author
  // and to existing followers. Existing followers stay attached, so
  // flipping it on is non-destructive. See the User.isPrivate block in
  // prisma/schema.prisma for the surfaces NOT yet covered.
  isPrivate: z.boolean().optional(),
});

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof PatchSchema>;
  try {
    body = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Username change requires extra validation
  if (body.username !== undefined && body.username !== user.username) {
    const next = body.username.trim().toLowerCase();
    const problem = await validateHandleFull(next);
    if (problem) {
      return NextResponse.json({ error: problem }, { status: 400 });
    }
    const taken = await prisma.user.findUnique({
      where: { username: next },
      select: { id: true },
    });
    if (taken && taken.id !== user.id) {
      return NextResponse.json(
        { error: "That handle is already taken." },
        { status: 409 }
      );
    }
    body.username = next;
  } else if (body.username === user.username) {
    delete body.username;
  }

  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    // Coerce empty strings on wallet + URL/image fields to null (clears them)
    if (
      (k === "embeddedWalletAddress" ||
        k === "walletAddress" ||
        k === "bitcoinAddress" ||
        k === "ethereumAddress" ||
        k === "dogecoinAddress" ||
        k === "websiteUrl" ||
        k === "avatarUrl" ||
        k === "bannerUrl" ||
        k === "founderBadgeUrl") &&
      v === ""
    ) {
      data[k] = null;
    } else if (v !== undefined) {
      data[k] = v;
    }
  }
  // The findUnique pre-check above is NOT atomic with this write: two
  // accounts can both see the handle free in the same tick and only one
  // UPDATE can win. The loser used to hit an unhandled P2002 and get a
  // generic 500 — and because EditProfileModal maps only 409 → TAKEN, the
  // field kept a stale green "available" over a handle the user did not
  // get. Answer the race with the SAME 409 body the pre-check returns.
  // Every other error (including a P2002 on a unique wallet column) still
  // bubbles: swallowing those into 409 would misreport the failure.
  // ══════════════════════════════════════════════════════════════════════
  //  A WALLET ADDRESS MAY ONLY BE MIRRORED HERE, NEVER CLAIMED HERE
  // ══════════════════════════════════════════════════════════════════════
  // These two columns were writable with nothing but a FORMAT check, and they
  // are the sole trust anchor for three separate gates:
  //   • src/lib/streams/access.ts:138   token-gated live rooms
  //   • src/lib/communities/gate.ts:91  token-gated communities
  //   • src/lib/points.ts:444           trading-diamond accrual
  //
  // So `PATCH /api/me {"walletAddress": "<any address holding the gate mint>"}`
  // returned 200 and then bought a LiveKit join token, a community membership
  // row whose contract asserts it passed the gate, and diamonds credited for
  // that address's ENTIRE historical buy volume. No cost, no proof, no signature.
  //
  // The fix is not to trust the format harder. The address must already be
  // ATTESTED — present in the Wallet table for this user, which is written only
  // by POST /api/wallets/link after Privy confirms, against an identity token,
  // that it provisioned that wallet for this account. So this endpoint can
  // MIRROR a proven address into the legacy column (which is all the
  // usePrivyWallet backfill ever needed — it repairs a null column from the
  // same Privy address the linker attested) and can no longer CLAIM one.
  //
  // Verified against real data before landing, because a guard that broke
  // wallet linking would be worse than the hole: every embedded address
  // currently set in this database is already attested (2/2), against 9
  // attested Wallet rows. Clearing a column stays allowed.
  const claimedAddresses = [data.embeddedWalletAddress, data.walletAddress].filter(
    (a): a is string => typeof a === "string" && a.length > 0
  );
  if (claimedAddresses.length > 0) {
    const attested = await prisma.wallet.count({
      where: { userId: user.id, address: { in: claimedAddresses } },
    });
    if (attested < claimedAddresses.length) {
      return NextResponse.json(
        {
          error: "WALLET_NOT_ATTESTED",
          detail:
            "That wallet hasn't been verified for this account. Connect it " +
            "through the wallet linker so the provider can confirm it, then " +
            "try again.",
        },
        { status: 400 }
      );
    }
  }

  try {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data,
    });
    return NextResponse.json({ user: jsonSafeUser(updated) });
  } catch (err) {
    if (data.username !== undefined && isUsernameConflict(err)) {
      return NextResponse.json(
        { error: "That handle is already taken." },
        { status: 409 }
      );
    }
    // A wallet address is 1:1 with an account. Re-pairing one that another
    // account already holds is a normal thing for a user to attempt, so it
    // gets a 409 the UI can render, not the 500 it used to bubble as.
    const walletLabel = walletConflictLabel(err);
    if (walletLabel) {
      return NextResponse.json(
        {
          error: `That ${walletLabel} is already paired with another Sigma account. Unpair it there first, or pair a different wallet.`,
          code: "WALLET_TAKEN",
        },
        { status: 409 }
      );
    }
    throw err;
  }
}
