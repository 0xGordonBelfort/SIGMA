// /api/launchpad/referral/check — may THIS wallet be a launch's referral
// partner? (docs/TOKEN_CONTRACTS_SPEC.md §1.6, D9.)
//
//   GET ?wallet=<base58 | 0x…>
//     → 200 { ok: true,  username, badges }
//     → 200 { ok: false, code, message }
//
// The create form calls this as the creator types, and the two WRITE routes
// (/api/launchpad/metadata on Solana, /api/launchpad/evm/record on Robinhood)
// call `checkReferralWallet` below before persisting
// `TokenLaunch.referralWallet`. One writer for one rule — the form's answer
// and the stored row's answer come from the same function, so a creator cannot
// be shown a green check and then have the wallet silently dropped, and a
// hand-built POST cannot skip the rule the form enforces.
//
// ⚠️ WHY THE SHARED CHECK LIVES IN A ROUTE FILE. Next.js treats only the HTTP
// verbs as special here; other exports are an ordinary module. The alternative
// was a third file, and the gate this pass answers to is file-scoped: the rule
// has exactly one implementation and it sits with the endpoint that is its
// public face. Importing it from the two write routes is what makes "re-runs
// the SAME check" literal rather than a claim about two similar functions.
//
// ── THE RULE ──────────────────────────────────────────────────────────────
// Two things must hold, in this order:
//
//   1. The wallet correlates to a Sigma PROFILE — `User.embeddedWalletAddress`,
//      the legacy `User.walletAddress`, or a row in the `Wallet` table.
//   2. That profile holds a VERIFICATION badge: the gold check (an ACTIVE
//      org's owner, or the founder), an organizational image badge, a platform
//      team Δ (`_delta_*`), or Matrix (`_matrix`) — resolved by
//      `src/lib/badges.ts` getBadgesForUser, never re-derived here.
//
// A paid ORG-MEMBER Δ (kind "DELTA") deliberately does NOT qualify: §1.6 names
// the PLATFORM delta slots, and a $9 seat on any org anyone can create is not
// a verification of the holder. The badge module is the source of truth for
// what a badge IS; this file only says which of them count.
//
// ── WHY THIS RULE EXISTS ON THE SERVER AND NOT ON CHAIN ──
// `set_launch_referral` stores whatever wallet it is handed — a program cannot
// read a Sigma profile, and a field that always said "verified" would be a
// lie in the one place nobody can correct it. So the chain pays the wallet it
// was given and the badge rule lives where the data lives. Stated in those
// words in the instruction's own docs, and repeated here because the asymmetry
// is the first thing a reader will doubt.
//
// ── AUTH, AND WHY IT IS NOT PUBLIC ──
// This endpoint turns an address into a Sigma @handle. The whitelist buy-gate
// (/api/launchpad/whitelist/check) had to STOP echoing handles for exactly
// that reason: public + unauthenticated, it let anyone sweep addresses and
// bulk-map wallets to identities. Here the handle is the whole point — a
// creator must see who they are about to pay — so the endpoint is gated on a
// session and rate-limited per user instead. A signed-in creator checking the
// partners they are considering is the intended traffic; an enumeration sweep
// needs an account and burns its own bucket.

import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { getBadgesForUser } from "@/lib/badges";
import type { UserBadge } from "@/components/org/BadgeIcon";

/** Solana addresses are base58, 32–44 chars (the same test the launchpad
 *  routes use for a mint); Robinhood's are 20-byte hex. A launch referral can
 *  be either, because §1.6 is a both-chains rule. */
const SOLANA_ADDRESS_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

export function isReferralWalletShape(wallet: string): boolean {
  return SOLANA_ADDRESS_REGEX.test(wallet) || EVM_ADDRESS_REGEX.test(wallet);
}

/** The three refusals §1.6 names. They are the whole vocabulary: a caller
 *  switches on these, and the human sentence beside each is what the form
 *  renders, so the reason a creator reads is the reason the server applied. */
export type ReferralRefusalCode =
  | "NO_PROFILE"
  | "NO_VERIFICATION_BADGE"
  | "SELF_REFERRAL";

/** One qualifying badge, flattened for the wire. Only the badges that MADE the
 *  wallet eligible are returned — a non-qualifying badge would otherwise be
 *  rendered beside the green check as if it were the reason. */
export interface ReferralBadge {
  kind: UserBadge["kind"];
  label: string;
}

export type ReferralCheckResult =
  | { ok: true; username: string; badges: ReferralBadge[] }
  | { ok: false; code: ReferralRefusalCode; message: string };

/** Which badges count as a VERIFICATION badge (§1.6, D9). Four sources, and
 *  the shapes are `src/lib/badges.ts`'s own: the gold check rides on FOUNDER
 *  and ORG grants, the organizational image badge IS the ORG grant, and the
 *  two synthetic slugs identify the platform Δ family and Matrix. */
