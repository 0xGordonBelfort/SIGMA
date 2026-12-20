import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { DEMO_MODE } from "@/lib/demoMode";
import { getDemoMode } from "@/lib/demoModeServer";
import { USDC_MINT_ADDRESS } from "@/lib/solanaConfig";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { canPostBounty } from "@/lib/bagwork/entitlement";
import { getBounties } from "@/lib/bagwork/getBounties";
import { toRaw, SOL_DECIMALS, USDC_DECIMALS, PLATFORM_TOKEN_DECIMALS } from "@/lib/bagwork/format";
import { isBagworkEscrowConfigured, deriveBountyEscrow, classicSplMints } from "@/lib/bagwork/escrow";
import type { BountyCurrency } from "@/lib/bagwork/types";

export const dynamic = "force-dynamic";

// GET /api/bagwork/bounties — the board + the viewer's own bounties.
// The demo rows follow the viewer's switch (display only, the same value the
// /diamonds server render used, so a refetch never disagrees with it). The
// POST's FUNDED-without-escrow path below stays on the DEMO_MODE build flag.
export async function GET() {
  const [user, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);
  const { available, mine } = await getBounties(user?.id ?? null, demo);
  return NextResponse.json({ available, mine });
}

const CreateSchema = z.object({
  title: z.string().trim().min(3).max(80),
  description: z.string().trim().min(1).max(2000),
  deliverables: z.array(z.string().trim().min(1).max(100)).max(10).default([]),
  graphicUrl: z.string().url().max(600).optional(),
  winners: z.number().int().min(1).max(50).default(1),
  featuredMint: z.string().min(32).max(64).optional(),
  claimWindowHours: z.number().int().min(1).max(720),
  // Escrow deadline preset (days). The on-chain refund_after = now + this;
  // after it, refund turns permissionless. Must comfortably outlast the
  // per-claim work window so a late claim can't straddle the boundary.
  refundDays: z.union([z.literal(30), z.literal(60), z.literal(90)]).default(90),
  // listingExpiresAt intentionally NOT accepted: nothing enforces listing
  // expiry yet (no board filter, no cron sweep) — re-add alongside the
  // enforcement, not before.
  reward: z.object({
    currency: z.enum(["SOL", "USDC", "TOKEN"]),
    mint: z.string().min(32).max(64).nullable().optional(),
    symbol: z.string().trim().min(1).max(12),
    decimals: z.number().int().min(0).max(18),
    amount: z.number().positive().finite(),
    tokenName: z.string().trim().max(60).optional(),
    tokenImage: z.string().url().max(600).optional(),
  }),
  confirmLegal: z.literal(true),
  confirmSpec: z.literal(true),
});

const MIN_AMOUNT: Record<BountyCurrency, number> = { SOL: 0.01, USDC: 1, TOKEN: 0 };
/** Per-winner SOL floor — see the SHARE_TOO_SMALL check in POST. */
const SOL_SHARE_RENT_FLOOR_LAMPORTS = 890_880n;



