// Called after signup to set username, register wallets, and link the
// affiliate relationship. Replay-hardened: repeat calls are an idempotent
// MERGE, not a blind overwrite. The signup client legitimately retries
// this route after a network error (see submitProfile in
// src/app/(auth)/signup/page.tsx — it re-submits the identical payload),
// so a second call with the SAME username succeeds and only fills wallet
// columns that are still empty. A replayed call can never null out a
// linked wallet, swap it for a different address, change the username,
// or re-point affiliate attribution.
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  isValidSolana,
  isValidBitcoin,
  isValidEthereum,
} from "@/lib/wallets";
import { validateHandleFull } from "@/lib/handle-validation";
import { getFounderUser } from "@/lib/admin";

const Schema = z.object({
  username: z.string().min(3).max(20).regex(/^[a-z0-9_]+$/),
  // The embedded Sigma Wallet address Privy provisioned during signup.
  // Required on new accounts post-Privy migration; the signup flow
  // always passes it. Privy uses standard Solana base58 addresses,
  // so we validate the same way as the legacy `walletAddress` field.
  embeddedWalletAddress: z
    .string()
    .min(32)
    .max(44)
    .refine(isValidSolana, "Invalid embedded wallet address")
    .optional(),
  // Legacy external Solana wallet — kept optional for back-compat.
  // Older clients sent this as the primary; new clients omit it
  // entirely (the Privy embedded wallet replaces it).
  walletAddress: z
    .string()
    .min(32)
    .max(44)
    .optional()
    .refine(
      (v) => !v || isValidSolana(v),
      "Invalid Solana wallet address"
    ),
  bitcoinAddress: z
    .string()
    .optional()
    .refine(
      (v) => !v || isValidBitcoin(v),
      "Invalid Bitcoin wallet address"
    ),
  ethereumAddress: z
    .string()
    .optional()
    .refine(
      (v) => !v || isValidEthereum(v),
      "Invalid Ethereum wallet address"
    ),
  // Either an affiliate referral code or a username (with or without leading @)
  referrer: z.string().max(40).optional(),
});

// SECURITY: only attach a referrer to an account whose row was created
// within this window of `now`. The `firstTime` heuristic (placeholder
// username + no wallet + no referredByCode) is SELF-RESETTABLE — an
// established owner can PATCH /api/me back to a placeholder username and
// blank wallets, then re-POST bootstrap with a colluder's referral code
// to retroactively mint an Affiliate row and skim the 40% DEX-fee payout
// to an alt. Account age is NOT self-resettable (createdAt is immutable
// through the app), so gating referrer resolution + affiliate.upsert on it
// closes that hole. A genuine first-time signup bootstraps within seconds,
// so 30 minutes is comfortably generous while still fatal to the attack.
const REFERRER_ATTACH_WINDOW_MS = 30 * 60 * 1000;

/** Resolve "referrer" input to a User by trying:
 *   1. Affiliate referralCode lookup
 *   2. Username lookup (strip @)
 */
