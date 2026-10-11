// launchPipeline — orchestrates the full Fair Launch creation flow:
//
//   1. Claim a pre-grinded sigma-suffix mint from /api/mint/grinded
//   2. Upload the token graphic to S3 via /api/launchpad/upload
//   3. Call useSigma.createFairLaunch(mint, firstBuySol) to sign +
//      send the on-chain create tx
//   4. POST metadata to /api/launchpad/metadata WITH that signature,
//      which the route verifies on chain and writes the row LIVE
//
// CHAIN-FIRST (founder 2026-08-30). Steps 3 and 4 used to run the other way
// round, and that ordering was the defect: a closed wallet prompt left a
// PENDING TokenLaunch and a Community row with no mint on chain, publicly
// listed by /api/launchpad/live, with no compensating delete anywhere.
// Now the only way to lose is a token on chain with no DB row — which the
// indexer's MarketCreated handler already writes, so it self-heals.
//
// We split this out of the form component so:
//   • the form only knows about "give me a function to call on
//     submit" — it doesn't drag in @solana/web3.js
//   • each step is independently testable / mockable
//   • progress reporting via a `onStep` callback keeps the UI
//     fluid (the form's "Preparing launch…" copy can update to
//     reflect the actual current step)
//
// Every step throws a typed error on failure so the form's catch
// can render an actionable message ("S3 upload failed", "RPC
// rejected the tx", etc.).

import { Keypair } from "@solana/web3.js";
import type { UseSigmaApi } from "./useSigma";
import { TxError } from "./useSigma";
import { buildWhitelistRoot, toHex } from "@/lib/launchpad/merkleWhitelist";
import { isMarketingProgramConfigured, isPaperhandsProgramConfigured } from "@/lib/marketing/pda";
import { readSolUsdSync } from "@/lib/launchpad/useSolUsd";
import { bigRedTargetLamportsForMcap } from "@/lib/launchpad/bigRed";
import { BIG_RED_BUYBACK_BPS_MAX, BIG_RED_BUYBACK_BPS_MIN } from "./programs";

// Re-exported for the create form, which deliberately does not import
// @solana/web3.js (programs.ts does) and must render the same bounds the
// instruction is checked against here.
export { BIG_RED_BUYBACK_BPS_MAX, BIG_RED_BUYBACK_BPS_MIN };

export type LaunchPipelineStep =
  | "building-whitelist"
  | "claiming-mint"
  | "uploading-image"
  | "uploading-banner"
  | "writing-metadata"
  | "signing-tx"
  /** Big Red only: the configure_big_red SECOND transaction, after the launch
   *  confirmed and before the metadata write (spec §1.3). */
  | "configuring-big-red"
  /** Referral partner only: the set_launch_referral transaction, in the same
   *  post-launch slot as configure_big_red (spec §1.6). Both can apply to one
   *  launch — they are different destinations for different parts of the fee. */
  | "setting-referral"
  | "complete";

export interface LaunchPipelineInput {
  /** From FairLaunchCreateForm. */
  name: string;
  ticker: string;
  tagline: string;
  description: string;
  /** Either a File (browser File object from the input) OR null
   *  when the user didn't upload one. We accept File so we can
   *  send multipart/form-data without re-encoding from base64. */
  image: File | null;
  /** Optional wide BANNER graphic (DexScreener-style profile hover).
   *  Image, GIF, or short MP4. Uploaded via the same media route as the
   *  image; null when the creator didn't add one. */
  banner: File | null;
  socials: {
    twitter?: string;
    telegram?: string;
    website?: string;
  };
  /** Atomic first-buy. 0 to skip. */
  firstBuySol: number;
  /** Discriminator — fair launches go through this same pipeline,
   *  Sigma Presales go through the PUMP_MAX branch (no first buy,
   *  no creation fee — create_launch charges nothing). PUMP_MAX is the enum value
   *  preserved across the frontend rebrand. */
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  /** Creator opted into Degen Mode. Persisted on the metadata row so
   *  the Degen cron can run the +1B mint / 24h trade / burn lifecycle.
   *  The on-chain create itself is unchanged until the program gains a
   *  Degen-aware path. */
  degenMode: boolean;
  /** Creator feature toggles from the Create New Coin cue cards.
   *  Persisted on the metadata row. `cashback` / `gold` / `bigRedButton` are
   *  the D1 destination radio — exactly one is true — and each changes the
   *  on-chain create: `cashback` → `create_launch_cashback` (2026-10-11);
   *  `gold` → `create_launch_gold`; `bigRedButton` → a `configure_big_red`
   *  second transaction after the launch confirms. */
  features: LaunchFeatureFlags;
  /** Gold's fee-free hour, UTC 0–23. Required when `features.gold`; sent on
   *  chain in create_launch_gold and persisted as `goldHourUtc`. */
  goldHourUtc?: number;
  /** Big Red config — present only when features.bigRedButton is true.
   *  Sent to configure_big_red right after the launch and persisted so the
   *  dashboard and the keeper can read it back. */
  bigRed?: BigRedConfig;
  /** The Pairing step's selection — a `quoteAssets.ts` registry key,
   *  persisted so the stock badge has data (spec §5, D6). The create
   *  instruction takes no quote mint today, so this is a record of the
   *  choice, not an on-chain argument. */
  quoteAssetKey?: string;
  /** The launch referral partner's wallet (spec §1.6), already passed by the
   *  form's live check. Two things happen with it, in this order: a
   *  `set_launch_referral` transaction right after the launch confirms, and
   *  the metadata write, which RE-RUNS the badge check server-side before
   *  persisting it. Undefined = no partner, and the creator keeps their whole
   *  0.50% leg. */
  referralWallet?: string;
  /** Whitelist-Only Bonding Curve config — present only when
   *  features.whitelistBondingCurve is true (Presale/PUMP_MAX only).
   *  Persisted so the buy gate + auto-graduate cron can read it. */
  whitelist?: WhitelistConfig;
  /** Tokenized Agent persona — present only when
   *  features.tokenizedAgent is true. Persisted on the metadata row at
   *  creation; launch metadata is frozen once the row leaves PENDING,
   *  so this write is the persona's only chance to survive. */
  agent?: AgentPersonaConfig;
  /** Community-chat gate: minimum hold to enter, in RAW base units (the
   *  launch's 6 decimals) as a decimal STRING — JSON can't carry BigInt.
   *  Undefined = open to any holder (schema default 0). */
  communityMinHoldRaw?: string;
  /** Launch timer in hours (0–24). >0 → the server stamps launchOpensAt
   *  and Sigma surfaces refuse buys until it passes (app-layer policy —
   *  the program has no time logic). 0/undefined = opens immediately. */
  launchTimerHours?: number;
  /** Marketing allocation, in bps of the curve supply (1–2000; 0/undefined =
   *  none). Solana only (spec §3). When set, the on-chain create is
   *  `create_launch_marketing` on a hooked Token-2022 mint instead of
   *  `create_launch`: the launchpad mints TOTAL_SUPPLY × bps / 10_000 into
   *  the marketing vault at creation, so nothing is funded later. The same
   *  value goes to /api/launchpad/metadata, which registers the
   *  MarketingCampaign row the leaderboard and the poll read. */
  marketingAllocationBps?: number;
}

