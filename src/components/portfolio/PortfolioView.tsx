"use client";

// PortfolioView — the client view for /portfolio. Shares the Diamond / Live page
// layout grammar: a max-w column, a title + right-side control header row, then a
// net-worth hero, KPI tiles, the section tabs, and the active panel beneath.
//
// Real where it's wired: the SOL / USDC balances + wallet address come live from
// useSigmaWallet, and the Green Diamond balance is the viewer's real persisted
// count (passed from the server shell). The holdings / LP / activity sections are
// the demo fallback until their read layers land — flagged with a "Preview data"
// chip per the agreed plan. No funds move here; Deposit hands off to the wallet.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Gem,
  History,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { tryFundWallet, useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { WithdrawModal } from "@/components/wallet/WithdrawModal";
import { FundWalletModal } from "@/components/wallet/FundWalletModal";
import {
  useLedgerBalance,
  microUsdToDisplay,
  invalidateLedgerBalance,
} from "@/lib/ledger/useLedgerBalance";
import { usePositions, invalidatePositions } from "@/lib/execution/usePositions";
import { formatUsd, formatUsd2, formatPct, deltaColor } from "@/lib/portfolio/format";
import type {
  PortfolioData,
  TokenHoldingVM,
  LpPositionVM,
  ActivityVM,
  CollectibleVM,
} from "@/lib/portfolio/types";
import { InlineError } from "@/components/wallet/PanelDashboardTab";
import type { DashboardData } from "@/lib/dashboard/types";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { ManagedListsSection } from "@/components/dashboard/ManagedListsSection";
import { PortfolioTabs, type PortfolioTab } from "./PortfolioTabs";
import { DashboardModeSwitch, type DashboardMode } from "./DashboardModeSwitch";
import { PortfolioShareMenu } from "./PortfolioShareMenu";
import {
  OverviewPanel,
  TokensPanel,
  DiamondsPanel,
  CollectiblesPanel,
  LiquidityPanel,
  ActivityPanel,
} from "./PortfolioPanels";

/** The allocation buckets, in legend order, with their accent colours.
 *  "positions" is holdings on Base / BNB / Robinhood — teal keeps it clearly
 *  distinct from the green Sigma-token slice it sits next to. */
const ALLOC_COLORS = {
  tokens: "74,222,128",
  liquid: "96,165,250",
  lp: "167,139,250",
  diamonds: "251,191,36",
  positions: "45,212,191",
} as const;

/** ONE scale factor per block (app-wide responsive rule: the same design,
 *  smaller — never a breakpoint re-flow). `outerRef` goes on an unzoomed
 *  full-width measuring box, `innerRef` + `style` on the block inside it.
 *  The block's design width comes from its OWN content (`measureDesign`,
 *  read in unzoomed px — offsetWidth ignores an ancestor's zoom), so a long
 *  real figure widens the design instead of overflowing its tile. Under that
 *  width the block keeps its design width and zooms by k = available / design
 *  (CSS zoom scales type, gaps, padding, radii, icons and the block height
 *  together, so the aspect holds). `--hair` divides the 1px borders back by k
 *  so hairlines stay 1px. At or above the design width nothing changes —
 *  desktop renders exactly as before. Below the floor the block stops
 *  shrinking and `clipped` lets the measuring box scroll sideways rather than
 *  cut the last tile off. */
function useRowZoom(measureDesign: (inner: HTMLDivElement) => number) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ k: 1, designW: 0, clipped: false });
  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      const avail = outer.clientWidth;
      const designW = Math.ceil(measureDesign(inner));
      const k =
        avail > 0 && designW > avail ? Math.max(0.4, avail / designW) : 1;
      const clipped = k < 1 && designW * k > avail + 0.5;
      setFit((prev) =>
        Math.abs(prev.k - k) > 0.001 ||
        prev.designW !== designW ||
        prev.clipped !== clipped
          ? { k, designW, clipped }
          : prev
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(inner);
    inner
      .querySelectorAll<HTMLElement>("[data-fit-measure]")
      .forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [measureDesign]);
  const { k, designW, clipped } = fit;
  const style: CSSProperties | undefined =
    k < 1
      ? ({ width: designW, zoom: k, "--hair": `${1 / k}px` } as CSSProperties)
      : undefined;
  return { outerRef, innerRef, style, clipped };
}

/** Header row (wordmark + wallet chip + refresh) on one line: its design
 *  width is the wordmark, the 12px gap and the chip cluster at their natural
 *  widths — whatever the chip currently says ("Not connected" or an
 *  address) — so it only zooms when the row genuinely does not fit. */
function headerDesignW(inner: HTMLDivElement): number {
  let w = 0;
  inner
    .querySelectorAll<HTMLElement>(":scope > [data-fit-measure]")
    .forEach((el) => (w += el.offsetWidth));
  return w + 12;
}

/** The five KPI tiles in one row (the desktop arrangement). Each tile must
 *  hold the widest of the five figures on one line, so the row's design width
 *  is five of those tiles (figure + 2×12px padding + 2×1px border) plus four
 *  8px gaps — never less than 600px, the width the "—" placeholders and the
 *  labels need. A "$123,456" or a 7-digit diamond count therefore widens the
 *  design (smaller k) instead of running into the next tile. */
const KPI_MIN_DESIGN_W = 600;
function kpiDesignW(inner: HTMLDivElement): number {
  let widest = 0;
  inner
    .querySelectorAll<HTMLElement>("[data-fit-measure]")
    .forEach((el) => (widest = Math.max(widest, el.offsetWidth)));
  return Math.max(KPI_MIN_DESIGN_W, 5 * (widest + 24 + 2) + 4 * 8);
}

