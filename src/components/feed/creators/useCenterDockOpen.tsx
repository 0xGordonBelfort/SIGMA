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
// ⚠️ WHAT BUY DOES ON AN EXTERNAL TOKEN — CORRECTED 2026-08-28.
//
// I previously wrote here that an external row's mint is `chain:address`,
// so sigma.buy() rejects it as a malformed pubkey. THAT WAS WRONG ABOUT MY
// OWN CODE: toLaunch() below passes `token.tokenAddress`, the BARE address.
//
// The consequence differs by chain, and only one of the two matches what I
// claimed:
//   • an EVM address (0x…) is not a valid Solana pubkey, so it does reject
//     early, as described;
//   • a SOLANA address parses PERFECTLY and travels much further, failing
//     deeper inside sigma.buy against a bonding curve that does not exist
//     for that mint — a rawer error, later, on 58% of the board.
//
// What did NOT change is the part that matters: neither path fabricates a
// fill. The ticket only celebrates after a confirmed signature ("Past this
// line the transaction is CONFIRMED — the only point at which this modal
// may celebrate", DockSemiExpanded.tsx), so the 2026-07-25 audit's
// fake-success-plus-diamond failure does not reproduce here. Buy on an
// external row is still an honest failure — it just fails somewhere else
// than I said.
//
// Routing these to a real fill needs the Jupiter path (Solana) and the
// cross-chain rail (EVM). Until then the failure is honest but ugly.
//
// ── EXCEPT A REGISTRY STOCK, WHICH NOW FILLS THROUGH THE RAIL (2026-11-25) ──
// Founder 2026-11-25: Stocks is its own tab on the same card, every row click
// opens this docking station, and "Buy lives inside the dock". So the Stocks
// board's rows come through this hook exactly as Memes rows do, and a
// registry stock (src/lib/stocks/spotEquities.ts, stockTokenFor — keyed on the
// row's chain plus the BARE address, which is what toLaunch() below already
// passes) no longer takes the curve path described above. Its Buy, inside
// this same ticket, goes to the intent rail instead — TradePanel's dock-only
// stock prop and the bolt — spending the USD balance into the stock token, in
// the user's own wallet. EVERY OTHER external token still fails honestly,
// exactly as written above; nothing in this hook changed to make the stock
// path work.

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
import { useDemoMode } from "@/components/beta/DemoModeContext";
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
    // The row's REAL chain (the vendor says "bsc" where the launch union
    // says "bnb") — without it the ticket defaulted every board token to
    // Solana, so Chainlink wore a Solana badge (beta item 24).
    chain: (token.chain === "bsc" ? "bnb" : token.chain) as FakeSigmaLaunch["chain"],
    priceUsd: token.priceUsd ?? 0,
    change24h: token.change24hPct ?? 0,
    marketCapUsd: token.marketCapUsd ?? 0,
    volumeUsd24h: token.volume24hUsd ?? 0,
    holders: 0,
    raisedSol: null,
    graduationSol: 0,
    chartSeries: [],
    // The row's real pair-creation time; unknown stays empty (unparseable),
    // never an invented "launched yesterday". Only a fixture fallback row
    // (`sample`, which exists only behind the viewer's demo switch) keeps
    // today's 1-day demo age.
    launchedAt:
      token.pairCreatedAt ??
      (token.sample ? new Date(Date.now() - 86_400_000).toISOString() : ""),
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
  // The viewer's demo switch — with it off the ticket's entry carries only
  // the row's own fields (terminalEntryFromLaunch's unindexed branch).
  const demo = useDemoMode();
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
      const tv2 = entryToTv2Token(terminalEntryFromLaunch(launch, demo));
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
            /* ⚠️ FAVOURITES AND TRADING USE DIFFERENT IDENTITIES HERE, and
               that is deliberate. `toLaunch()` passes the BARE address as
               `mint` because a `chain:address` string is a malformed pubkey
               and broke sigma.buy() (see the 2026-08-28 note at the top).
               But `sigma:dex-favorites` is shared with the DEX screener and
               the For You board, and both key an external row by
               `chain:address` — so the star has to write THAT, or it writes
               an identity nothing else can read and the token silently never
               appears on the watchlist it just confirmed adding.
               `token.key` is already that composite. */
            favoriteKey={token.key}
            /* Authoritative, not derived from the mint's shape: the semi's
               isAggregatedSubject() fallback tests `mint.includes(":")`, and
               every row arriving through this hook carries a BARE mint, so
               that test is false for exactly the rows that ARE aggregated.
               A `sample:` key is the fixture cohort, which is not a real
               Sigma launch either. */
            aggregated={!token.key.startsWith("sample:")}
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
    [openInDock, releaseDock, router, demo]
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
      // The modal branch needs the SAME two identities the dock branch gets
      // (see the DockTokenSemiView mount above). Below 1200px this is the
      // only path, so omitting them here would have left the watchlist bug
      // live on exactly the widths that use it.
      openTokenSemi(toLaunch(token), {
        favoriteKey: token.key,
        aggregated: !token.key.startsWith("sample:"),
      });
    },
    [dockAvailable, dockSemiView, handOffLiveRoom, openTokenSemi]
  );

  return { openToken, dockedKey, portal };
}