export interface AgentPersonaConfig {
  name: string;
  personality: string;
  /** Freeform skills / instructions text (typed or .md upload). */
  skills: string;
  /** Share of agent revenue routed to buyback+burn, 0..100. */
  revenueSharePct: number;
}

export interface LaunchFeatureFlags {
  tokenizedAgent: boolean;
  /** The Cashback kind (spec §1.1): the creator's leg paid back to the
   *  trader who paid it, locked at creation. Live on Robinhood and, since
   *  2026-10-11, on the Solana curve: the on-chain create is
   *  `create_launch_cashback`, which inits the ["cashback", mint] config whose
   *  existence IS the kind. This flag must mirror the instruction sent — the
   *  metadata row records what the chain did, not a wish. */
  cashback: boolean;
  /** Creator leg reflected to enrolled holders, one fee-free hour a day
   *  (spec §1.2). Solana: a Token-2022 mint with the sigma-gold hook. */
  gold: boolean;
  pairUsdc: boolean;
  bigRedButton: boolean;
  /** Presale-only: gate bonding-curve buys to a creator-set @handle
   *  allowlist. */
  whitelistBondingCurve: boolean;
}

export interface WhitelistConfig {
  /** @handles (without leading @) allowed to buy on the curve. */
  handles: string[];
  /** Optional ISO date the creator wants the coin to graduate by, if
   *  earlier than the 30-day hard cap. Null = use the cap alone. */
  customGraduationAt: string | null;
}

export interface BigRedConfig {
  mode: "TARGET_MCAP" | "MANUAL";
  /** USD market cap (fully diluted) that auto-fires the buyback (TARGET_MCAP
   *  mode). Null in MANUAL mode. Converted when the launch is signed to the
   *  program's `target_sol` — POOL RESERVES, not a cap — at the live rate and
   *  through the pool's graduation geometry (`bigRedTargetLamportsForMcap`). */
  targetMcapUsd: number | null;
  /** Buyback / liquidity split, 2000–8000 bps (spec §1.3, D5). Written on
   *  chain by configure_big_red and persisted as `bigRedBuybackBps`. */
  buybackBps: number;
}

/** The metadata route's verdict on the marketing campaign registration
 *  (`marketing: { registered, reason? }`). `MarketingCampaign.ticker` is the
 *  unique key while `TokenLaunch.ticker` is not, so a launch can succeed and
 *  its campaign still be refused (TICKER_TAKEN) — a 200 the form must read. */
export type MarketingRegistration = { registered: boolean; reason?: string };

export interface LaunchPipelineResult {
  /** Non-null when the on-chain create SUCCEEDED but the metadata POST did
   *  not. The launch exists; its details will be filled in by the indexer. */
  metadataFailed?: string | null;
  /** null/undefined = unknown: the metadata POST never returned a 200 body,
   *  or the body carried no verdict. Never invent "registered" from that. */
  marketing?: MarketingRegistration | null;
  mint: string;
  signature: string;
  imageUrl: string | null;
  bannerUrl: string | null;
  /** Marketing launches only, when `firstBuySol > 0`: the first buy is a
   *  SECOND transaction (the hooked launch plus a buy exceeds the 1,232-byte
   *  packet), so it reports separately — its signature, or the error it
   *  failed with. The launch above it succeeded either way; a form that
   *  shows this must not read a failed buy as a failed launch. Absent on the
   *  plain paths, where the first buy is atomic with the create. */
  firstBuy?: { signature: string } | { error: string; code: string };
  /** Big Red only: the configure_big_red SECOND transaction's outcome — its
   *  signature, or the error it failed with. Same contract as `firstBuy`:
   *  the launch above it landed either way, so this is reported, never
   *  thrown. On failure the vault is not yet armed and nothing accrues to it
   *  until the creator configures it from the dashboard; the form says so. */
  bigRed?: { signature: string } | { error: string; code: string };
  /** Referral partner only: the set_launch_referral transaction's outcome,
   *  same contract again. On failure the launch is live with NO partner and
   *  the creator keeps the whole leg — nothing is lost or misrouted, and the
   *  instruction has no lifecycle gate (deliberately) so it can be re-sent.
   *  The form must say that rather than report a failed launch. */
  referral?: { signature: string } | { error: string; code: string };
}

/** Media kind a launch asset can be, as detected server-side by the upload
 *  route from the file's MIME type. Drives the stored *MediaType columns. */
export type LaunchMediaType = "image" | "gif" | "video";

/** Pipeline runner. Pass the `useSigma()` return value as the second
 *  argument — we can't construct a hook here (this isn't a React
 *  component) so the form is responsible for grabbing the hook
 *  value and passing it through. */
