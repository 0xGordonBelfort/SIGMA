import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { CHAINS } from "@/lib/wallets/chains";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { MAX_ALLOCATION_BPS } from "@/lib/marketing/constants";
import { quoteAssetByKey } from "@/lib/launchpad/quoteAssets";
// The launch referral's badge rule (spec §1.6, D9) — one implementation,
// shared with the create form's live check and the Solana metadata route.
import {
  checkReferralWallet,
  isReferralWalletShape,
} from "@/app/api/launchpad/referral/check/route";
// The split's ONE input rule (docs/fee-split-pivot-2026-10-11.md §6.7) — the
// same function the form, the EVM hook and the Solana metadata route run.
import { NO_GOLD_HOUR, SPLIT_LEG_BPS_EVM, validateLaunchSplit } from "@/lib/solana/launchSplit";
import { ACTIVE_EVM_CHAIN_ID } from "@/lib/launchpad/evmNetwork";
import { LAUNCHPAD_SPLITS_ABI } from "@/lib/evm/launchpadSplitsAbi";

// Big Red's buyback/liquidity split, PRODUCT bounds (BIG_RED_BUYBACK_BPS_MIN in
// lib/solana/programs.ts has the founder's words): the slider from 1% to all of
// it on the chart, in whole-percent steps. Same three numbers the Solana
// metadata route enforces; the EVM vault takes the bps as a constructor
// argument, so what is recorded here must be what was deployed.
const BIG_RED_BUYBACK_BPS_MIN = 100;
const BIG_RED_BUYBACK_BPS_MAX = 10_000;
const BIG_RED_BUYBACK_BPS_STEP = 100;

/** 1B tokens × 10^18 — the ERC-20's whole supply in raw units, the upper bound
 *  of a Minimum-hold gate (the Solana route's TOTAL_RAW_SUPPLY at 6 dp). */
const EVM_TOTAL_RAW_SUPPLY = 10n ** 27n;

/** Shape test for a social link — the Solana metadata route's isValidUrl:
 *  parses as a URL (https assumed when no scheme) with a host. Not an
 *  allowlist; it keeps javascript:/data: and empty hosts out of the row. */
function isValidSocialUrl(s: string): boolean {
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    return !!u.hostname && (u.protocol === "https:" || u.protocol === "http:");
  } catch {
    return false;
  }
}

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
  // The client posts the moment ITS node returned the receipt; the node this
  // route reads can be a block or two behind and answer a zero `token` for a
  // market that exists. Re-ask twice, a beat apart, before refusing — a
  // refusal here is a live market left with no Sigma page.
  let last: { ok: true } | { ok: false; error: string } = { ok: false, error: "CHAIN_UNREACHABLE" };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
    last = await readMarketOnce(contractAddress, creatorAddress);
    if (last.ok || (last.error !== "NOT_A_SIGMA_MARKET" && last.error !== "CHAIN_UNREACHABLE")) return last;
  }
  return last;
}