export function PortfolioView({
  data,
  creator,
  creatorRevenue,
  rewards,
  founderTools,
}: {
  data: PortfolioData;
  /** The creator hub's view model, from lib/dashboard/loadCreatorHub. This page
   *  renders BOTH halves under one "Dashboard" heading (founder, 2026-10-09).
   *
   *  ⚠️ KEPT AS A SEPARATE PROP, NEVER SPREAD INTO `data`. The two view models
   *  each carry their own `demo` boolean and their own money fields with
   *  different meanings; merging them would make one half's "Preview data" chip
   *  speak for the other half's figures, which is exactly the misread the
   *  USD-first rule exists to prevent. */
  creator: DashboardData;
  /** Server-rendered <CreatorRevenueSections />. DEMO_MODE-only by
   *  construction — renders nothing with the flag off. (The Managed lists box
   *  that used to sit inside it is real since 2026-10-17 and is mounted below
   *  from `creator` directly — it needs no server-only data.) */
  creatorRevenue?: React.ReactNode;
  /** The Rewards tab's body — the referrals screen, rendered server-side by
   *  the host so its badge attribution runs where the Prisma lives. Same slot
   *  pattern as `creatorRevenue`. */
  rewards?: React.ReactNode;
  /** Server-rendered <FounderToolsSection />, or null for a non-founder.
   *
   *  ⚠️ A SLOT, NOT A BOOLEAN, AND THAT IS THE POINT. This component is
   *  "use client". A `founder` boolean branched on here would ship the entire
   *  founder-tools subtree to every visitor's bundle and move the gate to the
   *  client; rendering it on the server and passing the node means a
   *  non-founder is never sent the markup. Do not "simplify" this to a flag. */
  founderTools?: React.ReactNode;
}) {
  // Which half of the merged surface is showing. Holdings opens the page: it is
  // the half every signed-in user has, while the creator half is empty for
  // anyone who has never launched a token.
  const [mode, setMode] = useState<DashboardMode>("holdings");
  const [tab, setTab] = useState<PortfolioTab>("overview");
  const headerFit = useRowZoom(headerDesignW);
  const kpiFit = useRowZoom(kpiDesignW);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  // Fallback when Privy's on-ramp refuses: the send-crypto address sheet.
  const [fundOpen, setFundOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const wallet = useSigmaWallet();
  const { price: livePrice } = useSolUsd();
  // The viewer's demo switch. `data` is the sample under it and the EMPTY view
  // model without it (portfolio/page.tsx reads the same switch on the server).
  const demo = useDemoMode();

  // Value SOL at the LIVE oracle price; fall back to the demo reference only
  // when the oracle is unreachable (never price a real balance at the fake
  // $152 that lib/portfolio/demo.ts carries for its sample figures).
  // ⚠️ NEVER `livePrice ?? data.solUsd` ON THE LIVE PATH.
  // `data` is NOT sample-only — portfolio/page.tsx always passes
  // getPortfolioDemo(), which carries solUsd: 152 under BOTH flag states. And
  // /api/oracle/sol-usd answers {usd:null} with HTTP 200 and s-maxage=60 on an
  // upstream 429, so every client holds null for the whole window. The old
  // fallback therefore priced a REAL balance at the fake $152 — hero,
  // allocation ring and Collectibles floor — with no "Preview data" chip,
  // because viewData.demo is false on the real path. A user could then share
  // that fabricated net worth to their timeline from the hero ⋯ menu.
  //
  // The comment that used to sit here said "never price a real balance at the
  // fake $152" while the line below it did exactly that. Every sibling
  // consumer of this hook already fails closed (WithdrawModal:217,
  // SigmaWalletSection:202, DiamondHero:218); this was the outlier.
  //
  // null now propagates to liquidUsd -> total, and the render sites fall to the
  // "—" the USD-first rule requires. The sample path keeps data.solUsd.
  const solUsd = livePrice;

  // A wallet that is ready but EMPTY (the usual case on a dev cluster) reports
  // 0.00 SOL / 0 USDC. With the demo switch off that zero is the truth and is
  // shown. Under the switch it would zero out the Liquid KPI and a fifth of the
  // hero on a page whose every other figure is a sample, so the sample balances
  // stand in instead — and `demo` stays true, so the "Preview data" chip stays up.
  // ── THE USDC LEG COMES FROM THE LEDGER, NOT THE CHAIN ──
  // `wallet.usdcBalance` is an on-chain read through solanaConfig.ts, which is
  // network-aware and DEFAULTS TO DEVNET (NEXT_PUBLIC_SOLANA_NETWORK=devnet,
  // NEXT_PUBLIC_USDC_MINT = the devnet mint) while the USD ledger is MAINNET.
  // So this page reported $0 to a user holding real money — it was reading a
  // devnet wallet that has never held anything.
  //
  // It is also the wrong question: a unified USD balance is not one chain's
  // token balance. Reading the ledger makes this figure chain-agnostic, so a
  // Base deposit lands here the moment it promotes. SOL stays a wallet read —
  // SOL is not a ledger asset.
  const ledger = useLedgerBalance();
  const ledgerUsd = ledger.balance ? microUsdToDisplay(ledger.balance.available) : 0;

  // ── CROSS-CHAIN POSITIONS: A SIBLING TERM, NEVER PART OF `ledgerUsd` ──
  // `ledgerUsd` is the SPENDABLE figure. WithdrawModal derives its Max from the
  // very same expression, so folding an estimate into it would let someone try
  // to withdraw the market value of a token they still hold. This stays a
  // separate summand that reaches `total` and nothing else.
  const positions = usePositions();
  const positionsUsd = positions.totals
    ? Number(positions.totals.valuedMicroUsd) / 1e6
    : 0;
  const unvaluedPositions = positions.totals?.unvaluedCount ?? 0;

  const walletReady = wallet.ready && wallet.solBalance != null;
  const walletFunded =
    walletReady && (wallet.solBalance! > 0 || ledgerUsd > 0);
  const live = demo ? walletFunded : walletReady;
  // A REAL balance is always priced at the live oracle. The SAMPLE balance is
  // priced at the sample's own reference — every other figure on the page
  // (token positions, presale contributions, the collectible bag) was computed
  // at that same reference, so mixing a live SOL price into one leg moved the
  // hero by tens of thousands while nothing else budged. With the switch off
  // there is no sample: until the wallet read lands the liquid leg is UNKNOWN
  // (null → "—"), never sample dollars and never a confident $0.
  const liquidUsd: number | null = live
    ? solUsd != null
      ? wallet.solBalance! * solUsd + ledgerUsd
      : null
    : demo
      ? data.liquid.solAmount * data.solUsd + data.liquid.usdcUsd
      : null;

  // Real read layers for the connected wallet (null = not loaded yet → demo
  // sample). Holdings + LP are enumerated on-chain, activity from the indexed
  // trades, collectibles from the DAS index; empty is a valid real result. All
  // four load together so the whole page flips from sample → real at once.
  const [real, setReal] = useState<null | {
    tokens: TokenHoldingVM[];
    lpPositions: LpPositionVM[];
    activity: ActivityVM[];
    collectibles: CollectibleVM[];
  }>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  // The collectibles leg fails ON ITS OWN. Its route answers 502 when the DAS
  // index or the Mint catalog read fails — a third-party index and an
  // ops-gated read, so the likeliest outage on the page. Folding it into the
  // all-or-nothing rule below blanked net worth, Tokens, Liquidity and
  // Activity over a collectibles hiccup; now the three money legs commit and
  // only the Collectibles slice shows its own error + Retry.
  const [collectiblesFailed, setCollectiblesFailed] = useState(false);
  const [collectiblesNonce, setCollectiblesNonce] = useState(0);
  useEffect(() => {
    if (!wallet.ready || !wallet.address) {
      setReal(null);
      setLoadFailed(false);
      setCollectiblesFailed(false);
      return;
    }
    let cancelled = false;
    const owner = wallet.address;
    const get = (p: string) =>
      // No ?owner= — these are session-scoped now, covering every wallet on
      // the account so the on-chain legs and the ledger describe one subject.
      fetch(`/api/portfolio/${p}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    void Promise.all([
      get("holdings"),
      get("lp"),
      get("activity"),
      get("collectibles"),
    ]).then(([h, l, a, c]) => {
      if (cancelled) return;
      // A failed fetch (network error / non-2xx) resolves null. That is
      // an ERROR, not an empty portfolio: keep whatever we last showed
      // (a previous real load, or the demo sample with its "Preview
      // data" chip) and surface an inline error + Retry — mirroring
      // PanelDashboardTab's summaryFailed rule instead of silently
      // asserting "no holdings" as authoritative fact.
      if (h == null || l == null || a == null) {
        // Under the viewer's demo switch the sample is still on screen and is
        // the point of the page — a red "couldn't load" banner over a working
        // preview is noise, so the failure is swallowed and the sample simply
        // stays. Switch off, the banner + Retry behave exactly as before.
        setLoadFailed(!demo);
        return;
      }
      setLoadFailed(false);
      // Collectibles-only failure: commit the rest, keep the last collectibles
      // we showed (none on a first load), flag the slice. Under the demo
      // switch the sample collectibles stay on screen, so no error there.
      setCollectiblesFailed(c == null && !demo);
      setReal((prev) => ({
        tokens: Array.isArray(h?.tokens) ? h.tokens : [],
        lpPositions: Array.isArray(l?.lpPositions) ? l.lpPositions : [],
        activity: Array.isArray(a?.activity) ? a.activity : [],
        collectibles:
          c == null
            ? (prev?.collectibles ?? [])
            : Array.isArray(c?.collectibles)
              ? c.collectibles
              : [],
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [wallet.ready, wallet.address, loadNonce, demo]);

  // Collectibles-only Retry: refetches just that leg and patches it in, so a
  // retry never re-reads (or re-risks) the legs that already loaded.
  useEffect(() => {
    if (collectiblesNonce === 0 || !wallet.ready || !wallet.address) return;
    let cancelled = false;
    void fetch("/api/portfolio/collectibles")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((c) => {
        if (cancelled) return;
        if (c == null) {
          setCollectiblesFailed(!demo);
          return;
        }
        setCollectiblesFailed(false);
        setReal((prev) =>
          prev
            ? {
                ...prev,
                collectibles: Array.isArray(c?.collectibles)
                  ? c.collectibles
                  : [],
              }
            : prev
        );
      });
    return () => {
      cancelled = true;
    };
  }, [collectiblesNonce, wallet.ready, wallet.address, demo]);
  const retryCollectibles = collectiblesFailed
    ? () => setCollectiblesNonce((n) => n + 1)
    : undefined;

  // Effective view data: the real read layers replace the demo sample once
  // loaded. Collectibles aren't USD-valued yet (needs a diamond floor feed), so
  // on the real path they don't contribute to net worth.
  //
  // ⚠️ THE BLANK-PAGE TRAP. All four routes answer honestly with `[]` for a
  // wallet that holds nothing — which is every wallet on the dev cluster. The
  // unconditional swap below therefore replaced the whole sample with four
  // empty arrays the moment a wallet connected, and /portfolio rendered $0.00
  // net worth and six empty states. Under the viewer's demo switch each slice
  // is now adopted ONLY when it actually has rows, and `demo` stays true while
  // any slice is still the sample, so the "Preview data" chip never claims
  // sample rows are the user's real positions. With the switch off the swap is
  // unchanged: real wins outright, empty included.
  const viewData: PortfolioData = useMemo(() => {
    // ── FIXTURE MONEY MUST NEVER RENDER WITHOUT ITS LABEL ──
    // `liquidUsd` falls back to sample dollars whenever `live` is false, and
    // `live` is false whenever the DEVNET SOL read returns null — which happens
    // on a transient RPC failure just as readily as before the first read
    // lands. The "Preview data" chip, meanwhile, was derived only from the four
    // /api/portfolio/* reads, which are independent server-side fetches.
    //
    // So the two disagreed: those reads could succeed (chip off, demo:false)
    // while the SOL read failed (fixture liquid on). A signed-in user then saw
    // 128.4 SOL + $12,840 of money belonging to nobody, presented as theirs,
    // with no indication whatsoever — and, with DEMO_MODE off, that is exactly
    // $32,356.80 of fiction in a figure the share menu posts to the timeline.
    //
    // Tying the chip to the SAME predicate as the fallback makes that state
    // unrepresentable: if the liquid leg is sample, the page says so. With the
    // demo switch off the leg is never sample (it is "—" until the read lands).
    const liquidIsSample = demo && !live;
    if (!real) return data;
    const allReal: PortfolioData = {
      ...data,
      tokens: real.tokens,
      lpPositions: real.lpPositions,
      activity: real.activity,
      collectibles: real.collectibles,
      collectiblesValueUsd: 0,
      collectiblesFloorSol: 0,
      // No cost-basis or earnings source behind the real read layers.
      pnl: undefined,
      rewards: undefined,
      // NOT a flat false any more — the liquid leg can still be sample here.
      demo: liquidIsSample,
    };
    if (!demo) return allReal;

    const tokensReal = real.tokens.length > 0;
    const lpReal = real.lpPositions.length > 0;
    const activityReal = real.activity.length > 0;
    const collectiblesReal = real.collectibles.length > 0;
    const anySample =
      !tokensReal || !lpReal || !activityReal || !collectiblesReal;
    return {
      ...data,
      tokens: tokensReal ? real.tokens : data.tokens,
      lpPositions: lpReal ? real.lpPositions : data.lpPositions,
      activity: activityReal ? real.activity : data.activity,
      collectibles: collectiblesReal ? real.collectibles : data.collectibles,
      collectiblesValueUsd: collectiblesReal ? 0 : data.collectiblesValueUsd,
      collectiblesFloorSol: collectiblesReal ? 0 : data.collectiblesFloorSol,
      // P&L / rewards belong to the sample positions; drop them the moment the
      // holdings are the user's own, so no invented cost basis is attached to
      // a real balance.
      pnl: tokensReal ? undefined : data.pnl,
      rewards: tokensReal ? undefined : data.rewards,
      demo: anySample || liquidIsSample,
    };
  }, [real, data, live, demo]);
  const tokens = viewData.tokens;
  // Switch off and the real reads not in (still loading, no wallet, or failed):
  // `data` is the EMPTY view model, so a tile reading "$0" / "0 pools" would
  // claim the user holds nothing. Unknown renders "—" instead — in the tiles,
  // the hero total (and so the share menu), and the data-backed panels.
  const unread = !demo && real == null;
  // A wallet is connected, so the reads are in flight or failed — not "no
  // wallet". The panels show a loading / couldn't-load card rather than the
  // empty model's confident "No token holdings yet".
  const holdingsPending = unread && !!wallet.address;

  // UNPRICED holdings (no indexed price yet — TokenHoldingVM.unpriced) carry 0
  // placeholders, not values. They stay OUT of the sum and the weighted change,
  // and the hero says so ("Excludes …") rather than folding in a fake $0.
  const unpricedTokens = useMemo(
    () => tokens.filter((t) => t.unpriced).length,
    [tokens]
  );
  const tokensUsd = useMemo(
    () => tokens.reduce((s, t) => (t.unpriced ? s : s + t.valueUsd), 0),
    [tokens]
  );
  const tokenChange = useMemo(() => {
    if (tokensUsd === 0) return 0;
    return (
      tokens.reduce((s, t) => (t.unpriced ? s : s + t.valueUsd * t.change24hPct), 0) /
      tokensUsd
    );
  }, [tokens, tokensUsd]);
  // null = at least one LP position could not be valued (oracle down). Folding
  // it in as 0 would shorten net worth by the whole LP leg while the headline
  // still read like a complete figure — the same failure the liquid leg above
  // already refuses.
  const lpUsd = useMemo<number | null>(
    () =>
      viewData.lpPositions.some((p) => p.valueUsd == null)
        ? null
        : viewData.lpPositions.reduce((s, p) => s + (p.valueUsd ?? 0), 0),
    [viewData.lpPositions]
  );
  const diamondsUsd = viewData.collectiblesValueUsd;
  // Positions are REAL mainnet holdings. They join the total only on the live
  // path — adding real money to the sample figures would produce a number that
  // is neither, and the sample path is also what a failed devnet SOL read falls
  // back to.
  const positionsTerm = live ? positionsUsd : 0;
  // Unknown SOL price -> unknown net worth. Better an em dash than a number
  // that is wrong by the whole SOL leg. Same rule for an unvalued LP leg: the
  // oracle can fail for /api/portfolio/lp in a window where the client's own
  // solUsd read succeeded, so the two are checked separately.
  // Unread holdings are unknown too: with the switch off, tokensUsd / lpUsd are
  // the EMPTY model's zeros until the reads land, and a total built on them
  // would be a confident, shareable net worth missing every token and LP leg.
  const total: number | null =
    unread || liquidUsd == null || lpUsd == null
      ? null
      : liquidUsd + tokensUsd + lpUsd + diamondsUsd + positionsTerm;

  // ── WHAT THIS NUMBER IS NOT ──
  // The headline claims to be net worth, so anything it silently omits has to be
  // said out loud. Two things can be missing:
  //   1. positions we could not value (no pool, no exchange, RPC down), and
  //   2. the ledger balance itself while it is still loading or has failed —
  //      `ledgerUsd` coerces null to 0, so the hero would otherwise print a
  //      confident figure with the entire USD balance missing from it. The KPI
  //      tile below already renders "—" for exactly that case; the hero did not.
  const incomplete: string[] = [];
  if (live && (ledger.loading || ledger.error)) {
    incomplete.push(
      ledger.error
        ? "your USD balance, which couldn't be loaded"
        : "your USD balance, which is still loading"
    );
  } else if (live && !ledger.balance) {
    // ── THE 401 HOLE ──
    // useLedgerBalance treats a 401 as "signed out, not an error worth
    // showing": it returns null with error === null and loading === false. The
    // check above therefore stays silent while `ledgerUsd` is a coerced 0, so a
    // user whose session went stale lost their ENTIRE USD balance out of the
    // headline without a word. It is the most likely real failure of the three.
    incomplete.push("your USD balance — your session may have expired");
  }
  if (live && solUsd == null) {
    incomplete.push("the live SOL price, which couldn't be loaded");
  }
  if (unread && live) {
    incomplete.push(
      loadFailed
        ? "your token and LP holdings, which couldn't be loaded"
        : "your token and LP holdings, which are still loading"
    );
  }
  if (lpUsd == null) {
    // Without this the hero can show a bare "—" with no reason attached, in the
    // one case where the client's own oracle read succeeded and only the LP
    // route's did not.
    incomplete.push("the value of your LP positions, which couldn't be priced");
  }
  if (!unread && unpricedTokens > 0) {
    incomplete.push(
      `${unpricedTokens} token${unpricedTokens === 1 ? "" : "s"} that ${
        unpricedTokens === 1 ? "isn't" : "aren't"
      } priced yet`
    );
  }
  if (live && unvaluedPositions > 0) {
    incomplete.push(
      `${unvaluedPositions} position${unvaluedPositions === 1 ? "" : "s"} we couldn't value`
    );
  }

  // Allocation segments (percent of net worth), legend order.
  const segments = [
    { key: "tokens" as const, label: "Tokens", usd: tokensUsd },
    { key: "liquid" as const, label: "USD + SOL", usd: liquidUsd ?? 0 },
    { key: "lp" as const, label: "LP", usd: lpUsd ?? 0 },
    { key: "diamonds" as const, label: "Diamonds", usd: diamondsUsd },
    { key: "positions" as const, label: "Other chains", usd: positionsTerm },
  ]
    // A slice worth nothing is noise in a four-colour ring; drop it rather than
    // render a 0% legend entry for users who hold nothing off Solana.
    .filter((s) => s.usd > 0 || s.key !== "positions")
    .map((s) => ({ ...s, pct: total != null && total > 0 ? (s.usd / total) * 100 : 0 }));

  const address = wallet.address;
  const shortAddr = address
    ? `${address.slice(0, 4)}…${address.slice(-4)}`
    : "Not connected";

  const copyAddr = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard blocked — no-op */
    }
  };

  // 24h change: the demo sample carries a fixture figure, but no real
  // change feed exists yet — on the real path the pill (and the share
  // text's pct) is hidden rather than pairing real dollars with a
  // fabricated daily move.
  const change24hPct = viewData.demo ? viewData.change24hPct : null;
  const up = (change24hPct ?? 0) >= 0;

  // Shareable snapshot for the hero ⋯ menu (Post / Quote / Send via DM).
  // Null when the net worth could not be computed — which is also the
  // condition that hides the menu, so the two can never disagree.
  const shareSummary = total == null ? null : {
    netWorthUsd: total,
    change24hPct,
    segments: segments.map((s) => ({
      label: s.label,
      pct: s.pct,
      rgb: ALLOC_COLORS[s.key],
    })),
    isDemo: viewData.demo,
  };

  return (
    // ⚠️ 1280, NOT 1600 (founder, 2026-10-09: "don't stretch just because
    // there's room"). At 1600 a four-column KPI grid put ~380px of air inside
    // every tile and the launches rows ran the full width of a 27" display,
    // which is the "stretched out" complaint. 1280 is the widest this content
    // reads as composed rather than spread.
    // ⚠️ MIRRORED in portfolio/loading.tsx — change both or the page jumps.
    // ⚠️ THE GROUND IS #0e100e — THE LEFT NAV'S COLOUR (founder flip,
    // 2026-10-10: "the left nav's background becomes the dashboard's
    // middle-column background, and the dashboard's current charcoal becomes
    // the bubble colour").
    //
    // So the nav rail and this page now share ONE ground and the seam between
    // them disappears, while #151815 — the trading-modal charcoal this page
    // wore for a day — moved to the Σ wallet bubble (PortfolioPanel), which
    // is the thing that should read as floating above the page.
    //
    // Cards still paint NO fill. They sit on this ground and are defined by
    // their #232723 edge; that is unchanged by the flip and is still what
    // keeps the surface one tone rather than boxes-on-a-darker-page.
    //
    // `-mx-4 px-4` cancels <main>'s own px-4 exactly (AppShell.tsx:518) so the
    // charcoal runs to the full width of the content area instead of stopping
    // at the column. Static, unlike FullMainBleed's measured version — there
    // is nothing to measure for a background, and no first-paint flash.
    <div className="-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4">
      <div className="mx-auto max-w-[1280px]">
      {/* ── Header row: wordmark + live wallet chip ── */}
      {/* Measuring box; the row inside zooms by k when the wordmark + chip
          cluster no longer fit side by side, so the wallet chip stays on the
          wordmark's line instead of wrapping. */}
      <div
        ref={headerFit.outerRef}
        className={cn("mb-3", headerFit.clipped && "overflow-x-auto")}
      >
      <div
        ref={headerFit.innerRef}
        style={headerFit.style}
        className="flex items-center gap-x-3 gap-y-2"
      >
        <div data-fit-measure className="flex shrink-0 items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center avatar-square bg-green-400/15 text-green-300">
            <Wallet size={20} />
          </span>
          {/* "Dashboard", not "Portfolio" — this page is the single surface
              the nav row of that name opens, and it now carries the creator
              hub too. The ROUTE is still /portfolio; only the label moved. */}
          <h1 className="text-[22px] font-black tracking-[0.04em] text-white">Dashboard</h1>
        </div>
        <div data-fit-measure className="ml-auto flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={copyAddr}
            disabled={!address}
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-[#232723] [border-width:var(--hair,1px)] px-3 text-[13px] font-semibold text-ink-300 transition-colors hover:bg-[#1e221e] disabled:cursor-default disabled:opacity-70"
          >
            <Wallet size={15} className="text-ink-400" />
            <span className="tabular-nums">{shortAddr}</span>
            {copied ? (
              <Check size={14} className="text-green-400" />
            ) : (
              <Copy size={14} className="text-ink-400" />
            )}
          </button>
          <button
            type="button"
            // Refresh EVERYTHING the page read, not just SOL: the four
            // /api/portfolio reads (loadNonce), the USD ledger and the
            // cross-chain positions — both behind short shared caches, so
            // those are dropped first or the refresh would reuse them.
            onClick={() => {
              void wallet.refresh();
              setLoadNonce((n) => n + 1);
              invalidateLedgerBalance();
              void ledger.refresh();
              invalidatePositions();
              void positions.refresh();
            }}
            aria-label="Refresh balances"
            className="grid h-9 w-9 place-items-center rounded-xl border border-[#232723] [border-width:var(--hair,1px)] text-ink-300 transition-colors hover:bg-[#1e221e]"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      </div>

      {/* ── Holdings ⇄ Creator ── the top-level scope for the merged
          surface. NOT a tablist: the strip below already is one, and only
          one of the two ever renders, so the page always has exactly one.
          See DashboardModeSwitch for the full reasoning. */}
      <div className="mb-3">
        <DashboardModeSwitch
          value={mode}
          onChange={setMode}
          launchCount={creator.launches.length}
        />
      </div>

      {mode === "holdings" ? (
        <>
      {/* ── Net-worth hero ── round 30 (user): the auto profile-banner
          backdrop is REMOVED — stretching the profile banner behind the
          hero distorted it. The hero is the flat ink-800 surface again;
          the banner itself (profile page etc.) is untouched. */}
      <div className="relative mb-2.5 overflow-hidden rounded-2xl border border-[#232723] bg-[#151815]">
        {/* Share ⋯ — push these stats to the feed or a DM. Pinned to the
            hero's top-right, above the banner scrim. */}
        <div className="absolute right-3 top-3 z-10">
          {/* Sharing is gated on a real total: posting a net worth we could
              not compute is the one place this page's uncertainty would leave
              the app and become a public claim. */}
          {shareSummary ? <PortfolioShareMenu summary={shareSummary} /> : null}
        </div>
        {/* ⚠️ sm:pr-[72px] IS THE ⋯ LANE, AND IT IS ON THE GRID ON PURPOSE.
            The share menu is `absolute right-3 top-3` on the card and 36px
            square, so it owns the top-right 48px. Reserving the lane HERE
            rather than on the allocation column narrows the content box, so
            both 1fr tracks shrink and the second track's whole contents —
            the bar, the legend AND the three buttons — MOVE LEFT together.
            Insetting the column alone only made that column narrower, which
            is why the founder saw the bar still running under the button
            after the previous pass.

            72px, not the ~20px first asked for and not the 40px tried
            second: 20 could not clear a 36px button at a 12px offset at all,
            and 40 cleared it by 6px, which read as "still covering". This
            lands the cluster's right edge 24px clear of the button. */}
        <div className="relative grid gap-2.5 p-3.5 sm:grid-cols-2 sm:pr-[72px]">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-ink-500">
                Net worth
              </span>
              {viewData.demo ? (
                <span className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
                  Preview data
                </span>
              ) : null}
            </div>
            <div className="mt-1 flex items-baseline gap-3">
              {/* 27 -> 36px, +33% (founder 2026-10-11). The CARD does not
                  grow — only the figure. `leading-none` is what keeps the
                  hero's height unchanged at the larger size; without it the
                  line box grows and the card does too. */}
              <span className="text-[36px] font-extrabold leading-none tabular-nums text-white">
                {total == null ? "\u2014" : formatUsd2(total)}
              </span>
              {change24hPct != null && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold",
                    up
                      ? "bg-green-400/14 text-green-400"
                      : "bg-rose-400/14 text-rose-400"
                  )}
                >
                  {up ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                  {formatPct(change24hPct)} · 24h
                </span>
              )}
            </div>
            {incomplete.length > 0 && (
              <div className="mt-1.5 text-[11px] leading-tight text-amber-300/80">
                Excludes {incomplete.join(" and ")}.
              </div>
            )}
          </div>

          {/* Allocation + quick actions.
              The ⋯ clearance now lives on the GRID above (sm:pr-[72px]) —
              see that comment. This column carries NO inset of its own:
              keeping the old sm:pr-10 alongside it would compound to a 112px
              right inset and crush the three flex-1 buttons to ~55px each,
              truncating "Withdraw".

              min-w-0, not `min-w-[230px] flex-1`: both were flexbox
              leftovers from before this became a grid. `flex-1` is inert in
              a grid child, and a 230px floor actively fights minmax(0,1fr)
              — it can push the track past its share once the lane narrows
              the content box, which would put the bar right back under the
              button it was moved out from. */}
          <div className="min-w-0">
            <div className="mb-1.5 text-[11px] text-ink-500">Allocation</div>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-white/10">
              {segments.map((s) => (
                <div
                  key={s.key}
                  style={{ width: `${s.pct}%`, background: `rgb(${ALLOC_COLORS[s.key]})` }}
                />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-400">
              {segments.map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: `rgb(${ALLOC_COLORS[s.key]})` }}
                  />
                  {s.label} {Math.round(s.pct)}%
                </span>
              ))}
            </div>
            <div className="mt-3.5 flex gap-2">
              {/* fundWallet() returns silently with no address (usePrivyWallet
                  asks callers to gate on wallet.address), so a walletless or
                  still-provisioning user gets a disabled button that says why
                  instead of a click that does nothing. */}
              <HeroAction
                icon={<ArrowDownLeft size={15} />}
                label="Deposit"
                onClick={() =>
                  void tryFundWallet(wallet).then((ok) => {
                    if (!ok) setFundOpen(true);
                  })
                }
                disabled={!wallet.address}
                title={wallet.address ? undefined : "Wallet not connected yet"}
              />
              <HeroAction
                icon={<ArrowUpRight size={15} />}
                label="Withdraw"
                onClick={() => setWithdrawOpen(true)}
              />
              <HeroAction icon={<History size={15} />} label="History" onClick={() => setTab("activity")} />
            </div>
          </div>
        </div>
      </div>
      {/* Real-data fetch failure — the shared wallet-panel InlineError
          (same banner both money surfaces use for a failed read). */}
      {loadFailed && (
        <div className="mb-3">
          <InlineError
            message="Couldn't load your portfolio data."
            onRetry={() => setLoadNonce((n) => n + 1)}
          />
        </div>
      )}

      {/* ── KPI tiles ── */}
      {/* One row of five at every width (was 2→3→5 by breakpoint, which left
          a lone Collectibles tile on phones); when the row's design width
          (five tiles each wide enough for the widest figure) does not fit,
          the row zooms by k instead. */}
      <div
        ref={kpiFit.outerRef}
        className={cn("mb-3", kpiFit.clipped && "overflow-x-auto")}
      >
      <div
        ref={kpiFit.innerRef}
        style={kpiFit.style}
        className="grid grid-cols-[repeat(5,minmax(0,1fr))] gap-2"
      >
        <KpiTile
          accent
          label="Liquid · USD + SOL"
          // NEVER render a confident $0 over a read that failed or has not
          // landed. A zero and an unknown look identical to a user, and the
          // conclusion they draw from a zero is "my money is gone" — which is
          // exactly what happened when this tile read a devnet token balance.
          value={
            ledger.error
              ? "—"
              : ledger.loading
                ? "…"
                : liquidUsd == null
                  ? "\u2014"
                  : formatUsd(liquidUsd)
          }
          sub={
            ledger.error ? "balance unavailable — retrying" : "spendable now"
          }
          // Pre-existing: this was unconditionally green, so a FAILED read
          // announced itself in the same colour as a healthy balance. Amber is
          // what this file already uses for incomplete data.
          subClass={ledger.error ? "text-amber-400" : "text-green-400"}
        />
        <KpiTile
          label="Token holdings"
          value={unread ? "\u2014" : formatUsd(tokensUsd)}
          sub={
            unread
              ? "\u2014"
              : unpricedTokens > 0
                ? `${formatPct(tokenChange)} · excl. ${unpricedTokens} unpriced`
                : formatPct(tokenChange)
          }
          subClass={unread ? "text-ink-400" : deltaColor(tokenChange)}
        />
        <KpiTile
          label="LP positions"
          value={unread ? "\u2014" : formatUsd(lpUsd)}
          sub={unread ? "\u2014" : `${viewData.lpPositions.length} pools`}
          subClass="text-ink-400"
        />
        <KpiTile
          label="Green Diamonds"
          value={data.greenDiamonds.toLocaleString()}
          valueIcon={<Gem size={17} />}
          valueClass="text-green-400"
          sub="points"
          subClass="text-ink-400"
        />
        <KpiTile
          label="Collectibles"
          value={
            unread || collectiblesFailed
              ? "\u2014"
              : `${viewData.collectibles.length} NFTs`
          }
          // No diamond floor feed: only the sample carries a floor (> 0). The
          // real path (and the zeroed slot once real collectibles land) is
          // unknown, so "—", never "floor $0.00".
          sub={
            unread || solUsd == null || !(viewData.collectiblesFloorSol > 0)
              ? "floor \u2014"
              : `floor ${formatUsd(viewData.collectiblesFloorSol * solUsd)}`
          }
          subClass="text-amber-400"
        />
      </div>
      </div>

      {/* ── Tabs ── */}
      <div className="mb-3">
        <PortfolioTabs value={tab} onChange={setTab} />
      </div>

      {/* ── Active panel ── Switch off with the reads not in, the data-backed
          tabs would render the EMPTY model's "you hold nothing"; they show the
          pending card instead. Diamonds stays — its balance is real. */}
      {holdingsPending && tab !== "diamonds" ? (
        <HoldingsPending failed={loadFailed} />
      ) : (
        <>
          {tab === "overview" && (
            <OverviewPanel
              data={viewData}
              onTab={setTab}
              onRetryCollectibles={retryCollectibles}
            />
          )}
          {tab === "tokens" && <TokensPanel data={viewData} />}
          {tab === "diamonds" && <DiamondsPanel data={viewData} />}
          {tab === "collectibles" && (
            <CollectiblesPanel
              data={viewData}
              onRetryCollectibles={retryCollectibles}
            />
          )}
          {tab === "liquidity" && <LiquidityPanel data={viewData} />}
          {tab === "activity" && <ActivityPanel data={viewData} />}
        </>
      )}
        </>
      ) : mode === "rewards" ? (
        /* ── REWARDS ── the referrals screen, moved in whole (founder
           2026-10-13): pending rewards plus the breakdown by badge,
           subscription, token, trading and DEX.

           A SLOT, like creatorRevenue, and for the same reason: its badge
           attribution is Prisma that has to run on the server, so the host
           page renders it and hands it down. `contents` keeps this wrapper
           out of layout — it is a boundary, not a box.

           Duplication with the wallet bubble's own referral figures is
           accepted so the tab stands alone (founder's call). */
        <div className="contents">{rewards}</div>
      ) : (
        <>
          {/* ── CREATOR ── the hub that used to be the whole of /dashboard.
              `embedded` drops its own max-w column and its own <h1>; the
              "Create token" CTA survives, since it is the hub's only
              primary action and the shortest path to the launchpad.

              ⚠️ `creator` is passed WHOLE and separate from `data`. The two
              view models each carry their own `demo` flag and their own
              money fields with different meanings, so merging them would
              let one half's "Preview data" chip speak for the other half's
              figures. Keep them apart. */}
          <DashboardView data={creator} embedded />

          {/* Managed lists — Pre-launch · NFTs · Pre-sales (founder
              2026-10-17). A client component fed the hub's own launches, so
              it renders here rather than as a server slot; it is REAL (its
              Pre-launch tab reads the routes and the founder signs), so it is
              not inside the DEMO-only creatorRevenue band either. */}
          <ManagedListsSection launches={creator.launches} demo={creator.demo} />

          {/* Server-rendered slots. Both are DEMO_MODE / founder gated on
              the SERVER — see portfolio/page.tsx. A non-founder is never
              sent the founder-tools markup, which is the whole reason these
              arrive as nodes rather than as a boolean prop. */}
          {/* ⚠️ EACH SLOT IS AN ONLY-CHILD, NOT A BARE SIBLING. These two are
              elements created in a SERVER component (portfolio/page.tsx) and
              handed to this CLIENT component as props. Rendered bare next to
              each other they land in an array child position, and React dev
              warns, every time the Creator branch mounts:

                Each child in a list should have a unique "key" prop.
                Check the render method of `PortfolioView`. It was passed a
                child from PortfolioPreviewPage.

              Wrapping each in its own element makes it that element's single
              child, so there is no array and no key to supply. `contents`
              keeps the wrapper out of layout entirely — it is not a box, it
              is a boundary.

              This does NOT fire on first paint: Holdings is the default mode,
              so the branch only mounts once the switch is clicked. Exactly the
              kind of thing that ships unseen. */}
          <div className="contents">{creatorRevenue}</div>
          <div className="contents">{founderTools}</div>
        </>
      )}

      {/* OUTSIDE both branches on purpose: this portals to document.body and
          signs a real transfer. Scoped to the holdings branch it would
          unmount mid-flow if the user touched the mode switch. */}
      {withdrawOpen && <WithdrawModal onClose={() => setWithdrawOpen(false)} />}
      {fundOpen && (
        <FundWalletModal
          address={wallet.address}
          canApplePay={false}
          onApplePay={() => {}}
          onClose={() => setFundOpen(false)}
        />
      )}
      </div>
    </div>
  );
}