export async function runFairLaunchPipeline(
  input: LaunchPipelineInput,
  sigma: UseSigmaApi,
  onStep?: (step: LaunchPipelineStep) => void
): Promise<LaunchPipelineResult> {
  if (!sigma.ready || !sigma.walletAddress) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "NO_WALLET",
      message: "Wallet not connected. Connect your Sigma wallet first.",
    });
  }

  // ── Marketing allocation: refuse BEFORE a grinded mint is consumed ──
  // A marketing launch names the marketing and paper-hands programs as
  // accounts and derives PDAs under both, so neither may be the unconfigured
  // sentinel. Checked here, ahead of step 1, because claiming a mint from the
  // pool is not free to undo and the wallet prompt would otherwise be the
  // first place the founder learns the feature is switched off here.
  const marketingBps = input.marketingAllocationBps ?? 0;
  if (marketingBps > 0) {
    if (!isMarketingProgramConfigured()) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "MARKETING_NOT_DEPLOYED",
        message:
          "Marketing allocations are not available on this cluster yet: the " +
          "sigma-marketing program is not configured (NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID). " +
          "Turn the Marketing Allocation card off to launch without one.",
      });
    }
    if (!isPaperhandsProgramConfigured()) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "PAPERHANDS_NOT_DEPLOYED",
        message:
          "Marketing allocations are not available on this cluster yet: the " +
          "sigma-paperhands program is not configured (NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID). " +
          "Turn the Marketing Allocation card off to launch without one.",
      });
    }
  }

  // ── Gold: refuse what the chain would refuse, before a mint is consumed ──
  // A Gold mint carries the sigma-gold transfer hook and a marketing mint the
  // paper-hands one; a Token-2022 mint has exactly one, so the launchpad
  // refuses the pair (spec D2a) — and so does the form, which disables each
  // card while the other is on. Checked here too because the form is not the
  // only possible caller and the chain's refusal would land after the wallet
  // prompt. The hour bound is the program's own (`hour_utc <= 23`, BadHour).
  // The gold program's "not configured on this cluster" refusal lives in
  // useSigma.createGoldLaunch, which owns that program id, and throws a
  // TxError before signing — surfaced through the signing-tx catch below.
  const isGold = input.features.gold;
  if (isGold) {
    if (marketingBps > 0) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "GOLD_WITH_MARKETING",
        message:
          "Gold and Marketing Allocation can't share a launch on Solana — a mint carries " +
          "one transfer hook and each needs its own. Turn one of them off.",
      });
    }
    const h = input.goldHourUtc;
    if (typeof h !== "number" || !Number.isInteger(h) || h < 0 || h > 23) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "GOLD_HOUR_INVALID",
        message: "Pick the hour of the day (UTC 0–23) when Gold charges no creator fee.",
      });
    }
  }

  // ── Cashback: refuse what the chain would refuse, before a mint is consumed ──
  // (spec §1.1, 2026-10-11.) `create_launch_cashback` inits a plain legacy SPL
  // mint and the ["cashback", mint] config beside the market; the kind is a
  // DESTINATION for the creator leg, so it is one-of with Gold and Big Red
  // (D1 — the metadata route refuses MULTIPLE_DESTINATIONS too, but after the
  // coin is on chain, the wrong side of the wallet prompt; and the program
  // would refuse the Big Red second transaction as CashbackMarket, leaving a
  // live coin with a destination it did not get). A marketing allocation needs
  // the hooked `create_launch_marketing` wire, which has no Cashback twin, so
  // the pair is refused exactly as Gold + Marketing is. And a fixed-raise
  // presale charges no trade fee, so there is no creator leg to pay back: the
  // program refuses it (CashbackPresaleFixedUnsupported, 6063), and so does
  // this module — with a sentence rather than a failed signature. The hook
  // refuses it again (CASHBACK_FIXED_RAISE) for any caller that is not this
  // pipeline.
  const isCashback = input.features.cashback;
  if (isCashback) {
    if (isGold || input.features.bigRedButton) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "MULTIPLE_DESTINATIONS",
        message:
          "The creator fee goes to exactly one place. Cashback, Gold and Big Red are one-of — " +
          "pick one destination.",
      });
    }
    if (marketingBps > 0) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "CASHBACK_WITH_MARKETING",
        message:
          "Cashback and Marketing Allocation can't share a launch on Solana yet — a marketing " +
          "launch needs the hooked create, which has no Cashback form. Turn one of them off.",
      });
    }
    if (input.kind === "PUMP_MAX" && !input.whitelist?.handles?.length) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "CASHBACK_FIXED_RAISE",
        message:
          "A Cashback launch pays the creator's trade fee back to traders, and a fixed-raise " +
          "presale charges no trade fee. Use Cashback with a Fair Launch or a whitelist presale.",
      });
    }
  }

  // ── The referral partner, resolved up front (spec §1.6) ──
  // Trimmed once here so the set transaction and the metadata write send the
  // same string, and so a field the creator typed and then cleared reads as no
  // partner rather than as the empty address. Shape and the BADGE rule are the
  // server's call — the form checked both live against
  // /api/launchpad/referral/check and the metadata route re-checks before
  // persisting; `set_launch_referral` refuses a self-referral and the zero
  // pubkey on chain. This module deliberately re-validates NEITHER: a
  // duplicate of a product rule here is a second answer to it.
  const referralWallet = input.referralWallet?.trim() || undefined;

  // ── Big Red: the second transaction's arguments, resolved up front ──
  // configure_big_red(enabled, buyback_bps, target_sol) is sent right after
  // the launch confirms (spec §1.3). Its inputs are validated HERE, before a
  // grinded mint is claimed, because a refusal after the launch has landed
  // would leave a live market with an unarmed vault — recoverable from the
  // dashboard, but a worse place to learn about a bad slider value than the
  // form. TARGET_MCAP: the creator typed a USD market cap; the program's
  // threshold is `target_sol`, a u64 of LAMPORTS compared against the pool's
  // SOL RESERVES when the keeper or anyone calls execute_big_red — and
  // reserves are not a market cap. The conversion goes USD → SOL at the live
  // rate the create form already prices with (spec §1.3, the same shared
  // oracle cache), then through the pool's graduation geometry to the
  // reserves figure that cap means (`bigRedTargetLamportsForMcap`, which
  // records why the spot rate alone armed a $1M target at ≈ $284M). No rate
  // → no honest conversion → refuse and say so; MANUAL needs none (target 0).
  const bigRed = input.features.bigRedButton ? input.bigRed : undefined;
  let bigRedTargetLamports = 0n;
  if (bigRed) {
    // The product's 20–80 (spec §1.3, D5), checked again here because this
    // module is the last stop before configure_big_red and the form is not
    // its only possible caller.
    if (
      !Number.isInteger(bigRed.buybackBps) ||
      bigRed.buybackBps < BIG_RED_BUYBACK_BPS_MIN ||
      bigRed.buybackBps > BIG_RED_BUYBACK_BPS_MAX
    ) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "BIG_RED_BAD_SPLIT",
        message: "Big Red's buyback share must be between 20% and 80%.",
      });
    }
    if (bigRed.mode === "TARGET_MCAP") {
      const usd = bigRed.targetMcapUsd;
      if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) {
        throw new PipelineError({
          step: "claiming-mint",
          code: "BIG_RED_NO_TARGET",
          message: "Enter a target market cap for Big Red, or switch it to Manual trigger.",
        });
      }
      const solUsd = readSolUsdSync();
      if (solUsd === null || !Number.isFinite(solUsd) || solUsd <= 0) {
        throw new PipelineError({
          step: "claiming-mint",
          code: "BIG_RED_NO_RATE",
          message:
            "Big Red's target needs the live SOL/USD rate to be set on chain, and it isn't " +
            "available right now. Switch Big Red to Manual trigger, or try again in a moment.",
        });
      }
      const converted = bigRedTargetLamportsForMcap({
        mcapUsd: usd,
        solUsd,
        // The minted supply is the cap's denominator: a marketing launch
        // mints TOTAL_SUPPLY × bps / 10_000 more, so the same cap is fewer
        // lamports per token. 0 on the plain create_launch path.
        marketingAllocationBps: input.marketingAllocationBps ?? 0,
      });
      if (converted === null || converted <= 0n) {
        throw new PipelineError({
          step: "claiming-mint",
          code: "BIG_RED_NO_TARGET",
          message:
            "Big Red's target market cap is too small to arm the auto-trigger. Raise it, or switch Big Red to Manual trigger.",
        });
      }
      bigRedTargetLamports = converted;
    }
  }

  // ── Step 1: claim a grinded mint ──────────────────────────
  onStep?.("claiming-mint");
  const claim = await claimGrindedMint();
  // Decode the base64 secret into a Keypair. The on-chain create
  // ix requires the mint to sign so the program can initialize
  // the SPL Mint account; we hold the keypair locally and use it
  // to co-sign the transaction.
  let mintKeypair: Keypair;
  try {
    const bytes = base64ToBytes(claim.secretKey);
    if (bytes.length !== 64) {
      throw new Error(`expected 64-byte secret, got ${bytes.length}`);
    }
    mintKeypair = Keypair.fromSecretKey(bytes);
    if (mintKeypair.publicKey.toBase58() !== claim.publicKey) {
      throw new Error("decoded mint keypair pubkey doesn't match claim");
    }
  } catch (e) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "BAD_MINT_KEY",
      message: `Mint keypair invalid: ${(e as Error).message}`,
    });
  }
  const mintPubkey = mintKeypair.publicKey;

  // ── Step 2: media upload (token image, then optional banner) ──
  let imageUrl: string | null = null;
  let imageMediaType: LaunchMediaType | null = null;
  if (input.image) {
    onStep?.("uploading-image");
    const up = await uploadMedia(input.image, "uploading-image");
    imageUrl = up.url;
    imageMediaType = up.mediaType;
  }
  let bannerUrl: string | null = null;
  let bannerMediaType: LaunchMediaType | null = null;
  if (input.banner) {
    onStep?.("uploading-banner");
    const up = await uploadMedia(input.banner, "uploading-banner");
    bannerUrl = up.url;
    bannerMediaType = up.mediaType;
  }

  // ── Step 3: sign + send on-chain create ───────────────────
  // The FULL mint Keypair goes through (not just the pubkey): the
  // program's create_launch initializes the mint account, so the mint
  // must PARTIAL-SIGN the transaction (same as the e2e script's
  // `.signers([mintKp])`).
  //
  // LaunchMode mapping: FAIR_LAUNCH → FairLaunch. PUMP_MAX → PresaleWhitelist
  // when the creator supplied an allowlist, otherwise PresaleFixed. The
  // whitelist branch was a documented "follow-up" for months on the false
  // premise that the program had no allowlist check; it has had one all along
  // (lib.rs:255-262), so the root is now built and passed for real.
  let whitelistRoot: Uint8Array | null = null;
  // Persisted alongside the launch so the proof endpoint rebuilds the EXACT
  // leaf set that went into the on-chain root, which is immutable.
  let whitelistWallets: { handle: string; wallet: string }[] = [];
  if (input.kind === "PUMP_MAX" && input.whitelist?.handles?.length) {
    onStep?.("building-whitelist");
    const resolved = await resolveWhitelistWallets(input.whitelist.handles);
    // Refuse rather than silently shrink the allowlist. Signing a root that
    // omits people the creator listed is invisible until those buyers are
    // rejected on chain, and the root cannot be changed afterwards —
    // create_launch writes whitelist_root once and no instruction updates it.
    if (resolved.unresolved.length > 0) {
      throw new PipelineError({
        step: "building-whitelist",
        code: "WHITELIST_UNRESOLVED",
        message:
          `Couldn't find a wallet for: ${resolved.unresolved
            .map((u) => "@" + u.handle)
            .join(", ")}. Remove them or ask them to connect a wallet — the ` +
          `allowlist is fixed at creation and can't be edited later.`,
      });
    }
    whitelistRoot = await buildWhitelistRoot(resolved.wallets.map((w) => w.wallet));
    whitelistWallets = resolved.wallets;
  }

  onStep?.("signing-tx");
  // Typed rather than inferred: postMetadataOnce below closes over it, and an
  // implicit `any` from a `let` with no initialiser breaks that closure's
  // inference (TS7034).
  let result: {
    signature: string;
    mint: string;
    tradingStartsAt?: number | null;
    firstBuy?: LaunchPipelineResult["firstBuy"];
  };
  // ⚠️ THE TIMER GOES TO THE PROGRAM, IN SECONDS.
  // It used to reach only /api/launchpad/metadata, which stamped a
  // `launchOpensAt` the chain knew nothing about: the program was the
  // authority on paper and the database was the authority in fact, and the
  // only thing enforcing the creator's timer was a UI route any direct buy
  // ignored. `create_launch` now takes `delay_seconds` and every swap path
  // refuses until it elapses. Same fix E3 made on the EVM side, and
  // LaunchCreateInline passes `launchTimerHours * 3600` to both chains.
  const delaySeconds = Math.round((input.launchTimerHours ?? 0) * 3600);
  try {
    if (isGold) {
      // ── THE GOLD PATH (spec §1.2, §3) ──
      // create_launch_gold on a fresh Token-2022 mint carrying the sigma-gold
      // transfer hook (authority None), the gold config + vault PDAs created
      // by CPI with the hour pinned. Same kind / root / timer mapping as the
      // other two paths; the first buy follows createMarketingLaunch's
      // contract (a second transaction when requested, reported in
      // `result.firstBuy`, never thrown). The hour was validated above.
      result = await sigma.createGoldLaunch(mintKeypair, {
        kind: input.kind,
        whitelistRoot: input.kind === "PUMP_MAX" ? whitelistRoot : null,
        delaySeconds,
        firstBuySol: input.kind === "FAIR_LAUNCH" ? input.firstBuySol : 0,
        hourUtc: input.goldHourUtc as number,
      });
    } else if (marketingBps > 0) {
      // ── THE MARKETING PATH (spec §7.1) ──
      // One transaction: create the Token-2022 mint with the paper-hands
      // hook, initialise it with the market PDA as authority, then
      // create_launch_marketing, which mints the curve's supply AND the
      // allocation and revokes the authority. The mint keypair from the
      // grinded pool signs the createAccount, so the vanity address is kept.
      // Kind, root and timer map exactly as the plain path below; the first
      // buy does NOT ride in this transaction (it would not fit the packet)
      // and comes back in `result.firstBuy` as its own outcome.
      result = await sigma.createMarketingLaunch(mintKeypair, {
        kind: input.kind,
        whitelistRoot: input.kind === "PUMP_MAX" ? whitelistRoot : null,
        delaySeconds,
        firstBuySol: input.kind === "FAIR_LAUNCH" ? input.firstBuySol : 0,
        marketingBps,
      });
    } else if (isCashback) {
      // ── THE CASHBACK PATH (spec §1.1, 2026-10-11) ──
      // create_launch_cashback: the plain create_launch wire — the mint
      // keypair from the grinded pool signs the `init`, legacy token program
      // — plus the ["cashback", mint] config whose existence locks the kind.
      // Kind, root and timer map exactly as the plain path below; the first
      // buy is ATOMIC like createFairLaunch's (a plain mint fits the packet)
      // and carries the config, so the creator's own buy is paid back too.
      // Not gold, not marketing: both were refused up front, and the
      // metadata write below sends `features.cashback` as the chain did it.
      result = await sigma.createCashbackLaunch(mintKeypair, {
        kind: input.kind,
        whitelistRoot: input.kind === "PUMP_MAX" ? whitelistRoot : null,
        delaySeconds,
        firstBuySol: input.kind === "FAIR_LAUNCH" ? input.firstBuySol : 0,
      });
    } else if (input.kind === "FAIR_LAUNCH") {
      result = await sigma.createFairLaunch(
        mintKeypair,
        input.firstBuySol,
        delaySeconds
      );
    } else {
      result = await sigma.createPumpMax(
        mintKeypair,
        whitelistRoot,
        delaySeconds
      );
    }
  } catch (e) {
    if (e instanceof TxError) {
      throw new PipelineError({
        step: "signing-tx",
        code: e.code,
        message: e.message,
        signature: e.signature,
      });
    }
    throw new PipelineError({
      step: "signing-tx",
      code: "UNKNOWN",
      message: (e as Error).message,
    });
  }

  // ── Step 3b: Big Red — configure_big_red, the SECOND transaction ──
  // (spec §1.3, D5). create_launch initialises BigRedState disabled with every
  // field zero; this arms it: enabled, the creator's 20–80 split, and the
  // SOL threshold (0 for MANUAL). Creator-signed, after the launch confirmed,
  // because the launch transaction is already at the packet limit on the
  // hooked paths and because configure_big_red is `has_one = creator` on a
  // Market that must exist first.
  //
  // NOT thrown on failure, by the same rule as `firstBuy`: the coin is on
  // chain and the creator's rent has moved. A thrown error here would report
  // a failed launch that succeeded, and the retry it invites cannot re-create
  // an `init`ed mint. The vault is simply not yet armed — configure_big_red
  // can be sent again from the dashboard — and the form says exactly that.
  // The metadata write below still runs with bigRedButton = true so the
  // dashboard shows the Big Red panel the fix lives in.
  let bigRedOutcome: LaunchPipelineResult["bigRed"];
  if (bigRed) {
    onStep?.("configuring-big-red");
    try {
      const cfg = await sigma.configureBigRed(mintPubkey, {
        enabled: true,
        buybackBps: bigRed.buybackBps,
        // Lamports, as the instruction's `target_sol: u64` is (0 = MANUAL).
        targetSol: bigRedTargetLamports,
      });
      bigRedOutcome = { signature: cfg.signature };
    } catch (e) {
      bigRedOutcome =
        e instanceof TxError
          ? { error: e.message, code: e.code }
          : { error: (e as Error).message, code: "UNKNOWN" };
    }
  }

  // ── Step 3c: the referral partner — set_launch_referral (spec §1.6) ──
  // A THIRD transaction, in the same post-launch slot as configure_big_red and
  // alongside it when both apply: they are not alternatives, they are two
  // parts of the same creator leg (the partner's 10 bps comes off the top, and
  // what remains follows the destination — the Big Red vault here).
  // Creator-signed, after the launch, because `has_one = creator` needs a
  // Market that exists.
  //
  // NOT thrown on failure, by the same rule as `firstBuy` and `bigRed`: the
  // coin is on chain and the creator's rent has moved, so a throw here would
  // report a failed launch that succeeded and invite a retry that cannot
  // re-create an `init`ed mint. The honest consequence of a failure is narrow
  // and benign — the launch trades with no partner and the creator receives
  // the whole 0.50% leg — and `set_launch_referral` carries NO lifecycle gate
  // precisely so it can be re-sent later.
  //
  // ⚠️ THE METADATA WRITE BELOW STILL SENDS `referralWallet`. The route
  // re-runs the badge check and persists it, which is right even when this
  // transaction failed: the row is what the creator asked for and what a
  // re-send will make true, and the chain's LaunchReferralSet event is the
  // other half an indexer can reconcile against (the event exists for exactly
  // this two-writer window). A row with no wallet would instead lose the
  // creator's choice entirely.
  let referralOutcome: LaunchPipelineResult["referral"];
  if (referralWallet) {
    onStep?.("setting-referral");
    try {
      const set = await sigma.setLaunchReferral(mintPubkey, referralWallet);
      referralOutcome = { signature: set.signature };
    } catch (e) {
      referralOutcome =
        e instanceof TxError
          ? { error: e.message, code: e.code }
          : { error: (e as Error).message, code: "UNKNOWN" };
    }
  }

  // ── Step 4: metadata write, AFTER the chain confirmed ─────
  // CHAIN-FIRST (founder 2026-08-30). This POST used to run BEFORE the
  // signature, which meant a closed wallet prompt left a PENDING TokenLaunch
  // and a Community row with no mint on chain — publicly listed, with no
  // compensating delete anywhere in src/, forever.
  //
  // The signature rides along so the route can VERIFY the launch on chain and
  // write the row straight to LIVE. Templates: /api/predictions/escrow/markets
  // re-reads the Market PDA before persisting, and /api/dex/boosts reads the
  // payment off chain and prices it server-side.
  //
  // The failure direction is better but NOT self-healing, and the earlier
  // version of this comment overstated it. scripts/sigma-indexer.ts does write
  // a row from MarketCreated — but a PLACEHOLDER one (name "Token xxxxxxxx",
  // ticker "TOKEN", no createdById, no whitelist entries, whitelistBondingCurve
  // left false) and that script is a hand-run sidecar in none of vercel.json's
  // crons. So a lost metadata POST loses the name, art, links AND — for a
  // whitelist presale — the leaf set every buyer's proof is built from.
  // Hence the retry below, and hence the banner says to contact support rather
  // than claiming the details arrive on their own.
  //
  // RETRIED, following the in-repo template (src/lib/escrow/mirrorBet.ts:74-105,
  // which retries 3× with backoff after ITS on-chain leg lands). The stakes are
  // higher here than a missing display row: for a WHITELIST presale the
  // LaunchWhitelistEntry rows are written by this POST, and
  // /api/launchpad/whitelist/proof builds every buyer's proof from them. Lose
  // this write and the market has a whitelist_root on chain that nobody can
  // produce a proof against — an unbuyable launch, not merely an unlabelled one.
  let metadataFailed: string | null = null;
  // The one 200 body the loop ever consumes (it breaks on the first ok), so
  // this is the route's verdict on the campaign registration, or null.
  let marketing: MarketingRegistration | null = null;
  const META_ATTEMPTS = 3;
  const META_BACKOFF_MS = 1200;
  for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, META_BACKOFF_MS * attempt));
    }
    try {
      onStep?.("writing-metadata");
      marketing = await postMetadataOnce();
      metadataFailed = null;
      break;
    } catch (e) {
      metadataFailed =
        e instanceof PipelineError ? e.message : (e as Error).message;
      // Stop early only on rejections that a retry cannot change. This used to
      // test `code.startsWith("HTTP_4")`, which never matched: postMetadata
      // sets code to `body?.error ?? HTTP_${status}` and every 4xx this route
      // emits carries a semantic error string, so the HTTP_ form only appears
      // for a non-JSON body. The break was dead and every deterministic
      // rejection burned all three attempts.
      //
      // Listed explicitly rather than by status class.
      //
      // CREATE_TX_UNVERIFIED IS terminal now. It was excluded on the grounds
      // that the commonest cause was the node not seeing the signature yet —
      // but that case is no longer reported as a rejection at all: the
      // verifier returns RPC_ERROR:NOT_VISIBLE_YET and the route takes its
      // soft 200/PENDING path. Every remaining producer is deterministic
      // (BAD_MINT, TX_FAILED, MINT_DID_NOT_SIGN, PROGRAM_NOT_INVOKED,
      // WRONG_SIGNER, …), so retrying only burns backoff and rate-limit slots.
      const TERMINAL = new Set([
        "UNAUTHORIZED",
        "BAD_JSON",
        "VALIDATION_FAILED",
        "LAUNCH_LIVE",
        "MINT_CLAIMED_BY_OTHER",
        "MINT_NOT_CLAIMED",
        "CREATE_TX_UNVERIFIED",
      ]);
      if (e instanceof PipelineError && TERMINAL.has(e.code)) break;
    }
  }

  async function postMetadataOnce(): Promise<MarketingRegistration | null> {
    return postMetadata({
      mint: mintPubkey.toBase58(),
      kind: input.kind,
      name: input.name,
      ticker: input.ticker,
      tagline: input.tagline,
      description: input.description,
      imageUrl,
      imageMediaType,
      bannerUrl,
      bannerMediaType,
      twitterUrl: input.socials.twitter,
      telegramUrl: input.socials.telegram,
      websiteUrl: input.socials.website,
      degenMode: input.degenMode,
      features: input.features,
      goldHourUtc: isGold ? input.goldHourUtc : undefined,
      bigRed,
      quoteAssetKey: input.quoteAssetKey,
      // Sent whether or not the set transaction above landed — see the note
      // there. The route re-runs the badge check before it persists this.
      referralWallet,
      whitelist: input.whitelist,
      agent: input.agent,
      communityMinHoldRaw: input.communityMinHoldRaw,
      launchTimerHours: input.launchTimerHours,
      marketingAllocationBps: input.marketingAllocationBps,
      // The open time AS THE CHAIN STAMPED IT. The route prefers this over its
      // own `Date.now() + hours` derivation — see /api/launchpad/metadata.
      tradingStartsAt: result.tradingStartsAt ?? undefined,
      createTxSig: result.signature,
      whitelistWallets,
      whitelistRoot: whitelistRoot ? toHex(whitelistRoot) : null,
    });
  }
  // A surviving failure is deliberately NOT rethrown: the coin is on chain and
  // the user's money has moved. Throwing would report a failed launch that
  // actually succeeded, and the retry it invites cannot re-create an `init`ed
  // mint. It is surfaced as `metadataFailed` instead.

  onStep?.("complete");
  return {
    mint: result.mint,
    signature: result.signature,
    imageUrl,
    bannerUrl,
    metadataFailed,
    marketing,
    ...(result.firstBuy ? { firstBuy: result.firstBuy } : {}),
    ...(bigRedOutcome ? { bigRed: bigRedOutcome } : {}),
    ...(referralOutcome ? { referral: referralOutcome } : {}),
  };
}

