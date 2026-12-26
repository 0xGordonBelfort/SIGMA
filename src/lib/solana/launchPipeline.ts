// launchPipeline — orchestrates the full Fair Launch creation flow:
//
//   1. Claim a pre-grinded sigma-suffix mint from /api/mint/grinded
//   2. Upload the token graphic to S3 via /api/launchpad/upload
//   3. Call useSigma.createSplitLaunch(mint, …) to sign + send the ONE
//      on-chain transaction (create_launch_split_v3, plus the creator's
//      first buy in the same transaction when one was asked)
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

import { Keypair, PublicKey } from "@solana/web3.js";
import type { UseSigmaApi } from "./useSigma";
import { TxError } from "./useSigma";
import { buildWhitelistRoot, toHex } from "@/lib/launchpad/merkleWhitelist";
import { readSolUsdSync } from "@/lib/launchpad/useSolUsd";
import { bigRedTargetLamportsForMcap } from "@/lib/launchpad/bigRed";
import { largeTierLineUsd } from "@/lib/solana/dexPoolDecode";
import { BIG_RED_BUYBACK_BPS_MAX, BIG_RED_BUYBACK_BPS_MIN } from "./programs";
// The split's ONE input rule (docs/fee-split-pivot-2026-10-11.md §6.7) — the
// form, this pipeline, the builder and both write routes all call it, so a
// refusal here is the refusal the chain would make, before a mint is consumed.
import {
  NO_GOLD_HOUR,
  isPairMarket,
  validateLaunchSplit,
  type LaunchContractPick,
  type LaunchSplitInput,
  type MarketingInput,
  type MarketingMode,
  type MarketingSlice,
} from "./launchSplit";
// Zero Capital (docs/zero-capital-launch-2026-11-06.md §8): the grant figure
// the record route persists, and the "is the program here?" gate.
import {
  GRANT_BASE_UNITS,
  ZEROCAP_NOT_CONFIGURED_CODE,
  ZEROCAP_NOT_CONFIGURED_MESSAGE,
  isZerocapProgramConfiguredRaw,
} from "@/lib/zerocap/constants";
import { normalizeHashtag } from "@/lib/marketing/hashtag";
// The after-create curated publish's guard lives with the curated plan
// (isomorphic, so verify-marketing executes it without React).
import { curatedPublishSkip } from "@/lib/marketing/client/curated";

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
   *  confirmed and before the metadata write (spec §1.3). The team wallet
   *  needs no second transaction any more — it rides in the create (pivot). */
  | "configuring-big-red"
  /** Pre-launch marketing, before any signature: is the ticker (and, for
   *  Open / Whitelist, the hashtag) free to register? (2026-10-17) */
  | "checking-marketing"
  /** Founder-curated only: publish_curated_snapshot, after the metadata write. */
  | "publishing-slices"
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
  /** ALREADY-UPLOADED media, for a surface that uploaded as the creator
   *  dropped the file (the /create console's ImageDropzone posts to
   *  /api/upload/*, the same S3 bucket /api/launchpad/upload writes to).
   *  Read only when the matching File above is null; a File always wins.
   *  Still images only — the dropzone accepts nothing else, so the metadata
   *  row is stamped "image". */
  imageUrl?: string | null;
  bannerUrl?: string | null;
  socials: {
    twitter?: string;
    telegram?: string;
    website?: string;
  };
  /** The creator's first buy in SOL, from the Create modal — 0 to skip.
   *  FAIR_LAUNCH only (presales send 0). Sent by createSplitLaunch as the
   *  transaction right after the create, creator-signed, so it pays the 1.3%
   *  trade fee and no snipe fee. */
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
  /** Creator feature toggles from the Create New Coin cue cards, persisted
   *  on the metadata row. The old destination radio (the retired kind / gold /
   *  bigRedButton) is gone with the fee-split pivot: every launch divides its
   *  creator leg through `split` below, and Big Red is `bigRed`'s presence. */
  features: LaunchFeatureFlags;
  /** THE SPLIT (pivot §6.2): whole bps summing to 50 — team / dev / holders.
   *  Sent on chain in create_launch_split, locked, and persisted as
   *  teamBps / devBps / holdersBps. */
  split: LaunchSplitInput;
  /** The team wallet (the referral system became this, F5), already passed
   *  by the form's live check. REQUIRED when split.teamBps > 0; null
   *  otherwise. Sent in the create (no second transaction) and persisted as
   *  `referralWallet`, which the route RE-CHECKS (D9) before persisting. */
  teamWallet: string | null;
  /** The Golden Hour, UTC 0–23, in which the HOLDERS share is waived (O4).
   *  Consulted only when split.holdersBps > 0; NO_GOLD_HOUR is sent otherwise. */
  hourUtc: number;
  /** Pre-launch marketing (marketing-pivot P1–P4 and the founder's three
   *  modes, 2026-10-17), or null for none: whole percents as bps (100..2000),
   *  the creator's window (24 h..21 d), the mode, the hashtag (Open /
   *  Whitelist) or the slices (Founder-curated). Rides the SAME create as two
   *  optional accounts — v2 with marketing_mode 1 when curated. */
  marketing: MarketingInput | null;
  /** The community chat (founder 2026-10-17: "the backend chat is a separate
   *  toggle, default on, with opt-out"). Persisted as Community.chatEnabled. */
  chatEnabled?: boolean;
  /** False only for "No gate" — the true ungated state; persisted as
   *  Community.gated beside `communityMinHoldRaw`. */
  gated?: boolean;
  /** Big Red config — present when the creator ARMED Big Red at creation.
   *  Sent to configure_big_red right after the launch and persisted so the
   *  dashboard and the keeper can read it back. Needs split.devBps > 0 (O3). */
  bigRed?: BigRedConfig;
  /** The step-1 contract pick, for ROUTING: "zerocap" sends
   *  create_launch_zerocap (useSigma.createZerocapLaunch — the split create
   *  plus the creator's 3%-of-final-supply grant, no opening buy); anything else, or
   *  undefined (a fixed presale has no pick), sends the split create. Big Red
   *  stays `bigRed`'s presence — the two are never both set. */
  contractPick?: LaunchContractPick;
  /** The Pairing step's selection — a `quoteAssets.ts` registry key,
   *  persisted so the stock badge has data (spec §5, D6). The create
   *  instruction takes no quote mint today, so this is a record of the
   *  choice, not an on-chain argument. */
  quoteAssetKey?: string;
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
  /** Launch timer in hours (0–24). >0 → the create carries delay_seconds and
   *  the program enforces it — every buy, sell, buy_v2 and sell_v2 refuses with TradingNotOpen before Market.trading_starts_at (programs/sigma-launchpad/src/lib.rs); the server also stamps launchOpensAt for the surfaces'
   *  countdown. 0/undefined = opens immediately. */
  launchTimerHours?: number;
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
  pairUsdc: boolean;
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
  /** Buyback / liquidity split, BIG_RED_BUYBACK_BPS_MIN..MAX. Written on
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
  /** When `firstBuySol > 0`: the creator's first buy, which since t35u rides
   *  the SAME transaction as the create (create_launch_split_v3 + buy),
   *  so it carries the create's signature. It has no failure arm — a failed
   *  buy reverts the launch, which throws like any failed create. */
  firstBuy?: { signature: string };
  /** Big Red only: the configure_big_red SECOND transaction's outcome — its
   *  signature, or the error it failed with. The launch above it landed
   *  either way, so this is reported, never thrown. On failure the vault is not yet armed and nothing accrues to it
   *  until the creator configures it from the dashboard; the form says so. */
  bigRed?: { signature: string } | { error: string; code: string };
  /** Founder-curated only: publish_curated_snapshot's outcome after the
   *  metadata write — its signature (and whether the record POST landed), or
   *  the error it failed with. Same contract as `bigRed`: the coin and its
   *  allocation exist either way and nothing is thrown. On failure the slices
   *  are not on chain yet — "Publish slices" on the dashboard is the fix, and
   *  the window is the deadline (an allocation never published burns). The
   *  publish is also SKIPPED — nothing signed, reported the same way — unless
   *  the metadata route saved every slice (`curatedPublishSkip`: codes
   *  CURATED_SLICES_NOT_ALL_SAVED, CURATED_NOT_REGISTERED,
   *  CURATED_REGISTRATION_UNKNOWN). */
  curatedPublish?: { signature: string; recorded: boolean } | { error: string; code: string };
}

