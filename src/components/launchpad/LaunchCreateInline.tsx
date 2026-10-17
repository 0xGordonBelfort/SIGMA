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
//   PUMP_MAX    → blue accent, "3 SOL fee · 1000 SOL graduation",
//                 plus a required non-refundable ack near submit.
//
// Contracts (the cue cards — docs/fee-split-pivot-2026-10-11.md §6.7, which
// replaced the one-of destination radio of docs/TOKEN_CONTRACTS_SPEC.md §6.3):
//   • Tokenized Agent  — Automated buybacks and burns (expands into
//                        the agent config: name / personality /
//                        skills + .md upload / revenue share %)
//   • THE SPLIT        — the creator leg of the 1.3% total is DIVIDED at
//                        creation across the team wallet, the dev (you) and
//                        holders by three whole-bps sliders whose sum must
//                        equal the chain's leg (`creatorLegBpsFor`: 50 on
//                        Solana, 70 on Robinhood — never typed here). Locked
//                        on chain, no setter. Zeros are allowed on any share
//                        (O8). The 1.3% never changes; Sigma's leg and the
//                        liquidity leg are never touched.
//       Team wallet    — REQUIRED iff the team share > 0 (O7): a verified
//                        Sigma account's wallet on the launch's chain, pasted
//                        or picked by @handle (`ReferralPartnerField`).
//       Golden Hour    — shown iff the holders share > 0 (O4): one UTC hour a
//                        day in which the HOLDERS share only is waived
//                        (`GoldHourPicker`); `hourUtc = NO_GOLD_HOUR` otherwise.
//       Big Red        — a post-launch ARMING toggle, not a destination: it
//                        redirects the DEV share into a buyback vault with a
//                        20–80 buyback / liquidity split (O3 — refused when
//                        the dev share is 0). Solana: configure_big_red right
//                        after the launch; Robinhood: inside createLaunchSplit.
//   • Pairing          — 155 chain-verified quote assets (PairPicker). The
//                        selected key is persisted so the stock badge has
//                        data. A pair asset forces holders to 0 (O6).
//   • Marketing Allocation — the bolt-on (docs/marketing-pivot-2026-10-11.md
//                        §4.1): an airdrop allocation of 1–20% of supply minted
//                        into a vault, a wallet threshold of five per percent,
//                        a window of 24 h–21 d, the paper-hands tax. Solana
//                        only on this curve; exclusive with nothing but a
//                        fixed presale (which charges no trade fee).
//   • Degen Mode       — "Coming soon": card rendered disabled; the
//                        backend webhook scaffold waits for our agent
//
// The cards are ONE element tree (`contractsTree`) mounted twice: in the
// xl+ right rail under the preview, and inside the form as "Step 4 ·
// Contracts" below xl — `hidden xl:block` / `block xl:hidden`, never both
// visible, state shared because it lives up here. The rail is desktop-only;
// a decision the creator has to make may not be.
//
// The on-chain submit path is ONE dispatch per chain: runFairLaunchPipeline
// (create_launch_split, with the split, the team wallet, the hour and the
// marketing bolt-on in the same transaction, then configure_big_red when Big
// Red is armed) on Solana, and useEvmLaunch's split create on Robinhood. The
// split rides along in the onSubmit callback payload so the page can build
// per-feature logic next.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  ChevronDown,
  CircleDollarSign,
  Coins,
  Crown,
  Dices,
  FileText,
  Flame,
  Globe2,
  Handshake,
  Image as ImageIcon,
  Info,
  Loader2,
  Megaphone,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  Twitter,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { useSigma } from "@/lib/solana/useSigma";
import { PairPicker } from "@/components/launchpad/PairPicker";
import { PUMP_PAIRS } from "@/lib/launchpad/pumpPairs";
import { availabilityForPair } from "@/lib/launchpad/pairAvailability";
import {
  BIG_RED_BUYBACK_BPS_MAX,
  BIG_RED_BUYBACK_BPS_MIN,
  describeStep,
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
  validateLaunchSplit,
  type LaunchSplitInput,
  type MarketingInput,
} from "@/lib/solana/launchSplit";
import { CURVE_CAPABILITY_COPY } from "@/lib/evm/curveCapabilities";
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
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { MarketingAllocationConfig } from "@/components/marketing/MarketingAllocationConfig";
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
  /** The marketing bolt-on as sent — whole percents as bps (100..2000) and
   *  the window in seconds (86 400..1 814 400) — or null when off. */
  marketing: MarketingInput | null;
  /** Big Red arming config — present only when Big Red was armed (needs
   *  `split.devBps > 0`, O3). `targetMcapUsd` is set only in TARGET_MCAP mode
   *  (null in MANUAL); `buybackBps` is the buyback / liquidity split,
   *  2000–8000. */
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

// Community-gate bounds: the launch mints a fixed 1B supply at 6 decimals,
// so a min-hold is capped at 1B whole tokens (raw = tokens × 10^6).
const TOTAL_SUPPLY_TOKENS = 1_000_000_000;
const TOKEN_RAW_PER_WHOLE = 1_000_000n;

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

