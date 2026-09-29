import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { CHAINS } from "@/lib/wallets/chains";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";

/**
 * POST /api/launchpad/evm/record — record a Robinhood launch that is ALREADY
 * on chain.
 *
 * ── THIS ROUTE NEVER CREATES A MARKET, ONLY A ROW ──
 * The market is deployed by the creator's own wallet before this is called
 * (src/lib/evm/useEvmLaunch.ts). So a failure here does not undo anything: the
 * token exists and is tradeable regardless, which is exactly why the client
 * surfaces the contract address in its error rather than reporting "launch
 * failed". Treat this as indexing, not creation.
 *
 * ── WHY THE ADDRESS IS RE-VALIDATED HERE ──
 * The client is not trusted to say what it deployed. A caller could POST any
 * address and claim it. Full verification means reading the chain, which this
 * route deliberately does not do inline — see the note on the `verified` field
 * below. What it CAN do cheaply is reject anything that is not a well-formed
 * address and refuse to overwrite an existing row, so a replay cannot re-point
 * someone else's launch.
 */
export const dynamic = "force-dynamic";

const MARKETS_ABI = [
  {
    type: "function",
    name: "markets",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "token", type: "address" },
      { name: "creator", type: "address" },
      { name: "virtualQuote", type: "uint256" },
      { name: "virtualToken", type: "uint256" },
      { name: "realQuoteReserves", type: "uint256" },
      { name: "realTokenReserves", type: "uint256" },
      { name: "lpReservedTokens", type: "uint256" },
      { name: "lpFeeReserve", type: "uint256" },
      { name: "protocolFeeReserve", type: "uint256" },
      { name: "lpReservedQuote", type: "uint256" },
      { name: "createdAt", type: "uint64" },
      { name: "bigRed", type: "address" },
      { name: "graduated", type: "bool" },
      { name: "finalized", type: "bool" },
      { name: "migrated", type: "bool" },
    ],
  },
] as const;

/**
 * Ask the launchpad whether this market is real, and whose it is.
 *
 * Fails CLOSED: an unreachable RPC refuses the write rather than recording an
 * unverified listing. The market is already on chain either way, so the cost of
 * refusing is a retry; the cost of accepting is a squatted listing that looks
 * official.
 */
async function verifyMarketOnChain(
  contractAddress: string,
  creatorAddress: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const launchpad = launchpadAddress();
  if (!launchpad) return { ok: false, error: "LAUNCHPAD_NOT_CONFIGURED" };
  try {
    const { createPublicClient, http } = await import("viem");
    const client = createPublicClient({ chain: robinhoodChain, transport: http() });
    const m = await client.readContract({
      address: launchpad,
      abi: MARKETS_ABI,
      functionName: "markets",
      args: [contractAddress as `0x${string}`],
    });
    // The mapping returns a zero token for an address the launchpad never
    // created — which is exactly the squatting case.
    if (m[0].toLowerCase() !== contractAddress) return { ok: false, error: "NOT_A_SIGMA_MARKET" };
    if (m[1].toLowerCase() !== creatorAddress) return { ok: false, error: "CREATOR_MISMATCH" };
    return { ok: true };
  } catch {
    return { ok: false, error: "CHAIN_UNREACHABLE" };
  }
}

const Body = z.object({
  chain: z.literal("robinhood"),
  contractAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  creatorAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  name: z.string().min(1).max(64),
  ticker: z.string().min(1).max(16),
  tagline: z.string().max(140).optional().default(""),
  description: z.string().max(4000).optional().default(""),
  // REQUIRED, matching the Solana path and the collections rule. A launch
  // without a main graphic and a banner has no profile page to link, and the
  // Robinhood path must not be the door around a requirement every other create
  // flow enforces.
  imageUrl: z.string().url().max(600),
  bannerUrl: z.string().url().max(600),
  /** Scheduled go-live, 0-24 hours from now. Same bounds and same meaning as
   *  the Solana route's `launchTimerHours`; without it the Robinhood path had
   *  no timer at all while a gate that only read the Solana route reported the
   *  feature present. */
  launchTimerHours: z.number().int().min(0).max(24).optional().default(0),
  /** Unix SECONDS at which the CHAIN opens trading, read from the block the launch
   *  landed in (SigmaBondingCurve stamps tradingStartsAt = block.timestamp +
   *  delaySeconds). Optional so an older client still records a launch. */
  tradingStartsAt: z.number().int().positive().optional(),
});