// `isPairMarket` lives in ./launchSplit (isomorphic) — re-exported for the form.
export { isPairMarket };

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

  // ── THE SPLIT, the hour, the pair and the marketing bolt-on: refuse what
  //    the chain would refuse, BEFORE a grinded mint is consumed ──
  // One rule (validateLaunchSplit), the same one the form ran live and the
  // metadata route runs again before persisting: team + dev + holders must
  // equal 50 (SPLIT_SUM); a team share needs a wallet that is not the
  // creator's, and a wallet needs a share (SPLIT_TEAM_WALLET_REQUIRED);
  // holders > 0 needs an hour 0–23 and holders == 0 needs none (SPLIT_HOUR);
  // a pair market cannot carry a holders share yet (SPLIT_HOLDERS_ON_PAIR,
  // O6); a fixed-raise presale has nothing to reflect (SPLIT_PRESALE_FIXED);
  // the marketing allocation is whole percents 1–20 (MARKETING_BPS) over a
  // window of 24 h–21 d (MARKETING_WINDOW), in a mode on the roster
  // (MARKETING_MODE), with a hashtag X recognises for Open / Whitelist
  // (MARKETING_HASHTAG) or valid slices for Founder-curated
  // (MARKETING_SLICES). Checked here, ahead of step 1,
  // because claiming a mint from the pool is not free to undo and the wallet
  // prompt would otherwise be the first place the creator learns of it. The
  // Gold program's "not configured on this cluster" refusal lives in
  // useSigma.createSplitLaunch, which owns that program id.
  // The creator's first buy (the Create modal's amount; 0 = Skip). Refused
  // here rather than rounded: a NaN or negative amount would otherwise reach
  // the wallet prompt as a 0-lamport buy or a BigInt throw.
  if (!Number.isFinite(input.firstBuySol) || input.firstBuySol < 0) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "FIRST_BUY_INVALID",
      message: "The first-buy amount must be 0 (skip) or a positive SOL amount.",
    });
  }
  // Big Red MUTES the team share (founder 2026-11-15): the form folds it into
  // the dev and clears the wallet, and this is the same fold for any caller
  // that is not the form — nothing signs a Big Red launch with team above 0.
  // The wallet goes with the share (validateLaunchSplit refuses one without
  // the other). Client-side by design: the split locks at create and Big Red
  // arms after, so a program rule would break the team markets already live.
  // Folded only when the team share is a whole number of bps: anything else
  // is left as given, for validateLaunchSplit below to refuse.
  const split =
    input.bigRed && Number.isInteger(input.split.teamBps) && input.split.teamBps >= 0
    ? { ...input.split, teamBps: 0, devBps: input.split.devBps + input.split.teamBps }
    : input.split;
  const teamWallet = input.bigRed ? null : input.teamWallet?.trim() || null;
  const marketing = input.marketing && input.marketing.bps > 0 ? input.marketing : null;
  const hourUtc = split.holdersBps > 0 ? input.hourUtc : NO_GOLD_HOUR;
  const pairMarket = isPairMarket(input.quoteAssetKey);
  const presaleFixed = input.kind === "PUMP_MAX" && !input.whitelist?.handles?.length;
  const refusal = validateLaunchSplit({
    chain: "solana",
    split,
    teamWallet,
    creatorWallet: sigma.walletAddress,
    hourUtc,
    pairMarket,
    presaleFixed,
    // The input as given (not the bps-filtered copy): a Founder-curated
    // request with no allocation must be refused (MARKETING_MODE), never read
    // as "marketing off".
    marketing: input.marketing,
  });
  if (refusal) {
    throw new PipelineError({ step: "claiming-mint", code: refusal.code, message: refusal.message });
  }
  // Founder-curated: every slice wallet must DECODE before anything is signed —
  // the slices are published right after the create, and a slice the tree
  // cannot hash would leave a minted allocation nobody can claim from.
  if (marketing && marketing.mode === "CURATED") {
    for (const sl of marketing.slices ?? []) {
      try {
        new PublicKey(sl.wallet.trim());
      } catch {
        throw new PipelineError({
          step: "claiming-mint",
          code: "MARKETING_SLICES",
          message: `"${sl.wallet}" is not a Solana wallet address — resolve the @handle, or paste the address.`,
        });
      }
    }
  }

  // ── Links: refuse what the metadata route would refuse, BEFORE a mint is claimed ──
  // The route runs isValidUrl on every link and answers VALIDATION_FAILED,
  // which is terminal — but it runs in step 4, after the chain confirmed. A
  // mistyped website therefore used to leave a live, paid-for coin with no
  // name, art or links (e2e sweep 2026-11-17). Same shape rule, checked here.
  for (const [label, url] of [
    ["website", input.socials.website],
    ["X link", input.socials.twitter],
    ["Telegram link", input.socials.telegram],
  ] as const) {
    if (url && !isLaunchLinkShape(url)) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "BAD_SOCIAL_URL",
        message: `That ${label} isn't a valid link — fix it or leave it empty, then launch.`,
      });
    }
  }

  // ── Zero Capital: refuse what the hook would refuse, BEFORE a mint is claimed ──
  // The card is greyed on a cluster without the program, so reaching this is
  // a stale page or a hand-built call; and Big Red is Gold's sibling pick,
  // never Zero Capital's — the composer cannot produce both, so a payload
  // carrying both is not the composer's.
  const zerocap = input.contractPick === "zerocap";
  if (zerocap && !isZerocapProgramConfiguredRaw()) {
    throw new PipelineError({ step: "claiming-mint", code: ZEROCAP_NOT_CONFIGURED_CODE, message: ZEROCAP_NOT_CONFIGURED_MESSAGE });
  }
  if (zerocap && input.bigRed) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "CONTRACT_UNAVAILABLE",
      message: "Zero Capital and Big Red don't combine — pick one contract.",
    });
  }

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
  const bigRed = input.bigRed;
  let bigRedTargetLamports = 0n;
  if (bigRed) {
    // Big Red redirects the DEV share only (O3): with dev 0 bps the program
    // refuses configure_big_red (BigRedNothingToRedirect, 6067) — after the
    // launch landed, the wrong side of the mint. Refused here instead.
    if (split.devBps === 0) {
      throw new PipelineError({
        step: "claiming-mint",
        code: "BIG_RED_NOTHING_TO_REDIRECT",
        message:
          "Big Red redirects your dev share, and this split gives the dev 0 bps — there is nothing to redirect. " +
          "Give the dev a share, or leave Big Red off.",
      });
    }
    // The product's own bounds, checked again here because this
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
        message: "Big Red's buyback share must be between 1% and 100%.",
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
      // Past this the pool is a large one, where the program never lets the
      // automatic fire through: the target would be stored and never reached.
      const line = largeTierLineUsd(solUsd);
      if (usd > line) {
        throw new PipelineError({
          step: "claiming-mint",
          code: "BIG_RED_TARGET_TOO_HIGH",
          message: `Big Red only fires itself under $${line / 1e6}M on Solana. Pick a lower market cap, or switch it to Manual trigger.`,
        });
      }
      const converted = bigRedTargetLamportsForMcap({
        mcapUsd: usd,
        solUsd,
        // The minted supply is the cap's denominator: a marketing launch
        // mints TOTAL_SUPPLY × bps / 10_000 more, so the same cap is fewer
        // lamports per token. 0 without an allocation.
        marketingAllocationBps: marketing?.bps ?? 0,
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

  // ── Pre-launch marketing: is the campaign registrable? BEFORE any signature ──
  // (founder's handoff, 2026-10-17: "No hashtag availability route exists yet,
  // so the composer's pre-signature check will need one"; review: the check
  // runs in EVERY mode.) The campaign row is unique by ticker and, for the
  // farmed modes, by hashtag; an allocation minted for a ticker that cannot
  // register is an allocation nothing can ever pay out of (audit high #2) —
  // so it is refused here, by name, while refusing still costs nothing. The
  // metadata route re-checks on write; this is the honest early answer.
  if (marketing) {
    onStep?.("checking-marketing");
    await checkMarketingAvailability(input.ticker, marketing);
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
  } else if (input.imageUrl) {
    // Uploaded before the pipeline ran (the /create console) — nothing to send.
    imageUrl = input.imageUrl;
    imageMediaType = "image";
  }
  let bannerUrl: string | null = null;
  let bannerMediaType: LaunchMediaType | null = null;
  if (input.banner) {
    onStep?.("uploading-banner");
    const up = await uploadMedia(input.banner, "uploading-banner");
    bannerUrl = up.url;
    bannerMediaType = up.mediaType;
  } else if (input.bannerUrl) {
    bannerUrl = input.bannerUrl;
    bannerMediaType = "image";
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
    // ── THE ONE CREATE (pivot §6.2, §6.7) ──
    // create_launch_split on a fresh Token-2022 mint carrying the composite
    // sigma-gold transfer hook (authority None): the split and the team
    // wallet written in the same transaction as the mint (locked — the first
    // trade already routes by them), the Gold config + vault created by CPI
    // with the hour pinned, and the marketing allocation minted into its
    // vault when asked. Kind, root and timer map as the legacy creators did;
    // since t35u the first buy rides the SAME transaction (create_launch_
    // split_v3 + buy, v0 with the shared lookup table), so it lands
    // with the create or the whole launch fails; `result.firstBuy` carries
    // the shared signature. Every argument was validated above.
    //
    // ── OR THE ZERO CAPITAL CREATE (docs/zero-capital-launch-2026-11-06.md §8) ──
    // The same transaction with create_launch_zerocap in the launchpad slot
    // and the four Zero Capital accounts appended; the program mints the
    // 3%-of-final-supply grant into a sigma-zerocap vault for the creator. The opening buy is
    // FORCED to 0 here, whatever the form carried: "no SOL up front" is the
    // product, and the hook ignores the field anyway.
    const createArgs = {
      kind: input.kind,
      whitelistRoot: input.kind === "PUMP_MAX" ? whitelistRoot : null,
      delaySeconds,
      split,
      teamWallet,
      hourUtc,
      marketing,
      pairMarket,
    };
    result = zerocap
      ? await sigma.createZerocapLaunch(mintKeypair, { ...createArgs, firstBuySol: 0 })
      : await sigma.createSplitLaunch(mintKeypair, {
          ...createArgs,
          firstBuySol: input.kind === "FAIR_LAUNCH" ? input.firstBuySol : 0,
        });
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
  // field zero; this arms it: enabled, the creator's split, and the
  // SOL threshold (0 for MANUAL). Creator-signed, after the launch confirmed,
  // because the launch transaction is already at the packet limit on the
  // hooked paths and because configure_big_red is `has_one = creator` on a
  // Market that must exist first.
  //
  // NOT thrown on failure: the coin is on chain and the creator's rent has
  // moved. A thrown error here would report
  // a failed launch that succeeded, and the retry it invites cannot re-create
  // an `init`ed mint. The vault is simply not yet armed — configure_big_red
  // can be sent again from the dashboard — and the form says exactly that.
  // The metadata write below records Big Red (bigRedButton,
  // bigRedBuybackBps) ONLY when this step confirmed: the board, the live feed
  // and the badge read that row, and a failed arm advertised as armed at the
  // form's split was the e2e sweep's 2026-11-17 finding. The dashboard's Big
  // Red panel reads the chain and stays reachable from Manage; arming it there
  // POSTs /api/launchpad/[mint]/bigred, which syncs the row.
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

  // (The team wallet needs no step 3c any more: since the pivot it rides in
  // create_launch_split itself, locked in the same transaction as the mint.
  // set_launch_referral stays on chain for legacy markets and is not sent.)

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
  let marketingRegistration: MarketingRegistration | null = null;
  const META_ATTEMPTS = 3;
  const META_BACKOFF_MS = 1200;
  for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, META_BACKOFF_MS * attempt));
    }
    try {
      onStep?.("writing-metadata");
      marketingRegistration = await postMetadataOnce();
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
      // The split as SIGNED into create_launch_split; the route re-validates
      // the sum and the wallet rule and persists teamBps / devBps / holdersBps.
      split,
      // The team wallet, re-checked by the route (D9) before it is persisted
      // as `referralWallet`.
      teamWallet,
      // The Golden Hour only when holders have a share — persisted as
      // `goldHourUtc`, null otherwise (the chain holds NO_GOLD_HOUR).
      goldHourUtc: split.holdersBps > 0 ? hourUtc : undefined,
      // Only an ARMED Big Red is recorded (step 3b above).
      bigRed: bigRedOutcome && "signature" in bigRedOutcome ? bigRed : undefined,
      quoteAssetKey: input.quoteAssetKey,
      whitelist: input.whitelist,
      agent: input.agent,
      communityMinHoldRaw: input.communityMinHoldRaw,
      launchTimerHours: input.launchTimerHours,
      // The community controls (§3.2): the chat toggle and the gate.
      chatEnabled: input.chatEnabled,
      gated: input.gated,
      // The marketing campaign the route registers beside the row — the
      // same bps and window create_launch_split minted and stamped, the mode,
      // and the hashtag or the slices.
      marketing,
      // The open time AS THE CHAIN STAMPED IT. The route prefers this over its
      // own `Date.now() + hours` derivation — see /api/launchpad/metadata.
      tradingStartsAt: result.tradingStartsAt ?? undefined,
      createTxSig: result.signature,
      whitelistWallets,
      whitelistRoot: whitelistRoot ? toHex(whitelistRoot) : null,
      // Zero Capital: the grant the program minted, in base units as a
      // decimal string (JSON cannot carry BigInt); undefined on every other
      // launch. The route persists it as TokenLaunch.zeroCapGrant.
      zeroCapGrant: zerocap ? GRANT_BASE_UNITS.toString() : undefined,
    });
  }
  // A surviving failure is deliberately NOT rethrown: the coin is on chain and
  // the user's money has moved. Throwing would report a failed launch that
  // actually succeeded, and the retry it invites cannot re-create an `init`ed
  // mint. It is surfaced as `metadataFailed` instead.

  // ── Step 5: Founder-curated — the founder publishes its own slices ──
  // (2026-10-17, §3.4.) The create minted the allocation with no threshold;
  // nothing is claimable until the founder signs publish_curated_snapshot with
  // the slices from the composer — the tree built in this browser, never by a
  // server. Then the record POST, so the dashboard and the proof route hold
  // the leaves. NEITHER IS THROWN, by the configure_big_red rule: the coin is
  // on chain; a failed publish is reported and "Publish slices" on the
  // dashboard is the fix (the window is the deadline). A failed record is not
  // even that: the route's GET runs the same reconcile from the chain.
  //
  // ONLY OVER A SET THE SERVER SAVED WHOLE (review fix, 2026-10-17). The
  // composer's list is published only when the metadata route answered
  // `registered: true` with NO reason — every slice accepted. Any other
  // verdict means the server's slice rows are not the composer's list:
  // FOUNDER_CANNOT_PARTICIPATE dropped a slice naming one of the creator's
  // other wallets (which the program would pay — it refuses only
  // allocation.founder), and a refused or unknown registration saved none.
  // Publishing the raw list then would put payees on chain that Sigma holds
  // no rows for (the record answers CURATED_ROOT_MISMATCH, the proof route
  // NO_SNAPSHOT) and, for the dropped wallet, defeat the founder-set rule
  // on chain. So nothing is signed and the founder is sent to the slices
  // Sigma kept.
  let curatedPublish: LaunchPipelineResult["curatedPublish"];
  const curatedSkip = marketing && marketing.mode === "CURATED" ? curatedPublishSkip(marketingRegistration) : null;
  if (curatedSkip) {
    curatedPublish = curatedSkip;
  } else if (marketing && marketing.mode === "CURATED" && marketing.slices && marketing.slices.length > 0) {
    onStep?.("publishing-slices");
    try {
      const pub = await sigma.publishCuratedSnapshot(mintPubkey, marketing.slices);
      const recorded = await recordCuratedPublish(mintPubkey.toBase58(), pub.signature);
      curatedPublish = { signature: pub.signature, recorded };
    } catch (e) {
      curatedPublish =
        e instanceof TxError
          ? { error: e.message, code: e.code }
          : { error: (e as Error).message, code: "UNKNOWN" };
    }
  }

  onStep?.("complete");
  return {
    mint: result.mint,
    signature: result.signature,
    imageUrl,
    bannerUrl,
    metadataFailed,
    marketing: marketingRegistration,
    ...(result.firstBuy ? { firstBuy: result.firstBuy } : {}),
    ...(bigRedOutcome ? { bigRed: bigRedOutcome } : {}),
    ...(curatedPublish ? { curatedPublish } : {}),
  };
}