async function resolveReferrer(input: string | undefined, selfUserId: string) {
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

/** Mirror of the placeholder-username derivation getCurrentUser() uses
 *  when it lazily provisions a brand-new User row (src/lib/auth.ts —
 *  keep in sync). `User.username` is NOT nullable: a fresh row already
 *  carries an auto-generated username (email prefix, or the first 8
 *  chars of the Supabase id for no-email signups), and bootstrap is
 *  the call that upgrades it to the user's chosen @handle. While the
 *  username still matches this derivation the account has never
 *  bootstrapped, so a simple "is username set?" null check can't work
 *  as the replay gate — we compare against these candidates instead. */
function placeholderUsernames(user: {
  email: string;
  supabaseId: string | null;
}): Set<string> {
  const derive = (raw: string) =>
    raw.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20);
  const candidates = new Set<string>([derive(user.email.split("@")[0] ?? "")]);
  // No-email signups store `${supabaseId}@anon.sigma` as the email but
  // derive the username from the raw id's first 8 chars — cover both.
  if (user.supabaseId) candidates.add(derive(user.supabaseId.slice(0, 8)));
  return candidates;
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof Schema>;
  try {
    data = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Replay gate. An account that already bootstrapped must not be able
  // to change its username through this route — deliberate handle
  // changes go through PATCH /api/me with its own validation. "Already
  // bootstrapped" = the username has left its auto-derived placeholder,
  // OR a prior bootstrap left another fingerprint: a linked Solana
  // wallet, or a stored referrer (this route is the only writer of
  // referredByCode). The fingerprints cover the corner where a user
  // picked their placeholder as their real handle. A retry carrying the
  // SAME username falls through and succeeds idempotently — the signup
  // client re-submits the identical payload after a network blip, and
  // that retry must not 409.
  const firstTime =
    placeholderUsernames(user).has(user.username) &&
    !user.embeddedWalletAddress &&
    !user.walletAddress &&
    !user.referredByCode;
  if (!firstTime && data.username !== user.username) {
    // Carry the already-persisted handle so the signup client can recover
    // gracefully instead of dead-ending: a retry that arrives with a
    // DIFFERENT username (e.g. the user edited the field before a queued
    // retry fired) still 409s, but the client can reconcile its local
    // state to `currentUsername` and treat the account as bootstrapped.
    return NextResponse.json(
      { error: "ALREADY_BOOTSTRAPPED", currentUsername: user.username },
      { status: 409 }
    );
  }

  // Validate handle against format + static reserved + DB blacklist
  const handleProblem = await validateHandleFull(data.username);
  if (handleProblem) {
    return NextResponse.json({ error: handleProblem }, { status: 400 });
  }

  // Uniqueness checks for each wallet — including the new embedded
  // Sigma Wallet address. Privy guarantees uniqueness at the SDK
  // level, but a malicious client could replay an address from
  // another account, so we re-check server-side.
  const dupeChecks = await Promise.all([
    data.embeddedWalletAddress
      ? prisma.user.findUnique({
          where: { embeddedWalletAddress: data.embeddedWalletAddress },
        })
      : Promise.resolve(null),
    data.walletAddress
      ? prisma.user.findUnique({ where: { walletAddress: data.walletAddress } })
      : Promise.resolve(null),
    data.bitcoinAddress
      ? prisma.user.findUnique({ where: { bitcoinAddress: data.bitcoinAddress } })
      : Promise.resolve(null),
    data.ethereumAddress
      ? prisma.user.findUnique({ where: { ethereumAddress: data.ethereumAddress } })
      : Promise.resolve(null),
    prisma.user.findUnique({ where: { username: data.username } }),
  ]);
  const [dupEmbedded, dupSol, dupBtc, dupEth, dupUsername] = dupeChecks;
  if (dupEmbedded && dupEmbedded.id !== user.id)
    return NextResponse.json(
      { error: "Sigma Wallet already linked to another account" },
      { status: 409 }
    );
  if (dupSol && dupSol.id !== user.id)
    return NextResponse.json(
      { error: "Solana wallet already linked to another account" },
      { status: 409 }
    );
  if (dupBtc && dupBtc.id !== user.id)
    return NextResponse.json(
      { error: "Bitcoin wallet already linked to another account" },
      { status: 409 }
    );
  if (dupEth && dupEth.id !== user.id)
    return NextResponse.json(
      { error: "Ethereum wallet already linked to another account" },
      { status: 409 }
    );
  if (dupUsername && dupUsername.id !== user.id)
    return NextResponse.json(
      { error: "Username already taken" },
      { status: 409 }
    );

  // Only accounts still inside the attach window may gain a referrer. See
  // REFERRER_ATTACH_WINDOW_MS — this defeats the self-resettable-fingerprint
  // attack where an old account fakes a first-time state to backfill an
  // Affiliate row. Older accounts skip referrer attachment entirely.
  const withinAttachWindow =
    Date.now() - user.createdAt.getTime() <= REFERRER_ATTACH_WINDOW_MS;

  // Resolve referrer (optional) — FIRST-TIME ONLY, and only for young
  // accounts. Re-running this on a retry could re-point affiliate
  // attribution to whatever code a replayed request happens to carry.
  // Store the original input in referredByCode so we always have a paper
  // trail of what they typed.
  const referrer =
    firstTime && withinAttachWindow
      ? await resolveReferrer(data.referrer, user.id)
      : null;

  // Build the update as a MERGE, never a blind overwrite. The old code
  // wrote `data.x ?? null` for every wallet column, so a second call
  // that omitted a field nulled out the linked wallet. Rules:
  //   - wallets: written only when provided AND the column is empty (or
  //     already holds the same value — a no-op retry). A provided value
  //     that CONFLICTS with a different already-linked address is
  //     silently kept as-is rather than swapped — moving a payout
  //     wallet requires the deliberate Settings → Wallet flow
  //     (PATCH /api/me), not a signup replay.
  //   - username / referredByCode: first-time only.
  const updateData: Prisma.UserUpdateInput = {};
  const mergeWallet = (
    field:
      | "embeddedWalletAddress"
      | "walletAddress"
      | "bitcoinAddress"
      | "ethereumAddress",
    incoming: string | undefined
  ) => {
    if (!incoming) return;
    const current = user[field];
    if (current === null || current === incoming) updateData[field] = incoming;
  };
  mergeWallet("embeddedWalletAddress", data.embeddedWalletAddress);
  mergeWallet("walletAddress", data.walletAddress);
  mergeWallet("bitcoinAddress", data.bitcoinAddress);
  mergeWallet("ethereumAddress", data.ethereumAddress);
  if (firstTime) {
    updateData.username = data.username;
    updateData.referredByCode = data.referrer?.trim() || null;
  }

  const updated =
    Object.keys(updateData).length > 0
      ? await prisma.user.update({
          where: { id: user.id },
          data: updateData,
        })
      : // Pure no-op retry — everything is already persisted, so skip
        // the empty UPDATE and answer with the row we already loaded.
        user;

  // Register the affiliate relationship (referrer is non-null only on
  // first-time calls, so a replay can never rewrite attribution here).
  if (referrer) {
    await prisma.affiliate.upsert({
      where: { referredId: user.id },
      update: {
        referrerId: referrer.id,
        code: referrer.referralCode,
      },
      create: {
        referrerId: referrer.id,
        referredId: user.id,
        code: referrer.referralCode,
      },
    });
  } else if (!firstTime && user.referredByCode && withinAttachWindow) {
    // Self-heal a lost Affiliate row. Resolution runs only when firstTime,
    // so a crash BETWEEN the user.update that wrote referredByCode and the
    // affiliate.upsert above would permanently orphan the referral: the
    // retry sees referredByCode set → firstTime=false → skips resolution.
    // Here we re-resolve from the STORED user.referredByCode (never the
    // request payload, so a replay can never re-point attribution) and
    // upsert only if no Affiliate row exists yet — inside the attach
    // window, so the same age gate that guards first attach also guards
    // repair. Idempotent: a healthy account with an existing row is a
    // cheap read that no-ops.
    const existingAff = await prisma.affiliate.findUnique({
      where: { referredId: user.id },
    });
    if (!existingAff) {
      const storedReferrer = await resolveReferrer(
        user.referredByCode,
        user.id
      );
      if (storedReferrer) {
        await prisma.affiliate.upsert({
          where: { referredId: user.id },
          update: {
            referrerId: storedReferrer.id,
            code: storedReferrer.referralCode,
          },
          create: {
            referrerId: storedReferrer.id,
            referredId: user.id,
            code: storedReferrer.referralCode,
          },
        });
      }
    }
  }

  // Auto-follow the founder — first-time only (the upsert is idempotent
  // anyway, but a retry shouldn't spend the extra queries). Skip if the
  // new user IS the founder.
  let followedFounder = false;
  if (firstTime) {
    const founder = await getFounderUser();
    if (founder && founder.id !== user.id) {
      await prisma.follow
        .upsert({
          where: {
            followerId_followingId: {
              followerId: user.id,
              followingId: founder.id,
            },
          },
          update: {},
          create: { followerId: user.id, followingId: founder.id },
        })
        .then(() => {
          followedFounder = true;
        })
        .catch(() => {});
    }
  }

  return NextResponse.json({
    user: updated,
    referrerLinked: !!referrer,
    followedFounder,
  });
}
