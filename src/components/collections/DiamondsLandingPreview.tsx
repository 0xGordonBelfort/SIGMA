"use client";

// Diamonds landing (:3040 preview) — design-review sandbox for /diamonds.
// Renders the REAL AppShell (frozen LeftSidebar, mock viewer) + the
// platform-standard top bar (the ONE allowed difference vs :3000), and below
// it the REAL DiamondsView over the demo market — so the tabs, spacing,
// carousels, and table are byte-identical to localhost:3000/diamonds by
// construction. Iterate here; approved changes cherry-pick to the
// feat/diamonds-integration branch that :3000 serves.

import { useMemo, useState } from "react";
import { Search, ChevronLeft, ClipboardList, Mic, Plus } from "lucide-react";
import { AppShell } from "@/components/nav/AppShell";
import { DiamondsView } from "@/components/diamonds/DiamondsView";
import { DiamondAccountProvider } from "@/components/diamonds/DiamondAccountProvider";
import { demoDiamondMarket } from "@/lib/diamonds/demo";

/* ── the platform-standard top bar — pixel-matched to TradeViewV2's TopBar
   (back · search w/ ⌘K chips · watchlist clipboard · Live Spaces cluster).
   Same classes/palette as the source; the search input is live here and
   filters every landing section. Live Spaces + watchlist are static preview
   stand-ins (the real cluster mounts LiveSpacesDrawer). ── */
function SigmaTopBar({ value, onChange }: { value: string; onChange: (v: string) => void }) {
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

      {/* Live Spaces cluster — right-aligned */}
      <div className="ml-auto flex h-10 shrink-0 items-stretch gap-2">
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
          aria-label="Start a Live Space"
          className="inline-flex aspect-square h-full shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Plus size={20} />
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
      <SigmaTopBar value={search} onChange={setSearch} />
      {/* Same provider the real /diamonds route layout seeds (demo play-money
          settlement — onchainLive=false in the sandbox). */}
      <DiamondAccountProvider initialSolBalance={data.solBalance} onchainLive={false}>
        <div className="pt-2">
          <DiamondsView data={data} canCreateAuctions={false} canLootAuctions={false} viewerId="preview-viewer" />
        </div>
      </DiamondAccountProvider>
    </AppShell>
  );
}