/* ── Pre-launch marketing helpers (2026-10-17) ──────────────────── */


/** The MARKETING_NOT_READY sentence — exported so the composer shows exactly
 *  this one (marketingRefusalCopy), not a paraphrase. */
export const MARKETING_NOT_READY_MESSAGE =
  "Pre-launch marketing isn't available on Sigma yet — launch with it off, or try again once it is. Nothing was signed.";

/** GET /api/marketing/hashtag/check?ticker=…[&tag=…] — `{ available: true }`
 *  or `{ available: false, code: "FORMAT" | "TAKEN" | "TICKER_TAKEN", reason }`
 *  (§3.5). The tag rides only for Open / Whitelist: a curated campaign has no
 *  hashtag, but its ticker must still be free. Refusals by name, before any
 *  signature: HASHTAG_TAKEN, TICKER_TAKEN, INVALID_HASHTAG (the server's
 *  FORMAT), MARKETING_NOT_READY (the route's 503 NOT_MIGRATED), and
 *  HASHTAG_CHECK_FAILED for anything else that is not an answer — "could not
 *  check" is never read as "free".
 *
 *  NOT_MIGRATED IS NOT "TRY AGAIN IN A MOMENT" (fix pass, 2026-10-17). Until
 *  the founder applies prisma/sql/2026-10-17-pre-launch-marketing.sql the
 *  route answers 503 { error: "NOT_MIGRATED" } on every call, so retrying
 *  fails the same way for as long as that lasts. It keeps its own code and
 *  says what is true: marketing is not available yet, the launch can go
 *  without it, nothing was signed. A 503 without that body (a database the
 *  route could not reach) stays HASHTAG_CHECK_FAILED — that one is
 *  transient. */
