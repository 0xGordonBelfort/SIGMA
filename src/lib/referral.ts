// Referral resolution shared by signup attribution and the runtime ?ref= swap
// path, PLUS the server-side answer to who may earn in the referral /
// affiliate program (every account, since 2026-12-23). Server-only: touches
// Prisma.
//
// The program's numbers (39% / 20% / 25% of the fee) live in the pure rule
// sheet src/lib/referralProgram.ts. This file owns the "may this user earn
// at all?" question and the wallet resolution that feeds the on-chain swap.
import "server-only";

import { prisma } from "@/lib/prisma";
import { chooseReferrerWallet } from "@/lib/referralCore";
import { badgesGrantReferralAccess } from "@/lib/referralProgram";

/* ══ WHO MAY EARN ═══════════════════════════════════════════════════════
 *
 * THE single server-side answer to "may this user earn referral money?".
 * Every earning path (the share of a trade's fee and the recurring
 * subscription payout) still passes through this before crediting anyone.
 *
 * THE ANSWER IS YES FOR EVERY ACCOUNT. Founder, 2026-12-23: "Referrals will
 * go to anyone signed up, we had other thoughts on this but referrals will be
 * for everyone moving forward." The rule itself is one body,
 * badgesGrantReferralAccess in src/lib/referralProgram.ts, which has the
 * history: until that day an account earned only while it held the $18
 * Matrix subscription or a $9 Delta seat, and this function fetched every
 * candidate's badges (getBadgesForUsers) to find out, failing CLOSED when the
 * badge layer could not be read.
 *
 * With nothing to hold there is nothing to fetch, so no badge read is made:
 * a badge-layer failure can no longer stop anyone being paid. The functions
 * stay, with their shapes, because they are where a later rule would go: a
 * rule that depends on what an account holds puts its read back HERE and
 * every caller keeps working.
 */

/** Batched: userId → may they earn referral money. Every requested id is
 *  present in the result. */
export async function getReferralProgramAccess(
  userIds: string[]
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  for (const id of new Set(userIds.filter(Boolean))) {
    out.set(id, badgesGrantReferralAccess());
  }
  return out;
}

/** Single-user convenience wrapper over the batched gate. */
export async function hasReferralProgramAccess(
  userId: string | null | undefined
): Promise<boolean> {
  if (!userId) return false;
  const map = await getReferralProgramAccess([userId]);
  return map.get(userId) ?? false;
}

/**
 * Resolve a ?ref= referral CODE to the referring User. Codes only — NO username
 * fallback, so this can never be used as a username→wallet enumeration oracle
 * (referralCode is an unguessable cuid). Returns null for empty input, an
 * unknown code, or a self-referral. Self-contained so it never reaches into
 * Fable 5's signup bootstrap (which keeps its own code-or-username resolver).
 */
export async function resolveReferrerByCode(
  input: string | undefined | null,
  selfUserId?: string
) {
  if (!input) return null;
  const cleaned = input.trim().replace(/^@/, "");
  if (!cleaned) return null;

  const user = await prisma.user.findUnique({
    where: { referralCode: cleaned },
  });
  if (!user || user.id === selfUserId) return null;
  return user;
}

/**
 * Resolve a referral input to a User by trying:
 *   1. Affiliate referralCode lookup
 *   2. Username lookup (strip @)
 *
 * EXTRACTED VERBATIM from the signup bootstrap's private resolveReferrer
 * (src/app/api/me/bootstrap/route.ts imports this now) so purchase-time
 * referral entry resolves EXACTLY like signup does. Unlike
 * resolveReferrerByCode above, this accepts @usernames — so it must only
 * ever be called from AUTHENTICATED surfaces (signup bootstrap, badge
 * checkouts, the referral validate endpoint), where username lookup is
 * nothing the caller couldn't already do via search; never expose it on
 * an unauthenticated wallet-revealing path.
 *
 * Returns null for empty input, an unknown code/handle, or (when
 * selfUserId is provided) a self-referral.
 */
export async function resolveReferrer(
  input: string | undefined | null,
  selfUserId?: string
) {
  if (!input) return null;
  const cleaned = input.trim().replace(/^@/, "");
  if (!cleaned) return null;

  // Try as referralCode first
  let user = await prisma.user.findUnique({ where: { referralCode: cleaned } });
  if (!user) {
    // Try as username
    user = await prisma.user.findUnique({
      where: { username: cleaned.toLowerCase() },
    });
  }
  if (!user || user.id === selfUserId) return null;
  return user;
}

/**
 * Resolve the referrer SOL wallet that should earn the on-chain referral fee
 * of a swap on Sigma's own exchange in a coin that did not launch here (the only
 * swap that has one: referralProgram.ts), in priority order:
 *   1. A ?ref=<code> link (runtime override) — if it resolves to a valid,
 *      non-self referrer WITH a payout wallet, it wins.
 *   2. The trader's signup referrer (the Affiliate record) — fallback.
 *   3. null → nobody is named, and the on-chain swap leaves the slice with
 *      the CREATOR. It does NOT reach House — see referralCore.ts.
 *
 * A present-but-invalid ?ref= (unknown code, self-referral, an UNENTITLED
 * referrer, or a wallet-less referrer) falls THROUGH to the signup referrer
 * rather than blackholing the fee. The signup referrer is read from the
 * authoritative Affiliate FK, never by parsing User.referredByCode (raw
 * signup text, write-only and unreliable). Precedence + wallet selection
 * lives in the pure chooseReferrerWallet, whose contract is unchanged.
 *
 * ⚠️ SINCE 2026-12-23 EVERY ACCOUNT MAY EARN (see "Who may earn" above), so
 * the gate described below lets every candidate through and only a missing
 * WALLET drops one now. The paragraph is kept for what it says about
 * precedence and about where a rule belongs if one returns.
 *
 * ── THE VOLUME-SIDE GATE ──
 * This is where that fee is gated. A candidate who does not hold the
 * $18 Matrix subscription or a $9 Delta seat is dropped to null BEFORE
 * precedence is applied, so:
 *   • an unentitled ?ref= referrer does not shadow an entitled signup
 *     referrer (it falls through, same as a wallet-less one), and
 *   • when nobody entitled remains, this returns null and the on-chain swap
 *     leaves the slice with the CREATOR — the exact behaviour an unreferred
 *     trade already has, so no new code path and no stranded lamports. The
 *     gate withholds a PAYEE; it never moves money to Sigma.
 * Gating here (not in the client) is what makes it a real gate: the client
 * asks the server for an address, and the server refuses to name one.
 */
export async function resolveReferrerWallet({
  userId,
  refCode,
}: {
  userId: string;
  refCode?: string | null;
}): Promise<string | null> {
  // ?ref= override candidate (already self-checked + code-resolved).
  const refCandidate = refCode
    ? await resolveReferrerByCode(refCode, userId)
    : null;

  // Signup referrer candidate — authoritative Affiliate FK join.
  const aff = await prisma.affiliate.findUnique({
    where: { referredId: userId },
    include: {
      referrer: {
        select: { id: true, embeddedWalletAddress: true, walletAddress: true },
      },
    },
  });
  const signupCandidate = aff?.referrer ?? null;

  // Entitlement gate — one batched lookup covering both candidates.
  const access = await getReferralProgramAccess(
    [refCandidate?.id, signupCandidate?.id].filter(
      (id): id is string => Boolean(id)
    )
  );
  const gate = <T extends { id: string }>(c: T | null) =>
    c && access.get(c.id) ? c : null;

  return chooseReferrerWallet(
    userId,
    gate(refCandidate),
    gate(signupCandidate)
  );
}