export async function POST(req: Request) {
  const user = await requireUser();

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Addresses are stored LOWERCASE, matching canonicalAddress() in the wallet
  // registry. Postgres unique indexes are case-sensitive, so a checksummed
  // value would insert a duplicate rather than conflict with an existing row.
  const contractAddress = body.contractAddress.toLowerCase();
  const creatorAddress = body.creatorAddress.toLowerCase();

  // ── VERIFY ON CHAIN BEFORE RECORDING ──
  // The client is not trusted to say what it deployed. Without this any
  // authenticated user could POST an arbitrary address — someone else's token,
  // or one that does not exist — and squat the listing, including its name,
  // art and community room. The launchpad's own `markets` mapping is the
  // authority: it returns a zero `token` for anything it did not create, and
  // the creator it recorded is the wallet that actually paid for the launch.
  const verified = await verifyMarketOnChain(contractAddress, creatorAddress);
  if (!verified.ok) {
    return NextResponse.json({ error: verified.error }, { status: 400 });
  }

  // ── AND PROVE THE CALLER OWNS THAT WALLET ──
  // The chain check above proves the MARKET is real and who created it. It does
  // NOT prove the person POSTing is that creator — anyone authenticated could
  // read a market off chain and claim its listing, name, art and community room.
  //
  // The proof is the user's own linked wallets: `creatorAddress` must be one of
  // them. That needs no new signing bridge and is stronger than a signed
  // message, because linking a wallet already required proving control of it.
  // Addresses are stored LOWERCASE on EVM (canonicalAddress), which is why the
  // comparison is against the lowercased value.
  const ownsWallet = await prisma.wallet.findFirst({
    where: {
      userId: user.id,
      address: creatorAddress,
      caip2: CHAINS.robinhood.caip2,
    },
    select: { id: true },
  });
  if (!ownsWallet) {
    return NextResponse.json({ error: "CREATOR_NOT_YOUR_WALLET" }, { status: 403 });
  }

  const existing = await prisma.tokenLaunch.findFirst({
    where: { contractAddress },
    select: { id: true },
  });
  if (existing) {
    // Idempotent, not an error: the client retries this after a network blip,
    // and the market is already on chain either way.
    return NextResponse.json({ ok: true, id: existing.id, alreadyRecorded: true });
  }

  const created = await prisma.tokenLaunch.create({
    data: {
      // `mint` is the row's identity across chains. On Solana it is the base58
      // mint; here it is the contract address, so every existing query that
      // joins on `mint` keeps working without a chain branch.
      mint: contractAddress,
      chain: "robinhood",
      contractAddress,
      creatorAddress,
      createdById: user.id,
      name: body.name,
      ticker: body.ticker,
      // `tagline` is NOT NULL on the model; `description` is nullable.
      tagline: body.tagline,
      description: body.description || null,
      imageUrl: body.imageUrl,
      bannerUrl: body.bannerUrl,
      // 0 means "live now" and must stay NULL rather than becoming a timestamp
      // in the past, which every "is it open yet" comparison would read as a
      // scheduled launch that already opened — true, but for the wrong reason.
      // ⚠️ MIRRORED FROM THE CHAIN, NOT RECOMPUTED FROM THE HOURS.
      // This used to be `Date.now() + launchTimerHours * 3_600_000` — a second,
      // independent answer to a question SigmaBondingCurve had already answered when
      // it stamped `tradingStartsAt = block.timestamp + delaySeconds`. The two drift
      // by however long the transaction sat in the mempool, plus any clock skew
      // between this server and the chain, and the UI reads THIS one. So a creator
      // set a delay, the contract enforced one instant, and the frontend counted down
      // to another.
      //
      // The contract is the authority. This column is a mirror of it, and falls back
      // to the old derivation only for a client too old to send the chain's figure —
      // which is a stale reading, not a competing one.
      launchOpensAt: body.tradingStartsAt
        ? new Date(body.tradingStartsAt * 1000)
        : body.launchTimerHours > 0
          ? new Date(Date.now() + body.launchTimerHours * 3_600_000)
          : null,
      status: "LIVE",
      kind: "FAIR_LAUNCH",
      // Every launch gets its community/chat room at creation, exactly as the
      // Solana path does via its own nested create. Doing it here rather than
      // in a follow-up write means there is no window in which a launch exists
      // with no room — and no second code path that could be skipped.
      //
      // gateMint is the market's own identity on this chain (the contract
      // address), mirroring Solana where it is the mint.
      community: {
        // minHoldRaw is BigInt: 0n means "any holder", not "ungated" — the gate
        // reads it as at least one base unit. Same default the Solana path uses.
        create: { gateMint: contractAddress, minHoldRaw: 0n },
      },
    },
    select: { id: true },
  });

  return NextResponse.json({
    ok: true,
    id: created.id,
    explorer: `${CHAINS.robinhood.explorerTxUrl}${body.txHash}`,
  });
}