// Big Red's buyback / liquidity split bounds (spec §1.3, D5): 20/80 to 80/20,
// in bps, whole-percent steps — BIG_RED_BUYBACK_BPS_MIN/MAX, imported from the
// pipeline so the slider renders the same bounds configure_big_red is checked
// against. Both legs are real work — the buyback leg buys on the chart, the
// liquidity leg thickens the pool right after — so neither may be starved to
// nothing, which is why the range is not 0–100. The chain is configured with
// exactly this number (configure_big_red / the curve's bigRedBuybackBps), and
// on Robinhood it is immutable once set.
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
}: LaunchCreateInlineProps) {
  const sigma = useSigma();
  // USD-first: presale fee/graduation figures are stated in dollars at
  // the live rate (the program charges SOL); withheld when the rate is
  // down — never a hardcoded conversion.
  const { price: createSolUsd } = useSolUsd();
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
  const [launchChain, setLaunchChain] = useState<"solana" | "robinhood">("solana");
  const [chainOptions, setChainOptions] = useState<LaunchChainOption[] | null>(null);
  /** Progress copy for the EVM path. Deliberately NOT `currentStep`: that is a
   *  typed union of the Solana pipeline's stages, and widening it to a free
   *  string would let any stage label typo through on both paths. */
  const [evmStep, setEvmStep] = useState<string | null>(null);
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
  // ── THE SPLIT (pivot §6.7) ────────────────────────────────────────────────
  // The creator leg is DIVIDED, not routed: three whole-bps shares — the team
  // wallet, the dev (the creator), holders through Gold — that must sum to
  // the chain's leg. The old one-of destination radio is gone with the kind
  // it defaulted to; every launch divides its leg, and "all of it to me" is
  // simply team 0 / dev leg / holders 0, the shape this opens on. Each share
  // may be 0 (O8). The sum is gated LIVE (`valid`) and AGAIN at submit
  // through `splitSumIsValid`, and the whole input rule (`validateLaunchSplit`)
  // runs before any signature is asked for.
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
  /** Big Red, ARMED or not — a post-launch toggle, not a destination. Armed,
   *  the DEV share is redirected into the buyback vault (O3); it needs
   *  `split.devBps > 0`, which the effect below enforces on the state itself
   *  so the wire can read this flag literally. The name is the wire's
   *  (`bigRedButton` on both write routes). */
  const [bigRedButton, setBigRedButton] = useState(false);
  useEffect(() => {
    if (split.devBps === 0) setBigRedButton(false);
  }, [split.devBps]);
  // ── WHAT THE ROBINHOOD CURVE CAN DO RIGHT NOW (audit 2026-10-17, high #1) ──
  // A holders share needs the curve's Gold factory and Big Red its Big Red
  // factory; with either unbound the chain reverts ZeroAddress AFTER the
  // creator signs. The chains route reads the getters; here the controls go
  // dark with the reason, and the hook re-reads before signing regardless.
  const robinhoodCaps = isRobinhood ? chainOption?.capabilities ?? null : null;
  const goldUnavailable = isRobinhood && robinhoodCaps?.gold === false;
  const bigRedUnavailable = isRobinhood && robinhoodCaps?.bigRed === false;
  useEffect(() => {
    if (bigRedUnavailable) setBigRedButton(false);
  }, [bigRedUnavailable]);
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
   *  there. While true the holders slider is disabled at 0 and the dev share
   *  absorbs whatever holders had, so the sum still holds. */
  const pairMarket = !isRobinhood && isPairMarket(quoteAssetKey);
  useEffect(() => {
    if (!pairMarket) return;
    setSplit((s) =>
      s.holdersBps === 0
        ? s
        : { teamBps: s.teamBps, devBps: s.devBps + s.holdersBps, holdersBps: 0 }
    );
  }, [pairMarket]);
  // Big Red sub-config (only used while Big Red is armed).
  const [bigRedMode, setBigRedMode] = useState<"TARGET_MCAP" | "MANUAL">(
    "MANUAL"
  );
  // Robinhood's vault is deployed inside the create transaction with every
  // setting `immutable`, and the USD target has no ETH conversion on this
  // screen — so the mode is Manual on that chain. Folded here so the picker
  // never shows an armed target the chain will not honour; handleSubmit keeps
  // the refusal as the fail-closed twin rather than silently downgrading.
  useEffect(() => {
    if (isRobinhood && bigRedMode === "TARGET_MCAP") setBigRedMode("MANUAL");
  }, [isRobinhood, bigRedMode]);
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
   * 20–80 (spec §1.3): the share of each firing spent buying the coin back on
   * the chart; the rest thickens the pool right after. Opens on 50. */
  const [bigRedBuybackPct, setBigRedBuybackPct] = useState(BIG_RED_BUYBACK_DEFAULT_PCT);
  /** Marketing allocation (docs/marketing-pivot-2026-10-11.md §4.1): enabled,
   *  the launchpad mints the billion plus an airdrop allocation of 1–20% of
   *  supply into a vault, with a wallet threshold of five per percent and a
   *  window of the creator's choosing (24 h–21 d, default 7 d). The founder
   *  never funds anything. Sent as `marketing: { bps, windowSeconds }`, or
   *  null when off — and ALWAYS null on Robinhood: the bolt-on reaches the
   *  EVM side through the 404 contract, not this curve (pivot §6.6). */
  const [marketingAllocation, setMarketingAllocation] = useState(false);
  const [marketingBps, setMarketingBps] = useState(MARKETING_BPS_DEFAULT);
  const [marketingWindowSeconds, setMarketingWindowSeconds] = useState(
    MARKETING_WINDOW_DEFAULT_SECONDS
  );
  // `marketingOn` — the allocation as it will actually be SENT — is derived
  // below `isCurveToken`, which it depends on.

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
  // last keystroke, one request, the newest answer wins. State lives HERE,
  // not in the field, because the contracts tree is mounted twice — a search
  // owned by the leaf would run twice and could show two different lists.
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
  /** Marketing Allocation as it will actually be SENT. Off on Robinhood (the
   *  bolt-on reaches the EVM side through the 404 contract, not this curve)
   *  and off on a fixed presale, which charges no trade fee and so has nothing
   *  to reflect (SPLIT_PRESALE_FIXED). Since the composite hook (pivot O1) it
   *  is exclusive with NOTHING else: a holders share and an allocation ride
   *  the same mint. Every reader below uses THIS, never the raw toggle, so a
   *  toggle left on from a Solana draft cannot reach the Robinhood record
   *  route as a request. */
  const marketingOn = marketingAllocation && !isRobinhood && isCurveToken;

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

  // ── Community gate (collapsible) ─────────────────────────────
  // Whole tokens required to enter the coin's community chat; "" or "0"
  // = open to any holder (the server-side Community default).
  const [communityGateOpen, setCommunityGateOpen] = useState(false);
  const [communityMinHold, setCommunityMinHold] = useState("");

  // ── Launch timer (collapsible) ───────────────────────────────
  // Hours until Sigma surfaces allow buys (0 = trading opens
  // immediately). App-layer policy — the program has no time logic.
  const [timerOpen, setTimerOpen] = useState(false);
  const [launchTimerHours, setLaunchTimerHours] = useState(0);

  // ── Required presale ack ─────────────────────────────────────
  const [acknowledgeFee, setAcknowledgeFee] = useState(false);

  // ── Submission state ─────────────────────────────────────────
  const [submitting, setSubmitting] = useState(false);
  const [currentStep, setCurrentStep] = useState<LaunchPipelineStep | null>(
    null
  );
  const [success, setSuccess] = useState<{
    mint: string;
    signature: string;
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
    /** Solana Big Red: the configure_big_red SECOND transaction's outcome.
     *  The launch above it landed either way; a failure here means the vault
     *  is not yet armed and the dashboard's Configure is the fix — the pane
     *  must say that rather than report a failed launch. Absent when Big Red
     *  was not armed or the launch was on Robinhood (where the curve deploys
     *  the vault inside the create). The team wallet needs no such report: it
     *  rides in the create itself on both chains, so it cannot land apart
     *  from the launch. */
    bigRed?: { signature: string } | { error: string; code: string } | null;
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
  // whole leg to the dev: no wallet, no hour, nothing to reflect) and disarm
  // Big Red, so a hidden section can't smuggle a holders share or a vault
  // into the submit payload of a market that charges no trade fee.
  useEffect(() => {
    if (!isCurveToken) {
      setSplit(defaultSplitFor(launchChain));
      setBigRedButton(false);
    }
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

  // Community gate: the input only admits digits, so this just bounds it
  // at the fixed 1B total supply. Empty = 0 = open to any holder.
  const communityMinHoldNum =
    communityMinHold === "" ? 0 : Number(communityMinHold);
  const communityMinHoldValid =
    Number.isInteger(communityMinHoldNum) &&
    communityMinHoldNum >= 0 &&
    communityMinHoldNum <= TOTAL_SUPPLY_TOKENS;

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
  /** The founder's bounds (P2, P4): 1–20% in whole percents, 24 h–21 d. */
  const marketingValid =
    !marketingOn ||
    (isValidMarketingBps(marketingBps) && isValidMarketingWindow(marketingWindowSeconds));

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
  async function submitRobinhood() {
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
          // Manual only on this chain — see the refusal in handleSubmit.
          autoTriggerMcapWei: 0n,
        },
      });

      setEvmStep("Recording your launch…");
      const saved = await fetch("/api/launchpad/evm/record", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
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
          // Always 0 here: the marketing bolt-on reaches the EVM side through
          // the 404 contract, not this curve (the card is disabled on
          // Robinhood) and the record route answers 400 MARKETING_SOLANA_ONLY
          // to anything else. A toggle left on from a Solana draft must not
          // turn a successful Robinhood launch into a failed record.
          marketingAllocationBps: 0,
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
          // Manual only on this chain (refused above), so there is never a
          // USD target to record here.
          bigRedMode: bigRedButton ? bigRedMode : undefined,
          bigRedTargetMcapUsd: undefined,
          bigRedBuybackBps: bigRedButton ? bigRedBuybackBps : undefined,
          // Refused above, so always false — sent so the body shape is the
          // same one the route reads for every chain.
          tokenizedAgent: agentEnabled,
          // The EVM curve takes no quote parameter: every Robinhood market is
          // priced in the chain's native coin by construction (its reserves
          // are msg.value), so the registry key is the native one. The
          // Pairing step's Solana selection does not apply to this chain.
          quoteAssetKey: "robinhood:native",
          // The team wallet (`referralWallet` on the wire, F5). The route
          // re-runs the badge check before it persists this, exactly as the
          // Solana metadata route does — one rule, one implementation, both
          // chains.
          referralWallet: teamWallet ?? undefined,
        }),
      });
      if (!saved.ok) {
        const body = (await saved.json().catch(() => null)) as { error?: string } | null;
        // The market EXISTS on chain at this point. Say so, and give the
        // address — telling a creator their launch "failed" when it is live
        // and taking trades would be the worse error by far.
        throw new Error(
          `Your market is live at ${res.token}, but Sigma could not record it` +
            `${body?.error ? ` (${body.error})` : ""}. Save that address.`
        );
      }
      // The 200 body carries the campaign verdict (§8.8). A missing key — the
      // idempotent `alreadyRecorded` answer — or an unparseable body stays
      // null = unknown; the pane must not read either as "registered".
      const recorded = (await saved.json().catch(() => null)) as {
        marketing?: { registered: boolean; reason?: string } | null;
      } | null;
      // `mint` carries the market's identity on whichever chain it lives on:
      // a base58 mint on Solana, the ERC-20 address on Robinhood. Same field,
      // same meaning — the success pane needs no chain branch.
      setSuccess({
        mint: res.token,
        signature: res.txHash,
        marketing: recorded?.marketing ?? null,
        // Mirrors the hardcoded `marketingAllocationBps: 0` above.
        marketingRequested: false,
      });
      setEvmStep(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Robinhood launch failed.");
      setEvmStep(null);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;

    // ── THE QUOTE ASSET MUST BE ONE THE PROGRAM CAN HOLD ────────────────────
    // The picker disables unselectable rows, but a `disabled` attribute is a
    // DOM affordance, not a gate: it is absent from a replayed submit, a
    // scripted click, or any future caller that sets this state directly. The
    // authority for "can this be the quote" is the same derivation the picker
    // renders from, so ask it again here rather than trusting the button.
    {
      const picked = PUMP_PAIRS.find((p) => p.key === quoteAssetKey);
      if (!picked) {
        setError(`Unknown quote asset "${quoteAssetKey}". Pick a pair to continue.`);
        return;
      }
      const avail = availabilityForPair(picked);
      if (!avail.selectable) {
        // The registry's own words, never a message invented here — so the
        // reason a creator reads is the reason the chain would give.
        setError(
          `${picked.symbol} cannot be the quote asset yet: ${avail.reasons.join("; ")}.`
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
    const teamWallet = split.teamBps > 0 ? referralWallet : null;
    const hourUtc = split.holdersBps > 0 ? goldHourUtc : NO_GOLD_HOUR;
    const marketing: MarketingInput | null = marketingOn
      ? { bps: marketingBps, windowSeconds: marketingWindowSeconds }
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
    // (BigRedNothingToRedirect). The effect on `split.devBps` disarms the
    // toggle; this guards the state in case a submit races it.
    if (bigRedButton && split.devBps === 0) {
      setError(
        "Big Red redirects your dev share, and this split gives the dev 0 bps — there is nothing to redirect. Give the dev a share, or leave Big Red off."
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
      setError("Big Red's buyback share must be between 20% and 80%.");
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
      // same transaction. Only the auto-trigger is not: its threshold is a
      // market cap in ETH wei, and converting a USD target needs an ETH/USD
      // rate this screen does not have. Refusing beats inventing a conversion,
      // which is the fail-closed rule applied to a config value.
      if (bigRedButton && bigRedMode === "TARGET_MCAP") {
        unsupported.push("Big Red auto-trigger (use Manual on Robinhood)");
      }
      if (agentEnabled) unsupported.push("Tokenized Agent");
      if (degen) unsupported.push("Degen Mode");
      if (unsupported.length > 0) {
        setError(
          `Not available on Robinhood yet: ${unsupported.join(", ")}. ` +
            `Turn them off, or switch the chain back to Solana.`
        );
        return;
      }
      await submitRobinhood();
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

    // Community gate: whole tokens → raw base units (6 decimals) as a
    // decimal STRING — JSON can't carry BigInt. 0/empty → undefined so
    // the server keeps its open-to-any-holder default.
    const communityMinHoldRaw =
      communityMinHoldValid && communityMinHoldNum > 0
        ? (BigInt(communityMinHoldNum) * TOKEN_RAW_PER_WHOLE).toString()
        : undefined;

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
          firstBuySol: 0,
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
          // The marketing bolt-on (P1–P4): whole percents as bps and the
          // creator's window in seconds, or null. `marketingOn` is already
          // false on Robinhood and on a fixed presale.
          marketing,
          bigRed: bigRedConfig,
          whitelist: whitelistConfig,
          agent: agentConfig,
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
        // configure_big_red's own outcome, when Big Red was armed.
        bigRed: result.bigRed ?? null,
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
            marketing,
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
      if (err instanceof PipelineError) {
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
   *  0.20% to you · 0.20% to holders · 0.60% to Sigma". Every figure is a
   *  label from fees.ts's split helpers, which divide THIS chain's leg by the
   *  sliders' ratio; zero shares are omitted so the sentence states only what
   *  is paid. */
  const splitFeeCopy = (() => {
    const parts: string[] = [];
    if (split.teamBps > 0) parts.push(`${teamFeeLabelFor(launchChain, split)} to your team wallet`);
    if (split.devBps > 0) parts.push(`${devFeeLabelFor(launchChain, split)} to you`);
    if (split.holdersBps > 0) parts.push(`${holdersFeeLabelFor(launchChain, split)} to holders`);
    parts.push(`${platformFeeLabel} to Sigma`);
    return parts.join(" · ");
  })();

  // ── The contracts cue cards — ONE element tree, mounted twice ───────────
  // Rendered under the preview in the xl+ right rail AND inside the form as
  // "Step 4 · Contracts" below xl (`hidden xl:block` / `block xl:hidden`), so
  // the decisions here exist on a laptop — the rail is `hidden xl:block`, and
  // for a long time anything in it simply did not exist below 1280px. The
  // tree is built once so the two mounts cannot drift: every value is state
  // that lives up here, every control calls the same setter. Per-mount ids
  // (the sliders, the hour select) come from useId inside the leaf components,
  // never from a literal, so the duplicate mount never duplicates an id.
  //
  // Memoised with every value it renders as a dep (same discipline the
  // preview memo below is gated on): the rail effect re-runs whenever this
  // changes, and a missing dep here freezes a readout in the rail while the
  // thumb moves — the exact defect bigRedBuybackPct once had.
  const contractsTree = useMemo(
    () => (
      <div className="flex flex-col gap-2.5">
        {/* Whitelist — Presale only. It's the gating decision that
            turns a fixed presale into a bonding-curve token, so it
            leads the list. */}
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
                  token, which unlocks the creator-fee split below.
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

        {/* Tokenized agent — both flows. */}
        <FeatureToggleCard
          icon={<Bot size={18} />}
          tone="green"
          title="Tokenized agent"
          subtitle="Automated buybacks and burns."
          info="Turns your coin into an AI agent that uses accumulated creator rewards to automatically buy back and burn supply over time."
          on={agentEnabled}
          onToggle={() => setAgentEnabled((v) => !v)}
          accent={A}
        />

        {/* ── THE SPLIT (pivot §6.7) — only for a curve token (any Fair
            Launch, or a Presale once Whitelist is on). A fixed presale has no
            curve fees, so there is nothing to divide there. Three sliders,
            the team wallet (required iff the team has a share), the Golden
            Hour (shown iff holders have one) and Big Red as a post-launch
            arming toggle (needs a dev share). */}
        {isCurveToken && (
          <div className="space-y-2">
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
              The {tradeFeeLabel} total trading fee never changes. This divides its{" "}
              {feeLabel(leg)} creator leg between your team wallet, you and your holders, in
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
              holdersLockReason={goldUnavailable ? CURVE_CAPABILITY_COPY.goldUnavailable : null}
              accent={A}
            />

            {/* ── THE TEAM WALLET (spec §1.6, pivot F5/O7) ──────────────────
                Under the sliders because it is where the team share goes:
                required exactly when that share is above 0, a note otherwise.
                Pasted, or picked by @handle and resolved to the wallet the
                account holds on THIS chain. */}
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

            {/* ── THE GOLDEN HOUR (O4) — iff holders have a share. The hour
                waives the HOLDERS share only: team and dev are paid in it.
                Hidden at holders 0, when NO_GOLD_HOUR is sent instead. */}
            {split.holdersBps > 0 && (
              <div className="rounded-2xl border border-amber-400/30 bg-ink-900/40 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <span className="text-amber-300">
                    <Crown size={16} />
                  </span>
                  <span className="text-[12.5px] font-bold text-ink-100">Golden Hour</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-snug text-ink-400">
                  Your holders&apos; {holdersFeeLabelFor(launchChain, split)} is reflected to
                  them through Gold on every trade. Pick one hour a day in which that
                  holders share only is waived — traders pay{" "}
                  {goldHourTradeFeeLabelFor(launchChain, split)} instead of {tradeFeeLabel}{" "}
                  in it, and your team wallet and dev share are still paid.
                </p>
                <GoldHourPicker
                  value={goldHourUtc}
                  onChange={setGoldHourUtc}
                  traderFeeInHourLabel={goldHourTradeFeeLabelFor(launchChain, split)}
                  totalFeeLabel={tradeFeeLabel}
                  className="mt-3"
                />
              </div>
            )}

            {/* ── BIG RED — an ARMING toggle (O3), not a destination. It
                redirects the DEV share into the vault; the team wallet and
                holders are paid exactly as the sliders say. Disabled, with a
                note, while the dev share is 0: there is nothing to redirect,
                and both chains refuse the arming.
                The two chains differ in WHEN, and the copy says so (founder,
                2026-10-17; audit §10.4). Solana arms it AFTER the create —
                configure_big_red, a second signed transaction — and the
                dashboard can re-split, retarget or disable it later. Robinhood
                deploys the vault INSIDE the create transaction with every
                setting `immutable`, and the curve has no arming or setter path
                afterwards: a setter is a contract append, not yet written, so
                until it lands this card tells the creation-only truth. */}
            <FeatureToggleCard
              icon={<Target size={18} />}
              tone="rose"
              title="Big Red"
              subtitle={
                isRobinhood
                  ? "Redirect your dev share into a buyback vault — fixed when the market is created."
                  : "Redirect your dev share into a buyback vault after launch."
              }
              disabled={split.devBps === 0 || bigRedUnavailable}
              badge={
                bigRedUnavailable
                  ? "Not on Robinhood yet"
                  : split.devBps === 0
                    ? "Needs a dev share"
                    : isRobinhood
                      ? "Set at creation, permanent"
                      : undefined
              }
              info={
                bigRedUnavailable ? (
                  <p>{CURVE_CAPABILITY_COPY.bigRedUnavailable}</p>
                ) : split.devBps === 0 ? (
                  <p>
                    Big Red redirects your dev share{isRobinhood ? "" : " after launch"}, and
                    this split gives the dev 0 bps — there is nothing to redirect. Give
                    yourself a share on the slider above to arm it.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    <p>
                      Big Red redirects your dev share{isRobinhood ? "" : " after launch"}:
                      your {devFeeLabelFor(launchChain, split)} of every trade accrues in a
                      vault instead of your wallet. Each firing has two legs, in order: the
                      buyback leg buys your coin on the chart against the pool, then the
                      liquidity leg thickens the pool right after through Sigma&apos;s DEX,
                      so sellers face a deeper book. You control the bought tokens; the LP
                      position is yours and shows in your dashboard. Your team wallet and
                      holders are paid exactly as above.
                    </p>
                    {isRobinhood ? (
                      <p>
                        <span className="font-bold text-ink-200">Fixed at creation</span> — on
                        Robinhood the vault is deployed inside the create transaction and its
                        buyback split is permanent. It cannot be armed later, and it cannot be
                        changed or disabled afterwards, so leaving Big Red off here is
                        permanent too. Solana lets you arm, change or disable it from your
                        dashboard at any time.
                      </p>
                    ) : (
                      <p>
                        <span className="font-bold text-ink-200">Target market cap</span>{" "}
                        — set a market cap; at launch it is stored as the pool depth
                        that cap means at graduation-depth liquidity, and the first
                        time the pool reaches it the vault fires once. Liquidity added
                        later deepens the pool, so the fire lands at about your cap.
                      </p>
                    )}
                    <p>
                      <span className="font-bold text-ink-200">Manual trigger</span> —
                      press Big Red whenever you want, with whatever has accrued.
                    </p>
                  </div>
                )
              }
              on={bigRedButton}
              onToggle={() => setBigRedButton((v) => !v)}
              accent={A}
            >
              <p className="mb-3 text-[11px] leading-snug text-ink-400">
                Big Red redirects your dev share{isRobinhood ? "" : " after launch"} —{" "}
                {devFeeLabelFor(launchChain, split)} of every trade goes to the vault instead
                of you.{" "}
                {isRobinhood
                  ? "Deployed inside the create transaction and fixed from then on: it cannot be armed, changed or disabled later."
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
                marketingBps={marketingOn ? marketingBps : 0}
              />
              <BigRedSplitControl
                bigRedBuybackPct={bigRedBuybackPct}
                setBigRedBuybackPct={setBigRedBuybackPct}
                accent={A}
                isRobinhood={isRobinhood}
              />
            </FeatureToggleCard>
          </div>
        )}

        {/* Marketing Allocation — the bolt-on (docs/marketing-pivot-2026-10-11.md
            §4.1, P1–P13). Enabled, create_launch_split mints the billion plus
            the airdrop allocation into a vault, in the SAME transaction as
            the split; nothing is carved out of the curve and the founder
            never funds anything. The toggle's line, the slider copy, the
            threshold line, the window copy, the warning, the burn notice and
            the tax disclosure are the founder's exact strings — verify-
            marketing pins each one.

            Exclusive with nothing but a fixed presale (no trade fee, nothing
            to reflect): since the composite hook, a holders share and an
            allocation ride the same mint.

            Solana only on this curve: the bolt-on reaches the EVM side
            through the 404 contract (pivot §6.6), so on Robinhood the card is
            the house "not yet" shape — disabled, badged, saying why — and
            submitRobinhood sends 0. */}
        <FeatureToggleCard
          icon={<Megaphone size={18} />}
          tone="blue"
          title="Marketing Allocation"
          subtitle="Add a marketing allocation. A token vault unlocks as you hit your wallet threshold — if you don't reach it in your chosen window, the allocation burns automatically."
          disabled={isRobinhood || !isCurveToken}
          badge={isRobinhood ? "Solana only" : !isCurveToken ? "Needs a curve" : undefined}
          info={
            isRobinhood ? (
              <p>
                On Robinhood the marketing allocation comes with the 404 contract, not
                this curve. Launch on Solana to add one here.
              </p>
            ) : !isCurveToken ? (
              <p>
                A fixed presale charges no trade fee, so it has nothing to reflect and no
                paper-hands tax to route. Turn on Whitelist Only Bonding Curve, or launch a
                Fair Launch, to add a marketing allocation.
              </p>
            ) : (
              <div className="space-y-2">
                <p>
                  Enabled, the launchpad mints the billion plus your airdrop allocation into
                  a vault at launch. The vault unlocks for claims once your wallet threshold
                  is met inside your window; if it isn&apos;t, the allocation burns — no
                  manual trigger, and whatever goes unclaimed after a met campaign burns
                  too.
                </p>
                <p>
                  Claimants who sell more than their free share of the allocation in any
                  24-hour window pay the paper-hands tax, which routes to your team wallet
                  and dev share by the same split you chose above — one rule for all
                  creator-bound money.
                </p>
              </div>
            )
          }
          on={marketingOn}
          onToggle={() => setMarketingAllocation((v) => !v)}
          accent={A}
        >
          <MarketingAllocationConfig
            bps={marketingBps}
            setBps={setMarketingBps}
            windowSeconds={marketingWindowSeconds}
            setWindowSeconds={setMarketingWindowSeconds}
            accent={A}
          />
        </FeatureToggleCard>

        {/* Pairing is NOT here. It is Step 3 in the main column: a DECISION
            the creator has to make belongs in the form, and this tree is the
            contracts that ride along with it. */}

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

        {/* Hint shown on a fixed presale (Whitelist off) so the creator
            understands why the split isn't here yet. */}
        {isPresale && !whitelistCurve && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-blue-400/25 bg-blue-500/[0.06] px-4 py-3">
            <Info size={14} className="mt-0.5 shrink-0 text-blue-300" />
            <p className="text-[11.5px] leading-relaxed text-blue-100/90">
              Turn on{" "}
              <span className="font-bold text-white">
                Whitelist Only Bonding Curve
              </span>{" "}
              to make this a bonding-curve token and divide its creator fee
              between your team wallet, you and your holders.
            </p>
          </div>
        )}
      </div>
    ),
    [
      A,
      DEGEN_COMING_SOON,
      degen,
      isPresale,
      isCurveToken,
      isRobinhood,
      launchChain,
      whitelistCurve,
      whitelistHandles,
      whitelistInput,
      customGradDate,
      agentEnabled,
      // The split and everything derived from it: the sliders, the labels
      // beside them, the hour's figure, Big Red's note. A missing dep here
      // freezes a readout in the rail mount while the thumb moves in the
      // form mount — the exact defect bigRedBuybackPct once had.
      split,
      leg,
      pairMarket,
      teamWalletRequired,
      bigRedButton,
      bigRedMode,
      bigRedTargetMcap,
      bigRedBuybackPct,
      goldHourUtc,
      marketingAllocation,
      marketingOn,
      marketingBps,
      marketingWindowSeconds,
      tradeFeeLabel,
      createSolUsd,
      // The team-wallet field renders from all of these: the typed string,
      // the live verdict, and the @ picker's list and its in-flight states.
      referralInput,
      referralVerdict,
      handleMode,
      handleQuery,
      handleResults,
      handleSearching,
      pickingHandle,
    ]
  );

  // ── Live preview pushed into the xl+ right rail ──────────────
  // The rail at xl and up: the preview, then the contracts tree. The same
  // tree is mounted again as Step 4 below xl (see the form), which is why
  // it is memoised separately above and simply referenced here.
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
          <div>
            <div className="flex items-center gap-2 px-0.5 mb-3">
              <Sparkles size={13} className="text-ink-400" />
              <span className="text-[12px] uppercase font-extrabold tracking-wider text-ink-300">
                Contracts
              </span>
              <span className="flex-1 h-px bg-ink-800" />
            </div>
            {contractsTree}
          </div>
        </div>
      </div>
    ),
    [
      name,
      ticker,
      mediaUrl,
      mediaIsVideo,
      kind,
      contractsTree,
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
              {isPresale ? "Launch a presale" : "Create a new coin"}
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
        {/* ── Step 1 · Coin details ──────────────────────────── */}
        <FormSection
          step={1}
          title="Coin details"
          subtitle="The name, ticker and story behind your coin."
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
                    <span className="font-bold text-ink-400">{c.label}</span> — {c.reason}
                  </p>
                ))}
            </FieldGroup>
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

            {/* Community gate — collapsible */}
            <Collapsible
              open={communityGateOpen}
              onToggle={() => setCommunityGateOpen((v) => !v)}
              label="Community gate"
              optional
            >
              <div className="space-y-2">
                <FieldGroup
                  label="Minimum hold to enter the community chat"
                  hint="whole tokens"
                >
                  <ModernInput
                    value={communityMinHold}
                    onChange={(v) =>
                      // Digits only, capped at the 1B supply's 10 digits.
                      setCommunityMinHold(v.replace(/\D/g, "").slice(0, 10))
                    }
                    placeholder="0"
                    mono
                    invalid={!!communityMinHold && !communityMinHoldValid}
                    focus={inputFocus}
                  />
                </FieldGroup>
                <p className="text-[11px] text-ink-500 leading-snug">
                  Default: hold any amount.
                </p>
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
                  Sigma won&apos;t allow buys until the timer ends. This is
                  app-layer policy — buys sent directly on-chain aren&apos;t
                  blocked.
                </p>
              </div>
            </Collapsible>
          </div>
        </FormSection>

        {/* ── Tokenized agent config ─────────────────────────────
            Expands here in the main column when the Tokenized agent
            feature card (right rail) is switched on — the config is
            too wide to live in the narrow rail. */}
        {agentEnabled && (
          <section className="space-y-3">
            <div
              className="rounded-3xl border border-green-500/30 bg-ink-800 p-5 sm:p-6 space-y-5"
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
          </section>
        )}

        {/* ── Step 2 · Media ─────────────────────────────────── */}
        <FormSection
          step={2}
          title="Media"
          subtitle="A square image or short video that represents your coin."
          accent={A}
        >
          <div className="space-y-4">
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
        {/* ── Step 3 · Pairing ────────────────────────────────────────────
            IN THE MAIN COLUMN, DELIBERATELY. This began in the xl-only preview
            rail, where it rendered on desktop and silently did not exist below
            1280px — the same place the old "Pair with USDC" toggle lived, which
            is why nobody noticed it was missing on a laptop. A preview can be
            desktop-only. The step where a creator chooses what their coin is
            denominated in cannot.

            The registry is the same one /devnet reads; availability is derived,
            not decided here. */}
        <FormSection
          step={3}
          title="Pairing"
          subtitle="What your coin is priced and traded against. Permanent."
          accent={A}
        >
          <PairPicker
            value={quoteAssetKey}
            onChange={setQuoteAssetKey}
            availabilityFor={availabilityForPair}
          />
        </FormSection>

        {/* ── Step 4 · Contracts — BELOW xl ONLY ─────────────────────────
            The same `contractsTree` the right rail mounts at xl and up. The
            rail is `hidden xl:block`, so on a laptop or a phone every card in
            it — the split, the team wallet, the Golden Hour, Big Red's split,
            Marketing Allocation — simply did not exist; the creator launched
            with the defaults and was never shown them. One element tree, two
            mounts, never both visible: `block xl:hidden` here mirrors the
            rail's `hidden xl:block`. State lives above both, so they cannot
            fork. Nothing else in the form moves. */}
        <div className="block xl:hidden">
          <FormSection
            step={4}
            title="Contracts"
            subtitle="How your creator fee is divided, and what rides along with your coin."
            accent={A}
          >
            {contractsTree}
          </FormSection>
        </div>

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
            <span>{error}</span>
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
            {/* The card the founder just toggled says "Registered now"; when
                the route said otherwise, the pane must too. Rendered only on
                an explicit `registered: false` — unknown (no 200 body read)
                and true both say nothing. Gated on what the form SENT
                (`marketingRequested`), not on the toggle: on Robinhood the
                card shows off and 0 bps goes over the wire, so the route's
                SOLANA_ONLY there is no verdict on a request. */}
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
            {success.marketingRequested && success.marketing && success.marketing.registered === false && (
              <div className="text-[11px] leading-relaxed text-amber-200">
                {success.marketing.reason === "TICKER_TAKEN"
                  ? "Marketing allocation was not registered: another coin already runs a campaign for this ticker. Posts about it credit that campaign."
                  : success.marketing.reason === "PENDING_RETRY"
                    ? "Couldn't confirm the marketing allocation registered; check the Engagement leaderboard's campaign list."
                    : `Marketing allocation was not registered${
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
        </div>
      </form>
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
  // Every card is an independent on/off switch. The one-of "radio" variant
  // this carried for the retired destination group is gone with it (pivot
  // §6.7): the creator leg is divided by sliders now, not routed by a pick.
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

/** The three sliders of the split (pivot §6.7): team wallet / you (dev) /
 *  holders, each 0..`leg` in whole bps, with the live sum line.
 *
 *  Independent on purpose: the founder's contract is three integer sliders
 *  whose SUM is gated, so the line beside them says "= 49 of 50 — must equal
 *  50" rather than a thumb silently dragging another. The one convenience is
 *  the "give the rest to you" button, which sets the dev share to whatever
 *  the other two leave — the dev is where rounding dust lands on chain too.
 *
 *  Its own component for the same reason as BigRedSplitControl: `useId`. The
 *  contracts tree is mounted twice (rail at xl, Step 4 below), and a literal
 *  id would be duplicated in the DOM with the label pointing at whichever
 *  input the browser found first — the hidden one half the time.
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
  /** A second reason the holders slider is held at 0 — the Robinhood curve has
   *  no Gold factory bound (read from the chain). Shown in place of the pair
   *  sentence. */
  holdersLockReason?: string | null;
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
  const devPct = devFeeLabelFor(chain, split);
  const holdersPct = holdersFeeLabelFor(chain, split);
  const set = (key: keyof LaunchSplitInput, n: number) => setSplit({ ...split, [key]: n });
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
          onChange={(e) => set("teamBps", Number(e.target.value))}
          aria-valuemin={0}
          aria-valuemax={leg}
          aria-valuenow={split.teamBps}
          aria-valuetext={`${split.teamBps} bps — ${teamPct} of every trade to the team wallet`}
          className={cn(track, "cursor-pointer")}
          style={{ accentColor: `rgb(${accent.rgb})` }}
        />
        <p className="mt-1 text-[10.5px] leading-snug text-ink-500">
          A partner&apos;s share, paid to the verified Sigma wallet you name below.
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
        <p className="mt-1 text-[10.5px] leading-snug text-ink-500">
          Your share — or Big Red&apos;s vault, when you arm it below.
        </p>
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
 *  Its own component for the same reason as BigRedSplitControl: `useId`. The
 *  contracts tree is mounted twice (rail at xl, Step 4 below), and a literal
 *  id would be duplicated in the DOM with the label pointing at whichever
 *  input the browser found first — the hidden one half the time.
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
  /** The `@` mode and its typeahead, owned by the parent (one search for the
   *  two mounts). */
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
            {teamFeeLabel} of your creator fee goes to this team wallet on every trade, for
            the life of the market — the total trading fee and every other leg are
            unchanged. The wallet needs a verified Sigma profile with a wallet on this
            chain, and cannot be changed after launch.
          </div>
        </>
      )}
    </div>
  );
}

/** Big Red's buyback / liquidity split — the 20–80 slider (spec §1.3, D5).
 *
 *  Its own component for ONE reason: `useId`. The contracts tree is mounted
 *  twice (rail at xl, Step 4 below), and a literal id on this input would be
 *  duplicated in the DOM — the label would point at whichever input the
 *  browser found first, which is the hidden one half the time. An id minted
 *  per mount cannot collide.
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
        {liquidityPct != null ? `; the other ${liquidityPct}%` : "; the rest"} is added to the
        pool right after, so sellers face a deeper book.{" "}
        {isRobinhood
          ? "Fixed permanently when the market is created."
          : "Set on chain right after your launch, in a second transaction you sign."}
      </p>
    </div>
  );
}

/** Big Red trigger config — shown below the Big Red card when on.
 *  Two modes: a target market cap (auto-fire once) or a manual press. */
function BigRedConfig({
  mode,
  setMode,
  targetMcap,
  setTargetMcap,
  accent,
  isRobinhood,
  solUsd,
  marketingBps,
}: {
  mode: "TARGET_MCAP" | "MANUAL";
  setMode: (m: "TARGET_MCAP" | "MANUAL") => void;
  targetMcap: string;
  setTargetMcap: (v: string) => void;
  accent: Accent;
  /** Robinhood: Manual only — the auto-trigger needs a USD→wei conversion
   *  this screen refuses to invent (see handleSubmit). */
  isRobinhood: boolean;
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
  const solUsdAvailable = solUsd != null;
  // The same conversion the pipeline signs with, on the same inputs, so the
  // figure the creator reads here IS the one configure_big_red will carry —
  // priced in USD at today's rate, as every amount on this form is (the
  // display convention verify-usd-surfaces holds the create form to).
  const targetNum = parseInt(targetMcap, 10);
  const previewDepthUsd =
    solUsd != null && Number.isFinite(targetNum) && targetNum > 0
      ? bigRedTargetDepthUsd({ mcapUsd: targetNum, solUsd, marketingAllocationBps: marketingBps })
      : null;
  const options: {
    value: "TARGET_MCAP" | "MANUAL";
    label: string;
    desc: string;
    /** Robinhood: the vault's trigger is fixed at creation and the USD target
     *  has no ETH conversion here, so the option is disabled rather than
     *  selectable-then-refused (audit 2026-10-17 §5, §10.4). */
    disabled?: boolean;
  }[] = [
    {
      value: "TARGET_MCAP",
      label: "Target market cap",
      disabled: isRobinhood,
      desc: isRobinhood
        ? "Not on Robinhood — the vault's trigger is fixed at creation and the USD target has no ETH conversion here. Manual only."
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
            {previewDepthUsd !== null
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
