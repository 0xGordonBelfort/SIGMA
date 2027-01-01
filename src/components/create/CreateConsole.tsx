"use client";

// CreateConsole — ONE center-page console for everything you can launch.
//
// Founder 2026-10-13: "Merge create coin and create collection into one
// center-page console — the full-page treatment, not the skinny modal. The
// button label changes from create coin to create token. Three tabs at the
// top: Coins, NFTs, and Hybrids (404) … a chain picker sits above the form …
// The form renders below the chain picker in a dimmed state — visible but
// inactive, reduced opacity, not blank. Clicking a chain unlocks the form to
// full brightness … Keep it simple — no extra steps, no confirmation screens.
// The chain pick is the only gate before the form goes active."
//
// WHAT THIS REPLACES
//   • "Create Coin"       → /launchpad?create=coin   (LaunchCreateInline, a
//                           full-page composer — the treatment kept here)
//   • "Create Collection" → /diamonds?create=collection (CreateCollectionModal,
//                           a phone-width THREE-STEP wizard: Details → Mint →
//                           receipt). The steps are gone by instruction: one
//                           page, one gate, no confirmation screen.
//
// TYPE SCALE (founder 2026-11-08: "bump the body font size a hair"): body
// copy runs 12–14.5px here, one step above the rest of the app's 11–13.5,
// applied uniformly so the layout's proportions held. Badges (9px) and the
// headings (17–22px) did not move.
//
// ⚠️ LITERAL HEX, NOT ink-* CLASSES. TwoToneTheme rewrites the ink scale with
// !important on every (app) route but is NOT mounted on /create-preview, where
// this surface is design-reviewed. Hex renders identically on both. Greens are
// the exception and MUST stay as green-* classes: TwoToneTheme leaves them
// alone and globals.css re-skins them green→blue in liquidity mode, so a hex
// green would desync this console from the Create button that opens it.
//
// ⚠️ EVERY FIGURE ON THE MECHANICS PANEL IS READ, NEVER WRITTEN HERE. The fee
// splits come from lib/launchpad/fees.ts, which its own header calls the
// source of truth. Where a number does not exist — NFT royalties have no
// column, the 404 peg has no data model — the panel SAYS SO instead of
// printing a plausible one. A create surface that invents its own economics is
// how a creator finds out the real terms after they have launched.
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Coins,
  Flame,
  Images,
  Layers,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { FEE_TIERS, BPS_DENOMINATOR } from "@/lib/launchpad/fees";
import { PAPER_HANDS_TAX_DISCLOSURE } from "@/lib/marketing/client/disclosure";
import { ImageDropzone } from "@/components/bagwork/ImageDropzone";
import { EthereumChainLogo } from "@/components/wallet/ChainLogos";
// ── THE SOLANA COIN PATH (2026-11-07) ──────────────────────────────────────
// The console used to send coins to the Terminal composer; it now signs the
// Solana launch itself through the SAME pipeline that composer runs
// (runFairLaunchPipeline → useSigma.createSplitLaunch / createZerocapLaunch),
// so the two surfaces cannot drift on what a launch is. Nothing here builds
// an instruction; the pipeline validates with the one split rule
// (validateLaunchSplit) and routes on `contractPick`.
import { useSigma, readWindowSigner } from "@/lib/solana/useSigma";
import { FeeShareSetup } from "@/components/feeSharing/FeeShareSetup";
import { isFeeSharingProgramConfiguredRaw } from "@/lib/feeSharing/constants";
import { createCollectionOnChain } from "@/lib/solana/nftCoreClient";
import { useEvmNftCollection } from "@/lib/evm/nft/useEvmNftCollection";
import type { EvmDeployArgsWire } from "@/lib/evm/nft/evmNftVerify";
import {
  BIG_RED_BUYBACK_BPS_MAX,
  BIG_RED_BUYBACK_BPS_MIN,
  describeStep,
  isLaunchLinkShape,
  PipelineError,
  runFairLaunchPipeline,
  type LaunchPipelineStep,
} from "@/lib/solana/launchPipeline";
import {
  NO_GOLD_HOUR,
  validateLaunchSplit,
  type LaunchContractPick,
  type LaunchSplitInput,
  type MarketingInput,
} from "@/lib/solana/launchSplit";
import { goldHourTradeFeeLabelFor, tradeFeeLabelFor } from "@/lib/launchpad/fees";
import { GoldHourPicker, defaultGoldHourUtc } from "@/components/launchpad/GoldHourPicker";
// The liquidity pair (docs/pre-launch-marketing-2026-10-17.md §3.7) — the SAME
// picker the Terminal composer's step 4 renders, fed the SAME derivation
// (availabilityForPair, with the split as context), so the console cannot offer
// a pair the composer would refuse. The picker owns no policy; the submit
// re-asks the derivation rather than trusting a disabled button.
import { PairPicker } from "@/components/launchpad/PairPicker";
import { pairRowsFor, type PairRow } from "@/lib/launchpad/pairTabs";
import { availabilityForPair, HOLDERS_ON_PAIR_SENTENCE } from "@/lib/launchpad/pairAvailability";
import { isPairMarket } from "@/lib/solana/launchSplit";
import { useNativeUsd, useSolUsd } from "@/lib/launchpad/useSolUsd";
import { responseErrorCopy, thrownErrorCopy } from "@/lib/mint/viewerError";
import { collectionBrandHref } from "@/lib/collections/href";
// Zero Capital's figures (docs/zero-capital-launch-2026-11-06.md §3, §8) —
// read from constants so this door states the grant the chain mints and
// nothing else. Dependency-free (no web3.js).
import {
  CURVE_SUPPLY_BASE_UNITS,
  GRANT_BASE_UNITS,
  GRANT_SHARE_COPY,
  GRANT_TOKENS_DISPLAY,
  UNLOCK_MCAP_USD,
  ZEROCAP_CARD_LINE,
  ZEROCAP_HOLD_COPY,
  ZEROCAP_NO_OPENING_BUY_COPY,
  ZEROCAP_SUPPLY_LINE,
  isZerocapProgramConfiguredRaw,
} from "@/lib/zerocap/constants";

/* ══════════════════════════════════════════════════════════════════════
   TABS AND CHAINS
   ══════════════════════════════════════════════════════════════════════ */

export type CreateKind = "coins" | "presale" | "nfts" | "hybrids";
export type Chain = "SOLANA" | "ROBINHOOD" | "ETHEREUM" | "BASE" | "BNB";

const TABS: { key: CreateKind; label: string; icon: typeof Coins }[] = [
  { key: "coins", label: "Coins", icon: Coins },
  // A pre-sale is the SAME composer in PUMP_MAX mode, not a separate product
  // — "presale is a kind, not a separate surface" (CreateSurfacesPreview). It
  // gets its own tab here because the creator is choosing a launch SHAPE, and
  // the two shapes price and graduate differently.
  ...(PRESALES_SURFACED ? [{ key: "presale" as const, label: "Pre-sale", icon: Flame }] : []),
  { key: "nfts", label: "NFTs", icon: Images },
  // SINGULAR, AND THE 404 IS QUOTED (founder 2026-10-13). It is the name of
  // one thing — the token-and-NFT-pegged hybrid — not a category of several.
  { key: "hybrids", label: 'Hybrid "404"', icon: Layers },
];

export const CHAIN_LABEL: Record<Chain, string> = {
  SOLANA: "Solana",
  ROBINHOOD: "Robinhood",
  ETHEREUM: "Ethereum",
  BASE: "Base",
  BNB: "BNB",
};

/** The chips' order: Robinhood Chain (EVM) first, Solana second (founder,
 *  2026-12-20). Which one opens selected is DEFAULT_CHAIN, still Solana. */
const CHAIN_ORDER: Chain[] = ["ROBINHOOD", "SOLANA", "ETHEREUM", "BASE", "BNB"];

/** Each chip's logo (founder 2026-11-08: "put each chain's logo next to its
 *  name in the selector"). The founder-uploaded plates under public/chains —
 *  the same files the DEX rows and the filter modal wear (dexScreenerData
 *  DEX_CHAIN_META) — and Ethereum's inline mark, which has no uploaded plate.
 *  Always a SQUARE tile (rounded-[4px]), never a circle: the house rule
 *  scripts/verify-square-branding.ts enforces. */
const CHAIN_LOGO_SRC: Partial<Record<Chain, string>> = {
  SOLANA: "/chains/solana.jpg",
  ROBINHOOD: "/chains/robinhood.jpg",
  BASE: "/chains/base.png",
  BNB: "/chains/bnb.jpg",
};

function ChainChipLogo({ chain, size = 16 }: { chain: Chain; size?: number }) {
  const src = CHAIN_LOGO_SRC[chain];
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-[#0e100e]"
      style={{ width: size, height: size }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={size} height={size} className="h-full w-full object-cover" />
      ) : chain === "ETHEREUM" ? (
        <EthereumChainLogo size={size - 4} />
      ) : null}
    </span>
  );
}

/** A team wallet's shape on the picked chain — the same two shapes GET
 *  /api/launchpad/referral/check accepts: a Solana public key (base58,
 *  32–44 characters) on Solana, a 0x address (40 hex) on the EVM chips. */
const SOLANA_ADDRESS_SHAPE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS_SHAPE = /^0x[0-9a-fA-F]{40}$/;
function teamWalletShapeOk(chain: Chain | null, wallet: string): boolean {
  if (chain === "SOLANA") return SOLANA_ADDRESS_SHAPE.test(wallet);
  if (chain === null) return SOLANA_ADDRESS_SHAPE.test(wallet) || EVM_ADDRESS_SHAPE.test(wallet);
  return EVM_ADDRESS_SHAPE.test(wallet);
}
function teamWalletShapeCopy(chain: Chain | null): string {
  return chain === null ? "That isn't a wallet address." : `That isn't a ${CHAIN_LABEL[chain]} wallet address.`;
}

/** The chain the console opens on, already selected (founder 2026-11-08:
 *  "default the chain selector to Solana selected, not grayed out", and the
 *  same day's correction: "Robinhood is live and must stay selectable
 *  alongside Solana"). Ethereum, Base and BNB are listed and greyed until
 *  their flows unlock; when one does, it inherits this whole form — the
 *  banner-plus-graphic header, the switch, the timer and the inline hashtag
 *  picker are shared components with no chain branch in them, so unlocking
 *  a chain is a matrix flip, not a redesign. */
const DEFAULT_CHAIN: Chain = "SOLANA";

/** Which chains each tab offers (founder 2026-11-08, corrected the same
 *  day): Solana (the default) and Robinhood on every tab; Ethereum, Base
 *  and BNB listed, greyed, unavailable until their create flows unlock.
 *
 *  ⚠️ THIS IS THE AVAILABILITY MATRIX, NOT A READINESS CHECK, and the two are
 *  different things that must not be confused. A chain being OFFERED here is a
 *  product decision. Whether its contracts can actually be deployed today is a
 *  backend fact, reported per chain by GET /api/mint/chains — see the note on
 *  `deployNote` below, which surfaces that truth beside the picker rather than
 *  silently overriding this matrix. */
const CHAIN_AVAILABILITY: Record<CreateKind, Record<Chain, boolean>> = {
  coins: { SOLANA: true, ROBINHOOD: true, ETHEREUM: false, BASE: false, BNB: false },
  // Same composer, same chains as a fair launch.
  presale: { SOLANA: true, ROBINHOOD: true, ETHEREUM: false, BASE: false, BNB: false },
  // ETHEREUM opened 2026-11-10 (the EVM NFT mint): the creator deploys
  // SigmaBasicNFT from their own embedded wallet, on the same path as
  // Robinhood. Whether THIS deployment can offer it (Sigma's EVM treasury
  // configured) is the deploy note's job, as for every chip.
  nfts: { SOLANA: true, ROBINHOOD: true, ETHEREUM: true, BASE: false, BNB: false },
  hybrids: { SOLANA: true, ROBINHOOD: true, ETHEREUM: false, BASE: false, BNB: false },
};

/** Why a chip is greyed. One sentence, specific — "Coming soon" tells a
 *  creator nothing about whether to wait or pick another chain. */
/*  ⚠️ EACH LINE MUST AGREE WITH THE SUBMIT ROW BELOW IT (e2e sweep
    2026-11-17): the NFTs line used to call Robinhood collections open while
    the submit row refused them, and the Hybrid line called hybrids open on
    two chains while no hybrid can be created anywhere. */
const UNAVAILABLE_REASON: Record<CreateKind, string> = {
  coins: "Robinhood and Solana launches are open — Ethereum, Base and BNB unlock later and use this same form.",
  presale: "Solana pre-sales are open — Robinhood pre-sales aren't available yet. Ethereum, Base and BNB unlock later and use this same form.",
  nfts: "Robinhood, Solana and Ethereum collections are open — Base and BNB unlock later and use this same form.",
  hybrids: "Hybrids open once the 404 contract is deployed — on Robinhood and Solana first. Ethereum, Base and BNB unlock later and use this same form.",
};

/** The Coins line when GET /api/launchpad/chains reports Robinhood
 *  unavailable — the chip is greyed then, and the line says so plainly. */
const COINS_ROBINHOOD_CLOSED_REASON =
  "Solana launches are open — Robinhood launches aren't open yet. Ethereum, Base and BNB unlock later and use this same form.";

/** The NFTs line. Robinhood and Ethereum collections are open only where GET
 *  /api/mint/chains gives their chip no deploy note — the submit row refuses
 *  a noted chain with that note — so a noted chain is named as not open
 *  rather than called open above a refusal (the rule over UNAVAILABLE_REASON). */
function nftsChainLine(deployNote: Partial<Record<Chain, string>>): string {
  const evm: Chain[] = ["ROBINHOOD", "ETHEREUM"];
  const closed = evm.filter((c) => deployNote[c]);
  if (closed.length === 0) return UNAVAILABLE_REASON.nfts;
  const open: Chain[] = ["SOLANA", ...evm.filter((c) => !deployNote[c])];
  return `${open.map((c) => CHAIN_LABEL[c]).join(" and ")} collections are open — ${closed.map((c) => CHAIN_LABEL[c]).join(" and ")} collections aren't open yet. Base and BNB unlock later and use this same form.`;
}

/* ══════════════════════════════════════════════════════════════════════
   PER-CHAIN MECHANICS — THE PART THAT ACTUALLY DIFFERS
   ══════════════════════════════════════════════════════════════════════ */

/** One row of GET /api/launchpad/chains — the SAME feed the real coin
 *  composer's chain picker reads.
 *
 *  ⚠️ THIS CONSOLE USED TO FORMAT FEE_TIERS ITSELF, AND THAT WAS THE BUG THE
 *  ENDPOINT EXISTS TO PREVENT. Its docblock states it outright: "a picker that
 *  hardcodes its options offers chains the server will refuse, and a single
 *  module-level fee label describes only one chain… so the create screen
 *  cannot show Solana's 0.50% creator share above a Robinhood button."
 *  Reading the feed means this console and the Terminal composer can never
 *  quote different numbers for the same launch, and availability is decided
 *  where it is actually known — server-side, from deployment config. */
type LaunchChainInfo = {
  chain: "solana" | "robinhood";
  label: string;
  available: boolean;
  reason: string | null;
  /** What the deployed Robinhood curve can create right now; null when it could
   *  not be read, absent on Solana. */
  capabilities?: { paused: boolean; gold: boolean; bigRed: boolean } | null;
  fees: { total: string; creator: string; platform: string };
};

/** The LP leg, which the endpoint does not carry because it is the one number
 *  that does not move between the two chains. Read, not typed. */
const LP_LABEL = `${(FEE_TIERS.bonding.split.lp / BPS_DENOMINATOR) * 100}%`;

/* ══════════════════════════════════════════════════════════════════════
   THE CONSOLE
   ══════════════════════════════════════════════════════════════════════ */

/** What is said where a launch, or a piece of one, did not go through. The
 *  desktop's words stand where they are said; the phone has its own
 *  (launchpad/phone/launchWords). */
export interface LaunchWords {
  failed: (e: unknown) => string;
  /** It is live, and its name, art and links are not on it. */
  unsaved: (mint: string) => string;
  bigRedOff: () => string;
  listOff: () => string;
  /** A collection that is saved and still has to be launched. */
  unfinished: () => string;
}

export interface CreateConsoleOptions {
  /** The chain a product opens on: the desktop's Solana, or none where the
   *  creator picks one first (founder 2026-12-25, of the phone: "all 4 contracts
   *  we have are greyed out until you pick a chain"). */
  start?: Chain | null;
  /** A development build's practice run (token/phone/practice): it launches
   *  nothing, so the page can be walked whatever this machine is set up to
   *  launch on. */
  practice?: boolean;
  words?: LaunchWords;
  /** The two things the desktop's form does around a launch: it saves the "Your
   *  Sigma page" half, which puts the coin's art on the creator's own profile,
   *  and offers fee sharing after it. The phone's page asks for neither, so it
   *  does neither. */
  extras?: boolean;
}

/** What this page knows, checks and sends. It draws nothing: the desktop's
 *  console below stands on it, and so does the phone's page
 *  (create/phone/PhoneCreate.tsx), so a launch is one thing on both. */