/* ── Step implementations ────────────────────────────────────── */

async function claimGrindedMint(): Promise<{
  publicKey: string;
  secretKey: string;
}> {
  let res: Response;
  try {
    res = await fetch("/api/mint/grinded", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "NETWORK",
      message: `Network error claiming mint: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step: "claiming-mint",
      code: body?.error ?? `HTTP_${res.status}`,
      message:
        body?.message ??
        `Mint pool returned ${res.status} ${res.statusText}`,
    });
  }
  const body = (await res.json()) as {
    publicKey?: string;
    secretKey?: string;
  };
  if (!body.publicKey || !body.secretKey) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "BAD_RESPONSE",
      message: "Mint pool response missing publicKey or secretKey.",
    });
  }
  return { publicKey: body.publicKey, secretKey: body.secretKey };
}

async function uploadMedia(
  file: File,
  step: "uploading-image" | "uploading-banner"
): Promise<{ url: string; mediaType: LaunchMediaType }> {
  const what = step === "uploading-banner" ? "banner" : "image";
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch("/api/launchpad/upload", {
      method: "POST",
      body: form,
    });
  } catch (e) {
    throw new PipelineError({
      step,
      code: "NETWORK",
      message: `Network error uploading ${what}: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step,
      code: body?.code ?? `HTTP_${res.status}`,
      message: body?.error ?? `${what} upload failed: ${res.statusText}`,
    });
  }
  const body = (await res.json()) as {
    publicUrl?: string;
    kind?: LaunchMediaType;
  };
  if (!body.publicUrl) {
    throw new PipelineError({
      step,
      code: "BAD_RESPONSE",
      message: `${what} upload response missing publicUrl.`,
    });
  }
  return { url: body.publicUrl, mediaType: body.kind ?? "image" };
}

