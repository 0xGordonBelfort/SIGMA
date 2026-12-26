"use client";

// LaunchCreateInline — the full-page, inline "Create new coin"
// experience that replaces the old centered LaunchCreateModal.
//
// Why inline (vs modal):
//   The founder wants the Pump.fun create flow: clicking "Create"
//   takes over the middle + right columns with a spacious, premium
//   creation surface (left nav stays put). A modal capped the form
//   at a phone-width frame; this version lets the form breathe in
//   the full reading column while a live Preview rides the right
//   rail — exactly the two-pane "form left, preview right" layout
//   Pump.fun ships.
//
// How it slots into the shell:
//   • The form renders inside the launchpad page's middle column
//     (AppShell's max-w-[640px] <main>). That column IS the
//     "middle column takeover".
//   • The Preview is pushed into the xl+ right rail via
//     useRightRailOverride().setRightRail — the same mechanism the
//     launchpad grid uses for SharedLaunchRightRail. The preview
//     node bakes the live form values in as props (no shared
//     context needed) so it renders correctly even though AppShell
//     mounts it in a different subtree.
//   • LaunchpadPageLayout suppresses its own rail registration
//     while create mode is open so the two don't fight over the
//     rail slot.
//
// Kind parameterization (one component, two products):
//   FAIR_LAUNCH → green accent, "No creation fee" economics.
//   PUMP_MAX    → blue accent, a fixed-raise presale, or a whitelist-gated
//                 bonding curve once Whitelist Only Bonding Curve is on.
//
// THE FOUR STEPS (founder's directive and handoff, 2026-10-17 —
// docs/pre-launch-marketing-2026-10-17.md §1, §1a, §3.1–§3.2, §3.7). One
// mount, in the main column, in this order at every width:
//   1 Contract — the chain, then (presale) the Whitelist Only Bonding Curve
//     card that decides whether there is a curve at all, then the ONE-OF pick
//     ("picking exactly one contract — mutually exclusive, no combining"):
//     Big Red or Gold Standard, with a third option shown and never
//     selectable (CONTRACT_OPTIONS). Under the pick, its configuration: the
//     split sliders (the creator leg divided team / dev / holders, summing to
//     `creatorLegBpsFor` — 50 on Solana, 70 on Robinhood, never typed), the
//     team wallet (required iff the team has a share, O7), and either the
//     Golden Hour (Gold Standard: holders > 0) or Big Red's trigger and
//     buyback split (Big Red: holders held at 0, the dev share redirected —
//     the pick IS the arming, `bigRedButton` is derived from it). The chain
//     stays the universal split (fee-split pivot §6); the exclusivity is a
//     product-surface rule this form refuses to break (§2.1).
//   2 Coin details & media — identity, art, socials, the launch timer, the
//     community controls (Community chat, default on; the token gate with a
//     true No-gate state), then the Tokenized agent and Degen Mode, which
//     ride beside the contract rather than being one.
//   3 Pre-launch marketing — locked until a contract is picked; Solana and a
//     curve only. Toggle on, then one of three modes (Open · Whitelist ·
//     Founder-curated), the hashtag for the farmed modes or the slice table
//     for Curated, then the allocation bar and the window
//     (MarketingAllocationConfig). The founder's P2–P7 sentences stay
//     verbatim (docs/marketing-pivot-2026-10-11.md §4.1).
//   4 Liquidity pair — PairPicker; a holders share greys every non-native
//     pair (O6), with the reason, rather than being silently folded away.
//
// The xl+ right rail shows the live preview and a READ-ONLY summary of the
// four choices. It never holds a control: it is `hidden xl:block`, and a
// decision mounted there did not exist below 1280px — so every decision
// lives in a step, once.
//
// The on-chain submit path is ONE dispatch per chain: runFairLaunchPipeline
// (create_launch_split with the split, the team wallet, the hour and the
// pre-launch marketing allocation in one transaction; configure_big_red when
// Big Red is the pick; the curated slices published after the metadata write)
// on Solana, and useEvmLaunch's split create on Robinhood. The whole choice
// rides along in the onSubmit callback payload.

import { COMMUNITY_TOKEN_DECIMALS } from "@/lib/communities/format";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Briefcase,
  ChevronDown,
  Coins,
  Crown,
  Dices,
  FileText,
  Flame,
  Globe2,
  Handshake,
  Hash,
  Image as ImageIcon,
  Info,
  ListChecks,
  Loader2,
  Lock,
  Megaphone,
  MessageSquare,
  Plus,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  Twitter,
  Upload,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { useSigma } from "@/lib/solana/useSigma";
import { PairPicker } from "@/components/launchpad/PairPicker";
import { pairRowsFor, type PairRow } from "@/lib/launchpad/pairTabs";
import { availabilityForPair, HOLDERS_ON_PAIR_SENTENCE } from "@/lib/launchpad/pairAvailability";
import {
  BIG_RED_BUYBACK_BPS_MAX,
  BIG_RED_BUYBACK_BPS_MIN,
  describeStep,
  MARKETING_NOT_READY_MESSAGE,
  PipelineError,
  runFairLaunchPipeline,
  type LaunchPipelineStep,
} from "@/lib/solana/launchPipeline";
// The split's ONE input rule and its vocabulary (docs/fee-split-pivot-2026-10-11.md
// §6.7): the same `validateLaunchSplit` the pipeline, the EVM hook and both
// write routes run, so the refusal this form shows is the refusal the chain
// would make. Isomorphic and dependency-free — no web3.js rides in with it.
import {
  NO_GOLD_HOUR,
  isPairMarket,
  isValidMarketingBps,
  isValidMarketingWindow,
  MARKETING_WINDOW_DEFAULT_SECONDS,
  MARKETING_WINDOW_MAX_SECONDS,
  validateLaunchSplit,
  type LaunchContractPick,
  type LaunchSplitInput,
  type MarketingInput,
  type MarketingMode,
  type MarketingSlice,
} from "@/lib/solana/launchSplit";
// Zero Capital's figures (docs/zero-capital-launch-2026-11-06.md §3, §8) —
// the card's line, the supply line and the unlock are read from constants,
// never typed here, so the composer states the grant the chain mints —
// exactly 3% of curve + grant — and nothing else. Dependency-free, like
// launchSplit (no web3.js).
import {
  CURVE_SHARE_OF_FINAL_PCT,
  GRANT_TOKENS_DISPLAY,
  UNLOCK_MCAP_USD,
  ZEROCAP_CARD_LINE,
  ZEROCAP_NO_OPENING_BUY_COPY,
  ZEROCAP_SUPPLY_LINE,
  isZerocapProgramConfiguredRaw,
} from "@/lib/zerocap/constants";
// The ONE hashtag normaliser (the registry, the scorer and the availability
// check agree on what a tag is only because all three use this).
import { displayHashtag, HASHTAG_MAX_LENGTH, inspectHashtag } from "@/lib/marketing/hashtag";
import { CURVE_CAPABILITY_COPY } from "@/lib/evm/curveCapabilities";
import { largeTierLineUsd } from "@/lib/solana/dexPoolDecode";
import { bigRedTargetDepthUsd } from "@/lib/launchpad/bigRed";
// Every percentage on this screen is a LABEL derived from the tier table and
// the split (verify-usd-surfaces §8a: a rendered rate is derived, never typed).
// `creatorLegBpsFor` is the sliders' ceiling and the sum they must reach —
// 50 on Solana, 70 on Robinhood — and is never written as a number here.
import {
  creatorLegBpsFor,
  devFeeLabelFor,
  feeLabel,
  goldHourTradeFeeLabelFor,
  holdersFeeLabelFor,
  lpFeeLabelFor,
  platformFeeLabelFor,
  splitSumIsValid,
  teamFeeLabelFor,
  tradeFeeLabelFor,
} from "@/lib/launchpad/fees";
import { useEvmLaunch } from "@/lib/evm/useEvmLaunch";
import {
  GoldHourPicker,
  defaultGoldHourUtc,
  isGoldHourUtc,
} from "./GoldHourPicker";
import {
  DEFAULT_BONDING_MAX_DAYS,
  isValidHandle,
  normalizeHandle,
} from "@/lib/launchpad/whitelist";
import { LaunchPreview } from "./LaunchPreview";
import { FirstBuyModal } from "./FirstBuyModal";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { resolveSniperPlan } from "@/lib/launchpad/sniperMode";
import { executionFeeLamports } from "@/lib/launchpad/firstBuy";
import { ATOMIC_CREATE_BUY_COMPUTE_UNITS } from "@/lib/solana/atomicLaunch";
import { readFreshNativeUsdSync, useNativeUsd, useSolUsd } from "@/lib/launchpad/useSolUsd";
import { quoteAssetByKey, type QuoteAsset } from "@/lib/launchpad/quoteAssets";
import { evmBigRedTriggerRaw, evmQuoteUsdPrice, type EvmBigRedTrigger } from "@/lib/evm/bigRedTrigger";
import {
  MarketingAllocationConfig,
  marketingWindowLabel,
} from "@/components/marketing/MarketingAllocationConfig";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";

export interface LaunchCreateSubmitPayload {
  mint: string;
  signature: string;
  name: string;
  ticker: string;
  tagline: string;
  description: string;
  imageUrl: string | null;
  socials: {
    twitter?: string;
    telegram?: string;
    website?: string;
  };
  /** Product toggles captured from the contracts cue cards. The page
   *  receives them so per-feature logic can be built next. `degen` is
   *  "Coming soon" (disabled in the UI) so it is always false here until we
   *  re-enable it. The old one-of destination flags are gone with the
   *  fee-split pivot: `split` below is how the creator leg is divided. */
  features: {
    degen: boolean;
    tokenizedAgent: boolean;
    pairUsdc: boolean;
    whitelistBondingCurve: boolean;
  };
  /** THE SPLIT (pivot §6.7): whole bps of the creator leg to the team wallet
   *  / the dev / holders, summing to `creatorLegBpsFor(chain)`. Locked on
   *  chain in the create, no setter. */
  split: LaunchSplitInput;
  /** The team wallet — the address `split.teamBps` is paid to, which passed
   *  the badge rule live. Null when the team share is 0. */
  teamWallet: string | null;
  /** The Golden Hour (UTC 0–23) in which the HOLDERS share is waived, or
   *  NO_GOLD_HOUR (255) when the holders share is 0 (O4). */
  hourUtc: number;
  /** The step-1 contract pick (docs/pre-launch-marketing-2026-10-17.md
   *  §3.1) — null only for a fixed-raise presale, which has no curve and so no
   *  contract. Derivable from `split` + `bigRed`, and sent anyway so the page
   *  never has to re-derive what the creator picked. */
  contract: ContractPick | null;
  /** Pre-launch marketing as sent — whole percents as bps (100..2000), the
   *  window in seconds (86 400..1 814 400), the mode, the hashtag (Open /
   *  Whitelist) or the slices (Founder-curated) — or null when off. */
  marketing: MarketingInput | null;
  /** The coin's community chat (the founder's "backend chat"), default on.
   *  Off, the coin's card in the communities hub (the DEX's Creators tab)
   *  opens the coin's trading view instead. */
  chatEnabled: boolean;
  /** False only for "No gate"; true for "Any holder" and "Minimum hold". */
  gated: boolean;
  /** Big Red arming config — present only when Big Red is the pick (needs
   *  `split.devBps > 0`, O3). `targetMcapUsd` is set only in TARGET_MCAP mode
   *  (null in MANUAL); `buybackBps` is the buyback / liquidity split,
   *  100–10000. */
  bigRed?: {
    mode: "TARGET_MCAP" | "MANUAL";
    targetMcapUsd: number | null;
    buybackBps: number;
  };
  /** The Pairing step's selection — a `quoteAssets.ts` registry key. */
  quoteAssetKey: string;
  /** Whitelist-Only Bonding Curve config — present only when
   *  whitelistBondingCurve is on (Presale only). `handles` are the
   *  allowed @handles (no leading @); `customGraduationAt` is an
   *  optional earlier-than-30-day ISO graduation date (null = use the
   *  30-day cap). */
  whitelist?: {
    handles: string[];
    customGraduationAt: string | null;
  };
  /** When Degen Mode is on at creation, the ISO timestamp 24h out —
   *  the window the creator opted into. Stored so the choice + window
   *  persist; null when Degen Mode is off. Degen is currently "Coming
   *  soon" (disabled), so this stays null. */
  degenUntil: string | null;
  /** Tokenized agent block — present only when the toggle is on. */
  agent?: {
    name: string;
    personality: string;
    skills: string;
    revenueSharePct: number;
  };
}

/** One row of GET /api/launchpad/chains. */
type LaunchChainOption = {
  chain: "solana" | "robinhood";
  label: string;
  available: boolean;
  reason: string | null;
  fees: { total: string; creator: string; platform: string };
  /** Robinhood only: what the deployed curve can do right now, read from the
   *  chain by the route (src/lib/evm/curveCapabilities.ts). null when it could
   *  not be read; absent on Solana. */
  capabilities?: { paused: boolean; gold: boolean; bigRed: boolean } | null;
};

interface LaunchCreateInlineProps {
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  onClose: () => void;
  onSubmit?: (payload: LaunchCreateSubmitPayload) => Promise<void> | void;
  /** The chain to open on — /create hands a Robinhood pick across as
   *  `?create=coin&chain=robinhood` so the creator is not dropped onto a
   *  Solana form (audit F150). Defaults to Solana. */
  initialChain?: "solana" | "robinhood";
}

const TICKER_REGEX = /^[A-Z0-9]{3,6}$/;
const TAGLINE_MAX = 80;
const DESCRIPTION_MAX = 400;
const IMAGE_MAX_BYTES = 15 * 1024 * 1024;
const VIDEO_MAX_BYTES = 30 * 1024 * 1024;

// NOTE: there is no creation fee. The constant that used to live here (3 SOL)
// was rendered as a dollar figure and gated submit behind a non-refundable
// acknowledgement, while create_launch charges nothing at all — see the notice
// in the form and src/lib/pump-max.ts:18-20 ("don't reintroduce one").
const PRESALE_GRADUATION_SOL = 1000;

// Community-gate bounds: every launch mints a fixed 1B supply, so a min-hold
// is capped at 1B whole tokens. The RAW figure depends on the chain's token
// decimals — 6 on Solana (the launchpad's TOKEN_DECIMALS), 18 on Robinhood
// (an ERC-20) — and is computed in BigInt: 1B × 10^18 is far past what a
// Number holds exactly, and a rounded gate is a different gate (§3.2).
const TOTAL_SUPPLY_TOKENS = 1_000_000_000;
// Solana's figure is the one mirrored constant (verify-token-decimals pins it
// to sigma-launchpad::TOKEN_DECIMALS), never a typed 6; Robinhood's is the
// ERC-20 standard the launch token inherits (SigmaLaunchToken is an OZ ERC20,
// whose decimals() is 18).
const EVM_LAUNCH_TOKEN_DECIMALS = 18; // independent — the Robinhood ERC-20, not the Solana mint
const GATE_DECIMALS_BY_CHAIN: Record<"solana" | "robinhood", number> = {
  solana: COMMUNITY_TOKEN_DECIMALS,
  robinhood: EVM_LAUNCH_TOKEN_DECIMALS,
};
/** Whole tokens → raw base units at `decimals`, as a decimal STRING (JSON
 *  can't carry BigInt). `whole` is the digits-only input. */
function wholeTokensToRaw(whole: string, decimals: number): string {
  return (BigInt(whole) * 10n ** BigInt(decimals)).toString();
}

/** The community gate's three states (founder's handoff, 2026-10-17: "Token
 *  gating is optional with a true ungated state"). */
type GateMode = "none" | "any" | "min";

// Launch-timer choices, in hours (0 = none; 24 = hard cap).
const LAUNCH_TIMER_CHOICES = [0, 1, 3, 6, 12, 24] as const;

// Team-wallet address SHAPES, per chain (spec §1.6; the referral system IS
// the team wallet since the pivot, F5). A format test and nothing more:
// whether the wallet may be named is the server's badge rule
// (/api/launchpad/referral/check), and whether it exists is the chain's. What
// this decides is only that the address can be paid on the chain the creator
// picked — a Solana wallet on a Robinhood launch is not a refusal of the
// partner, it is the wrong address for this market.
const REFERRAL_SOLANA_SHAPE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const REFERRAL_EVM_SHAPE = /^0x[0-9a-fA-F]{40}$/;
function referralShapeMatchesChain(
  wallet: string,
  chain: "solana" | "robinhood"
): boolean {
  return chain === "robinhood"
    ? REFERRAL_EVM_SHAPE.test(wallet)
    : REFERRAL_SOLANA_SHAPE.test(wallet);
}

// Big Red's buyback / liquidity split bounds: from 1% to all of it on the chart,
// in bps, whole-percent steps — BIG_RED_BUYBACK_BPS_MIN/MAX, imported from the
// pipeline so the slider renders the same bounds configure_big_red is checked
// against. The buyback leg buys on the chart, the liquidity leg thickens the
// pool right after. The chain is configured with exactly this number
// (configure_big_red / the curve's bigRedBuybackBps), and on Robinhood it is
// immutable once set.
/** The slider opens on an even split, in PERCENT (the control's unit). */
const BIG_RED_BUYBACK_DEFAULT_PCT = "50";

/** The marketing allocation the slider opens on: 5% of supply, as bps. Inside
 *  the founder's 1–20% (MARKETING_BPS_MIN..MAX) — `isValidMarketingBps` is the
 *  gate, this is only the thumb's first position. */
const MARKETING_BPS_DEFAULT = 500;

/** One row of GET /api/users/search — the `@` picker's picklist. The route
 *  returns NO wallets on purpose (its header): the address is resolved per
 *  pick by the session-gated referral check, never listed. */
type HandlePick = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
};

/* ── THE ONE-OF CONTRACT PICK (docs/pre-launch-marketing-2026-10-17.md §3.1) ──
 * The founder, 2026-10-17: "step one is picking exactly one contract …
 * Mutually exclusive, no combining." Three are PICKABLE — Big Red, Gold
 * Standard and, since 2026-11-06, Zero Capital (docs/zero-capital-launch-
 * 2026-11-06.md §5.4: the Gold Standard create plus the creator's 3%-of-final-
 * supply grant, Solana only). The fourth has no fee split on chain yet (audit 2026-10-17
 * high #4) and is shown, never selectable, from ONE entry below — its name
 * appears nowhere else in this file (comments included), no state, payload,
 * wire or route names it, and verify-fee-invariants §4d pins exactly that
 * shape. Named contractPick / setContractPick, never a "destination"
 * (verify-indexer §5e: the creator leg is DIVIDED, not routed). */
export type ContractPick = "bigred" | "gold" | "zerocap";
// The pipeline routes on launchSplit's LaunchContractPick; the two unions must
// be the same vocabulary, and this fails to compile the day they drift.
const _contractPickParity: [ContractPick] extends [LaunchContractPick]
  ? [LaunchContractPick] extends [ContractPick]
    ? true
    : never
  : never = true;
void _contractPickParity;
type ContractOption =
  | { pick: ContractPick; name: string; line: string; selectable: true }
  | { key: string; name: string; line: string; selectable: false };
const CONTRACT_OPTIONS: readonly ContractOption[] = [
  {
    pick: "bigred",
    name: "Big Red",
    line: "Your dev share is redirected into a buyback vault that buys your coin back on the chart and deepens its pool.",
    selectable: true,
  },
  {
    pick: "gold",
    name: "Gold Standard",
    line: "A share of every trade is reflected to your holders through Gold, waived one Golden Hour a day.",
    selectable: true,
  },
  // Zero Capital — the line is built from src/lib/zerocap/constants.ts so the
  // figures it states (30,927,835 tokens, "3% of supply", $30K) are the chain's.
  { pick: "zerocap", name: "Zero Capital", line: ZEROCAP_CARD_LINE, selectable: true },
  { key: "bagwork", name: "Bagwork", line: "Coming soon — its fee split isn't live yet.", selectable: false },
];
const CONTRACT_NAME: Record<ContractPick, string> = { bigred: "Big Red", gold: "Gold Standard", zerocap: "Zero Capital" };
/** Why Zero Capital cannot be picked here, when that is a chain fact: it is
 *  Solana-only for v1 (docs/zero-capital-launch-2026-11-06.md F4 — the EVM
 *  variant waits for its own signing path), and on Solana it needs the
 *  sigma-zerocap program deployed to this cluster ("unset means the kind is
 *  unavailable", as for every program id). Never silently mapped to Gold. */
const ZEROCAP_SOLANA_ONLY_COPY = "Solana only for now.";
const ZEROCAP_NOT_DEPLOYED_COPY =
  "Zero Capital isn't deployed on this cluster yet (NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID is unset).";
/** Step 1's sentence when the chain offers no pickable contract (both
 *  Robinhood factories unbound — docs/evm-bringup-2026-10-16.md: "unset means
 *  that launch kind is unavailable"). Create stays disabled with it. */
const NO_CONTRACT_ON_ROBINHOOD = "No contract can be created on Robinhood right now — launch on Solana";

/** Pre-launch marketing's refusal codes in plain words (§3.4 / §3.5), in two
 *  tenses. BEFORE SIGNING: the pipeline's availability check stopped the
 *  launch, so nothing was minted. AFTER THE MINT: the coin and its allocation
 *  are on chain but the metadata route could not register the campaign, so
 *  nothing farms it until it is registered — and the window is the deadline,
 *  because an allocation nobody earns burns (O11). Null for any other code.
 *
 *  FOUNDER-CURATED IS ITS OWN AFTER-MINT STORY. It has no hashtag, and the
 *  pipeline signs no slices for a campaign that was not registered
 *  (curatedPublishSkip), so its copy never promises a hashtag. Since the
 *  register route accepts a curated allocation (founder §5.11, built
 *  2026-10-17 — registered CURATED with no hashtag, the slices then added and
 *  published on the dashboard), its recovery is that: register it from the
 *  dashboard, add the slices and publish before the window closes. The one
 *  refusal the dashboard cannot get past is a taken ticker — the register
 *  route checks the ticker index in every mode (§4) — so TICKER_TAKEN keeps
 *  its no-recovery sentence. */
function marketingRefusalCopy(
  code: string | undefined,
  phase: "before-signing" | "after-mint",
  curated = false
): string | null {
  const recover = curated
    ? CURATED_NOT_REGISTERED_AFTER_MINT
    : "It can still be registered under a different hashtag from your dashboard until the window closes — otherwise the allocation burns.";
  switch (code) {
    case "HASHTAG_TAKEN":
      return phase === "before-signing"
        ? "Another campaign already uses that hashtag — pick another one. Nothing was signed."
        : `Pre-launch marketing was not registered: another campaign took that hashtag first. ${recover}`;
    case "TICKER_TAKEN":
      return phase === "before-signing"
        ? "Another coin already ran a pre-launch campaign for this ticker, and a ticker can carry only one — change the ticker, or turn pre-launch marketing off. Nothing was signed."
        : curated
          ? "Pre-launch marketing was not registered: another coin already ran a campaign for this ticker, and a ticker can carry only one. Your slices were not signed and nothing can claim this allocation, so it burns when the window closes."
          : "Pre-launch marketing was not registered: another coin already ran a campaign for this ticker, and a ticker can carry only one. Nothing can farm this allocation, so it burns when the window closes.";
    case "INVALID_HASHTAG":
      return phase === "before-signing"
        ? "That hashtag isn't one X recognises — use letters, numbers and underscores, with at least one letter. Nothing was signed."
        : `Pre-launch marketing was not registered: the hashtag isn't one X recognises. ${recover}`;
    // A curated campaign sends no hashtag to the check, so its creator is
    // told about the ticker alone (fix pass, 2026-10-17).
    case "HASHTAG_CHECK_FAILED":
      return phase === "before-signing"
        ? `Sigma couldn't check whether ${curated ? "your ticker is" : "your ticker and hashtag are"} free, so nothing was signed. Try again in a moment.`
        : `Pre-launch marketing was not registered: Sigma couldn't check the ${curated ? "ticker" : "hashtag"}. ${recover}`;
    // Before signing only: the check route's 503 NOT_MIGRATED (the 2026-10-17
    // SQL not applied yet). "Try again in a moment" would be false — every
    // retry fails until the founder applies it — so the pipeline's own
    // sentence: launch without marketing, or wait until it is available.
    case "MARKETING_NOT_READY":
      return phase === "before-signing" ? MARKETING_NOT_READY_MESSAGE : null;
    // After-mint only — the metadata route registers after the mint and
    // reports a bad slice set or mode as a reason, never a 400 that would
    // leave the coin without its row (Part B, 2026-10-17).
    // Curated only, and registered: false — the dashboard registers the
    // allocation without slices, and the slices are entered there.
    case "INVALID_SLICES":
      return phase === "after-mint"
        ? `Pre-launch marketing was not registered: the slices couldn't be saved. ${CURATED_NOT_REGISTERED_AFTER_MINT}`
        : null;
    // registerMarketingCampaign's INVALID_MODE is a mode off the roster (an
    // older or hand-built body). The dashboard's registration takes the shape
    // from the allocation on chain, so it recovers either kind.
    case "INVALID_MODE":
      return phase === "after-mint"
        ? `Pre-launch marketing was not registered: Sigma didn't recognise the mode it was sent. ${
            curated
              ? CURATED_NOT_REGISTERED_AFTER_MINT
              : "It can still be registered from your dashboard until the window closes — otherwise the allocation burns."
          }`
        : null;
    // The dashboard's registration needs the same database update, so the
    // recovery waits for it — and a curated one is never sent to a hashtag.
    case "NOT_MIGRATED":
      return phase === "after-mint"
        ? curated
          ? `Pre-launch marketing was not registered: Sigma's database isn't ready for it yet, so your slices were not signed. Once it is, ${CURATED_RECOVERY}.`
          : "Pre-launch marketing was not registered: Sigma's database isn't ready for it yet. Once it is, the campaign can be registered from your dashboard until the window closes — otherwise the allocation burns."
        : null;
    default:
      return null;
  }
}

/** A founder-curated campaign that did not register, after the mint: the
 *  dashboard's registration (no hashtag), then the slices, then the publish —
 *  all before claim_end, because an allocation never published burns (O11). */
const CURATED_RECOVERY =
  "register it from your dashboard, add the slices and publish before the window closes, or the allocation burns";
const CURATED_NOT_REGISTERED_AFTER_MINT = `Your slices were not signed — ${CURATED_RECOVERY}.`;

/* ── PRE-LAUNCH MARKETING: the three modes (§3.7) ──
 * The founder's lines, then the sentence that makes each one true about what
 * the code does. "Registering" is user-facing for connecting X on Sigma; the
 * on-chain step is always called a claim (§3.3, review spec#9). */
const MARKETING_MODE_OPTIONS: readonly {
  mode: MarketingMode;
  name: string;
  line: string;
  detail: string;
}[] = [
  {
    mode: "OPEN",
    name: "Open",
    line: "Anyone tagging the hashtag can register and farm.",
    detail: "Registering means connecting X on Sigma; tagging alone does not register you.",
  },
  {
    mode: "WHITELIST",
    name: "Whitelist",
    line: "Only wallets you approve on your dashboard participate, enforced on chain.",
    detail:
      "After launch, add wallets on your dashboard and save the list on chain; nothing is paid until you do. Whitelisted wallets still earn by posting.",
  },
  {
    mode: "CURATED",
    name: "Founder-curated",
    line: "You assign specific wallets fixed slices of the percentage directly — no farming, no points, no threshold.",
    detail:
      "A direct allocation, not a campaign: no open/whitelist switch and no wallet minimum. Each slice is a share of supply you set here.",
  },
];

/** One row of the Founder-curated slice table: an @handle or a pasted wallet,
 *  and its slice as a percent of SUPPLY (the founder's "slices of the
 *  percentage"; points on chain are bps of supply, §3.3 "Curated encoding"). */
type SliceRow = { id: number; who: string; pct: string };
/** Entries per POST /api/marketing/resolve call — handles and pasted wallets
 *  together, the route's own cap. */
const RESOLVE_BATCH = 20;

/** POST /api/marketing/resolve's verdict for one handle — the server's own
 *  resolveWalletForUser rule, so the wallet shown is the wallet paid. */
type HandleResolution =
  | { status: "resolving" }
  | { status: "ok"; wallet: string }
  | { status: "refused"; reason: string }
  | { status: "error"; reason: string };
/** POST /api/marketing/resolve's verdict on one PASTED slice wallet
 *  (`wallets` → `walletResults: [{ wallet, self }]`, review fix 2026-10-17):
 *  whether it is one of the signed-in creator's own Sigma wallets. The
 *  composer compared a pasted wallet with the CONNECTED one only, so a
 *  creator's second linked wallet passed, was dropped by the metadata route
 *  (FOUNDER_CANNOT_PARTICIPATE) — and the program, which refuses only
 *  allocation.founder, would have paid it. Now it is refused beside its row,
 *  before anything is signed. */
type WalletCheck =
  | { status: "checking" }
  | { status: "ok" }
  | { status: "self" }
  | { status: "error"; reason: string };
/** "7xKX…gAsU" — enough to recognise a wallet beside its handle. */
function shortWallet(w: string): string {
  return w.length > 12 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w;
}
/** A slice input ("2", "0.5", "1.25") → bps of supply, or null. Two decimals
 *  at most: one bps is 0.01% of supply, the program's smallest slice. */
