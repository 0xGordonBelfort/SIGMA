"use client";

// SigmaTopBar — THE platform-standard top header, extracted for app-wide
// reuse: back square · search (⌘K) · watchlist · ⚡ Quick Buy dropdown ·
// wallet/holdings dropdown · Live Spaces (pulsing listener badge) · Go Live.
// Pixel-matched to the TradeViewV2 TopBar source and iterated on the
// /diamonds-preview design rounds. Pair it with <TwoToneTheme /> so the
// page chrome shares the same green-charcoal palette.
//
// Usage on any page (inside the AppShell content column):
//   <div className="-mx-4 lg:-mt-4">   ← flush against main's px-4/lg:pt-4
//     <SigmaTopBar />
//   </div>
// Pass `search`/`onSearchChange` to wire the field; omit them and the bar
// keeps its own local state.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { FratsChatDropdown } from "@/components/chrome/FratsChatDropdown";
import { BetaHeaderControls } from "@/components/beta/BetaHeaderControls";
import {
  WalletIdentityHeader,
  useWalletMe,
} from "@/components/wallet/WalletIdentityHeader";
import { formatCount } from "@/lib/streams/format";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  useLedgerBalance,
  microUsdToDisplay,
} from "@/lib/ledger/useLedgerBalance";
// ── Click-only surfaces are LAZY ────────────────────────────────────────
// This bar is the PLATFORM header: AppShell mounts one copy on every authed
// route, so anything statically imported here is parsed and evaluated on
// every page in the app. WithdrawModal is a 75 KB / 4-module subtree (wallet
// connect + transfer build) that can only ever appear after two clicks —
// open the wallet dropdown, then Withdraw. TradeSettingsPanel (16 KB) is the
// same story behind the ⚡ button. Both were already gated at render time
// (`withdrawOpen &&`, `settings.modalOpen &&`), so next/dynamic changes only
// WHEN the code is fetched, never what renders. Repo precedent:
// DockSemiExpanded.tsx:78. `withdrawChunk` is also called on pointerenter
// over the Withdraw tile so the chunk is already warm by the click — a lazy
// surface must never turn a live control into a dead one.
const withdrawChunk = () => import("@/components/wallet/WithdrawModal");
const WithdrawModal = dynamic(
  () => withdrawChunk().then((m) => m.WithdrawModal),
  { ssr: false, loading: () => null }
);
import {
  Search,
  ChevronLeft,
  Mic,
  Radio,
  ChevronDown,
  Copy,
  Eye,
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock3,
  Star,
  Wallet,
  Zap,
} from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { useQuickBuy } from "@/lib/quickbuy";
import {
  DockTakeoverFrame,
  TakeoverModalShell,
  useDockOrModal,
} from "@/components/dock/useDockOrModal";
const tradeSettingsChunk = () => import("./TradeSettingsPanel");
const TradeSettingsPanel = dynamic(
  () => tradeSettingsChunk().then((m) => m.TradeSettingsPanel),
  { ssr: false, loading: () => null }
);

/* ── Watchlist dropdown (round 17) — DIVERGENCE from the canonical kit @
   e4d3cfc. When the host passes `watchlist`, the ⭐ button stops being a
   plain onWatchlist trigger and opens a compact panel UNDER the star —
   the same dropdown idiom as the wallet / Quick Buy panels (#151815
   rounded-xl, fixed-inset click-away, big soft shadow) — listing the
   user's starred tokens (art + $ticker + MC + 24h%). Row click opens the
   token (host decides the destination — the Terminal routes to its
   ?v2= trade view); the per-row gold star removes. The host resolves
   mints to display data (the bar stays presentational). ── */
export interface TopBarWatchlistToken {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  emoji: string;
  marketCapUsd: number;
  change24h: number;
}

export interface TopBarWatchlist {
  tokens: TopBarWatchlistToken[];
  /** Row click — open this token (the Terminal pushes its ?v2= view). */
  onOpenToken: (mint: string) => void;
  /** Per-row gold star — remove from the watchlist store. */
  onRemove: (mint: string) => void;
}

function fmtCompactUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/* ── Anchored portal panel for top-bar dropdowns ─────────────────────────
   The bar is `sticky z-50`, which caps every inline child at layer 50 — the
   docked live room (fixed z-[85], LiveRoomController) paints AND hit-tests
   over both the panel and its inset-0 scrim: the menu is hidden and clicks
   over the room can't even dismiss it. Portal to <body> at the shared menu
   tier (scrim z-[209], panel z-[210]) like the bar's other surfaces
   (LiveSpacesDrawer z-[320], WithdrawModal z-[130]).
   Exported for the beta demo switch (BetaHeaderControls), unchanged. */
export function TopBarMenuPortal({
  anchor,
  open,
  onClose,
  align,
  width,
  children,
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  align: "left" | "right";
  width: number;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!open || !anchor) {
      setPos(null);
      return;
    }
    const r = anchor.getBoundingClientRect();
    const raw = align === "right" ? r.right - width : r.left;
    const left = Math.min(Math.max(8, raw), window.innerWidth - width - 8);
    setPos({ left, top: r.bottom + 8 });
  }, [open, anchor, align, width]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // Some hosts mount the bar static (TradeViewV2), so a fixed panel would
    // detach from a scrolled-away trigger — PAGE scroll dismisses. Document
    // scroll ONLY: inner scrollers fire capture-phase scroll constantly
    // (the trending carousel auto-scrolls), and dismissing on those closed
    // the panel the instant it opened.
    const onScroll = (e: Event) => {
      if (e.target !== document && e.target !== document.documentElement) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, { capture: true } as EventListenerOptions);
    };
  }, [open, onClose]);

  if (!open || !pos) return null;
  return createPortal(
    <>
      <button type="button" aria-hidden tabIndex={-1} onClick={onClose} className="fixed inset-0 z-[209] cursor-default" />
      <div ref={panelRef} className="fixed z-[210]" style={{ left: pos.left, top: pos.top, width }}>
        {children}
      </div>
    </>,
    document.body,
  );
}

function WatchlistDropdown({ watchlist }: { watchlist: TopBarWatchlist }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  return (
    <div className="relative shrink-0">
      <button
        ref={btnRef}
        type="button"
        aria-label="Watchlist"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition ${
          open
            ? "border-[#4ade80]/40 bg-[#4ade80]/10 text-white"
            : "border-[#232723] bg-[#161916] text-[#8b938b] hover:text-white"
        }`}
      >
        <Star size={16} />
      </button>

      <TopBarMenuPortal anchor={btnRef.current} open={open} onClose={() => setOpen(false)} align="left" width={290}>
          <div className="overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-2 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
            <div className="flex items-center gap-1.5 px-1.5 pb-1.5 pt-1 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">
              <Star size={11} className="text-yellow-300" />
              Watchlist
            </div>
            {watchlist.tokens.length === 0 ? (
              <div className="px-1.5 pb-2.5 pt-1 text-[12px] font-semibold text-[#8b938b]">
                Nothing starred yet
              </div>
            ) : (
              <div className="max-h-[320px] space-y-0.5 overflow-y-auto">
                {watchlist.tokens.map((t) => {
                  const up = t.change24h >= 0;
                  return (
                    // div[role=button] host with a REAL <button> star inside —
                    // never nest button-in-button (hydration warning).
                    <div
                      key={t.mint}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setOpen(false);
                        watchlist.onOpenToken(t.mint);
                      }}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setOpen(false);
                          watchlist.onOpenToken(t.mint);
                        }
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60"
                    >
                      <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-md bg-[#161916] ring-1 ring-inset ring-white/10">
                        {t.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={t.imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
                        ) : (
                          <span aria-hidden className="text-[15px] leading-none">{t.emoji}</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-extrabold leading-tight text-white">
                          ${t.ticker}
                        </span>
                        <span className="block truncate text-[10.5px] leading-tight text-[#8b938b]">
                          MC {fmtCompactUsd(t.marketCapUsd)}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 text-[11.5px] font-bold tabular-nums ${up ? "text-green-400" : "text-rose-400"}`}
                      >
                        {up ? "+" : ""}
                        {t.change24h.toFixed(1)}%
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          watchlist.onRemove(t.mint);
                        }}
                        aria-label={`Remove $${t.ticker} from watchlist`}
                        title="Remove from watchlist"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-yellow-300 transition hover:bg-white/10 hover:text-yellow-200"
                      >
                        <Star size={13} fill="currentColor" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
      </TopBarMenuPortal>
    </div>
  );
}

