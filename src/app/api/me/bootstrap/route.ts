// Called once after signup to set username, register wallets, and link
// affiliate relationship. Solana wallet is required.
import { NextResponse } from "next/server";
import { z } from "zod";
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

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const data = Schema.parse(await req.json());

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

  // Resolve referrer (optional). Store the original input in referredByCode
  // so we always have a paper trail of what they typed in.
  const referrer = await resolveReferrer(data.referrer, user.id);

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      username: data.username,
      // Sigma Wallet — primary, always provisioned by Privy on the
      // client BEFORE this call fires. Persist whatever the client
      // sent (omitted only by legacy clients).
      embeddedWalletAddress: data.embeddedWalletAddress ?? null,
      walletAddress: data.walletAddress ?? null,
      bitcoinAddress: data.bitcoinAddress || null,
      ethereumAddress: data.ethereumAddress || null,
      referredByCode: data.referrer?.trim() || null,
    },
  });

  // Register the affiliate relationship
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
  }

  // Auto-follow the founder. Skip if the new user IS the founder.
  let followedFounder = false;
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

  return NextResponse.json({
    user: updated,
    referrerLinked: !!referrer,
    followedFounder,
  });
}
