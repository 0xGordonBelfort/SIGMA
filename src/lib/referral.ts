// Referral resolution shared by signup attribution and the runtime ?ref= swap
// path, PLUS the server-side entitlement gate for the whole referral /
// affiliate program. Server-only: touches Prisma.
//
// The program's numbers (39% / 20% / 0.15% / $15M) live in the pure rule
// sheet src/lib/referralProgram.ts. This file owns the "may this user earn
// at all?" question and the wallet resolution that feeds the on-chain swap.
import "server-only";

import { prisma } from "@/lib/prisma";
import { chooseReferrerWallet } from "@/lib/referralCore";
import { getBadgesForUsers } from "@/lib/badges";
import { badgesGrantReferralAccess } from "@/lib/referralProgram";

/* ══ ENTITLEMENT GATE ═══════════════════════════════════════════════════
 *
 * THE single server-side answer to "may this user earn referral money?".
 * Every earning path — the on-chain volume slice and the recurring
 * subscription payout — must pass through this before crediting anyone.
 *
 * It is built ON TOP of getBadgesForUsers, deliberately: that function is
 * already the app's one entitlement authority (it encodes the ACTIVE /
 * GRACE_PERIOD rules for GREEN_MATRIX and the "member ACTIVE **and** org
 * ACTIVE" rule for DELTA). Re-implementing those predicates here would be a
 * SECOND source of truth that could drift — so we ask the badge layer what
 * this user holds and hand the result to the one shared predicate,
 * badgesGrantReferralAccess (src/lib/referralProgram.ts).
 */

/** Batched: userId → may they earn referral money. Every requested id is
 *  present in the result. One badge fan-out regardless of list length. */
export async function getReferralProgramAccess(
  userIds: string[]
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return out;
  for (const id of ids) out.set(id, false);

  // A badge-layer failure must FAIL CLOSED. This gate decides who gets paid;
  // degrading to "everyone is entitled" would pay lapsed users real money,
  // which is strictly worse than a referrer briefly earning nothing (the
  // volume slice stays with the CREATOR, exactly as an unreferred trade
  // already leaves it, and a subscription payout simply is not written for
  // that payment — so failing closed costs Sigma nothing and the creator
  // nothing either).
  let badges: Awaited<ReturnType<typeof getBadgesForUsers>>;
  try {
    badges = await getBadgesForUsers(ids);
  } catch {
    return out;
  }

  // One shared predicate (badgesGrantReferralAccess) so a surface that
  // already holds the viewer's badges — e.g. the (app) layout's cached
  // viewerBadges — answers the question identically without re-querying.
  for (const id of ids) out.set(id, badgesGrantReferralAccess(badges.get(id)));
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
 * for a trader, in priority order:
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
 * ── THE VOLUME-SIDE GATE ──
 * This is where the volume slice is gated (REFERRAL_VOLUME_BPS — 10 bps
 * today; this line typed the superseded 0.15%). A candidate who does not hold the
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