/* ── wallet / holdings dropdown — the pump.fun-style balance panel in the
   header palette, per the review screenshot: $ balance pill → YOUR BALANCE
   panel (USD, SOL available, ◆ Green Diamonds, address chip w/ copy) +
   Deposit / Withdraw / History tiles (preview stubs). ── */
function WalletDropdown() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  // Fallback when Privy's on-ramp refuses: the send-crypto address sheet.
  const btnRef = useRef<HTMLButtonElement | null>(null);
  // REAL balances — the kit used to hardcode $3,687 / 24.50 SOL / a fake
  // address for every user. Null-safe outside the app providers (previews):
  // the hook reports ready:false and the pill shows an em dash.
  const wallet = useSigmaWallet();
  const { price: solUsd } = useSolUsd();
  // Identity + Green Diamonds — ONE lazy /api/me read on first open
  // (401 → both stay null and neither renders). The same request now also
  // carries the viewer's banner / avatar / handle and follow counts, so the
  // identity card at the top of this panel costs no extra round trip.
  const me = useWalletMe(open);
  const greenDiamonds = me?.greenDiamonds ?? null;
  // See PortfolioPanel: the USD leg is a LEDGER balance, not a devnet token
  // read. This is the balance bubble shown on every page.
  const topBarLedger = useLedgerBalance();
  // ── A FAILED LEDGER READ IS NOT A ZERO BALANCE ──
  // This coerced to 0 while the guard below checked only solBalance and
  // solUsd, so usdTotal stayed NON-null and the bubble — which is on every
  // page — confidently rendered the SOL leg alone. A user with $4,000 in the
  // ledger and 0.5 SOL saw "$100" after one 500 from /api/ledger/balance, and
  // the dropdown repeated it under the literal label "Available". No error
  // state, persisting until the bar remounted.
  //
  // useLedgerBalance also returns null with error === null on a 401, so a
  // stale session produced the same confident wrong number.
  //
  // Null-propagating instead makes the existing "—" branches in usdLabel and
  // usdFull fire, which is the rule PrimaryWalletCard states verbatim: fail
  // closed, never a false figure.
  const topBarLedgerUsd = topBarLedger.balance
    ? microUsdToDisplay(topBarLedger.balance.available)
    : null;
  const usdTotal =
    wallet.solBalance != null && solUsd != null && topBarLedgerUsd != null
      ? wallet.solBalance * solUsd + topBarLedgerUsd
      : null;
  const usdLabel =
    usdTotal == null
      ? "—"
      : `$${usdTotal.toLocaleString(undefined, {
          minimumFractionDigits: usdTotal >= 1000 ? 0 : 2,
          maximumFractionDigits: usdTotal >= 1000 ? 0 : 2,
        })}`;
  const usdFull =
    usdTotal == null
      ? "—"
      : `$${usdTotal.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;

  const shortAddr = wallet.address
    ? `${wallet.address.slice(0, 4)}...${wallet.address.slice(-5)}`
    : null;
  const TILE =
    "flex flex-col items-start gap-1.5 rounded-xl border border-[#232723] bg-[#161916] px-3.5 py-3 text-left transition hover:border-white/20";
  async function copyAddr() {
    if (!wallet.address) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <div className="relative shrink-0">
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        aria-label="Wallet balance and holdings"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3.5 text-[14px] font-bold text-white transition active:scale-[0.98] ${
          open ? "border-[#4ade80]/40 bg-[#4ade80]/10" : "border-[#232723] bg-[#161916] hover:border-white/20"
        }`}
      >
        {/* Wallet icon (round-14 user ask; the canonical kit @ e4d3cfc used
            a green status dot — divergence). */}
        <Wallet size={15} aria-hidden className="shrink-0 text-green-300" />
        {usdLabel}
        <ChevronDown size={14} className={`text-[#8b938b] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      <TopBarMenuPortal anchor={btnRef.current} open={open} onClose={() => setOpen(false)} align="right" width={320}>
          <div className="overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-4 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
            {/* Identity first — whose wallet this is, before what is in it.
                Absent (signed out / 401) the panel renders exactly as before. */}
            {me && <WalletIdentityHeader me={me} />}
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">Your balance</span>
              <Eye size={13} className="text-[#8b938b]" />
            </div>
            <div className="mt-1 text-[30px] font-extrabold leading-none tracking-tight text-white">{usdFull}</div>
            <div className="mt-1.5 text-[12px] font-semibold text-[#8b938b]">Available</div>
            {greenDiamonds !== null && (
              <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold text-green-300">
                <DiamondGlyph size={13} className="shrink-0" />
                {greenDiamonds.toLocaleString()} Green Diamonds
              </div>
            )}

            {shortAddr && (
              <button
                type="button"
                onClick={copyAddr}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-1.5 font-mono text-[11px] font-bold text-[#8b938b] transition hover:text-white"
              >
                {shortAddr}
                <Copy size={11} />
                {copied ? <span className="text-green-300">copied</span> : null}
              </button>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openFundingSheet();
                }}
                className={TILE}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><ArrowDownToLine size={15} /></span>
                <span className="text-[13px] font-bold text-white">Deposit</span>
                <span className="text-[11px] text-[#8b938b]">Crypto transfer</span>
              </button>
              <button
                type="button"
                onMouseEnter={() => void withdrawChunk()}
                onFocus={() => void withdrawChunk()}
                onClick={() => {
                  setOpen(false);
                  setWithdrawOpen(true);
                }}
                className={TILE}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><ArrowUpFromLine size={15} /></span>
                <span className="text-[13px] font-bold text-white">Withdraw</span>
                <span className="text-[11px] text-[#8b938b]">Send to wallet</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  router.push("/portfolio");
                }}
                className={TILE}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><Clock3 size={15} /></span>
                <span className="text-[13px] font-bold text-white">History</span>
                <span className="text-[11px] text-[#8b938b]">All activity</span>
              </button>
            </div>
          </div>
      </TopBarMenuPortal>
      {withdrawOpen && <WithdrawModal onClose={() => setWithdrawOpen(false)} />}
    </div>
  );
}

/* ── the platform-standard top bar — pixel-matched to TradeViewV2's TopBar
   (back · search w/ ⌘K chips · watchlist clipboard · Live Spaces cluster).
   Same classes/palette as the source; the search input is live here and
   filters every landing section. Live Spaces + watchlist are static preview
   stand-ins (the real cluster mounts LiveSpacesDrawer). ── */
export function SigmaTopBar({
  search,
  onSearchChange,
  searchPlaceholder = "Search for coins and users...",
  onSearchSubmit,
  searchInputRef,
  onBack,
  backLit = false,
  backLabel = "Back",
  onWatchlist,
  watchlist,
  onLiveSpaces,
  liveSpacesCount = 69,
  liveSpacesButtonRef,
  onGoLive,
  onBoost,
  trendingSlot,
}: {
  search?: string;
  onSearchChange?: (v: string) => void;
  /** What the field actually searches. Hosts that rebind the field (the
   *  Launchpad's Liquidity mode filters POOLS) pass their own copy; the
   *  default is the global coins-and-users search. */
  searchPlaceholder?: string;
  /* ── OPTIONAL wiring props — DIVERGENCE from the canonical kit @
     e4d3cfc (feat/diamonds-landing). All default-preserving: leave them
     unset and the bar renders pixel-identical to the shipped kit (back /
     watchlist / Live Spaces / Go Live presentational, badge shows the
     mock 69). Candidates for upstreaming. ── */
  /** Ref to the search <input> so hosts can focus it (⌘K). */
  searchInputRef?: React.Ref<HTMLInputElement>;
  /** Round 24 (shell rollout): Enter in the search field submits the
   *  current value — the shell's base wiring routes to /search?q=. Live
   *  filter pages (the Terminal) simply omit it. */
  onSearchSubmit?: (value: string) => void;
  /** Back square click (e.g. history.back()). */
  onBack?: () => void;
  /** The back square in green: on the Perps page, while a press leaves the
   *  order book view for the navigation (TopBarContext). */
  backLit?: boolean;
  /** What the back square does, for its name. */
  backLabel?: string;
  /** Watchlist square click (e.g. open the bottom-bar Watchlist drawer).
   *  Ignored when `watchlist` is provided (the star opens its own panel). */
  onWatchlist?: () => void;
  /** Round-17 divergence: starred-tokens data + callbacks. When set, the
   *  ⭐ becomes a dropdown trigger (compact panel under the star) instead
   *  of calling onWatchlist. Omitted = kit-identical star button. */
  watchlist?: TopBarWatchlist;
  /** Live Spaces button click (e.g. toggle the real LiveSpacesDrawer). */
  onLiveSpaces?: () => void;
  /** Real listener count for the pulsing badge (default: the mock 69). */
  liveSpacesCount?: number;
  /** Anchor ref so a real LiveSpacesDrawer can position off the button. */
  liveSpacesButtonRef?: React.Ref<HTMLButtonElement>;
  /** Go Live button click (e.g. route to /streams/new prefilled). */
  onGoLive?: () => void;
  /** Gold Σ DEX-Boost button, LEFT of the ⚡ Quick Buy trigger (round-15
   *  user ask — moved up from the Terminal's row 2). Omitted = no button
   *  (kit-identical render). */
  onBoost?: () => void;
  /** Slot rendered directly RIGHT of the watchlist star (round-15 user
   *  ask — hosts the Terminal's Trending category dropdown). */
  trendingSlot?: React.ReactNode;
} = {}) {
  // Uncontrolled fallback so the bar drops onto any page without wiring.
  const [ownSearch, setOwnSearch] = useState("");
  const value = search ?? ownSearch;
  const onChange = onSearchChange ?? setOwnSearch;
  // Quick Buy — the platform-wide one-click purchase preference. The ⚡ panel
  // toggles it and picks the preset spend; every Buy button on the page reads
  // the same store and swaps to the ⚡ face when armed. Read here ONLY for the
  // trigger's own armed styling/tooltip — the panel reads the same store
  // itself, so neither presentation can hold a stale copy.
  const quickBuy = useQuickBuy();
  // ── ⚡ Trade Settings: the orb rule ──────────────────────────────────
  // Same rule as Go Live (item 12), Max AI (item 14), the Diamond
  // Leaderboard and the gold-Σ Dex Boosts: POPULATE THE DOCKING STATION
  // when the orb is present (>=1200px AND a dock route / pageDock), fall
  // back to a MODAL when it is not. The gate, extend-before-override
  // ordering, identity-guarded release, pathname + unmount cleanup and the
  // modal state all live in useDockOrModal — do not hand-roll them here.
  //
  // BOTH branches render the SAME <TradeSettingsPanel />. The dock branch
  // must NOT portal (PurchaseDexBoostsModal's unconditional
  // createPortal(document.body) is exactly what emptied the dock column
  // before it grew variant="inline"); DockTakeoverFrame renders in place and
  // the panel has no portal of its own.
  const settings = useDockOrModal();
  const settingsOpen = settings.isDocked || settings.modalOpen;
  const openSettings = () => {
    // The ⚡ button was a dropdown toggle and stays one: a second click on an
    // open panel closes it, in either presentation.
    if (settingsOpen) {
      settings.close();
      return;
    }
    settings.open((close) => (
      <DockTakeoverFrame label="Trade Settings" onClose={close}>
        <TradeSettingsPanel onDone={close} />
      </DockTakeoverFrame>
    ));
  };
  return (
    // Deliberately NOT an @container: inline-size containment would make
    // this 60px bar the containing block for its own dropdowns'
    // `fixed inset-0` click-away scrims (Watchlist, Wallet), confining
    // them to the bar. The label tiers below use viewport breakpoints
    // instead — see their notes.
    // MOBILE: every child except the search label is shrink-0, so the bar's
    // min-content width is ~500px against a 343px box at 375 — it pushed the
    // whole DOCUMENT into horizontal scroll (this bar is NOT desktop-only:
    // TradeViewV2 mounts an ungated copy inside `sticky top-0 z-50`). Below
    // lg the bar pans itself instead. Safe here because every dropdown this
    // bar owns is portaled to body as `fixed z-[210]` (see line ~170), so
    // the scroll container can't clip them. `no-scrollbar` is a plain
    // globals.css class (not a Tailwind utility), so it takes no variant —
    // it is inert at >=lg where nothing overflows.
    // DRAWN AT THE PERPS PAGE'S FACTOR while that page is mounted on a
    // window narrower than it is designed for (`--perps-k`,
    // features/perps/pageScale.ts; 1 everywhere else): the whole terminal
    // is then the same layout shrunk as one, this bar included. Zoom lays
    // the row out at the design width, so nothing in it has to give way,
    // and the two labels below stay (`data-perps-scaled` on the root).
    <div className="no-scrollbar flex h-[60px] items-center gap-3 bg-[#0e100e] px-4 [scrollbar-width:none] [zoom:var(--perps-k,1)] max-lg:overflow-x-auto">
      <button
        type="button"
        aria-label={backLabel}
        title={backLabel === "Back" ? undefined : backLabel}
        data-back-lit={backLit || undefined}
        onClick={onBack}
        className={
          backLit
            ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#4ade80]/45 bg-[#4ade80]/10 text-[#4ade80] transition hover:border-[#4ade80]/80 hover:text-[#86efac]"
            : "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:border-white/20 hover:text-white"
        }
      >
        <ChevronLeft size={18} />
      </button>

      {/* Search — live filter for the whole landing. max-w 385 (round 15:
          ~10% shorter than the kit's 430 so the fuller header — trending
          dropdown + Σ — fits cleanly; divergence from e4d3cfc). */}
      {/* max-lg:min-w-[140px]: the bar is a horizontal scroller below lg, so
          `w-full` resolves against a shrink-to-fit content box and the search
          box would otherwise collapse to the icon. */}
      <label className="flex h-10 w-full max-w-[385px] items-center gap-2.5 rounded-lg border border-[#232723] bg-[#161916] px-3 max-lg:min-w-[140px]">
        <Search size={15} className="shrink-0 text-[#8b938b]" />
        <input
          ref={searchInputRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onSearchSubmit) {
              e.preventDefault();
              onSearchSubmit(value);
            }
          }}
          placeholder={searchPlaceholder}
          className="min-w-0 flex-1 truncate bg-transparent text-[13.5px] text-white placeholder:text-[#8b938b] focus:outline-none"
        />
        {/* MOBILE: shrink-0 chips inside the bar's ONLY shrinkable item — they
            ate the label's whole width, so the sibling `min-w-0 flex-1` input
            resolved to 0px and the search box could not be typed into at 375.
            There is no ⌘K on touch anyway. */}
        <span className="flex shrink-0 items-center gap-1 max-lg:hidden">
          <kbd className="rounded border border-[#2a2e2a] px-1 text-[11px] text-[#8b938b]">⌘</kbd>
          <kbd className="rounded border border-[#2a2e2a] px-1.5 text-[11px] text-[#8b938b]">K</kbd>
        </span>
      </label>

      {/* Watchlist — Star icon (round-14 user ask; the canonical kit @
          e4d3cfc used ClipboardList — divergence). Round 17: with a
          `watchlist` prop the star opens its own compact dropdown panel
          (wallet/Quick-Buy idiom) instead of bridging to the bottom-bar
          drawer; without it, the kit-identical onWatchlist button. */}
      {watchlist ? (
        <WatchlistDropdown watchlist={watchlist} />
      ) : (
        <button
          type="button"
          aria-label="Watchlist"
          onClick={onWatchlist}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:text-white"
        >
          <Star size={16} />
        </button>
      )}

      {/* Trending category dropdown slot — directly right of the star
          (round-15 user ask; the Terminal hosts its TopRailCategoryDropdown
          here, moved up from row 2). Divergence from e4d3cfc. */}
      {trendingSlot && <div className="shrink-0">{trendingSlot}</div>}

      {/* Frat chats — the green-bubble dropdown of every frat the user
          has joined, immediately RIGHT of the trending dropdown
          (founder 2026-08-24). Rows land in /sq/<id>. */}
      <FratsChatDropdown />

      {/* Quick Buy + Wallet + Live Spaces cluster — right-aligned */}
      <div className="ml-auto flex h-10 shrink-0 items-stretch gap-2">
        {/* Beta controls (demo switch + feedback notes), FIRST in the
            cluster so the bubble slot below stays directly left of the gold
            Σ. Renders nothing outside a beta build or signed out, and is
            lg-only so TradeViewV2's mobile copy of this bar never doubles
            MobileTopBar's control. */}
        <BetaHeaderControls variant="desktop" />
        {/* Minimized live-room bubble lands HERE — immediately left of the
            gold Σ (founder 2026-08-10). `display: contents` so the slot
            itself generates no box: while empty it adds neither width nor a
            gap, and when the room portals its bubble in, the bubble becomes
            the cluster's first flex item. */}
        <div data-liveroom-bubble-slot className="contents" />
        {/* Gold Σ DEX Boost — LEFT of ⚡ (round-15 user ask; moved up from
            the Terminal's row 2, same PurchaseDexBoostsModal behavior via
            the host's onBoost). Divergence from e4d3cfc. */}
        {onBoost && (
          <button
            type="button"
            onClick={onBoost}
            aria-label="Purchase DEX Trending"
            title="Purchase DEX Trending"
            className="inline-flex h-full w-10 shrink-0 items-center justify-center rounded-lg transition-transform hover:scale-105 active:scale-95"
          >
            <SigmaBadge
              gold
              size={36}
              title="Purchase DEX Trending"
              className="shadow-[0_0_16px_-1px_rgba(250,204,21,0.75)]"
            />
          </button>
        )}
        {/* ⚡ Trade Settings — the orb rule (see openSettings above): dock
            takeover where a Docking Station column exists, modal fallback
            everywhere else. Both branches render the SAME
            <TradeSettingsPanel />, which reads the Quick Buy store itself. */}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          aria-label="Quick Buy settings"
          onMouseEnter={() => void tradeSettingsChunk()}
          onFocus={() => void tradeSettingsChunk()}
          onClick={openSettings}
          title={quickBuy.on ? `Quick Buy is ON — $${quickBuy.amountUsd} per buy` : "Quick Buy is OFF"}
          className={`inline-flex h-full w-10 shrink-0 items-center justify-center rounded-lg border transition active:scale-[0.98] ${
            quickBuy.on || settingsOpen
              ? "border-[#4ade80]/40 bg-[#4ade80]/10 text-white"
              : "border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
          }`}
        >
          {/* Icon-only trigger (round-14 user ask; the canonical kit @
              e4d3cfc showed "Quick Buy" + the ◎ amount chip + a chevron —
              divergence). Armed coloring and tooltip unchanged. */}
          <Zap size={16} className={quickBuy.on ? "fill-green-300 text-green-300" : ""} />
        </button>
        {/* Fallback presentation ONLY — the docked branch renders through
            setDockOverride, not here. This shell portals to <body>, which is
            right for a modal (the bar sits inside a `hidden lg:block`
            wrapper) and is precisely what the DOCK branch must never do. */}
        {settings.modalOpen && (
          <TakeoverModalShell
            icon={<Zap size={15} />}
            title="Trade Settings"
            subtitle="Quick Buy amount, slippage, priority fee and execution behavior."
            ariaLabel="Trade settings"
            onClose={settings.close}
          >
            {/* A definite height, so the panel's footer pins and its body
                scrolls rather than the frame's max-height clipping it. */}
            <div className="flex h-[min(620px,calc(90vh-92px))] min-h-0 flex-col">
              <TradeSettingsPanel onDone={settings.close} />
            </div>
          </TakeoverModalShell>
        )}
        <WalletDropdown />
        <div className="relative">
          <button
            type="button"
            ref={liveSpacesButtonRef}
            // "listeners" — the ONE word the drawer this button opens uses
            // for the people in a room (LiveSpacesDrawer, round 39). The
            // older present-participle wording survived here after the drawer
            // was reworded, so the entry point and the panel announced the
            // same number two different ways.
            aria-label={`Live Spaces — ${liveSpacesCount} ${
              liveSpacesCount === 1 ? "listener" : "listeners"
            }`}
            onClick={onLiveSpaces}
            className="relative inline-flex h-full items-center gap-2.5 whitespace-nowrap rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0 text-white" />
            {/* Label collapses below a 1360px viewport (≈1072px of bar
                beside the 288px nav): every element here is shrink-0, so at
                laptop widths the labels are what pushed the right cluster
                past the viewport (page-wide h-scroll ≤1200px). Viewport
                breakpoint, not a container tier — the bar can't be an
                @container (see the root note). Standalone no-nav shells
                shed the label a little early; acceptable. */}
            <span className="hidden whitespace-nowrap min-[1360px]:inline [:root[data-perps-scaled]_&]:inline">
              Live Spaces
            </span>
          </button>
          {/* Founder 2026-08-24 (two passes): first the pulsing halo,
              then the WHOLE count badge — the trigger carries no
              indicator at all now. The count still reads out in the
              aria-label, and the LIVE pills on the bubbles inside the
              menu keep their pulse. */}
        </div>
        <button
          type="button"
          aria-label="Go Live"
          onClick={onGoLive}
          className="inline-flex h-full shrink-0 items-center gap-2 rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Radio size={15} className="text-green-300" />
          {/* Same tier rule as Live Spaces — icon-only below 1240px. */}
          <span className="hidden min-[1240px]:inline [:root[data-perps-scaled]_&]:inline">Go Live</span>
        </button>
      </div>
    </div>
  );
}