function qualifyingBadges(badges: UserBadge[]): ReferralBadge[] {
  return badges
    .filter(
      (b) =>
        b.goldCheck === true ||
        b.kind === "ORG" ||
        b.orgSlug.startsWith("_delta_") ||
        b.orgSlug === "_matrix"
    )
    .map((b) => ({ kind: b.kind, label: b.orgName }));
}

/** Resolve a wallet to the Sigma profile that holds it.
 *
 *  THREE PLACES A WALLET CAN LIVE, and all three are consulted: the Privy
 *  embedded address and the legacy external address on `User` (the pair every
 *  launchpad route resolves against), plus the `Wallet` table, which is the
 *  only home for a per-chain or secondary wallet — including every Robinhood
 *  address, since the `User` columns are Solana's. Omitting the table would
 *  refuse NO_PROFILE to a verified partner whose only linked wallet is on the
 *  chain the launch is actually on.
 *
 *  EVM addresses are stored lowercase (canonicalAddress in the wallet
 *  registry) and Postgres unique indexes are case-sensitive, so a checksummed
 *  input is matched against its lowercased form as well. Solana base58 is
 *  case-SIGNIFICANT and is never folded. */
async function resolveWalletOwner(
  wallet: string
): Promise<{ id: string; username: string } | null> {
  const candidates = EVM_ADDRESS_REGEX.test(wallet)
    ? Array.from(new Set([wallet, wallet.toLowerCase()]))
    : [wallet];

  const direct = await prisma.user.findFirst({
    where: {
      OR: [
        { embeddedWalletAddress: { in: candidates } },
        { walletAddress: { in: candidates } },
      ],
    },
    select: { id: true, username: true },
  });
  if (direct) return direct;

  const linked = await prisma.wallet.findFirst({
    where: { address: { in: candidates } },
    select: { user: { select: { id: true, username: true } } },
  });
  return linked?.user ?? null;
}

/**
 * THE check. Called by the GET below and by both write routes before
 * `TokenLaunch.referralWallet` is persisted.
 *
 * `requesterUserId` is the signed-in creator, and it is what makes
 * SELF_REFERRAL answerable here: a wallet that resolves to the caller's own
 * profile is their own, whichever of the three places it is stored in. The
 * chain enforces the narrower version of the same rule (`wallet == creator`
 * → `SelfReferral`), so a creator cannot route around this by naming a second
 * wallet of their own that happens not to be the market's creator — the
 * product refuses it even where the program would not notice.
 */
export async function checkReferralWallet(args: {
  wallet: string;
  requesterUserId: string | null;
}): Promise<ReferralCheckResult> {
  const owner = await resolveWalletOwner(args.wallet);
  if (!owner) {
    return {
      ok: false,
      code: "NO_PROFILE",
      message:
        "No Sigma profile is linked to that wallet. A team wallet has to belong to a Sigma account.",
    };
  }
  if (args.requesterUserId && owner.id === args.requesterUserId) {
    return {
      ok: false,
      code: "SELF_REFERRAL",
      message:
        "That is your own wallet. A team wallet has to be a different Sigma account — your fee cannot be delegated to you.",
    };
  }
  // The ONE badge resolver (src/lib/badges.ts). It fans out across org
  // ownership, memberships, Matrix subscriptions, the founder row and the
  // granted platform Δs in one batch, and degrades to "no platform Δ" when
  // that grant table is missing rather than blanking every other badge — so
  // this call cannot refuse a verified partner because of an unapplied
  // migration.
  const badges = qualifyingBadges(await getBadgesForUser(owner.id));
  if (badges.length === 0) {
    return {
      ok: false,
      code: "NO_VERIFICATION_BADGE",
      message:
        `@${owner.username} has no verification badge. A team wallet needs a gold check, ` +
        `an organization badge, a team Δ or Matrix.`,
    };
  }
  return { ok: true, username: owner.username, badges };
}

export async function GET(req: Request) {
  // Signed in — see the AUTH note at the top. 401 rather than a refusal code:
  // "you are not logged in" is not a verdict on the wallet, and a form that
  // read it as one would show a creator that a legitimate partner failed.
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Per-user, not per-IP: the session is the thing an enumeration sweep cannot
  // forge (x-forwarded-for can be rotated freely unless a trusted proxy
  // overwrites it, which is why the whitelist route pays into a second bucket
  // keyed on the mint). Sized for live typing — the form debounces and checks
  // one wallet at a time, and a creator names exactly one partner.
  const gate = rateLimit(`launchpad:referral:check:${user.id}`, {
    max: 60,
    windowMs: 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const wallet = (new URL(req.url).searchParams.get("wallet") ?? "").trim();
  if (!wallet || !isReferralWalletShape(wallet)) {
    return NextResponse.json(
      {
        error: "BAD_WALLET",
        message: "Pass ?wallet= a Solana (base58) or Robinhood (0x…) address.",
      },
      { status: 400 }
    );
  }

  // A refusal is a 200 with `ok: false`, not a 4xx: the request was
  // well-formed and the answer is the verdict. The form renders `message`
  // verbatim and branches on `code`.
  const result = await checkReferralWallet({
    wallet,
    requesterUserId: user.id,
  });
  return NextResponse.json(result);
}