interface MetadataPayload {
  /** The confirmed create_launch signature. Present on the chain-first path;
   *  the route verifies it on chain and writes the row LIVE instead of
   *  PENDING. Omitted → the route keeps its original PENDING behaviour. */
  createTxSig?: string;
  /** Resolved leaf set for a whitelist presale — frozen with the root. */
  whitelistWallets?: { handle: string; wallet: string }[];
  /** Hex of the 32-byte root actually signed into create_launch. */
  whitelistRoot?: string | null;
  mint: string;
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  name: string;
  ticker: string;
  tagline: string;
  description: string;
  imageUrl: string | null;
  imageMediaType: LaunchMediaType | null;
  bannerUrl: string | null;
  bannerMediaType: LaunchMediaType | null;
  twitterUrl?: string;
  telegramUrl?: string;
  websiteUrl?: string;
  degenMode: boolean;
  features: LaunchFeatureFlags;
  goldHourUtc?: number;
  bigRed?: BigRedConfig;
  quoteAssetKey?: string;
  /** The referral partner (spec §1.6). The route re-runs the badge check and
   *  refuses the whole write if it fails, so this is never persisted on the
   *  form's word alone. */
  referralWallet?: string;
  whitelist?: WhitelistConfig;
  agent?: AgentPersonaConfig;
  communityMinHoldRaw?: string;
  launchTimerHours?: number;
  marketingAllocationBps?: number;
  /** `Market.trading_starts_at`, unix seconds, as the PROGRAM stamped it.
   *  Omitted when the read-back failed, which the route must treat as unknown
   *  rather than re-derive from `launchTimerHours`. */
  tradingStartsAt?: number;
}

