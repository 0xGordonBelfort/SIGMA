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

import { useState } from "react";
import {
  Search,
  ChevronLeft,
  Crosshair,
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
import { useQuickBuy, writeQuickBuy, QUICK_BUY_PRESETS } from "@/lib/quickbuy";

/* ── wallet / holdings dropdown — the pump.fun-style balance panel in the
   header palette, per the review screenshot: $ balance pill → YOUR BALANCE
   panel (USD, SOL available, ◆ Green Diamonds, address chip w/ copy) +
   Deposit / Withdraw / History tiles (preview stubs). ── */
function WalletDropdown() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const TILE =
    "flex flex-col items-start gap-1.5 rounded-xl border border-[#232723] bg-[#161916] px-3.5 py-3 text-left transition hover:border-white/20";
  async function copyAddr() {
    try {
      await navigator.clipboard.writeText("Bz3f7hK9pQvXw2mSigma");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <div className="relative shrink-0">
      <button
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
        $3,687
        <ChevronDown size={14} className={`text-[#8b938b] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <>
          <button type="button" aria-hidden tabIndex={-1} onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
          <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[320px] overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-4 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">Your balance</span>
              <Eye size={13} className="text-[#8b938b]" />
            </div>
            <div className="mt-1 text-[30px] font-extrabold leading-none tracking-tight text-white">$3,687.25</div>
            <div className="mt-1.5 text-[12px] font-semibold text-[#8b938b]">24.50 SOL Available</div>
            <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold text-green-300">
              <DiamondGlyph size={13} className="shrink-0" />
              12,480 Green Diamonds
            </div>

            <button
              type="button"
              onClick={copyAddr}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-1.5 font-mono text-[11px] font-bold text-[#8b938b] transition hover:text-white"
            >
              Bz3f...Sigma
              <Copy size={11} />
              {copied ? <span className="text-green-300">copied</span> : null}
            </button>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" className={TILE}>
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><ArrowDownToLine size={15} /></span>
                <span className="text-[13px] font-bold text-white">Deposit</span>
                <span className="text-[11px] text-[#8b938b]">Crypto transfer</span>
              </button>
              <button type="button" className={TILE}>
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><ArrowUpFromLine size={15} /></span>
                <span className="text-[13px] font-bold text-white">Withdraw</span>
                <span className="text-[11px] text-[#8b938b]">Send to wallet</span>
              </button>
              <button type="button" className={TILE}>
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><Clock3 size={15} /></span>
                <span className="text-[13px] font-bold text-white">History</span>
                <span className="text-[11px] text-[#8b938b]">All activity</span>
              </button>
            </div>
          </div>
        </>
      )}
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
  searchInputRef,
  onBack,
  onWatchlist,
  onLiveSpaces,
  liveSpacesCount = 69,
  liveSpacesButtonRef,
  onGoLive,
  onBoost,
  trendingSlot,
}: {
  search?: string;
  onSearchChange?: (v: string) => void;
  /* ── OPTIONAL wiring props — DIVERGENCE from the canonical kit @
     e4d3cfc (feat/diamonds-landing). All default-preserving: leave them
     unset and the bar renders pixel-identical to the shipped kit (back /
     watchlist / Live Spaces / Go Live presentational, badge shows the
     mock 69). Candidates for upstreaming. ── */
  /** Ref to the search <input> so hosts can focus it (⌘K). */
  searchInputRef?: React.Ref<HTMLInputElement>;
  /** Back square click (e.g. history.back()). */
  onBack?: () => void;
  /** Watchlist square click (e.g. open the bottom-bar Watchlist drawer). */
  onWatchlist?: () => void;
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
  // Quick Buy — the platform-wide one-click purchase preference. The dropdown
  // toggles it and picks the preset spend; every Buy button on the page reads
  // the same store and swaps to the ⚡ face when armed.
  const quickBuy = useQuickBuy();
  const [qbOpen, setQbOpen] = useState(false);
  return (
    <div className="flex h-[60px] items-center gap-3 bg-[#0e100e] px-4">
      <button
        type="button"
        aria-label="Back"
        onClick={onBack}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:border-white/20 hover:text-white"
      >
        <ChevronLeft size={18} />
      </button>

      {/* Search — live filter for the whole landing. max-w 385 (round 15:
          ~10% shorter than the kit's 430 so the fuller header — trending
          dropdown + Σ — fits cleanly; divergence from e4d3cfc). */}
      <label className="flex h-10 w-full max-w-[385px] items-center gap-2.5 rounded-lg border border-[#232723] bg-[#161916] px-3">
        <Search size={15} className="shrink-0 text-[#8b938b]" />
        <input
          ref={searchInputRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Search for coins and users..."
          className="min-w-0 flex-1 truncate bg-transparent text-[13.5px] text-white placeholder:text-[#8b938b] focus:outline-none"
        />
        <span className="flex shrink-0 items-center gap-1">
          <kbd className="rounded border border-[#2a2e2a] px-1 text-[11px] text-[#8b938b]">⌘</kbd>
          <kbd className="rounded border border-[#2a2e2a] px-1.5 text-[11px] text-[#8b938b]">K</kbd>
        </span>
      </label>

      {/* Watchlist — Star icon (round-14 user ask; the canonical kit @
          e4d3cfc used ClipboardList — divergence). Same wired behavior. */}
      <button
        type="button"
        aria-label="Watchlist"
        onClick={onWatchlist}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:text-white"
      >
        <Star size={16} />
      </button>

      {/* Trending category dropdown slot — directly right of the star
          (round-15 user ask; the Terminal hosts its TopRailCategoryDropdown
          here, moved up from row 2). Divergence from e4d3cfc. */}
      {trendingSlot && <div className="shrink-0">{trendingSlot}</div>}

      {/* Quick Buy + Wallet + Live Spaces cluster — right-aligned */}
      <div className="ml-auto flex h-10 shrink-0 items-stretch gap-2">
        {/* Gold Σ DEX Boost — LEFT of ⚡ (round-15 user ask; moved up from
            the Terminal's row 2, same PurchaseDexBoostsModal behavior via
            the host's onBoost). Divergence from e4d3cfc. */}
        {onBoost && (
          <button
            type="button"
            onClick={onBoost}
            aria-label="Purchase Dex Boosts"
            title="Purchase Dex Boosts"
            className="inline-flex h-full w-10 shrink-0 items-center justify-center rounded-lg transition-transform hover:scale-105 active:scale-95"
          >
            <SigmaBadge
              gold
              size={36}
              title="Purchase Dex Boosts"
              className="shadow-[0_0_16px_-1px_rgba(250,204,21,0.75)]"
            />
          </button>
        )}
        <div className="relative shrink-0">
          <button
            type="button"
            aria-expanded={qbOpen}
            aria-label="Quick Buy settings"
            onClick={() => setQbOpen((o) => !o)}
            title={quickBuy.on ? `Quick Buy is ON — ◎ ${quickBuy.amountSol} per buy` : "Quick Buy is OFF"}
            className={`inline-flex h-full w-10 items-center justify-center rounded-lg border transition active:scale-[0.98] ${
              quickBuy.on || qbOpen
                ? "border-[#4ade80]/40 bg-[#4ade80]/10 text-white"
                : "border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
            }`}
          >
            {/* Icon-only trigger (round-14 user ask; the canonical kit @
                e4d3cfc showed "Quick Buy" + the ◎ amount chip + a chevron —
                divergence). Armed coloring, tooltip and the dropdown are
                unchanged. */}
            <Zap size={16} className={quickBuy.on ? "fill-green-300 text-green-300" : ""} />
          </button>

          {qbOpen && (
            <>
              <button type="button" aria-hidden tabIndex={-1} onClick={() => setQbOpen(false)} className="fixed inset-0 z-40 cursor-default" />
              <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[260px] overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-3.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                {/* on/off */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={quickBuy.on}
                  onClick={() => writeQuickBuy({ ...quickBuy, on: !quickBuy.on })}
                  className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left"
                >
                  <span className="flex items-center gap-2 text-[13px] font-bold text-white">
                    <Zap size={14} className={quickBuy.on ? "fill-green-300 text-green-300" : "text-[#8b938b]"} />
                    Quick Buy
                  </span>
                  <span
                    className={`relative h-5 w-9 rounded-full transition-colors ${quickBuy.on ? "bg-green-500" : "bg-[#2a2e2a]"}`}
                  >
                    <span
                      className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${quickBuy.on ? "left-[18px]" : "left-0.5"}`}
                    />
                  </span>
                </button>
                <p className="mt-1 px-1 text-[10.5px] leading-snug text-[#8b938b]">
                  One click buys instantly at your preset amount — every Buy button becomes ⚡.
                </p>
                {/* presets */}
                <div className="mt-3 grid grid-cols-5 gap-1.5">
                  {QUICK_BUY_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() =>
                        writeQuickBuy({ ...quickBuy, on: true, amountSol: amt })
                      }
                      aria-pressed={quickBuy.amountSol === amt}
                      className={`h-8 rounded-lg font-mono text-[11px] font-extrabold tabular-nums transition ${
                        quickBuy.amountSol === amt
                          ? "bg-green-500/20 text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.4)]"
                          : "bg-[#161916] text-[#8b938b] shadow-[inset_0_0_0_1px_#232723] hover:text-white"
                      }`}
                    >
                      {amt}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 px-1 text-right font-mono text-[9.5px] uppercase tracking-wider text-[#8b938b]">SOL per buy</p>

                {/* Sniper Gas (round-14 user ask; store-schema divergence
                    from e4d3cfc — sniperGas: boolean, default false). Same
                    switch-row pattern as the main toggle above. */}
                <div className="mt-2.5 border-t border-[#232723] pt-2.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={quickBuy.sniperGas}
                    aria-label="Sniper Gas"
                    onClick={() =>
                      writeQuickBuy({ ...quickBuy, sniperGas: !quickBuy.sniperGas })
                    }
                    className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left"
                  >
                    <span className="flex items-center gap-2 text-[13px] font-bold text-white">
                      {/* Crosshair appears ONLY while Sniper Gas is ON
                          (round-15 user ask — replaces the r14 Zap glyph
                          in this row). */}
                      {quickBuy.sniperGas && (
                        <Crosshair size={14} className="text-amber-300" />
                      )}
                      Sniper Gas
                    </span>
                    <span
                      className={`relative h-5 w-9 rounded-full transition-colors ${quickBuy.sniperGas ? "bg-green-500" : "bg-[#2a2e2a]"}`}
                    >
                      <span
                        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${quickBuy.sniperGas ? "left-[18px]" : "left-0.5"}`}
                      />
                    </span>
                  </button>
                  <p className="mt-1 px-1 text-[10.5px] leading-snug text-[#8b938b]">
                    Accept the highest gas for sniping — your buys jump the queue.
                  </p>
                </div>
              </div>
            </>
          )}
        </div>
        <WalletDropdown />
        <div className="relative">
          <button
            type="button"
            ref={liveSpacesButtonRef}
            aria-label={`Live Spaces — ${liveSpacesCount} listening`}
            onClick={onLiveSpaces}
            className="relative inline-flex h-full items-center gap-2.5 whitespace-nowrap rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0 text-white" />
            <span className="whitespace-nowrap">Live Spaces</span>
          </button>
          {liveSpacesCount > 0 && (
            <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" aria-hidden />
              <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
                {liveSpacesCount > 999 ? "999+" : liveSpacesCount}
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label="Go Live"
          onClick={onGoLive}
          className="inline-flex h-full shrink-0 items-center gap-2 rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Radio size={15} className="text-green-300" />
          Go Live
        </button>
      </div>
    </div>
  );
}