/** The data-backed panels' stand-in while the real reads are loading or have
 *  failed (switch off). Same card as PortfolioPanels' EmptyState, so it reads
 *  as one of the page's own states; the Retry lives on the InlineError above. */
function HoldingsPending({ failed }: { failed: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-ink-800 bg-ink-900/40 py-16 text-center">
      <span className="text-ink-500">
        <Wallet size={22} />
      </span>
      <div className="text-sm font-bold text-white">
        {failed ? "Couldn't load your holdings" : "Loading your holdings…"}
      </div>
      <div className="max-w-xs text-[13px] text-ink-500">
        {failed
          ? "Your tokens, liquidity, activity and collectibles are unavailable right now."
          : "Your tokens, liquidity, activity and collectibles will show up here."}
      </div>
    </div>
  );
}

function HeroAction({
  icon,
  label,
  onClick,
  disabled,
  title,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      /* Green, matching the left nav's Create CTA (founder 2026-10-11).
         ⚠️ green-* CLASSES, NEVER HEX — and this card is otherwise all
         literal hex, so the temptation is real. TwoToneTheme deliberately
         leaves green-300/400/500 alone, and globals.css re-skins those same
         classes green→blue in liquidity mode; a hex fill would opt out of
         that and leave these three buttons green while the Create button
         they are meant to match turned blue.

         text-black, not text-white: white on green-500 is 2.28:1 and fails
         AA outright. Black is 9.2:1 on the fill and 12.06:1 on the hover,
         matching what the Create button already measures. The lucide icons
         inherit currentColor and go black with it.

         The hairline border is dropped — a near-black 1px line around a
         solid green fill reads as a smudge, not an edge. */
      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-green-500 px-2.5 py-1.5 text-[12px] font-extrabold tracking-tight text-black transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 hover:bg-green-400 active:translate-y-0 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:bg-green-500"
    >
      {icon}
      {label}
    </button>
  );
}

