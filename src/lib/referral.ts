// Referral resolution shared by signup attribution and the runtime ?ref= swap
// path. Server-only: touches Prisma.
import "server-only";

import { prisma } from "@/lib/prisma";
import { chooseReferrerWallet } from "@/lib/referralCore";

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
 *   3. null → the on-chain swap folds the referral slice to House.
 *
 * A present-but-invalid ?ref= (unknown code, self-referral, or a wallet-less
 * referrer) falls THROUGH to the signup referrer rather than blackholing the
 * fee. The signup referrer is read from the authoritative Affiliate FK, never
 * by parsing User.referredByCode (raw signup text, write-only and unreliable).
 * Precedence + wallet selection lives in the pure chooseReferrerWallet.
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

  return chooseReferrerWallet(userId, refCandidate, aff?.referrer ?? null);
}