// POST /api/bagwork/bounties — create a bounty (paid subscribers/founders).
// Reward is SOL / USDC / any SPL token; funded into escrow (or FUNDED directly
// under DEMO_MODE with no deployed escrow program).
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const gate = await canPostBounty(user.id);
  if (!gate.ok) {
    return NextResponse.json(
      {
        error: gate.reason ?? "NOT_SUBSCRIBED",
        message: "Posting bounties needs a Matrix ($18), Gold org ($99), or team Δ subscription.",
      },
      { status: 403 }
    );
  }

  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Normalize the reward FULLY server-side — the client's decimals/symbol/
  // name/image are treated as hints only. TOKEN rewards must be a platform
  // TokenLaunch (LIVE/GRADUATED); its on-chain decimals are fixed at 6, and
  // symbol/name/image come from the launch row so a poster can't inflate the
  // displayed amount (fake decimals) or impersonate "$USDC" with a junk mint.
  const currency = body.reward.currency;
  let mint: string | null;
  let decimals: number;
  let symbol: string;
  let tokenName: string | null = null;
  let tokenImage: string | null = null;
  if (currency === "SOL") {
    mint = null;
    decimals = SOL_DECIMALS;
    symbol = "SOL";
  } else if (currency === "USDC") {
    mint = USDC_MINT_ADDRESS;
    decimals = USDC_DECIMALS;
    symbol = "USDC";
  } else {
    if (!body.reward.mint) {
      return NextResponse.json({ error: "MINT_REQUIRED" }, { status: 400 });
    }
    const launch = await prisma.tokenLaunch.findUnique({
      where: { mint: body.reward.mint },
      select: { mint: true, ticker: true, name: true, imageUrl: true, status: true },
    });
    if (!launch || !["LIVE", "GRADUATED"].includes(launch.status)) {
      return NextResponse.json(
        {
          error: "UNSUPPORTED_MINT",
          message: "Token rewards must be a live platform coin. Arbitrary external mints aren't supported yet.",
        },
        { status: 400 }
      );
    }
    // The bounty-escrow program only speaks the CLASSIC SPL Token program;
    // a Token-2022 mint (every v3 split launch) can never fund create_bounty.
    // Refuse it here rather than saving a bounty that can never be listed.
    if (isBagworkEscrowConfigured()) {
      let classic: Set<string>;
      try {
        classic = await classicSplMints([launch.mint]);
      } catch {
        return NextResponse.json(
          { error: "RPC_UNAVAILABLE", message: "Couldn't check that coin right now — try again in a moment." },
          { status: 502 }
        );
      }
      if (!classic.has(launch.mint)) {
        return NextResponse.json(
          {
            error: "UNSUPPORTED_MINT",
            message: "This coin can't be held in bounty escrow yet. Use SOL or USDC for now.",
          },
          { status: 400 }
        );
      }
    }
    mint = launch.mint;
    decimals = PLATFORM_TOKEN_DECIMALS; // all platform launches are 6-decimal on-chain
    symbol = launch.ticker.replace(/^\$/, "").toUpperCase();
    tokenName = launch.name;
    tokenImage = launch.imageUrl;
  }

  if (body.reward.amount < MIN_AMOUNT[currency]) {
    return NextResponse.json(
      {
        error: "REWARD_TOO_SMALL",
        // USD-first: no SOL figures in user-facing copy (USDC/SPL keep
        // theirs — those are already dollar-ish or token counts).
        message:
          currency === "SOL"
            ? "Reward is below the minimum."
            : `Reward must be at least ${MIN_AMOUNT[currency]} ${symbol}.`,
      },
      { status: 400 }
    );
  }

  if (body.claimWindowHours >= body.refundDays * 24) {
    return NextResponse.json(
      { error: "WINDOW_EXCEEDS_DEADLINE", message: "The work window must end before the escrow deadline." },
      { status: 400 }
    );
  }

  const limitGate = await rateLimit(`bagwork:create:${user.id}`, { max: 15, windowMs: 10 * 60 * 1000 });
  if (!limitGate.ok) return rateLimited(limitGate.retryAfterMs);

  // Base-unit bounds: at least 1 base unit (sub-unit amounts round to 0),
  // and within Number's float-exact range (2^53-1) so toRaw's float math is
  // lossless and the value fits Postgres BIGINT with huge headroom.
  if (body.reward.amount * 10 ** decimals > Number.MAX_SAFE_INTEGER) {
    return NextResponse.json(
      { error: "AMOUNT_TOO_LARGE", message: "That reward is beyond the supported range." },
      { status: 400 }
    );
  }
  const rewardRaw = toRaw(body.reward.amount, decimals);
  if (rewardRaw <= 0n) {
    return NextResponse.json(
      { error: "REWARD_TOO_SMALL", message: `That amount rounds to zero base units of ${symbol}.` },
      { status: 400 }
    );
  }

  // Mirrors programs/bounty-escrow create_bounty's `ShareBelowRentFloor`: a
  // native-SOL share is credited straight onto the winner's wallet, and a
  // share below the rent-exempt minimum for an empty account can never land on
  // a fresh wallet, so the chain refuses the deposit. 890_880 lamports is
  // Rent::default().minimum_balance(0) (pinned by the program's math tests).
  if (currency === "SOL" && rewardRaw / BigInt(body.winners) < SOL_SHARE_RENT_FLOOR_LAMPORTS) {
    return NextResponse.json(
      {
        error: "SHARE_TOO_SMALL",
        message: "Each winner's share is too small to pay out. Raise the reward or lower the number of winners.",
      },
      { status: 400 }
    );
  }

  // Best-effort USD mirror (SOL via oracle, USDC 1:1, SPL unknown).
  let rewardUsd: number | null = null;
  if (currency === "USDC") rewardUsd = body.reward.amount;
  else if (currency === "SOL") {
    const p = await fetchSolUsd().catch(() => null);
    rewardUsd = p ? body.reward.amount * p : null;
  }

  const configured = isBagworkEscrowConfigured();

  let bounty: { id: string; escrowStatus: string };
  try {
    bounty = await prisma.bounty.create({
      data: {
        posterUserId: user.id,
        title: body.title,
        description: body.description,
        graphicUrl: body.graphicUrl ?? null,
        deliverables: body.deliverables,
        winners: body.winners,
        featuredMint: body.featuredMint ?? (currency === "TOKEN" ? mint : null),
        currency,
        rewardRaw,
        rewardDecimals: decimals,
        rewardMint: mint,
        rewardSymbol: symbol,
        rewardTokenName: tokenName,
        rewardTokenImage: tokenImage,
        rewardUsd,
        claimWindowSecs: body.claimWindowHours * 3600,
        refundDays: body.refundDays,
        status: "OPEN",
        escrowStatus: !configured && DEMO_MODE ? "FUNDED" : "UNFUNDED",
      },
      select: { id: true, escrowStatus: true },
    });
  } catch (err) {
    // Most likely: the Bounty tables haven't been `prisma db push`ed yet
    // (P2021/P1014 "table does not exist"). Return clean JSON instead of a
    // raw 500 so the modal can show a human message.
    console.error("[bagwork] bounty.create failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "DB_NOT_READY", message: "The bounty tables aren't migrated yet. Run `prisma db push` and try again." },
      { status: 503 }
    );
  }

  const escrowVault = configured ? deriveBountyEscrow(bounty.id).toBase58() : null;
  if (escrowVault) {
    await prisma.bounty.update({ where: { id: bounty.id }, data: { escrowVault } }).catch(() => {});
  }

  return NextResponse.json({
    ok: true,
    bountyId: bounty.id,
    escrow: {
      configured,
      needsDeposit: configured,
      escrowStatus: bounty.escrowStatus,
      vault: escrowVault,
      rewardRaw: rewardRaw.toString(),
      mint, // null = native SOL
      decimals,
      symbol,
      winners: body.winners,
      // On-chain refund deadline (program-required, <= 1 year): after this the
      // poster's refund turns permissionless. Chosen in the modal (30/60/90d).
      refundAfter: Math.floor(Date.now() / 1000) + body.refundDays * 24 * 60 * 60,
    },
  });
}