function KpiTile({
  label,
  value,
  valueIcon,
  valueClass,
  sub,
  subClass,
  accent,
}: {
  label: string;
  value: string;
  valueIcon?: React.ReactNode;
  valueClass?: string;
  sub: string;
  subClass?: string;
  /** The money tile — the green edge, so "what you've made" is not one of
   *  five identical tiles. One per row; two accents is no accent. */
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border [border-width:var(--hair,1px)] bg-[#151815] p-3",
        accent ? "border-green-400/25 bg-[#151815]" : "border-[#232723]"
      )}
    >
      <div className="truncate text-[11px] text-ink-500">{label}</div>
      <div
        data-fit-measure
        className={cn(
          // 19 -> 25px, +33% (founder 2026-10-11) — Liquid, Token holdings,
          // LP positions, Green Diamonds, Collectibles, all five through this
          // one component. `leading-none` added with the bump: at 19px the
          // default line box fit inside the tile's padding, at 25px it does
          // not and every tile would grow ~6px. The tiles stay the size they
          // are; only the figures grow.
          // w-max + nowrap: the figure is one line at its natural width (it
          // is left-aligned, so nothing moves) and that width is what the
          // row's k is derived from — a long figure never wraps or crosses
          // into the next tile.
          "mt-1 flex w-max items-center gap-1 whitespace-nowrap text-[25px] font-extrabold leading-none tabular-nums",
          valueClass ?? "text-white"
        )}
      >
        {valueIcon}
        {value}
      </div>
      <div className={cn("mt-0.5 text-[11px] font-semibold", subClass ?? "text-ink-400")}>
        {sub}
      </div>
    </div>
  );
}