/** The EXACT wire shape POST /api/launchpad/metadata reads.
 *
 *  Every key is REQUIRED here (optionality is expressed with `| undefined`)
 *  so the body literal below must mention all of them. That is the point:
 *  three fields were once added to MetadataPayload and to the call site but
 *  not to the literal, and they were silently dropped — a literal with fewer
 *  keys than its typed parameter is still assignable, so tsc said nothing.
 *  With this type annotated on the literal, omitting a field is a build error. */
interface MetadataWire {
  mint: string;
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  name: string;
  ticker: string;
  tagline: string;
  description: string | undefined;
  imageUrl: string | undefined;
  imageMediaType: LaunchMediaType | undefined;
  bannerUrl: string | undefined;
  bannerMediaType: LaunchMediaType | undefined;
  twitterUrl: string | undefined;
  telegramUrl: string | undefined;
  websiteUrl: string | undefined;
  degenMode: boolean | undefined;
  tokenizedAgent: boolean | undefined;
  /** The D1 destination, as three flags of which exactly one is true. The
   *  legacy `goldenHour` column is read-only now and is not sent: a new
   *  launch's hour lives in `goldHourUtc` under `gold` (spec §5). */
  cashback: boolean | undefined;
  gold: boolean | undefined;
  goldHourUtc: number | undefined;
  pairUsdc: boolean | undefined;
  bigRedButton: boolean | undefined;
  bigRedMode: string | undefined;
  bigRedTargetMcapUsd: number | undefined;
  /** 2000–8000 when Big Red is the destination — the split configure_big_red
   *  was sent; the dashboard reads the chain, this is the row's copy. */
  bigRedBuybackBps: number | undefined;
  /** The Pairing step's registry key, so the stock badge has data (D6). */
  quoteAssetKey: string | undefined;
  /** The referral partner's wallet (§1.6), re-checked by the route. */
  referralWallet: string | undefined;
  whitelistBondingCurve: boolean | undefined;
  whitelistHandles: string[] | undefined;
  customGraduationAt: string | undefined;
  agentName: string | undefined;
  agentPersonality: string | undefined;
  agentSkills: string | undefined;
  agentRevenueSharePct: number | undefined;
  communityMinHoldRaw: string | undefined;
  launchTimerHours: number | undefined;
  marketingAllocationBps: number | undefined;
  /** `Market.trading_starts_at`, unix seconds, as the program stamped it. */
  tradingStartsAt: number | undefined;
  createTxSig: string | undefined;
  whitelistWallets: { handle: string; wallet: string }[] | undefined;
  whitelistRoot: string | undefined;
}

