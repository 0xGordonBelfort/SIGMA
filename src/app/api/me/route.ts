import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  isValidSolana,
  isValidBitcoin,
  isValidEthereum,
  isValidDogecoin,
} from "@/lib/wallets";
import { validateHandleFull } from "@/lib/handle-validation";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return NextResponse.json({ user });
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
  avatarUrl: z.string().url().nullable().optional(),
  bannerUrl: z.string().url().nullable().optional(),
  founderBadgeUrl: z.string().url().nullable().optional(),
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

  // Privacy — when true, the follow API rejects new follow rows against
  // this user. Existing followers stay attached.
  isPrivate: z.boolean().optional(),
});

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const body = PatchSchema.parse(await req.json());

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
    // Coerce empty strings on wallet fields to null (clears them)
    if (
      (k === "embeddedWalletAddress" ||
        k === "walletAddress" ||
        k === "bitcoinAddress" ||
        k === "ethereumAddress" ||
        k === "websiteUrl") &&
      v === ""
    ) {
      data[k] = null;
    } else if (v !== undefined) {
      data[k] = v;
    }
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data,
  });
  return NextResponse.json({ user: updated });
}