export function useCreateConsole({ start = DEFAULT_CHAIN, practice = false, words, extras = true }: CreateConsoleOptions = {}) {
  const [kind, setKind] = useState<CreateKind>("coins");
  const [chain, setChain] = useState<Chain | null>(start);

  // Shared fields — "the contracts are close enough that the fields are the
  // same for the most part" (founder). These four are every tab's.
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [artUrl, setArtUrl] = useState<string | null>(null);

  // Per-tab fields. Supply and price are meaningless for a bonding-curve coin
  // (the curve sets both), so they render only where they mean something.
  const [supply, setSupply] = useState("");
  const [price, setPrice] = useState("");
  // Hybrid-only. The 404 has no supply input by design — see FIXED_404_SUPPLY.
  const [marketingOn, setMarketingOn] = useState(false);
  const [contract, setContract] = useState<ContractId | null>(null);
  const [artwork, setArtwork] = useState<"single" | "generative">("single");
  const [royaltyBps, setRoyaltyBps] = useState(0);
  const [hashtag, setHashtag] = useState("");
  // NFT grind whitelist — see WhitelistFields.
  const [wlSpots, setWlSpots] = useState("");
  const [wlCurated, setWlCurated] = useState<string[]>([]);
  // Pre-sale only — see PresaleFields.
  const [psDeadline, setPsDeadline] = useState(7);
  const [psAck, setPsAck] = useState(false);
  const [mktPct, setMktPct] = useState(5);
  const [mktWindow, setMktWindow] = useState(2); // 7d, the default
  // Account setup — every flow. The banner is a SECOND, required slot; the
  // main graphic doubles as the account's profile picture.
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [bio, setBio] = useState("");
  const [socials, setSocials] = useState<Socials>({
    x: "",
    website: "",
    tiktok: "",
    instagram: "",
  });
  const [handleState, setHandleState] = useState<HandleState>({
    kind: "idle",
    message: "Optional — leave blank to keep your current handle. 3–20 characters, letters, numbers and underscores.",
  });
  // The launch timer, in hours. Opens on 0 (founder 2026-11-08: "default the
  // launch timer to zero hours"); its range follows the marketing switch —
  // see LaunchTimer and the clamp effect below.
  const [launchHours, setLaunchHours] = useState(LAUNCH_TIMER_DEFAULT_HOURS);
  const [split, setSplit] = useState({ dev: 0, team: 0, holders: 0 });
  // ── The Solana coin path's own inputs (the Terminal composer's, basic) ──
  // The team wallet (pivot F5) — required the moment the team slider is above
  // 0, checked live by the ONE badge rule the metadata route re-runs (D9).
  const [teamWallet, setTeamWallet] = useState("");
  const [teamCheck, setTeamCheck] = useState<TeamWalletCheck | null>(null);
  // The Golden Hour (UTC 0–23) in which the HOLDERS share is waived (O4);
  // consulted only while holders > 0, NO_GOLD_HOUR is sent otherwise.
  const [goldHourUtc, setGoldHourUtc] = useState<number>(() => defaultGoldHourUtc());
  // Big Red's arming config (spec §1.3): Manual, or a USD market cap the
  // pipeline converts to pool reserves at the live rate; buyback 1–100%.
  const [bigRed, setBigRed] = useState<BigRedDraft>({ mode: "MANUAL", targetMcap: "", buybackBps: 5000 });
  // The optional opening buy, bundled into the create (t35u); "" = none.
  const [firstBuySol, setFirstBuySol] = useState("");
  /** The liquidity pair — a quoteAssets.ts registry key. The chain's own coin
   *  by default; a pair pick is permanent, so it is recorded on the launch
   *  (`quoteAssetKey`) and re-checked at submit. */
  const [quoteAssetKey, setQuoteAssetKey] = useState("solana:sol");
  /** Why the pair moved without the creator touching it (a holders share
   *  reset it to the native coin) — shown under the picker. */
  const [pairNotice, setPairNotice] = useState<string | null>(null);
  const [launchStep, setLaunchStep] = useState<LaunchPipelineStep | null>(null);
  const sigma = useSigma();
  // Warms the shared SOL/USD cache a Big Red TARGET_MCAP conversion reads
  // synchronously at submit (bigRedTargetLamportsForMcap); the value itself
  // is not shown here.
  useSolUsd();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A neutral, non-error line under the button ("Wallet connected — press
   *  Create again"). */
  const [notice, setNotice] = useState<string | null>(null);
  /** Set when a create LANDED but something after it did not (Big Red
   *  unarmed, metadata lost, campaign refused, profile not saved, collection
   *  left off chain). The page stops here and says so instead of navigating
   *  away as if everything worked (audit F034); the creator continues with
   *  the link. Also disables the button: the thing already exists. */
  const [created, setCreated] = useState<{ href: string; label: string; warnings: string[] } | null>(null);
  /** Set when a Solana coin's create CONFIRMED and its creator fees can be
   *  shared: the console shows the "Share your fees" step in place of the
   *  form before leaving. Skip and Continue both go on to `finishCreate`
   *  with the create's own warnings, so nothing the create reported is lost. */
  const [shareSetup, setShareSetup] = useState<{ mint: string; ticker: string; href: string; warnings: string[] } | null>(null);
  /** Set when a CLEAN create is navigating to its page. The submit stays off
   *  until the navigation commits: the collection path clears `busy` in its
   *  `finally`, so on a slow navigation the button came back to life over a
   *  thing that already exists, and a second press made a second row — and,
   *  on an EVM chain, opened a second contract-creation prompt. It is its
   *  own flag rather than `created` because `created` renders the "something
   *  to finish" card, and a clean create has nothing to finish. */
  const [navigating, setNavigating] = useState(false);
  useEffect(() => {
    // A page restored from the back/forward cache comes back with this still
    // set and nothing on screen to explain a dead button. Returning to the
    // form is a deliberate act, not a slow navigation, so it is released.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setNavigating(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  // The EVM collection deploy (Robinhood / Ethereum NFTs): the creator's
  // embedded wallet signs the contract creation the server's arguments
  // describe — see submitCollection.
  const evmNft = useEvmNftCollection();
  const [evmStep, setEvmStep] = useState<string | null>(null);

  /* Query-param prefill (2026-11-10): /create?tab=nfts&chain=ROBINHOOD opens
     the console on that tab with that chain picked — the token-creation
     success states link here ("Launch an NFT collection on Robinhood"). Read
     once on mount from window.location rather than useSearchParams, so the
     page needs no Suspense boundary. A chain the tab does not offer is
     ignored, never forced. */
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const tab = q.get("tab");
      const wantChain = q.get("chain")?.toUpperCase();
      const k: CreateKind | null =
        tab === "nfts" || tab === "coins" || tab === "presale" || tab === "hybrids" ? tab : null;
      if (k) setKind(k);
      const kk = k ?? "coins";
      if (wantChain && (CHAIN_ORDER as string[]).includes(wantChain) && CHAIN_AVAILABILITY[kk][wantChain as Chain]) {
        setChain(wantChain as Chain);
      }
    } catch {
      /* no prefill */
    }
  }, []);

  /** Server-reported deploy readiness, the SAME source CreateCollectionModal
   *  reads (GET /api/mint/chains → adapterReadiness()). It does not change
   *  which chains are offered — the founder's matrix decides that — it
   *  decides whether a chip carries an honest "not deployable yet" note.
   *
   *  ⚠️ FAIL CLOSED IS WRONG HERE, AND DELIBERATELY SO. The modal treats an
   *  unreachable endpoint as "no chain is available", because it gates a real
   *  on-chain deploy. This console's chain pick is a FORM GATE: it decides
   *  which economics to show. Blanking the picker because a readiness probe
   *  timed out would strand a creator who only wanted to read the terms. The
   *  note is additive; its absence hides nothing and claims nothing. */
  /** GET /api/launchpad/chains — availability AND per-chain fee copy for a
   *  TOKEN launch, from the one endpoint the Terminal composer already uses.
   *  Empty until it answers; the panel says it is reading rather than
   *  inventing a number to fill the gap. */
  const [launchChains, setLaunchChains] = useState<LaunchChainInfo[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/launchpad/chains");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { chains?: LaunchChainInfo[] };
        if (!cancelled && Array.isArray(data.chains)) setLaunchChains(data.chains);
      } catch {
        // The panel degrades to "reading…" rather than to a wrong number.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* Live availability, debounced. The endpoint is public and RATE-LIMITED, so
     a request per keystroke would get the creator throttled while they type —
     300ms after they stop is one request per handle they actually consider.
     `cancelled` drops a stale answer so a slow early reply cannot overwrite a
     fast later one. */
  useEffect(() => {
    const q = handle.trim();
    if (!q) {
      setHandleState({
        kind: "idle",
        message: "Optional — leave blank to keep your current handle. 3–20 characters, letters, numbers and underscores.",
      });
      return;
    }
    if (q.length < 3) {
      setHandleState({ kind: "bad", message: "At least 3 characters." });
      return;
    }
    setHandleState({ kind: "checking", message: "Checking…" });
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/check-handle?q=${encodeURIComponent(q)}`
        );
        if (cancelled) return;
        const data = (await res.json()) as {
          available?: boolean;
          reason?: string;
        };
        if (cancelled) return;
        setHandleState(
          data.available
            ? { kind: "ok", message: `@${q} is available.` }
            : {
                kind: "bad",
                // The route's OWN words. Its docblock certifies `reason` safe
                // to render raw and warns against classifying by text match —
                // that bug leaked a private admin note once already.
                message: data.reason ?? "That handle isn't available.",
              }
        );
      } catch {
        if (!cancelled) {
          setHandleState({
            kind: "idle",
            message: "Couldn't check that handle just now.",
          });
        }
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [handle]);

  const [deployNote, setDeployNote] = useState<Partial<Record<Chain, string>>>(
    {}
  );
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/mint/chains");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          chains?: {
            chain: Chain;
            capabilities?: { deploy?: boolean };
            reason?: string;
          }[];
        };
        if (cancelled || !Array.isArray(data.chains)) return;
        const next: Partial<Record<Chain, string>> = {};
        for (const row of data.chains) {
          if (row?.capabilities?.deploy === false && row.reason) {
            next[row.chain] = row.reason;
          }
        }
        setDeployNote(next);
      } catch {
        // Additive only — see above. No note is not a claim.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* Switching product resets the chain, and that is the point of the gate:
     the economics on screen must never belong to a different tab than the
     form under them. Solana stays legal on every tab, so NOT resetting would
     silently carry a Coins fee panel into NFTs. */
  function pickKind(next: CreateKind) {
    if (next === kind) return;
    setKind(next);
    setChain(start);
    setContract(null);
    setSplit({ dev: 0, team: 0, holders: 0 });
    setError(null);
  }

  /* A coin's split opens on the shape a legacy market pays — the whole leg
     to the dev, nothing to the team or holders — the one that needs no wallet
     and no hour. Re-derived when the chain changes because the leg does
     (50 → 70), so a split dragged on one chain never carries an invalid sum
     onto the other. The contract pick then CONSTRAINS it (ContractStep). */
  useEffect(() => {
    if (!chain || chain === "ETHEREUM" || (kind !== "coins" && kind !== "presale")) return;
    setSplit({ dev: creatorLegBps(chain), team: 0, holders: 0 });
    setContract(null);
    // A chain switch re-prices the market in the new chain's coin: a Solana
    // pair key means nothing to the Robinhood curve.
    setQuoteAssetKey(chain === "ROBINHOOD" ? "robinhood:native" : "solana:sol");
    setPairNotice(null);
  }, [chain, kind]);

  /* O6: a holders share cannot ride on a pair market (the holders vault is
     native-coin-denominated). The PAIR gives way, never the split (§3.7) — a
     holders share added after a pair was picked resets the pair to the
     chain's coin with a note, so a Gold Standard pick is never silently
     turned into a dev-only launch. Same rule as the Terminal composer. */
  useEffect(() => {
    if (!chain || chain === "ETHEREUM") return;
    const nativeKey = chain === "ROBINHOOD" ? "robinhood:native" : "solana:sol";
    if (split.holders === 0 || quoteAssetKey === nativeKey) return;
    const current = pairRowsFor(chain === "ROBINHOOD" ? "robinhood" : "solana").find((p) => p.key === quoteAssetKey);
    if (!current || availabilityForPair(current, { holdersShare: true }).selectable) return;
    setQuoteAssetKey(nativeKey);
    setPairNotice(`${current.symbol} was reset to the chain's coin: ${HOLDERS_ON_PAIR_SENTENCE}`);
  }, [chain, split.holders, quoteAssetKey]);

  /* The team wallet's live verdict — GET /api/launchpad/referral/check is the
     ONE implementation of the badge rule (D9), the same function the metadata
     route calls before persisting, so what this shows is what the server will
     do. Debounced; a transport failure is its own state, never a refusal. */
  useEffect(() => {
    const wallet = teamWallet.trim();
    if (!wallet || split.team === 0) {
      setTeamCheck(null);
      return;
    }
    // A malformed address is refused here in creator words; the route's own
    // 400 copy ("Pass ?wallet= …") is written for API callers (e2e sweep
    // 2026-11-17). The shape follows the picked chain: a 0x address is a
    // valid Robinhood wallet and must not be called "not a Solana wallet".
    if (!teamWalletShapeOk(chain, wallet)) {
      setTeamCheck({ wallet, status: "refused", message: teamWalletShapeCopy(chain) });
      return;
    }
    let alive = true;
    setTeamCheck({ wallet, status: "checking" });
    const timer = setTimeout(() => {
      fetch(`/api/launchpad/referral/check?wallet=${encodeURIComponent(wallet)}`, {
        cache: "no-store",
        credentials: "same-origin",
      })
        .then(async (r) => {
          const body = (await r.json().catch(() => null)) as {
            ok?: boolean;
            username?: string;
            message?: string;
          } | null;
          if (!alive) return;
          if (r.status === 400) {
            setTeamCheck({ wallet, status: "refused", message: teamWalletShapeCopy(chain) });
            return;
          }
          if (!r.ok || !body) {
            setTeamCheck({
              wallet,
              status: "error",
              message:
                (r.status === 401
                  ? "Sign in to check a team wallet."
                  : "Couldn't check that wallet. Try again in a moment."),
            });
            return;
          }
          setTeamCheck(
            body.ok
              ? { wallet, status: "ok", message: body.username ? `@${body.username}` : "Eligible." }
              : { wallet, status: "refused", message: body.message ?? "That wallet can't take the team share." }
          );
        })
        .catch(() => {
          if (alive) setTeamCheck({ wallet, status: "error", message: "Couldn't check that wallet. Try again in a moment." });
        });
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [teamWallet, split.team, chain]);

  /* The timer's range follows the marketing switch (founder 2026-11-08):
     0–24 h without an allocation, 24 h–21 d with one. Flipping the switch
     moves a value that fell outside the new range to its nearest bound. */
  useEffect(() => {
    const [lo, hi] = launchTimerRange(marketingOn);
    setLaunchHours((h) => Math.min(hi, Math.max(lo, h)));
  }, [marketingOn]);

  /* Robinhood COIN launches follow the server's verdict (GET
     /api/launchpad/chains, decided from NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM and
     the curve's pause flag): a chip that stays live while the feed reports it
     unavailable only fails a step later (e2e R1). Until the feed answers the
     matrix stands; the moment the address is set the chip lights on its own. */
  const robinhoodLaunchClosed =
    !practice && launchChains.find((c) => c.chain === "robinhood")?.available === false;
  const available: Record<Chain, boolean> =
    kind === "coins" && robinhoodLaunchClosed
      ? { ...CHAIN_AVAILABILITY[kind], ROBINHOOD: false }
      : CHAIN_AVAILABILITY[kind];
  const chainLine =
    kind === "coins" && robinhoodLaunchClosed
      ? COINS_ROBINHOOD_CLOSED_REASON
      : kind === "nfts"
        ? nftsChainLine(deployNote)
        : UNAVAILABLE_REASON[kind];
  // A Robinhood pick made before the feed answered "closed" falls back to the
  // default chain rather than holding a chip that is now greyed.
  useEffect(() => {
    if (kind === "coins" && robinhoodLaunchClosed && chain === "ROBINHOOD") setChain(start);
  }, [kind, robinhoodLaunchClosed, chain, start]);
  const locked = chain === null;

  /* ⚠️ THE DEPLOY NOTE IS ABOUT COLLECTIONS, SO IT ONLY APPLIES WHERE A
     COLLECTION IS BEING CREATED. /api/mint/chains reports the MINT adapter's
     readiness — a server RPC for the mpl-core read-back on Solana, a funded
     ERC-721 deployer on EVM.
     A bonding-curve coin touches none of that, and showing "Solana minting
     needs a creator-drop Bubblegum tree" on the Coins tab tells a creator
     something true about a subsystem their launch never reaches. Caught in
     review on 2026-10-13, when exactly that string appeared on the Solana
     chip under Coins. */
  // Hybrids are not collections either: the mint adapter's note ("Creating
  // collections on this chain isn't available yet") on a Hybrid chip read as
  // a second, contradicting verdict (e2e sweep 2026-11-17).
  const noteApplies = kind === "nfts";

  /* The Solana coin path is live from this page (2026-11-07). */
  const solanaCoin = kind === "coins" && chain === "SOLANA";
  // The metadata route's own limits (src/app/api/launchpad/metadata/route.ts):
  // name 2..32, ticker /^[A-Z0-9]{3,6}$/, description ≤ 400. Checked here so
  // the button does not light over a row the route will refuse.
  const coinFieldsOk =
    !solanaCoin ||
    (name.trim().length >= 2 &&
      name.trim().length <= 32 &&
      COIN_TICKER_REGEX.test(symbol.trim()) &&
      description.trim().length <= COIN_DESCRIPTION_MAX);
  const splitBalanced =
    !solanaCoin || split.dev + split.team + split.holders === creatorLegBps("SOLANA");
  const teamWalletOk = !solanaCoin || split.team === 0 || teamCheck?.status === "ok";
  const marketingOk = !solanaCoin || !marketingOn || hashtag.trim().length > 0;
  const firstBuyOk =
    !solanaCoin ||
    contract === "zerocap" ||
    firstBuySol.trim() === "" ||
    (Number.isFinite(Number(firstBuySol)) && Number(firstBuySol) >= 0);
  const bigRedOk =
    !solanaCoin ||
    contract !== "bigred" ||
    bigRed.mode === "MANUAL" ||
    (Number.isFinite(Number(bigRed.targetMcap)) && Number(bigRed.targetMcap) > 0);
  // ⚠️ THE CHAIN CAPS THE TIMER AT 24 HOURS TODAY (sigma_launchpad
  // MAX_LAUNCH_DELAY_SECONDS = 86_400, DelayTooLong; the metadata route
  // refuses launchTimerHours > 24 too). The marketing range above goes to 21
  // days by the founder's instruction; a value the program would refuse is
  // stopped HERE, before a grinded mint is claimed, never sent and failed.
  const timerOk = !solanaCoin || launchHours <= LAUNCH_TIMER_CHAIN_MAX_HOURS;
  // Gold Standard IS a holders share (+ the Golden Hour). Sliding holders
  // back to 0 after picking it launched a dev-only split with no Gold config,
  // permanently — the split has no setter (audit F036).
  const goldOk = !solanaCoin || contract !== "gold" || split.holders > 0;
  // The collection route's own schema: supply a positive integer, price a
  // finite non-negative USD figure (blank = free). An empty supply went out as
  // 0 and came back a bare INVALID_BODY (audit F149).
  // The ceilings mirror POST /api/collections' MAX_SUPPLY and MAX_AMOUNT
  // (not exported from a route file), so 200000 is refused here with a
  // reason instead of a bare INVALID_BODY (audit F149, wave 2).
  // The inputs keep exactly what was typed or pasted (a mask that stripped
  // "1.5" to "15" or "1e16" to "116" turned a typo into a different valid
  // number, e2e sweep 2026-11-17); the shape is checked here instead, and the
  // whole-number message below says what is wrong.
  const supplyNum = /^\d+$/.test(supply.trim()) ? Number(supply.trim()) : NaN;
  const priceNum =
    price.trim() === "" ? 0 : /^(\d+(\.\d*)?|\.\d+)$/.test(price.trim()) ? Number(price.trim()) : NaN;
  const nftFieldsOk =
    kind !== "nfts" ||
    (Number.isInteger(supplyNum) &&
      supplyNum >= 1 &&
      supplyNum <= NFT_MAX_SUPPLY &&
      Number.isFinite(priceNum) &&
      priceNum >= 0 &&
      priceNum <= NFT_MAX_PRICE_USD);
  // Only the Solana coin and the collection submits write the Sigma page
  // (saveSigmaPage); the Robinhood coin and pre-sale hand off to the
  // Terminal composer, which never sees these fields (wave 2 of F035).
  const savesPage = solanaCoin || (kind === "nfts" && chain === "SOLANA");
  // The @handle is OPTIONAL: leave it blank to keep your current one. A typed
  // handle must check out, because it is claimed on submit (audit F035).
  const handleOk = handle.trim() === "" || handleState.kind === "ok";

  // The links go to the metadata route, which refuses a malformed one — but
  // only AFTER the chain confirmed, leaving a live coin with no name, art or
  // links (e2e sweep 2026-11-17). Checked here on the route's own rule, plus
  // no spaces in an X handle, so the button stays off with a reason.
  const socialsCheck = socialLinkIssues(socials);
  const socialsOk = socialsCheck.website === null && socialsCheck.x === null;

  const fieldsReady =
    name.trim().length > 0 &&
    symbol.trim().length > 0 &&
    !!artUrl &&
    // The banner is a REQUIRED second slot, not a nicety: this is the
    // creator's page as much as the token's.
    !!bannerUrl &&
    handleOk &&
    coinFieldsOk &&
    splitBalanced &&
    teamWalletOk &&
    marketingOk &&
    firstBuyOk &&
    bigRedOk &&
    timerOk &&
    goldOk &&
    nftFieldsOk &&
    socialsOk;

  /* ⚠️ WHAT EACH TAB CAN ACTUALLY CREATE TODAY, AND WHY.

       NFTs         → POST /api/collections. Real, and the same endpoint the
                      three-step modal this replaced posted to.
       Coins/Solana → runFairLaunchPipeline, signed by the connected Sigma
                      wallet — the SAME wallet-signed pipeline the Terminal
                      composer runs (2026-11-07). Gold Standard, Big Red and
                      Zero Capital launch from here; Bagwork's door opens but
                      its create path has no builder (BAGWORK_NOT_WIRED).
       Coins/Robinhood, Pre-sale → still the Terminal composer (its EVM hook
                      and presale fields are not mirrored here yet).
       Hybrids      → the 404 contract is specified, not deployed, and the peg
                      has no data model. Nothing to post to.

     A button that looks live over a product that cannot be created is the
     worst thing this page could ship, so every path that cannot says so in
     place — next to the button, not buried in a panel. */
  const submitState: { enabled: boolean; reason?: string; href?: string } =
    kind === "nfts"
      ? chain === "SOLANA"
        ? { enabled: true }
        : (chain === "ROBINHOOD" || chain === "ETHEREUM") && !deployNote[chain]
          ? // EVM (2026-11-10): the creator's embedded wallet deploys
            // SigmaBasicNFT right after the row. Offered only while this
            // deployment reports it can deploy there (no note on the chip).
            { enabled: true }
          : {
              // Never a silent fallback: this used to drop the pick and save
              // a chainless SOL row as a success (audits F031/F039). The
              // reason is the chain's own deploy note — viewer copy from
              // GET /api/mint/chains — when there is one.
              enabled: false,
              reason:
                chain === null
                  ? "Pick a chain."
                  : (deployNote[chain] ?? "Collections can't be created on this chain yet. Pick Solana to create one now."),
            }
      : solanaCoin
        ? contract === null
          ? { enabled: false, reason: "Pick a contract." }
          : contract === "bagwork"
            ? { enabled: false, reason: BAGWORK_NOT_WIRED }
            : contract === "zerocap" && !isZerocapProgramConfiguredRaw()
              ? { enabled: false, reason: ZEROCAP_NOT_DEPLOYED_HERE }
              : { enabled: true }
      : kind === "presale" && chain === "ROBINHOOD"
        ? {
            // The Terminal composer refuses a Robinhood pre-sale ("presale
            // mode"), so handing the creator over would only fail at the end
            // of a second form (audit F146).
            enabled: false,
            reason: "Robinhood pre-sales aren't available yet — pick Solana for a pre-sale.",
          }
      : kind === "coins" || kind === "presale"
        ? {
            enabled: false,
            reason:
              kind === "presale"
                ? "A pre-sale signs on-chain with your connected wallet — that step still runs in the Terminal composer."
                : "A Robinhood launch signs with the EVM hook — that step still runs in the Terminal composer.",
            href:
              kind === "presale"
                ? "/launchpad?create=presale"
                : // The chain rides along so the composer opens on Robinhood,
                  // not on its Solana default (audit F150).
                  `/launchpad?create=coin${chain === "ROBINHOOD" ? "&chain=robinhood" : ""}`,
          }
        : {
            enabled: false,
            reason:
              "The 404 contract isn't deployed yet, so a hybrid can't be created from anywhere today.",
          };

  const canSubmit = !locked && fieldsReady && submitState.enabled && !busy && !created && !navigating;

  const submitLabel = useMemo(() => {
    if (kind === "coins") return "Create token";
    if (kind === "presale") return "Create pre-sale";
    if (kind === "nfts") return "Create collection";
    return "Create hybrid";
  }, [kind]);

  /** The ONE live create path. POST /api/collections writes the row and
   *  answers the chain leg to run right after it:
   *   - Solana, with a connected Sigma wallet: `onchain.status:
   *     "SIGNATURE_REQUIRED"` → createCollectionOnChain (mpl-core collection
   *     + the royalty program's initialize, one signature, verified and
   *     recorded by /confirm).
   *   - Robinhood Chain / Ethereum: the same status with `kind:
   *     "evm-deploy"` and the constructor arguments the SERVER computed →
   *     the embedded wallet signs the contract creation and /evm/confirm
   *     re-reads it from the chain.
   *  The chain is always sent. A deployment that cannot put a collection on
   *  the picked chain refuses the create (CHAIN_NOT_READY) rather than saving
   *  a chainless row as a success, and submitState says so before the press.
   *
   *  (2026-11-15: this said "Other chains stay DB-only rows: their mint paths
   *  are not built". That described the code before the EVM NFT mint; no
   *  path here saves a DB-only EVM row any more.)
   *
   *  (This used to say `chain` was deliberately not sent because every chain
   *  409'd — the Bubblegum-tree readiness story. Solana is mpl-core now.) */
  async function submitCollection() {
    // An EVM collection (Robinhood / Ethereum) is deployed by the creator's
    // embedded wallet from arguments the server computes; it needs no Solana
    // signer. submitState only lets one through when this deployment can
    // deploy it.
    const evmCollection = chain === "ROBINHOOD" || chain === "ETHEREUM";
    setError(null);
    setNotice(null);
    // A Solana collection is created on chain right after the row, signed by
    // the Sigma wallet — so with no signer yet, connect instead of silently
    // saving a DB-only row that reads LIVE and can never mint (audit F039).
    if (!evmCollection && !readWindowSigner()) {
      if (!sigma.ready) {
        try {
          await sigma.connect();
          setNotice("Wallet connected — press Create collection again.");
        } catch (err) {
          setError(words?.failed({ code: "NO_WALLET" }) ?? thrownErrorCopy(err, "Wallet connect failed — try again."));
        }
      } else {
        setNotice("Your Sigma wallet is still getting ready — press Create collection again in a moment.");
      }
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          symbol: symbol.trim(),
          // Optional fields go out ABSENT, never null — the route's zod schema
          // is `.optional()`, and a null here was INVALID_BODY for every
          // collection without a description or a price (2026-11-10).
          description: description.trim() || undefined,
          avatarUrl: artUrl,
          // The wide banner upload, not the square main graphic (fixed
          // 2026-11-09: every console-created collection page had shown the
          // avatar as its banner). fieldsReady requires both uploads.
          bannerUrl,
          glyph: "\u25c6",
          tier: null,
          // The royalty the slider collected — persisted now (it was the
          // one creation-time value the royalty program needs that the app
          // did not store), and checked by /confirm against what is signed.
          royaltyBps,
          // A Solana collection is created on chain right after the row,
          // signed by the connected Sigma wallet (checked above). An EVM
          // collection is sent with its chain too, ALWAYS: the route answers
          // an `evm-deploy` offer and the embedded wallet (named here; the
          // server checks it is theirs) signs the contract creation right
          // after the row. The chain is never dropped to save a chainless
          // row as a success (audits F031/F039) — a deployment that cannot
          // deploy it refuses, and submitState says so before the press.
          chain: evmCollection ? chain : "SOLANA",
          creatorAddress: evmCollection && evmNft.walletAddress ? evmNft.walletAddress : undefined,
          currency: "SOL",
          mintPrice: 0,
          // ALWAYS sent: blank means an explicit free mint. A missing USD
          // price is refused by the paid mint (NOT_USD_PRICED), never read
          // as free (audit F011).
          priceUsd: priceNum,
          supply: supplyNum,
          compressed: false,
          startsInMins: 0,
          durationMins: 7 * 24 * 60,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | {
            slug?: string;
            collectionId?: string;
            onchain?: {
              enabled: boolean;
              status: "SIGNATURE_REQUIRED" | "OFF";
              reason?: string;
              /** "evm-deploy" on a Robinhood/Ethereum row: the constructor
               *  arguments the server computed, for the creator to sign. */
              kind?: "evm-deploy";
              chainId?: number;
              args?: EvmDeployArgsWire;
              offerToken?: string | null;
            };
            error?: string;
            message?: string;
          }
        | null;
      if (!res.ok) {
        // The route's own words where it has them — a generic "failed" hides
        // the one thing the creator could act on.
        // Old: `data.message ?? data.error` — the bare code showed when no message.
        const refused = { code: data?.error, message: responseErrorCopy(data, "Couldn't create that.") };
        setError(words?.failed(refused) ?? refused.message);
        return;
      }
      // The BRAND page on purpose, not collectionHref's market page: a freshly
      // created collection is finished from here — the chain panel (deploy),
      // the render panel and the public-mint switch live on the brand page
      // and nowhere else, and the error below tells the creator to go there.
      const target = data?.slug ? collectionBrandHref(data.slug) : "/diamonds?tab=collections";
      // The chain leg: mpl-core collection + sigma-nft-royalty initialize,
      // one wallet signature, verified and recorded by /confirm. A failure
      // here leaves a saved, off-chain row the creator finishes from its
      // page (CollectionChainPanel) — so the error says where to go rather
      // than pretending nothing was created.
      const warnings: string[] = [];
      // The EVM chain leg: deploy SigmaBasicNFT from the embedded wallet with
      // the server's arguments, then /evm/confirm re-reads it. A failure
      // leaves a saved row the creator deploys from its page (the "Deploy"
      // retry in the collection's chain panel) — a warning, like the Solana
      // leg below, so the page stops and says so instead of navigating on.
      if (
        data?.onchain?.status === "SIGNATURE_REQUIRED" &&
        data.onchain.kind === "evm-deploy" &&
        data.onchain.args &&
        data.onchain.chainId &&
        data.collectionId
      ) {
        try {
          setEvmStep("Deploying…");
          await evmNft.deployCollection({
            collectionId: data.collectionId,
            chainId: data.onchain.chainId,
            args: data.onchain.args,
            offerToken: data.onchain.offerToken ?? null,
          });
        } catch (e) {
          warnings.push(
            words?.unfinished() ??
              ["Saved, but the deploy didn't land.", thrownErrorCopy(e, ""), "Finish it from the collection page."].filter(Boolean).join(" ")
          );
        } finally {
          setEvmStep(null);
        }
      } else if (data?.onchain?.status === "SIGNATURE_REQUIRED" && !data.onchain.kind && readWindowSigner() && data?.collectionId) {
        try {
          await createCollectionOnChain({ collectionId: data.collectionId, name: name.trim(), royaltyBps });
        } catch (e) {
          // The row exists either way — the button stays off (created) so a
          // second press cannot make a duplicate.
          warnings.push(
            words?.unfinished() ??
              ["Saved, but the on-chain step didn't land.", thrownErrorCopy(e, ""), "Finish it from the collection page."].filter(Boolean).join(" ")
          );
        }
      } else if (evmCollection && data?.onchain?.status === "OFF") {
        // An EVM row whose deploy offer could not be prepared (the price feed
        // dropped between the route's check and its offer). The route's
        // reason is already one whole sentence that says where to deploy it,
        // so it is shown as it is — the Solana wording below wrapped it in a
        // second "Saved, but…" and ended on "once minting is available",
        // which is wrong here: the creator can deploy from the page now.
        warnings.push(words?.unfinished() ?? (data.onchain.reason?.trim() || "Saved, but the deploy couldn't be prepared just now. Deploy it from the collection page."));
      } else if (data?.onchain?.status === "OFF") {
        // The route saved the row but could not put it on chain here (no
        // Solana RPC on this deployment). Not a success to navigate past.
        warnings.push(
          words?.unfinished() ??
            `Saved, but not on chain yet${data.onchain.reason ? `: ${data.onchain.reason}` : "."} Finish it from the collection page once minting is available.`
        );
      }
      const pageWarning = await saveSigmaPage();
      if (pageWarning) warnings.push(pageWarning);
      finishCreate(target, "Go to your collection", warnings);
    } catch {
      setError(words?.failed({ code: "NETWORK" }) ?? "Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  }

  /** The "Your Sigma page" half of the form, saved after a create lands
   *  (audit F035): the handle (when one was typed and checked), the bio, and
   *  the two graphics — the main graphic is the profile picture and the
   *  banner the page banner, as the form says. Returns a warning to show, or
   *  null. TikTok and Instagram have no column yet and are not sent. */
  async function saveSigmaPage(): Promise<string | null> {
    if (!extras) return null;
    const patch: Record<string, string> = {};
    const h = handle.trim();
    if (h && handleState.kind === "ok") patch.username = h;
    if (bio.trim()) patch.bio = bio.trim();
    if (artUrl) patch.avatarUrl = artUrl;
    if (bannerUrl) patch.bannerUrl = bannerUrl;
    if (Object.keys(patch).length === 0) return null;
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok) return null;
      const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      return `Your Sigma page wasn't updated (${responseErrorCopy(data, "the profile save was refused")}). Set it from your profile settings.`;
    } catch {
      return "Your Sigma page wasn't updated — set it from your profile settings.";
    }
  }

  /** Navigate on a clean create; otherwise stop on the warnings (audit F034). */
  function finishCreate(href: string, label: string, warnings: string[]) {
    if (warnings.length === 0) {
      // Latched BEFORE the navigation starts and never cleared here: the page
      // is leaving, and until it has, the thing must not be creatable twice.
      setNavigating(true);
      window.location.href = href;
      return;
    }
    setCreated({ href, label, warnings });
  }

  /** THE SOLANA COIN PATH — the Terminal composer's submit, basic.
   *
   *  One dispatch (runFairLaunchPipeline): the split rule runs here first so
   *  the refusal is the chain's, then the pipeline claims a grinded mint,
   *  signs create_launch_split_v3 (+ the bundled buy) or create_launch_zerocap
   *  by `contractPick`, arms Big Red in a second transaction when picked, and
   *  writes the metadata row. The graphics were uploaded as they were dropped
   *  (ImageDropzone → /api/upload/*), so they ride as URLs. On success the
   *  page goes to the coin's community page — the same place the Terminal
   *  links a launch to. Bagwork never reaches this function (submitState).
   *
   *  `openingBuySol` is the opening buy where it was asked for outside this
   *  form (the phone's launch drawer); without it the form's own field is.
   *  `listMode` is who can join a pre-launch: the phone asks it here. */
  async function submitCoin(openingBuySol?: string, listMode: "OPEN" | "WHITELIST" = "OPEN") {
    if (!solanaCoin || contract === null || contract === "bagwork") return;
    setError(null);
    setNotice(null);
    if (!sigma.ready) {
      try {
        await sigma.connect();
        // The hook's `ready` lands on the next render, not in this closure,
        // so say what to do next instead of returning in silence (F151).
        setNotice("Wallet connected — press Create token again.");
      } catch (err) {
        // Old: `Wallet connect failed: ${raw}` — the wallet's raw text.
        setError(words?.failed({ code: "NO_WALLET" }) ?? thrownErrorCopy(err, "Wallet connect failed — try again."));
      }
      return;
    }
    if (contract === "gold" && split.holders === 0) {
      setError("Gold Standard needs a holders share above 0.");
      return;
    }
    const splitInput: LaunchSplitInput = { teamBps: split.team, devBps: split.dev, holdersBps: split.holders };
    const team = split.team > 0 ? teamWallet.trim() : null;
    const hourUtc = split.holders > 0 ? goldHourUtc : NO_GOLD_HOUR;
    const win = MARKETING_WINDOWS[mktWindow] ?? MARKETING_WINDOWS[2];
    // Open mode: anyone tagging the grind hashtag farms the allocation. The
    // Whitelist and Founder-curated modes stay the Terminal composer's here;
    // the phone's page offers the first two.
    const marketing: MarketingInput | null = marketingOn
      ? { bps: mktPct * 100, windowSeconds: win.hours * 3600, mode: listMode, hashtag: hashtag.trim(), slices: null }
      : null;
    // The pair must be one the program can hold. The picker greys what it
    // cannot, but `disabled` is a DOM affordance, not a gate — ask the same
    // derivation again here, with the same context (a holders share).
    const pickedPair = pairRowsFor("solana").find((p) => p.key === quoteAssetKey);
    if (!pickedPair) {
      setError(words?.failed({ code: "PAIR_NOT_SUPPORTED" }) ?? `Unknown quote asset "${quoteAssetKey}". Pick a pair to continue.`);
      return;
    }
    const pairAvail = availabilityForPair(pickedPair, { holdersShare: split.holders > 0 });
    if (!pairAvail.selectable) {
      setError(
        words?.failed({ code: "PAIR_NOT_SUPPORTED" }) ??
          `${pickedPair.symbol} can't be the pair: ${pairAvail.reasons.map((r) => r.replace(/\.\s*$/, "")).join("; ")}.`
      );
      return;
    }
    const refusal = validateLaunchSplit({
      chain: "solana",
      split: splitInput,
      teamWallet: team,
      creatorWallet: sigma.walletAddress,
      hourUtc,
      pairMarket: isPairMarket(quoteAssetKey),
      presaleFixed: false,
      marketing,
    });
    if (refusal) {
      setError(words?.failed(refusal) ?? refusal.message);
      return;
    }
    // The contract pick, for ROUTING: the pipeline sends create_launch_zerocap
    // for "zerocap" (and forces the opening buy to 0 — the grant is the
    // stake), the split create otherwise; Big Red is `bigRed`'s presence.
    const contractPick: LaunchContractPick = contract;
    const bigRedConfig =
      contract === "bigred"
        ? {
            mode: bigRed.mode,
            targetMcapUsd: bigRed.mode === "TARGET_MCAP" ? Number(bigRed.targetMcap) : null,
            buybackBps: bigRed.buybackBps,
          }
        : undefined;
    const opening = (openingBuySol ?? firstBuySol).trim();
    const buy = contract === "zerocap" || opening === "" ? 0 : Number(opening);

    setBusy(true);
    setLaunchStep(null);
    try {
      const result = await runFairLaunchPipeline(
        {
          name: name.trim(),
          ticker: symbol.trim().toUpperCase(),
          tagline: taglineFrom(description, name),
          description: description.trim(),
          image: null,
          banner: null,
          imageUrl: artUrl,
          bannerUrl,
          socials: {
            twitter: socialUrl("x", socials.x),
            website: socialUrl("web", socials.website),
          },
          firstBuySol: buy,
          kind: "FAIR_LAUNCH",
          degenMode: false,
          // `pairUsdc` is a legacy column, DERIVED from the real pick (never a
          // creator-toggled claim — docs/custom-pairs.md §3).
          features: { tokenizedAgent: false, pairUsdc: quoteAssetKey === "solana:usdc", whitelistBondingCurve: false },
          split: splitInput,
          teamWallet: team,
          hourUtc,
          marketing,
          bigRed: bigRedConfig,
          contractPick,
          chatEnabled: true,
          gated: false,
          launchTimerHours: launchHours > 0 ? launchHours : undefined,
          quoteAssetKey,
        },
        sigma,
        setLaunchStep
      );
      // The pipeline REPORTS these rather than throwing — the coin exists
      // either way — so read them before leaving (audit F034). Same words as
      // the Terminal composer's success box.
      const warnings: string[] = [];
      if (result.metadataFailed) {
        warnings.push(
          words?.unsaved(result.mint) ??
            `Your coin is on chain and its transaction confirmed — but its name, art and links didn't save. Don't re-create it; the coin exists. Send this mint to support to have the details attached: ${result.mint}`
        );
      }
      if (result.bigRed && "error" in result.bigRed) {
        warnings.push(
          words?.bigRedOff() ??
            `Your coin is live, but Big Red wasn't configured on chain${result.bigRed.code ? ` (${result.bigRed.code})` : ""}: ${result.bigRed.error} You can arm it from your dashboard — nothing accrues to the vault until then.`
        );
      }
      if (marketing && result.marketing && result.marketing.registered === false) {
        warnings.push(
          words?.listOff() ??
            `Pre-launch marketing was not registered${result.marketing.reason ? ` (${result.marketing.reason})` : ""}.`
        );
      }
      const pageWarning = await saveSigmaPage();
      if (pageWarning) warnings.push(pageWarning);
      // Fee sharing takes the whole creator fee in SOL: Big Red (which
      // redirects the dev share) and a pair market (paid in the pair asset)
      // cannot be handed over, so those launches leave as they always did.
      // …and only where the fee sharing program is configured for this
      // cluster: without its id the step could only say "not deployed", so it
      // does not appear at all and the launch leaves as it always did.
      const shareable = extras && contract !== "bigred" && !isPairMarket(quoteAssetKey) && isFeeSharingProgramConfiguredRaw();
      if (warnings.length > 0 || shareable) {
        setBusy(false);
        setLaunchStep(null);
      }
      if (shareable) {
        setShareSetup({ mint: result.mint, ticker: symbol.trim().toUpperCase(), href: `/c/${result.mint}`, warnings });
        return;
      }
      finishCreate(`/c/${result.mint}`, "Go to your coin", warnings);
    } catch (e) {
      setError(
        words
          ? words.failed(e)
          : e instanceof PipelineError
            ? `${e.message}${e.signature ? ` (tx ${e.signature})` : ""}`
            : e instanceof Error
              ? e.message
              : "The launch failed."
      );
      setBusy(false);
      setLaunchStep(null);
    }
  }

  return {
    kind, chain, setChain, pickKind, available, chainLine, locked, noteApplies, robinhoodLaunchClosed, launchChains, deployNote,
    name, setName, symbol, setSymbol, description, setDescription, artUrl, setArtUrl, bannerUrl, setBannerUrl,
    supply, setSupply, price, setPrice, supplyNum, priceNum, artwork, setArtwork, royaltyBps, setRoyaltyBps,
    contract, setContract, split, setSplit, teamWallet, setTeamWallet, teamCheck, goldHourUtc, setGoldHourUtc, bigRed, setBigRed,
    firstBuySol, setFirstBuySol, quoteAssetKey, setQuoteAssetKey, pairNotice, setPairNotice,
    marketingOn, setMarketingOn, mktPct, setMktPct, mktWindow, setMktWindow, hashtag, setHashtag,
    wlSpots, setWlSpots, wlCurated, setWlCurated, psDeadline, setPsDeadline, psAck, setPsAck,
    handle, setHandle, handleState, bio, setBio, socials, setSocials, socialsCheck, launchHours, setLaunchHours,
    solanaCoin, savesPage, coinFieldsOk, splitBalanced, teamWalletOk, marketingOk, firstBuyOk, bigRedOk, timerOk, goldOk, nftFieldsOk, handleOk, socialsOk, fieldsReady,
    submitState, canSubmit, submitLabel, submitCoin, submitCollection, finishCreate,
    sigma, busy, launchStep, evmStep, error, setError, notice, setNotice, created, shareSetup, setShareSetup, navigating,
  };
}

export type CreateConsoleState = ReturnType<typeof useCreateConsole>;

export function CreateConsole({
  /** Standalone harnesses (/create-preview) mount this with no shell around
   *  it. The console owns its own column either way; this only suppresses the
   *  page ground so the harness can paint its own. */
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const {
    kind, chain, setChain, pickKind, available, chainLine, locked, noteApplies, robinhoodLaunchClosed, launchChains, deployNote,
    name, setName, symbol, setSymbol, description, setDescription, artUrl, setArtUrl, bannerUrl, setBannerUrl,
    supply, setSupply, price, setPrice, artwork, setArtwork, royaltyBps, setRoyaltyBps,
    contract, setContract, split, setSplit, teamWallet, setTeamWallet, teamCheck, goldHourUtc, setGoldHourUtc, bigRed, setBigRed,
    firstBuySol, setFirstBuySol, quoteAssetKey, setQuoteAssetKey, pairNotice, setPairNotice,
    marketingOn, setMarketingOn, mktPct, setMktPct, mktWindow, setMktWindow, hashtag, setHashtag,
    wlSpots, setWlSpots, wlCurated, setWlCurated, psDeadline, setPsDeadline, psAck, setPsAck,
    handle, setHandle, handleState, bio, setBio, socials, setSocials, launchHours, setLaunchHours,
    solanaCoin, savesPage, coinFieldsOk, splitBalanced, teamWalletOk, marketingOk, firstBuyOk, bigRedOk, timerOk, goldOk, nftFieldsOk, handleOk, socialsOk, fieldsReady,
    submitState, canSubmit, submitLabel, submitCoin, submitCollection, finishCreate,
    busy, launchStep, evmStep, error, notice, created, shareSetup, setShareSetup,
  } = useCreateConsole();

  // The post-launch step. Rendered INSIDE the same root as the form — /create
  // is a fixed pane, so this root is the only scroll region there is.
  if (shareSetup) {
    const leaveShareSetup = () => {
      finishCreate(shareSetup.href, "Go to your coin", shareSetup.warnings);
      // With warnings the console stays and shows them; without, the page is
      // already navigating and the step stays up rather than flash the form.
      if (shareSetup.warnings.length > 0) setShareSetup(null);
    };
    return (
      <div className={cn(embedded ? "" : "-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto")}>
        <div className="mx-auto max-w-[920px]">
          <FeeShareSetup
            mint={shareSetup.mint}
            ticker={shareSetup.ticker}
            intro="Your coin is live on chain."
            onSkip={leaveShareSetup}
            onDone={leaveShareSetup}
            doneLabel="Go to your coin"
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        // `-mx-4 px-4` cancels <main>'s px-4 so the ground reaches the column
        // edges, the same way the merged Dashboard does it. /create is a
        // FIXED-PANE route (dock/constants.ts): at lg+ <main> never scrolls,
        // so this root is the scroll region — the shell bar and the nav stay
        // put and only the console moves. Below lg the page flows as before.
        embedded
          ? ""
          : "-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto"
      )}
    >
      <div className="mx-auto max-w-[920px]">
        {/* ── Header ── */}
        <div className="mb-4">
          <h1 className="text-[22px] font-black tracking-[0.04em] text-white">
            Create
          </h1>
          <p className="mt-1 text-[14px] text-[#8a938a]">
            Pick what you&rsquo;re launching, then the chain it launches on.
          </p>
        </div>

        {/* ── Tabs ── */}
        <div
          role="tablist"
          aria-label="What to create"
          // max-w-full is what makes overflow-x-auto bite on an inline-flex
          // box — without it the strip grows and pushes the page sideways.
          className="mb-4 inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-[#232723] bg-[#151815] p-1"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = t.key === kind;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => pickKind(t.key)}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  active
                    ? "bg-[#1e221e] text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                    : "text-[#8a938a] hover:-translate-y-0.5 hover:text-white"
                )}
              >
                <Icon size={15} />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* ── Chain picker ───────────────────────────────────────────────
            Above the form, and the only gate in front of it. */}
        <div className="mb-4 rounded-2xl border border-[#232723] bg-[#151815] p-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#8a938a]">
              Chain
            </span>
            {locked ? (
              <span className="text-[12.5px] text-[#6f776f]">
                Pick one to unlock the form
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            {CHAIN_ORDER.map((c) => {
              const offered = available[c];
              const selected = chain === c;
              const note = deployNote[c];
              return (
                <button
                  key={c}
                  type="button"
                  disabled={!offered}
                  aria-pressed={selected}
                  title={
                    !offered
                      ? c === "ROBINHOOD" && kind === "coins" && robinhoodLaunchClosed
                        ? "Robinhood launches aren't open yet."
                        : chainLine
                      : noteApplies
                        ? note || undefined
                        : undefined
                  }
                  onClick={() => setChain(c)}
                  className={cn(
                    "inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-[14px] font-bold transition-all duration-150 ease-out",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                    // Selected reads CHARCOAL, exactly like the active tab
                    // above it (founder 2026-10-13: "drop the green glow and
                    // border on the selected chain chip. Match the top tab
                    // style"). The green accent was doing two jobs on one
                    // screen — tab selection and chain selection — in two
                    // different visual languages.
                    !offered
                      ? "cursor-not-allowed border-[#232723] bg-[#151815] text-[#4e554e]"
                      : selected
                        ? "border-[#2b302b] bg-[#1e221e] text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                        : "border-[#232723] bg-[#151815] text-[#8a938a] hover:-translate-y-0.5 hover:text-white"
                  )}
                >
                  {/* The chain's logo, then its name. No selection dot
                      (founder 2026-11-08: "a status indicator that doesn't
                      belong in the create flow") — the chip's tone and
                      aria-pressed carry the selection, as on the tab strip.
                      A greyed chip dims the logo with the rest of it. */}
                  <span className={cn("inline-flex", !offered && "opacity-40")}>
                    <ChainChipLogo chain={c} />
                  </span>
                  {CHAIN_LABEL[c]}
                </button>
              );
            })}
          </div>

          {/* The greyed chip explains itself in place rather than on hover
              alone — a tooltip is not available to a touch viewer. */}
          {chainLine ? (
            <p className="mt-2.5 text-[12.5px] text-[#6f776f]">
              {chainLine}
            </p>
          ) : null}
        </div>

        {/* ── The form ───────────────────────────────────────────────────
            DIMMED, NOT HIDDEN, AND NOT EMPTY (founder: "visible but inactive,
            reduced opacity, not blank"). A creator can read exactly what the
            launch will ask of them before committing to a chain.

            `fieldset disabled` is doing the real work, not the opacity: it
            takes every control inside out of the tab order and announces them
            as disabled. Opacity alone would leave a keyboard viewer typing
            into a form they cannot submit. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSubmit) return;
            if (kind === "nfts") void submitCollection();
            else if (solanaCoin) void submitCoin();
          }}
        >
        <fieldset
          disabled={locked}
          aria-busy={locked}
          className={cn(
            // min-w-0: a <fieldset> defaults to min-inline-size: min-content,
            // which held the form at 435 px inside a 358 px column at 390.
            "min-w-0 rounded-2xl border border-[#232723] bg-[#151815] p-3.5 transition-opacity duration-200",
            locked ? "opacity-45" : "opacity-100"
          )}
        >
          <legend className="sr-only">
            {locked ? "Pick a chain to activate this form" : submitLabel}
          </legend>

          {/* ── Shared fields ── */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Name" htmlFor="create-name">
              <input
                id="create-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={48}
                placeholder={
                  kind === "nfts" ? "Pump Collective S1" : "Goat Season"
                }
                className={INPUT}
              />
            </Field>

            <Field
              label={kind === "coins" ? "Ticker" : "Symbol"}
              htmlFor="create-symbol"
            >
              <input
                id="create-symbol"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                maxLength={10}
                placeholder={kind === "nfts" ? "PUMPS" : "GOAT"}
                className={cn(INPUT, "uppercase")}
              />
            </Field>
          </div>

          {/* Two graphic slots, the @handle and the bio — the creator's Sigma
              page, set up alongside the launch. Uploads go to the generic
              authenticated image endpoint the collection and bounty composers
              already post to; a second near-identical route would be one more
              thing to keep in step for no gain. */}
          <AccountSetup
            artUrl={artUrl}
            setArtUrl={setArtUrl}
            bannerUrl={bannerUrl}
            setBannerUrl={setBannerUrl}
            handle={handle}
            setHandle={setHandle}
            bio={bio}
            setBio={setBio}
            socials={socials}
            setSocials={setSocials}
            handleState={handleState}
            savesPage={savesPage}
          />

          {/* The grind hashtag now lives INSIDE "How the grind is scored"
              (GrindScoring) — the one section that needs it — and that
              section shows only where a grind exists: with the marketing
              switch on, or on the NFT / pre-sale whitelist grinds. */}

          <div className="mt-3.5">
            <Field label="Description" htmlFor="create-desc">
              <textarea
                id="create-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                // The launchpad's metadata row holds 400 characters; a
                // collection's description is not so bounded.
                maxLength={kind === "coins" || kind === "presale" ? COIN_DESCRIPTION_MAX : 2000}
                rows={3}
                placeholder="What is it, and why should anyone hold it?"
                className={cn(INPUT, "resize-y leading-snug")}
              />
            </Field>
          </div>

          {/* ── Per-tab fields ──────────────────────────────────────────
              A bonding-curve coin has no supply or mint price to set — the
              curve decides both. A 404 has no supply input EITHER, for a
              different reason (the contract fixes it). Only a collection
              actually asks for both. */}
          {kind === "nfts" ? (
            <>
              <NftFields
                chain={chain}
                supply={supply}
                setSupply={setSupply}
                price={price}
                setPrice={setPrice}
                artwork={artwork}
                setArtwork={setArtwork}
                royaltyBps={royaltyBps}
                setRoyaltyBps={setRoyaltyBps}
              />
              <WhitelistFields
                spots={wlSpots}
                setSpots={setWlSpots}
                curated={wlCurated}
                setCurated={setWlCurated}
                hashtag={hashtag.trim()}
              />
              <GrindScoring hashtag={hashtag} setHashtag={setHashtag} placeholder={symbol.trim() || "PUMPS"} />
              <NftNotYet />
            </>
          ) : null}

          {/* ── Coins: the chain is only the first step ──
              After it the creator picks one of three contracts, and Gold's
              split sliders are the only thing that then depends on the chain
              (the leg they sum to is 50 bps on Solana, 70 on Robinhood). */}
          {(kind === "coins" || kind === "presale") && chain && chain !== "ETHEREUM" ? (
            <>
              <ContractStep
                kind={kind}
                chain={chain}
                picked={contract}
                setPicked={setContract}
                split={split}
                setSplit={setSplit}
                teamWallet={teamWallet}
                setTeamWallet={setTeamWallet}
                teamCheck={teamCheck}
                goldHourUtc={goldHourUtc}
                setGoldHourUtc={setGoldHourUtc}
                bigRed={bigRed}
                setBigRed={setBigRed}
                firstBuySol={firstBuySol}
                setFirstBuySol={setFirstBuySol}
                marketingBps={marketingOn ? mktPct * 100 : 0}
                quoteAssetKey={quoteAssetKey}
                setQuoteAssetKey={(key) => {
                  setQuoteAssetKey(key);
                  setPairNotice(null);
                }}
                pairNotice={pairNotice}
              />
              {/* A Solana contract: under Robinhood it isn't offered. */}
              {chain === "SOLANA" ? (
                <MarketingBoltOn
                  on={marketingOn}
                  setOn={setMarketingOn}
                  pct={mktPct}
                  setPct={setMktPct}
                  windowIdx={mktWindow}
                  setWindowIdx={setMktWindow}
                  ticker={hashtag}
                  setHashtag={setHashtag}
                  hashtagPlaceholder={symbol.trim() || "PEPE"}
                />
              ) : null}
              {marketingOn && chain === "SOLANA" ? <GrindScoring hashtag={hashtag} /> : null}
            </>
          ) : null}

          {kind === "presale" ? (
            <>
              <PresaleFields
                deadlineDays={psDeadline}
                setDeadlineDays={setPsDeadline}
                ack={psAck}
                setAck={setPsAck}
              />
              {/* The SAME hybrid whitelist the NFT tab uses — pre-sale spots
                  grind exactly like collection spots (founder 2026-10-13).
                  Unconditional now: it used to hang off the legacy
                  whitelist-only bonding-curve toggle, which is retired. */}
              <WhitelistFields
                spots={wlSpots}
                setSpots={setWlSpots}
                curated={wlCurated}
                setCurated={setWlCurated}
                hashtag={hashtag.trim()}
              />
              <GrindScoring hashtag={hashtag} setHashtag={setHashtag} placeholder={symbol.trim() || "PEPE"} />
            </>
          ) : null}

          {kind === "hybrids" ? (
            <>
              <HybridFields />
              <MarketingBoltOn
                on={marketingOn}
                setOn={setMarketingOn}
                pct={mktPct}
                setPct={setMktPct}
                windowIdx={mktWindow}
                setWindowIdx={setMktWindow}
                ticker={hashtag}
                setHashtag={setHashtag}
                hashtagPlaceholder={symbol.trim() || "PEPE"}
              />
              {marketingOn ? <GrindScoring hashtag={hashtag} /> : null}
            </>
          ) : null}

          {/* Every launch gets a timer, pre-launch marketing or not; its
              range follows the marketing switch. */}
          {kind !== "nfts" ? (
            <LaunchTimer hours={launchHours} setHours={setLaunchHours} marketingOn={marketingOn} />
          ) : null}

          {/* ── Mechanics and fees for the picked chain ── */}
          <div className="mt-4">
            <MechanicsPanel
              kind={kind}
              chain={chain}
              royaltyBps={royaltyBps}
              launchInfo={
                chain === "SOLANA"
                  ? launchChains.find((c) => c.chain === "solana") ?? null
                  : chain === "ROBINHOOD"
                    ? launchChains.find((c) => c.chain === "robinhood") ?? null
                    : null
              }
            />
          </div>

          {/* ── Submit. No confirmation screen, by instruction. ── */}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={!canSubmit}
              className={cn(
                "inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-[14px] font-extrabold tracking-tight transition-all duration-150 ease-out will-change-transform",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                canSubmit
                  ? "bg-green-500 text-black hover:-translate-y-0.5 hover:bg-green-400 active:translate-y-0 active:scale-[0.97]"
                  : "cursor-not-allowed bg-[#1e221e] text-[#5c635c]"
              )}
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              {busy && launchStep ? describeStep(launchStep) : submitLabel}
            </button>
            {/* Why the button is off, in priority order: a product that
                cannot be created at all outranks a field that is not filled
                in — telling someone to fill in a form that cannot submit is
                the more useless of the two messages. */}
            {!locked && !submitState.enabled ? (
              <span className="text-[12.5px] leading-snug text-[#6f776f]">
                {submitState.reason}
                {submitState.href ? (
                  <>
                    {" "}
                    <a
                      href={submitState.href}
                      className="font-bold text-green-400 underline-offset-2 hover:underline"
                    >
                      Launch on the Terminal →
                    </a>
                  </>
                ) : null}
              </span>
            ) : !locked && !fieldsReady ? (
              <span className="text-[12.5px] text-[#6f776f]">
                {solanaCoin && !coinFieldsOk
                  ? "Name 2–32 characters, ticker 3–6 letters or digits, description up to 400 characters."
                  : solanaCoin && !splitBalanced
                    ? "The three fee sliders must add up to your whole leg."
                    : solanaCoin && !teamWalletOk
                      ? "A team share needs an eligible team wallet."
                      : solanaCoin && !marketingOk
                        ? "Pre-launch marketing needs the grind hashtag above."
                        : solanaCoin && !bigRedOk
                          ? "Enter Big Red's target market cap, or switch it to Manual."
                          : solanaCoin && !firstBuyOk
                            ? "The opening buy must be a SOL amount, or left empty."
                            : solanaCoin && !timerOk
                              ? `A launch timer can be up to ${LAUNCH_TIMER_CHAIN_MAX_HOURS} hours. Bring it down to launch.`
                              : solanaCoin && !goldOk
                                ? "Gold Standard needs a holders share above 0."
                                : !nftFieldsOk
                                  ? `Supply must be a whole number from 1 to ${NFT_MAX_SUPPLY.toLocaleString()}, and the price a dollar amount (blank for free).`
                                  : !handleOk
                                    ? "Pick an available @handle, or leave it blank to keep your current one."
                                    : !socialsOk
                                      ? "Fix the link under Socials, or leave it empty."
                                    : `Name, ${kind === "coins" ? "ticker" : "symbol"} and both graphics are required.`}
              </span>
            ) : null}
          </div>

          {evmStep && !error ? (
            <p className="mt-2.5 text-[12.5px] leading-snug text-[#8a938a]" aria-live="polite">
              {evmStep}
            </p>
          ) : null}
          {error ? (
            <p
              role="alert"
              className="mt-2.5 flex items-start gap-1.5 text-[12.5px] leading-snug text-rose-300"
            >
              <AlertTriangle size={12} className="mt-px shrink-0" />
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="mt-2.5 text-[12.5px] leading-snug text-[#8a938a]">
              {notice}
            </p>
          ) : null}
          {created ? (
            <div role="alert" className="mt-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-3">
              <p className="text-[12.5px] font-extrabold text-amber-100">Created — with something to finish.</p>
              <ul className="mt-1.5 space-y-1.5">
                {created.warnings.map((w) => (
                  <li key={w} className="flex items-start gap-1.5 text-[12px] leading-snug text-amber-200">
                    <AlertTriangle size={12} className="mt-px shrink-0" />
                    {w}
                  </li>
                ))}
              </ul>
              <a
                href={created.href}
                className="mt-2.5 inline-flex font-bold text-green-400 underline-offset-2 hover:underline"
              >
                {created.label} →
              </a>
            </div>
          ) : null}
        </fieldset>
        </form>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   MECHANICS PANEL
   ══════════════════════════════════════════════════════════════════════ */

/** What the picked chain actually does to this product — the founder's
 *  "differences are mechanics and fee structure by chain, which should be
 *  visible in the form once unlocked".
 *
 *  Before a chain is picked it states what it will show rather than going
 *  blank, so the dimmed form still reads as a complete page. */
function MechanicsPanel({
  kind,
  chain,
  launchInfo,
  royaltyBps,
}: {
  kind: CreateKind;
  chain: Chain | null;
  launchInfo: LaunchChainInfo | null;
  royaltyBps: number;
}) {
  if (!chain) {
    return (
      <div className="rounded-xl border border-dashed border-[#2b302b] bg-[#131613] p-3.5">
        <p className="text-[13px] text-[#6f776f]">
          Mechanics and the fee split for the chain you pick appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#232723] bg-[#131613] p-3.5">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="h-2 w-2 shrink-0 rounded-full bg-green-400" />
        <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#8a938a]">
          {CHAIN_LABEL[chain]} · mechanics &amp; fees
        </span>
      </div>

      {kind === "coins" || kind === "presale" ? (
        <CoinMechanics chain={chain} info={launchInfo} />
      ) : null}
      {kind === "nfts" ? (
        <NftMechanics chain={chain} royaltyBps={royaltyBps} />
      ) : null}
      {kind === "hybrids" ? <HybridMechanics chain={chain} info={launchInfo} /> : null}
    </div>
  );
}

/** Coins: the per-chain figures AS THE SERVER REPORTS THEM.
 *
 *  Presented as three legs — creator / liquidity / Sigma — rather than four,
 *  because that is how the house model is written down everywhere else: the
 *  referral is not a fourth recipient, it is a slice carved out of one of the
 *  other legs, and which leg differs by chain. `platformFeeLabelFor` already
 *  encodes that: on Solana the referral is dormant and folds into Sigma
 *  (50 + 10 = 0.60%); on Robinhood it is paid live and does not. */
function CoinMechanics({
  chain,
  info,
}: {
  chain: Chain;
  info: LaunchChainInfo | null;
}) {
  if (chain === "ETHEREUM") return null;
  if (!info) {
    return (
      <p className="text-[13px] text-[#6f776f]">
        Reading {CHAIN_LABEL[chain]}&rsquo;s fee schedule…
      </p>
    );
  }
  const rows: { label: string; value: string; note?: string }[] = [
    {
      label: "Creator fee",
      value: info.fees.creator,
      note:
        chain === "ROBINHOOD"
          ? "divided by your split, in ETH"
          : "divided by your split",
    },
    { label: "Liquidity providers", value: LP_LABEL },
    { label: "Sigma", value: info.fees.platform },
  ];

  return (
    <>
      <div className="mb-3 flex items-baseline gap-2">
        <span className="text-[20px] font-extrabold tabular-nums text-white">
          {info.fees.total}
        </span>
        <span className="text-[12.5px] text-[#8a938a]">total trade fee</span>
      </div>
      <dl className="grid gap-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-[13px] text-[#c7cec7]">
              {r.label}
              {r.note ? (
                <span className="ml-1.5 text-[12px] text-[#6f776f]">
                  {r.note}
                </span>
              ) : null}
            </dt>
            <dd className="shrink-0 text-[13.5px] font-bold tabular-nums text-white">
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
      {/* The server's own words when a chain cannot be launched on. It is the
          one thing a creator can act on, so it is not hidden on hover. */}
      {!info.available && info.reason ? (
        <p className="mt-2.5 flex items-start gap-1.5 text-[12px] leading-snug text-amber-200/80">
          <AlertTriangle size={12} className="mt-px shrink-0 text-amber-400" />
          {info.reason}
        </p>
      ) : null}
    </>
  );
}

/** NFTs: the marketplace's own rate, and NOT the coin fee stack.
 *
 *  Founder 2026-10-13: "1% trade fee on the NFT marketplace, because creators
 *  can set royalties up to 5%. Don't show the 1.3% coin fee structure here."
 *  A collection does not trade on a bonding curve and has no LP leg, so the
 *  creator/LP/Sigma split is meaningless on this tab — showing it was the
 *  clearest symptom of the NFT tab having been built as a token form.
 *
 *  ⚠️ NEITHER NUMBER IS IN THE CODE YET, and this is the only place on the
 *  page where that is true. `GAP_ROYALTY` records that Collection has NO
 *  royalty column — "the creator's resale royalty is shown on the … needs
 *  Collection.royaltyBps Int plus the recipient" — so a creator cannot set one
 *  at create time today, and nothing stores it. The 1% has no tier behind it
 *  either (D35's close proposes a tier PAIR in fees.ts on the launched-with-us
 *  axis, not a constant in component code). Both are founder decisions stated
 *  ahead of their implementation; the royalty line says so rather than
 *  implying a control exists. */
const NFT_MARKET_FEE_LABEL = "1.00%";
/** POST /api/collections' MAX_SUPPLY and MAX_AMOUNT (src/app/api/collections/
 *  route.ts) — mirrored, since a route file exports no constants. */
const NFT_MAX_SUPPLY = 100_000;
const NFT_MAX_PRICE_USD = 1e15;
const NFT_ROYALTY_MAX_LABEL = "5%";

function NftMechanics({
  chain,
  royaltyBps,
}: {
  chain: Chain;
  royaltyBps: number;
}) {
  return (
    <>
      <div className="mb-3 flex items-baseline gap-2">
        <span className="text-[20px] font-extrabold tabular-nums text-white">
          {NFT_MARKET_FEE_LABEL}
        </span>
        <span className="text-[12.5px] text-[#8a938a]">
          trade fee on the NFT marketplace
        </span>
      </div>

      <ul className="grid gap-1.5">
        {/* What the creator actually set, not a ceiling they cannot act on. */}
        <Mech
          label="Creator royalty"
          value={
            royaltyBps > 0
              ? `${(royaltyBps / 100).toFixed(2)}%`
              : `None set — up to ${NFT_ROYALTY_MAX_LABEL}`
          }
          muted={royaltyBps === 0}
        />
        <Mech label="Mint currency" value="SOL" />
        <Mech
          label="Compressed mint"
          // Verified against the server, not assumed: POST /api/collections
          // refuses `compressed` on any chain but Solana with
          // COMPRESSION_UNSUPPORTED, and a DB CHECK backs it. Robinhood and
          // Ethereum mint standard NFTs.
          value={chain === "SOLANA" ? "Standard — mpl-core assets" : "Standard NFTs on this chain"}
          muted={chain !== "SOLANA"}
        />
        <Mech label="Secondary trading" value="Any aggregator" />
      </ul>

      <p className="mt-2.5 flex items-start gap-1.5 text-[12px] leading-snug text-[#6f776f]">
        <AlertTriangle size={12} className="mt-px shrink-0 text-amber-400/80" />
        <span>
          The royalty isn&rsquo;t settable yet — collections carry no royalty
          field, so nothing stores one at create time.
        </span>
      </p>
    </>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   NFTs — A COLLECTION PRODUCT
   ══════════════════════════════════════════════════════════════════════ */

/** The collection fields, against what the schema ACTUALLY holds.
 *
 *  Deep-dived before building (founder 2026-10-13). What is real:
 *    • `TraitLayer` {name, zIndex, required} and `TraitValue` {name, imageUrl,
 *      weight} — generative layers with per-value weights. The weight is a
 *      RELATIVE selection weight, not a percentage, and the schema says so in
 *      as many words; the generator normalises across whatever the layer
 *      holds. So a percentage is DERIVED for display and never stored.
 *    • `GeneratedItem` {index, traits, rarityScore, rarityRank} — rarity is
 *      computed and ranked once every piece exists.
 *    • `supply` (Int), `mintPriceMicroUsd`, `mintStartsAt`/`mintEndsAt`,
 *      `compressed`.
 *
 *  ⚠️ AND THE ORDER IS NOT NEGOTIABLE. Traits and generation are keyed by
 *  collection id — POST /api/collections/[id]/generate — so they cannot
 *  precede the row. The platform's real sequence is CREATE → upload layers →
 *  generate (assigns traits + rank, renders nothing) → render (a batch job;
 *  `imagesRendered` flips only when every piece has an image). The artwork
 *  step below says that rather than pretending one page does all four.
 *
 *  ⚠️ WHAT HAS NO COLUMN, grouped once instead of six separate badges:
 *  open edition (supply is a required Int), allowlist, presale, Dutch auction
 *  (a collection has ONE mint window), reveal, and the royalty — GAP_ROYALTY
 *  records that Collection has no royalty field at all. They are named rather
 *  than rendered as controls that would silently drop what a creator typed. */
/** The live SOL equivalent of a USD mint price, or why there is none. The
 *  rate is withheld (null) until the oracle has answered and while it is
 *  down, so the line says so rather than showing a stale figure. */
function solEquivalentLine(priceUsd: string, solUsd: number | null): string {
  // The same shape the form's validation accepts (plain decimal, no "1e3" or
  // "0x10", which Number() would happily read), so the line never prices a
  // value the submit row refuses.
  const t = priceUsd.trim();
  const usd = /^(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : NaN;
  if (!t || !Number.isFinite(usd) || usd <= 0 || usd > NFT_MAX_PRICE_USD) return "Buyers pay in SOL at the live rate when they mint.";
  if (solUsd === null || solUsd <= 0) return "SOL equivalent unavailable \u2014 the price feed hasn't answered.";
  const sol = usd / solUsd;
  const shown = sol >= 1 ? sol.toFixed(2) : sol >= 0.01 ? sol.toFixed(3) : sol.toFixed(4);
  return `\u2248 ${shown} SOL at $${solUsd.toFixed(2)} per SOL \u00b7 live`;
}

/** The live ETH equivalent on Robinhood / Ethereum — the SOL line's twin.
 *  ETH/USD from /api/oracle/eth-usd (one asset on both EVM chains). */
function ethEquivalentLine(priceUsd: string, ethUsd: number | null): string {
  // The SOL line's shape check (main's e2e sweep 2026-11-17: the inputs keep
  // what was typed), so this line never prices a value the submit row refuses.
  const t = priceUsd.trim();
  const usd = /^(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : NaN;
  if (!t || !Number.isFinite(usd) || usd <= 0 || usd > NFT_MAX_PRICE_USD) return "Buyers pay in ETH at the rate set when the collection deploys.";
  if (ethUsd === null || ethUsd <= 0) return "ETH equivalent unavailable \u2014 the price feed hasn't answered.";
  const eth = usd / ethUsd;
  const shown = eth >= 1 ? eth.toFixed(3) : eth >= 0.001 ? eth.toFixed(5) : eth.toFixed(7);
  return `\u2248 ${shown} ETH at $${ethUsd.toFixed(2)} per ETH \u00b7 fixed in the contract at deploy`;
}

function NftFields({
  chain,
  supply,
  setSupply,
  price,
  setPrice,
  artwork,
  setArtwork,
  royaltyBps,
  setRoyaltyBps,
}: {
  chain: Chain | null;
  supply: string;
  setSupply: (v: string) => void;
  price: string;
  setPrice: (v: string) => void;
  artwork: "single" | "generative";
  setArtwork: (v: "single" | "generative") => void;
  royaltyBps: number;
  setRoyaltyBps: (v: number) => void;
}) {
  const { price: solUsd } = useSolUsd();
  const { price: ethUsd } = useNativeUsd("robinhood");
  // EVM collections fix a WEI price into the contract at deploy (exact
  // payment, SigmaBasicNFT.mint), so their line says so; Solana's is quoted
  // per mint.
  const evm = chain === "ROBINHOOD" || chain === "ETHEREUM";
  const priceSolEquivalent = evm ? ethEquivalentLine(price, ethUsd) : solEquivalentLine(price, solUsd);
  return (
    <>
      <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2">
        <Field label="Supply" htmlFor="create-supply">
          <input
            id="create-supply"
            value={supply}
            onChange={(e) => setSupply(e.target.value)}
            inputMode="numeric"
            placeholder="5000"
            className={cn(INPUT, "tabular-nums")}
          />
        </Field>
        {/* USD — the figure is stored as `priceUsd` (POST /api/collections)
            and /api/mint/quote prices from it, so the label says what the
            number IS (this read "Mint price (SOL)" until 2026-11-09, which
            stored a 0.75-SOL intent as $0.75). The SOL equivalent underneath
            is the live rate, display only: it is never sent. Currency stays
            SOL-only — CollectionCurrency also has DIAMONDS, but diamonds are
            Sigma's own reward unit and never the price of somebody else's
            project. */}
        <Field label="Mint price (USD)" htmlFor="create-price">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14.5px] text-[#5c635c]">
              $
            </span>
            <input
              id="create-price"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              inputMode="decimal"
              placeholder="25"
              className={cn(INPUT, "pl-7 tabular-nums")}
              aria-describedby="create-price-sol"
            />
          </div>
          <p id="create-price-sol" className="mt-1 text-[12px] leading-snug tabular-nums text-[#6f776f]">
            {priceSolEquivalent}
          </p>
        </Field>
      </div>

      {/* ── Royalty ──────────────────────────────────────────────────
          WHOLE BPS, CAPPED AT 500 (5%). The creator picks their rate here
          rather than reading a static "up to 5%" label they cannot act on
          (founder 2026-10-13).

          ⚠️ 500 IS THE SAME BOUND THE 404 SPEC SETS — `royaltyBps` immutable
          at creation, `0 <= royaltyBps <= 500`. Recorded because Bagwork's
          comparable bound is 300 (MAX_TAX_BPS) and the spec explicitly asks
          that nobody "harmonise" the two.

          ⚠️ NOT PERSISTED YET, and the note sits ON the control rather than
          in a panel because this is the moment the creator decides. GAP_ROYALTY
          prescribes exactly what is missing: "Collection.royaltyBps Int plus
          the recipient". One column and the value this collects becomes real;
          until then the create call does not send it, because the route would
          drop an unknown field silently and that is worse than saying so. */}
      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
          <FieldLabel>Creator royalty</FieldLabel>
          <span className="text-[13.5px] font-bold tabular-nums text-white">
            {(royaltyBps / 100).toFixed(2)}%
            <span className="ml-1.5 text-[12px] font-bold text-[#6f776f]">
              {royaltyBps} bps
            </span>
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={500}
          step={1}
          value={royaltyBps}
          onChange={(e) => setRoyaltyBps(Number(e.target.value))}
          aria-label="Creator royalty, basis points"
          className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
        />
        <p className="mt-1.5 text-[12px] leading-snug text-[#6f776f]">
          Charged on secondary sales, capped at 5%. Set once at creation and
          saved with the drop; on Solana it is signed into Sigma&rsquo;s royalty
          splitter when the collection goes on chain, on Robinhood and Ethereum
          it is an immutable argument of the collection contract (ERC-2981),
          and it can never be changed.
        </p>
      </div>

      {/* ── Artwork ── */}
      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>Artwork</FieldLabel>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["single", "Single files"],
              ["generative", "Generative layers"],
            ] as const
          ).map(([k, label]) => {
            const on = artwork === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setArtwork(k)}
                aria-pressed={on}
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-[13.5px] font-bold transition-colors",
                  on
                    ? "border-[#2b302b] bg-[#1e221e] text-white"
                    : "border-[#232723] bg-[#151815] text-[#8a938a] hover:text-white"
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full",
                    on ? "bg-white" : "border border-[#4e554e]"
                  )}
                />
                {label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[12.5px] leading-snug text-[#6f776f]">
          {artwork === "generative"
            ? "Upload one layer per trait type — background, body, accessory — with a weight on each value. Heavier values appear more often, and the rarity percentage is worked out across the layer, so you can add a value later without restating the rest."
            : "There is no per-item upload yet, so every item carries the main graphic above as its art. For distinct pieces, use generative layers."}
        </p>
        <p className="mt-2 border-t border-[#232723] pt-2 text-[12px] leading-snug text-[#6f776f]">
          Layers and traits are set on the collection once it exists — create
          it here, then upload the layers and generate from the collection&rsquo;s
          page (Trait layers). Generating assigns traits and ranks rarity
          instantly; compositing the images is a separate batch job, so the art
          appears after it finishes.
        </p>
      </div>
    </>
  );
}

/** HOW A GRIND IS SCORED — one explainer, both grinds.
 *
 *  The leaderboard is a TIERED ENGAGEMENT system, weighted to resist gaming
 *  (founder 2026-10-13). The exact point values are TBD; THE ORDERING IS NOT,
 *  and it is the ordering that encodes the anti-gaming intent:
 *
 *    1. The post itself — the most points.
 *    2. Comments — the strongest signal of real engagement.
 *    3. Views.
 *    4. Likes — least, because they are the easiest to farm.
 *
 *  ⚠️ DO NOT REORDER THESE TO MATCH WHATEVER THE API RETURNS MOST CHEAPLY.
 *  The sequence is the product decision; the numbers attached to it are not
 *  decided yet.
 *
 *  ⚠️ MULTI-HASHTAG POSTS SPLIT EVENLY, and that rule is the other half of the
 *  defence: two hashtags halve the points, three divide them in thirds. Without
 *  it the optimal strategy is one post tagging every live project, farming all
 *  of them at once — which would make every leaderboard the same leaderboard.
 *
 *  The pull runs every 24 hours. Twelve is available if fresher data is ever
 *  wanted; 24 is the default and one call a day is the budget.
 *
 *  ⚠️ BEFORE YOU PUT NUMBERS ON THIS ORDERING, READ §2 OF
 *  X_AUTHORIZATION_SPEC.md. Applied as raw per-unit weights the ordering
 *  INVERTS ITSELF: impressions outrun replies by two to three orders of
 *  magnitude, so any weights honouring "views above likes" make the score
 *  ~99% views and reduce comments — the signal this ordering exists to
 *  privilege — to a rounding error. The ordering here is still correct and
 *  still PER UNIT; it is the magnitudes that need handling.
 *
 *  FIX LOCKED 2026-10-14: log-compress the volume tiers, f(x) = log₁₀(1+x),
 *  applied to replies, views AND likes; the post base stays a fixed linear
 *  award. Provisional weights 50 / 30 / 5 / 1 — see §2.1 and §2.2, which
 *  carry the worked arithmetic. They live server-side as config, never as
 *  constants here: this list stays labels and ordering only.
 *
 *  The full pipeline behind this card — X OAuth as a LINK not a sign-in,
 *  per-hashtag polling, the retroactive backfill, the read budget — is
 *  specced end to end in X_AUTHORIZATION_SPEC.md (2026-10-14). Still
 *  unbuilt; the spec carries six open decisions, three of which gate it. */
const SCORE_TIERS: { label: string; note: string }[] = [
  { label: "The post", note: "most points" },
  { label: "Comments", note: "the strongest signal of real engagement" },
  { label: "Views", note: "" },
  { label: "Likes", note: "least — the easiest to farm" },
];

/** The grind section: the hashtag picker (grinding needs a hashtag, so it
 *  lives here and nowhere else — founder 2026-11-08) above the scoring
 *  ordering. ONE TAG FORMAT FOR BOTH SIDES, and it replaces the ticker as the
 *  thing we search X on (founder 2026-10-13): TICKERS COLLIDE ON X — a
 *  cashtag pulls up charts and duplicate tickers are common — while a hashtag
 *  is unique, native to the platform, and carries no token connotation, which
 *  is also why the NFT whitelist grind uses the identical control. X hashtag
 *  rules: letters, digits and underscores; a typed leading # is stripped. */
/** The one hashtag control. On coins and hybrids it sits inside the
 *  marketing card (the switch on); on the NFT and pre-sale grinds, which
 *  have no switch, it sits at the top of the scoring section. */
function HashtagField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <Field label="Grind hashtag" htmlFor="create-hashtag">
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14.5px] text-[#5c635c]">
          #
        </span>
        <input
          id="create-hashtag"
          value={value}
          // X hashtag rules: letters, digits and underscores only; a typed
          // leading # is stripped rather than rejected.
          onChange={(e) => onChange(e.target.value.replace(/^#+/, "").replace(/[^A-Za-z0-9_]/g, ""))}
          onClick={(e) => e.stopPropagation()}
          placeholder={placeholder}
          className={cn(INPUT, "pl-7")}
        />
      </div>
      <p className="mt-1 text-[12px] leading-snug text-[#6f776f]">
        What people tag on X to grind. Unique to you — unlike a ticker, which
        collides with other launches and pulls up charts.
      </p>
    </Field>
  );
}

function GrindScoring({
  hashtag,
  setHashtag,
  placeholder,
}: {
  hashtag: string;
  /** Present on the NFT and pre-sale grinds, which have no marketing switch
   *  to hold the picker; absent on coins and hybrids, where the marketing
   *  card already holds it. */
  setHashtag?: (v: string) => void;
  placeholder?: string;
}) {
  const tag = hashtag.trim();
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      {setHashtag ? (
        <>
          <HashtagField value={hashtag} onChange={setHashtag} placeholder={placeholder ?? "PEPE"} />
          <div className="mt-3 border-t border-[#232723] pt-2.5">
            <FieldLabel>How the grind is scored</FieldLabel>
          </div>
        </>
      ) : (
        <FieldLabel>How the grind is scored</FieldLabel>
      )}
      <ol className="grid gap-1.5">
        {SCORE_TIERS.map((t, i) => (
          <li key={t.label} className="flex items-baseline gap-2">
            <span className="w-4 shrink-0 text-[12.5px] tabular-nums text-[#6f776f]">
              {i + 1}
            </span>
            <span className="text-[13px] text-[#c7cec7]">
              {t.label}
              {t.note ? (
                <span className="ml-1.5 text-[12px] text-[#6f776f]">
                  {t.note}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-2 border-t border-[#232723] pt-2 text-[12px] leading-snug text-[#6f776f]">
        A post tagging more than one project splits its points evenly — two
        hashtags halve them, three divide them in thirds — so tagging everything
        at once earns no more than tagging one thing well. Ranked on{" "}
        <span className="font-bold text-[#c7cec7]">
          {tag ? `#${tag}` : "your hashtag"}
        </span>
        , refreshed every 24 hours.
      </p>
    </div>
  );
}

/** PRE-SALE FIELDS — the CURRENT mechanic, not the legacy one.
 *
 *  ⚠️ THERE ARE TWO PRESALE KINDS IN THE PROGRAM AND ONLY ONE IS CURRENT.
 *  `state.rs` carries `PresaleFixed` and `PresaleWhitelist`, and the launchpad
 *  spec describes both — but PRESALE_WHITELIST is "the *same bonding curve* as
 *  FAIR_LAUNCH" with buys gated by a merkle root, and the founder retired that
 *  shape on 2026-10-13: pre-sales do not run a curve any more. TREAT ANYTHING
 *  BONDING-CURVE AS LEGACY. The Terminal composer's "Whitelist-Only Bonding
 *  Curve" toggle is exactly that, which is why it is not reproduced here.
 *
 *  WHAT A PRE-SALE IS NOW — PRESALE_FIXED, read from the spec:
 *    • A FLAT 1,000 SOL RAISE. `PRESALE_FIXED_TARGET_LAMPORTS` is compiled at
 *      1_000 * 1e9; the creator does not choose it.
 *    • NO TRADING DURING THE RAISE. Contributors deposit up to the cap, and
 *      the program refuses sells outright ("Selling is disabled for fixed-raise
 *      presales").
 *    • TOKENS PRO-RATA AT GRADUATION, claimed by contributors afterwards
 *      (`claim_presale`).
 *    • IT GRADUATES AT THE CAP (or the deadline) AND LAUNCHES STRAIGHT INTO A
 *      POOL: the SOL raised, minus the graduation fee, plus the LP-reserved
 *      tokens, seed a SIGMA DEX pool — not Raydium — with the LP burned or
 *      locked. That is the founder's "take a portion of the raise, pair it
 *      with our liquidity pools, and launch instantly".
 *
 *  ⚠️ BIG RED IS NOT AVAILABLE HERE, and that is the program's rule rather
 *  than a UI choice: `LaunchpadError` carries "Big Red is not available for
 *  fixed-raise presales". The contract step above reflects it.
 *
 *  ⚠️ THE SPEC'S OWN STANDING DEPENDENCY: graduation CPIs into a Sigma DEX
 *  program that the spec says is not in the repo. Nothing here claims the pool
 *  opens today. */
function PresaleFields({
  deadlineDays,
  setDeadlineDays,
  ack,
  setAck,
}: {
  deadlineDays: number;
  setDeadlineDays: (v: number) => void;
  ack: boolean;
  setAck: (v: boolean) => void;
}) {
  return (
    <>
      <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
          <FieldLabel>Raise</FieldLabel>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[17px] font-extrabold tabular-nums text-white">
              1,000 SOL
            </span>
            <span className="text-[12.5px] text-[#6f776f]">
              fixed cap — not a choice
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
          <FieldLabel>Creation fee</FieldLabel>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[17px] font-extrabold tabular-nums text-white">
              3 SOL
            </span>
            <span className="text-[12.5px] text-[#6f776f]">non-refundable</span>
          </div>
        </div>
      </div>

      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
          <FieldLabel>Deadline</FieldLabel>
          <span className="text-[13.5px] font-bold tabular-nums text-white">
            {deadlineDays}d
          </span>
        </div>
        <input
          type="range"
          min={1}
          max={30}
          step={1}
          value={deadlineDays}
          onChange={(e) => setDeadlineDays(Number(e.target.value))}
          aria-label="Days until the raise closes"
          className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
        />
        <p className="mt-1.5 text-[12px] leading-snug text-[#6f776f]">
          Closes when the cap is hit or after {deadlineDays} day
          {deadlineDays === 1 ? "" : "s"}, whichever comes first.
        </p>
      </div>

      {/* What actually happens at the end, in order — a contributor's money is
          in this for days, so the mechanic is not a footnote. */}
      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>What happens at the cap</FieldLabel>
        <ol className="grid gap-1.5">
          {[
            "The raise closes — no trading happened during it.",
            "Contributors are allocated tokens pro-rata, and claim them.",
            "The SOL raised, less the graduation fee, pairs with the reserved tokens.",
            "That seeds a Sigma DEX pool and the token is live.",
          ].map((line, i) => (
            <li key={line} className="flex items-baseline gap-2">
              <span className="w-4 shrink-0 text-[12.5px] tabular-nums text-[#6f776f]">
                {i + 1}
              </span>
              <span className="text-[13px] leading-snug text-[#c7cec7]">
                {line}
              </span>
            </li>
          ))}
        </ol>
      </div>

      {/* The existing composer puts this ack next to submit, and so does this —
          a non-refundable fee is not a thing to discover afterwards. */}
      <label className="mt-3.5 flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] p-2.5">
        <input
          type="checkbox"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-green-400"
        />
        <span className="text-[12.5px] leading-snug text-amber-200/90">
          I understand the 3 SOL creation fee is non-refundable, whether or not
          the raise reaches its 1,000 SOL cap.
        </span>
      </label>
    </>
  );
}

/** THE GRIND WHITELIST — HYBRID BY DESIGN (founder 2026-10-13).
 *
 *  The creator sets ONE number at creation: the total spot count. The list is
 *  then filled from two directions:
 *    • CURATED — handles the creator adds by hand. These are absolute: a
 *      manual pick overrides the leaderboard entirely, so a creator can favour
 *      anyone they want regardless of how little they grinded.
 *    • GRIND — whatever spots remain, filled top-down from the X leaderboard.
 *  Any mix is legal, including the ends: all curated, all grind, or half each.
 *  Twenty thousand people grind, a thousand spots exist, the top thousand get
 *  in.
 *
 *  ⚠️ THE LEADERBOARD IS THE SAME ONE THE TOKEN SIDE USES, ranked off the same
 *  hashtag by the same 24-hour X pull. That is the point of moving from
 *  tickers to hashtags: one mechanism, one tag format, and the NFT side needs
 *  no special case for having no ticker.
 *
 *  ⚠️ NOTHING BEHIND THIS EXISTS YET. No whitelist model, no spot allocation,
 *  no leaderboard, and no X pull — see the X-qualification note on the
 *  marketing card for the verified state of that pipeline. These inputs are
 *  the creation-time shape so the next pass has a target; they are not
 *  submitted anywhere. */
function WhitelistFields({
  spots,
  setSpots,
  curated,
  setCurated,
  hashtag,
}: {
  spots: string;
  setSpots: (v: string) => void;
  curated: string[];
  setCurated: (v: string[]) => void;
  hashtag: string;
}) {
  const [draft, setDraft] = useState("");
  const total = Number(spots || 0);
  const grindSpots = Math.max(0, total - curated.length);

  function addHandle() {
    const h = draft.trim().replace(/^@+/, "").toLowerCase();
    if (!h || curated.includes(h)) return;
    setCurated([...curated, h]);
    setDraft("");
  }

  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel>Grind whitelist</FieldLabel>
        <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
          Coming
        </span>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Total spots" htmlFor="create-wl-spots">
          <input
            id="create-wl-spots"
            value={spots}
            onChange={(e) => setSpots(e.target.value.replace(/[^0-9]/g, ""))}
            inputMode="numeric"
            placeholder="1000"
            className={cn(INPUT, "tabular-nums")}
          />
        </Field>
        <Field label="Add a curated handle" htmlFor="create-wl-add">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14.5px] text-[#5c635c]">
                @
              </span>
              <input
                id="create-wl-add"
                value={draft}
                onChange={(e) =>
                  setDraft(e.target.value.replace(/^@+/, "").replace(/[^a-zA-Z0-9_]/g, ""))
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addHandle();
                  }
                }}
                placeholder="handle"
                className={cn(INPUT, "pl-7")}
              />
            </div>
            <button
              type="button"
              onClick={addHandle}
              className="shrink-0 rounded-xl border border-[#2b302b] bg-[#1e221e] px-3 text-[13.5px] font-bold text-white hover:border-[#3a413a]"
            >
              Add
            </button>
          </div>
        </Field>
      </div>

      {curated.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {curated.map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setCurated(curated.filter((x) => x !== h))}
              aria-label={`Remove @${h}`}
              className="inline-flex items-center gap-1 rounded-full border border-[#2b302b] bg-[#1e221e] px-2 py-0.5 text-[12.5px] font-semibold text-[#c7cec7] hover:text-white"
            >
              @{h}
              <span aria-hidden className="text-[#6f776f]">
                ×
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {/* The split, worked out rather than described — a creator setting a
          thousand spots and adding twelve friends should see 988, not have to
          subtract. */}
      {total > 0 ? (
        <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2 border-t border-[#232723] pt-2.5">
          <span className="text-[13px] text-[#c7cec7]">
            {curated.length} curated · {grindSpots} from the leaderboard
          </span>
          <span className="text-[13px] font-bold tabular-nums text-white">
            {total} spots
          </span>
        </div>
      ) : null}

      <p className="mt-2 text-[12px] leading-snug text-[#6f776f]">
        Handles you add are in regardless of how they rank — manual picks
        override the leaderboard. Whatever is left fills top-down from everyone
        who tagged{" "}
        <span className="font-bold text-[#c7cec7]">
          {hashtag ? `#${hashtag}` : "your hashtag"}
        </span>{" "}
        on X. Any mix works, including all of one and none of the other.
      </p>
    </div>
  );
}

/** The honest list, in one place. */
function NftNotYet() {
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel>Not configurable yet</FieldLabel>
        <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
          Coming
        </span>
      </div>
      <p className="-mt-0.5 text-[12.5px] leading-snug text-[#6f776f]">
        A collection has one mint window and a fixed supply today, so open
        editions, allowlists, presales and Dutch auctions aren&rsquo;t settable
        — nor is a hidden-art reveal.
      </p>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   ACCOUNT SETUP — EVERY FLOW
   ══════════════════════════════════════════════════════════════════════ */

/** The creator is setting up their Sigma page alongside the launch (founder
 *  2026-10-13), so every tab asks for the same four things.
 *
 *  TWO GRAPHIC SLOTS, and the first one does double duty: the main graphic is
 *  also the account's profile picture. The banner is SEPARATE and required —
 *  a page with no banner is not a page, which is the same reason the
 *  collection composer makes both mandatory.
 *
 *  ⚠️ THE HANDLE CHECK IS THE REAL ONE. GET /api/users/check-handle is the
 *  endpoint signup uses, and it is public and rate-limited by design. It
 *  returns `{available}` plus a machine-readable `code` (FORMAT / RESERVED /
 *  BLACKLISTED / TAKEN) and a `reason` its own docblock certifies as safe to
 *  render raw — the private admin note is deliberately never echoed. Render
 *  `reason`, never invent copy for a code, and never text-match the prose:
 *  that route's header records a bug where classifying by regex over the
 *  validator's wording leaked a founder's private note to anonymous visitors. */
function AccountSetup({
  artUrl,
  setArtUrl,
  bannerUrl,
  setBannerUrl,
  handle,
  setHandle,
  bio,
  setBio,
  socials,
  setSocials,
  handleState,
  savesPage,
}: {
  artUrl: string | null;
  setArtUrl: (v: string | null) => void;
  bannerUrl: string | null;
  setBannerUrl: (v: string | null) => void;
  handle: string;
  setHandle: (v: string) => void;
  bio: string;
  setBio: (v: string) => void;
  socials: Socials;
  setSocials: (v: Socials) => void;
  handleState: HandleState;
  /** False on the handoff paths (Robinhood coin, pre-sale), which never run
   *  saveSigmaPage — the copy must not promise a save that does not happen. */
  savesPage: boolean;
}) {
  const linkIssues = socialLinkIssues(socials);
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="mb-2.5">
        <FieldLabel>Your Sigma page</FieldLabel>
        <p className="-mt-0.5 text-[12.5px] text-[#6f776f]">
          {savesPage
            ? "Saved to your profile when the create lands. The main graphic is also your profile picture."
            : "Not carried over on this path — the Terminal composer opens without these. Set your page from your profile settings."}
        </p>
      </div>

      {/* PROFILE LAYOUT (founder 2026-11-08): the banner is the wide field
          and the square main graphic sits on it, bottom-left, exactly where
          the profile page draws the avatar on the banner — not two equal
          squares side by side. Both are the same ImageDropzone; the avatar
          one is `compact` (icon only) because a 96px square cannot hold the
          hint text. Shared by every tab and chain. */}
      <div className="relative">
        <ImageDropzone
          value={bannerUrl}
          onChange={setBannerUrl}
          label="Add a banner"
          className="[&>button]:aspect-[3/1] [&>button]:min-h-0 sm:[&>button]:aspect-[4/1]"
        />
        <div className="absolute -bottom-7 left-4 h-24 w-24 rounded-2xl border-4 border-[#131613] bg-[#131613] sm:-bottom-8 sm:h-28 sm:w-28">
          <ImageDropzone
            compact
            value={artUrl}
            onChange={setArtUrl}
            label="Add the main graphic"
            className="h-full [&>button]:h-full [&>button]:min-h-0 [&>button]:rounded-xl"
          />
        </div>
      </div>
      <div className="mt-9 flex items-baseline justify-between gap-3 pl-1 sm:mt-10">
        <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
          Main graphic <span className="font-normal normal-case tracking-normal text-[#6f776f]">· square, your profile picture</span>
        </span>
        <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
          Banner <span className="font-normal normal-case tracking-normal text-[#6f776f]">· wide</span>
        </span>
      </div>

      <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2">
        <Field label="@handle" htmlFor="create-handle">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14.5px] text-[#5c635c]">
              @
            </span>
            <input
              id="create-handle"
              value={handle}
              // The route's own format gate: 3–20 of [a-z0-9_]. Mirrored here
              // so a capital or a space never becomes a request that comes
              // back FORMAT — the check is for the things only the server can
              // know (reserved, blacklisted, taken).
              onChange={(e) =>
                setHandle(
                  e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20)
                )
              }
              placeholder="yourhandle"
              className={cn(INPUT, "pl-7")}
              aria-describedby="create-handle-state"
            />
          </div>
          <p
            id="create-handle-state"
            className={cn(
              "mt-1 text-[12px] leading-snug",
              handleState.kind === "ok"
                ? "text-green-400"
                : handleState.kind === "bad"
                  ? "text-rose-300"
                  : "text-[#6f776f]"
            )}
          >
            {handleState.message}
          </p>
        </Field>

        <Field label="Bio" htmlFor="create-bio">
          <textarea
            id="create-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={280}
            rows={3}
            placeholder="Who you are, in a line or two."
            className={cn(INPUT, "resize-y leading-snug")}
          />
        </Field>
      </div>

      {/* ── Socials ──────────────────────────────────────────────────
          ⚠️ NO TELEGRAM, AND ITS ABSENCE IS THE DECISION. `TokenLaunch` HAS
          a `telegramUrl` column and the Terminal composer offers the field
          (placeholder "t.me/yourproject"), so this reads as an omission unless
          it is written down: Sigma runs its own backend chats, so pointing
          creators at Telegram sends their community off the platform
          (founder 2026-10-13). Do not "restore" it from the other composer.

          X maps to `twitterUrl` and the site to `websiteUrl` — both real
          columns on TokenLaunch. TikTok and Instagram have NO column anywhere
          in the schema, so they are collected but have nowhere to land yet.

          ORDER (founder 2026-11-08): Website, X, TikTok, Instagram — four
          handles, no Telegram and no Discord. */}
      <div className="mt-3.5 border-t border-[#232723] pt-3">
        <FieldLabel>Socials</FieldLabel>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Website" htmlFor="create-site">
            <input
              id="create-site"
              value={socials.website}
              onChange={(e) =>
                setSocials({ ...socials, website: e.target.value })
              }
              placeholder="yourproject.fun"
              aria-invalid={linkIssues.website !== null}
              aria-describedby={linkIssues.website !== null ? "create-site-issue" : undefined}
              className={INPUT}
            />
            {linkIssues.website !== null ? (
              <p id="create-site-issue" role="alert" className="mt-1 text-[12px] leading-snug text-rose-300">
                {linkIssues.website}
              </p>
            ) : null}
          </Field>
          {(
            [
              ["x", "X", "create-x"],
              ["tiktok", "TikTok", "create-tiktok"],
              ["instagram", "Instagram", "create-instagram"],
            ] as const
          ).map(([key, label, id]) => (
            <Field key={key} label={label} htmlFor={id}>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14.5px] text-[#5c635c]">
                  @
                </span>
                <input
                  id={id}
                  value={socials[key]}
                  // A typed leading @ is stripped rather than rejected.
                  onChange={(e) =>
                    setSocials({ ...socials, [key]: e.target.value.replace(/^@+/, "") })
                  }
                  placeholder="yourproject"
                  aria-invalid={key === "x" && linkIssues.x !== null}
                  aria-describedby={key === "x" && linkIssues.x !== null ? `${id}-issue` : undefined}
                  className={cn(INPUT, "pl-7")}
                />
              </div>
              {key === "x" && linkIssues.x !== null ? (
                <p id={`${id}-issue`} role="alert" className="mt-1 text-[12px] leading-snug text-rose-300">
                  {linkIssues.x}
                </p>
              ) : null}
            </Field>
          ))}
        </div>
        {/* Said, not implied (audit F035): there is no column for these two
            yet, so they are not saved anywhere. */}
        <p className="mt-2 text-[12px] leading-snug text-[#6f776f]">
          TikTok and Instagram aren&rsquo;t saved yet — there&rsquo;s nowhere to store them on Sigma today.
        </p>
      </div>
    </div>
  );
}

type Socials = { x: string; website: string; tiktok: string; instagram: string };

type HandleState = {
  kind: "idle" | "checking" | "ok" | "bad";
  message: string;
};

/* ══════════════════════════════════════════════════════════════════════
   LAUNCH TIMER — EVERY FLOW
   ══════════════════════════════════════════════════════════════════════ */

/** Hours until trading opens.
 *
 *  ON-CHAIN, not a surface gate (corrected 2026-11-06 — this used to say
 *  "app-layer policy, the program has no time logic", which stopped being true
 *  when the open gate landed): the create carries delay_seconds and the program enforces it — every buy, sell, buy_v2 and sell_v2 refuses with TradingNotOpen before Market.trading_starts_at (programs/sigma-launchpad/src/lib.rs).
 *
 *  Founder 2026-11-08: opens on 0 ("trading opens immediately"), and the
 *  range follows the marketing switch — 0–24 hours without an allocation,
 *  24 hours–21 days with one (the grind needs the window before trading
 *  opens). ⚠️ The program's MAX_LAUNCH_DELAY_SECONDS is still 24 hours, so a
 *  value above it is refused at the submit row (timerOk) rather than sent;
 *  the longer window needs the program cap moved. No chain branch here:
 *  every chain's create flow gets this control as is. */
const LAUNCH_TIMER_DEFAULT_HOURS = 0;
/** What the deployed program admits (constants.rs MAX_LAUNCH_DELAY_SECONDS). */
const LAUNCH_TIMER_CHAIN_MAX_HOURS = 24;
/** [min, max] in hours for the switch's state. */
function launchTimerRange(marketingOn: boolean): [number, number] {
  return marketingOn ? [24, 21 * 24] : [0, 24];
}
function launchTimerLabel(hours: number): string {
  if (hours === 0) return "Immediately";
  if (hours < 48) return `${hours}h`;
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return h === 0 ? `${d}d` : `${d}d ${h}h`;
}
function LaunchTimer({
  hours,
  setHours,
  marketingOn,
}: {
  hours: number;
  setHours: (v: number) => void;
  marketingOn: boolean;
}) {
  const [lo, hi] = launchTimerRange(marketingOn);
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <FieldLabel>Launch timer</FieldLabel>
        <span className="text-[13.5px] font-bold tabular-nums text-white">
          {launchTimerLabel(hours)}
        </span>
      </div>
      <input
        type="range"
        min={lo}
        max={hi}
        step={1}
        value={hours}
        onChange={(e) => setHours(Number(e.target.value))}
        aria-label="Hours until trading opens"
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
      />
      <p className="mt-1.5 text-[12px] leading-snug text-[#6f776f]">
        {hours === 0
          ? "Trading opens the moment the launch lands."
          : `Trading opens ${launchTimerLabel(hours)} after launch.`}
        {" "}
        {marketingOn
          ? "With a marketing allocation the timer runs 24 hours to 21 days, so the grind has its window."
          : "Without a marketing allocation the timer runs 0 to 24 hours."}
      </p>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   THE CONTRACT STEP — COINS
   ══════════════════════════════════════════════════════════════════════ */

/** The launch contracts, on BOTH chains (founder 2026-10-13), as ONE-OF doors
 *  (founder 2026-10-17: "picking exactly one contract … no combining"), with
 *  Zero Capital appended 2026-11-06 and every "Coming" badge removed
 *  2026-11-07 (founder: "remove every coming-soon badge … so all are
 *  selectable").
 *
 *  ⚠️ WHAT IS ACTUALLY WIRED, because the doors are not all at the same stage
 *  and the console must not imply they are:
 *    • Gold Standard — LIVE. create_launch_split with holders > 0; the three
 *                      sliders divide the creator leg (pivot §6.7).
 *    • Big Red       — LIVE. The same create with holders 0, then
 *                      configure_big_red(buyback_bps, target_sol) (spec §1.3).
 *    • Zero Capital  — LIVE on Solana wherever NEXT_PUBLIC_SIGMA_ZEROCAP_
 *                      PROGRAM_ID is set: create_launch_zerocap, the split
 *                      create plus the creator's grant (docs/zero-capital-
 *                      launch-2026-11-06.md §8). Solana only for v1 (F4).
 *    • Bagwork       — SELECTABLE, NOT WIRED. programs/sigma-bagwork and the
 *                      launchpad's create_launch_bagwork exist, but that
 *                      instruction writes no LaunchSplit (audit 2026-10-17
 *                      high #4), and no client builder, pipeline branch or
 *                      write route names it (verify-fee-invariants §4d). The
 *                      door opens; the submit row says why it cannot launch
 *                      (BAGWORK_NOT_WIRED), and that string is the gate's pin.
 *  Pre-launch marketing is a BOLT-ON on the first three, never a door. */
export type ContractId = "gold" | "bigred" | "zerocap" | "bagwork";

/** The creator's leg, divided: whole bps that sum to creatorLegBps(chain). */
export type LegSplit = { dev: number; team: number; holders: number };

const CONTRACTS: {
  id: ContractId;
  name: string;
  line: string;
}[] = [
  // Left to right as the founder ordered them (2026-11-08): Gold Standard,
  // Zero Capital, Bagwork, Big Red.
  {
    id: "gold",
    name: "Gold Standard",
    line: "Holder rewards — split your fee leg across dev, team and holders. The holders' share is waived one Golden Hour a day.",
  },
  // Zero Capital — the line is built from src/lib/zerocap/constants.ts so the
  // figures it states (30,927,835 tokens, "3% of supply", $30K) are the chain's.
  { id: "zerocap", name: "Zero Capital", line: ZEROCAP_CARD_LINE },
  {
    id: "bagwork",
    name: "Bagwork",
    line: "A reflection tax on every movement, plus a throttle on the way out.",
  },
  {
    id: "bigred",
    name: "Big Red",
    line: "Your dev share goes into a buyback that fires at a target you set, or by hand.",
  },
];

/** Why a picked Bagwork cannot launch from here — shown at the submit row
 *  and inside the door. verify-fee-invariants §4d pins this sentence: the
 *  console may OPEN the door, but nothing may sign a Bagwork launch until
 *  create_launch_bagwork writes its split. */
const BAGWORK_NOT_WIRED =
  "Bagwork's create path isn't wired yet — its fee split isn't on chain, so nothing can sign a Bagwork launch today. Pick another contract.";
/** Zero Capital's two reasons for being greyed, when they are chain facts
 *  (docs/zero-capital-launch-2026-11-06.md F4: Solana only for v1; "unset
 *  means the kind is unavailable", as for every program id). */
const ZEROCAP_SOLANA_ONLY = "Zero Capital launches on Solana only for now.";
const ZEROCAP_NOT_DEPLOYED_HERE =
  "Zero Capital isn't deployed on this cluster yet (NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID is unset).";

/** The metadata route's limits for a coin row (src/app/api/launchpad/metadata/
 *  route.ts) — mirrored so the button never lights over a row it will refuse. */
const COIN_TICKER_REGEX = /^[A-Z0-9]{3,6}$/;
const COIN_DESCRIPTION_MAX = 400;

type TeamWalletCheck = {
  wallet: string;
  status: "checking" | "ok" | "refused" | "error";
  message?: string;
};

type BigRedDraft = {
  mode: "TARGET_MCAP" | "MANUAL";
  /** USD market cap as typed; converted by the pipeline at the live rate. */
  targetMcap: string;
  /** BIG_RED_BUYBACK_BPS_MIN..MAX. */
  buybackBps: number;
};

/** The route wants a tagline of at least four characters and this console
 *  has no tagline field: the description's first line, cut to 80, else the
 *  name on Sigma. */
export function taglineFrom(description: string, name: string): string {
  const first = description.trim().split(/\n/)[0]?.trim() ?? "";
  const cut = first.length > 80 ? `${first.slice(0, 77).trimEnd()}…` : first;
  return cut.length >= 4 ? cut : `${name.trim()} on Sigma`;
}

/** The account fields take a bare handle / domain (their placeholders); the
 *  metadata route validates URLs. */
/** Why a typed link would be refused, per field, or null when it is fine
 *  (empty included). The metadata route's rule (isLaunchLinkShape) on the
 *  value socialUrl will send; an X handle also may not contain spaces. */
function socialLinkIssues(socials: Socials): { website: string | null; x: string | null } {
  const web = socialUrl("web", socials.website);
  const x = socialUrl("x", socials.x);
  return {
    website: web && !isLaunchLinkShape(web) ? "That isn't a valid website address." : null,
    x: x && (/\s/.test(socials.x.trim()) || !isLaunchLinkShape(x)) ? "That isn't a valid X handle or link." : null,
  };
}

export function socialUrl(kind: "x" | "web", v: string): string | undefined {
  const t = v.trim();
  if (!t) return undefined;
  if (/^https?:\/\//i.test(t)) return t;
  return kind === "x" ? `https://x.com/${t.replace(/^@/, "")}` : `https://${t}`;
}

/** The grant's share of the FINAL supply, in percent to two decimals, for a
 *  marketing bucket of `marketingBps`: grant / (curve × (1 + m/10 000) +
 *  grant), rounded to the nearest hundredth — "3.00" with no bucket (the
 *  grant is exactly 3% of curve + grant), "2.51" at the slider's 20% end
 *  (the grant does not move with the bucket, so the bucket dilutes it). The
 *  same arithmetic the dashboard's ZeroCapGrantCard runs off mint.supply,
 *  computed here from the constants because the mint does not exist yet.
 *  BigInt throughout; a Number would only pretend at these magnitudes. */
function zerocapShareOfSupplyPct(marketingBps: number): string {
  const supply = (CURVE_SUPPLY_BASE_UNITS * BigInt(10_000 + marketingBps)) / 10_000n + GRANT_BASE_UNITS;
  const hundredths = (GRANT_BASE_UNITS * 10_000n + supply / 2n) / supply;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}`;
}

/** The creator's leg, in bps, for the chain in play — what the sliders must
 *  sum to. 50 on Solana, 70 on EVM (the fee-split pivot's F3: "three
 *  sliders, whole bps only; the sum must equal the leg"). */
export function creatorLegBps(chain: Chain): number {
  return chain === "ROBINHOOD" ? 70 : 50;
}

/** ⚠️ 10 BPS PER STEP, BECAUSE THE CONTRACT ONLY ACCEPTS WHOLE 10-BPS STEPS.
 *  Five steps on Solana (50 bps), seven on Robinhood (70).
 *
 *  This is a CHAIN constraint, not a UI preference, and that is the reason it
 *  is encoded as the control's `step` rather than validated after the fact: a
 *  slider that could land on 12 bps would be offering a split the chain would
 *  refuse. Confirmed by the founder 2026-10-13 — "the slider matches what the
 *  chain enforces".
 *
 *  The fee-split pivot's F3 says "whole bps", which is the looser statement of
 *  the same rule; where the two differ the contract's grid is the binding one.
 *  Any mix is valid so long as every step is a whole 10 bps AND the three sum
 *  to the full leg — e.g. on EVM holders 0.2 / dev 0.3 / team 0.2 = 0.7. */
export const SPLIT_STEP_BPS = 10;

/** The pick CONSTRAINS the split, it never routes it (pivot §6.7): Big Red
 *  redirects the DEV share and needs holders at 0 (O3) and mutes the team share
 *  (founder 2026-11-15), so both fold into the dev; Gold reflects to holders and
 *  needs them above 0, so one step moves there from the dev if none was. Zero
 *  Capital's sliders are free; Bagwork has no split to constrain. */
export function splitUnder(id: ContractId, split: LegSplit): LegSplit {
  if (id === "bigred" && (split.holders > 0 || split.team > 0)) {
    return { dev: split.dev + split.team + split.holders, team: 0, holders: 0 };
  }
  if (id === "gold" && split.holders === 0 && split.dev >= SPLIT_STEP_BPS) {
    return { dev: split.dev - SPLIT_STEP_BPS, team: split.team, holders: SPLIT_STEP_BPS };
  }
  return split;
}

/** Contracts a given launch shape can actually carry.
 *
 *  ⚠️ BIG RED IS REFUSED ON A FIXED-RAISE PRE-SALE BY THE PROGRAM, not by this
 *  UI: `LaunchpadError` carries "Big Red is not available for fixed-raise
 *  presales". Offering it here would hand the creator a choice the chain
 *  rejects at submit. */
function contractsFor(kind: CreateKind) {
  return kind === "presale"
    ? CONTRACTS.filter((c) => c.id !== "bigred")
    : CONTRACTS;
}

function ContractStep({
  kind,
  chain,
  picked,
  setPicked,
  split,
  setSplit,
  teamWallet,
  setTeamWallet,
  teamCheck,
  goldHourUtc,
  setGoldHourUtc,
  bigRed,
  setBigRed,
  firstBuySol,
  setFirstBuySol,
  marketingBps,
  quoteAssetKey,
  setQuoteAssetKey,
  pairNotice,
}: {
  kind: CreateKind;
  chain: Chain;
  picked: ContractId | null;
  setPicked: (v: ContractId) => void;
  split: { dev: number; team: number; holders: number };
  setSplit: (v: { dev: number; team: number; holders: number }) => void;
  teamWallet: string;
  setTeamWallet: (v: string) => void;
  teamCheck: TeamWalletCheck | null;
  goldHourUtc: number;
  setGoldHourUtc: (v: number) => void;
  bigRed: BigRedDraft;
  setBigRed: (v: BigRedDraft) => void;
  firstBuySol: string;
  setFirstBuySol: (v: string) => void;
  /** The marketing bolt-on's bps (0 when off) — Zero Capital's share of the
   *  final supply moves with it. */
  marketingBps: number;
  /** The liquidity pair (a quoteAssets.ts registry key) and the note shown
   *  when a holders share moved it back to the chain's coin. */
  quoteAssetKey: string;
  setQuoteAssetKey: (key: string) => void;
  pairNotice: string | null;
}) {
  const leg = creatorLegBps(chain);
  const steps = leg / SPLIT_STEP_BPS;
  const feeChain = chain === "ROBINHOOD" ? "robinhood" : "solana";
  const splitBps = { teamBps: split.team, devBps: split.dev, holdersBps: split.holders };

  /** Why a door is greyed, or null when it opens. Only Zero Capital has chain
   *  facts behind it; Bagwork OPENS (founder 2026-11-07) and its refusal sits
   *  at the submit row instead. */
  function unavailable(id: ContractId): string | null {
    if (id !== "zerocap") return null;
    if (chain === "ROBINHOOD") return ZEROCAP_SOLANA_ONLY;
    return isZerocapProgramConfiguredRaw() ? null : ZEROCAP_NOT_DEPLOYED_HERE;
  }

  function pick(id: ContractId) {
    setPicked(id);
    setSplit(splitUnder(id, split));
    // The wallet goes with the team share Big Red mutes — validateLaunchSplit
    // refuses a wallet without one.
    if (id === "bigred" && teamWallet) setTeamWallet("");
  }

  const splitLaunch = picked === "gold" || picked === "bigred" || picked === "zerocap";
  /** Selectability, DERIVED (pairAvailability.ts) with the split as context:
   *  a holders share greys every pair it cannot ride on, with the reason. */
  const pairAvailabilityFor = useCallback(
    (p: PairRow) => availabilityForPair(p, { holdersShare: split.holders > 0 }),
    [split.holders]
  );

  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <FieldLabel>Contract</FieldLabel>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {contractsFor(kind).map((c) => {
          const on = picked === c.id;
          const why = unavailable(c.id);
          return (
            <button
              key={c.id}
              type="button"
              disabled={why !== null}
              title={why ?? undefined}
              onClick={() => pick(c.id)}
              aria-pressed={on}
              className={cn(
                // flex-col stacks each card's content from the top so the
                // titles share an eye line whatever each card happens to hold
                // (a <button> centres its content vertically by default).
                // A 2px border, a lift on hover and a green ring when picked
                // (founder 2026-11-08: "read as selectable options instead
                // of flat tiles"). Greens stay green-* classes, per the
                // file header.
                "flex flex-col rounded-xl border-2 p-3 text-left transition-all duration-150 ease-out will-change-transform",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                why !== null
                  ? "cursor-not-allowed border-[#232723] bg-[#151815] opacity-50"
                  : on
                    ? "-translate-y-0.5 border-green-400/70 bg-[#1e221e] shadow-[0_0_0_1px_rgba(74,222,128,0.25),0_10px_24px_rgba(0,0,0,0.4)]"
                    : "border-[#343a34] bg-[#181b18] hover:-translate-y-0.5 hover:border-[#4e554e] hover:bg-[#1b1f1b] hover:shadow-[0_10px_24px_rgba(0,0,0,0.4)]"
              )}
            >
              <div className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full",
                    on ? "bg-white" : "border border-[#4e554e]"
                  )}
                />
                <span className="text-[14px] font-bold text-white">
                  {c.name}
                </span>
              </div>
              <p className="mt-1 text-[12px] leading-snug text-[#8a938a]">
                {c.line}
              </p>
              {why ? (
                <p className="mt-1.5 text-[11.5px] leading-snug text-[#6f776f]">{why}</p>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* ── The split — every split launch divides its leg (pivot §6.7) ── */}
      {splitLaunch ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
              Your fee leg · {(leg / 100).toFixed(2)}%
            </span>
            <span className="text-[12.5px] font-bold tabular-nums text-green-400">
              always {(leg / 100).toFixed(2)}% in total
            </span>
          </div>
          {/* LINKED (founder 2026-11-08): the dev share is the REMAINDER of
              the leg. Team and holders are the sliders; whatever they take,
              the dev gives up by the same amount, so the three can never
              exceed the leg and never fall short of it. Dev opens at the
              whole leg with team and holders at 0. */}
          {(
            [
              ["dev", "Dev wallet"],
              ["team", "Team wallet"],
              ["holders", "Holders"],
            ] as const
          ).map(([k, label]) => {
            const derived = k === "dev";
            // Big Red: holders stay 0 (O3) and so does team, and the dev must keep at least one
            // step (it is the share Big Red redirects — O3 again).
            const frozen = (k === "holders" || k === "team") && picked === "bigred";
            const minDev = picked === "bigred" ? SPLIT_STEP_BPS : 0;
            const other = k === "team" ? split.holders : split.team;
            const max = Math.max(0, leg - other - minDev);
            return (
              <div key={k} className="mb-2 last:mb-0">
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-[#c7cec7]">
                    {label}
                    {derived ? (
                      <span className="ml-1.5 text-[12px] text-[#6f776f]">{picked === "bigred" ? "the whole leg — the share Big Red redirects" : "the rest of the leg — moves as you move the other two"}</span>
                    ) : frozen ? (
                      <span className="ml-1.5 text-[12px] text-[#6f776f]">Big Red redirects the dev share — {k === "team" ? "team stays" : "holders stay"} at 0</span>
                    ) : null}
                  </span>
                  <span className="text-[13px] font-bold tabular-nums text-white">
                    {(split[k] / 100).toFixed(2)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={derived ? leg : max}
                  // The grid IS the control: a range that can only land on
                  // multiples of 10 bps cannot express 1.2 steps.
                  step={SPLIT_STEP_BPS}
                  value={split[k]}
                  disabled={derived || frozen}
                  aria-readonly={derived || undefined}
                  onChange={(e) => {
                    if (derived || frozen) return;
                    const v = Math.min(max, Math.max(0, Number(e.target.value)));
                    const next = k === "team" ? { team: v, holders: split.holders } : { team: split.team, holders: v };
                    setSplit({ ...next, dev: leg - next.team - next.holders });
                  }}
                  className={cn(
                    "h-1 w-full appearance-none rounded-full bg-[#2b302b] accent-green-400",
                    derived ? "cursor-default opacity-70" : "cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                  )}
                />
              </div>
            );
          })}
          <p className="mt-1.5 text-[12px] leading-snug text-[#6f776f]">
            {picked === "bigred"
              ? `Big Red redirects the dev share, so the dev share is the whole ${(leg / 100).toFixed(2)}% and the team and holders shares stay at 0.`
              : `Move the team or holders slider and the dev share gives up the same amount — ${steps} steps of 0.10%, always ${(leg / 100).toFixed(2)}% in total.`}{" "}
            Locked at creation; there is no setter afterwards.
            {picked === "gold" && split.holders === 0 ? " Gold Standard needs a holders share above 0." : ""}
          </p>

          {/* The team wallet — required with a team share (F5), checked by
              the one badge rule the server re-runs (D9). */}
          {split.team > 0 && picked !== "bigred" ? (
            <div className="mt-3 border-t border-[#232723] pt-2.5">
              <Field label="Team wallet" htmlFor="create-team-wallet">
                <input
                  id="create-team-wallet"
                  value={teamWallet}
                  onChange={(e) => setTeamWallet(e.target.value.trim())}
                  placeholder={`${CHAIN_LABEL[chain]} address — not your own`}
                  spellCheck={false}
                  className={cn(INPUT, "font-mono text-[13.5px]")}
                />
              </Field>
              <p
                className={cn(
                  "mt-1 text-[12px] leading-snug",
                  teamCheck?.status === "ok"
                    ? "text-green-400"
                    : teamCheck?.status === "refused"
                      ? "text-rose-300"
                      : "text-[#6f776f]"
                )}
              >
                {teamCheck === null
                  ? `Paid ${(split.team / 100).toFixed(2)}% of every trade. The wallet must pass Sigma's badge rule.`
                  : teamCheck.status === "checking"
                    ? "Checking…"
                    : teamCheck.message ?? ""}
              </p>
            </div>
          ) : null}

          {/* The Golden Hour — only with a holders share (O4). */}
          {split.holders > 0 ? (
            <div className="mt-3 border-t border-[#232723] pt-2.5">
              <GoldHourPicker
                value={goldHourUtc}
                onChange={setGoldHourUtc}
                traderFeeInHourLabel={goldHourTradeFeeLabelFor(feeChain, splitBps)}
                totalFeeLabel={tradeFeeLabelFor(feeChain)}
                canHandOver={chain === "SOLANA"}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ── Big Red: its arming config (spec §1.3) ── */}
      {picked === "bigred" ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <p className="text-[12.5px] leading-snug text-[#6f776f]">
            Big Red routes your dev share into a buyback that fires at a target
            you set, or whenever you fire it. It buys back first, then adds the
            rest to the liquidity. Your fees go in until the coin graduates.
            Turned on in a second transaction right after the launch.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {(
              [
                ["MANUAL", "Manual trigger"],
                ["TARGET_MCAP", "Fires at a market cap"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={bigRed.mode === mode}
                onClick={() => setBigRed({ ...bigRed, mode })}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 text-[13px] font-bold transition-colors",
                  bigRed.mode === mode
                    ? "border-[#2b302b] bg-[#1e221e] text-white"
                    : "border-[#232723] bg-[#151815] text-[#8a938a] hover:text-white"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {bigRed.mode === "TARGET_MCAP" ? (
            <div className="mt-2.5">
              <Field label="Target market cap (USD)" htmlFor="create-bigred-target">
                <input
                  id="create-bigred-target"
                  inputMode="decimal"
                  value={bigRed.targetMcap}
                  onChange={(e) => setBigRed({ ...bigRed, targetMcap: e.target.value.replace(/[^0-9.]/g, "") })}
                  placeholder="250000"
                  className={INPUT}
                />
              </Field>
              <p className="mt-1 text-[12px] leading-snug text-[#6f776f]">
                Converted to pool reserves at the live SOL rate when you sign; refused if the rate is down.
              </p>
            </div>
          ) : null}
          <div className="mt-3 border-t border-[#232723] pt-2.5">
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="text-[13px] text-[#c7cec7]">Buyback share</span>
              <span className="text-[13px] font-bold tabular-nums text-white">
                {bigRed.buybackBps / 100}% buyback · {100 - bigRed.buybackBps / 100}% liquidity
              </span>
            </div>
            <input
              type="range"
              min={BIG_RED_BUYBACK_BPS_MIN}
              max={BIG_RED_BUYBACK_BPS_MAX}
              step={100}
              value={bigRed.buybackBps}
              onChange={(e) => setBigRed({ ...bigRed, buybackBps: Number(e.target.value) })}
              aria-label="Big Red buyback share"
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
            />
          </div>
        </div>
      ) : null}

      {/* ── Zero Capital: the grant, stated from the constants ── */}
      {picked === "zerocap" ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
              Your grant
            </span>
            <span className="text-[13.5px] font-bold tabular-nums text-white">
              {GRANT_TOKENS_DISPLAY} tokens · {GRANT_SHARE_COPY}
            </span>
          </div>
          <dl className="mt-2 grid gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[13px] text-[#c7cec7]">
                Share of final supply
                <span className="ml-1.5 text-[12px] text-[#6f776f]">
                  {marketingBps > 0 ? `with your ${marketingBps / 100}% marketing bucket` : "no marketing bucket"}
                </span>
              </dt>
              <dd className="shrink-0 text-[13.5px] font-bold tabular-nums text-white">
                {zerocapShareOfSupplyPct(marketingBps)}%
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[13px] text-[#c7cec7]">Unlocks at</dt>
              <dd className="shrink-0 text-[13.5px] font-bold tabular-nums text-white">
                ≈ ${(UNLOCK_MCAP_USD / 1000).toFixed(0)}K market cap, held
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[12px] leading-snug text-[#6f776f]">
            {marketingBps > 0
              ? `The marketing bucket mints ${marketingBps / 100}% more on top of the curve's billion; the grant doesn't move, so it is ${zerocapShareOfSupplyPct(marketingBps)}% of what exists.`
              : ZEROCAP_SUPPLY_LINE}
          </p>
          <p className="mt-2 text-[12px] leading-snug text-[#6f776f]">{ZEROCAP_HOLD_COPY}</p>
          <p className="mt-2 border-t border-[#232723] pt-2 text-[12px] leading-snug text-[#6f776f]">
            {ZEROCAP_NO_OPENING_BUY_COPY} The fee split is the one above — the three sliders are yours to set.
          </p>
        </div>
      ) : null}

      {/* ── The opening buy — bundled into the create (t35u); not for Zero Capital ── */}
      {picked === "gold" || picked === "bigred" ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <Field label="Opening buy (SOL, optional)" htmlFor="create-first-buy">
            <input
              id="create-first-buy"
              inputMode="decimal"
              value={firstBuySol}
              onChange={(e) => setFirstBuySol(e.target.value.replace(/[^0-9.]/g, ""))}
              placeholder="0"
              className={INPUT}
            />
          </Field>
          <p className="mt-1 text-[12px] leading-snug text-[#6f776f]">
            Your first buy rides in the same transaction as the create — it pays the normal trade fee and lands before anyone else can trade. Leave empty to skip.
          </p>
        </div>
      ) : null}

      {/* ── The liquidity pair — on the coin flow from the start ──
          What the coin is priced and traded against: the chain's own coin,
          a stock, a crypto or a stable. Every listed pair is shown and only
          what the chain admits today can be picked; the grey rows say why in
          the registry's own words. Shown BEFORE a contract is picked too
          (founder 2026-11-08: it was invisible on /create until a card was
          clicked); the pick applies to Gold Standard, Big Red and Zero
          Capital alike. Hidden only for Bagwork, which cannot launch from
          here (BAGWORK_NOT_WIRED). */}
      {picked !== "bagwork" ? (
        <div className="mt-3">
          <PairPicker
            value={quoteAssetKey}
            onChange={setQuoteAssetKey}
            availabilityFor={pairAvailabilityFor}
            chain={feeChain}
            collapsibleAdvanced
          />
          {pairNotice ? (
            <p
              role="status"
              className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/[0.07] px-3 py-2 text-[12px] leading-snug text-amber-100"
            >
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber-300" />
              <span>{pairNotice}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {/* ── Bagwork: its real mechanic, and why it cannot launch from here ── */}
      {picked === "bagwork" ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <p className="text-[12.5px] leading-snug text-[#6f776f]">
            Bagwork taxes every movement and throttles every movement out — the
            rules follow the wallet rather than the pool, so they bind on the
            curve and the AMM alike. Set the tax to zero and reflections stop; the
            throttle stays on.
          </p>
          <p className="mt-2 flex items-start gap-1.5 text-[12.5px] leading-snug text-amber-200/90">
            <AlertTriangle size={12} className="mt-px shrink-0 text-amber-400" />
            {BAGWORK_NOT_WIRED}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** THE 404's SUPPLY IS NOT A FIELD, AND THAT IS THE WHOLE POINT.
 *
 *  `programs/sigma-launchpad/src/constants.rs:13` —
 *  `pub const TOTAL_SUPPLY: u64 = 1_000_000_000 * 1_000_000` — one billion,
 *  compiled in. The creator never chooses it, so the console must not render
 *  an input that implies they do (founder 2026-10-13).
 *
 *  The ONE exception is the marketing allocation, and it is an exception to
 *  "where the tokens come from" rather than to the fixed supply: the launchpad
 *  mints the billion PLUS the allocation into a vault. The pivot doc is
 *  explicit — it "is EXTRA supply on top of the curve's 1e9, never a fraction
 *  of it" — which is why opting in does not reduce anybody's share of the
 *  billion. */
const FIXED_404_SUPPLY = "1,000,000,000";

function HybridFields() {
  return (
    <div className="mt-3.5 grid gap-3.5">
      <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>Supply</FieldLabel>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[17px] font-extrabold tabular-nums text-white">
            {FIXED_404_SUPPLY}
          </span>
          <span className="text-[12.5px] text-[#6f776f]">
            fixed by the contract — not a choice
          </span>
        </div>
      </div>

      {/* ── Contract ──
          One option today, and it is shown as a selection rather than as
          prose because the founder's framing is a contract CHOICE — the list
          grows, the shape should not have to change when it does. */}
      <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>Contract</FieldLabel>
        <div className="inline-flex items-center gap-2 rounded-xl border border-[#2b302b] bg-[#1e221e] px-3 py-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-white" />
          <span className="text-[14px] font-bold text-white">
            404 · blind auction
          </span>
        </div>
        {/* The account step, stated because it is a real precondition rather
            than an implementation detail: the 404 keeps a per-PROJECT account
            — Config PDA ["s404", mint], holding the mint, the swap authority
            that may credit it, and the vault ATA, three addresses fixed at
            creation. Nothing can be swapped or metered until it exists. */}
        <p className="mt-2 text-[12.5px] leading-snug text-[#6f776f]">
          A 404 opens a project account when it launches — it holds the mint,
          the vault and the one authority allowed to credit it. Nothing can
          trade through the contract until that account exists, so it is part
          of the launch rather than something set up afterwards.
        </p>
      </div>

    </div>
  );
}

/** Pre-launch marketing (the founder's 2026-10-17 retitle of the marketing
 *  allocation; docs/pre-launch-marketing-2026-10-17.md §3.8) — a BOLT-ON, not
 *  a contract (founder 2026-10-13:
 *  "it attaches to any contract, coins or hybrid, never NFTs").
 *
 *  Mounted identically by the Coins tab and the Hybrid tab — one component,
 *  one copy — and by NEITHER the NFTs tab, because a collection has no token
 *  supply to allocate from. The pivot doc says the same thing about venues:
 *  "curve + DEX + 404 (NFTs out)".
 *
 *  Every number below is the pivot doc's, not invented:
 *    • 1–20% of supply, whole percents, TEN MILLION TOKENS PER PERCENT on a
 *      billion — and it is "EXTRA supply on top of the curve's 1e9, never a
 *      fraction of it", so opting in dilutes nobody's share of the billion.
 *    • The wallet threshold SCALES — five wallets per percent. 3% needs 15,
 *      10% needs 50, 20% needs 100.
 *    • The window is 24 h to 21 days, chosen at creation, default 7 days.
 *    • Miss it and the allocation BURNS. No refund, no extension — stated
 *      because it is the one irreversible consequence on this page.
 *    • Paper-hands tax: selling more than 20% of the allocation in any 24-hour
 *      window triggers 33% on the EXCESS, paid back to the creator through the
 *      launch-time split.
 *
 *  LIVE on the Solana coin path (2026-11-07): the bolt-on rides the split
 *  create as `marketing: MarketingInput` in Open mode — anyone tagging the
 *  grind hashtag farms it (submitCoin). The Whitelist and Founder-curated
 *  modes, and the Robinhood / pre-sale paths, stay the Terminal composer's.
 *  The "Coming" marker is gone with the founder's 2026-11-07 instruction. */
const MARKETING_TOGGLE_COPY =
  "Add a marketing allocation. A token vault unlocks as you hit your wallet threshold — if you don't reach it in your chosen window, the allocation burns automatically.";

/** Ten million tokens per percent on a billion supply. */
export const TOKENS_PER_PERCENT = 10_000_000;
/** Five wallets per percent — the threshold scales with the allocation. */
export const WALLETS_PER_PERCENT = 5;

/** Window presets, 24 h to 21 days. A slider over days would make "24 hours"
 *  unreachable, so the control steps through the real choices instead. */
export const MARKETING_WINDOWS: { label: string; hours: number }[] = [
  { label: "24h", hours: 24 },
  { label: "3d", hours: 72 },
  { label: "7d", hours: 168 },
  { label: "14d", hours: 336 },
  { label: "21d", hours: 504 },
];

function MarketingBoltOn({
  on,
  setOn,
  pct,
  setPct,
  windowIdx,
  setWindowIdx,
  ticker,
  setHashtag,
  hashtagPlaceholder,
}: {
  on: boolean;
  setOn: (v: boolean) => void;
  pct: number;
  setPct: (v: number) => void;
  windowIdx: number;
  setWindowIdx: (v: number) => void;
  /** The launch's grind HASHTAG — what holders must tag on X for their posts
   *  to count. Not the ticker: tickers collide on X and pull up charts. The
   *  picker lives HERE, inline, the moment the switch is on (founder
   *  2026-11-08: "grinding requires one"). */
  ticker: string;
  setHashtag: (v: string) => void;
  hashtagPlaceholder: string;
}) {
  const tokens = pct * TOKENS_PER_PERCENT;
  const wallets = pct * WALLETS_PER_PERCENT;
  const win = MARKETING_WINDOWS[windowIdx] ?? MARKETING_WINDOWS[2];

  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      {/* THE SWITCH ROW (founder 2026-11-08: "a cleaner switch treatment
          with the label properly spaced"): the label block on the left —
          section label, the switch's name, one line of what it does — and
          the switch itself on the right, 46×26 with a 20px knob placed by
          `left`, so toggling moves the knob inside its track and nothing
          else. The whole row toggles. */}
      <div
        role="presentation"
        onClick={() => setOn(!on)}
        className="flex cursor-pointer items-start justify-between gap-4"
      >
        <div className="min-w-0">
          <FieldLabel>Pre-launch marketing</FieldLabel>
          <div className="-mt-0.5 text-[14.5px] font-semibold text-white">Airdrop allocation</div>
          <p className="mt-1 text-[12.5px] leading-snug text-[#6f776f]">{MARKETING_TOGGLE_COPY}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Airdrop allocation"
          onClick={(e) => {
            e.stopPropagation();
            setOn(!on);
          }}
          className={cn(
            "relative mt-1 box-border h-[26px] w-[46px] shrink-0 rounded-full border transition-colors duration-150",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
            on ? "border-green-400 bg-green-500" : "border-[#343a34] bg-[#1e221e]"
          )}
        >
          <span
            aria-hidden
            className={cn(
              "absolute top-[2px] h-[20px] w-[20px] rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.5)] transition-[left,background-color] duration-150",
              on ? "left-[22px] bg-black" : "left-[2px] bg-[#8a938a]"
            )}
          />
        </button>
      </div>

      {on ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          {/* ── The grind hashtag, first: nothing below works without it ── */}
          <HashtagField value={ticker} onChange={setHashtag} placeholder={hashtagPlaceholder} />
          <div className="my-3 border-t border-[#232723]" />

          {/* ── Allocation ── */}
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[13px] text-[#c7cec7]">Allocation</span>
            <span className="text-[13.5px] font-bold tabular-nums text-white">
              {pct}% · {tokens.toLocaleString("en-US")} tokens
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={20}
            step={1}
            value={pct}
            onChange={(e) => setPct(Number(e.target.value))}
            aria-label="Airdrop allocation, percent of supply"
            className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
          />
          <p className="mt-1 text-[12px] text-[#6f776f]">
            Extra supply minted on top of the billion — ten million per percent.
          </p>

          {/* ── Threshold, derived not chosen ── */}
          <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-[#232723] pt-2.5">
            <span className="text-[13px] text-[#c7cec7]">
              Wallet threshold
              <span className="ml-1.5 text-[12px] text-[#6f776f]">
                five per percent
              </span>
            </span>
            <span className="text-[13.5px] font-bold tabular-nums text-white">
              {wallets} wallets
            </span>
          </div>

          {/* ── Window ── */}
          <div className="mt-3 border-t border-[#232723] pt-2.5">
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13px] text-[#c7cec7]">Window</span>
              <span className="text-[13.5px] font-bold tabular-nums text-white">
                {win.label}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={MARKETING_WINDOWS.length - 1}
              step={1}
              value={windowIdx}
              onChange={(e) => setWindowIdx(Number(e.target.value))}
              aria-label="Airdrop window"
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
            />
          </div>

          {/* ── The two disclosures that must not be softened ── */}
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] p-2.5">
            <AlertTriangle size={13} className="mt-px shrink-0 text-amber-400" />
            <p className="text-[12.5px] leading-snug text-amber-200/90">
              Reach {wallets} wallets within {win.label} or the whole{" "}
              {tokens.toLocaleString("en-US")} burns — automatically, with no
              refund and no extension.
            </p>
          </div>

          {/* ── HOW ANYONE QUALIFIES, AND IT IS X ONLY ──────────────────
              The grind happens on X and on Sigma, but the DATA comes from one
              place: X. A holder qualifies only if they have authorised Sigma
              to read their X activity from the button on their profile page,
              and only posts tagging THIS launch's ticker count. The API is
              polled every 24 hours, distilled, and that is what the
              leaderboard — and therefore each wallet's share — is built from.

              ⚠️ NONE OF THAT PIPELINE EXISTS IN THIS TREE YET. There is no X
              OAuth anywhere (Privy is configured `loginMethods: ["email"]`),
              no authorisation button on the profile page, no poller and no
              leaderboard. It is described here because a creator choosing an
              allocation needs to know what their holders will have to do to
              earn it — and the scoring block below still carries its own
              Coming marker, so nothing here implies the X pipeline is live. */}
          <div className="mt-3 border-t border-[#232723] pt-2.5">
            <div className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
              How holders qualify
            </div>
            <p className="mt-1 text-[12px] leading-snug text-[#6f776f]">
              The grind runs on X and on Sigma, and the scoring reads X only.
              Anyone who wants a share connects their X from the
              button on their profile, then tags{" "}
              <span className="font-bold text-[#c7cec7]">
                {ticker ? `#${ticker}` : "your hashtag"}
              </span>{" "}
              in their posts — the hashtag you choose above is what we search
              on. The feed is pulled every 24 hours and distilled into the
              leaderboard on the DEX&rsquo;s Creators tab, and that leaderboard is
              what each wallet&rsquo;s share of the allocation is drawn from.
            </p>
          </div>

          {/* P7 is the founder's sentence, printed from its ONE source
              (disclosure.ts — the composer and the wallet print the same
              string). This used to be a local paraphrase ("paid back to you
              through your launch-time split") that drifted from the founder's
              "paid back to the creator", outside every copy gate. */}
          <p className="mt-2.5 border-t border-[#232723] pt-2.5 text-[12px] leading-snug text-[#6f776f]">
            {PAPER_HANDS_TAX_DISCLOSURE} Claimants see this before their
            first sell, not only here.
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** The 404 hybrid: TWO rates, because it is two venues in one product.
 *
 *  Founder 2026-10-13: "the 1% applies to NFT-side transactions, while pool
 *  transactions use the 1.3% chain fee. The hybrid panel should show both
 *  rates clearly."
 *
 *  The pool side INHERITS the chain's split rather than carrying its own — so
 *  it reads the same /api/launchpad/chains feed the Coins tab does, and a
 *  correction to either chain's split reaches this panel without a second
 *  edit. Solana fees on Solana, EVM fees on Robinhood.
 *
 *  ⚠️ THE 1% IS NOT IN fees.ts, AND IT IS THE ONLY TYPED NUMBER ON THIS PAGE.
 *  Every other figure here is read. This one is a founder decision with no
 *  tier behind it yet — `GAP_NFT_FEE_MODEL` is the repo's open question for
 *  exactly this, and the 404 spec's D35 close proposes a tier PAIR in
 *  fees.ts on the launched-with-us axis rather than a constant in component
 *  code. When that tier lands, delete this constant and read it.
 *
 *  ⚠️ DO NOT SOFTEN THE NOTICE BELOW. The 404 contract is specified, not
 *  deployed, and the peg has no data model — lib/marketplace/peg.ts verifies
 *  that four ways. A create form that looks live for a product that cannot be
 *  created is the worst thing on this page. */
const HYBRID_NFT_FEE_LABEL = "1.00%";

function HybridMechanics({
  chain,
  info,
}: {
  chain: Chain;
  info: LaunchChainInfo | null;
}) {
  return (
    <>
      <ul className="grid gap-1.5">
        <Mech label="Peg" value={"One collection \u21c4 one token"} />
        <Mech
          label="Mechanic"
          value={"Escrow the NFT, hold the tokens \u2014 return the tokens, the NFT comes back"}
        />
      </ul>

      {/* The two rates, side by side — which venue a trade touches decides
          which one it pays, so neither is "the" fee and showing one would
          misprice half the product. */}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <div className="text-[11.5px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
            NFT side
          </div>
          <div className="mt-1 text-[17px] font-extrabold tabular-nums text-white">
            {HYBRID_NFT_FEE_LABEL}
          </div>
          <div className="mt-0.5 text-[12px] leading-snug text-[#6f776f]">
            Buying or selling the NFT itself.
          </div>
        </div>

        <div className="rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <div className="text-[11.5px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
            Into the pool
          </div>
          <div className="mt-1 text-[17px] font-extrabold tabular-nums text-white">
            {info ? info.fees.total : "\u2014"}
          </div>
          <div className="mt-0.5 text-[12px] leading-snug text-[#6f776f]">
            {CHAIN_LABEL[chain]}&rsquo;s trade fee, inherited.
          </div>
        </div>
      </div>

      {/* The inherited split, spelled out — "1.3%" alone does not tell a
          creator what their share of it is, which is the number they are
          actually deciding on. */}
      {info ? (
        <dl className="mt-2.5 grid gap-1.5">
          <SplitRow label="You (creator)" value={info.fees.creator} />
          <SplitRow label="Liquidity providers" value={LP_LABEL} />
          <SplitRow label="Sigma" value={info.fees.platform} />
        </dl>
      ) : null}

      <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] p-2.5">
        <AlertTriangle size={13} className="mt-px shrink-0 text-amber-400" />
        <p className="text-[12.5px] leading-snug text-amber-200/90">
          <span className="font-bold">Not launchable yet.</span> The 404
          contract is specified but not deployed, and the token&#8644;collection
          peg has no home in the data model — so nothing here can be created
          today. The form is live so the terms can be read.
        </p>
      </div>
    </>
  );
}

function SplitRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[13px] text-[#c7cec7]">{label}</dt>
      <dd className="shrink-0 text-[13.5px] font-bold tabular-nums text-white">
        {value}
      </dd>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   SMALL PARTS
   ══════════════════════════════════════════════════════════════════════ */

const INPUT =
  "w-full rounded-xl border border-[#232723] bg-[#1e221e] px-3 py-2.5 text-[14.5px] text-white placeholder:text-[#5c635c] focus:border-green-400/50 focus:outline-none disabled:cursor-not-allowed";

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-1.5 text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
      {children}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label
        htmlFor={htmlFor}
        className="mb-1.5 block text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]"
      >
        {label}
      </label>
      {children}
    </div>
  );
}

function Mech({
  label,
  value,
  muted,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="text-[13px] text-[#c7cec7]">{label}</span>
      {/* min-w-0, not shrink-0: a sentence-long value (the Hybrid "Mechanic"
          row) wraps inside the column instead of widening the page. */}
      <span
        className={cn(
          "min-w-0 text-right text-[13px] font-semibold",
          muted ? "text-[#6f776f]" : "text-white"
        )}
      >
        {value}
      </span>
    </li>
  );
}

/** Exported for the loading skeleton's sake — it mirrors this spinner so the
 *  fallback and the real console agree. */
export function CreateConsoleSpinner() {
  return (
    <div className="flex h-full items-center justify-center text-[#8a938a]">
      <Loader2 size={16} className="animate-spin" />
    </div>
  );
}
