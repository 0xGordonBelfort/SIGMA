"use client";

// useCenterDockOpen — THE click for every token row in the center dock.
//
// Founder 2026-08-28: "clicking a token opens DexScreener. That's wrong. It
// should open the semi-expanded trading modal in our own DEX, then let you
// expand to the full trading modal. Even for tokens that didn't launch on
// our platform, the in-house trade flow is the priority."
//
// That REVERSES an earlier call of mine. I had routed external rows out to
// their pair page because they have no Sigma bonding curve, and a ticket
// with a Buy button felt like a promise we could not keep. The founder's
// answer is that the in-house surface comes first; the trade rails catch up
// to it. So the ticket is back, for every row.
//
// The flow is the platform rule, unchanged from the cue-card grid:
//   1. hand off a live room FIRST — its return value is the decision, since
//      the dock shell is hidden while a room holds the column,
//   2. dock available -> DockTakeoverFrame + DockTokenSemiView in the RIGHT
//      column,
//   3. no dock (below 1200px) -> the same ticket in its modal shell,
//   4. ⤢ from either -> the full trading view.
//
// ⚠️ WHAT BUY DOES ON AN EXTERNAL TOKEN. The ticket's buy path calls
// sigma.buy()/dex.swap() with the row's mint and only celebrates AFTER a
// confirmed signature ("Past this line the transaction is CONFIRMED — the
// only point at which this modal may celebrate"). An external row's mint is
// `chain:address`, not a Solana pubkey, so that call REJECTS and the ticket
// surfaces the error. It does not fabricate a fill, and it does not fire the
// reward animation. Until external buys are routed through the cross-chain
// rails, Buy on those rows is an honest failure rather than a working trade.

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
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { BoardToken } from "./useWorkspaceTokens";

/**
 * BoardToken -> the launch shape the ticket pipeline expects.
 *
 * A COMPATIBILITY SHIM, not a claim. terminalEntryFromLaunch/entryToTv2Token
 * were built around Sigma launches, so the row is dressed in that shape with
 * the REAL figures where they exist and inert values where they do not —
 * `raisedSol: null`, `chartSeries: []`, `holders: 0` — rather than seeded
 * fiction. The ticket then renders real price, market cap and 24h move.
 */
function toLaunch(token: BoardToken): FakeSigmaLaunch {
  return {
    mint: token.tokenAddress,
    ticker: token.symbol,
    name: token.name,
    emoji: "🪙",
    imageUrl: null,
    logoUrl: token.imageUrl,
    tagline: "",
    creator: "",
    kind: "fair",
    phase: "live",
    priceUsd: token.priceUsd ?? 0,
    change24h: token.change24hPct ?? 0,
    marketCapUsd: token.marketCapUsd ?? 0,
    volumeUsd24h: token.volume24hUsd ?? 0,
    holders: 0,
    raisedSol: null,
    graduationSol: 0,
    chartSeries: [],
    launchedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };
}

export function useCenterDockOpen(): {
  openToken: (token: BoardToken) => void;
  /** Row whose ticket is in the right-hand dock right now, or null. */
  dockedKey: string | null;
  /** Render once in the caller's tree — hosts the no-dock modal branch. */
  portal: ReactNode;
} {
  const router = useRouter();
  const handOffLiveRoom = useHandOffLiveRoom();
  const { dockAvailable, openInDock, close: releaseDock } = useDockOrModal();
  const { openTokenSemi, portal } = useOpenTokenSemi();
  const [dockedKey, setDockedKey] = useState<string | null>(null);

  // Losing the dock (viewport narrows, a room takes the column) must drop the
  // raise too, or a row stays lifted pointing at a ticket that is gone.
  useEffect(() => {
    if (!dockAvailable) setDockedKey(null);
  }, [dockAvailable]);

  const dockSemiView = useCallback(
    (token: BoardToken) => {
      const launch = toLaunch(token);
      const tv2 = entryToTv2Token(terminalEntryFromLaunch(launch));
      const drop = () => {
        releaseDock();
        setDockedKey(null);
      };
      // RELEASE FIRST — load-bearing, not defensive. openInDock no-ops while
      // the override is already ours (re-setting it would throw away a live
      // panel's state, e.g. a half-typed trade amount), so a bare call would
      // leave row A's ticket up when row B is clicked. Both setStates land in
      // one React batch, so the column never paints empty.
      releaseDock();
      setDockedKey(token.key);
      openInDock(
        <DockTakeoverFrame label="Token" bare seamless onClose={drop}>
          <DockTokenSemiView
            token={tv2}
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
    (token: BoardToken) => {
      // Hand off BEFORE anything else — the return value is the decision.
      const roomHandedOff = handOffLiveRoom();
      if (!roomHandedOff && dockAvailable) {
        dockSemiView(token);
        return;
      }
      setDockedKey(token.key);
      openTokenSemi(toLaunch(token));
    },
    [dockAvailable, dockSemiView, handOffLiveRoom, openTokenSemi]
  );

  return { openToken, dockedKey, portal };
}