async function readMarketOnce(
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

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const BIG_RED_BUYBACK_ABI = [
  { type: "function", name: "buybackBps", stateMutability: "view", inputs: [], outputs: [{ type: "uint16" }] },
] as const;

/**
 * Read the TERMS the market was created with and refuse a body that disagrees.
 *
 * verifyMarketOnChain proves the market is real and whose it is; it says
 * nothing about the split, the hour or Big Red, and those were written to the
 * row straight from the body — so a hand-posted body could record a Gold badge
 * or a Golden Hour on a plain token, or a Big Red badge with no vault, and
 * buyers would read fee copy for mechanics the market does not have. The
 * chain is the authority: `splits(token)` (written once by createLaunchSplit,
 * no setter) and `markets(token).bigRed` (the vault, or zero), plus the
 * vault's immutable `buybackBps` when the body states one.
 */
async function verifyLaunchTermsOnChain(
  contractAddress: string,
  expected: {
    teamBps: number;
    devBps: number;
    holdersBps: number;
    hourUtc: number;
    teamWallet: string | null;
    bigRed: boolean;
    bigRedBuybackBps: number | null;
  }
): Promise<{ ok: true } | { ok: false; error: string; message: string }> {
  const launchpad = launchpadAddress();
  if (!launchpad) return { ok: false, error: "LAUNCHPAD_NOT_CONFIGURED", message: "The Robinhood launchpad is not configured." };
  try {
    const { createPublicClient, http } = await import("viem");
    const client = createPublicClient({ chain: robinhoodChain, transport: http() });
    const token = contractAddress as `0x${string}`;
    const [s, m] = await Promise.all([
      client.readContract({ address: launchpad, abi: LAUNCHPAD_SPLITS_ABI, functionName: "splits", args: [token] }),
      client.readContract({ address: launchpad, abi: MARKETS_ABI, functionName: "markets", args: [token] }),
    ]);
    const [teamWallet, teamBps, devBps, holdersBps, hourUtc] = s;
    const mismatch: string[] = [];
    if (teamBps !== expected.teamBps) mismatch.push(`teamBps ${teamBps} on chain`);
    if (devBps !== expected.devBps) mismatch.push(`devBps ${devBps} on chain`);
    if (holdersBps !== expected.holdersBps) mismatch.push(`holdersBps ${holdersBps} on chain`);
    if (hourUtc !== expected.hourUtc) mismatch.push(`hour ${hourUtc} on chain`);
    if (expected.teamBps > 0 && teamWallet.toLowerCase() !== (expected.teamWallet ?? ZERO_ADDRESS).toLowerCase()) {
      mismatch.push(`team wallet ${teamWallet} on chain`);
    }
    const vault = m[11];
    const vaultOn = !!vault && vault.toLowerCase() !== ZERO_ADDRESS;
    if (vaultOn !== expected.bigRed) mismatch.push(vaultOn ? "a Big Red vault exists on chain" : "no Big Red vault on chain");
    if (vaultOn && expected.bigRed && expected.bigRedBuybackBps != null) {
      const bps = await client.readContract({ address: vault, abi: BIG_RED_BUYBACK_ABI, functionName: "buybackBps" });
      if (bps !== expected.bigRedBuybackBps) mismatch.push(`Big Red buyback ${bps} bps on chain`);
    }
    if (mismatch.length > 0) {
      return {
        ok: false,
        error: "TERMS_MISMATCH",
        message: `The market on chain was not created with these terms (${mismatch.join("; ")}). Nothing was recorded.`,
      };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: "CHAIN_UNREACHABLE", message: `Could not read the launch's terms: ${(e as Error).message}` };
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
  /** Marketing allocation, in bps (0, or 100..2000). Accepted in the body so
   *  an older client's request still PARSES — and then REFUSED below when it
   *  is non-zero: the allocation is Solana-only (docs/MARKETING_ALLOCATION_SPEC.md
   *  §3, the EVM twin is deferred), and a Robinhood market that is already on
   *  chain has no vault the tokens could have been minted into. Recording the
   *  launch with the campaign silently dropped would tell the founder they
   *  bought a feature they did not get. */
  marketingAllocationBps: z
    .number()
    .int()
    .min(0)
    .max(MAX_ALLOCATION_BPS)
    .optional()
    .default(0),

  // ── THE FEE SPLIT (pivot §6.6, §6.7) — whole bps summing to the GROSS 70 ──
  // The three shares createLaunchSplit wrote into `splits[token]`, locked.
  // All three REQUIRED: a body without them is a pre-pivot client, and a row
  // with no split would read as a legacy market for a token that is not one.
  // The semantic rules (the sum, the wallet rule, the hour rule) run after
  // parse below through the shared validator, with the same codes as Solana.
  teamBps: z.number().int().min(0).max(SPLIT_LEG_BPS_EVM),
  devBps: z.number().int().min(0).max(SPLIT_LEG_BPS_EVM),
  holdersBps: z.number().int().min(0).max(SPLIT_LEG_BPS_EVM),
  /** The Golden Hour (UTC, 0–23) in which the HOLDERS share is waived.
   *  Required iff holdersBps > 0 (NO_GOLD_HOUR on chain otherwise). */
  goldHourUtc: z.number().int().min(0).max(23).optional(),
  /** ARMED at creation: createLaunchSplit deployed the vault (needs devBps > 0). */
  bigRedButton: z.boolean().optional().default(false),
  bigRedMode: z.enum(["TARGET_MCAP", "MANUAL"]).optional(),
  bigRedTargetMcapUsd: z.number().finite().positive().optional(),
  /** Big Red's buyback/liquidity split in bps — the slider's 100..10000 in
   *  steps of 100. Optional so a bundle that predates the slider still
   *  records its launch; the column then stays null, never 5000. */
  bigRedBuybackBps: z
    .number()
    .int()
    .min(BIG_RED_BUYBACK_BPS_MIN)
    .max(BIG_RED_BUYBACK_BPS_MAX)
    .multipleOf(BIG_RED_BUYBACK_BPS_STEP)
    .optional(),
  tokenizedAgent: z.boolean().optional().default(false),
  /** Registry key of the paired asset (src/lib/launchpad/quoteAssets.ts),
   *  e.g. "robinhood:native". Must name a ROBINHOOD registry row — a Solana
   *  key on an EVM launch is a wrong record, not a wrong pair. Enablement is
   *  deliberately not checked: the market is already on chain. */
  quoteAssetKey: z
    .string()
    .refine((k) => quoteAssetByKey(k)?.chain === "robinhood", {
      message: "quoteAssetKey must be a robinhood quote-asset registry key",
    })
    .optional(),
  /** The TEAM wallet (the referral system became it, pivot F5): `teamBps` of
   *  the creator leg on this chain goes to it on every trade. Shape-checked
   *  here and then re-checked against the badge rule below — the same
   *  function the create form's live check and the Solana metadata route
   *  call, so one rule has one implementation for both chains. Required iff
   *  teamBps > 0. */
  referralWallet: z
    .string()
    .refine(isReferralWalletShape, {
      message: "referralWallet must be a Solana (base58) or Robinhood (0x…) address",
    })
    .optional(),

  // ── THE COMMUNITY CONTROLS AND THE SOCIALS (founder, 2026-10-17;
  //    docs/pre-launch-marketing-2026-10-17.md §3.2) — the same three the
  //    Solana route writes. This route used to write a hardcoded `0n` gate
  //    and no socials, so a Robinhood creator who turned the chat off still
  //    got a chat and one who picked No gate still got a gate. Optional: an
  //    older client keeps the column defaults (chat on, gated, any holder).
  /** The backend chat toggle; false = the communities entry with no room. */
  chatEnabled: z.boolean().optional().default(true),
  /** The gate's explicit off; false = No gate (minHoldRaw stored 0). */
  gated: z.boolean().optional().default(true),
  /** Minimum hold, RAW at the ERC-20's 18 decimals, as a non-negative integer
   *  string (BigInt math in the composer, never a Number). Present only for
   *  Minimum hold; absent = any holder. */
  communityMinHoldRaw: z.string().regex(/^\d{1,28}$/).optional(),
  twitterUrl: z.string().max(600).optional(),
  telegramUrl: z.string().max(600).optional(),
  websiteUrl: z.string().max(600).optional(),
});

export async function POST(req: Request) {
  const user = await requireUser();

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // ── Marketing allocation is Solana-only ──
  // Refused BEFORE any chain read or write: nothing about this request is
  // recordable as asked, and the client's own create form does not offer the
  // card on Robinhood (it renders disabled, "Solana only"), so a non-zero
  // value here is a stale or hand-built client. The market itself is already
  // on chain and stays tradeable; only the LISTING is withheld until the
  // client re-posts without the allocation.
  if (body.marketingAllocationBps > 0) {
    return NextResponse.json({ error: "MARKETING_SOLANA_ONLY" }, { status: 400 });
  }

  // ── The community controls and the socials, checked before any write ──
  // A refusal here withholds the LISTING (the market is already on chain),
  // like every other refusal in this route; the client re-posts.
  let communityMinHoldRaw = 0n;
  if (body.communityMinHoldRaw != null) {
    const raw = BigInt(body.communityMinHoldRaw);
    if (raw > EVM_TOTAL_RAW_SUPPLY) {
      return NextResponse.json(
        { error: "INVALID_BODY", message: "communityMinHoldRaw must not exceed the 1B-token total supply (18 decimals)." },
        { status: 400 }
      );
    }
    communityMinHoldRaw = raw;
  }
  // No gate ignores the minimum hold (the Solana route's rule).
  if (!body.gated) communityMinHoldRaw = 0n;
  for (const [field, url] of [
    ["twitterUrl", body.twitterUrl],
    ["telegramUrl", body.telegramUrl],
    ["websiteUrl", body.websiteUrl],
  ] as const) {
    if (url && !isValidSocialUrl(url)) {
      return NextResponse.json({ error: "INVALID_BODY", message: `${field} must be a valid URL.` }, { status: 400 });
    }
  }

  // ── THE FEE SPLIT (pivot §6.7), re-validated for the record ──
  // The curve already refused anything the rule refuses (SplitSumMismatch,
  // SplitTeamWalletRequired, SelfReferral, SplitHourInvalid,
  // BigRedNothingToRedirect), so by now the market exists with these figures
  // locked in `splits[token]`. Re-running the SAME rule here makes the row
  // the chain's twin rather than the form's claim. Same codes as Solana.
  const split = { teamBps: body.teamBps, devBps: body.devBps, holdersBps: body.holdersBps };
  const goldOn = split.holdersBps > 0;
  const hourUtc = goldOn ? (body.goldHourUtc ?? -1) : NO_GOLD_HOUR;
  const splitRefusal = validateLaunchSplit({
    chain: "robinhood",
    split,
    teamWallet: body.referralWallet ?? null,
    creatorWallet: body.creatorAddress,
    hourUtc,
    // Every Robinhood market is priced in the chain's native coin (its
    // reserves are msg.value); the curve has no fixed-raise mode and no
    // marketing bolt-on (that reaches the EVM side through the 404).
    pairMarket: false,
    presaleFixed: false,
    marketing: null,
  });
  if (splitRefusal) {
    return NextResponse.json({ error: splitRefusal.code, message: splitRefusal.message }, { status: 400 });
  }
  const bigRedOn = body.bigRedButton;
  if (bigRedOn && split.devBps === 0) {
    return NextResponse.json(
      {
        error: "BIG_RED_NOTHING_TO_REDIRECT",
        message: "Big Red redirects the dev share, and this split gives the dev 0 bps — there is nothing to redirect.",
      },
      { status: 400 }
    );
  }
  const goldHourUtc: number | null = goldOn ? hourUtc : null;
  // Big Red config, kept only while the toggle is on. Mode defaults to MANUAL;
  // the target is kept only in TARGET_MCAP mode; the split stays null when the
  // client sent none (a bundle that predates the slider) — never 5000.
  const bigRedMode = bigRedOn ? (body.bigRedMode === "TARGET_MCAP" ? "TARGET_MCAP" : "MANUAL") : null;
  const bigRedTargetMcapUsd =
    bigRedOn && bigRedMode === "TARGET_MCAP" && body.bigRedTargetMcapUsd != null
      ? body.bigRedTargetMcapUsd
      : null;
  const bigRedBuybackBps = bigRedOn && body.bigRedBuybackBps != null ? body.bigRedBuybackBps : null;

  // ── The team wallet, RE-VERIFIED (spec §1.6, D9; pivot F5) ──
  // Same rule, same function, same refusal codes as the Solana metadata route:
  // the wallet must hold a Sigma profile with a verification badge, and it may
  // not be the creator's own. Refused rather than dropped — a row that says
  // "no team wallet" while `splits[token]` names one on chain is two writers
  // disagreeing about who receives `teamBps` of every trade.
  //
  // THE MARKET IS ALREADY ON CHAIN when this runs, so a refusal withholds the
  // LISTING, not the launch — the same shape as MARKETING_SOLANA_ONLY above,
  // and the client's catch already surfaces the contract address rather than
  // reporting a failed launch. The split itself is immutable; a refused
  // listing is re-POSTed, never re-split.
  let referralWallet: string | null = null;
  if (body.referralWallet) {
    const verdict = await checkReferralWallet({
      wallet: body.referralWallet,
      requesterUserId: user.id,
    });
    if (!verdict.ok) {
      return NextResponse.json(
        { error: verdict.code, message: verdict.message },
        { status: 400 }
      );
    }
    referralWallet = body.referralWallet;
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
  // ── AND THE TERMS: the split, the hour and Big Red, read back ──
  // What the row records — and the badges and fee copy buyers read off it —
  // must be what `splits[token]` and `markets(token).bigRed` hold.
  const terms = await verifyLaunchTermsOnChain(contractAddress, {
    teamBps: split.teamBps,
    devBps: split.devBps,
    holdersBps: split.holdersBps,
    hourUtc,
    teamWallet: referralWallet,
    bigRed: bigRedOn,
    bigRedBuybackBps,
  });
  if (!terms.ok) {
    return NextResponse.json({ error: terms.error, message: terms.message }, { status: 400 });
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
      // Which Robinhood network these addresses live on (4663 mainnet, 46630
      // testnet) — the registry's active network, the same one this route's
      // verification just read the curve on. Beta and production share this
      // table; the readers filter on it (src/lib/launchpad/evmNetwork.ts).
      evmChainId: ACTIVE_EVM_CHAIN_ID,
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
      // The split (pivot §6.7), validated above and locked on chain. `gold`
      // is DERIVED (holders > 0) so legacy readers keep their meaning;
      // the retired kind's column is never written again (dead); `goldenHour` is NOT
      // written — legacy, read-only. The pair key is the registry's own
      // spelling, not the client's.
      teamBps: split.teamBps,
      devBps: split.devBps,
      holdersBps: split.holdersBps,
      gold: goldOn,
      goldHourUtc,
      bigRedButton: bigRedOn,
      bigRedMode,
      bigRedTargetMcapUsd,
      bigRedBuybackBps,
      // Never recorded true: the agent's buyback/burn/withdraw are
      // non-executing stubs (src/lib/launchpad/agent.ts) and the create form
      // offers the card as "Coming soon". A badge for a mechanic that does
      // not run is the thing this route refuses everywhere else.
      tokenizedAgent: false,
      quoteAssetKey: body.quoteAssetKey ? (quoteAssetByKey(body.quoteAssetKey)?.key ?? null) : null,
      // Verified above (§1.6 / F5). Null when the team has no share.
      referralWallet,
      // The socials (§3.2), shape-checked above; blank → null like Solana.
      twitterUrl: body.twitterUrl?.trim() || null,
      telegramUrl: body.telegramUrl?.trim() || null,
      websiteUrl: body.websiteUrl?.trim() || null,
      // Every launch gets its community/chat room at creation, exactly as the
      // Solana path does via its own nested create. Doing it here rather than
      // in a follow-up write means there is no window in which a launch exists
      // with no room — and no second code path that could be skipped.
      //
      // gateMint is the market's own identity on this chain (the contract
      // address), mirroring Solana where it is the mint.
      community: {
        // minHoldRaw is BigInt: 0n means "any holder" on a GATED community —
        // the gate reads it as at least one base unit; `gated: false` is the
        // true ungated state (§3.2). `chatEnabled: false` keeps this entry
        // and opens no room. The creator's three choices, as on Solana.
        create: { gateMint: contractAddress, minHoldRaw: communityMinHoldRaw, chatEnabled: body.chatEnabled, gated: body.gated },
      },
    },
    select: { id: true },
  });

  return NextResponse.json({
    ok: true,
    id: created.id,
    explorer: `${CHAINS.robinhood.explorerTxUrl}${body.txHash}`,
    // Same key the Solana route answers with, so a shared client reads one
    // shape. Never `registered: true` here: there is no Robinhood campaign.
    marketing: { registered: false, reason: "SOLANA_ONLY" },
  });
}