async function checkMarketingAvailability(ticker: string, marketing: MarketingInput): Promise<void> {
  const qs = new URLSearchParams({ ticker: ticker.trim() });
  if (marketing.mode !== "CURATED") {
    const tag = normalizeHashtag(marketing.hashtag);
    if (!tag) {
      // validateLaunchSplit refused this already; belt to its braces.
      throw new PipelineError({
        step: "checking-marketing",
        code: "INVALID_HASHTAG",
        message: "That hashtag isn't one X recognises — use letters, numbers and underscores, with at least one letter.",
      });
    }
    qs.set("tag", tag);
  }
  // A curated campaign sends no hashtag, so its creator is told about the
  // ticker alone — never about a hashtag they did not enter.
  const failed = (detail: string) =>
    new PipelineError({
      step: "checking-marketing",
      code: "HASHTAG_CHECK_FAILED",
      message: `Sigma couldn't check whether ${marketing.mode === "CURATED" ? "your ticker is" : "your ticker and hashtag are"} free (${detail}). Nothing was signed — try again in a moment.`,
    });
  let res: Response;
  try {
    res = await fetch(`/api/marketing/hashtag/check?${qs.toString()}`, { cache: "no-store" });
  } catch (e) {
    throw failed((e as Error).message);
  }
  const body = (await res.json().catch(() => null)) as
    | { available?: unknown; code?: unknown; reason?: unknown; error?: unknown }
    | null;
  if (!res.ok) {
    if (res.status === 503 && body?.error === "NOT_MIGRATED") {
      throw new PipelineError({
        step: "checking-marketing",
        code: "MARKETING_NOT_READY",
        message: MARKETING_NOT_READY_MESSAGE,
      });
    }
    throw failed(`HTTP ${res.status}`);
  }
  if (body?.available === true) return;
  if (body?.available !== false) throw failed("unexpected response");
  const reason = typeof body.reason === "string" && body.reason ? body.reason : null;
  switch (body.code) {
    case "TAKEN":
      throw new PipelineError({
        step: "checking-marketing",
        code: "HASHTAG_TAKEN",
        message: reason ?? "Another campaign already uses that hashtag — pick another one. Nothing was signed.",
      });
    case "TICKER_TAKEN":
      throw new PipelineError({
        step: "checking-marketing",
        code: "TICKER_TAKEN",
        message:
          reason ??
          "Another coin already ran a pre-launch campaign for this ticker, and a ticker can carry only one. Nothing was signed.",
      });
    case "FORMAT":
      throw new PipelineError({
        step: "checking-marketing",
        code: "INVALID_HASHTAG",
        message: reason ?? "That hashtag isn't one X recognises. Nothing was signed.",
      });
    default:
      throw failed("unexpected refusal");
  }
}