/** Resolves to the route's `marketing` verdict on success (null when the 200
 *  body carried none — e.g. the update path), throws on any non-2xx. */
async function postMetadata(payload: MetadataPayload): Promise<MarketingRegistration | null> {
  const wire: MetadataWire = {
        mint: payload.mint,
        kind: payload.kind,
        name: payload.name,
        ticker: payload.ticker,
        tagline: payload.tagline,
        description: payload.description || undefined,
        imageUrl: payload.imageUrl ?? undefined,
        imageMediaType: payload.imageMediaType ?? undefined,
        bannerUrl: payload.bannerUrl ?? undefined,
        bannerMediaType: payload.bannerMediaType ?? undefined,
        twitterUrl: payload.twitterUrl,
        telegramUrl: payload.telegramUrl,
        websiteUrl: payload.websiteUrl,
        degenMode: payload.degenMode,
        tokenizedAgent: payload.features.tokenizedAgent,
        cashback: payload.features.cashback,
        gold: payload.features.gold,
        goldHourUtc: payload.goldHourUtc,
        pairUsdc: payload.features.pairUsdc,
        bigRedButton: payload.features.bigRedButton,
        bigRedMode: payload.bigRed?.mode,
        bigRedTargetMcapUsd: payload.bigRed?.targetMcapUsd ?? undefined,
        bigRedBuybackBps: payload.bigRed?.buybackBps,
        quoteAssetKey: payload.quoteAssetKey,
        referralWallet: payload.referralWallet,
        whitelistBondingCurve: payload.features.whitelistBondingCurve,
        whitelistHandles: payload.whitelist?.handles,
        customGraduationAt: payload.whitelist?.customGraduationAt ?? undefined,
        agentName: payload.agent?.name,
        agentPersonality: payload.agent?.personality,
        agentSkills: payload.agent?.skills,
        agentRevenueSharePct: payload.agent?.revenueSharePct,
        communityMinHoldRaw: payload.communityMinHoldRaw,
        launchTimerHours: payload.launchTimerHours,
        marketingAllocationBps: payload.marketingAllocationBps,
        // ⚠️ AND THIS IS THE THIRD SITE THE NOTE BELOW IS ABOUT. `tradingStartsAt`
        // is declared on MetadataPayload and passed by the caller; without it
        // named HERE the fetch would drop it and the route would fall back to
        // its own Date.now() derivation — the exact hole this closes, reopened
        // by omission rather than by a decision.
        tradingStartsAt: payload.tradingStartsAt,
        // THESE WERE MISSING. MetadataPayload declared createTxSig /
        // whitelistWallets / whitelistRoot and the call site passed all three,
        // but this literal enumerates the body field by field and did not
        // include them — so they were dropped before the fetch and the route
        // never saw a signature. tsc cannot catch it: a literal with FEWER
        // keys than the typed parameter is still assignable.
        //
        // The effect was that chain-first verification silently did nothing
        // (chainVerified always false → every row still PENDING) and the
        // frozen whitelist set was never persisted. Adding a field to the type
        // and the caller is not enough here; this serializer is the third site.
    createTxSig: payload.createTxSig,
    whitelistWallets: payload.whitelistWallets,
    whitelistRoot: payload.whitelistRoot ?? undefined,
  };

  let res: Response;
  try {
    res = await fetch("/api/launchpad/metadata", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(wire),
    });
  } catch (e) {
    throw new PipelineError({
      step: "writing-metadata",
      code: "NETWORK",
      message: `Network error writing metadata: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step: "writing-metadata",
      code: body?.error ?? `HTTP_${res.status}`,
      message:
        body?.message ??
        (body?.issues
          ? `Validation failed: ${body.issues.join("; ")}`
          : `Metadata write failed: ${res.statusText}`),
    });
  }
  // The 200 body is read for ONE field. An unparseable body is not a failed
  // write — the row landed — so it degrades to "unknown", never to a throw.
  const ok = await safeJson(res);
  const m = ok?.marketing;
  return m && typeof m.registered === "boolean"
    ? { registered: m.registered, ...(typeof m.reason === "string" ? { reason: m.reason } : {}) }
    : null;
}

/* ── Errors + helpers ────────────────────────────────────────── */

/** @handles → wallets, via the server (a client cannot read other users'
 *  addresses). Used only on the whitelist presale path. */
async function resolveWhitelistWallets(handles: string[]): Promise<{
  wallets: { handle: string; wallet: string }[];
  unresolved: { handle: string; reason: string }[];
}> {
  let res: Response;
  try {
    res = await fetch("/api/launchpad/whitelist/resolve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handles }),
    });
  } catch (e) {
    throw new PipelineError({
      step: "building-whitelist",
      code: "NETWORK",
      message: `Network error resolving the whitelist: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step: "building-whitelist",
      code: body?.error ?? `HTTP_${res.status}`,
      message: "Couldn't resolve the whitelist handles.",
    });
  }
  return (await res.json()) as {
    wallets: { handle: string; wallet: string }[];
    unresolved: { handle: string; reason: string }[];
  };
}

