"use client";

// Diamonds landing (:3040 preview) — design-review sandbox for /diamonds.
// Renders the REAL AppShell (frozen LeftSidebar, mock viewer) + the
// platform-standard top bar (the ONE allowed difference vs :3000), and below
// it the REAL DiamondsView over the demo market — so the tabs, spacing,
// carousels, and table are byte-identical to localhost:3000/diamonds by
// construction. Iterate here; approved changes cherry-pick to the
// feat/diamonds-integration branch that :3000 serves.

import { useMemo, useState } from "react";
import { Search, ChevronLeft, ClipboardList, Mic, Radio, ChevronDown, Copy, Eye, ArrowDownToLine, ArrowUpFromLine, Clock3, Zap } from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { AppShell } from "@/components/nav/AppShell";
import { DiamondsView } from "@/components/diamonds/DiamondsView";
import { DiamondAccountProvider } from "@/components/diamonds/DiamondAccountProvider";
import { demoDiamondMarket } from "@/lib/diamonds/demo";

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
        <span aria-hidden className="h-2 w-2 rounded-full bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.9)]" />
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
function SigmaTopBar({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  // Quick Buy — pump.fun-style one-click purchasing toggle (visual state in
  // the preview; the buy-path wiring lands with the marketplace hookup).
  const [quickBuy, setQuickBuy] = useState(false);
  return (
    <div className="flex h-[60px] items-center gap-3 bg-[#0e100e] px-4">
      <button
        type="button"
        aria-label="Back"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:border-white/20 hover:text-white"
      >
        <ChevronLeft size={18} />
      </button>

      {/* Search — live filter for the whole landing */}
      <label className="flex h-10 w-full max-w-[430px] items-center gap-2.5 rounded-lg border border-[#232723] bg-[#161916] px-3">
        <Search size={15} className="shrink-0 text-[#8b938b]" />
        <input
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

      {/* Watchlist */}
      <button
        type="button"
        aria-label="Watchlist"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:text-white"
      >
        <ClipboardList size={16} />
      </button>

      {/* Quick Buy + Wallet + Live Spaces cluster — right-aligned */}
      <div className="ml-auto flex h-10 shrink-0 items-stretch gap-2">
        <button
          type="button"
          aria-pressed={quickBuy}
          onClick={() => setQuickBuy((v) => !v)}
          title={quickBuy ? "Quick Buy is ON — one-click purchases" : "Quick Buy is OFF"}
          className={`inline-flex h-full items-center gap-2 rounded-lg border px-3.5 text-[14px] font-bold transition active:scale-[0.98] ${
            quickBuy
              ? "border-[#4ade80]/40 bg-[#4ade80]/10 text-white"
              : "border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
          }`}
        >
          <Zap size={15} className={quickBuy ? "fill-green-300 text-green-300" : ""} />
          Quick Buy
        </button>
        <WalletDropdown />
        <div className="relative">
          <button
            type="button"
            aria-label="Live Spaces — 69 listening"
            className="relative inline-flex h-full items-center gap-2.5 whitespace-nowrap rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0 text-white" />
            <span className="whitespace-nowrap">Live Spaces</span>
          </button>
          <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" aria-hidden />
            <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
              69
            </span>
          </span>
        </div>
        <button
          type="button"
          aria-label="Go Live"
          className="inline-flex h-full shrink-0 items-center gap-2 rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Radio size={15} className="text-green-300" />
          Go Live
        </button>
      </div>
    </div>
  );
}

export function DiamondsLandingPreview() {
  // The top-bar search is the editing-convenience header only — the landing
  // below renders its own search, exactly like :3000.
  const [search, setSearch] = useState("");
  const data = useMemo(() => ({ ...demoDiamondMarket(), balance: 12480 }), []);
  return (
    <AppShell
      username="degen"
      userId="preview-viewer"
      displayName="Degen"
      avatarUrl={null}
      isAdmin={false}
      followersCount={0}
      followingCount={0}
      points={12480}
      viewerBadges={[]}
      linkedAccounts={[]}
      embeddedWalletAddress={null}
      referralUrl={null}
      showFollowFounderPrompt={false}
    >
      {/* Universal app chrome: flush to the top + edges of the content column
          (cancels AppShell main's px-4 / lg:pt-4 around it). */}
      <div className="-mx-4 lg:-mt-4">
        <SigmaTopBar value={search} onChange={setSearch} />
      </div>
      {/* Same provider the real /diamonds route layout seeds (demo play-money
          settlement — onchainLive=false in the sandbox). */}
      <DiamondAccountProvider initialSolBalance={data.solBalance} onchainLive={false}>
        <div className="pt-4">
          <DiamondsView data={data} canCreateAuctions={false} canLootAuctions={false} viewerId="preview-viewer" demoAuctionBoard />
        </div>
      </DiamondAccountProvider>
    </AppShell>
  );
}