/** POST /api/launchpad/<mint>/pre-launch/curated/record — the route reads the
 *  allocation and, when its root is the tree of the approved slices, writes
 *  the snapshot rows (idempotent; 409 CURATED_ROOT_MISMATCH otherwise).
 *  Best effort: true when it answered 2xx. The route's GET runs the same
 *  reconcile, so a false here loses nothing on chain. */
async function recordCuratedPublish(mint: string, signature: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}/pre-launch/curated/record`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signature }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The metadata route's link rule (isValidUrl in
 *  src/app/api/launchpad/metadata/route.ts): parses as a URL, with a host,
 *  once a bare value is given https://. Exported so the forms can disable
 *  their submit on the same rule rather than learn it after signing.
 *
 *  STRICTER than the route on purpose: this runs in the browser, and
 *  Chromium's URL parser accepts values Node's refuses — "not a url!!"
 *  parses there with hostname "not%20a%20url!!", while the route (Node)
 *  throws and answers VALIDATION_FAILED after the coin is live. So no
 *  whitespace anywhere, and the host must be plain [A-Za-z0-9._-] (an IDN
 *  host arrives punycoded, which passes), which both parsers agree on. */
export function isLaunchLinkShape(s: string): boolean {
  if (/\s/.test(s)) return false;
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    return !!u.hostname && /^[A-Za-z0-9._-]+$/.test(u.hostname);
  } catch {
    return false;
  }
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
  split: LaunchSplitInput;
  /** The team wallet (the referral system became it). The route re-runs the
   *  badge check and refuses the whole write if it fails, so this is never
   *  persisted on the form's word alone. */
  teamWallet: string | null;
  goldHourUtc?: number;
  bigRed?: BigRedConfig;
  quoteAssetKey?: string;
  whitelist?: WhitelistConfig;
  agent?: AgentPersonaConfig;
  communityMinHoldRaw?: string;
  launchTimerHours?: number;
  chatEnabled?: boolean;
  gated?: boolean;
  marketing: MarketingInput | null;
  /** `Market.trading_starts_at`, unix seconds, as the PROGRAM stamped it.
   *  Omitted when the read-back failed, which the route must treat as unknown
   *  rather than re-derive from `launchTimerHours`. */
  tradingStartsAt?: number;
  /** Zero Capital only: the grant in base units as a decimal string
   *  ("30927835051546"). Undefined = not a Zero Capital launch. */
  zeroCapGrant?: string;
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
  /** The fee split (pivot §6.7), whole bps summing to 50 — the route validates
   *  the sum and the wallet rule again and persists all three. */
  teamBps: number;
  devBps: number;
  holdersBps: number;
  /** The Golden Hour, only when holders have a share; the legacy `goldenHour`
   *  column is read-only and is not sent. */
  goldHourUtc: number | undefined;
  pairUsdc: boolean | undefined;
  /** ARMED at creation: configure_big_red was sent as the second transaction. */
  bigRedButton: boolean | undefined;
  bigRedMode: string | undefined;
  bigRedTargetMcapUsd: number | undefined;
  /** 100–10000 when Big Red was armed — the split configure_big_red was
   *  sent; the dashboard reads the chain, this is the row's copy. */
  bigRedBuybackBps: number | undefined;
  /** The Pairing step's registry key, so the stock badge has data (D6). */
  quoteAssetKey: string | undefined;
  /** The team wallet (§1.6 / F5), re-checked by the route; persisted as
   *  `referralWallet`. */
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
  /** The marketing campaign (0 = none) and the creator's window in seconds. */
  marketingAllocationBps: number | undefined;
  marketingWindowSeconds: number | undefined;
  /** Pre-launch marketing's mode (2026-10-17) — the founder's INTENT the
   *  route writes to MarketingCampaign.mode; the chain enforces the gate. */
  marketingMode: MarketingMode | undefined;
  /** The normalised hashtag (Open / Whitelist only; undefined when curated). */
  marketingHashtag: string | undefined;
  /** Founder-curated only: the slices exactly as published (bps of supply),
   *  written by the route as APPROVED participant rows. */
  marketingSlices: MarketingSlice[] | undefined;
  /** Community.chatEnabled / Community.gated (§3.2). */
  chatEnabled: boolean | undefined;
  gated: boolean | undefined;
  /** `Market.trading_starts_at`, unix seconds, as the program stamped it. */
  tradingStartsAt: number | undefined;
  createTxSig: string | undefined;
  whitelistWallets: { handle: string; wallet: string }[] | undefined;
  whitelistRoot: string | undefined;
  /** Zero Capital's grant, base units as a decimal string; undefined on every
   *  other launch (the route reads it as "not a Zero Capital launch"). */
  zeroCapGrant: string | undefined;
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
        teamBps: payload.split.teamBps,
        devBps: payload.split.devBps,
        holdersBps: payload.split.holdersBps,
        goldHourUtc: payload.goldHourUtc,
        pairUsdc: payload.features.pairUsdc,
        bigRedButton: !!payload.bigRed,
        bigRedMode: payload.bigRed?.mode,
        bigRedTargetMcapUsd: payload.bigRed?.targetMcapUsd ?? undefined,
        bigRedBuybackBps: payload.bigRed?.buybackBps,
        quoteAssetKey: payload.quoteAssetKey,
        referralWallet: payload.teamWallet ?? undefined,
        whitelistBondingCurve: payload.features.whitelistBondingCurve,
        whitelistHandles: payload.whitelist?.handles,
        customGraduationAt: payload.whitelist?.customGraduationAt ?? undefined,
        agentName: payload.agent?.name,
        agentPersonality: payload.agent?.personality,
        agentSkills: payload.agent?.skills,
        agentRevenueSharePct: payload.agent?.revenueSharePct,
        communityMinHoldRaw: payload.communityMinHoldRaw,
        launchTimerHours: payload.launchTimerHours,
        marketingAllocationBps: payload.marketing?.bps ?? 0,
        marketingWindowSeconds: payload.marketing?.windowSeconds,
        marketingMode: payload.marketing?.mode,
        // The farmed modes' key only — a curated campaign has no hashtag, and
        // a stale tag left in the form must not register one.
        marketingHashtag:
          payload.marketing && payload.marketing.mode !== "CURATED"
            ? normalizeHashtag(payload.marketing.hashtag) ?? undefined
            : undefined,
        marketingSlices:
          payload.marketing && payload.marketing.mode === "CURATED" ? payload.marketing.slices ?? undefined : undefined,
        chatEnabled: payload.chatEnabled,
        gated: payload.gated,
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
    zeroCapGrant: payload.zeroCapGrant,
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
    case "checking-marketing":
      return "Checking the ticker and hashtag are free…";
    case "publishing-slices":
      return "Sign your founder-curated slices…";
    case "complete":
      return "Launch confirmed on-chain.";
  }
}
