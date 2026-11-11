"use client";

// TokensModule — round 29 (ws6): DEX / creator-token cue cards in the dock.
// Per the locked dock design: the module is a 2-up DENSE cue-card grid
// reusing the REAL cuecards family (CreatorTokenCueCard + the app-wide
// engagement bus) — no re-implementation. Data = the shared dock cache
// (real API rows; fixtures only as the demo-switch fallback).
//
// CLICK FLOW (founder 2026-08-09, closing the header's old "in-dock trade
// tickets = follow-up"): a card click opens the SEMI-EXPANDED in-dock
// ticket (DockTokenSemiView — the same ticket the Terminal's cue tabs
// populate), whose ⤢ Expand lands on the full trading view. Below the dock
// breakpoint the click keeps navigating (never do nothing). The ticket
// mounts through useDockOrModal's takeover frame so closing it returns to
// the user's own module stack; the heavy pieces (Tv2 ticket + the token
// converters, which pull the Solana stack) are dynamic-imported at click
// time so the dock registry's app-wide bundle stays clean.

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { useLiveLaunches } from "./LiveTokensModule";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { launchToTokenCueVM } from "@/components/cuecards/adapters";
import { CreatorTokenCueCard } from "@/components/cuecards/CreatorTokenCueCard";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { useDockOrModal, DockTakeoverFrame } from "@/components/dock/useDockOrModal";
import { DockCueBands } from "./DockCueBands";

// Round 30 (item 1): every module caps at 4 cards (2 snap bands).
const MAX_CARDS = 4;

export function TokensModule() {
  const router = useRouter();
  const demo = useDemoMode();
  // REAL feed (the shared dock cache LiveTokensModule owns) — fixtures only
  // as the demo-switch fallback when the API resolves empty, matching that
  // module's contract. This dock tile used to render pure fixtures in every
  // viewer's default dock.
  const { launches, failed, retry } = useLiveLaunches();
  const { dockAvailable, openInDock, close: releaseDock } = useDockOrModal();
  // The mint whose ticket currently owns the dock — raises that card so the
  // user can see which card the ticket belongs to (the feed's idiom).
  const [dockedMint, setDockedMint] = useState<string | null>(null);
  const pairs = useMemo(() => {
    if (launches === null) return null;
    const fromFixture = launches.length === 0;
    const rows: FakeSigmaLaunch[] = fromFixture
      ? liveFairLaunches(demo)
      : (launches as unknown as FakeSigmaLaunch[]);
    // The VM alone can't rebuild a TerminalEntry (no phase/price/raise
    // fields), so the raw row rides along for the ticket conversion.
    return rows
      .slice(0, MAX_CARDS)
      .map((launch) => ({
        launch,
        vm: launchToTokenCueVM(launch, demo),
        fromFixture,
      }));
  }, [launches, demo]);
  const baselines = useMemo(
    () =>
      (pairs ?? []).map(({ vm }) => ({
        id: vm.mint,
        hearts: vm.hearts,
        diamonds: vm.diamonds,
      })),
    [pairs]
  );
  const eng = useCardEngagement(baselines);

  const openTicket = async (launch: FakeSigmaLaunch, fromFixture: boolean) => {
    // The full view: real rows go to the mint-keyed trade page; fixture
    // mints have no TokenLaunch row there (404 by design), so they keep
    // the Terminal's in-page ?v2= resolver.
    const expandHref = fromFixture
      ? `/launchpad?tab=dex&v2=${launch.mint}`
      : tokenHref(launch.mint);
    if (!dockAvailable) {
      // No dock column (below 1200 / undocked page) — never do nothing.
      router.push(expandHref, { scroll: false });
      return;
    }
    const [{ DockTokenSemiView }, { entryToTv2Token }, { terminalEntryFromLaunch }] =
      await Promise.all([
        import("@/components/dock/DockSemiExpanded"),
        import("@/components/launchpad/entryToTv2Token"),
        import("@/components/launchpad/terminalData"),
      ]);
    const clear = () => {
      setDockedMint(null);
      releaseDock();
    };
    // Release BEFORE opening: openInDock no-ops while the override is
    // already ours, so card B's tap would otherwise leave card A's ticket.
    releaseDock();
    setDockedMint(launch.mint);
    openInDock(
      <DockTakeoverFrame
        label="Creator token"
        bare
        seamless
        onClose={clear}
        surface={{ kind: "token", id: launch.mint }}
      >
        <DockTokenSemiView
          token={entryToTv2Token(terminalEntryFromLaunch(launch, demo))}
          presale={false}
          onClose={clear}
          onExpand={() => {
            clear();
            router.push(expandHref, { scroll: false });
          }}
        />
      </DockTakeoverFrame>
    );
  };

  if (pairs === null) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          {failed ? "Couldn't load tokens." : "Loading tokens…"}
        </p>
        {failed && (
          <button
            type="button"
            onClick={retry}
            className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            Retry
          </button>
        )}
      </div>
    );
  }
  if (pairs.length === 0) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">No live tokens right now.</p>
      </div>
    );
  }
  return (
    <div className="p-3" data-testid="dock-tokens-module">
      <DockCueBands>
        {pairs.map(({ launch, vm, fromFixture }) => (
          <div
            key={vm.mint}
            className={
              dockedMint === vm.mint
                ? "rounded-2xl ring-1 ring-green-400/50"
                : undefined
            }
          >
            <CreatorTokenCueCard
              vm={vm}
              hearts={eng.heartsOf(vm.mint, vm.hearts)}
              diamonds={eng.diamondsOf(vm.mint, vm.diamonds)}
              hearted={eng.isHearted(vm.mint)}
              onHeart={eng.onHeart}
              onStar={eng.onStar}
              onDemoProfile={eng.onDemoProfile}
              onToast={eng.showToast}
              onOpen={() => void openTicket(launch, fromFixture)}
            />
          </div>
        ))}
      </DockCueBands>
      {eng.toastPortal}
    </div>
  );
}
