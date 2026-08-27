"use client";

// useCenterDockOpen — THE click for every token row in the center dock.
//
// Founder 2026-08-27: "when you click a token in this new center docking
// station, it should populate the semi-expanded trading modal in the
// existing right-side Docking Station. That's the core interaction."
//
// So this is deliberately NOT new behaviour. It is the same two-step flow
// CreatorTokenTimelineList already ran from the cue-card grid, reused so
// the center dock and the old grid cannot diverge:
//
//   1. hand off a live room FIRST (its return value is the decision — a
//      room that was occupying the dock becomes a bubble and we route
//      instead of docking, because the dock shell is hidden while a room
//      holds it),
//   2. dock available -> DockTakeoverFrame + DockTokenSemiView in the
//      RIGHT-hand column,
//   3. no dock (below 1200px) -> the same ticket in its modal shell via
//      the shared hook. Never a bare navigation.
//
// `dockedMint` is exported so the row that owns the ticket stays lifted.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DockTakeoverFrame, useDockOrModal } from "@/components/dock/useDockOrModal";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { useHandOffLiveRoom } from "@/components/liveroom/useHandOffLiveRoom";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
// NOT from LaunchpadPageLayout (which re-exports it): importing the mapper
// from the Terminal page module would drag the whole Terminal — board,
// screener, create flow, @solana/web3.js — into the For You feed's bundle.
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import type { WorkspaceLaunch } from "./useWorkspaceTokens";

export function useCenterDockOpen(): {
  openToken: (launch: WorkspaceLaunch) => void;
  /** Mint whose ticket is in the right-side dock right now, or null. */
  dockedMint: string | null;
  /** Render once in the caller's tree — hosts the no-dock modal branch. */
  portal: ReactNode;
} {
  const router = useRouter();
  const handOffLiveRoom = useHandOffLiveRoom();
  const { dockAvailable, openInDock, close: releaseDock } = useDockOrModal();
  const { openTokenSemi, portal } = useOpenTokenSemi();
  const [dockedMint, setDockedMint] = useState<string | null>(null);

  // Losing the dock (viewport narrows, a room takes the column) must drop
  // the raise too, or a row stays lifted pointing at a ticket that is gone.
  useEffect(() => {
    if (!dockAvailable) setDockedMint(null);
  }, [dockAvailable]);

  const dockSemiView = useCallback(
    (launch: WorkspaceLaunch) => {
      const token = entryToTv2Token(terminalEntryFromLaunch(launch));
      const drop = () => {
        releaseDock();
        setDockedMint(null);
      };
      // RELEASE FIRST — load-bearing, not defensive. openInDock no-ops
      // while the override is already ours (re-setting it would throw away
      // a live panel's state, e.g. a half-typed trade amount), so a bare
      // call would leave row A's ticket up when row B is clicked. Both
      // setStates land in one React batch, so the column never paints empty.
      releaseDock();
      setDockedMint(launch.mint);
      openInDock(
        <DockTakeoverFrame label="Creator token" bare seamless onClose={drop}>
          <DockTokenSemiView
            token={token}
            // The ticket self-detects a presale row, so this cannot
            // contradict the data.
            presale={false}
            onClose={drop}
            onExpand={() => {
              drop();
              router.push(tokenHref(launch.mint), { scroll: false });
            }}
          />
        </DockTakeoverFrame>
      );
    },
    [openInDock, releaseDock, router]
  );

  const openToken = useCallback(
    (launch: WorkspaceLaunch) => {
      // Hand off BEFORE anything else — the return value is the decision.
      const roomHandedOff = handOffLiveRoom();
      if (!roomHandedOff && dockAvailable) {
        dockSemiView(launch);
        return;
      }
      openTokenSemi(launch);
    },
    [dockAvailable, dockSemiView, handOffLiveRoom, openTokenSemi]
  );

  return { openToken, dockedMint, portal };
}
