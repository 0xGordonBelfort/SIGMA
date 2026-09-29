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
// Feature toggles (right-rail cue cards):
//   • Tokenized Agent  — Automated buybacks and burns (expands into
//                        the agent config: name / personality /
//                        skills + .md upload / revenue share %)
//   • Cashback         — Creator rewards go to traders
//   • Pairing          — 155 chain-verified quote assets (PairPicker). Was a
//                        "Pair with USDC" toggle that reached no instruction.
//   • Big Red Button   — Massive buyback at a target market cap, paid
//                        from creator rewards
//   • Golden Hour      — One hour per day where creator rewards are 0
//   • Degen Mode       — "Coming soon": card rendered disabled; the
//                        backend webhook scaffold waits for our agent
//
// The on-chain submit path is unchanged: same runFairLaunchPipeline
// call. All six feature booleans ride along in the onSubmit callback
// payload so the page can build per-feature logic next.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  ChevronDown,
  CircleDollarSign,
  Coins,
  Dices,
  FileText,
  Flame,
  Globe2,
  HandCoins,
  Image as ImageIcon,
  Info,
  Loader2,
  AlarmClock,
  Send,
  ShieldCheck,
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
  describeStep,
  PipelineError,
  runFairLaunchPipeline,
  type LaunchPipelineStep,
} from "@/lib/solana/launchPipeline";
import {
  creatorFeeLabelFor,
  platformFeeLabelFor,
  tradeFeeLabelFor,
} from "@/lib/launchpad/fees";
import { useEvmLaunch } from "@/lib/evm/useEvmLaunch";
import {
  DEFAULT_BONDING_MAX_DAYS,
  isValidHandle,
  normalizeHandle,
} from "@/lib/launchpad/whitelist";
import { LaunchPreview } from "./LaunchPreview";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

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
  /** Product toggles captured from the right-rail cue cards. UI-first
   *  for now — the page receives them so per-feature logic can be
   *  built next. `degen` is "Coming soon" (disabled in the UI) so it
   *  is always false here until we re-enable it. */
  features: {
    degen: boolean;
    tokenizedAgent: boolean;
    cashback: boolean;
    pairUsdc: boolean;
    bigRedButton: boolean;
    goldenHour: boolean;
    whitelistBondingCurve: boolean;
  };
  /** Big Red trigger config — present only when bigRedButton is on.
   *  `targetMcapUsd` is set only in TARGET_MCAP mode (null in MANUAL). */
  bigRed?: {
    mode: "TARGET_MCAP" | "MANUAL";
    targetMcapUsd: number | null;
  };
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

  // ⚠️ CHAIN-AWARE, NOT MODULE CONSTANTS. The bare CREATOR_FEE_LABEL /
  // PLATFORM_FEE_LABEL are the SOLANA numbers; rendering them on a screen that
  // can pick Robinhood understates the creator by 20 bps on their own launch —
  // the exact defect the bonding_evm tier was added to remove. Deriving them
  // from `launchChain` is what makes the tier reach the user.
  const creatorFeeLabel = creatorFeeLabelFor(launchChain);
  const platformFeeLabel = platformFeeLabelFor(launchChain);
  const tradeFeeLabel = tradeFeeLabelFor(launchChain);

  // Robinhood runs a different program. These options exist only in the Solana
  // launchpad, and the EVM path does not carry them — so they are DISABLED
  // rather than silently dropped at submit, which is what happened before.
  const isRobinhood = launchChain === "robinhood";

  const A = isPresale ? PRESALE_ACCENT : FAIR_ACCENT;
  const inputFocus = `focus:ring-2 ${A.ring} ${A.border}`;

  // A "curve token" has a live bonding curve generating trading fees, so
  // the fee-based features (Cashback / Big Red / Golden Hour) make sense.
  // True for any Fair Launch (open curve) and for a Presale only once the
  // creator turns on Whitelist — which converts the fixed presale into a
  // gated bonding-curve token. A plain fixed presale has no curve fees, so
  // those features stay hidden there.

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
  const [cashback, setCashback] = useState(false);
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
  const [bigRedButton, setBigRedButton] = useState(false);
  // Big Red sub-config (only used when bigRedButton is on).
  const [bigRedMode, setBigRedMode] = useState<"TARGET_MCAP" | "MANUAL">(
    "MANUAL"
  );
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
   * 100 = spend every firing on an outright buyback, which is what "buyback
   * vault" means; the remainder seeds liquidity. */
  const [bigRedBuybackPct, setBigRedBuybackPct] = useState("100");
  const [goldenHour, setGoldenHour] = useState(false);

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

  // Fee-based features only apply to a curve token. When a presale isn't
  // (yet) a curve — i.e. Whitelist is off — force those toggles off so a
  // hidden card can't smuggle its flag into the submit payload.
  useEffect(() => {
    if (!isCurveToken) {
      setCashback(false);
      setBigRedButton(false);
      setGoldenHour(false);
    }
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

  const valid =
    nameValid &&
    tickerValid &&
    taglineValid &&
    descriptionValid &&
    agentValid &&
    whitelistValid &&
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

      setEvmStep("Deploying your market on Robinhood…");
      // Big Red rides along in the SAME transaction: the curve deploys the
      // vault and pins Market.bigRed, so the creator's 0.70% leg is redirected
      // from the first trade and keeps flowing after graduation (migrate hands
      // the recipient to the pool). One wallet, one transaction.
      const res = await evmLaunch.createLaunch(
        name.trim(),
        ticker.toUpperCase(),
        {
          buybackBps: bigRedButton ? bigRedBuybackBps : 0,
          // Manual only on this chain — see the refusal above.
          autoTriggerMcapWei: 0n,
        },
        // The timer, to the CONTRACT. It was previously sent only to the record
        // route, which stamped a launchOpensAt the chain knew nothing about — the
        // program was the authority on paper and the database was the authority in
        // fact. The contract now stamps tradingStartsAt and refuses every swap
        // before it; this is the value it stamps from.
        launchTimerHours * 3600
      );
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
      // `mint` carries the market's identity on whichever chain it lives on:
      // a base58 mint on Solana, the ERC-20 address on Robinhood. Same field,
      // same meaning — the success pane needs no chain branch.
      setSuccess({ mint: res.token, signature: res.txHash });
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
    // ⚠️ CASHBACK IS REFUSED ON BOTH CHAINS, BECAUSE NO PROGRAM IMPLEMENTS IT.
    // The refusal used to sit inside the Robinhood branch below, so a SOLANA
    // launch with cashback on went through — and computeTradeFeesForTier then
    // zeroes the creator leg and renders that share as "cashback to traders"
    // (computeTradeFeesForTier, which no longer does — see the CASHBACK IS NOT
    // PAID note there; the old comment cited fees.ts:633-636, which is the
    // REFERRAL fold, not this) while `split_trade_fee` pays market.creator their full
    // 0.50% on every trade. A repo-wide grep of programs/ for "cashback"
    // returns nothing: no Solana program has ever paid one.
    //
    // So the screen promised traders a rebate nobody sends, and told the
    // creator they had given up a fee they were still being paid. Fail closed
    // until a program implements it — an unhonoured promise about money is
    // worse than a missing feature.
    if (cashback) {
      setError(
        "Cashback isn't available yet — no launchpad program pays it on either chain. " +
          "Turn it off to continue."
      );
      return;
    }

    if (isRobinhood) {
      // Refuse rather than drop. submitRobinhood() carries only the fields the
      // EVM contract has; a presale, Big Red, Cashback or a Tokenized Agent
      // picked here would vanish at submit and the creator would never be told.
      const unsupported: string[] = [];
      if (isPresale) unsupported.push("presale mode");
      // Big Red IS supported on Robinhood now — the curve deploys the vault in
      // the same transaction. Only the auto-trigger is not: its threshold is a
      // market cap in ETH wei, and converting a USD target needs an ETH/USD
      // rate this screen does not have. Refusing beats inventing a conversion,
      // which is the fail-closed rule applied to a config value.
      if (bigRedButton && bigRedMode === "TARGET_MCAP") {
        unsupported.push("Big Red auto-trigger (use Manual on Robinhood)");
      }
      // buybackBps is IMMUTABLE on chain. A bad value here is not a validation
      // nit — it is permanent, so refuse rather than round it into something
      // the creator did not choose.
      if (bigRedButton && !(bigRedBuybackBps > 0 && bigRedBuybackBps <= 10_000)) {
        setError("Big Red buyback split must be between 1% and 100%.");
        return;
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


    // Normalize Big Red config once — present only when the toggle is
    // on; targetMcapUsd is set only in TARGET_MCAP mode with a positive
    // value, else null (MANUAL never carries a target).
    const bigRedTargetNum = parseInt(bigRedTargetMcap, 10);
    const bigRedConfig = bigRedButton
      ? {
          mode: bigRedMode,
          targetMcapUsd:
            bigRedMode === "TARGET_MCAP" &&
            Number.isFinite(bigRedTargetNum) &&
            bigRedTargetNum > 0
              ? bigRedTargetNum
              : null,
        }
      : undefined;

    // Whitelist config — Presale only, and only when on with at least
    // one handle. A typed-but-not-yet-added handle in the input is
    // folded in here so a creator who forgot to press Enter isn't
    // silently dropped. customGraduationAt → ISO (end of the chosen day)
    // when set and parseable, else null (use the 30-day cap).
    const pendingHandle = normalizeHandle(whitelistInput);
    const allHandles =
      pendingHandle && isValidHandle(pendingHandle)
        ? Array.from(new Set([...whitelistHandles, pendingHandle]))
        : whitelistHandles;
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
            cashback,
            pairUsdc,
            bigRedButton,
            goldenHour,
            whitelistBondingCurve: !!whitelistConfig,
          },
          bigRed: bigRedConfig,
          whitelist: whitelistConfig,
          agent: agentConfig,
          communityMinHoldRaw,
          launchTimerHours: launchTimerHours > 0 ? launchTimerHours : undefined,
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
              cashback,
              pairUsdc,
              bigRedButton,
              goldenHour,
              whitelistBondingCurve: !!whitelistConfig,
            },
            bigRed: bigRedConfig,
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

  // ── Live preview pushed into the xl+ right rail ──────────────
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

          {/* Feature cue cards — five active product toggles plus the
              disabled "Coming soon" Degen card, stacked under the
              preview as large sleek cards. They wire straight back to
              the form state (setters are stable; the boolean values
              are memo deps) so they drive the same submit payload. */}
          <div>
            <div className="flex items-center gap-2 px-0.5 mb-3">
              <Sparkles size={13} className="text-ink-400" />
              <span className="text-[12px] uppercase font-extrabold tracking-wider text-ink-300">
                Features
              </span>
              <span className="flex-1 h-px bg-ink-800" />
            </div>
            {/* Single column — each card gets the full rail width so the
                titles, copy and config panels read cleanly. Order groups
                the fee-based features together; per-flow gating below keeps
                each modal showing only what's relevant. */}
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
                      token, which unlocks the fee-based features below.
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

            {/* Fee-based features — only for a curve token (any Fair
                Launch, or a Presale once Whitelist is on). A fixed presale
                has no curve fees, so these stay hidden there. */}
            {isCurveToken && (
              <>
                {/* ⚠️ THE SUBTITLE AND INFO PROMISED THE REDIRECT AS A LIVE
                    BEHAVIOUR, 320 lines after handleSubmit in this same file
                    started refusing the feature for the reason that it does not
                    exist. A creator read "Your 0.50% creator fee goes to
                    traders", switched it on, and met the refusal only at
                    submit. Disabled at the control instead: failing closed at
                    the point of choice beats failing closed at the end of a
                    form the user has already filled in. */}
                <FeatureToggleCard
                  icon={<HandCoins size={18} />}
                  tone="green"
                  title="Cash back"
                  subtitle="Not available yet — no program pays it."
                  info={`No launchpad program on either chain pays cashback, so your ${creatorFeeLabel} creator fee is paid to you on every trade exactly as it is with this off. The toggle stays here, disabled, so the intent is not lost — it will do something when a program implements it.`}
                  on={false}
                  onToggle={() => {}}
                  disabled
                  accent={A}
                />
                <FeatureToggleCard
                  icon={<Target size={18} />}
                  tone="rose"
                  title="Big Red"
                  subtitle="Fee-funded buyback, on your terms."
                  info={
                    <div className="space-y-1.5">
                      <p>
                        Spends your accumulated creator fees on a buyback of
                        your own coin. Pick how it fires:
                      </p>
                      <p>
                        <span className="font-bold text-ink-200">
                          Target market cap
                        </span>{" "}
                        — set a market cap; the first time the coin hits it,
                        all accumulated fees fire one big buyback.
                      </p>
                      <p>
                        <span className="font-bold text-ink-200">
                          Manual trigger
                        </span>{" "}
                        — press Big Red whenever you want to buy back with
                        whatever fees have accrued so far.
                      </p>
                    </div>
                  }
                  on={bigRedButton}
                  onToggle={() => setBigRedButton((v) => !v)}
                  accent={A}
                >
                  <BigRedConfig
                    mode={bigRedMode}
                    setMode={setBigRedMode}
                    targetMcap={bigRedTargetMcap}
                    setTargetMcap={setBigRedTargetMcap}
                    accent={A}
                  />
                  {/* The split is IMMUTABLE once the market exists, so it is
                      asked for here rather than inferred from another card's
                      field. */}
                  <div className="mt-3">
                    <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-400">
                      Buyback share
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={1}
                        max={100}
                        step={1}
                        value={bigRedBuybackPct}
                        onChange={(e) => setBigRedBuybackPct(e.target.value)}
                        className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-ink-700 accent-red-400"
                      />
                      <span className="w-12 text-right text-[12px] font-bold tabular-nums text-ink-200">
                        {bigRedBuybackPct}%
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-ink-500">
                      Share of each firing spent buying your token back; the rest adds
                      liquidity. Fixed permanently when the market is created.
                    </p>
                  </div>
                </FeatureToggleCard>
                <FeatureToggleCard
                  icon={<AlarmClock size={18} />}
                  tone="yellow"
                  title="Golden Hour"
                  subtitle="Choose 1 hour per day where creator rewards are set to zero."
                  info="Pick one hour each day when your creator rewards drop to zero — a daily window where 100% of fees flow to the market instead of you."
                  on={goldenHour}
                  onToggle={() => setGoldenHour((v) => !v)}
                  accent={A}
                />
              </>
            )}

            {/* Pairing is NOT here. It moved to the main form column as
                Step 3 — this rail is `hidden xl:block`, so anything in it
                simply does not exist below 1280px. A preview may be
                desktop-only; a DECISION the creator has to make may not. */}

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
                understands why the fee features aren't here yet. */}
            {isPresale && !whitelistCurve && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-blue-400/25 bg-blue-500/[0.06] px-4 py-3">
                <Info size={14} className="mt-0.5 shrink-0 text-blue-300" />
                <p className="text-[11.5px] leading-relaxed text-blue-100/90">
                  Turn on{" "}
                  <span className="font-bold text-white">
                    Whitelist Only Bonding Curve
                  </span>{" "}
                  to make this a bonding-curve token and unlock fee-based
                  features — Cash back, Big Red and Golden Hour.
                </p>
              </div>
            )}
            </div>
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
      A,
      DEGEN_COMING_SOON,
      agentEnabled,
      cashback,
      pairUsdc,
      bigRedButton,
      bigRedMode,
      // ⚠️ THIS WAS MISSING, AND IT SETS AN IMMUTABLE ON-CHAIN VALUE.
      // The Buyback share slider and its `{bigRedBuybackPct}%` readout are both
      // inside this memo. Without the dep the memo returned the SAME element
      // object when the split changed, the effect below (deps
      // [setRightRail, previewNode]) did not re-run, and the rail kept the
      // stale node — so the label froze at whatever the value was the last time
      // some OTHER dep changed. The native range thumb still moved, so the
      // creator saw the thumb at 40 and the label at 100%, state was "40", and
      // bigRedBuybackBps = 4000 went to createLaunch and became SigmaBigRed's
      // `immutable buybackBps`. No setter, no migration. Touching any other
      // listed dep healed the label, which made it intermittent.
      bigRedBuybackPct,
      bigRedTargetMcap,
      goldenHour,
      isPresale,
      isCurveToken,
      whitelistCurve,
      whitelistHandles,
      whitelistInput,
      customGradDate,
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
              {/* The fee copy is per-chain and comes from the server with the
                  option, so a Robinhood creator is never shown Solana's split. */}
              {chainOption && chainOption.fees.total ? (
                <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
                  {chainOption.fees.total} trading fee —{" "}
                  <span className="font-bold text-ink-300">
                    {chainOption.fees.creator} to you
                  </span>
                  , {chainOption.fees.platform} to Sigma.
                  {chainOption.chain === "robinhood"
                    ? " Your share is paid in ETH, never in your own token."
                    : ""}
                </p>
              ) : null}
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
  tone: "green" | "blue" | "yellow" | "rose";
  title: string;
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
  const [infoOpen, setInfoOpen] = useState(false);
  const iconDisc = disabled
    ? "bg-ink-800 border-ink-700 text-ink-500"
    : tone === "green"
      ? "bg-green-500/15 border-green-400/45 text-green-300"
      : tone === "blue"
      ? "bg-blue-500/15 border-blue-400/45 text-blue-300"
      : tone === "rose"
      ? "bg-rose-500/15 border-rose-400/45 text-rose-300"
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
        aria-pressed={disabled ? undefined : on}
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
          <div className="text-[12.5px] text-ink-400 leading-snug mt-1 line-clamp-2">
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

/** Big Red trigger config — shown below the Big Red card when on.
 *  Two modes: a target market cap (auto-fire once) or a manual press. */
function BigRedConfig({
  mode,
  setMode,
  targetMcap,
  setTargetMcap,
  accent,
}: {
  mode: "TARGET_MCAP" | "MANUAL";
  setMode: (m: "TARGET_MCAP" | "MANUAL") => void;
  targetMcap: string;
  setTargetMcap: (v: string) => void;
  accent: Accent;
}) {
  const options: {
    value: "TARGET_MCAP" | "MANUAL";
    label: string;
    desc: string;
  }[] = [
    {
      value: "TARGET_MCAP",
      label: "Target market cap",
      desc: "Auto-fires once when the coin first hits your cap.",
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
              onClick={() => setMode(opt.value)}
              aria-pressed={active}
              className={cn(
                "w-full text-left rounded-xl border px-3 py-2.5 transition-colors",
                active
                  ? "border-white/25 bg-ink-800"
                  : "border-ink-700/70 bg-ink-800 hover:border-ink-600 hover:bg-ink-700"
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