function slicePctToBps(pct: string): number | null {
  const t = pct.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$|^\.\d{1,2}$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return Number.isInteger(bps) && bps >= 1 ? bps : null;
}
/** bps of supply → "0.5%" / "2%" / "1.25%". */
function bpsPctLabel(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/** The split a launch opens on: the whole creator leg to the dev, nothing to
 *  the team wallet or holders — the shape a legacy market pays, and the one
 *  that needs no wallet and no hour. Re-derived whenever the chain changes,
 *  because the leg does (50 → 70). */
function defaultSplitFor(chain: "solana" | "robinhood"): LaunchSplitInput {
  return { teamBps: 0, devBps: creatorLegBpsFor(chain), holdersBps: 0 };
}

export function LaunchCreateInline({
  kind,
  onClose,
  onSubmit,
  initialChain = "solana",
}: LaunchCreateInlineProps) {
  const sigma = useSigma();
  // USD-first: presale fee/graduation figures are stated in dollars at
  // the live rate (the program charges SOL); withheld when the rate is
  // down — never a hardcoded conversion.
  const { price: createSolUsd } = useSolUsd();
  // Robinhood's native rate — what converts a USD Big Red target into wei on
  // a native-ETH market. Never the SOL rate (useNativeUsd's warning).
  const { price: createEthUsd } = useNativeUsd("robinhood");
  const gradTargetUsd =
    createSolUsd != null
      ? `$${Math.round(PRESALE_GRADUATION_SOL * createSolUsd).toLocaleString()}`
      : null;
  const isPresale = kind === "PUMP_MAX";

  /** Which chain this launch's curve, fees and treasury will live on.
   *
   *  Defaults to Solana: that is where every launch has been created until now,
   *  and a default that silently moved a creator's market to another chain
   *  would be the worst possible way to introduce this. */
  const [launchChain, setLaunchChain] = useState<"solana" | "robinhood">(initialChain);
  const [chainOptions, setChainOptions] = useState<LaunchChainOption[] | null>(null);
  /** Progress copy for the EVM path. Deliberately NOT `currentStep`: that is a
   *  typed union of the Solana pipeline's stages, and widening it to a free
   *  string would let any stage label typo through on both paths. */
  const [evmStep, setEvmStep] = useState<string | null>(null);
  /** A Robinhood market that is LIVE on chain but whose record POST failed:
   *  the exact body that was sent, kept so "Retry recording" re-posts it
   *  (the art is already uploaded, the market already deployed — nothing is
   *  signed or charged again). Null once recorded. */
  const [pendingEvmRecord, setPendingEvmRecord] = useState<{ token: string; txHash: string; body: string } | null>(null);
  const [retryingEvmRecord, setRetryingEvmRecord] = useState(false);
  const evmLaunch = useEvmLaunch();

  // Availability and the PER-CHAIN fee copy come from the server together.
  // Fetching only availability would leave the screen quoting Solana's 0.50%
  // creator share above a Robinhood button — the 20 bps understatement this
  // whole path exists to remove.
  useEffect(() => {
    let alive = true;
    fetch("/api/launchpad/chains", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j?.chains) setChainOptions(j.chains as LaunchChainOption[]);
      })
      .catch(() => {
        /* leave null — renders Solana-only, which is fail-closed */
      });
    return () => {
      alive = false;
    };
  }, []);

  const chainOption = useMemo(
    () => chainOptions?.find((c) => c.chain === launchChain) ?? null,
    [chainOptions, launchChain]
  );
  // If the picked chain turns out to be unavailable, fall back rather than
  // letting a submit fail at signing time.
  useEffect(() => {
    if (chainOption && !chainOption.available) setLaunchChain("solana");
  }, [chainOption]);

  // ⚠️ CHAIN-AWARE, NOT MODULE CONSTANTS. The bare PLATFORM_FEE_LABEL and its
  // siblings are the SOLANA numbers; rendering them on a screen that can pick
  // Robinhood misstates the creator's own launch — the exact defect the
  // bonding_evm tier was added to remove. Deriving them from `launchChain` is
  // what makes the tier reach the user.
  const platformFeeLabel = platformFeeLabelFor(launchChain);
  const tradeFeeLabel = tradeFeeLabelFor(launchChain);
  /** The creator leg the three sliders divide — 50 bps on Solana, 70 on
   *  Robinhood — read from the tier table, never typed. The sliders' `max`
   *  and the sum they must reach. */
  const leg = creatorLegBpsFor(launchChain);

  // Robinhood runs a different program. These options exist only in the Solana
  // launchpad, and the EVM path does not carry them — so they are DISABLED
  // rather than silently dropped at submit, which is what happened before.
  const isRobinhood = launchChain === "robinhood";

  const A = isPresale ? PRESALE_ACCENT : FAIR_ACCENT;
  const inputFocus = `focus:ring-2 ${A.ring} ${A.border}`;

  // A "curve token" has a live bonding curve generating trading fees, so
  // dividing the creator leg (the split, the hour, Big Red) makes sense. True
  // for any Fair Launch (open curve) and for a Presale only once the creator
  // turns on Whitelist — which converts the fixed presale into a gated
  // bonding-curve token. A plain fixed presale has no curve fees, so the
  // split section stays hidden there (and the program refuses a holders share
  // or a marketing allocation on a PresaleFixed market: SPLIT_PRESALE_FIXED).

  // ── Core identity ─────────────────────────────────────────────
  const [name, setName] = useState("");
  const [ticker, setTicker] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");

  // ── Media (image / GIF / video) ──────────────────────────────
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaIsVideo, setMediaIsVideo] = useState(false);
  const [isMediaDragging, setIsMediaDragging] = useState(false);

  // ── Banner (optional) ────────────────────────────────────────
  const [bannerOpen, setBannerOpen] = useState(false);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [bannerIsVideo, setBannerIsVideo] = useState(false);

  // ── Feature toggles ──────────────────────────────────────────
  // Degen Mode is currently "Coming soon" — the card renders disabled
  // so the flag stays false; the backend webhook scaffolding waits for
  // us to connect our own agent before we re-enable it.
  const DEGEN_COMING_SOON = true;
  const degen = false;
  // The Tokenized agent is "Coming soon" too: its buyback, burn and withdraw
  // are NON-EXECUTING stubs (src/lib/launchpad/agent.ts) with no custody key
  // behind the deposit address, so offering it as a live toggle launched a
  // badge for a mechanic that never runs. The card renders disabled and the
  // flag stays false until a spend path exists.
  const AGENT_COMING_SOON = true;
  // ── THE SPLIT (pivot §6.7) ────────────────────────────────────────────────
  // The creator leg is DIVIDED, not routed: three whole-bps shares — the team
  // wallet, the dev (the creator), holders through Gold — that must sum to
  // the chain's leg. Every launch divides its leg; the step-1 contract pick
  // only CONSTRAINS the division (Big Red: holders 0, dev > 0; Gold Standard:
  // holders > 0 — the effects below `contractPick`), it never routes it. The
  // sum is gated LIVE (`valid`) and AGAIN at submit through `splitSumIsValid`,
  // and the whole input rule (`validateLaunchSplit`) runs before any
  // signature is asked for.
  const [split, setSplit] = useState<LaunchSplitInput>(() => defaultSplitFor("solana"));
  // The leg changes with the chain (50 → 70), so a split dragged on one chain
  // cannot sum on the other: re-derive the default rather than carry an
  // invalid sum across. Runs on mount too, which sets the same default.
  useEffect(() => {
    setSplit(defaultSplitFor(launchChain));
  }, [launchChain]);
  /** The Golden Hour, UTC 0–23, in which the HOLDERS share only is waived
   *  (O4). Consulted only while `split.holdersBps > 0`; the create is sent
   *  NO_GOLD_HOUR otherwise. Defaults to the next whole UTC hour so a creator
   *  who never opens the picker gets a window that starts within the hour.
   *  Persisted as `goldHourUtc`; changeable later from the dashboard. */
  const [goldHourUtc, setGoldHourUtc] = useState<number>(() => defaultGoldHourUtc());
  // ── WHAT THE ROBINHOOD CURVE CAN DO RIGHT NOW (audit 2026-10-17, high #1) ──
  // A holders share needs the curve's Gold factory and Big Red its Big Red
  // factory; with either unbound the chain reverts ZeroAddress AFTER the
  // creator signs. The chains route reads the getters; here the contract that
  // needs a missing factory is not pickable (with the reason), and the hook
  // re-reads before signing regardless.
  const robinhoodCaps = isRobinhood ? chainOption?.capabilities ?? null : null;
  const goldUnavailable = isRobinhood && robinhoodCaps?.gold === false;
  const bigRedUnavailable = isRobinhood && robinhoodCaps?.bigRed === false;
  /** Zero Capital's reason for being greyed, or null when pickable: Solana
   *  only, and only with the program configured for this cluster. Read once
   *  per render (the env is build-time; the chain is state). */
  const zerocapUnavailable: string | null = isRobinhood
    ? ZEROCAP_SOLANA_ONLY_COPY
    : isZerocapProgramConfiguredRaw()
      ? null
      : ZEROCAP_NOT_DEPLOYED_COPY;
  useEffect(() => {
    if (!goldUnavailable) return;
    setSplit((s) =>
      s.holdersBps === 0
        ? s
        : { teamBps: s.teamBps, devBps: s.devBps + s.holdersBps, holdersBps: 0 }
    );
  }, [goldUnavailable]);
  // ── THE QUOTE ASSET, AS A KEY RATHER THAN A BOOLEAN ──────────────────────
  // This was `useState(false)` behind a toggle captioned "Launches your coin
  // paired against USDC instead of SOL, so its price is quoted in dollars". It
  // did no such thing: `create_launch` takes (mode, whitelist_root) and ten
  // accounts, NONE of which is a quote mint, and `Market` has no quote field.
  // The flag rode in the metadata payload and never reached the chain — the
  // defect docs/custom-pairs.md §3 records.
  //
  // A boolean also cannot express the catalogue: 155 verified pairs, not two.
  const [quoteAssetKey, setQuoteAssetKey] = useState("solana:sol");
  // Kept so the metadata payload's shape is unchanged — `pairUsdc` is a column
  // on the launches table and this pass does not touch the schema. It is now
  // DERIVED from the real selection rather than being a creator-toggled claim:
  // false because USDC is not selectable, not because a switch was left alone.
  const pairUsdc = quoteAssetKey === "solana:usdc";
  /** O6: a holders share cannot ride on a PAIR market yet (the holders vault
   *  is denominated in the chain's native coin). The registry's `class` is
   *  the authority (`isPairMarket`); the Robinhood curve prices every market
   *  in its native coin by construction, so the Solana pick does not apply
   *  there.
   *
   *  ⚠️ NO LONGER A SILENT FOLD (§3.7). This used to move a holders share
   *  into the dev's whenever a pair was picked — which, with the contract
   *  picked in step 1 and the pair in step 4, would have quietly turned a Gold
   *  Standard launch into a dev-only one. Now the pair step is the one that
   *  gives way: a holders share greys every pair it cannot ride on (the
   *  `holdersShare` context of availabilityForPair), and a pair that a later
   *  holders share makes unpickable is reset to the native coin with a note
   *  (the effect below). `pairMarket` stays as the state the submit gates
   *  read, never as a mutation. */
  const pairMarket = !isRobinhood && isPairMarket(quoteAssetKey);
  /** The chain's own coin as a registry key — what every market is priced in
   *  unless a supported pair is picked, and on Robinhood always (the curve
   *  takes no quote parameter). */
  const nativeQuoteKey = isRobinhood ? "robinhood:native" : "solana:sol";
  /** The Robinhood market's quote asset — the units Big Red's trigger is
   *  signed in (wei on native ETH, the token's base units otherwise) — and
   *  the live rate for it. Null off Robinhood. */
  const evmMarketQuote: QuoteAsset | null = isRobinhood ? quoteAssetByKey(quoteAssetKey) : null;
  const evmMarketQuoteUsd: number | null =
    evmMarketQuote == null ? null : evmQuoteUsdPrice(evmMarketQuote, evmMarketQuote.class === "native" ? createEthUsd : null);
  /** Why the pair moved without the creator touching it — shown in step 4. */
  const [pairNotice, setPairNotice] = useState<string | null>(null);
  // A chain switch re-prices the market in the new chain's coin: a Solana
  // pair key means nothing to the Robinhood curve, and carrying it over would
  // send a quote the other chain cannot hold.
  useEffect(() => {
    setQuoteAssetKey(nativeQuoteKey);
    setPairNotice(null);
  }, [nativeQuoteKey]);
  // A holders share (Gold Standard) greys every pair it cannot ride on; if the
  // CURRENT pair is one of them, it goes back to the native coin and step 4
  // says why — the pair gives way, never the contract the creator picked.
  useEffect(() => {
    if (split.holdersBps === 0 || quoteAssetKey === nativeQuoteKey) return;
    const rows = pairRowsFor(launchChain);
    const current = rows.find((p) => p.key === quoteAssetKey);
    // A key that is not a row of THIS chain is a chain switch in flight — the
    // effect above resets it, and it must not read as the holders share's doing.
    if (!current || availabilityForPair(current, { holdersShare: true }).selectable) return;
    const native = rows.find((p) => p.key === nativeQuoteKey);
    setQuoteAssetKey(nativeQuoteKey);
    // The picker's own O6 sentence (pairAvailability's one copy), so the note
    // and the grey row say the same thing.
    setPairNotice(
      `Your pair went back to ${native?.symbol ?? "the chain's native coin"}. ${HOLDERS_ON_PAIR_SENTENCE}`
    );
  }, [launchChain, split.holdersBps, quoteAssetKey, nativeQuoteKey]);
  // Big Red sub-config (only used while Big Red is the pick).
  const [bigRedMode, setBigRedMode] = useState<"TARGET_MCAP" | "MANUAL">(
    "MANUAL"
  );
  // Robinhood's vault is deployed inside the create transaction with every
  // setting `immutable`, the auto-trigger included. A target is converted into
  // the market's quote units when the launch is signed (handleSubmit,
  // evmBigRedTriggerRaw) and refused there when no live rate exists for the
  // quote — never signed as a silent Manual.
  const [bigRedTargetMcap, setBigRedTargetMcap] = useState("");
  /** Big Red's own buyback/liquidity split, in PERCENT.
   *
   * ⚠️ ITS OWN FIELD, DELIBERATELY. This was briefly wired to
   * `revenueSharePct` — the Tokenized Agent's "Buyback & burn %" input, a
   * different feature on a different card. On Robinhood that number becomes
   * SigmaBigRed.buybackBps, which is `immutable`: a creator who never opened
   * the Agent card would have had their permanent on-chain split set by a
   * control they never saw, and a stale 0 there produced a market with no vault
   * at all while the toggle read on.
   *
   * 1–100: the share of each firing spent buying the coin back on the chart;
   * the rest thickens the pool right after. Opens on 50. */
  const [bigRedBuybackPct, setBigRedBuybackPct] = useState(BIG_RED_BUYBACK_DEFAULT_PCT);
  /** Pre-launch marketing (docs/marketing-pivot-2026-10-11.md §4.1, retitled
   *  and given its three modes by the founder 2026-10-17 —
   *  docs/pre-launch-marketing-2026-10-17.md §3.7): enabled, the launchpad
   *  mints the billion plus an airdrop allocation of 1–20% of supply into a
   *  vault, with a window of the creator's choosing (24 h–21 d, default 7 d;
   *  21 d when Founder-curated is first picked). The founder never funds
   *  anything. Sent as `marketing: MarketingInput`, or null when off — and
   *  ALWAYS null on Robinhood, where step 3 is locked ("Pre-launch marketing
   *  is Solana-only for now"). */
  const [marketingAllocation, setMarketingAllocation] = useState(false);
  const [marketingBps, setMarketingBps] = useState(MARKETING_BPS_DEFAULT);
  const [marketingWindowSeconds, setMarketingWindowSeconds] = useState(
    MARKETING_WINDOW_DEFAULT_SECONDS
  );
  /** Open · Whitelist · Founder-curated. Open is today's mechanic keyed by
   *  the hashtag; Whitelist is the same farm with an approved list the
   *  dashboard builds and the chain enforces; Curated is fixed slices, set
   *  below, published by the founder's own signature right after creation. */
  const [marketingMode, setMarketingMode] = useState<MarketingMode>("OPEN");
  /** The founder's §3.10 item 8: Curated defaults the window to 21 days — but
   *  only the FIRST time it is picked, so a window chosen afterwards is never
   *  overwritten by flipping modes. */
  const curatedWindowSeeded = useRef(false);
  /** The campaign hashtag (Open / Whitelist), as typed. Normalised through
   *  `inspectHashtag` — the one rule the registry and the scorer share. */
  const [marketingHashtag, setMarketingHashtag] = useState("");
  /** GET /api/marketing/hashtag/check's verdict, stamped with the exact
   *  ticker|tag key it was computed for (the reply is async and the creator
   *  keeps typing — the referral check's discipline). */
  const [hashtagCheck, setHashtagCheck] = useState<{
    key: string;
    status: "checking" | "available" | "unavailable" | "error";
    code?: string;
    reason?: string;
  } | null>(null);
  /** The Founder-curated slice table. Starts with one empty row — at least
   *  one slice is required (a curated publish with no leaves is refused). */
  const [sliceRows, setSliceRows] = useState<SliceRow[]>([{ id: 1, who: "", pct: "" }]);
  const nextSliceId = useRef(2);
  /** @handle → its resolution (lowercase, no "@"). */
  const [handleResolutions, setHandleResolutions] = useState<Record<string, HandleResolution>>({});
  /** Pasted wallet → whether it is one of the creator's own (the route's
   *  `self`). Keyed by the address as typed (base58 is case-sensitive). */
  const [walletChecks, setWalletChecks] = useState<Record<string, WalletCheck>>({});
  // `marketingOn` — the allocation as it will actually be SENT — is derived
  // below `isCurveToken` and the contract pick, which it depends on.

  // ── THE TEAM WALLET (spec §1.6; the referral system became it, pivot F5) ─
  // ONE wallet, named at creation, paid `split.teamBps` of every trade OUT OF
  // THE CREATOR'S OWN LEG for the life of the market. Not an extra fee: the
  // total is unchanged and the creator receives the rest of their leg.
  // REQUIRED iff the team share > 0 (O7) and locked in the create (no second
  // transaction, no setter), which is why the check below has to pass before
  // submit rather than being a hint — a typo here cannot be corrected
  // afterwards. ONE string: a pasted address, or the address the `@` picker
  // resolved — every consumer downstream reads an address and nothing else.
  const [referralInput, setReferralInput] = useState("");
  /** The server's verdict on the string CURRENTLY in the input.
   *
   *  `wallet` is stamped into the state so a verdict can never be read against
   *  a different string than it was computed for: the fetch is async and the
   *  creator keeps typing, so a bare status flag would show a green check from
   *  the previous address while a new one is in the box. Every consumer
   *  compares `wallet` to the trimmed input. In `@` mode the stamped string is
   *  the "@handle" the pick was made from, and `code` carries the handle
   *  route's refusal (NO_PROFILE / NO_VERIFICATION_BADGE / SELF_REFERRAL /
   *  NO_WALLET_ON_CHAIN) beside the server's sentence. */
  const [referralCheck, setReferralCheck] = useState<{
    wallet: string;
    status: "checking" | "ok" | "refused" | "error";
    username?: string;
    badges?: { kind: string; label: string }[];
    message?: string;
    code?: string;
  } | null>(null);
  const referralWallet = referralInput.trim();
  /** The `@` mode: the typed value names a Sigma account rather than an
   *  address. The picker below resolves it to the wallet the account holds on
   *  THIS chain and writes that address into the same string, so the mode is
   *  transient — nothing downstream ever sees a handle. */
  const handleMode = referralWallet.startsWith("@");
  const handleQuery = handleMode ? referralWallet.slice(1).trim() : "";
  /** ⚠️ THE WALLET HAS TO BE ON THE LAUNCH'S CHAIN, and that is OURS to check
   *  rather than the server's. The check endpoint accepts both address shapes
   *  on purpose — §1.6 is a both-chains rule and a verified partner may have
   *  linked either wallet — so a Solana address pasted into a Robinhood launch
   *  passes the badge rule and then cannot be paid: the curve takes an
   *  `address`, and the Solana twin takes a Pubkey. Only this screen knows
   *  which chain the creator picked, so it says so here, in the field, rather
   *  than letting the mismatch surface as a wallet error after submit. (The
   *  `@` mode asks the server for the wallet ON this chain, so it never has
   *  this problem.) */
  const referralChainProblem =
    referralWallet && !handleMode && !referralShapeMatchesChain(referralWallet, launchChain)
      ? launchChain === "robinhood"
        ? "A Robinhood launch pays its team wallet on Robinhood — paste an 0x… address, or type @ to pick a Sigma account."
        : "A Solana launch pays its team wallet on Solana — paste a base58 wallet address, or type @ to pick a Sigma account."
      : null;
  /** The verdict for THIS string: the chain problem above when there is one
   *  (no request is made for an address that cannot be paid), else the
   *  server's answer, and null while one is being fetched or while the stored
   *  answer belongs to a different string (see the note above). */
  const referralVerdict: {
    status: "checking" | "ok" | "refused" | "error";
    username?: string;
    badges?: { kind: string; label: string }[];
    message?: string;
    code?: string;
  } | null = referralChainProblem
    ? { status: "refused", message: referralChainProblem }
    : referralCheck && referralCheck.wallet === referralWallet
      ? referralCheck
      : null;

  // Live check, debounced. GET /api/launchpad/referral/check is the ONE
  // implementation of the badge rule (D9) — the same function the metadata and
  // record routes call before persisting — so what this shows is what the
  // server will do, not a client-side approximation of it.
  useEffect(() => {
    const wallet = referralWallet;
    // Nothing typed, a handle being picked, or an address this chain cannot
    // pay — the field already says why, and a request would only produce a
    // verdict the chain check overrides. (A pick's refusal is stamped AFTER
    // this ran for the "@…" string, and survives until the string changes.)
    if (!wallet || handleMode || referralChainProblem) {
      setReferralCheck(null);
      return;
    }
    let alive = true;
    setReferralCheck({ wallet, status: "checking" });
    const timer = setTimeout(() => {
      fetch(`/api/launchpad/referral/check?wallet=${encodeURIComponent(wallet)}`, {
        cache: "no-store",
        credentials: "same-origin",
      })
        .then(async (r) => {
          const body = (await r.json().catch(() => null)) as {
            ok?: boolean;
            username?: string;
            badges?: { kind: string; label: string }[];
            code?: string;
            message?: string;
            error?: string;
          } | null;
          if (!alive) return;
          // A transport or auth failure is its OWN state, never a refusal:
          // "we could not check" must not read as "this partner is not
          // eligible". Submit is blocked either way (only `ok` unblocks it),
          // so the honest message is what differs.
          if (!r.ok || !body) {
            setReferralCheck({
              wallet,
              status: "error",
              message:
                body?.message ??
                (r.status === 401
                  ? "Sign in to check a team wallet."
                  : "Couldn't check that wallet. Try again in a moment."),
            });
            return;
          }
          if (body.ok) {
            setReferralCheck({
              wallet,
              status: "ok",
              username: body.username,
              badges: body.badges ?? [],
            });
          } else {
            setReferralCheck({
              wallet,
              status: "refused",
              message: body.message ?? "That wallet can't be a team wallet.",
              code: body.code,
            });
          }
        })
        .catch(() => {
          if (alive) {
            setReferralCheck({
              wallet,
              status: "error",
              message: "Couldn't check that wallet. Try again in a moment.",
            });
          }
        });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [referralWallet, handleMode, referralChainProblem]);

  // ── The `@` picker (pivot F6): typeahead on /api/users/search ────────────
  // The DM recipient picker's pattern (NewMessageModal): 200 ms after the
  // last keystroke, one request, the newest answer wins. State lives here,
  // beside the verdict it feeds, so the field below only renders.
  const [handleResults, setHandleResults] = useState<HandlePick[]>([]);
  const [handleSearching, setHandleSearching] = useState(false);
  /** The username whose wallet is being resolved right now (one pick at a
   *  time; the row shows a spinner). */
  const [pickingHandle, setPickingHandle] = useState<string | null>(null);
  useEffect(() => {
    if (!handleQuery) {
      setHandleResults([]);
      setHandleSearching(false);
      return;
    }
    let alive = true;
    setHandleSearching(true);
    const timer = setTimeout(() => {
      fetch(`/api/users/search?q=${encodeURIComponent(handleQuery)}&limit=8`, {
        cache: "no-store",
        credentials: "same-origin",
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { users?: HandlePick[] } | null) => {
          if (alive) setHandleResults(d?.users ?? []);
        })
        .catch(() => {
          if (alive) setHandleResults([]);
        })
        .finally(() => {
          if (alive) setHandleSearching(false);
        });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [handleQuery]);

  /** A row was clicked: resolve the account to its wallet ON THE LAUNCH'S
   *  CHAIN through the session-gated handle mode of the referral check (the
   *  same badge rule as a pasted wallet, plus NO_WALLET_ON_CHAIN), and write
   *  the address into the ONE input string. The wallet-mode check above then
   *  re-runs on that address exactly as if it had been pasted — one verdict
   *  path, so the green check always means what the write routes will
   *  re-verify. A refusal is stamped against the "@…" string the pick was
   *  made from, so it shows until the creator types again. */
  async function pickHandle(username: string) {
    const typed = referralInput.trim();
    setPickingHandle(username);
    try {
      const r = await fetch(
        `/api/launchpad/referral/check?handle=${encodeURIComponent(username)}&chain=${launchChain}`,
        { cache: "no-store", credentials: "same-origin" }
      );
      const body = (await r.json().catch(() => null)) as {
        ok?: boolean;
        username?: string;
        wallet?: string;
        badges?: { kind: string; label: string }[];
        code?: string;
        message?: string;
      } | null;
      if (!r.ok || !body) {
        setReferralCheck({
          wallet: typed,
          status: "error",
          message:
            body?.message ??
            (r.status === 401
              ? "Sign in to pick a team wallet by @handle."
              : "Couldn't resolve that account. Try again in a moment."),
        });
        return;
      }
      if (body.ok && body.wallet) {
        setHandleResults([]);
        setReferralInput(body.wallet);
      } else {
        setReferralCheck({
          wallet: typed,
          status: "refused",
          message: body.message ?? `@${username} can't be a team wallet.`,
          code: body.code,
        });
      }
    } catch {
      setReferralCheck({
        wallet: typed,
        status: "error",
        message: "Couldn't resolve that account. Try again in a moment.",
      });
    } finally {
      setPickingHandle(null);
    }
  }

  // ── Whitelist-Only Bonding Curve (Presale only) ──────────────
  const [whitelistCurve, setWhitelistCurve] = useState(false);
  const [whitelistHandles, setWhitelistHandles] = useState<string[]>([]);
  const [whitelistInput, setWhitelistInput] = useState("");
  // yyyy-mm-dd from a <input type="date">; "" = no earlier date (use
  // the 30-day hard cap).
  const [customGradDate, setCustomGradDate] = useState("");

  // See the note by `isPresale` above. Fair launch is always a curve; a
  // presale only becomes one when Whitelist is enabled.
  const isCurveToken = !isPresale || whitelistCurve;

  // ── THE CONTRACT PICK (step 1 — docs/pre-launch-marketing-2026-10-17.md §3.1) ──
  // Exactly one, mandatory for a curve token, and the thing every other
  // contract control hangs from. A fixed-raise presale has no curve — no trade
  // fee to divide, nothing to arm — so no contract applies to it (§3.10 item 2).
  const [contractPick, setContractPick] = useState<ContractPick | null>(null);
  /** Whether the launch can carry the creator's own first buy (handleSubmit). */
  const firstBuyEligible = !isPresale && !pairMarket && contractPick !== "zerocap";
  /** Why a pick was cleared without the creator clearing it. Shown in step 1
   *  until they pick again or change chain. */
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  /** Can each contract be created HERE, now? On Robinhood each needs its
   *  factory bound (the capability read); on a fixed presale neither applies. */
  const bigRedSelectable = isCurveToken && !bigRedUnavailable;
  const goldSelectable = isCurveToken && !goldUnavailable;
  const zerocapSelectable = isCurveToken && zerocapUnavailable === null;
  /** Nothing on this chain can be picked — Create stays disabled, and step 1
   *  says so in one sentence (NO_CONTRACT_ON_ROBINHOOD). */
  const noContractSelectable = isCurveToken && !bigRedSelectable && !goldSelectable && !zerocapSelectable;
  /** Big Red, ARMED or not — DERIVED from the pick (§3.1: the pick is the
   *  arming; the switch that used to sit on the Big Red card is gone). Armed,
   *  the DEV share is redirected into the buyback vault (O3), which the
   *  contract refusal below holds to `split.devBps > 0`. The name is the
   *  wire's (`bigRedButton` on both write routes), and every verify-bigred C1
   *  expression reads it unchanged. */
  const bigRedButton = contractPick === "bigred" && isCurveToken && !bigRedUnavailable;
  // A chain switch starts the explanation over: a notice about Robinhood's
  // factories means nothing once the creator is back on Solana. Declared
  // BEFORE the reset below so a reset in the same commit keeps its notice.
  useEffect(() => {
    setPickNotice(null);
  }, [launchChain]);
  // RESETS (§3.1, review spec#7). A pick that stops being creatable — a chain
  // switch, the capability read arriving, the curve going away — goes back to
  // null and step 1 says why. Never kept: a Big Red pick with no vault behind
  // it would launch as a plain split, and on Robinhood that is permanent.
  useEffect(() => {
    if (contractPick === null) return;
    if (!isCurveToken) {
      setContractPick(null);
      return;
    }
    if (contractPick === "bigred" && bigRedUnavailable) {
      setContractPick(null);
      setPickNotice(`Your Big Red pick was cleared. ${CURVE_CAPABILITY_COPY.bigRedUnavailable}`);
    } else if (contractPick === "gold" && goldUnavailable) {
      setContractPick(null);
      setPickNotice(`Your Gold Standard pick was cleared. ${CURVE_CAPABILITY_COPY.goldUnavailable}`);
    } else if (contractPick === "zerocap" && zerocapUnavailable !== null) {
      // A Solana draft switched to Robinhood: the pick goes, with the reason,
      // rather than being mapped to Gold behind the creator's back.
      setContractPick(null);
      setPickNotice(`Your Zero Capital pick was cleared. ${zerocapUnavailable}`);
    }
  }, [contractPick, isCurveToken, bigRedUnavailable, goldUnavailable, zerocapUnavailable]);
  // THE PICK CONSTRAINS THE SPLIT, on the state itself — the same shape as
  // the capability fold above, so the wire reads the split literally:
  //   Big Red → holders 0 (folded into the dev share, which Big Red redirects);
  //   Gold Standard → a holders share, seeded floor((leg − team) / 2) when it
  //   is 0, the dev the remainder, so the sum still holds.
  //   Zero Capital → NOTHING (F1: three free sliders summing to the leg; the
  //   creator may zero any of them, and the hour follows holders > 0 as on
  //   every split). So no branch for it here, on purpose.
  // Re-run when the leg changes: a chain switch re-derives the default split
  // (holders 0) in the effect declared above, and Gold must be seeded again.
  useEffect(() => {
    if (contractPick === "bigred") {
      setSplit((s) =>
        // Team is muted under Big Red exactly as holders is (founder
        // 2026-11-15): both fold into the dev. The wallet needs no clearing
        // here — it is only sent while teamBps > 0.
        // The dev becomes the WHOLE leg, never the sum of the three: folding
        // an over-allocated split (10/25/25 on a 50 leg) used to give 60.
        s.holdersBps === 0 && s.teamBps === 0 && s.devBps <= leg
          ? s
          : { teamBps: 0, devBps: leg, holdersBps: 0 }
      );
    } else if (contractPick === "gold") {
      setSplit((s) => {
        if (s.holdersBps > 0) return s;
        const holdersBps = Math.floor((leg - s.teamBps) / 2);
        if (holdersBps <= 0) return s;
        return { teamBps: s.teamBps, devBps: leg - s.teamBps - holdersBps, holdersBps };
      });
    }
  }, [contractPick, leg]);
  function pickContract(pick: ContractPick) {
    setContractPick(pick);
    setPickNotice(null);
  }

  /** Pre-launch marketing as it will actually be SENT. Off until a contract is
   *  picked (founder's handoff: "the pre-launch marketing toggle unlocks only
   *  after a contract is selected"), off on Robinhood (Solana-only for now),
   *  and off on a fixed presale, which charges no trade fee and so has nothing
   *  to reflect (SPLIT_PRESALE_FIXED). Every reader below uses THIS, never the
   *  raw toggle, so a toggle left on from a Solana draft cannot reach the
   *  Robinhood record route as a request. */
  const marketingOn =
    marketingAllocation && !isRobinhood && isCurveToken && contractPick !== null;
  function pickMarketingMode(mode: MarketingMode) {
    setMarketingMode(mode);
    // 21 days = the window's ceiling (MARKETING_WINDOW_MAX_SECONDS), the
    // Curated default (§3.10 item 8) — seeded once, never re-imposed.
    if (mode === "CURATED" && !curatedWindowSeeded.current) {
      curatedWindowSeeded.current = true;
      setMarketingWindowSeconds(MARKETING_WINDOW_MAX_SECONDS);
    }
  }

  // ── Tokenized agent (expandable) ─────────────────────────────
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [agentName, setAgentName] = useState("");
  const [agentPersonality, setAgentPersonality] = useState("");
  const [agentSkills, setAgentSkills] = useState("");
  const [revenueSharePct, setRevenueSharePct] = useState("30");

  // ── Social links (collapsible) ───────────────────────────────
  const [socialsOpen, setSocialsOpen] = useState(false);
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [website, setWebsite] = useState("");

  // ── Community (step 2 — §3.2, the audit's §9 in this build) ────────────
  // The founder's handoff: "The backend chat is a separate toggle, default
  // on, with opt-out. Token gating is optional with a true ungated state."
  // Both chains carry them (Robinhood's record body included — review spec#8).
  const [chatEnabled, setChatEnabled] = useState(true);
  /** No gate · Any holder (today's default: hold any amount) · Minimum hold. */
  const [gateMode, setGateMode] = useState<GateMode>("any");
  /** Whole tokens for "Minimum hold", digits only. */
  const [communityMinHold, setCommunityMinHold] = useState("");

  // ── Launch timer (collapsible) ───────────────────────────────
  // Hours until trading opens (0 = immediately). Enforced ON-CHAIN: the
  // create sends delay_seconds and the program refuses every buy and sell
  // before Market.trading_starts_at (TradingNotOpen).
  const [timerOpen, setTimerOpen] = useState(false);
  const [launchTimerHours, setLaunchTimerHours] = useState(0);
  /** The Create button's first-buy question (FirstBuyModal). Open = waiting
   *  on the creator's answer; nothing has been signed. */
  const [firstBuyOpen, setFirstBuyOpen] = useState(false);

  // ── Submission state ─────────────────────────────────────────
  const [submitting, setSubmitting] = useState(false);
  const [currentStep, setCurrentStep] = useState<LaunchPipelineStep | null>(
    null
  );
  const [success, setSuccess] = useState<{
    mint: string;
    signature: string;
    /** Set on a Robinhood coin (submitRobinhood): the pane then offers the
     *  NFT collection door on the same chain (2026-11-10, the EVM NFT mint). */
    evmChain?: "ROBINHOOD";
    metadataFailed?: string | null;
    /** The record route's verdict on the marketing campaign (spec §8.7/8.8).
     *  null/undefined = unknown (no 200 body was read); the pane then says
     *  nothing rather than guess either way. */
    marketing?: { registered: boolean; reason?: string } | null;
    /** Did the form SEND a marketing allocation? The pane's "not registered"
     *  warning is gated on this, not on the toggle state: a toggle left on
     *  from a Solana draft survives a switch to Robinhood, where the card
     *  renders off and submitRobinhood sends 0 — the route's SOLANA_ONLY
     *  answer there is not a verdict on anything asked for. */
    marketingRequested: boolean;
    /** Was what went over the wire Founder-curated? Its after-mint copy is
     *  its own (no hashtag, no dashboard registration — marketingRefusalCopy). */
    marketingCurated?: boolean;
    /** Solana Big Red: the configure_big_red SECOND transaction's outcome.
     *  The launch above it landed either way; a failure here means the vault
     *  is not yet armed and the dashboard's Configure is the fix — the pane
     *  must say that rather than report a failed launch. Absent when Big Red
     *  was not armed or the launch was on Robinhood (where the curve deploys
     *  the vault inside the create). The team wallet needs no such report: it
     *  rides in the create itself on both chains, so it cannot land apart
     *  from the launch. */
    bigRed?: { signature: string } | { error: string; code: string } | null;
    /** The creator's first buy — since t35u the SAME transaction as the
     *  create (Solana), so it carries the create's signature and cannot fail
     *  apart from the launch. Absent/null when no first buy was asked. */
    firstBuy?: { signature: string } | null;
    /** Founder-curated only: publish_curated_snapshot's outcome after the
     *  metadata write (§3.4). The coin and its allocation exist either way; a
     *  failure means the slices are not on chain yet, the dashboard's
     *  "Publish slices" is the fix, and the window is the deadline. */
    curatedPublish?: { signature: string } | { error: string; code: string } | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mediaInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const skillsFileRef = useRef<HTMLInputElement>(null);

  // Revoke the previous object URL when media is replaced/cleared so
  // we don't leak blob URLs as the creator swaps files.
  const mediaUrlRef = useRef<string | null>(null);
  function setMedia(url: string | null, file: File | null, isVideo: boolean) {
    if (mediaUrlRef.current) URL.revokeObjectURL(mediaUrlRef.current);
    mediaUrlRef.current = url;
    setMediaUrl(url);
    setMediaFile(file);
    setMediaIsVideo(isVideo);
  }
  const bannerUrlRef = useRef<string | null>(null);
  function setBanner(url: string | null, file: File | null, isVideo = false) {
    if (bannerUrlRef.current) URL.revokeObjectURL(bannerUrlRef.current);
    bannerUrlRef.current = url;
    setBannerUrl(url);
    setBannerFile(file);
    setBannerIsVideo(isVideo);
  }
  useEffect(
    () => () => {
      if (mediaUrlRef.current) URL.revokeObjectURL(mediaUrlRef.current);
      if (bannerUrlRef.current) URL.revokeObjectURL(bannerUrlRef.current);
    },
    []
  );

  // The split only applies to a curve token. When a presale isn't (yet) a
  // curve — i.e. Whitelist is off — fall back to the default division (the
  // whole leg to the dev: no wallet, no hour, nothing to reflect); the pick
  // resets above and `bigRedButton` derives false, so a hidden section can't
  // smuggle a holders share or a vault into the submit payload of a market
  // that charges no trade fee.
  useEffect(() => {
    if (!isCurveToken) setSplit(defaultSplitFor(launchChain));
  }, [isCurveToken, launchChain]);

  // The team wallet is paid out of CURVE trade fees, so a launch with no curve
  // has nothing to delegate. Cleared rather than merely hidden: a hidden field
  // that still rides in the submit payload would name a partner whose trades
  // never pay it, and the row would advertise a partner who earns nothing.
  useEffect(() => {
    if (!isCurveToken) setReferralInput("");
  }, [isCurveToken]);

  // ── File handlers ────────────────────────────────────────────
  function handleMediaFile(file: File) {
    const isImage = file.type.startsWith("image/");
    const isVideo = file.type.startsWith("video/");
    if (!isImage && !isVideo) {
      setError("Upload an image (.jpg, .png, .gif) or a video (.mp4).");
      return;
    }
    if (isImage && file.size > IMAGE_MAX_BYTES) {
      setError("Image must be under 15MB.");
      return;
    }
    if (isVideo && file.size > VIDEO_MAX_BYTES) {
      setError("Video must be under 30MB.");
      return;
    }
    setMedia(URL.createObjectURL(file), file, isVideo);
    setError(null);
  }

  function handleBannerFile(file: File) {
    const isImage = file.type.startsWith("image/");
    const isVideo = file.type.startsWith("video/");
    if (!isImage && !isVideo) {
      setError("Banner must be an image (.jpg, .png, .gif) or a video (.mp4).");
      return;
    }
    if (isImage && file.size > IMAGE_MAX_BYTES) {
      setError("Banner image must be under 15MB.");
      return;
    }
    if (isVideo && file.size > VIDEO_MAX_BYTES) {
      setError("Banner video must be under 30MB.");
      return;
    }
    setBanner(URL.createObjectURL(file), file, isVideo);
    setError(null);
  }

  function handleSkillsFile(file: File) {
    const okType =
      file.name.toLowerCase().endsWith(".md") ||
      file.name.toLowerCase().endsWith(".txt") ||
      file.type === "text/markdown" ||
      file.type === "text/plain";
    if (!okType) {
      setError("Skills file must be .md or .txt.");
      return;
    }
    if (file.size > 100 * 1024) {
      setError("Skills file must be under 100KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAgentSkills(reader.result);
        setError(null);
      }
    };
    reader.readAsText(file);
  }

  // ── Validation ───────────────────────────────────────────────
  const tickerValid = TICKER_REGEX.test(ticker);
  const nameValid = name.trim().length >= 2 && name.trim().length <= 32;
  const taglineValid =
    tagline.trim().length >= 4 && tagline.length <= TAGLINE_MAX;
  const descriptionValid = description.length <= DESCRIPTION_MAX;

  const revenuePctNum = Number(revenueSharePct);
  /** Big Red's split as basis points, from its OWN control. */
  const bigRedBuybackBps = Math.round(Number(bigRedBuybackPct) * 100);
  const revenuePctValid =
    Number.isFinite(revenuePctNum) &&
    revenuePctNum >= 0 &&
    revenuePctNum <= 100;
  const agentNameValid =
    agentName.trim().length >= 2 && agentName.trim().length <= 48;
  const agentPersonalityValid = agentPersonality.trim().length >= 10;
  const agentSkillsValid = agentSkills.trim().length >= 10;
  const agentValid =
    !agentEnabled ||
    (agentNameValid &&
      agentPersonalityValid &&
      agentSkillsValid &&
      revenuePctValid);

  // Community gate (§3.2). `gated` is false only for "No gate". "Minimum
  // hold" needs a whole-token amount from 1 to the fixed 1B supply (the input
  // only admits digits); its raw figure is BigInt string math at the chain's
  // decimals — 6 on Solana, 18 on Robinhood — so the gate the room enforces
  // is exactly the one typed.
  const gated = gateMode !== "none";
  const communityMinHoldNum =
    communityMinHold === "" ? 0 : Number(communityMinHold);
  const communityMinHoldValid =
    gateMode !== "min" ||
    (Number.isInteger(communityMinHoldNum) &&
      communityMinHoldNum >= 1 &&
      communityMinHoldNum <= TOTAL_SUPPLY_TOKENS);
  /** Raw base units for "Minimum hold" at THIS chain's decimals; undefined
   *  for "No gate" and "Any holder" (the server's 0 = any holder). */
  const communityMinHoldRawFor = (chain: "solana" | "robinhood"): string | undefined =>
    gateMode === "min" && communityMinHoldValid && communityMinHoldNum > 0
      ? wholeTokensToRaw(communityMinHold, GATE_DECIMALS_BY_CHAIN[chain])
      : undefined;

  // Whitelist curve, when on (Presale only), needs at least one handle —
  // either already added or a valid one sitting in the input.
  const whitelistValid =
    !isPresale ||
    !whitelistCurve ||
    whitelistHandles.length > 0 ||
    isValidHandle(normalizeHandle(whitelistInput));

  // ── THE SPLIT MUST SUM TO THE LEG, LIVE (pivot §6.7) ──
  // The one sum rule, from fees.ts — the same `splitSumIsValid` the submit
  // handler runs again, so a stale button state cannot let an invalid split
  // through to a signature. The sum line in the sliders prints the same
  // verdict beside the numbers.
  const splitValid = splitSumIsValid(split, launchChain);
  /** O7: a team share needs a wallet. The field is required exactly when the
   *  team slider is above 0; below it the wallet is neither sent nor gated. */
  const teamWalletRequired = split.teamBps > 0;
  // ── THE TEAM WALLET MUST HAVE PASSED WHEN IT IS REQUIRED (spec §1.6) ──
  // A wallet in the box must carry a verdict of `ok` FOR THAT EXACT STRING —
  // "checking", a refusal, an unreachable check, a half-typed address and an
  // unpicked "@handle" are all "not yet", because the partner cannot be
  // changed after launch and the write routes refuse the same wallet anyway
  // (which, after the chain-first create, would mean a live market whose
  // metadata write was rejected).
  const referralValid =
    !teamWalletRequired ||
    (!!referralWallet && !handleMode && referralVerdict?.status === "ok");
  /** O4: a holders share needs an hour in 0–23; without one there is no hour
   *  to pick (NO_GOLD_HOUR is sent). */
  const hourValid = split.holdersBps === 0 || isGoldHourUtc(goldHourUtc);
  /** O6: no holders share on a pair market. The effect above keeps this true;
   *  gated here too so the state, not the control, is what is trusted. */
  const holdersOnPairValid = !(pairMarket && split.holdersBps > 0);
  /** O3: Big Red redirects the dev share — nothing to redirect at 0. */
  const bigRedValid = !bigRedButton || split.devBps > 0;

  // ── THE PICK MUST HOLD (§3.1) ──
  // What the pick promises, checked on the STATE: a Big Red pick is armed
  // (its factory is bound), keeps holders at 0 and gives the dev something to
  // redirect; a Gold Standard pick has a holders share. The same verdict
  // gates the button live, is printed beside it, and refuses at submit as
  // CONTRACT_UNAVAILABLE — a Big Red pick is never sent as a plain split.
  // A FUNCTION, called live below and again in handleSubmit: a const would be
  // narrowed to null there by `if (!valid) return` (TS aliases conditions),
  // and the submit's own re-check is the point.
  const refuseContract = (): {
    code: "CONTRACT_REQUIRED" | "CONTRACT_UNAVAILABLE";
    message: string;
  } | null =>
    !isCurveToken
      ? null
      : noContractSelectable
        ? { code: "CONTRACT_UNAVAILABLE", message: NO_CONTRACT_ON_ROBINHOOD }
        : contractPick === null
          ? {
              code: "CONTRACT_REQUIRED",
              message: zerocapSelectable
                ? "Pick a contract in step 1 — Big Red, Gold Standard or Zero Capital."
                : "Pick a contract in step 1 — Big Red or Gold Standard.",
            }
          : contractPick === "zerocap"
            ? // Free sliders (F1): the split rule alone decides; only the
              // chain fact can refuse the pick.
              zerocapUnavailable !== null
              ? { code: "CONTRACT_UNAVAILABLE", message: zerocapUnavailable }
              : null
          : contractPick === "bigred"
            ? !bigRedButton
              ? { code: "CONTRACT_UNAVAILABLE", message: CURVE_CAPABILITY_COPY.bigRedUnavailable }
              : split.holdersBps !== 0
                ? { code: "CONTRACT_UNAVAILABLE", message: "Big Red keeps holders at 0 — the holders share must be 0 bps." }
                : split.devBps === 0
                  ? {
                      code: "CONTRACT_UNAVAILABLE",
                      message:
                        "Big Red redirects your dev share, and this split gives the dev 0 bps — give yourself a share on the slider.",
                    }
                  : null
            : goldUnavailable
              ? { code: "CONTRACT_UNAVAILABLE", message: CURVE_CAPABILITY_COPY.goldUnavailable }
              : split.holdersBps === 0
                ? {
                    code: "CONTRACT_UNAVAILABLE",
                    message:
                      "Gold Standard reflects a share to your holders — give holders at least 1 bps on the slider.",
                  }
                : null;
  const contractRefusal = refuseContract();
  const contractValid = contractRefusal === null;

  // ── PRE-LAUNCH MARKETING (§3.7) ──
  const marketingFarmed = marketingMode !== "CURATED";
  /** The hashtag, through the one normaliser — required for Open and
   *  Whitelist (the hashtag is the only way in), never sent for Curated. */
  const hashtagVerdict = inspectHashtag(marketingHashtag);
  const hashtagTag = marketingFarmed && hashtagVerdict.ok ? hashtagVerdict.tag : null;
  // THE PRE-SIGNATURE AVAILABILITY CHECK, LIVE (review spec#1): the ticker in
  // EVERY mode, the tag for the farmed modes. The allocation is minted by the
  // create, before the metadata route registers anything, so a taken ticker
  // or tag found only afterwards is a vault that can never be published and
  // burns (audit high #2). The pipeline asks the same route again before any
  // signature; this one is so the creator hears it while typing. Debounced
  // like the @handle check at signup; the verdict is stamped with the key it
  // answers so a reply about the previous keystroke is never shown.
  const availabilityKey =
    marketingOn && tickerValid && (!marketingFarmed || hashtagTag)
      ? `${ticker.toUpperCase()}|${hashtagTag ?? ""}`
      : null;
  useEffect(() => {
    if (!availabilityKey) {
      setHashtagCheck(null);
      return;
    }
    const key = availabilityKey;
    const [tickerPart, tagPart] = key.split("|");
    let alive = true;
    setHashtagCheck({ key, status: "checking" });
    const couldNot = "Couldn't check availability — it is checked again before you sign.";
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ ticker: tickerPart });
      if (tagPart) qs.set("tag", tagPart);
      fetch(`/api/marketing/hashtag/check?${qs.toString()}`, {
        cache: "no-store",
        credentials: "same-origin",
      })
        .then(async (r) => {
          const body = (await r.json().catch(() => null)) as {
            available?: boolean;
            code?: string;
            reason?: string;
          } | null;
          if (!alive) return;
          if (body?.available === true) setHashtagCheck({ key, status: "available" });
          else if (body?.available === false && body.code)
            setHashtagCheck({ key, status: "unavailable", code: body.code, reason: body.reason });
          // A flood limit, a 503 or a body we cannot read is "we could not
          // check" — never "taken".
          else setHashtagCheck({ key, status: "error", reason: couldNot });
        })
        .catch(() => {
          if (alive) setHashtagCheck({ key, status: "error", reason: couldNot });
        });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [availabilityKey]);
  const availability = hashtagCheck && hashtagCheck.key === availabilityKey ? hashtagCheck : null;

  // ── FOUNDER-CURATED SLICES ──
  // Each row: an @handle (resolved by the server to the wallet it will pay,
  // shown beside the handle before anything is signed — §3.3 Trust) or a
  // pasted Solana wallet, and its slice in percent of SUPPLY. The rules are
  // the pipeline's (MARKETING_SLICES): at least one slice, each ≥ 1 bps,
  // Σ ≤ the allocation, no wallet twice, never the founder's own wallet.
  const sliceViews = sliceRows.map((row) => {
    const who = row.who.trim();
    const bps = slicePctToBps(row.pct);
    let handle: string | null = null;
    let wallet: string | null = null;
    let issue: string | null = null;
    let resolving = false;
    let retryable = false;
    if (!who) {
      issue = "Add an @handle or a wallet.";
    } else if (who.startsWith("@")) {
      const h = normalizeHandle(who);
      if (!isValidHandle(h)) {
        issue = "That isn't a valid @handle.";
      } else {
        handle = h;
        const res = handleResolutions[h];
        if (!res || res.status === "resolving") resolving = true;
        else if (res.status === "ok") wallet = res.wallet;
        else {
          issue = res.reason;
          // "Could not resolve" (a transport or sign-in failure) can be asked
          // again; a refusal ("that's you", "no wallet") cannot.
          retryable = res.status === "error";
        }
      }
    } else if (REFERRAL_SOLANA_SHAPE.test(who)) {
      wallet = who;
    } else {
      issue = "Paste a Solana wallet address, or type @ and a Sigma handle.";
    }
    if (!issue && wallet && sigma.walletAddress && wallet === sigma.walletAddress) {
      issue = "That's your own wallet — the founder can't take a slice.";
    }
    // A PASTED wallet is checked against every wallet of the signed-in
    // account (the route's `self`), not only the connected one — and the row
    // is not valid until that answer is in, so Create cannot sign over it.
    if (!issue && wallet && !handle) {
      const chk = walletChecks[wallet];
      if (!chk || chk.status === "checking") resolving = true;
      else if (chk.status === "self") issue = "That's one of your own wallets — the founder can't take a slice.";
      else if (chk.status === "error") {
        issue = chk.reason;
        retryable = true;
      }
    }
    if (!issue && !resolving) {
      if (row.pct.trim() === "") issue = "Set its slice of supply.";
      else if (bps === null) issue = "A slice is a percent of supply: at least 0.01%, two decimals at most.";
    }
    return { ...row, handle, wallet, bps, issue, resolving, retryable };
  });
  // No wallet twice (two handles can resolve to one wallet) and no handle
  // twice — one slice per recipient.
  {
    const walletCount = new Map<string, number>();
    const handleCount = new Map<string, number>();
    for (const v of sliceViews) {
      if (v.wallet) walletCount.set(v.wallet, (walletCount.get(v.wallet) ?? 0) + 1);
      if (v.handle) handleCount.set(v.handle, (handleCount.get(v.handle) ?? 0) + 1);
    }
    for (const v of sliceViews) {
      if (v.issue) continue;
      if ((v.wallet && (walletCount.get(v.wallet) ?? 0) > 1) || (v.handle && (handleCount.get(v.handle) ?? 0) > 1)) {
        v.issue = "Listed twice — each wallet takes one slice.";
      }
    }
  }
  const sliceTotalBps = sliceViews.reduce((t, v) => t + (v.bps ?? 0), 0);
  const slicesResolving = sliceViews.some((v) => v.resolving);
  const slicesOverAllocation = sliceTotalBps > marketingBps;
  const slicesValid =
    sliceViews.length > 0 &&
    !slicesResolving &&
    sliceViews.every((v) => v.issue === null && v.wallet !== null && v.bps !== null) &&
    sliceTotalBps > 0 &&
    !slicesOverAllocation;
  /** Handles that have no resolution yet — resolved together, debounced. A
   *  sorted, comma-joined STRING so the effect re-runs on a change of set,
   *  not on every render. */
  const pendingHandleKey = Array.from(
    new Set(
      sliceViews
        .filter((v) => v.handle !== null && !handleResolutions[v.handle])
        .map((v) => v.handle as string)
    )
  )
    .sort()
    .join(",");
  /** Pasted wallets with no `self` answer yet — the same debounced batch. */
  const pendingWalletKey = Array.from(
    new Set(
      sliceViews
        .filter((v) => v.handle === null && v.wallet !== null && v.wallet !== sigma.walletAddress && !walletChecks[v.wallet])
        .map((v) => v.wallet as string)
    )
  )
    .sort()
    .join(",");
  /** POST /api/marketing/resolve — creator-authenticated; the server's own
   *  marketing rule (resolveWalletForUser on Solana), so the wallet shown is
   *  the wallet paid; and, for each PASTED wallet, whether it is one of the
   *  caller's own (`wallets` → `walletResults: [{ wallet, self }]`). A
   *  transport failure is "could not resolve / check", never a refusal and
   *  never a pass: an unchecked pasted wallet keeps its row invalid. */
  async function resolveSliceRecipients(
    handles: string[],
    wallets: string[]
  ): Promise<{ handles: Record<string, HandleResolution>; wallets: Record<string, WalletCheck> }> {
    // The route takes at most RESOLVE_BATCH entries per call, handles and
    // wallets COMBINED (it pairs handles with wallets, so it is deliberately
    // narrow); a longer slice table is resolved in batches rather than
    // refused whole — handles first, then wallets, RESOLVE_BATCH at a time.
    if (handles.length + wallets.length > RESOLVE_BATCH) {
      const out = { handles: {} as Record<string, HandleResolution>, wallets: {} as Record<string, WalletCheck> };
      const entries = [
        ...handles.map((h) => ({ kind: "handle" as const, v: h })),
        ...wallets.map((w) => ({ kind: "wallet" as const, v: w })),
      ];
      for (let i = 0; i < entries.length; i += RESOLVE_BATCH) {
        const chunk = entries.slice(i, i + RESOLVE_BATCH);
        const part = await resolveSliceRecipients(
          chunk.filter((e) => e.kind === "handle").map((e) => e.v),
          chunk.filter((e) => e.kind === "wallet").map((e) => e.v)
        );
        Object.assign(out.handles, part.handles);
        Object.assign(out.wallets, part.wallets);
      }
      return out;
    }
    const out = { handles: {} as Record<string, HandleResolution>, wallets: {} as Record<string, WalletCheck> };
    if (handles.length === 0 && wallets.length === 0) return out;
    const couldNot = "Couldn't resolve this handle — try again.";
    const couldNotCheck = "Couldn't check whether this wallet is yours — try again.";
    try {
      const r = await fetch("/api/marketing/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(wallets.length > 0 ? { handles, wallets } : { handles }),
      });
      const body = (await r.json().catch(() => null)) as {
        results?: { handle: string; wallet: string | null; self: boolean; reason?: string }[];
        walletResults?: { wallet: string; self: boolean }[];
      } | null;
      if (!r.ok || !body) {
        const reason = r.status === 401 ? "Sign in to resolve @handles." : couldNot;
        const walletReason = r.status === 401 ? "Sign in to check pasted wallets." : couldNotCheck;
        for (const h of handles) out.handles[h] = { status: "error", reason };
        for (const w of wallets) out.wallets[w] = { status: "error", reason: walletReason };
        return out;
      }
      for (const h of handles) {
        const hit = Array.isArray(body.results) ? body.results.find((x) => normalizeHandle(x.handle) === h) : undefined;
        if (!hit) out.handles[h] = { status: "error", reason: couldNot };
        else if (hit.self) out.handles[h] = { status: "refused", reason: "That's you — the founder can't take a slice." };
        else if (!hit.wallet)
          out.handles[h] = { status: "refused", reason: hit.reason ?? `@${h} has no Solana wallet on Sigma yet.` };
        else out.handles[h] = { status: "ok", wallet: hit.wallet };
      }
      for (const w of wallets) {
        // A wallet the route did not answer for is UNCHECKED — never "not yours".
        const hit = Array.isArray(body.walletResults)
          ? body.walletResults.find((x) => x.wallet === w && typeof x.self === "boolean")
          : undefined;
        out.wallets[w] = !hit ? { status: "error", reason: couldNotCheck } : hit.self ? { status: "self" } : { status: "ok" };
      }
    } catch {
      for (const h of handles) out.handles[h] = { status: "error", reason: couldNot };
      for (const w of wallets) out.wallets[w] = { status: "error", reason: couldNotCheck };
    }
    return out;
  }
  useEffect(() => {
    if (!marketingOn || marketingMode !== "CURATED" || (!pendingHandleKey && !pendingWalletKey)) return;
    const handles = pendingHandleKey ? pendingHandleKey.split(",") : [];
    const wallets = pendingWalletKey ? pendingWalletKey.split(",") : [];
    // Only the TIMER is cancelled on a change: once sent, a reply is written
    // whatever the table looks like by then (it is keyed by handle / wallet,
    // so it can only ever describe what it was asked about).
    const timer = setTimeout(() => {
      setHandleResolutions((prev) => {
        const next = { ...prev };
        for (const h of handles) next[h] = { status: "resolving" };
        return next;
      });
      setWalletChecks((prev) => {
        const next = { ...prev };
        for (const w of wallets) next[w] = { status: "checking" };
        return next;
      });
      void resolveSliceRecipients(handles, wallets).then((out) => {
        setHandleResolutions((prev) => ({ ...prev, ...out.handles }));
        setWalletChecks((prev) => ({ ...prev, ...out.wallets }));
      });
    }, 500);
    return () => clearTimeout(timer);
    // resolveSliceRecipients reads nothing from render state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketingOn, marketingMode, pendingHandleKey, pendingWalletKey]);
  /** Ask again for a row whose answer was "could not" — a handle or a pasted
   *  wallet (the two key spaces cannot collide: a handle is lowercase with no
   *  base58-only shape, and clearing a missing key is a no-op). */
  function retrySliceHandle(key: string) {
    setHandleResolutions((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setWalletChecks((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  /** Why step 3's toggle is locked, or null when it can be switched on. The
   *  order is the order a creator can fix them in: the chain, the curve, the
   *  pick. Robinhood says "Solana-only for now" and nothing more — the
   *  EVM-side promise this card used to make is not a built contract. */
  const marketingLock: { badge: string; reason: string } | null = isRobinhood
    ? { badge: "Solana only", reason: "Pre-launch marketing is Solana-only for now." }
    : !isCurveToken
      ? {
          badge: "Needs a curve",
          reason:
            "A fixed-raise presale charges no trade fee, so it has nothing to reflect and no paper-hands tax to route. Turn on Whitelist Only Bonding Curve, or launch a Fair Launch, to add pre-launch marketing.",
        }
      : contractPick === null
        ? { badge: "Pick a contract first", reason: "Pick a contract first — pre-launch marketing unlocks once step 1 has one." }
        : null;
  const hashtagInputId = useId();
  /** The picker's availability, with the launch's split as context (O6: a
   *  holders share greys every pair it cannot ride on). Memoised so the
   *  picker's own memo of its rows does not recompute every render. */
  const pairAvailabilityFor = useCallback(
    (p: PairRow) => availabilityForPair(p, { holdersShare: split.holdersBps > 0 }),
    [split.holdersBps]
  );

  /** The founder's bounds (P2, P4): 1–20% in whole percents, 24 h–21 d; the
   *  hashtag for the farmed modes; the slices for Curated; and no ticker or
   *  tag the availability check has already said is taken. */
  const marketingValid =
    !marketingOn ||
    (isValidMarketingBps(marketingBps) &&
      isValidMarketingWindow(marketingWindowSeconds) &&
      (marketingFarmed ? hashtagTag !== null : slicesValid) &&
      availability?.status !== "unavailable");

  const valid =
    nameValid &&
    tickerValid &&
    taglineValid &&
    descriptionValid &&
    agentValid &&
    whitelistValid &&
    splitValid &&
    referralValid &&
    hourValid &&
    holdersOnPairValid &&
    bigRedValid &&
    contractValid &&
    marketingValid &&
    communityMinHoldValid &&
    // ⚠️ GATED BEFORE THE CHAIN, NOT AFTER IT. Both images are required by
    // POST /api/launchpad/metadata — but that POST runs AFTER the mint has
    // confirmed, so a launch missing one would be minted, paid for, and then
    // rejected: live on chain and invisible in Sigma, with no row, no art, and
    // (on a whitelist presale) an on-chain root no buyer can prove against.
    // Refusing at submit is what makes the server requirement safe to have.
    !!mediaFile &&
    !!bannerFile &&
    // Whitelist Only Bonding Curve (there is no creation fee to waive — we earn
    // from trading fees instead), so the non-refundable ack only gates a
    // plain fixed presale.
    true /* fee ack removed: no creation fee is charged — see the notice above */;

  // Add one-or-more @handles from the current input (supports comma- or
  // space-separated paste). Normalizes, validates, de-dupes against the
  // existing list; silently drops invalid/dupes so the chip row stays
  // clean.
  function commitWhitelistInput() {
    const candidates = whitelistInput.split(/[\s,]+/);
    setWhitelistHandles((prev) => {
      const next = [...prev];
      const seen = new Set(prev);
      for (const c of candidates) {
        const h = normalizeHandle(c);
        if (h && isValidHandle(h) && !seen.has(h)) {
          seen.add(h);
          next.push(h);
        }
      }
      return next;
    });
    setWhitelistInput("");
  }

  function removeWhitelistHandle(handle: string) {
    setWhitelistHandles((prev) => prev.filter((h) => h !== handle));
  }

  /**
   * The Robinhood launch, end to end.
   *
   * Kept out of handleSubmit's Solana gates on purpose: `sigma.configured` and
   * `sigma.ready` are about the Solana program id and a connected Solana
   * wallet, and a Robinhood launch needs neither.
   */
  async function submitRobinhood(bigRedTrigger: EvmBigRedTrigger | null, bigRedTargetUsd: number | null) {
    // A market from the last submit is live but unrecorded: submitting again
    // would deploy (and pay for) a SECOND market. Point at the retry instead.
    if (pendingEvmRecord) {
      setError(evmRecordFailureMessage(pendingEvmRecord.token, null, true));
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      // Upload the art FIRST. The record route requires both URLs, and a
      // market that is already on chain with no profile page to link is the
      // one outcome worth an extra round trip to avoid.
      setEvmStep("Uploading your artwork…");
      const uploadOne = async (file: File | null, what: string): Promise<string> => {
        if (!file) throw new Error(`A ${what} is required.`);
        const form = new FormData();
        form.append("file", file);
        const r = await fetch("/api/launchpad/upload", { method: "POST", body: form });
        if (!r.ok) throw new Error(`${what} upload failed.`);
        const j = (await r.json()) as { publicUrl?: string };
        if (!j.publicUrl) throw new Error(`${what} upload returned no URL.`);
        return j.publicUrl;
      };
      const uploadedImageUrl = await uploadOne(mediaFile, "main graphic");
      const uploadedBannerUrl = await uploadOne(bannerFile, "banner");

      setEvmStep(
        split.holdersBps > 0
          ? "Deploying your market and its Gold token on Robinhood…"
          : "Deploying your market on Robinhood…"
      );
      // The timer, to the CONTRACT. It was previously sent only to the record
      // route, which stamped a launchOpensAt the chain knew nothing about — the
      // program was the authority on paper and the database was the authority in
      // fact. The contract now stamps tradingStartsAt and refuses every swap
      // before it; this is the value it stamps from.
      const delaySeconds = launchTimerHours * 3600;
      // ONE create since the pivot (§6.6): the split, the team wallet, the
      // hour and Big Red in the SAME transaction. The curve deploys the Gold
      // token when holders have a share (the plain token otherwise), writes
      // `splits[token]` once (no setter), deploys the Big Red vault when the
      // buyback share is non-zero and pins Market.bigRed. The team wallet
      // needs no second transaction any more — nothing can land apart from
      // the launch. The hook runs `validateLaunchSplit` against the creator's
      // own wallet before encoding, so no revert is reached with their gas;
      // it refuses before signing while NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM is
      // unset. ⚠️ The arming expression is the one verify-bigred C1 pins —
      // Big Red's OWN field, never another feature's.
      const teamWallet = split.teamBps > 0 ? referralWallet : null;
      const hourUtc = split.holdersBps > 0 ? goldHourUtc : NO_GOLD_HOUR;
      const res = await evmLaunch.createSplitLaunch({
        name: name.trim(),
        symbol: ticker.toUpperCase(),
        delaySeconds,
        hourUtc,
        teamWallet: teamWallet as `0x${string}` | null,
        teamBps: split.teamBps,
        devBps: split.devBps,
        holdersBps: split.holdersBps,
        bigRed: {
          buybackBps: bigRedButton ? bigRedBuybackBps : 0,
          // In the MARKET'S quote units (wei on native ETH), worked out in
          // handleSubmit by evmBigRedTriggerRaw; null in Manual mode. The hook
          // refuses a trigger whose quote is not this market's.
          autoTrigger: bigRedButton && bigRedMode === "TARGET_MCAP" ? bigRedTrigger : null,
        },
        quoteKey: quoteAssetKey,
      });

      setEvmStep("Recording your launch…");
      const recordBody = JSON.stringify({
          chain: "robinhood",
          contractAddress: res.token,
          creatorAddress: res.creator,
          txHash: res.txHash,
          // The open time AS THE CHAIN COMPUTED IT, from the block the launch
          // landed in. The server used to derive its own from launchTimerHours and
          // Date.now(), which is a second answer to a question the contract had
          // already answered — and the two drift by however long the tx sat in the
          // mempool. The contract is the authority; this is it being read, not
          // re-derived.
          tradingStartsAt: res.tradingStartsAt,
          name: name.trim(),
          ticker: ticker.toUpperCase(),
          tagline: tagline.trim(),
          description: description.trim(),
          imageUrl: uploadedImageUrl,
          bannerUrl: uploadedBannerUrl,
          launchTimerHours,
          // Always 0 here: pre-launch marketing is Solana-only for now (step 3
          // is locked on Robinhood) and the record route answers 400
          // MARKETING_SOLANA_ONLY to anything else. A toggle left on from a
          // Solana draft must not turn a successful Robinhood launch into a
          // failed record.
          marketingAllocationBps: 0,
          // ── THE COMMUNITY CONTROLS AND THE SOCIALS, ON THIS CHAIN TOO (§3.2,
          // review spec#8). This body used to carry none of them, and the
          // route wrote a hardcoded 0 gate — so a Robinhood creator who turned
          // the chat off still got a chat, and one who picked No gate still
          // got a gate. The minimum hold is raw at the ERC-20's 18 decimals,
          // as a decimal string (BigInt math, never a Number).
          chatEnabled,
          gated,
          communityMinHoldRaw: communityMinHoldRawFor("robinhood"),
          twitterUrl: twitter.trim() || undefined,
          telegramUrl: telegram.trim() || undefined,
          websiteUrl: website.trim() || undefined,
          // ── THE SPLIT, as signed into createLaunchSplit (pivot §6.6) ──
          // The route re-validates the sum and the wallet rule through the
          // same `validateLaunchSplit` and reads `splits(token)` back, so
          // what is recorded is what was deployed.
          teamBps: split.teamBps,
          devBps: split.devBps,
          holdersBps: split.holdersBps,
          // The Golden Hour, only with a holders share — the chain holds
          // NO_GOLD_HOUR otherwise and the column stays null.
          goldHourUtc: split.holdersBps > 0 ? goldHourUtc : undefined,
          // Big Red: armed at creation, the curve deployed the vault.
          bigRedButton,
          // The USD target the creator typed; the chain holds its conversion
          // into the market's quote units at the rate of the signing moment.
          bigRedMode: bigRedButton ? bigRedMode : undefined,
          bigRedTargetMcapUsd:
            bigRedButton && bigRedMode === "TARGET_MCAP" && bigRedTargetUsd != null ? bigRedTargetUsd : undefined,
          bigRedBuybackBps: bigRedButton ? bigRedBuybackBps : undefined,
          // Refused above, so always false — sent so the body shape is the
          // same one the route reads for every chain.
          tokenizedAgent: agentEnabled,
          // The market's quote — the same key the trigger was converted for
          // and the hook checked (native ETH on the shared curve).
          quoteAssetKey,
          // The team wallet (`referralWallet` on the wire, F5). The route
          // re-runs the badge check before it persists this, exactly as the
          // Solana metadata route does — one rule, one implementation, both
          // chains.
          referralWallet: teamWallet ?? undefined,
        });
      let saved: Response;
      try {
        saved = await postEvmRecord(recordBody);
      } catch (netErr) {
        // Network fault on the record POST: the market is live and the same
        // body can still be recorded, so keep it for Retry recording.
        setPendingEvmRecord({ token: res.token, txHash: res.txHash, body: recordBody });
        throw new Error(
          evmRecordFailureMessage(res.token, { message: netErr instanceof Error ? netErr.message : String(netErr) }, true)
        );
      }
      if (!saved.ok) {
        const body = (await saved.json().catch(() => null)) as { error?: string; message?: string } | null;
        // The market EXISTS on chain at this point. Say so, give the address,
        // and — when the refusal is the kind a retry can clear — keep the
        // body so "Retry recording" can re-post it. Telling a creator their
        // launch "failed" when it is live and taking trades would be the
        // worse error by far; offering a retry that fails the same way every
        // time is the next worst.
        const retryable = isTransientEvmRecordFailure(saved.status, body);
        if (retryable) setPendingEvmRecord({ token: res.token, txHash: res.txHash, body: recordBody });
        throw new Error(evmRecordFailureMessage(res.token, body, retryable));
      }
      await finishEvmRecord(saved, res.token, res.txHash);
      setEvmStep(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Robinhood launch failed.");
      setEvmStep(null);
    } finally {
      setSubmitting(false);
    }
  }

  /** POST a Robinhood launch's record body. One definition for the first try
   *  and every retry, so a retry is the same request, byte for byte. */
  function postEvmRecord(body: string): Promise<Response> {
    return fetch("/api/launchpad/evm/record", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body,
    });
  }

  /** Which record refusals a re-post of the SAME body can clear: RPC lag
   *  (the route's chain read trails the receipt), a server or network fault,
   *  an expired session, rate limiting. Everything else — TERMS_MISMATCH,
   *  CREATOR_MISMATCH, the team-wallet verdicts, INVALID_BODY — is decided
   *  by the body and the chain, so it fails identically every time. */
  function isTransientEvmRecordFailure(status: number, body: { error?: string } | null): boolean {
    if (status >= 500 || status === 401 || status === 429) return true;
    const code = body?.error;
    return code === "CHAIN_UNREACHABLE" || code === "NOT_A_SIGMA_MARKET";
  }

  function evmRecordFailureMessage(
    token: string,
    body: { error?: string; message?: string } | null,
    retryable: boolean
  ): string {
    const reason = body?.message ? `: ${body.message}` : body?.error ? ` (${body.error})` : "";
    return retryable
      ? `Your market is live at ${token}, but Sigma could not record it${reason}. ` +
          `Nothing was charged again — use Retry recording below, and save that address.`
      : `Your market is live at ${token}, but Sigma refused to record it${reason}. ` +
          `Retrying the same record will not help, so there is no retry here — save that address.`;
  }

  /** The recorded launch's success pane — the same for the first try and a
   *  retry. */
  async function finishEvmRecord(saved: Response, token: string, txHash: string) {
    // The 200 body carries the campaign verdict (§8.8). A missing key — the
    // idempotent `alreadyRecorded` answer — or an unparseable body stays
    // null = unknown; the pane must not read either as "registered".
    const recorded = (await saved.json().catch(() => null)) as {
      marketing?: { registered: boolean; reason?: string } | null;
    } | null;
    setPendingEvmRecord(null);
    // `mint` carries the market's identity on whichever chain it lives on:
    // a base58 mint on Solana, the ERC-20 address on Robinhood. Same field,
    // same meaning — the success pane needs no chain branch.
    setSuccess({
      mint: token,
      signature: txHash,
      evmChain: "ROBINHOOD",
      marketing: recorded?.marketing ?? null,
      // Mirrors the hardcoded `marketingAllocationBps: 0` in the body.
      marketingRequested: false,
    });
  }

  /** Re-post the kept record body for a market that is already live. */
  async function retryEvmRecord() {
    const pending = pendingEvmRecord;
    if (!pending || retryingEvmRecord) return;
    setRetryingEvmRecord(true);
    try {
      const saved = await postEvmRecord(pending.body);
      if (!saved.ok) {
        const body = (await saved.json().catch(() => null)) as { error?: string; message?: string } | null;
        const retryable = isTransientEvmRecordFailure(saved.status, body);
        // A deterministic refusal on retry ends the retry loop: drop the kept
        // body (and with it the button and the submit block).
        if (!retryable) setPendingEvmRecord(null);
        setError(evmRecordFailureMessage(pending.token, body, retryable));
        return;
      }
      setError(null);
      await finishEvmRecord(saved, pending.token, pending.txHash);
    } catch (e) {
      // Network fault: the same body can still succeed.
      setError(evmRecordFailureMessage(pending.token, { message: e instanceof Error ? e.message : String(e) }, true));
    } finally {
      setRetryingEvmRecord(false);
    }
  }

  /** `firstBuyChoice` is the FirstBuyModal's answer: undefined on the form's
   *  own submit (the modal has not been asked yet), 0 for Skip, the SOL
   *  amount for Buy & Create. Every check below runs again on the answer. */
  async function handleSubmit(e?: React.FormEvent, firstBuyChoice?: number) {
    e?.preventDefault();
    if (!valid) return;

    // ── THE QUOTE ASSET MUST BE ONE THE PROGRAM CAN HOLD ────────────────────
    // The picker disables unselectable rows, but a `disabled` attribute is a
    // DOM affordance, not a gate: it is absent from a replayed submit, a
    // scripted click, or any future caller that sets this state directly. The
    // authority for "can this be the quote" is the same derivation the picker
    // renders from, so ask it again here rather than trusting the button.
    // The same context the picker was handed (a holders share greys every
    // pair it cannot ride on), and the same per-chain rows.
    {
      const picked = pairRowsFor(launchChain).find((p) => p.key === quoteAssetKey);
      if (!picked) {
        setError(`Unknown quote asset "${quoteAssetKey}". Pick a pair to continue.`);
        return;
      }
      const avail = availabilityForPair(picked, { holdersShare: split.holdersBps > 0 });
      if (!avail.selectable) {
        // The registry's own words, never a message invented here — so the
        // reason a creator reads is the reason the chain would give.
        setError(
          `${picked.symbol} can't be the pair: ${avail.reasons.map((r) => r.replace(/\.\s*$/, "")).join("; ")}.`
        );
        return;
      }
    }
    // ⚠️ CHAIN BRANCH BEFORE THE SOLANA GATES. `sigma.configured` and
    // `sigma.ready` are about the SOLANA program id and a connected Solana
    // wallet; a Robinhood launch needs neither. Leaving the branch below them
    // meant a deployment without the Solana env — or a user with only an EVM
    // wallet — could never create a Robinhood token, and the error message
    // named Solana env vars that had nothing to do with what they picked.

    // ── THE SPLIT, AGAIN, AT SUBMIT (pivot §6.7) ──
    // The sum rule a second time — `valid` gated the button on it live, but a
    // replayed submit or a scripted click does not read the button — then the
    // WHOLE input rule the chain applies (the sum, the wallet rule, the hour,
    // the pair, the fixed presale, the marketing bounds), in the program's
    // order, through the one function the pipeline, the EVM hook and both
    // write routes run. A refusal here is the refusal the chain would make,
    // before a mint is consumed or a wallet prompt is shown. `presaleFixed`
    // is the pipeline's own reading: a presale with no whitelist handles.
    if (!splitSumIsValid(split, launchChain)) {
      setError(
        `Team ${split.teamBps} + Dev ${split.devBps} + Holders ${split.holdersBps} = ${
          split.teamBps + split.devBps + split.holdersBps
        } of ${leg} bps — the three shares must add up to exactly ${leg}.`
      );
      return;
    }
    // ── THE PICK, AGAIN, AT SUBMIT (§3.1) ── the live verdict a second time,
    // on the state: a pick whose promise does not hold (Big Red not armed,
    // Gold Standard with no holders share) is refused, never sent as a plain
    // split.
    {
      const refusal = refuseContract();
      if (refusal) {
        setError(`${refusal.message} (${refusal.code})`);
        return;
      }
    }
    const teamWallet = split.teamBps > 0 ? referralWallet : null;
    const hourUtc = split.holdersBps > 0 ? goldHourUtc : NO_GOLD_HOUR;
    // Pre-launch marketing as sent (§3.4 MarketingInput): the hashtag only
    // for the farmed modes, the slices only for Founder-curated — points are
    // bps of SUPPLY, the handle kept beside its wallet for the record route.
    const curatedSlices: MarketingSlice[] | null =
      marketingOn && marketingMode === "CURATED"
        ? sliceViews.map((v) =>
            v.handle
              ? { wallet: v.wallet as string, points: v.bps as number, handle: v.handle }
              : { wallet: v.wallet as string, points: v.bps as number }
          )
        : null;
    const marketing: MarketingInput | null = marketingOn
      ? {
          bps: marketingBps,
          windowSeconds: marketingWindowSeconds,
          mode: marketingMode,
          hashtag: marketingFarmed ? hashtagTag : null,
          slices: curatedSlices,
        }
      : null;
    const pendingHandle = normalizeHandle(whitelistInput);
    const allHandles =
      pendingHandle && isValidHandle(pendingHandle)
        ? Array.from(new Set([...whitelistHandles, pendingHandle]))
        : whitelistHandles;
    const presaleFixed = isPresale && !(whitelistCurve && allHandles.length > 0);
    {
      const refusal = validateLaunchSplit({
        chain: launchChain,
        split,
        teamWallet,
        // The curve refuses the creator's own wallet as the team wallet (the
        // dev share already pays them). Solana's is known here; the EVM hook
        // checks its own embedded wallet before encoding.
        creatorWallet: isRobinhood ? null : sigma.walletAddress,
        hourUtc,
        pairMarket,
        presaleFixed,
        marketing,
      });
      if (refusal) {
        setError(refusal.message);
        return;
      }
    }

    // ── BIG RED'S CONFIG, BEFORE EITHER CHAIN ──
    // O3: Big Red redirects the DEV share only — a split that gives the dev
    // 0 bps has nothing to redirect, and both chains refuse it
    // (BigRedNothingToRedirect). The contract refusal above already holds a
    // Big Red pick to it; this guards the state in case a submit races it.
    if (bigRedButton && split.devBps === 0) {
      setError(
        "Big Red redirects your dev share, and this split gives the dev 0 bps — there is nothing to redirect. Give the dev a share, or pick Gold Standard."
      );
      return;
    }
    // The buyback split is written on chain on BOTH chains: Robinhood's curve
    // takes it as the `immutable buybackBps` inside createLaunchSplit, and
    // Solana sends it in configure_big_red right after the launch (spec
    // §1.3). A bad value is not a validation nit — on Robinhood it is
    // permanent — so refuse rather than round it into something the creator
    // did not choose. The range control cannot produce an out-of-range value;
    // this guards the state, not the control (a `disabled` or `min`/`max`
    // attribute is a DOM affordance, not a gate).
    if (bigRedButton && !(bigRedBuybackBps >= BIG_RED_BUYBACK_BPS_MIN && bigRedBuybackBps <= BIG_RED_BUYBACK_BPS_MAX)) {
      setError("Big Red's buyback share must be between 1% and 100%.");
      return;
    }
    // A target mode with no target would reach the chain as target 0 — which
    // the program reads as MANUAL — while the row said TARGET_MCAP. Ask
    // instead of silently downgrading the mode.
    const bigRedTargetNum = parseInt(bigRedTargetMcap, 10);
    const bigRedTargetValid = Number.isFinite(bigRedTargetNum) && bigRedTargetNum > 0;
    if (bigRedButton && bigRedMode === "TARGET_MCAP" && !bigRedTargetValid) {
      setError("Enter a target market cap for Big Red, or switch it to Manual trigger.");
      return;
    }

    if (isRobinhood) {
      // Refuse rather than drop. submitRobinhood() carries only the fields the
      // EVM contract has; a presale or a Tokenized Agent picked here would
      // vanish at submit and the creator would never be told. The split, the
      // team wallet, the Golden Hour and Big Red are all supported — the one
      // create carries them.
      const unsupported: string[] = [];
      if (isPresale) unsupported.push("presale mode");
      // Big Red IS supported on Robinhood — the curve deploys the vault in the
      // same transaction, auto-trigger included (converted below).
      if (agentEnabled) unsupported.push("Tokenized Agent");
      if (degen) unsupported.push("Degen Mode");
      if (unsupported.length > 0) {
        setError(
          `Not available on Robinhood yet: ${unsupported.join(", ")}. ` +
            `Turn them off, or switch the chain back to Solana.`
        );
        return;
      }
      // ── BIG RED'S TRIGGER, IN THE MARKET'S QUOTE UNITS ──
      // The vault's `autoTriggerMarketCap` is immutable and compared against
      // the pool's TWAP market cap in quote base units: wei on native ETH, the
      // token's own base units on an ERC-20 quote. Converted once, here, at
      // the live rate; with no rate there is no honest conversion and the
      // launch is refused rather than signed as manual.
      // ⚠️ THE RATE IS READ FRESH HERE, NOT FROM THE DISPLAY HOOK. The hook
      // keeps its last good price through an oracle outage; a rate that old
      // signed into an immutable trigger is wrong forever, so a native quote
      // is converted only at a rate fetched within IMMUTABLE_RATE_MAX_AGE_MS.
      let bigRedTrigger: EvmBigRedTrigger | null = null;
      if (bigRedButton && bigRedMode === "TARGET_MCAP") {
        if (!evmMarketQuote) {
          setError(`Unknown quote asset "${quoteAssetKey}". Pick a pair to continue.`);
          return;
        }
        const t = evmBigRedTriggerRaw({
          quote: evmMarketQuote,
          targetMcapUsd: bigRedTargetNum,
          quoteUsd: evmQuoteUsdPrice(
            evmMarketQuote,
            evmMarketQuote.class === "native" ? readFreshNativeUsdSync("robinhood") : null
          ),
        });
        if (!t.ok) {
          setError(`${t.reason} Try again shortly, or switch Big Red to Manual trigger.`);
          return;
        }
        bigRedTrigger = t.trigger;
      }
      await submitRobinhood(bigRedTrigger, bigRedTrigger ? bigRedTargetNum : null);
      return;
    }
    if (!sigma.configured) {
      setError(
        `Launchpad not configured in this environment. Set ${sigma.missingEnvKeys.join(
          ", "
        )} in .env, then restart.`
      );
      return;
    }
    if (!sigma.ready) {
      try {
        await sigma.connect();
      } catch (err) {
        setError(
          err instanceof Error
            ? `Wallet connect failed: ${err.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }

    // ── THE FIRST-BUY QUESTION, LAST, BEFORE ANYTHING IS SIGNED ──
    // Asked only where a first buy can land: a fair launch (a presale has no
    // curve to buy), a SOL-paired market (a pair market's buy is buy_v2 in
    // the pair asset — FIRST_BUY_ON_PAIR_MARKET) and not Zero Capital, whose
    // create carries none (launchPipeline sends 0). A launch timer no longer
    // excludes it (founder 2026-11-06): the creator's buy bundled with the
    // create is the one buy the program admits before the open. Everywhere
    // else the launch goes ahead with 0, exactly as before. Cancel returns
    // here with nothing created; Skip and Buy & Create re-enter with the answer.
    if (firstBuyChoice === undefined && firstBuyEligible) {
      setFirstBuyOpen(true);
      return;
    }
    const firstBuySol = firstBuyEligible ? Math.max(0, firstBuyChoice ?? 0) : 0;

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    setCurrentStep(null);


    // Normalize Big Red config once — present only when Big Red is ARMED;
    // targetMcapUsd is set only in TARGET_MCAP mode (validated positive
    // above), else null (MANUAL never carries a target). The buyback split
    // rides with it: the pipeline sends all three to configure_big_red and
    // the metadata route persists `bigRedBuybackBps`.
    const bigRedConfig = bigRedButton
      ? {
          mode: bigRedMode,
          targetMcapUsd:
            bigRedMode === "TARGET_MCAP" && bigRedTargetValid ? bigRedTargetNum : null,
          buybackBps: bigRedBuybackBps,
        }
      : undefined;

    // Whitelist config — Presale only, and only when on with at least
    // one handle. A typed-but-not-yet-added handle in the input was folded
    // into `allHandles` above (the same reading `presaleFixed` used) so a
    // creator who forgot to press Enter isn't silently dropped.
    // customGraduationAt → ISO (end of the chosen day) when set and
    // parseable, else null (use the 30-day cap).
    const customGradIso =
      customGradDate && !Number.isNaN(new Date(customGradDate).getTime())
        ? new Date(`${customGradDate}T23:59:59`).toISOString()
        : null;
    const whitelistConfig =
      isPresale && whitelistCurve && allHandles.length > 0
        ? { handles: allHandles, customGraduationAt: customGradIso }
        : undefined;

    // Agent persona — built once for both the pipeline's metadata write
    // (the persisted copy; launch metadata is frozen after creation) and
    // the onSubmit callback payload.
    const agentConfig = agentEnabled
      ? {
          name: agentName.trim(),
          personality: agentPersonality.trim(),
          skills: agentSkills.trim(),
          revenueSharePct: revenuePctNum,
        }
      : undefined;

    // Community gate: "Minimum hold" in raw base units at Solana's 6
    // decimals, as a decimal STRING (JSON can't carry BigInt); undefined for
    // "No gate" and "Any holder", where `gated` says which.
    const communityMinHoldRaw = communityMinHoldRawFor("solana");

    // ── THE CURATED WALLETS, RESOLVED AGAIN BEFORE ANY SIGNATURE (§3.3 Trust) ──
    // The table shows each @handle's wallet; the slices the founder publishes
    // pay exactly those wallets. A handle whose wallet moved since it was
    // shown — or that no longer resolves — stops the launch here, with the
    // fresh answer on screen, rather than paying an address nobody looked at.
    if (curatedSlices) {
      const handles = Array.from(
        new Set(curatedSlices.flatMap((sl) => (sl.handle ? [sl.handle] : [])))
      );
      // And every PASTED wallet is asked again whether it is one of the
      // creator's own — the founder set is never paid, and the program
      // refuses only allocation.founder, so this is the last place a second
      // linked wallet can be stopped before it is signed into the tree.
      const pasted = Array.from(
        new Set(curatedSlices.flatMap((sl) => (sl.handle ? [] : [sl.wallet])))
      );
      if (handles.length > 0 || pasted.length > 0) {
        const fresh = await resolveSliceRecipients(handles, pasted);
        const moved = curatedSlices.filter((sl) => {
          if (!sl.handle) return false;
          const f = fresh.handles[sl.handle];
          return !(f && f.status === "ok" && f.wallet === sl.wallet);
        });
        const own = pasted.filter((w) => fresh.wallets[w]?.status === "self");
        const unchecked = pasted.filter((w) => fresh.wallets[w]?.status !== "ok" && fresh.wallets[w]?.status !== "self");
        if (moved.length > 0 || own.length > 0 || unchecked.length > 0) {
          setHandleResolutions((prev) => ({ ...prev, ...fresh.handles }));
          setWalletChecks((prev) => ({ ...prev, ...fresh.wallets }));
          setError(
            moved.length > 0
              ? `${moved.map((sl) => `@${sl.handle}`).join(", ")} ${
                  moved.length === 1 ? "no longer resolves to the wallet" : "no longer resolve to the wallets"
                } shown in your slice table. Check the table, then create again — nothing was signed.`
              : own.length > 0
                ? `${own.map(shortWallet).join(", ")} ${
                    own.length === 1 ? "is one of your own wallets" : "are your own wallets"
                  } — the founder can't take a slice. Remove ${own.length === 1 ? "it" : "them"}, then create again — nothing was signed.`
                : "Sigma couldn't check whether the pasted wallets in your slice table are yours, so nothing was signed. Try again in a moment."
          );
          setSubmitting(false);
          return;
        }
      }
    }

    try {
      const result = await runFairLaunchPipeline(
        {
          name: name.trim(),
          ticker: ticker.toUpperCase(),
          tagline: tagline.trim(),
          description: description.trim(),
          image: mediaFile,
          banner: bannerFile,
          socials: {
            twitter: twitter.trim() || undefined,
            telegram: telegram.trim() || undefined,
            website: website.trim() || undefined,
          },
          // The FirstBuyModal's answer (0 = Skip / not offered). Sent by
          // createSplitLaunch as the creator's buy IN the create transaction
          // (t35u): the 1.3% trade fee, no snipe fee.
          firstBuySol,
          kind,
          degenMode: degen,
          features: {
            tokenizedAgent: agentEnabled,
            pairUsdc,
            whitelistBondingCurve: !!whitelistConfig,
          },
          // ── THE SPLIT (pivot §6.2) — signed into create_launch_split and
          // locked, with the team wallet's accounts when the team has a
          // share, the Gold accounts when holders do, and the marketing
          // vault when the bolt-on is on: ONE dispatch, one transaction.
          split,
          // The team wallet (§1.6, F5). `valid` already requires a PASSING
          // verdict for this exact string whenever the team share is above
          // 0, and the metadata route re-runs the same check before
          // persisting — so the form never sends a wallet it was told to
          // refuse, and the server never trusts the form. Null at team 0.
          teamWallet,
          // The Golden Hour — consulted only with a holders share; the
          // pipeline sends NO_GOLD_HOUR otherwise (O4).
          hourUtc,
          // Pre-launch marketing (P1–P4 and the founder's three modes): the
          // bps, the window, the mode, the hashtag or the slices — or null.
          // `marketingOn` is already false on Robinhood, on a fixed presale
          // and before a contract is picked. The pipeline checks the
          // ticker/tag availability again before any signature, and publishes
          // the curated slices after the metadata write.
          marketing,
          bigRed: bigRedConfig,
          // The step-1 pick, for ROUTING only: "zerocap" sends
          // create_launch_zerocap (no opening buy — the pipeline forces 0);
          // the others send the split create, Big Red by `bigRed` above.
          contractPick: isCurveToken && contractPick !== null ? contractPick : undefined,
          whitelist: whitelistConfig,
          agent: agentConfig,
          // The community controls (§3.2): the chat (default on) and the gate.
          chatEnabled,
          gated,
          communityMinHoldRaw,
          launchTimerHours: launchTimerHours > 0 ? launchTimerHours : undefined,
          // The Pairing step's selection, persisted so the stock badge has
          // data (spec §5, D6). Validated against the registry above.
          quoteAssetKey,
        },
        sigma,
        setCurrentStep
      );

      setSuccess({
        mint: result.mint,
        signature: result.signature,
        // Chain-first: the coin is on chain even when the metadata POST
        // failed. Say so, rather than reporting a failed launch that
        // succeeded — the indexer fills the row in from MarketCreated.
        metadataFailed: result.metadataFailed ?? null,
        // The metadata route's campaign verdict; null when the POST never
        // returned a 200 body (then metadataFailed carries the story).
        marketing: result.marketing ?? null,
        // The same expression the pipeline call above sent, read once here
        // so the pane judges what went over the wire, not live form state.
        marketingRequested: marketing !== null,
        marketingCurated: marketing?.mode === "CURATED",
        // configure_big_red's own outcome, when Big Red was armed.
        bigRed: result.bigRed ?? null,
        // The first buy's outcome (t35u: the same transaction as the create), when one was asked.
        firstBuy: result.firstBuy ?? null,
        // publish_curated_snapshot's own outcome, when the mode is Curated.
        curatedPublish: result.curatedPublish ?? null,
      });

      if (onSubmit) {
        try {
          await onSubmit({
            mint: result.mint,
            signature: result.signature,
            name: name.trim(),
            ticker: ticker.toUpperCase(),
            tagline: tagline.trim(),
            description: description.trim(),
            imageUrl: result.imageUrl,
            socials: {
              twitter: twitter.trim() || undefined,
              telegram: telegram.trim() || undefined,
              website: website.trim() || undefined,
            },
            features: {
              degen,
              tokenizedAgent: agentEnabled,
              pairUsdc,
              whitelistBondingCurve: !!whitelistConfig,
            },
            split,
            teamWallet,
            hourUtc,
            contract: isCurveToken ? contractPick : null,
            marketing,
            chatEnabled,
            gated,
            bigRed: bigRedConfig,
            quoteAssetKey,
            whitelist: whitelistConfig,
            // Degen is "Coming soon" (disabled), so there's no window yet.
            degenUntil: null,
            agent: agentConfig,
          });
        } catch (cbErr) {
          // eslint-disable-next-line no-console
          console.warn("[LaunchCreateInline] onSubmit callback threw:", cbErr);
        }
      }

      setTimeout(() => setSuccess(null), 8000);
    } catch (err) {
      // The pre-signature availability refusals read in the same plain words
      // as the success pane's — the pipeline raises them before any wallet
      // prompt, so the honest ending is that nothing was signed.
      const beforeSigning =
        err instanceof PipelineError
          ? marketingRefusalCopy(err.code, "before-signing", marketing?.mode === "CURATED")
          : null;
      if (beforeSigning) {
        setError(beforeSigning);
      } else if (err instanceof PipelineError) {
        setError(
          `${describeStep(err.step).replace(/…$/, "")} — ${err.message}`
        );
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Launch failed.");
      }
    } finally {
      setSubmitting(false);
      setCurrentStep(null);
    }
  }

  /** The Step 1 fee sentence, from the split: "0.10% to your team wallet ·
   *  0.20% to you · 0.20% to holders · 0.20% to liquidity · 0.60% to Sigma",
   *  and "to Big Red" for the creator's share under that pick. Every figure is a
   *  label from fees.ts's split helpers, which divide THIS chain's leg by the
   *  sliders' ratio; zero shares are omitted so the sentence states only what
   *  is paid. */
  const splitFeeCopy = (() => {
    const parts: string[] = [];
    if (split.teamBps > 0) parts.push(`${teamFeeLabelFor(launchChain, split)} to your team wallet`);
    if (split.devBps > 0) parts.push(`${devFeeLabelFor(launchChain, split)} to ${contractPick === "bigred" ? "Big Red" : "you"}`);
    if (split.holdersBps > 0) parts.push(`${holdersFeeLabelFor(launchChain, split)} to holders`);
    parts.push(`${lpFeeLabelFor(launchChain)} to liquidity`);
    parts.push(`${platformFeeLabel} to Sigma`);
    return parts.join(" · ");
  })();

  // ── The xl+ right rail: the live preview and a READ-ONLY summary ───────
  // Every decision lives in a step in the main column, mounted ONCE (§3.1:
  // "no double mount" — the rail is `hidden xl:block`, and the contracts
  // used to be mounted here as well as in the form). The rail only reads the
  // four choices back. Each line is a STRING, so the memo below compares it
  // by value: a fresh object every render would re-register the rail on
  // every keystroke.
  const summaryChain =
    chainOptions?.find((c) => c.chain === launchChain)?.label ??
    (isRobinhood ? "Robinhood" : "Solana");
  const summaryContract = !isCurveToken
    ? "None — a fixed-raise presale has no curve"
    : contractPick === null
      ? "Not picked yet"
      : `${CONTRACT_NAME[contractPick]} · ${splitFeeCopy}`;
  const summaryMarketing = !marketingOn
    ? "Off"
    : [
        MARKETING_MODE_OPTIONS.find((m) => m.mode === marketingMode)?.name ?? marketingMode,
        `${bpsPctLabel(marketingBps)} of supply`,
        marketingWindowLabel(marketingWindowSeconds),
        marketingFarmed
          ? hashtagTag
            ? displayHashtag(hashtagTag)
            : "no hashtag yet"
          : `${sliceRows.length} ${sliceRows.length === 1 ? "slice" : "slices"}`,
      ].join(" · ");
  const summaryPair =
    pairRowsFor(launchChain).find((p) => p.key === quoteAssetKey)?.symbol ?? quoteAssetKey;
  const { setRightRail, setWideMode } = useRightRailOverride();
  const previewNode = useMemo(
    () => (
      <div className="hidden xl:block shrink-0 w-[380px] sticky top-0 max-h-screen overflow-y-auto p-4 pl-2">
        <div className="w-full space-y-4">
          <LaunchPreview
            name={name}
            ticker={ticker}
            imageDataUrl={mediaUrl}
            mediaIsVideo={mediaIsVideo}
            kind={kind}
          />
          <LaunchSummary
            chainLine={summaryChain}
            contractLine={summaryContract}
            marketingLine={summaryMarketing}
            pairLine={summaryPair}
          />
        </div>
      </div>
    ),
    [
      name,
      ticker,
      mediaUrl,
      mediaIsVideo,
      kind,
      summaryChain,
      summaryContract,
      summaryMarketing,
      summaryPair,
    ]
  );

  useEffect(() => {
    setRightRail(previewNode);
    return () => setRightRail(null);
  }, [setRightRail, previewNode]);

  // The create flow takes over the full width after the left nav: drop
  // the main column's reading cap and hide the floating compose FAB
  // while mounted. Reset on unmount (back to the launchpad grid).
  useEffect(() => {
    setWideMode(true);
    return () => setWideMode(false);
  }, [setWideMode]);

  /* ──────────────────────────────────────────────────────────── */
  /* Render                                                       */
  /* ──────────────────────────────────────────────────────────── */

  return (
    <div className="pb-10">
      {/* Header — brand mark + kind-aware title + dismiss. Blends straight
          into the modal (no dark bar / border) and scrolls with the form
          so the whole surface reads as one clean, premium column. */}
      <div className="px-1 pt-4 pb-2">
        <div className="mx-auto flex max-w-[920px] items-center gap-3.5">
          <span
            className={cn(
              "h-11 w-11 rounded-2xl inline-flex items-center justify-center shrink-0 border",
              isPresale
                ? "bg-blue-500/15 border-blue-400/40 text-blue-300"
                : "bg-green-500/15 border-green-400/40 text-green-300"
            )}
            style={{ boxShadow: `0 0 30px -10px rgba(${A.rgb},0.65)` }}
            aria-hidden
          >
            {isPresale ? <Flame size={20} /> : <Coins size={20} />}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-[20px] font-extrabold text-white tracking-tight leading-tight">
              {isPresale ? "Launch a presale" : "Create a new token"}
            </h1>
            <p className="text-[12px] text-ink-400 leading-tight mt-0.5">
              Set it up once — these details are permanent.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create"
            className="shrink-0 h-9 w-9 rounded-full bg-ink-800 border border-ink-700 inline-flex items-center justify-center text-ink-300 hover:text-white hover:border-ink-600 hover:bg-ink-800 transition"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="mx-auto w-full max-w-[920px] pt-4 space-y-5"
      >
        {/* ── Step 1 · Contract ─────────────────────────────────
            The founder, 2026-10-17: "step one is picking exactly one
            contract". The chain leads it because the leg (50 / 70), the
            Robinhood capabilities and pre-launch marketing all derive from
            it; then the presale's Whitelist Only Bonding Curve card, which
            decides whether there is a curve — and so a contract — at all;
            then the pick; then the picked contract's configuration. */}
        <FormSection
          step={1}
          title="Contract"
          subtitle="Pick exactly one — it decides how your creator fee works, and it is locked at launch."
          accent={A}
        >
          <div className="space-y-4">
            {/* CHAIN FIRST. The curve, the fee split and the treasury all follow
                from this choice, so it is asked before anything it changes —
                not buried under the fields it silently re-prices. */}
            <FieldGroup label="Chain">
              <div className="flex flex-wrap gap-2">
                {(chainOptions ?? [
                  {
                    chain: "solana" as const,
                    label: "Solana",
                    available: true,
                    reason: null,
                    fees: { total: "", creator: "", platform: "" },
                  },
                ]).map((c) => {
                  const disabled = !c.available;
                  return (
                    <button
                      key={c.chain}
                      type="button"
                      disabled={disabled}
                      onClick={() => setLaunchChain(c.chain)}
                      className={cn(
                        "h-10 rounded-xl border px-4 text-[13px] font-bold transition-colors",
                        disabled && "cursor-not-allowed opacity-40",
                        launchChain === c.chain
                          ? `${A.border} ${A.text} bg-white/5`
                          : "border-ink-700 bg-ink-900 text-ink-400",
                        !disabled && launchChain !== c.chain && "hover:text-white"
                      )}
                    >
                      Create {c.label} Token
                    </button>
                  );
                })}
              </div>
              {/* The fee copy is per-chain AND per-split: every figure is a
                  label derived from the tier table and the sliders (fees.ts's
                  split helpers), so a Robinhood creator is never shown
                  Solana's leg and a divided leg is never described as all
                  "to you". Zero shares are omitted — the sentence states only
                  what is paid; Sigma's share is read from the tier, never
                  typed. */}
              <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
                {tradeFeeLabel} trading fee —{" "}
                <span className="font-bold text-ink-300">{splitFeeCopy}</span>.
                {isRobinhood
                  ? " Every share is paid in the chain's native coin, never in your own token."
                  : ""}
              </p>
              {chainOptions
                ?.filter((c) => !c.available && c.reason)
                .map((c) => (
                  <p key={c.chain} className="mt-1 text-[11px] leading-snug text-ink-500">
                    {/* A reason that already names the chain ("Robinhood isn't
                        open…") is not prefixed with it a second time. */}
                    {c.reason?.startsWith(c.label) ? (
                      <>
                        <span className="font-bold text-ink-400">{c.label}</span>
                        {c.reason.slice(c.label.length)}
                      </>
                    ) : (
                      <>
                        <span className="font-bold text-ink-400">{c.label}</span> — {c.reason}
                      </>
                    )}
                  </p>
                ))}
            </FieldGroup>
            {/* Whitelist — Presale only. It is the decision that turns a
                fixed presale into a bonding-curve token, so it comes before
                the pick it makes possible. */}
            {isPresale && (
              <FeatureToggleCard
                icon={<ShieldCheck size={18} />}
                tone="blue"
                title="Whitelist Only Bonding Curve"
                subtitle="Only your listed @handles can buy on the curve."
                info={
                  <div className="space-y-1.5">
                    <p>
                      Restricts buying on the bonding curve to wallets
                      linked to the @handles you list — same curve
                      mechanics and graduation target as a normal launch,
                      just a gated buyer set.
                    </p>
                    <p>
                      Turning this on makes your presale a bonding-curve
                      token, which is what lets it carry a contract and a
                      creator-fee split.
                    </p>
                    <p>
                      It auto-graduates after a maximum of{" "}
                      <span className="font-bold text-ink-200">
                        {DEFAULT_BONDING_MAX_DAYS} days
                      </span>{" "}
                      even if it hasn&apos;t hit the target — or earlier if
                      you set a custom graduation date.
                    </p>
                  </div>
                }
                on={whitelistCurve}
                onToggle={() => setWhitelistCurve((v) => !v)}
                accent={A}
              >
                <WhitelistCurveConfig
                  handles={whitelistHandles}
                  input={whitelistInput}
                  setInput={setWhitelistInput}
                  commitInput={commitWhitelistInput}
                  removeHandle={removeWhitelistHandle}
                  customGradDate={customGradDate}
                  setCustomGradDate={setCustomGradDate}
                  accent={A}
                />
              </FeatureToggleCard>
            )}

            {!isCurveToken ? (
              // A fixed-raise presale has no curve and charges no trade fee:
              // no leg to divide, nothing to reflect, nothing to arm. Exempt
              // from "exactly one contract" (§3.10 item 2), and it says so.
              <div className="flex items-start gap-2.5 rounded-2xl border border-blue-400/25 bg-blue-500/[0.06] px-4 py-3">
                <Info size={14} className="mt-0.5 shrink-0 text-blue-300" />
                <p className="text-[11.5px] leading-relaxed text-blue-100/90">
                  This presale has a fixed raise and charges no trade fee, so no contract
                  applies to it. Turn on{" "}
                  <span className="font-bold text-white">Whitelist Only Bonding Curve</span>{" "}
                  to make it a bonding-curve token — then pick a contract and divide its
                  creator fee.
                </p>
              </div>
            ) : noContractSelectable ? (
              // Both Robinhood factories unbound (review spec#7): nothing can
              // be picked, so nothing can be launched here — said once, plainly,
              // with the two reasons under it. Create stays disabled with it.
              <div className="rounded-2xl border border-rose-400/35 bg-rose-500/[0.07] px-4 py-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-rose-300" />
                  <p className="text-[12px] font-bold leading-snug text-rose-100">
                    {NO_CONTRACT_ON_ROBINHOOD}.
                  </p>
                </div>
                <ul className="mt-1.5 space-y-1 pl-6 text-[11px] leading-snug text-rose-200/80">
                  <li>{CURVE_CAPABILITY_COPY.bigRedUnavailable}</li>
                  <li>{CURVE_CAPABILITY_COPY.goldUnavailable}</li>
                </ul>
              </div>
            ) : (
              <FieldGroup label="Pick one contract">
                <div
                  role="radiogroup"
                  aria-label="Contract"
                  className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
                >
                  {CONTRACT_OPTIONS.map((opt) => {
                    if (!opt.selectable) {
                      return (
                        <ContractOptionCard
                          key={opt.key}
                          name={opt.name}
                          line={opt.line}
                          icon={<Briefcase size={18} />}
                          tone="ink"
                          selected={false}
                          disabled
                          accent={A}
                        />
                      );
                    }
                    const pick = opt.pick;
                    // The chain fact that greys a card, with its reason: a
                    // Robinhood factory unbound, or Zero Capital off this chain
                    // / off this cluster (greyed, never mapped to Gold).
                    const unavailable =
                      pick === "bigred"
                        ? bigRedUnavailable
                          ? CURVE_CAPABILITY_COPY.bigRedUnavailable
                          : null
                        : pick === "gold"
                          ? goldUnavailable
                            ? CURVE_CAPABILITY_COPY.goldUnavailable
                            : null
                          : zerocapUnavailable;
                    return (
                      <ContractOptionCard
                        key={pick}
                        name={opt.name}
                        line={opt.line}
                        icon={pick === "bigred" ? <Target size={18} /> : pick === "gold" ? <Crown size={18} /> : <Coins size={18} />}
                        tone={pick === "bigred" ? "rose" : pick === "gold" ? "gold" : "emerald"}
                        selected={contractPick === pick}
                        disabled={unavailable !== null}
                        reason={unavailable}
                        onPick={() => pickContract(pick)}
                        accent={A}
                      />
                    );
                  })}
                </div>
                <p className="text-[11px] leading-snug text-ink-500">
                  One contract per coin — they don&apos;t combine, and the pick can&apos;t be
                  changed after launch.
                </p>
              </FieldGroup>
            )}
            {pickNotice && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-500/[0.07] px-3 py-2 text-[11.5px] leading-snug text-amber-100"
              >
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-300" />
                <span>{pickNotice}</span>
              </div>
            )}

            {/* ── THE PICK'S CONFIGURATION — under the pick, only once there
                is one. The split (pivot §6.7) for every curve token: three
                sliders, the team wallet (required iff the team has a share),
                then either the Golden Hour (Gold Standard) or Big Red's
                trigger and buyback split (Big Red). */}
            {isCurveToken && contractPick !== null && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 px-0.5 pt-1">
                  <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-400">
                    Creator fee split
                  </span>
                  <span className="flex-1 h-px bg-ink-800" />
                  <span className="text-[10.5px] font-semibold text-ink-500">locked at launch</span>
                </div>
                {/* The total is the total. The sliders only divide the creator
                    leg of it; the liquidity and Sigma legs are never touched by
                    any of them. Stated once, up front, so no control has to
                    repeat the arithmetic — and none can misstate it. */}
                <p className="px-0.5 text-[11px] leading-snug text-ink-500">
                  This divides the {feeLabel(leg)} creator leg of the {tradeFeeLabel} trading
                  fee between your team wallet, you and your holders, in
                  whole basis points that must add up to {leg}. Sigma&apos;s share and the
                  liquidity leg are untouched, and the division can&apos;t be changed after
                  launch.
                </p>

                <SplitSliders
                  split={split}
                  setSplit={setSplit}
                  leg={leg}
                  chain={launchChain}
                  pairMarket={pairMarket}
                  holdersLockReason={
                    contractPick === "bigred"
                      ? "Big Red keeps holders at 0 — it redirects your dev share, and Gold Standard is the contract that pays holders."
                      : // Gold and Zero Capital alike: the holders slider is
                        // free; only a Robinhood curve without its Gold
                        // factory locks it (Zero Capital is never on Robinhood).
                        goldUnavailable
                        ? CURVE_CAPABILITY_COPY.goldUnavailable
                        : null
                  }
                  teamLockReason={
                    contractPick === "bigred"
                      ? "Big Red keeps the team share at 0 — your whole fee leg is the dev share it redirects."
                      : null
                  }
                  devNote={
                    contractPick === "bigred"
                      ? "Redirected into Big Red's vault — this is the share Big Red buys back with."
                      : "Your share of every trade, yours to claim."
                  }
                  accent={A}
                />

                {/* ── THE TEAM WALLET (spec §1.6, pivot F5/O7) ──────────────────
                    Under the sliders because it is where the team share goes:
                    required exactly when that share is above 0, a note otherwise.
                    Pasted, or picked by @handle and resolved to the wallet the
                    account holds on THIS chain.
                    Not under Big Red: the team slider is locked at 0 there, so
                    a card asking for "a share on the slider above" pointed at
                    a control that cannot move (e2e sweep 2026-11-17). */}
                {contractPick !== "bigred" && (
                <ReferralPartnerField
                  value={referralInput}
                  setValue={setReferralInput}
                  verdict={referralVerdict}
                  accent={A}
                  required={teamWalletRequired}
                  teamFeeLabel={teamFeeLabelFor(launchChain, split)}
                  devFeeLabel={devFeeLabelFor(launchChain, split)}
                  handleMode={handleMode}
                  handleQuery={handleQuery}
                  handleResults={handleResults}
                  handleSearching={handleSearching}
                  pickingHandle={pickingHandle}
                  onPickHandle={pickHandle}
                />
                )}

                {/* ── GOLD STANDARD: THE GOLDEN HOUR (O4). The hour waives the
                    HOLDERS share only: team and dev are paid in it. Shown while
                    holders have a share, which Gold Standard requires. */}
                {(contractPick === "gold" || contractPick === "zerocap") && split.holdersBps > 0 && (
                  <div className="rounded-2xl border border-amber-400/30 bg-ink-900/40 px-4 py-3.5">
                    <div className="flex items-center gap-2">
                      <span className="text-amber-300">
                        <Crown size={16} />
                      </span>
                      <span className="text-[12.5px] font-bold text-ink-100">Golden Hour</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-snug text-ink-400">
                      Your holders&apos; {holdersFeeLabelFor(launchChain, split)} is reflected to
                      them through Gold on every trade{isRobinhood ? "" : ", from the moment each one signs up"}. Pick one hour a day in which that
                      holders share only is waived — traders pay{" "}
                      {goldHourTradeFeeLabelFor(launchChain, split)} instead of {tradeFeeLabel}{" "}
                      in it, and your team wallet and dev share are still paid.
                    </p>
                    <GoldHourPicker
                      value={goldHourUtc}
                      onChange={setGoldHourUtc}
                      traderFeeInHourLabel={goldHourTradeFeeLabelFor(launchChain, split)}
                      totalFeeLabel={tradeFeeLabel}
                      canHandOver={!isRobinhood}
                      className="mt-3"
                    />
                  </div>
                )}
                {contractPick === "gold" && (
                  <p className="px-0.5 text-[11px] leading-snug text-ink-500">
                    Gold Standard and Big Red don&apos;t combine: this coin won&apos;t be offered
                    Big Red later.
                  </p>
                )}

                {/* ── ZERO CAPITAL (docs/zero-capital-launch-2026-11-06.md §5.4,
                    §8, founder changes 2 and 3). The Gold Standard create plus
                    one mint-to: exactly 3% of curve + grant on top of the
                    curve's billion (one constant; a marketing bucket dilutes
                    both), minted into a sigma-zerocap vault for the
                    creator and claimable once the curve's FDV has HELD the
                    unlock stamped at create for the stamped window (≈ $30K;
                    the chain's figure is lamports from the zerocap config).
                    The sliders above are FREE (F1): any of team / dev /
                    holders may be zero, and the hour is asked only while
                    holders > 0. There is no opening-buy input on this
                    card because there is no opening buy: the creator puts no
                    SOL in. Big Red's sub-config is never shown here. */}
                {contractPick === "zerocap" && (
                  <div className="rounded-2xl border border-emerald-400/30 bg-ink-900/40 px-4 py-3.5">
                    <div className="flex items-center gap-2">
                      <span className="text-emerald-300">
                        <Coins size={16} />
                      </span>
                      <span className="text-[12.5px] font-bold text-ink-100">Zero Capital</span>
                      <span className="ml-auto inline-flex items-center rounded-full border border-ink-700 bg-ink-800/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-400">
                        Solana
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-snug text-ink-400">{ZEROCAP_SUPPLY_LINE}</p>
                    <p className="mt-1.5 text-[11px] leading-snug text-ink-400">
                      Your {GRANT_TOKENS_DISPLAY} tokens sit in a Zero Capital vault from
                      the moment of launch and unlock once the coin&apos;s market cap has held about $
                      {UNLOCK_MCAP_USD.toLocaleString("en-US")} for a window — a launch opens near $3K, so the grant
                      is frozen first. Arm the hold and claim it from your dashboard&apos;s My launches tab
                      (the card there reads the lock and the chain&apos;s clock off chain); while it is below the
                      challenge level inside the window, anyone can reset the hold; no paper-hands tax applies to it. Curve pricing, graduation and the fee split are exactly
                      Gold Standard&apos;s — the curve and its pool get {CURVE_SHARE_OF_FINAL_PCT.toFixed(1)}% of
                      the final supply instead of all of it (before any marketing bucket, which dilutes
                      the curve and the grant alike).
                    </p>
                    <p className="mt-2 text-[11px] font-semibold leading-snug text-ink-300">
                      {ZEROCAP_NO_OPENING_BUY_COPY}
                    </p>
                    <p className="mt-1.5 text-[11px] leading-snug text-ink-500">
                      Zero Capital and Big Red don&apos;t combine: this coin won&apos;t be offered Big Red
                      later.
                    </p>
                  </div>
                )}

                {/* ── BIG RED — the pick IS the arming (§3.1); there is no
                    switch. It redirects the DEV share into the vault; the team
                    wallet and holders (0 under Big Red) are paid exactly as the
                    sliders say. The two chains differ in WHEN, and the copy says
                    so (founder, 2026-10-17; audit §10.4): Solana arms it AFTER
                    the create — configure_big_red, a second signed transaction —
                    and the dashboard can re-split, retarget or disable it later.
                    Robinhood deploys the vault INSIDE the create transaction
                    with every setting `immutable` and no setter afterwards, so
                    this panel tells the creation-only truth there. */}
                {contractPick === "bigred" && (
                  <div className="rounded-2xl border border-rose-400/30 bg-ink-900/40 px-4 py-3.5">
                    <div className="flex items-center gap-2">
                      <span className="text-rose-300">
                        <Target size={16} />
                      </span>
                      <span className="text-[12.5px] font-bold text-ink-100">Big Red</span>
                      {isRobinhood && (
                        <span className="ml-auto inline-flex items-center rounded-full border border-ink-700 bg-ink-800/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-400">
                          Set at creation, permanent
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 mb-3 text-[11px] leading-snug text-ink-400">
                      Big Red redirects your dev share{isRobinhood ? "" : " after launch"} —{" "}
                      {devFeeLabelFor(launchChain, split)} of every trade goes to the vault
                      instead of you{isRobinhood ? "" : ", until the coin graduates"}. Each firing has two legs, in order: the buyback leg buys
                      your coin on the chart against the pool, then the liquidity leg thickens
                      the pool right after through Sigma&apos;s DEX, so sellers face a deeper
                      book. You control the bought tokens; the LP position is yours and shows in
                      your dashboard.{" "}
                      {isRobinhood
                        ? "On Robinhood the vault is deployed inside the create transaction and fixed from then on: it cannot be changed or disabled later."
                        : "Armed on chain right after your launch, in a second transaction you sign, and yours to change or disable from the dashboard."}
                    </p>
                    <BigRedConfig
                      mode={bigRedMode}
                      setMode={setBigRedMode}
                      targetMcap={bigRedTargetMcap}
                      setTargetMcap={setBigRedTargetMcap}
                      accent={A}
                      isRobinhood={isRobinhood}
                      solUsd={createSolUsd}
                      evmQuote={evmMarketQuote}
                      evmQuoteUsd={evmMarketQuoteUsd}
                      marketingBps={marketingOn ? marketingBps : 0}
                    />
                    <BigRedSplitControl
                      bigRedBuybackPct={bigRedBuybackPct}
                      setBigRedBuybackPct={setBigRedBuybackPct}
                      accent={A}
                      isRobinhood={isRobinhood}
                    />
                  </div>
                )}

                {/* What the pick still needs, in one line — the same verdict
                    the Create button is gated on and the submit refuses with. */}
                {contractRefusal && (
                  <p
                    role="status"
                    className="flex items-start gap-1.5 px-0.5 text-[11px] font-semibold leading-snug text-rose-300"
                  >
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    <span>{contractRefusal.message}</span>
                  </p>
                )}
              </div>
            )}
          </div>
        </FormSection>

        {/* ── Step 2 · Coin details & media ─────────────────────── */}
        <FormSection
          step={2}
          title="Coin details & media"
          subtitle="The name, ticker, story and art behind your coin, and how its community works."
          accent={A}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_170px] gap-3.5">
              <FieldGroup label="Coin name">
                <ModernInput
                  value={name}
                  onChange={setName}
                  placeholder="Name your coin"
                  maxLength={32}
                  invalid={!!name && !nameValid}
                  focus={inputFocus}
                />
              </FieldGroup>
              <FieldGroup label="Ticker">
                <ModernInput
                  value={ticker}
                  onChange={(v) => setTicker(v.toUpperCase().slice(0, 6))}
                  placeholder="DOGE"
                  maxLength={6}
                  mono
                  invalid={!!ticker && !tickerValid}
                  focus={inputFocus}
                />
              </FieldGroup>
            </div>

            <FieldGroup
              label="Tagline"
              hint={`${tagline.length}/${TAGLINE_MAX}`}
            >
              <ModernInput
                value={tagline}
                onChange={setTagline}
                placeholder="One line that lands the vibe."
                maxLength={TAGLINE_MAX}
                invalid={!!tagline && !taglineValid}
                focus={inputFocus}
              />
            </FieldGroup>

            <FieldGroup
              label="Description"
              hint={`${description.length}/${DESCRIPTION_MAX}`}
            >
              <ModernTextarea
                value={description}
                onChange={setDescription}
                placeholder="Write a short description — who's behind it, what's the plan."
                maxLength={DESCRIPTION_MAX}
                rows={3}
                focus={inputFocus}
              />
            </FieldGroup>

          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              if (!isMediaDragging) setIsMediaDragging(true);
            }}
            onDragLeave={() => setIsMediaDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsMediaDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleMediaFile(f);
            }}
            aria-label={mediaUrl ? "Change coin media" : "Add coin media"}
            className={cn(
              "group relative w-full rounded-3xl overflow-hidden border-2 border-dashed",
              "transition-all duration-200 ease-out focus:outline-none focus-visible:ring-2",
              A.focusVisible,
              "min-h-[300px] flex items-center justify-center",
              isMediaDragging
                ? `${A.dropBorder} ${A.dropBg} scale-[1.005]`
                : mediaUrl
                ? "border-ink-700 border-solid"
                : "border-ink-700/80 bg-ink-900/40 hover:border-ink-600 hover:bg-ink-900/70"
            )}
          >
            {mediaUrl ? (
              <>
                {mediaIsVideo ? (
                  <video
                    src={mediaUrl}
                    aria-hidden
                    autoPlay
                    muted
                    loop
                    playsInline
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={mediaUrl}
                    alt=""
                    aria-hidden
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity">
                  <span className="text-[13px] font-bold text-white inline-flex items-center gap-1.5">
                    <ImageIcon size={15} /> Change media
                  </span>
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMedia(null, null, false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.stopPropagation();
                      setMedia(null, null, false);
                    }
                  }}
                  aria-label="Remove media"
                  className="absolute top-3 right-3 h-8 w-8 rounded-full inline-flex items-center justify-center bg-black/70 backdrop-blur border border-white/20 hover:bg-black/90 hover:border-white/30 text-white transition cursor-pointer"
                >
                  <X size={14} />
                </span>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
                <span
                  className={cn(
                    "h-16 w-16 rounded-2xl inline-flex items-center justify-center transition-colors",
                    isMediaDragging
                      ? `${A.iconDiscOn}`
                      : "bg-ink-800/80 text-ink-300 border border-ink-700/80 group-hover:text-white group-hover:border-ink-600"
                  )}
                >
                  <ImageIcon size={26} />
                </span>
                <span className="text-[15px] font-bold text-white">
                  Select video or image to upload
                </span>
                <span className="text-[12.5px] text-ink-400">
                  or drag and drop it here
                </span>
              </div>
            )}
            <input
              ref={mediaInputRef}
              type="file"
              accept="image/*,video/mp4,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleMediaFile(f);
                e.currentTarget.value = "";
              }}
            />
          </button>

          {/* Spec columns — file type/size + resolution guidance,
              mirrors the Pump.fun reference. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SpecBlock
              icon={<FileText size={15} />}
              title="File size and type"
              rows={[
                "Image — max 15mb. .jpg, .gif or .png recommended",
                "Video — max 30mb. .mp4 recommended",
              ]}
            />
            <SpecBlock
              icon={<ImageIcon size={15} />}
              title="Resolution and aspect ratio"
              rows={[
                "Image — min. 1000×1000px, 1:1 square recommended",
                "Video — 16:9 or 9:16, 1080p+ recommended",
              ]}
            />
          </div>

          {/* Add banner — collapsible */}
          <Collapsible
            open={bannerOpen}
            onToggle={() => setBannerOpen((v) => !v)}
            label="Add banner"
            optional
          >
            <button
              type="button"
              onClick={() => bannerInputRef.current?.click()}
              aria-label={bannerUrl ? "Change banner" : "Add banner"}
              className={cn(
                "group relative w-full h-[170px] rounded-2xl overflow-hidden border-2 border-dashed",
                "transition-all duration-200 focus:outline-none focus-visible:ring-2",
                A.focusVisible,
                bannerUrl
                  ? "border-ink-700 border-solid"
                  : "border-ink-700/80 bg-ink-900/40 hover:border-ink-600 hover:bg-ink-900/70"
              )}
            >
              {bannerUrl ? (
                <>
                  {bannerIsVideo ? (
                    <video
                      src={bannerUrl}
                      aria-hidden
                      autoPlay
                      muted
                      loop
                      playsInline
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={bannerUrl}
                      alt=""
                      aria-hidden
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  )}
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      setBanner(null, null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.stopPropagation();
                        setBanner(null, null);
                      }
                    }}
                    aria-label="Remove banner"
                    className="absolute top-2 right-2 h-7 w-7 rounded-full inline-flex items-center justify-center bg-black/70 backdrop-blur border border-white/20 hover:bg-black/90 text-white transition cursor-pointer"
                  >
                    <X size={12} />
                  </span>
                </>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-ink-400">
                  <ImageIcon size={18} />
                  <span className="text-[12px] font-semibold">
                    Add a wide banner — 3:1 recommended
                  </span>
                </div>
              )}
              <input
                ref={bannerInputRef}
                type="file"
                accept="image/*,video/mp4,video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleBannerFile(f);
                  e.currentTarget.value = "";
                }}
              />
            </button>
          </Collapsible>
            {/* Add social links — collapsible */}
            <Collapsible
              open={socialsOpen}
              onToggle={() => setSocialsOpen((v) => !v)}
              label="Add social links"
              optional
            >
              <div className="space-y-2.5">
                <SocialInput
                  icon={<Twitter size={13} />}
                  value={twitter}
                  onChange={setTwitter}
                  placeholder="twitter.com/yourproject"
                  ariaLabel="Twitter URL"
                  accent={A}
                />
                <SocialInput
                  icon={<Send size={13} />}
                  value={telegram}
                  onChange={setTelegram}
                  placeholder="t.me/yourproject"
                  ariaLabel="Telegram URL"
                  accent={A}
                />
                <SocialInput
                  icon={<Globe2 size={13} />}
                  value={website}
                  onChange={setWebsite}
                  placeholder="yourproject.fun"
                  ariaLabel="Website URL"
                  accent={A}
                />
              </div>
            </Collapsible>

            {/* Launch timer — collapsible */}
            <Collapsible
              open={timerOpen}
              onToggle={() => setTimerOpen((v) => !v)}
              label="Launch timer"
              optional
            >
              <div className="space-y-2">
                <FieldGroup label="Open trading in">
                  <select
                    value={launchTimerHours}
                    onChange={(e) =>
                      setLaunchTimerHours(Number(e.target.value))
                    }
                    aria-label="Open trading in"
                    className={cn(
                      "w-full h-12 rounded-2xl bg-ink-800/60 border px-4 text-[14.5px] text-white",
                      "transition-all duration-150 focus:outline-none focus:bg-ink-800 [color-scheme:dark]",
                      inputFocus,
                      "border-ink-700/70 hover:border-ink-600"
                    )}
                  >
                    {LAUNCH_TIMER_CHOICES.map((h) => (
                      <option key={h} value={h}>
                        {h === 0 ? "None — opens immediately" : `${h}h`}
                      </option>
                    ))}
                  </select>
                </FieldGroup>
                <p className="text-[11px] text-ink-500 leading-snug">
                  Trading stays closed until the timer ends — enforced
                  on-chain: every buy and sell is refused before then,
                  including ones sent directly to the program.
                  {firstBuyEligible
                    ? " The only exception is your own first buy, made in the same transaction as the launch."
                    : ""}
                </p>
              </div>
            </Collapsible>
            {/* ── COMMUNITY (§3.2) — the founder's "backend chat", default on
                with opt-out, and the token gate with a true ungated state.
                Both chains carry both (the Robinhood record body included). */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 px-0.5 pt-1">
                <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-400">
                  Community
                </span>
                <span className="flex-1 h-px bg-ink-800" />
              </div>
              <FeatureToggleCard
                icon={<MessageSquare size={18} />}
                tone="green"
                title="Community chat"
                subtitle="On by default. With it off, the Creators tab opens your coin's trading view instead of a chat room."
                on={chatEnabled}
                onToggle={() => setChatEnabled((v) => !v)}
                accent={A}
              />
              <FieldGroup label="Token gate">
                <div
                  role="radiogroup"
                  aria-label="Token gate"
                  className="grid grid-cols-3 gap-1.5 rounded-2xl border border-ink-700/70 bg-ink-900/40 p-1"
                >
                  {(
                    [
                      ["none", "No gate"],
                      ["any", "Any holder"],
                      ["min", "Minimum hold"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={gateMode === mode}
                      onClick={() => setGateMode(mode)}
                      className={cn(
                        "h-9 rounded-xl text-[12px] font-bold transition-colors",
                        gateMode === mode
                          ? "bg-ink-700 text-white"
                          : "text-ink-400 hover:text-white"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {gateMode === "none" && (
                  <p className="text-[11px] leading-snug text-ink-500">
                    Anyone on Sigma can join your community — no tokens needed.
                  </p>
                )}
                {gateMode === "any" && (
                  <p className="text-[11px] leading-snug text-ink-500">
                    Holding any amount of your coin gets someone in.
                  </p>
                )}
                {gateMode === "min" && (
                  <div className="space-y-1.5">
                    <ModernInput
                      value={communityMinHold}
                      onChange={(v) =>
                        // Digits only, capped at the 1B supply's 10 digits.
                        setCommunityMinHold(v.replace(/\D/g, "").slice(0, 10))
                      }
                      placeholder="Whole tokens, e.g. 1000000"
                      mono
                      invalid={!!communityMinHold && !communityMinHoldValid}
                      focus={inputFocus}
                    />
                    <p className="text-[11px] leading-snug text-ink-500">
                      Holders of at least this many whole tokens get in — from 1 up to the
                      1,000,000,000 supply.
                    </p>
                  </div>
                )}
              </FieldGroup>
            </div>

            {/* Tokenized agent and Degen Mode ride BESIDE the contract — they
                are not contracts (BADGE_INFO), so they sit with the coin's own
                details rather than in step 1. The agent's config opens right
                under its card. */}
            <FeatureToggleCard
              icon={<Bot size={18} />}
              tone="green"
              title="Tokenized agent"
              subtitle="Automated buybacks and burns."
              info="Turns your coin into an AI agent that uses the creator's share of the fee split to buy back and burn supply over time. Coming soon — it isn't connected yet, so it can't be switched on."
              on={agentEnabled}
              onToggle={() => {
                if (!AGENT_COMING_SOON) setAgentEnabled((v) => !v);
              }}
              accent={A}
              disabled={AGENT_COMING_SOON}
              badge="Coming soon"
            />
        {agentEnabled && (
          <div className="space-y-3">
            <div
              className="rounded-2xl border border-green-500/30 bg-ink-800 p-4 sm:p-5 space-y-5"
              style={{
                boxShadow:
                  "0 0 40px -18px rgba(74,222,128,0.35), inset 0 0 0 1px rgba(74,222,128,0.05)",
              }}
            >
              <div className="flex items-center gap-3">
                <span className="h-10 w-10 rounded-2xl inline-flex items-center justify-center shrink-0 bg-green-500/15 border border-green-400/45 text-green-300">
                  <Bot size={18} />
                </span>
                <div className="min-w-0">
                  <div className="text-[15px] font-extrabold text-white leading-tight tracking-tight">
                    Agent configuration
                  </div>
                  <div className="text-[12px] text-ink-400 leading-snug mt-0.5">
                    Its revenue buys back &amp; burns your token.
                  </div>
                </div>
              </div>

              <FieldGroup label="Agent name">
                <ModernInput
                  value={agentName}
                  onChange={setAgentName}
                  placeholder="Sigma Research Bot"
                  maxLength={48}
                  invalid={!!agentName && !agentNameValid}
                  focus={inputFocus}
                />
              </FieldGroup>
              <FieldGroup label="Description · personality">
                <ModernTextarea
                  value={agentPersonality}
                  onChange={setAgentPersonality}
                  placeholder="How should the agent behave? Tone, expertise, what it's for."
                  rows={2}
                  maxLength={400}
                  focus={inputFocus}
                />
              </FieldGroup>
              <FieldGroup
                label="Skills · instructions"
                rightAction={
                  <>
                    <button
                      type="button"
                      onClick={() => skillsFileRef.current?.click()}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-ink-300 hover:text-white transition"
                    >
                      <Upload size={11} /> Upload .md
                    </button>
                    <input
                      ref={skillsFileRef}
                      type="file"
                      accept=".md,.txt,text/markdown,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleSkillsFile(f);
                        e.currentTarget.value = "";
                      }}
                    />
                  </>
                }
              >
                <textarea
                  value={agentSkills}
                  onChange={(e) => setAgentSkills(e.target.value)}
                  placeholder={
                    "# Skills\n- market_summary\n- analyze_chart\n\nInstructions: …"
                  }
                  rows={5}
                  className={cn(
                    "w-full rounded-2xl bg-ink-800/60 border px-4 py-3 text-[12.5px] font-mono leading-relaxed text-white placeholder-ink-500 resize-y",
                    "transition-all duration-150 focus:outline-none focus:bg-ink-800",
                    inputFocus,
                    "border-ink-700/70 hover:border-ink-600"
                  )}
                />
              </FieldGroup>

              <div className="rounded-2xl border border-green-400/30 bg-green-500/[0.04] p-4 flex items-center gap-3">
                <span className="h-10 w-10 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/45 shrink-0 text-green-300">
                  <Flame size={16} />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-extrabold text-white">
                    Buyback &amp; burn
                  </div>
                  <p className="text-[11px] text-ink-400 leading-snug mt-0.5">
                    Percentage of agent revenue used to buy back and burn
                    your token.
                  </p>
                </div>
                <div className="relative shrink-0 w-[100px]">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={revenueSharePct}
                    onChange={(e) => setRevenueSharePct(e.target.value)}
                    placeholder="30"
                    className={cn(
                      "w-full h-11 rounded-xl bg-ink-800 border px-3.5 pr-9 text-[15px] font-extrabold tabular-nums text-white text-right",
                      "transition-all duration-150 focus:outline-none focus:ring-2",
                      A.ring,
                      revenuePctValid
                        ? `border-ink-700/80 ${A.border}`
                        : "border-rose-400/55"
                    )}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-bold text-ink-400 pointer-events-none">
                    %
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
            {/* Degen Mode — Fair Launch only, and "Coming soon". */}
            {!isPresale && (
              <FeatureToggleCard
                icon={<Dices size={18} />}
                tone="green"
                title="Degen Mode"
                subtitle="Boosts visibility for the first 24 hours."
                info="Boosts your coin's visibility during its first 24 hours live. Coming soon — we'll switch it on once our agent is connected."
                on={degen}
                onToggle={() => {}}
                accent={A}
                disabled={DEGEN_COMING_SOON}
                badge="Coming soon"
              />
            )}
          </div>
        </FormSection>

        {/* ── Permanence note ────────────────────────────────── */}
        <div className="rounded-2xl border border-ink-700 bg-ink-800 px-4 py-3 flex items-center gap-2.5">
          <Info size={14} className="shrink-0 text-ink-400" />
          <p className="text-[12px] text-ink-300 leading-snug">
            Coin data{" "}
            <span className="font-bold text-white">can&apos;t be edited</span>{" "}
            after creation.
          </p>
        </div>
        {/* NO CREATION FEE IS CHARGED (verified 2026-08-30).
            This was a checkbox making the creator agree that a
            "~$X creation fee is non-refundable" before submit was enabled.
            Nothing takes it: create_launch's accounts struct
            (programs/sigma-launchpad/src/lib.rs:657-692) has no treasury
            account and the handler performs no system_program::transfer —
            compare Buy, which does carry `#[account(mut, address =
            config.platform_treasury)]`. src/lib/pump-max.ts:18-20 says so
            outright, and says "don't reintroduce one"; this UI had.

            The acknowledgement is gone rather than reworded, because there is
            nothing to acknowledge — and it was gating submit, so it also
            blocked launches over a charge that never happens. The creator
            still pays Solana rent for the market/mint/vault accounts, which
            is what this now says. */}
        {/* ── Step 3 · Pre-launch marketing (§3.7) ─────────────────
            The toggle first — locked until step 1 has a pick (the founder's
            handoff: "unlocks only after a contract is selected. It cannot be
            toggled before."), Solana-only, curve-only — then, inside it, the
            three modes, the hashtag (Open / Whitelist) or the slice table
            (Founder-curated), and the bar and window. The toggle's line and
            every sentence of the config are the founder's (P2–P7, pinned by
            verify-marketing). Enabled, create_launch_split mints the billion
            plus the allocation into a vault in the SAME transaction as the
            split; nothing is carved out of the curve and the founder never
            funds anything. */}
        <FormSection
          step={3}
          title="Pre-launch marketing"
          subtitle="Optional. Extra supply for the people who market your coin — chosen now, fixed at creation."
          accent={A}
        >
          <div className="space-y-2.5">
            <FeatureToggleCard
              icon={<Megaphone size={18} />}
              tone="blue"
              title="Pre-launch marketing allocation"
              subtitle="Add a marketing allocation. A token vault unlocks as you hit your wallet threshold — if you don't reach it in your chosen window, the allocation burns automatically."
              disabled={marketingLock !== null}
              badge={marketingLock?.badge}
              info={
                <div className="space-y-2">
                  <p>
                    Enabled, the launchpad mints the billion plus your airdrop allocation into a
                    vault when you create the coin. In Open and Whitelist the vault pays out once
                    your wallet threshold is met inside your window; if it isn&apos;t, the
                    allocation burns. In Founder-curated it pays the slices you set. Whatever goes
                    unclaimed burns too — nothing returns to you.
                  </p>
                  <p>
                    Claimants who sell more than their free share of the allocation in any
                    24-hour window pay the paper-hands tax for 7 days after their first claim. It
                    goes to your team wallet and dev share by the split you chose in step 1, and
                    the holders&apos; part is burned.
                  </p>
                </div>
              }
              on={marketingOn}
              onToggle={() => setMarketingAllocation((v) => !v)}
              accent={A}
            >
              <div className="space-y-3">
                {/* The three modes — the founder's lines, then what makes
                    each true about the code. */}
                <div role="radiogroup" aria-label="Pre-launch marketing mode" className="space-y-2">
                  {MARKETING_MODE_OPTIONS.map((m) => {
                    const selected = marketingMode === m.mode;
                    return (
                      <button
                        key={m.mode}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => pickMarketingMode(m.mode)}
                        className={cn(
                          "w-full text-left rounded-xl border px-3 py-2.5 transition-colors",
                          selected
                            ? "border-white/25 bg-ink-800"
                            : "border-ink-700/70 bg-ink-800 hover:border-ink-600 hover:bg-ink-700"
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "h-3.5 w-3.5 rounded-full border inline-flex items-center justify-center shrink-0",
                              selected ? "border-white/60" : "border-ink-600"
                            )}
                            aria-hidden
                          >
                            {selected && (
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ background: `rgb(${A.rgb})` }}
                              />
                            )}
                          </span>
                          <span className="text-ink-300" aria-hidden>
                            {m.mode === "OPEN" ? (
                              <Megaphone size={13} />
                            ) : m.mode === "WHITELIST" ? (
                              <ListChecks size={13} />
                            ) : (
                              <Users size={13} />
                            )}
                          </span>
                          <span
                            className={cn(
                              "text-[12.5px] font-bold tracking-tight",
                              selected ? "text-white" : "text-ink-200"
                            )}
                          >
                            {m.name}
                          </span>
                        </div>
                        <div className="mt-1 pl-[22px] text-[11.5px] leading-snug text-ink-300">
                          {m.line}
                        </div>
                        <div className="mt-0.5 pl-[22px] text-[11px] leading-snug text-ink-500">
                          {m.detail}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {marketingFarmed && (
                  <p className="rounded-lg border border-ink-700/70 bg-ink-950/40 px-2.5 py-2 text-[11px] leading-snug text-ink-300">
                    Open and Whitelist are switchable from your dashboard until the window closes. In Open,
                    anyone posting the hashtag can earn. In Whitelist, only the wallets you add
                    can.
                  </p>
                )}

                {/* The campaign hashtag (Open / Whitelist): required, checked
                    for form live (`inspectHashtag`, the registry's own rule)
                    and for availability against the server, debounced. */}
                {marketingFarmed && (
                  <div>
                    <label
                      htmlFor={hashtagInputId}
                      className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-400"
                    >
                      Campaign hashtag
                    </label>
                    <div
                      className={cn(
                        "flex items-center rounded-xl border bg-ink-950/60 transition-colors focus-within:border-ink-500",
                        marketingHashtag && !hashtagVerdict.ok
                          ? "border-rose-500/60"
                          : "border-ink-700/80"
                      )}
                    >
                      <span className="pl-3 pr-0.5 text-ink-500">
                        <Hash size={13} />
                      </span>
                      <input
                        id={hashtagInputId}
                        value={marketingHashtag}
                        onChange={(e) => setMarketingHashtag(e.target.value)}
                        maxLength={HASHTAG_MAX_LENGTH + 1}
                        placeholder={ticker ? ticker.toLowerCase() : "yourcoin"}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-invalid={(!!marketingHashtag && !hashtagVerdict.ok) || undefined}
                        className="flex-1 min-w-0 bg-transparent py-2 pr-3 text-[13px] text-white placeholder:text-ink-600 outline-none"
                      />
                    </div>
                    <HashtagStatus
                      typed={marketingHashtag.trim().length > 0}
                      verdict={hashtagVerdict}
                      tickerReady={tickerValid}
                      availability={availability}
                    />
                  </div>
                )}
                {/* Curated still registers a ticker-keyed campaign, so the
                    ticker is checked in every mode (review spec#1). */}
                {!marketingFarmed && (
                  <HashtagStatus
                    typed={false}
                    verdict={null}
                    tickerReady={tickerValid}
                    availability={availability}
                  />
                )}

                <MarketingAllocationConfig
                  bps={marketingBps}
                  setBps={setMarketingBps}
                  windowSeconds={marketingWindowSeconds}
                  setWindowSeconds={setMarketingWindowSeconds}
                  mode={marketingMode}
                  accent={A}
                />

                {!marketingFarmed && (
                  <CuratedSliceTable
                    views={sliceViews}
                    allocationBps={marketingBps}
                    totalBps={sliceTotalBps}
                    overAllocation={slicesOverAllocation}
                    onChange={(id, field, value) =>
                      setSliceRows((rows) =>
                        rows.map((r) => (r.id === id ? { ...r, [field]: value } : r))
                      )
                    }
                    onAdd={() =>
                      setSliceRows((rows) => [
                        ...rows,
                        { id: nextSliceId.current++, who: "", pct: "" },
                      ])
                    }
                    onRemove={(id) =>
                      setSliceRows((rows) =>
                        rows.length > 1 ? rows.filter((r) => r.id !== id) : rows
                      )
                    }
                    onRetry={retrySliceHandle}
                  />
                )}
              </div>
            </FeatureToggleCard>
            {marketingLock && (
              <p className="flex items-start gap-1.5 px-0.5 text-[11.5px] leading-snug text-ink-400">
                <Lock size={12} className="mt-0.5 shrink-0 text-ink-500" />
                <span>{marketingLock.reason}</span>
              </p>
            )}
          </div>
        </FormSection>

        {/* ── Step 4 · Liquidity pair (§3.7) ─────────────────────────────
            IN THE MAIN COLUMN, DELIBERATELY: the step where a creator chooses
            what their coin is denominated in cannot be desktop-only. The rows
            are the chain's own (PairPicker `chain`), and selectability is
            derived — availabilityForPair with the split as context, so a
            holders share greys every pair it cannot ride on, with the reason.
            The submit re-asks the same question with the same context. */}
        <FormSection
          step={4}
          title="Liquidity pair"
          subtitle="The asset your coin is priced and traded against — stocks, cryptos or other supported pairs. Permanent."
          accent={A}
        >
          <PairPicker
            value={quoteAssetKey}
            onChange={(key) => {
              setQuoteAssetKey(key);
              setPairNotice(null);
            }}
            availabilityFor={pairAvailabilityFor}
            chain={launchChain}
          />
          {pairNotice && (
            <p
              role="status"
              className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/[0.07] px-3 py-2 text-[11.5px] leading-snug text-amber-100"
            >
              <Info size={13} className="mt-0.5 shrink-0 text-amber-300" />
              <span>{pairNotice}</span>
            </p>
          )}
        </FormSection>

        {isPresale && (
          <div className="flex items-start gap-3 px-4 py-3 rounded-2xl bg-ink-800 border border-ink-700">
            <Info size={14} className="mt-0.5 shrink-0 text-ink-400" />
            <p className="text-[12px] text-ink-300 leading-snug">
              Sigma charges{" "}
              <span className="font-bold text-white">no creation fee</span>. You
              pay only the Solana network rent for the accounts your coin needs.
            </p>
          </div>
        )}

        {/* ── Banners (error / progress / success) ───────────── */}
        {error && (
          <div className="rounded-2xl border border-rose-400/45 bg-rose-500/10 px-4 py-3 text-[12.5px] text-rose-200 font-semibold inline-flex items-start gap-2 w-full">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{error}</span>
            {pendingEvmRecord && (
              <button
                type="button"
                onClick={() => void retryEvmRecord()}
                disabled={retryingEvmRecord}
                className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-rose-500/20 px-3 py-1.5 text-[12px] font-bold text-rose-100 ring-1 ring-inset ring-rose-400/40 transition hover:bg-rose-500/30 disabled:opacity-60"
              >
                {retryingEvmRecord ? <Loader2 size={12} className="animate-spin" /> : null}
                {retryingEvmRecord ? "Recording…" : "Retry recording"}
              </button>
            )}
          </div>
        )}
        {submitting && evmStep && (
          <div
            className={cn(
              "rounded-2xl border px-4 py-3 text-[12.5px] font-semibold inline-flex items-center gap-2 w-full",
              isPresale
                ? "border-blue-400/35 bg-blue-500/[0.06] text-blue-200"
                : "border-green-400/35 bg-green-500/[0.06] text-green-200"
            )}
          >
            <Loader2 size={13} className="animate-spin" />
            {evmStep}
          </div>
        )}
        {submitting && currentStep && (
          <div
            className={cn(
              "rounded-2xl border px-4 py-3 text-[12.5px] font-semibold inline-flex items-center gap-2 w-full",
              isPresale
                ? "border-blue-400/35 bg-blue-500/[0.06] text-blue-200"
                : "border-green-400/35 bg-green-500/[0.06] text-green-200"
            )}
          >
            <Loader2 size={13} className="animate-spin" />
            {describeStep(currentStep)}
          </div>
        )}
        {success && (
          <div
            className={cn(
              "rounded-2xl border px-4 py-3 space-y-1",
              isPresale
                ? "border-blue-400/55 bg-blue-500/10"
                : "border-green-400/55 bg-green-500/10"
            )}
            style={{
              boxShadow: `0 0 24px -6px rgba(${A.rgb},0.25), inset 0 0 0 1px rgba(${A.rgb},0.05)`,
            }}
          >
            <div
              className={cn(
                "text-[12.5px] font-extrabold inline-flex items-center gap-1.5",
                isPresale ? "text-blue-200" : "text-green-200"
              )}
            >
              <Sparkles size={13} />{" "}
              {/* PresaleFixed has no curve — lib.rs:218-252 returns before any
                  curve code and sell() is disabled for it — so the old
                  "Curve is live" copy was wrong for exactly half the launches
                  this component creates. */}
              {isPresale ? "Presale created." : "Coin created. Curve is live."}
            </div>
            {success.metadataFailed && (
              <div className="text-[11px] leading-relaxed text-amber-200">
                Your coin is on chain and its transaction confirmed — but its
                name, art and links didn&apos;t save. Don&apos;t re-create it;
                the coin exists. Send this mint to support to have the details
                attached.
              </div>
            )}
            {/* Big Red's configure_big_red is a SECOND transaction after the
                launch (spec §1.3). The coin exists either way; a failure here
                means the vault is not yet armed, which the dashboard's
                Configure can fix — never reported as a failed launch. */}
            {success.bigRed && "error" in success.bigRed && (
              <div className="text-[11px] leading-relaxed text-amber-200">
                Your coin is live, but Big Red wasn&apos;t configured on chain
                {success.bigRed.code ? ` (${success.bigRed.code})` : ""}: {success.bigRed.error}{" "}
                You can arm it from your dashboard — nothing accrues to the vault until then.
              </div>
            )}
            {/* Founder-curated: publish_curated_snapshot runs after the
                metadata write (§3.4). The coin and its allocation exist either
                way; unpublished slices pay nobody, and an allocation nobody can
                claim burns — so the deadline is part of the sentence. */}
            {/* The pipeline also SKIPS the publish (nothing signed) unless the
                metadata route saved every slice — curatedPublishSkip's codes.
                The suffix is per code (integration, 2026-10-17):
                CURATED_NOT_REGISTERED — no campaign, so the dashboard's
                curated registration comes first; but the registration refusal
                below always renders with it and words that recovery by its
                reason (a taken ticker has none), so this box stays out of its
                way. CURATED_SLICES_NOT_ALL_SAVED and
                CURATED_REGISTRATION_UNKNOWN — the error already sends the
                founder to the dashboard's slices, so only the deadline is
                added; the separate own-wallet line that repeated the same
                instruction is gone. Anything else is a failed publish
                transaction: the slices are saved, so publish from the
                dashboard. */}
            {success.curatedPublish &&
              "error" in success.curatedPublish &&
              !(
                success.curatedPublish.code === "CURATED_NOT_REGISTERED" &&
                success.marketingRequested &&
                success.marketing?.registered === false
              ) && (
              <div className="text-[11px] leading-relaxed text-amber-200">
                Your coin is live, but your slices weren&apos;t published on chain
                {success.curatedPublish.code ? ` (${success.curatedPublish.code})` : ""}:{" "}
                {success.curatedPublish.error}{" "}
                {success.curatedPublish.code === "CURATED_NOT_REGISTERED"
                  ? "Register it from your dashboard, add the slices and publish before the window closes, or the allocation burns."
                  : success.curatedPublish.code.startsWith("CURATED_")
                    ? "Do it before the window closes, or the allocation burns."
                    : "Publish your slices from the dashboard before the window closes, or the allocation burns."}
              </div>
            )}
            {/* The metadata route's verdict on the pre-launch marketing
                campaign. Rendered only on an explicit `registered: false` —
                unknown (no 200 body read) and true both say nothing. Gated on
                what the form SENT (`marketingRequested`), not on the toggle: on
                Robinhood 0 bps goes over the wire, so the route's SOLANA_ONLY
                there is no verdict on a request. Each named refusal reads in
                plain words (marketingRefusalCopy); any other code is shown as
                itself rather than guessed at. */}
            {/* Registered, but a slice that named one of the creator's own
                wallets was dropped server-side (FOUNDER_CANNOT_PARTICIPATE —
                the founder can never take a share): the pipeline skipped the
                publish with CURATED_SLICES_NOT_ALL_SAVED, and the box above
                says so with its dashboard instruction and the deadline. Its
                own line here repeated that instruction and was removed
                (integration, 2026-10-17). */}
            {success.marketingRequested && success.marketing && success.marketing.registered === false && (
              <div className="text-[11px] leading-relaxed text-amber-200">
                {marketingRefusalCopy(success.marketing.reason, "after-mint", success.marketingCurated === true) ??
                  `Pre-launch marketing was not registered${
                    success.marketing.reason ? ` (${success.marketing.reason})` : ""
                  }.`}
              </div>
            )}
            <div className="text-[10.5px] font-mono text-white/80 break-all">
              mint: {success.mint}
            </div>
            <div className="text-[10.5px] font-mono text-white/80 break-all">
              tx: {success.signature}
            </div>
            {/* The token-creation path's door to the EVM NFT mint: the
                create console's NFTs tab, Robinhood preselected
                (CreateConsole reads ?tab=&chain=). */}
            {success.evmChain === "ROBINHOOD" && (
              <a
                href="/create?tab=nfts&chain=ROBINHOOD"
                className="inline-block pt-1 text-[11.5px] font-bold text-green-200 hover:underline"
              >
                Launch an NFT collection on Robinhood →
              </a>
            )}
          </div>
        )}

        {/* ── Submit — blends with the modal (no dark bar / border). ── */}
        <div className="pt-2 pb-1">
          <div className="flex items-center justify-between gap-4 px-1 py-1">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-[11px] font-semibold leading-snug min-w-0",
                isPresale ? "text-blue-200/90" : "text-green-200/90"
              )}
            >
              <Info
                size={12}
                className={cn(
                  "shrink-0",
                  isPresale ? "text-blue-300" : "text-green-300"
                )}
              />
              <span className="truncate">
                {isPresale
                  ? whitelistCurve
                    ? `No creation fee · gated curve · earn from ${tradeFeeLabel} trade fee`
                    : gradTargetUsd != null
                      ? `No creation fee · graduates at ~${gradTargetUsd} · 10 / 21 / 69 split`
                      : "No creation fee · fixed graduation target · 10 / 21 / 69 split"
                  : `No creation fee · ${tradeFeeLabel} trade fee · graduates at ~$69K MC`}
              </span>
            </span>
            <button
              type="submit"
              disabled={!valid || submitting || !sigma.configured}
              className={cn(
                // Matches the big green "+ Create" button in the left nav:
                // flat bright accent fill, black text, rounded-xl, bold, with
                // a strong colored shadow + hover lift.
                "group h-12 px-7 rounded-xl text-[15px] font-extrabold tracking-tight shrink-0",
                "transition-all duration-150 ease-out inline-flex items-center justify-center gap-2 will-change-transform focus:outline-none focus-visible:ring-2",
                A.focusVisible,
                submitting || !valid || !sigma.configured
                  ? `${A.btnSolid} ${A.text} opacity-50 cursor-not-allowed`
                  : `${A.btnSolid} ${A.btnSolidHover} ${A.text} hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]`
              )}
              style={{
                boxShadow:
                  !submitting && valid && sigma.configured
                    ? `0 10px 28px -12px rgba(${A.rgb}, 0.7)`
                    : "none",
              }}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  {currentStep
                    ? describeStep(currentStep)
                    : "Preparing launch…"}
                </>
              ) : (
                <>
                  {isPresale ? <Flame size={16} /> : <Coins size={16} />}
                  {isPresale ? "Launch presale" : "Create coin"}
                  <ArrowRight
                    size={16}
                    className="transition-transform duration-200 group-hover:translate-x-0.5"
                  />
                </>
              )}
            </button>
          </div>
          {/* Create stays disabled while the pick does not hold — and says
              why, rather than leaving a grey button to be guessed at (§3.1:
              "Create is disabled with that reason"). */}
          {contractRefusal && !submitting && (
            <p
              role="status"
              className="mt-1 flex items-start justify-end gap-1.5 px-1 text-right text-[11px] font-semibold leading-snug text-rose-300"
            >
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span>{contractRefusal.message}</span>
            </p>
          )}
        </div>
      </form>
      <FirstBuyModal
        open={firstBuyOpen}
        onCancel={() => setFirstBuyOpen(false)}
        onSkip={() => {
          setFirstBuyOpen(false);
          void handleSubmit(undefined, 0);
        }}
        onConfirm={(sol) => {
          setFirstBuyOpen(false);
          void handleSubmit(undefined, sol);
        }}
        loadContext={sigma.readFirstBuyContext}
        launchFeeLamports={executionFeeLamports(
          resolveSniperPlan(getActivePreset(), undefined, ATOMIC_CREATE_BUY_COMPUTE_UNITS),
          ATOMIC_CREATE_BUY_COMPUTE_UNITS
        )}
        marketingBps={marketingOn ? marketingBps : 0}
        solUsd={createSolUsd}
        ticker={ticker.toUpperCase()}
      />
    </div>
  );
}

/* ──────────────────────────────────────────────────────────── */
/* Accent palettes — one per kind. Keeps the green/blue brand     */
/* split in one place so the form body stays readable.            */
/* ──────────────────────────────────────────────────────────── */

interface Accent {
  rgb: string;
  ring: string;
  border: string;
  /** focus-within variants for the wrapper-styled SocialInput.
   *  Kept as literal strings (not derived from `ring`/`border` at
   *  runtime) so Tailwind's JIT scanner actually emits them. */
  ringWithin: string;
  borderWithin: string;
  switchOn: string;
  grad: string;
  gradHover: string;
  /** Solid brand fill for the primary CTA — matches the left-nav
   *  "+ Create" button (green) / its blue counterpart. Used in place
   *  of the gradient so the Create button reads as one clean brand
   *  color. */
  btnSolid: string;
  btnSolidHover: string;
  btnBorder: string;
  text: string;
  /** Disabled/pre-fill Create button — accent-tinted (not dead grey)
   *  so the CTA stays prominent before the form is complete. */
  gradMuted: string;
  btnBorderMuted: string;
  textMuted: string;
  focusVisible: string;
  dropBorder: string;
  dropBg: string;
  iconDiscOn: string;
}

const FAIR_ACCENT: Accent = {
  rgb: "74,222,128",
  ring: "focus:ring-green-400/15",
  border: "focus:border-green-400/70",
  ringWithin: "focus-within:ring-green-400/15",
  borderWithin: "focus-within:border-green-400/70",
  switchOn: "bg-green-400/90",
  grad: "from-green-400 to-green-500",
  gradHover: "hover:from-green-300 hover:to-green-400",
  btnSolid: "bg-green-500",
  btnSolidHover: "hover:bg-green-400",
  btnBorder: "border-green-300/60",
  text: "text-black",
  gradMuted: "from-green-500/30 to-green-600/25",
  btnBorderMuted: "border-green-400/45",
  textMuted: "text-green-100",
  focusVisible: "focus-visible:ring-green-400/40",
  dropBorder: "border-green-400",
  dropBg: "bg-green-500/[0.04]",
  iconDiscOn: "bg-green-500/15 text-green-300 border border-green-400/55",
};

const PRESALE_ACCENT: Accent = {
  rgb: "59,130,246",
  ring: "focus:ring-blue-400/15",
  border: "focus:border-blue-400/70",
  ringWithin: "focus-within:ring-blue-400/15",
  borderWithin: "focus-within:border-blue-400/70",
  switchOn: "bg-blue-400/90",
  grad: "from-blue-400 to-blue-500",
  gradHover: "hover:from-blue-300 hover:to-blue-400",
  btnSolid: "bg-blue-500",
  btnSolidHover: "hover:bg-blue-400",
  btnBorder: "border-blue-300/60",
  text: "text-white",
  gradMuted: "from-blue-500/30 to-blue-600/25",
  btnBorderMuted: "border-blue-400/45",
  textMuted: "text-blue-100",
  focusVisible: "focus-visible:ring-blue-400/40",
  dropBorder: "border-blue-400",
  dropBg: "bg-blue-500/[0.04]",
  iconDiscOn: "bg-blue-500/15 text-blue-300 border border-blue-400/55",
};

/* ──────────────────────────────────────────────────────────── */
/* Reusable primitives                                            */
/* ──────────────────────────────────────────────────────────── */

/** A cohesive, Apple-style form panel: a rounded card with an optional
 *  numbered step chip, a title and a one-line subtitle, then its fields.
 *  Used to give the composer clear, premium visual hierarchy. */
function FormSection({
  step,
  title,
  subtitle,
  accent,
  children,
}: {
  step?: number;
  title: string;
  subtitle?: string;
  accent: Accent;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-ink-700 bg-ink-800 p-5 sm:p-6">
      <header className="flex items-start gap-3 mb-5">
        {step != null && (
          <span
            className="mt-0.5 h-7 w-7 rounded-full inline-flex items-center justify-center shrink-0 text-[12.5px] font-extrabold tabular-nums border"
            style={{
              color: `rgb(${accent.rgb})`,
              borderColor: `rgba(${accent.rgb},0.4)`,
              background: `rgba(${accent.rgb},0.1)`,
            }}
            aria-hidden
          >
            {step}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-[15px] font-extrabold text-white tracking-tight leading-tight">
            {title}
          </h2>
          {subtitle && (
            <p className="text-[12px] text-ink-400 leading-snug mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

function FieldGroup({
  label,
  hint,
  rightAction,
  children,
}: {
  label: string;
  hint?: string;
  rightAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[12.5px] font-semibold text-ink-200">
          {label}
        </label>
        <div className="inline-flex items-center gap-3">
          {rightAction}
          {hint && (
            <span className="text-[10.5px] tabular-nums text-ink-500 font-medium">
              {hint}
            </span>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

function ModernInput({
  value,
  onChange,
  placeholder,
  maxLength,
  mono,
  invalid,
  focus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  maxLength?: number;
  mono?: boolean;
  invalid?: boolean;
  focus: string;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      maxLength={maxLength}
      className={cn(
        "w-full h-12 rounded-2xl bg-ink-800/60 border px-4 text-[14.5px] text-white placeholder-ink-500",
        "transition-all duration-150 focus:outline-none focus:bg-ink-800",
        focus,
        invalid
          ? "border-rose-400/55"
          : "border-ink-700/70 hover:border-ink-600",
        mono && "font-mono uppercase tracking-wider tabular-nums"
      )}
    />
  );
}

function ModernTextarea({
  value,
  onChange,
  placeholder,
  rows,
  maxLength,
  focus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  rows?: number;
  maxLength?: number;
  focus: string;
}) {
  return (
    <textarea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={rows ?? 3}
      maxLength={maxLength}
      className={cn(
        "w-full rounded-2xl bg-ink-800/60 border px-4 py-3 text-[14px] text-white placeholder-ink-500 leading-relaxed resize-y",
        "transition-all duration-150 focus:outline-none focus:bg-ink-800",
        focus,
        "border-ink-700/70 hover:border-ink-600"
      )}
    />
  );
}

function SocialInput({
  icon,
  value,
  onChange,
  placeholder,
  ariaLabel,
  accent,
}: {
  icon: React.ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  ariaLabel: string;
  accent: Accent;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 px-4 h-12 rounded-2xl bg-ink-800/60 border border-ink-700/70 hover:border-ink-600 transition-all duration-150 focus-within:ring-2 focus-within:bg-ink-800",
        accent.ringWithin,
        accent.borderWithin
      )}
    >
      <span className="text-ink-400 shrink-0">{icon}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="flex-1 bg-transparent text-[13px] text-white placeholder-ink-500 focus:outline-none"
      />
    </div>
  );
}

function Collapsible({
  open,
  onToggle,
  label,
  optional,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  label: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-ink-800 bg-ink-950/40 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-4 py-3.5 text-left hover:bg-ink-900/60 transition group"
      >
        <span className="text-[12.5px] font-bold text-ink-200 group-hover:text-white transition">
          {label}
        </span>
        {optional && (
          <span className="text-[11px] text-ink-500">(Optional)</span>
        )}
        <span className="flex-1" />
        <ChevronDown
          size={15}
          className={cn(
            "text-ink-400 group-hover:text-white transition-transform",
            open && "rotate-180"
          )}
        />
      </button>
      {open && (
        <div className="px-4 pb-4 pt-3 border-t border-ink-800/60">
          {children}
        </div>
      )}
    </div>
  );
}

function SpecBlock({
  icon,
  title,
  rows,
}: {
  icon: React.ReactNode;
  title: string;
  rows: string[];
}) {
  return (
    <div className="space-y-1.5">
      <div className="inline-flex items-center gap-2 text-ink-300">
        {icon}
        <span className="text-[12.5px] font-bold text-white">{title}</span>
      </div>
      <ul className="space-y-1 pl-0.5">
        {rows.map((r) => (
          <li
            key={r}
            className="text-[11.5px] text-ink-400 leading-snug flex gap-1.5"
          >
            <span className="text-ink-600 mt-[3px] shrink-0">•</span>
            <span>{r}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FeatureToggleCard({
  icon,
  tone,
  title,
  subtitle,
  disclaimer,
  info,
  on,
  onToggle,
  accent,
  disabled = false,
  badge,
  children,
}: {
  icon: React.ReactNode;
  tone: "green" | "blue" | "yellow" | "rose" | "gold";
  title: string;
  /** The toggle's own line. NOT clamped: the Marketing card's is the
   *  founder's full sentence (marketing-pivot P6), and a creator must be able
   *  to read the whole of what they are switching on. */
  subtitle: string;
  disclaimer?: string;
  /** Longer explanation revealed by the (i) affordance. When omitted,
   *  no info icon is shown. */
  info?: React.ReactNode;
  on: boolean;
  onToggle: () => void;
  accent: Accent;
  /** Renders the card grayed out + non-interactive (e.g. "Coming
   *  soon" features). The switch is hidden in favor of `badge`. */
  disabled?: boolean;
  /** Small pill shown where the switch normally sits — used with
   *  `disabled` to label a not-yet-live feature. */
  badge?: string;
  /** Config panel rendered below the toggle row when the feature is
   *  on (e.g. Big Red's mode selector). */
  children?: React.ReactNode;
}) {
  // Every card is an independent on/off switch. The one-of contract pick of
  // step 1 is its own radio (ContractOptionCard), not a variant of this: the
  // creator leg is divided by sliders, and the pick only constrains them.
  const [infoOpen, setInfoOpen] = useState(false);
  const iconDisc = disabled
    ? "bg-ink-800 border-ink-700 text-ink-500"
    : tone === "green"
      ? "bg-green-500/15 border-green-400/45 text-green-300"
      : tone === "blue"
      ? "bg-blue-500/15 border-blue-400/45 text-blue-300"
      : tone === "rose"
      ? "bg-rose-500/15 border-rose-400/45 text-rose-300"
      : tone === "gold"
      ? "bg-amber-500/15 border-amber-400/50 text-amber-300"
      : "bg-yellow-500/15 border-yellow-400/50 text-yellow-300";
  const showConfig = !disabled && on && !!children;
  return (
    <div
      className={cn(
        "rounded-2xl border transition-all duration-200",
        disabled
          ? "border-ink-700 bg-ink-800 opacity-60"
          : on
            ? "bg-ink-800"
            : "border-ink-700/80 bg-ink-800"
      )}
      style={
        !disabled && on
          ? {
              borderColor: `rgba(${accent.rgb},0.5)`,
              boxShadow: `0 0 28px -16px rgba(${accent.rgb},0.55), inset 0 0 0 1px rgba(${accent.rgb},0.06)`,
            }
          : undefined
      }
    >
      <button
        type="button"
        onClick={disabled ? undefined : onToggle}
        disabled={disabled}
        aria-pressed={!disabled ? on : undefined}
        className={cn(
          "group/feat w-full flex items-center gap-3.5 rounded-2xl px-4 py-3.5 text-left",
          "transition-colors duration-200",
          disabled
            ? "cursor-not-allowed"
            : on
              ? ""
              : "hover:bg-ink-800/40"
        )}
      >
        <span
          className={cn(
            "h-10 w-10 rounded-xl inline-flex items-center justify-center shrink-0 border transition-transform duration-200",
            !disabled && "group-hover/feat:scale-105",
            iconDisc
          )}
          aria-hidden
        >
          {icon}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "text-[14px] font-extrabold tracking-tight leading-tight",
                disabled ? "text-ink-300" : "text-white"
              )}
            >
              {title}
            </span>
            {info && (
              // Not a <button> (we're inside the toggle <button>); a
              // span with role=button + stopPropagation so opening the
              // info doesn't flip the toggle.
              <span
                role="button"
                tabIndex={0}
                aria-label={`What is ${title}?`}
                aria-expanded={infoOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setInfoOpen((v) => !v);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    setInfoOpen((v) => !v);
                  }
                }}
                className={cn(
                  "shrink-0 inline-flex items-center justify-center h-[16px] w-[16px] rounded-full border cursor-pointer transition-colors",
                  infoOpen
                    ? "border-white/40 text-white bg-white/10"
                    : "border-ink-600 text-ink-400 hover:border-ink-500 hover:text-ink-200"
                )}
              >
                <Info size={10} strokeWidth={2.5} />
              </span>
            )}
          </div>
          <div className="text-[12.5px] text-ink-400 leading-snug mt-1">
            {subtitle}
          </div>
          {disclaimer && (
            <div className="text-[10.5px] text-ink-500 leading-snug mt-1">
              {disclaimer}
            </div>
          )}
        </div>
        {disabled ? (
          badge ? (
            <span className="shrink-0 inline-flex items-center rounded-full border border-ink-700 bg-ink-800/80 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-400">
              {badge}
            </span>
          ) : null
        ) : (
          <Switch on={on} accent={accent} />
        )}
      </button>

      {info && infoOpen && (
        <div className="px-4 pb-4 -mt-1">
          <div className="rounded-xl border border-ink-700/70 bg-ink-950/50 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-300">
            {info}
          </div>
        </div>
      )}

      {showConfig && (
        <div className="px-4 pb-4 pt-0 border-t border-ink-700/50 mt-0">
          <div className="pt-3.5">{children}</div>
        </div>
      )}
    </div>
  );
}

/** One option of step 1's one-of contract pick (§3.1) — a radio, not a
 *  switch: picking one is unpicking the other. A disabled option says why in
 *  its own words (the capability sentence, or its entry's line). */
function ContractOptionCard({
  name,
  line,
  icon,
  tone,
  selected,
  disabled = false,
  reason = null,
  onPick,
  accent,
}: {
  name: string;
  line: string;
  icon: React.ReactNode;
  tone: "rose" | "gold" | "emerald" | "ink";
  selected: boolean;
  disabled?: boolean;
  /** Why this option cannot be picked here, when it is a chain fact. */
  reason?: string | null;
  onPick?: () => void;
  accent: Accent;
}) {
  const disc = disabled
    ? "bg-ink-800 border-ink-700 text-ink-500"
    : tone === "rose"
      ? "bg-rose-500/15 border-rose-400/45 text-rose-300"
      : tone === "gold"
        ? "bg-amber-500/15 border-amber-400/50 text-amber-300"
        : tone === "emerald"
          ? "bg-emerald-500/15 border-emerald-400/50 text-emerald-300"
          : "bg-ink-800 border-ink-700 text-ink-300";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={disabled ? undefined : onPick}
      className={cn(
        "flex h-full flex-col items-start gap-2 rounded-2xl border px-3.5 py-3 text-left transition-colors",
        disabled
          ? "cursor-not-allowed border-ink-700 bg-ink-800 opacity-60"
          : selected
            ? "bg-ink-800"
            : "border-ink-700/80 bg-ink-800 hover:border-ink-600 hover:bg-ink-800/60"
      )}
      style={
        !disabled && selected
          ? {
              borderColor: `rgba(${accent.rgb},0.55)`,
              boxShadow: `0 0 28px -16px rgba(${accent.rgb},0.55), inset 0 0 0 1px rgba(${accent.rgb},0.06)`,
            }
          : undefined
      }
    >
      <span className="flex w-full items-center gap-2.5">
        <span
          className={cn("h-9 w-9 rounded-xl inline-flex items-center justify-center shrink-0 border", disc)}
          aria-hidden
        >
          {icon}
        </span>
        <span
          className={cn(
            "flex-1 text-[13.5px] font-extrabold tracking-tight leading-tight",
            disabled ? "text-ink-300" : "text-white"
          )}
        >
          {name}
        </span>
        <span
          className={cn(
            "h-4 w-4 rounded-full border inline-flex items-center justify-center shrink-0",
            selected ? "border-white/60" : "border-ink-600"
          )}
          aria-hidden
        >
          {selected && (
            <span className="h-2 w-2 rounded-full" style={{ background: `rgb(${accent.rgb})` }} />
          )}
        </span>
      </span>
      <span className="text-[11.5px] leading-snug text-ink-400">{line}</span>
      {reason && <span className="text-[11px] leading-snug text-rose-200/80">{reason}</span>}
    </button>
  );
}

/** The rail's read-only summary under the preview: the four choices, read
 *  back, never edited (§3.1). Takes finished strings so the rail memo can
 *  compare them by value. */
function LaunchSummary({
  chainLine,
  contractLine,
  marketingLine,
  pairLine,
}: {
  chainLine: string;
  contractLine: string;
  marketingLine: string;
  pairLine: string;
}) {
  const rows: [string, string][] = [
    ["Chain", chainLine],
    ["Contract", contractLine],
    ["Pre-launch marketing", marketingLine],
    ["Liquidity pair", pairLine],
  ];
  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-800 px-4 py-3.5">
      <div className="mb-2.5 flex items-center gap-2">
        <Sparkles size={13} className="text-ink-400" />
        <span className="text-[12px] uppercase font-extrabold tracking-wider text-ink-300">
          Your launch
        </span>
        <span className="flex-1 h-px bg-ink-700" />
      </div>
      <dl className="space-y-2">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[10.5px] font-bold uppercase tracking-wide text-ink-500">{label}</dt>
            <dd className="text-[12px] leading-snug text-ink-200">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The hashtag field's status line: the format verdict first (the registry's
 *  own rule, live), then the server's availability answer for the ticker and
 *  the tag. "Could not check" is its own state, never "taken" — the pipeline
 *  asks again before any signature either way. With `verdict` null (Curated)
 *  only the ticker's answer is shown. */
function HashtagStatus({
  typed,
  verdict,
  tickerReady,
  availability,
}: {
  typed: boolean;
  verdict: ReturnType<typeof inspectHashtag> | null;
  tickerReady: boolean;
  availability: { status: "checking" | "available" | "unavailable" | "error"; code?: string; reason?: string } | null;
}) {
  const line = "mt-1 flex items-start gap-1.5 text-[11px] leading-snug";
  if (verdict && !typed) {
    return (
      <p className={cn(line, "text-ink-500")}>
        Required — the tag people post with on X. Letters, numbers and underscores.
      </p>
    );
  }
  if (verdict && !verdict.ok) {
    return (
      <p className={cn(line, "text-rose-300")}>
        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
        <span>{verdict.reason}</span>
      </p>
    );
  }
  if (!tickerReady) {
    return (
      <p className={cn(line, "text-ink-500")}>
        Set your ticker in step 2 — it is checked together with {verdict ? "the hashtag" : "the campaign"}.
      </p>
    );
  }
  const tag = verdict && verdict.ok ? displayHashtag(verdict.tag) : null;
  if (!availability || availability.status === "checking") {
    return (
      <p className={cn(line, "text-ink-400")}>
        <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin" />
        <span>{tag ? `Checking ${tag} and your ticker…` : "Checking your ticker is free for a campaign…"}</span>
      </p>
    );
  }
  if (availability.status === "available") {
    return (
      <p className={cn(line, "text-emerald-300")}>
        <ShieldCheck size={12} className="mt-0.5 shrink-0" />
        <span>{tag ? `${tag} and your ticker are free.` : "Your ticker is free for a campaign."}</span>
      </p>
    );
  }
  if (availability.status === "unavailable") {
    const fallback =
      availability.code === "TICKER_TAKEN"
        ? "Another coin already ran a pre-launch campaign for this ticker — a ticker can carry only one."
        : availability.code === "TAKEN"
          ? `Another campaign already uses ${tag ?? "that hashtag"}.`
          : "That hashtag can't be used.";
    return (
      <p className={cn(line, "text-rose-300")}>
        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
        <span>{availability.reason ?? fallback}</span>
      </p>
    );
  }
  return (
    <p className={cn(line, "text-amber-200")}>
      <AlertTriangle size={12} className="mt-0.5 shrink-0" />
      <span>{availability.reason ?? "Couldn't check availability."}</span>
    </p>
  );
}

/** The Founder-curated slice table (§3.7): an @handle or a pasted wallet and
 *  its slice as a percent of SUPPLY per row, both units shown ("N% of supply
 *  · M% of the allocation"), the resolved wallet beside each handle, and the
 *  total against the allocation. Renders the parent's verdicts — every rule
 *  lives in the parent, which the submit re-checks. */
function CuratedSliceTable({
  views,
  allocationBps,
  totalBps,
  overAllocation,
  onChange,
  onAdd,
  onRemove,
  onRetry,
}: {
  views: {
    id: number;
    who: string;
    pct: string;
    handle: string | null;
    wallet: string | null;
    bps: number | null;
    issue: string | null;
    resolving: boolean;
    retryable: boolean;
  }[];
  allocationBps: number;
  totalBps: number;
  overAllocation: boolean;
  onChange: (id: number, field: "who" | "pct", value: string) => void;
  onAdd: () => void;
  onRemove: (id: number) => void;
  /** Ask again for a "could not" answer — a handle, or a pasted wallet's
   *  own-wallet check. */
  onRetry: (key: string) => void;
}) {
  const ofAllocation = (bps: number) =>
    `${Number(((bps / allocationBps) * 100).toFixed(2))}% of the allocation`;
  return (
    <div className="rounded-2xl border border-ink-700/70 bg-ink-900/40 px-4 py-3.5 space-y-3">
      <div className="flex items-center gap-2">
        <span className="text-ink-300">
          <Users size={16} />
        </span>
        <span className="text-[12.5px] font-bold text-ink-100">Slices</span>
        <span className="ml-auto text-[10.5px] font-semibold text-ink-500">% of supply</span>
      </div>
      <p className="text-[11px] leading-snug text-ink-400">
        Give each wallet its slice as a percent of supply — an @handle is resolved to the
        Solana wallet Sigma will pay, shown beside it before you sign. Your own wallets
        can&apos;t take a slice. The slices are published on chain by your own signature right
        after creation, and you can edit them from your dashboard until the window closes.
      </p>
      <div className="space-y-2.5">
        {views.map((v, i) => (
          <div key={v.id} className="space-y-1">
            <div className="flex items-center gap-2">
              <input
                value={v.who}
                onChange={(e) => onChange(v.id, "who", e.target.value)}
                placeholder="@handle or wallet address"
                aria-label={`Slice ${i + 1} recipient`}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className={cn(
                  "min-w-0 flex-1 rounded-xl border bg-ink-950/60 px-3 py-2 text-[12.5px] text-white placeholder:text-ink-600 outline-none transition-colors",
                  v.who.trim().startsWith("@") ? "" : "font-mono",
                  v.issue && v.who.trim() ? "border-rose-500/60" : "border-ink-700/80 focus:border-ink-500"
                )}
              />
              <div className="relative w-[92px] shrink-0">
                <input
                  value={v.pct}
                  onChange={(e) => onChange(v.id, "pct", e.target.value.replace(/[^0-9.]/g, "").slice(0, 5))}
                  inputMode="decimal"
                  placeholder="0.5"
                  aria-label={`Slice ${i + 1} percent of supply`}
                  className="w-full rounded-xl border border-ink-700/80 bg-ink-950/60 py-2 pl-3 pr-7 text-right text-[12.5px] font-bold tabular-nums text-white placeholder:text-ink-600 outline-none transition-colors focus:border-ink-500"
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-ink-500">
                  %
                </span>
              </div>
              <button
                type="button"
                onClick={() => onRemove(v.id)}
                disabled={views.length <= 1}
                aria-label={`Remove slice ${i + 1}`}
                className="shrink-0 h-8 w-8 rounded-lg inline-flex items-center justify-center text-ink-400 hover:text-white hover:bg-ink-800 transition-colors disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <Trash2 size={14} />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-0.5 text-[10.5px] leading-snug">
              {v.handle && v.resolving && (
                <span className="inline-flex items-center gap-1 text-ink-400">
                  <Loader2 size={11} className="animate-spin" /> Resolving @{v.handle}…
                </span>
              )}
              {!v.handle && v.wallet && v.resolving && (
                <span className="inline-flex items-center gap-1 text-ink-400">
                  <Loader2 size={11} className="animate-spin" /> Checking this wallet isn&apos;t one of yours…
                </span>
              )}
              {v.handle && v.wallet && (
                <span className="text-emerald-300" title={v.wallet}>
                  @{v.handle} → <span className="font-mono">{shortWallet(v.wallet)}</span>
                </span>
              )}
              {v.bps !== null && (
                <span className="text-ink-400 tabular-nums">
                  {bpsPctLabel(v.bps)} of supply · {ofAllocation(v.bps)}
                </span>
              )}
              {v.issue && v.who.trim() && (
                <span className="inline-flex items-center gap-1 text-rose-300">
                  <AlertTriangle size={11} className="shrink-0" />
                  {v.issue}
                  {(v.handle || v.wallet) && v.retryable && (
                    <button
                      type="button"
                      onClick={() => onRetry((v.handle ?? v.wallet) as string)}
                      className="ml-1 font-bold underline decoration-dotted hover:text-white"
                    >
                      Retry
                    </button>
                  )}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex items-center gap-1 rounded-lg border border-ink-600 px-2 py-1 text-[11px] font-bold text-ink-200 hover:border-ink-500 hover:text-white transition-colors"
        >
          <Plus size={12} /> Add a slice
        </button>
        <span
          role="status"
          className={cn(
            "text-[11px] font-semibold tabular-nums",
            overAllocation ? "text-rose-300" : "text-ink-300"
          )}
        >
          Slices total {bpsPctLabel(totalBps)} of supply · {ofAllocation(totalBps)}
        </span>
      </div>
      <p className={cn("text-[11px] leading-snug", overAllocation ? "text-rose-300" : "text-ink-500")}>
        {overAllocation
          ? `That is more than your ${bpsPctLabel(allocationBps)} allocation — lower a slice or raise the allocation above.`
          : totalBps < allocationBps
            ? `The ${bpsPctLabel(allocationBps - totalBps)} of supply you don't assign burns once claims close.`
            : "Every token of the allocation is assigned."}
      </p>
    </div>
  );
}

/** The three sliders of the split (pivot §6.7): team wallet / you (dev) /
 *  holders, each 0..`leg` in whole bps, with the live sum line.
 *
 *  Independent on purpose: the founder's contract is three integer sliders
 *  whose SUM is gated, so the line beside them says "= 49 of 50 — must equal
 *  50" rather than a thumb silently dragging another. The one convenience is
 *  the "give the rest to you" button, which sets the dev share to whatever
 *  the other two leave — the dev is where rounding dust lands on chain too.
 *
 *  Its ids come from `useId` so each label binds its own input. (They were
 *  minted per mount while the contract controls were mounted twice — rail and
 *  form; step 1 now mounts them once, and the ids stay unique regardless.)
 *
 *  Every percentage printed here is a label from fees.ts's split helpers —
 *  the chain's leg divided by the slider's ratio — never a typed rate; and
 *  `leg` arrives from `creatorLegBpsFor`, never as a number written here. */
function SplitSliders({
  split,
  setSplit,
  leg,
  chain,
  pairMarket,
  holdersLockReason = null,
  teamLockReason = null,
  devNote,
  accent,
}: {
  split: LaunchSplitInput;
  setSplit: (s: LaunchSplitInput) => void;
  /** `creatorLegBpsFor(chain)` — the sliders' ceiling and the sum to reach. */
  leg: number;
  chain: "solana" | "robinhood";
  /** O6: a pair market cannot carry a holders share — the holders slider is
   *  held at 0 and disabled, and says so. */
  pairMarket: boolean;
  /** A second reason the holders slider is held at 0 — Big Red is the pick
   *  (it keeps holders at 0), or the Robinhood curve has no Gold factory
   *  bound. Shown in place of the pair sentence. */
  holdersLockReason?: string | null;
  /** Big Red is the pick: the team slider is held at 0 and disabled too. */
  teamLockReason?: string | null;
  /** What the dev share is under the current pick (yours, or Big Red's). */
  devNote: string;
  accent: Accent;
}) {
  const holdersLocked = pairMarket || !!holdersLockReason;
  const teamId = useId();
  const devId = useId();
  const holdersId = useId();
  const sum = split.teamBps + split.devBps + split.holdersBps;
  const ok = splitSumIsValid(split, chain);
  const remainder = leg - split.teamBps - split.holdersBps;
  const teamPct = teamFeeLabelFor(chain, split);
  // The dev's readout is ITS OWN bps as a label. devFeeLabelFor derives the
  // dev as leg − team − holders (the cut the chain pays), which equals
  // split.devBps whenever the sum holds — and printed "50 bps — 0.25%" on an
  // unbalanced split (e2e sweep 2026-11-17). Same number both ways now.
  const devPct = ok ? devFeeLabelFor(chain, split) : feeLabel(split.devBps);
  const holdersPct = holdersFeeLabelFor(chain, split);
  // CLAMPED: no move can take the three past the leg. Team and holders take
  // their bps FROM the dev (dev = leg − team − holders, each capped at what
  // the other non-dev share leaves), so moving them keeps team + dev +
  // holders == leg; the dev slider is capped at what team and holders leave
  // (a dev below that is the "Give the rest to you" state below). Before
  // this, three free sliders reached 10 + 50 + 15 = 75 of 50.
  const set = (key: keyof LaunchSplitInput, raw: number) => {
    const n = Math.max(0, Math.min(leg, Math.round(raw)));
    if (key === "devBps") {
      setSplit({ ...split, devBps: Math.min(n, Math.max(0, leg - split.teamBps - split.holdersBps)) });
      return;
    }
    const other = key === "teamBps" ? split.holdersBps : split.teamBps;
    const v = Math.min(n, Math.max(0, leg - other));
    const next = { ...split, [key]: v };
    setSplit({ ...next, devBps: leg - next.teamBps - next.holdersBps });
  };
  // The label row above each slider: the share's name, its rate as a label
  // and its whole-bps figure.
  const readout = (id: string, label: string, pct: string, bps: number) => (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={id} className="text-[11px] font-bold uppercase tracking-wide text-ink-400">
        {label}
      </label>
      <span className="text-[12px] font-bold tabular-nums text-ink-200">
        {pct}
        <span className="ml-1.5 text-[10.5px] font-semibold text-ink-500">{bps} bps</span>
      </span>
    </div>
  );
  const track = "mt-1 h-1.5 w-full appearance-none rounded-md bg-ink-700";
  // Three literal range inputs, deliberately not a map: each share is its
  // own named control (verify-indexer §5e counts them), bound to its own
  // field of the split.
  return (
    <div className="rounded-2xl border border-ink-700/70 bg-ink-900/40 px-4 py-3.5 space-y-3">
      <div className="flex items-center gap-2">
        <span className="text-ink-300">
          <SlidersHorizontal size={16} />
        </span>
        <span className="text-[12.5px] font-bold text-ink-100">Divide the creator leg</span>
        <span className="ml-auto text-[10.5px] font-semibold tabular-nums text-ink-500">
          whole bps · {leg} total
        </span>
      </div>

      <div>
        {readout(teamId, "Team wallet", teamPct, split.teamBps)}
        <input
          id={teamId}
          type="range"
          min={0}
          max={leg}
          step={1}
          value={split.teamBps}
          disabled={!!teamLockReason}
          onChange={(e) => {
            if (!teamLockReason) set("teamBps", Number(e.target.value));
          }}
          aria-valuemin={0}
          aria-valuemax={leg}
          aria-valuenow={split.teamBps}
          aria-valuetext={`${split.teamBps} bps — ${teamPct} of every trade to the team wallet`}
          className={cn(track, teamLockReason ? "cursor-not-allowed opacity-50" : "cursor-pointer")}
          style={{ accentColor: `rgb(${accent.rgb})` }}
        />
        <p className="mt-1 text-[10.5px] leading-snug text-ink-500">
          {teamLockReason ?? "A partner's share, paid to the verified Sigma wallet you name below."}
        </p>
      </div>

      <div>
        {readout(devId, "You (dev)", devPct, split.devBps)}
        <input
          id={devId}
          type="range"
          min={0}
          max={leg}
          step={1}
          value={split.devBps}
          onChange={(e) => set("devBps", Number(e.target.value))}
          aria-valuemin={0}
          aria-valuemax={leg}
          aria-valuenow={split.devBps}
          aria-valuetext={`${split.devBps} bps — ${devPct} of every trade to you`}
          className={cn(track, "cursor-pointer")}
          style={{ accentColor: `rgb(${accent.rgb})` }}
        />
        <p className="mt-1 text-[10.5px] leading-snug text-ink-500">{devNote}</p>
      </div>

      <div>
        {readout(holdersId, "Holders", holdersPct, split.holdersBps)}
        <input
          id={holdersId}
          type="range"
          min={0}
          max={leg}
          step={1}
          value={split.holdersBps}
          disabled={holdersLocked}
          onChange={(e) => set("holdersBps", Number(e.target.value))}
          aria-valuemin={0}
          aria-valuemax={leg}
          aria-valuenow={split.holdersBps}
          aria-valuetext={`${split.holdersBps} bps — ${holdersPct} of every trade to holders`}
          className={cn(track, holdersLocked ? "cursor-not-allowed opacity-50" : "cursor-pointer")}
          style={{ accentColor: `rgb(${accent.rgb})` }}
        />
        <p className="mt-1 text-[10.5px] leading-snug text-ink-500">
          {holdersLockReason
            ? holdersLockReason
            : pairMarket
            ? "A holders share can't ride on a pair market yet — the holders vault is denominated in the chain's native coin. Holders is held at 0 here; pair with the native coin to reflect to holders."
            : "Reflected to your holders through Gold, pro-rata by balance — and waived in the Golden Hour you pick below."}
        </p>
      </div>
      {/* The sum line — the same rule `valid` and the submit handler run,
          printed beside the numbers so the creator sees why the button is
          off before they reach it. */}
      <p
        role="status"
        className={cn(
          "flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold tabular-nums",
          ok ? "text-emerald-300" : "text-rose-300"
        )}
      >
        <span>
          Team {split.teamBps} + Dev {split.devBps} + Holders {split.holdersBps} = {sum} of {leg}
          {ok ? " bps ✓" : ` — must equal ${leg}`}
        </span>
        {!ok && remainder >= 0 && (
          <button
            type="button"
            onClick={() => set("devBps", remainder)}
            className="rounded-md border border-ink-600 px-1.5 py-0.5 text-[10.5px] font-bold text-ink-200 hover:border-ink-500 hover:text-white transition-colors"
          >
            Give the rest to you ({remainder} bps)
          </button>
        )}
      </p>
    </div>
  );
}

/** "Team wallet" — the launch referral field (spec §1.6), required iff the
 *  team share is above 0 (pivot O7).
 *
 *  ⚠️ THE USER-VISIBLE NAME IS "TEAM WALLET"; THE WIRE IS STILL "referral".
 *  Founder rename 2026-10-03: a creator reads this as their own internal
 *  allocation, like a dev wallet. The TokenLaunch.referralWallet column and
 *  /api/launchpad/referral/check keep their names — renaming either would
 *  break the API contract for zero user benefit. So identifiers here stay
 *  `referral*` ON PURPOSE; only the words a creator reads changed. Do not
 *  "finish" the rename by touching the wire.
 *
 *  Two ways in, ONE string out. A creator pastes a wallet, or types `@` and
 *  picks a Sigma account from the typeahead (the DM recipient picker's
 *  pattern); the pick resolves to the wallet that account holds on the
 *  launch's chain and is written into the same input, so everything
 *  downstream reads an address. The parent checks the string live against
 *  /api/launchpad/referral/check and passes the verdict down. This component
 *  only RENDERS that verdict — it never decides eligibility, so the words a
 *  creator reads are the server's own `message` (NO_PROFILE,
 *  NO_VERIFICATION_BADGE, SELF_REFERRAL, NO_WALLET_ON_CHAIN — "ask them to
 *  sign in to Sigma once") and the badge rule has exactly one implementation.
 *
 *  Its ids come from `useId`, so the label binds its own input wherever it is
 *  mounted.
 *
 *  ⚠️ THE COPY IS LOAD-BEARING AND IS NEVER "ON TOP". The partner is paid OUT
 *  OF the creator's own leg: the trader's total does not move, Sigma's leg
 *  does not move, and the liquidity leg does not move. Every figure printed
 *  here is the slider's own share as a label from fees.ts, so the arithmetic
 *  is visible rather than asserted. */
function ReferralPartnerField({
  value,
  setValue,
  verdict,
  accent,
  required,
  teamFeeLabel,
  devFeeLabel,
  handleMode,
  handleQuery,
  handleResults,
  handleSearching,
  pickingHandle,
  onPickHandle,
}: {
  value: string;
  setValue: (v: string) => void;
  /** The server's answer for the string CURRENTLY in the box, or null while
   *  one has not been fetched for it yet. The parent guarantees the pairing —
   *  this component never has to wonder which address a verdict is about. */
  verdict: {
    status: "checking" | "ok" | "refused" | "error";
    username?: string;
    badges?: { kind: string; label: string }[];
    message?: string;
    code?: string;
  } | null;
  accent: Accent;
  /** `split.teamBps > 0` — the field is required exactly then; otherwise it
   *  renders as a note and nothing typed in it is sent. */
  required: boolean;
  /** The team share as a label ("0.10%") and what stays with the creator. */
  teamFeeLabel: string;
  devFeeLabel: string;
  /** The `@` mode and its typeahead, owned by the parent beside the verdict. */
  handleMode: boolean;
  handleQuery: string;
  handleResults: HandlePick[];
  handleSearching: boolean;
  pickingHandle: string | null;
  onPickHandle: (username: string) => void;
}) {
  const id = useId();
  const listId = useId();
  const refused = verdict?.status === "refused" || verdict?.status === "error";
  return (
    <div
      className={cn(
        "rounded-2xl border border-ink-700/70 bg-ink-900/40 px-4 py-3.5",
        !required && "opacity-70"
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-ink-300">
          <Handshake size={16} />
        </span>
        <label htmlFor={id} className="text-[12.5px] font-bold text-ink-100">
          Team wallet{" "}
          <span className="font-semibold text-ink-500">
            {required ? "(required — the team has a share)" : "(no team share)"}
          </span>
        </label>
      </div>

      {!required ? (
        <p className="mt-2 text-[11px] leading-relaxed text-ink-400">
          Give the team a share on the slider above to name the wallet it is paid to. With
          the team at 0 bps no wallet is needed, and none is sent.
        </p>
      ) : (
        <>
          <input
            id={id}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Paste a wallet address, or type @ to pick a Sigma account"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={refused || undefined}
            aria-autocomplete={handleMode ? "list" : undefined}
            aria-controls={handleMode ? listId : undefined}
            aria-expanded={handleMode ? handleResults.length > 0 : undefined}
            className={cn(
              "mt-2 w-full rounded-xl border bg-ink-950/60 px-3 py-2 text-[13px] text-white placeholder:text-ink-600 outline-none transition-colors",
              !handleMode && "font-mono",
              refused
                ? "border-rose-500/60 focus:border-rose-400"
                : "border-ink-700/80 focus:border-ink-500"
            )}
          />

          {/* The `@` picklist. Rows carry what the search route returns —
              avatar, @username, display name, badges — and NO wallet: the
              address is resolved per pick by the session-gated check, on
              the launch's chain, and written into the input above. */}
          {handleMode && (
            <div
              id={listId}
              role="listbox"
              aria-label="Sigma accounts"
              className="mt-2 overflow-hidden rounded-xl border border-ink-700/80 bg-ink-950/60"
            >
              {handleQuery.length === 0 ? (
                <div className="px-3 py-2 text-[11.5px] text-ink-500">
                  Type a @handle to search Sigma accounts.
                </div>
              ) : handleSearching && handleResults.length === 0 ? (
                <div className="flex items-center gap-1.5 px-3 py-2 text-[11.5px] text-ink-400">
                  <Loader2 size={12} className="animate-spin" />
                  Searching…
                </div>
              ) : handleResults.length === 0 ? (
                <div className="px-3 py-2 text-[11.5px] text-ink-500">
                  No Sigma account matches “@{handleQuery}”.
                </div>
              ) : (
                handleResults.map((u) => {
                  const picking = pickingHandle === u.username;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      disabled={pickingHandle !== null}
                      onClick={() => onPickHandle(u.username)}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-60"
                    >
                      <Avatar src={u.avatarUrl} alt={u.username} size={28} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-bold text-white">
                            @{u.username}
                          </span>
                          <BadgeRow badges={u.badges} size={12} max={3} />
                        </span>
                        {u.displayName && (
                          <span className="block truncate text-[11px] text-ink-400">
                            {u.displayName}
                          </span>
                        )}
                      </span>
                      {picking ? (
                        <Loader2 size={12} className="shrink-0 animate-spin text-ink-300" />
                      ) : (
                        <span className="shrink-0 text-[10.5px] font-bold text-ink-400">
                          Use wallet
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* The verdict. One line, the server's words, and a shape per state —
              "we could not check" is NOT shown as a refusal (see the parent). */}
          {verdict?.status === "checking" && (
            <div className="mt-2 flex items-center gap-1.5 text-[11.5px] text-ink-400">
              <Loader2 size={12} className="animate-spin" />
              Checking that wallet…
            </div>
          )}
          {verdict?.status === "ok" && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <ShieldCheck size={12} className="text-emerald-400" />
              <span className="font-bold text-emerald-300">@{verdict.username}</span>
              {(verdict.badges ?? []).map((b) => (
                <span
                  key={`${b.kind}:${b.label}`}
                  className="inline-flex items-center rounded-full border border-emerald-400/30 bg-emerald-500/[0.08] px-2 py-0.5 text-[10.5px] font-semibold text-emerald-200"
                >
                  {b.label}
                </span>
              ))}
              <span className="text-ink-400">
                gets {teamFeeLabel} of every trade; {devFeeLabel} stays with you.
              </span>
            </div>
          )}
          {refused && (
            <div className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-rose-200">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-rose-400" />
              <span>
                {verdict?.message}
                {verdict?.code ? (
                  <span className="ml-1.5 font-mono text-[10px] text-rose-300/80">
                    {verdict.code}
                  </span>
                ) : null}
              </span>
            </div>
          )}

          <div
            className="mt-2.5 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed"
            style={{
              borderColor: `rgba(${accent.rgb},0.35)`,
              background: `rgba(${accent.rgb},0.07)`,
              color: "rgb(203,213,225)",
            }}
          >
            {teamFeeLabel} of every trade goes to this team wallet, for
            the life of the market — the total trading fee and every other leg are
            unchanged. The wallet needs a verified Sigma profile with a wallet on this
            chain, and cannot be changed after launch.
          </div>
        </>
      )}
    </div>
  );
}

/** Big Red's buyback / liquidity split — the slider (BIG_RED_BUYBACK_BPS_MIN).
 *
 *  Its own component so the input's id comes from `useId` (it was minted per
 *  mount while the Big Red controls were mounted twice; step 1 mounts them
 *  once now, under the Big Red pick).
 *
 *  The props keep the names of the state they bind (`bigRedBuybackPct` /
 *  `setBigRedBuybackPct`) so the control and its readout read as the state
 *  they are, and so scripts/verify-bigred.mjs C1 — which pins that the creator
 *  has a real control bound to this field and a readout of it — keeps binding
 *  the thing it names. */
function BigRedSplitControl({
  bigRedBuybackPct,
  setBigRedBuybackPct,
  accent,
  isRobinhood,
}: {
  bigRedBuybackPct: string;
  setBigRedBuybackPct: (v: string) => void;
  accent: Accent;
  isRobinhood: boolean;
}) {
  const id = useId();
  const minPct = BIG_RED_BUYBACK_BPS_MIN / 100;
  const maxPct = BIG_RED_BUYBACK_BPS_MAX / 100;
  const pctNum = Number(bigRedBuybackPct);
  const liquidityPct = Number.isFinite(pctNum) ? 100 - pctNum : null;
  return (
    <div className="mt-3">
      <label
        htmlFor={id}
        className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-400"
      >
        Buyback / liquidity split
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="range"
          value={bigRedBuybackPct}
          onChange={(e) => setBigRedBuybackPct(e.target.value)}
          min={minPct}
          max={maxPct}
          step={1}
          aria-valuemin={minPct}
          aria-valuemax={maxPct}
          aria-valuenow={Number.isFinite(pctNum) ? pctNum : undefined}
          aria-valuetext={
            liquidityPct != null
              ? `${bigRedBuybackPct}% buyback, ${liquidityPct}% liquidity`
              : undefined
          }
          className="h-1.5 flex-1 cursor-pointer appearance-none rounded-md bg-ink-700"
          style={{ accentColor: `rgb(${accent.rgb})` }}
        />
        <span className="w-12 text-right text-[12px] font-bold tabular-nums text-ink-200">
          {bigRedBuybackPct}%
        </span>
      </div>
      <p className="mt-1 text-[11px] leading-snug text-ink-500">
        {bigRedBuybackPct}% of each firing buys your coin back on the chart
        {liquidityPct === 0
          ? "."
          : `${liquidityPct != null ? `; the other ${liquidityPct}%` : "; the rest"} is added to the pool right after, so sellers face a deeper book.`}{" "}
        {isRobinhood
          ? "Fixed permanently when the market is created."
          : "Set on chain right after your launch, in a second transaction you sign."}
      </p>
    </div>
  );
}

/** Big Red trigger config — shown under the Big Red pick in step 1.
 *  Two modes: a target market cap (auto-fire once) or a manual press. */
function BigRedConfig({
  mode,
  setMode,
  targetMcap,
  setTargetMcap,
  accent,
  isRobinhood,
  solUsd,
  evmQuote,
  evmQuoteUsd,
  marketingBps,
}: {
  mode: "TARGET_MCAP" | "MANUAL";
  setMode: (m: "TARGET_MCAP" | "MANUAL") => void;
  targetMcap: string;
  setTargetMcap: (v: string) => void;
  accent: Accent;
  /** Robinhood: the target is the fully diluted cap itself, signed in the
   *  market's quote units (wei on native ETH) — see evmBigRedTriggerRaw. */
  isRobinhood: boolean;
  /** Robinhood: the market's quote asset and its live USD price (1 for a
   *  dollar-pegged quote; null when there is no rate, which disables Target). */
  evmQuote: QuoteAsset | null;
  evmQuoteUsd: number | null;
  /** Solana: the target is a USD market cap, converted when the launch is
   *  signed to the program's `target_sol` — pool RESERVES, through the
   *  graduation geometry (bigRedTargetLamportsForMcap). The live rate is the
   *  first step of that; with the oracle down there is no honest conversion,
   *  so the option says so instead of letting the submit fail later. */
  solUsd: number | null;
  /** The marketing allocation the form will send (0 when off) — the minted
   *  supply is the cap's denominator, so the preview must use the same one
   *  the pipeline will. */
  marketingBps: number;
}) {
  // On Robinhood the rate that matters is the MARKET'S quote's, not SOL's.
  const solUsdAvailable = isRobinhood ? evmQuote != null && evmQuoteUsd != null : solUsd != null;
  // The same conversion the pipeline signs with, on the same inputs, so the
  // figure the creator reads here IS the one configure_big_red will carry —
  // priced in USD at today's rate, as every amount on this form is (the
  // display convention verify-usd-surfaces holds the create form to).
  const targetNum = parseInt(targetMcap, 10);
  const previewDepthUsd =
    !isRobinhood && solUsd != null && Number.isFinite(targetNum) && targetNum > 0
      ? bigRedTargetDepthUsd({ mcapUsd: targetNum, solUsd, marketingAllocationBps: marketingBps })
      : null;
  // Robinhood: the same conversion handleSubmit signs, on the same inputs, so
  // the figure shown IS the one the vault is constructed with.
  const evmPreview =
    isRobinhood && evmQuote != null && Number.isFinite(targetNum) && targetNum > 0
      ? evmBigRedTriggerRaw({ quote: evmQuote, targetMcapUsd: targetNum, quoteUsd: evmQuoteUsd })
      : null;
  const evmPreviewText =
    evmPreview && evmPreview.ok && evmQuote
      ? `Arms once the fully diluted, time-weighted market cap reaches $${targetNum.toLocaleString()} — stored on chain in ${evmQuote.symbol} at today's rate and fixed at creation, so it tracks ${evmQuote.symbol}'s price from then on.`
      : null;
  const options: {
    value: "TARGET_MCAP" | "MANUAL";
    label: string;
    desc: string;
    /** Robinhood: the vault's trigger is fixed at creation, so with no live
     *  rate for the market's quote the option is disabled rather than
     *  selectable-then-refused (audit 2026-10-17 §5, §10.4). With a rate it
     *  is converted into the quote's units at submit (evmBigRedTriggerRaw). */
    disabled?: boolean;
  }[] = [
    {
      value: "TARGET_MCAP",
      label: "Target market cap",
      disabled: isRobinhood && !solUsdAvailable,
      desc: isRobinhood
        ? solUsdAvailable
          ? `Arms once when the time-weighted market cap first reaches your target, converted to ${evmQuote?.symbol ?? "the market's quote"} when you sign and fixed at creation. Once armed, anyone can fire it — you can from your dashboard.`
          : `Live ${evmQuote?.symbol ?? "quote"}/USD rate unavailable right now — the target can't be converted until it returns. Manual still works.`
        : solUsdAvailable
          ? "Auto-fires once when the pool first reaches the depth your cap means at graduation-depth liquidity — about your cap, not to the dollar."
          : "Live SOL/USD rate unavailable right now — the target can't be converted until it returns.",
    },
    {
      value: "MANUAL",
      label: "Manual trigger",
      desc: "Press Big Red whenever you want to buy back.",
    },
  ];
  return (
    <div className="space-y-2.5">
      <div className="text-[10.5px] font-bold uppercase tracking-wider text-ink-400">
        Trigger
      </div>
      <div className="space-y-2">
        {options.map((opt) => {
          const active = mode === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                if (!opt.disabled) setMode(opt.value);
              }}
              disabled={opt.disabled}
              aria-disabled={opt.disabled || undefined}
              aria-pressed={active}
              className={cn(
                "w-full text-left rounded-xl border px-3 py-2.5 transition-colors",
                active
                  ? "border-white/25 bg-ink-800"
                  : "border-ink-700/70 bg-ink-800 hover:border-ink-600 hover:bg-ink-700",
                opt.disabled && "cursor-not-allowed opacity-50 hover:border-ink-700/70 hover:bg-ink-800"
              )}
            >
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "h-3.5 w-3.5 rounded-full border inline-flex items-center justify-center shrink-0",
                    active ? "border-white/60" : "border-ink-600"
                  )}
                  aria-hidden
                >
                  {active && (
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: `rgb(${accent.rgb})` }}
                    />
                  )}
                </span>
                <span
                  className={cn(
                    "text-[12.5px] font-bold tracking-tight",
                    active ? "text-white" : "text-ink-200"
                  )}
                >
                  {opt.label}
                </span>
              </div>
              <div className="text-[11px] text-ink-400 leading-snug mt-1 pl-[22px]">
                {opt.desc}
              </div>
            </button>
          );
        })}
      </div>

      {mode === "TARGET_MCAP" && (
        <label className="block">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-400">
            Target market cap (USD)
          </span>
          <div className="mt-1 flex items-center rounded-xl border border-ink-700/80 bg-ink-950/60 focus-within:border-ink-500 transition-colors">
            <span className="pl-3 pr-1 text-ink-500 text-[13px]">$</span>
            <input
              inputMode="numeric"
              value={targetMcap}
              onChange={(e) =>
                // Digits only — strip anything else so the value maps
                // cleanly to a Decimal on the backend.
                setTargetMcap(e.target.value.replace(/[^0-9]/g, ""))
              }
              placeholder="100000"
              className="flex-1 min-w-0 bg-transparent py-2 pr-3 text-[13px] text-white placeholder:text-ink-600 outline-none"
            />
          </div>
          {/* The chain fires on pool RESERVES, so the creator sees the
              reserves their cap works out to — the exact figure that will be
              signed — rather than a restated cap. */}
          <p className="mt-1.5 text-[11px] leading-snug text-ink-400">
            {isRobinhood
              ? (evmPreviewText ??
                (evmPreview && !evmPreview.ok
                  ? evmPreview.reason
                  : solUsdAvailable
                    ? "Type a cap to see what the vault stores."
                    : `Needs the live ${evmQuote?.symbol ?? "quote"}/USD rate to convert the target.`))
              : solUsd != null && targetNum > largeTierLineUsd(solUsd)
              ? `Big Red only fires itself under $${largeTierLineUsd(solUsd) / 1e6}M on Solana. Pick a lower cap, or Manual trigger.`
              : previewDepthUsd !== null
              ? `Stored on chain as the pool depth a $${targetNum.toLocaleString()} cap (fully diluted) means at graduation-depth liquidity — about $${Math.round(previewDepthUsd).toLocaleString()} on the pool's paired side at today's rate.`
              : solUsdAvailable
                ? "Type a cap to see the pool depth it is stored as."
                : "Needs the live SOL/USD rate to work out the pool depth."}
          </p>
        </label>
      )}
    </div>
  );
}

/** Whitelist-Only Bonding Curve config — shown below the card when on.
 *  A @handle adder (chips), plus messaging + an optional earlier
 *  graduation date (the 30-day cap is automatic). */
function WhitelistCurveConfig({
  handles,
  input,
  setInput,
  commitInput,
  removeHandle,
  customGradDate,
  setCustomGradDate,
  accent,
}: {
  handles: string[];
  input: string;
  setInput: (v: string) => void;
  commitInput: () => void;
  removeHandle: (h: string) => void;
  customGradDate: string;
  setCustomGradDate: (v: string) => void;
  accent: Accent;
}) {
  // min for the date picker = tomorrow (must be a future date).
  const minDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[10.5px] font-bold uppercase tracking-wider text-ink-400 mb-1.5">
          Whitelisted @handles
        </div>
        <div className="flex items-center rounded-xl border border-ink-700/80 bg-ink-950/60 focus-within:border-ink-500 transition-colors">
          <span className="pl-3 pr-0.5 text-ink-500 text-[13px]">@</span>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter or comma commits the current handle(s).
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                commitInput();
              }
            }}
            onBlur={() => input.trim() && commitInput()}
            placeholder="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent py-2 text-[13px] text-white placeholder:text-ink-600 outline-none"
          />
          <button
            type="button"
            onClick={commitInput}
            className="shrink-0 px-3 py-2 text-[12px] font-bold text-ink-300 hover:text-white transition-colors"
          >
            Add
          </button>
        </div>

        {handles.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {handles.map((h) => (
              <span
                key={h}
                className="inline-flex items-center gap-1 rounded-full border border-ink-700 bg-ink-800/70 pl-2.5 pr-1.5 py-1 text-[12px] font-semibold text-ink-100"
              >
                @{h}
                <button
                  type="button"
                  aria-label={`Remove @${h}`}
                  onClick={() => removeHandle(h)}
                  className="inline-flex items-center justify-center h-4 w-4 rounded-full text-ink-400 hover:text-white hover:bg-ink-700 transition-colors"
                >
                  <X size={11} strokeWidth={2.5} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div
          className="mt-2 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed"
          style={{
            borderColor: `rgba(${accent.rgb},0.35)`,
            background: `rgba(${accent.rgb},0.07)`,
            color: "rgb(203,213,225)",
          }}
        >
          Only wallets linked to these @handles can buy during the bonding
          curve phase. Everyone can trade freely once it graduates.
        </div>
      </div>

      <label className="block">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-400">
          Graduation date (optional)
        </span>
        <input
          type="date"
          value={customGradDate}
          min={minDate}
          onChange={(e) => setCustomGradDate(e.target.value)}
          className="mt-1 w-full rounded-xl border border-ink-700/80 bg-ink-950/60 px-3 py-2 text-[13px] text-white outline-none focus:border-ink-500 transition-colors [color-scheme:dark]"
        />
        <span className="block text-[11px] text-ink-500 leading-snug mt-1">
          Auto-graduates after {DEFAULT_BONDING_MAX_DAYS} days max. Pick an
          earlier date to graduate sooner.
        </span>
      </label>
    </div>
  );
}

function Switch({ on, accent }: { on: boolean; accent: Accent }) {
  return (
    <span
      className={cn(
        "shrink-0 h-[24px] w-[42px] rounded-full relative transition-colors duration-200",
        on ? accent.switchOn : "bg-ink-700"
      )}
      aria-hidden
    >
      <span
        className={cn(
          "absolute top-[2px] h-[20px] w-[20px] rounded-full bg-white shadow-sm transition-all duration-200 ease-out",
          on ? "left-[20px]" : "left-[2px]"
        )}
      />
    </span>
  );
}