export class PipelineError extends Error {
  step: LaunchPipelineStep;
  code: string;
  signature?: string;
  constructor(opts: {
    step: LaunchPipelineStep;
    code: string;
    message: string;
    signature?: string;
  }) {
    super(opts.message);
    this.name = "PipelineError";
    this.step = opts.step;
    this.code = opts.code;
    this.signature = opts.signature;
  }
}

/** Optional shape that every error response from our launchpad APIs
 *  is allowed to use. Every field is optional because the route may
 *  return a partial body (e.g. just { error: "POOL_EMPTY" } with no
 *  message, or { issues: [...] } with no code). */
interface ApiErrorBody {
  error?: string;
  message?: string;
  code?: string;
  issues?: string[];
  /** Present on the metadata route's 200 (spec §8.7); read by postMetadata. */
  marketing?: { registered?: unknown; reason?: unknown } | null;
}

async function safeJson(res: Response): Promise<ApiErrorBody | null> {
  try {
    return (await res.json()) as ApiErrorBody;
  } catch {
    return null;
  }
}

function base64ToBytes(b64: string): Uint8Array {
  // atob is available in modern browsers and Node ≥16. We avoid
  // Buffer because the pipeline runs in the browser.
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ── User-facing step labels ─────────────────────────────────── */

export function describeStep(step: LaunchPipelineStep): string {
  switch (step) {
    case "claiming-mint":
      return "Reserving sigma mint…";
    case "uploading-image":
      return "Uploading token graphic…";
    case "uploading-banner":
      return "Uploading banner…";
    case "writing-metadata":
      return "Saving metadata…";
    case "building-whitelist":
      return "Building the allowlist…";
    case "signing-tx":
      return "Sign the on-chain create transaction…";
    case "configuring-big-red":
      return "Sign the Big Red configuration…";
    case "setting-referral":
      return "Sign the team wallet…";
    case "complete":
      return "Launch confirmed on-chain.";
  }
}
