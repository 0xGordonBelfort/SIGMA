"use client";

// Hybrid404sModule — the dock's 404s entry (founder 2026-10-09).
//
// A 404 hybrid is a fungible token PEGGED to an NFT collection: escrow the
// NFT and you hold the tokens, return the tokens and the NFT comes back out.
// So the list this view wants is "collections that have a pegged token, and
// what that token is doing".
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THERE IS NO DATA SOURCE. THIS VIEW IS EMPTY ON PURPOSE.
// ─────────────────────────────────────────────────────────────────────────────
// The peg does not exist in the data model, and that is verified rather than
// assumed — src/lib/marketplace/peg.ts is the single seam and states it four
// ways: no column on Collection points at a launch and none on TokenLaunch
// points at a collection; no join table between them; nothing in prisma/sql
// adds one out of band; and the ONE place in the app that claims a token is
// 404-pegged — `features.nftPegged` on the terminal fixtures — comes from an
// explicit list of 13 mock tickers (NFT_PEGGED_FIXTURES in terminalData.ts),
// never a database link. "A hand-picked list rendered as a feature, not a
// database fact."
//
// Downstream of that, GET /api/marketplace/collections hardcodes
// `pegged: false` for every row and says why in situ: resolving the peg is a
// per-row token lookup, so the dock's list "would turn into N queries to label
// a category nobody filtered on" — recorded there as a known narrowing. So the
// collections route cannot tell this view which of its rows are 404s either.
//
// WHAT THIS VIEW THEREFORE DOES, AND WHAT IT REFUSES TO DO:
//   • It renders ONE honest empty state that NAMES the missing peg and the
//     file that will carry it.
//   • It does NOT render the "404" CATEGORY from the collections route. That
//     pill is real and deterministic, but it is the classifier's heuristic
//     over name / symbol / description / layer names — art, not a peg — and
//     dressing a heuristic category as a hybrid list is exactly the
//     fabrication this comment exists to prevent. The marketplace's own
//     Collections tab already offers that pill, under the right name, which
//     is where the control below sends anyone who wants it.
//   • It does NOT fabricate rows, and it has no fixture fallback at all.
//
// WHEN THE PEG LANDS: peg.ts's step 1 becomes live code, the collections
// route can stop hardcoding `pegged: false`, and this file grows a fetch plus
// the shared card row from ./DockListRow — the same grammar Live Tokens,
// Collections and Top Gainers already draw. Nothing else here has to change,
// which is why the empty state is the only thing in it.

import Link from "next/link";
import { DockEmptyState, DockListHeader } from "./DockListRow";

export function Hybrid404sModule() {
  return (
    <div className="pt-2" data-testid="dock-404s">
      {/* The header stays. It is what tells a reader that the empty region
          below is a LIST that has no rows, rather than a view that failed to
          render — and when the peg lands, the columns are already named. */}
      <DockListHeader
        left="404 hybrid"
        right="Token"
        asterisk
        // Dev: no peg exists between a collection and a token yet — see
        // src/lib/marketplace/peg.ts.
        rightTitle="No collection is paired with a token yet."
      />
      <DockEmptyState
        title="No 404 hybrids to list yet"
        body={
          <>
            {/* Dev: nothing in the database records the pairing — no column,
                no join table. Until the peg lands in lib/marketplace/peg.ts
                there is no truthful list to show. */}
            A 404 pairs a collection with one token. Pairing isn&apos;t live
            yet, so this view shows none rather than guessing which
            collections are hybrids.
          </>
        }
      >
        {/* NOT A DEAD CONTROL, and not a stand-in for the list above: the
            marketplace's Collections tab carries the 404 category pill, which
            classifies by art rather than by peg. Labelled for what it is. */}
        <Link
          href="/diamonds?tab=market"
          className="mt-3 inline-flex h-7 items-center rounded-lg border border-ink-700 px-3 text-[11.5px] font-bold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          Browse collections instead
        </Link>
      </DockEmptyState>
    </div>
  );
}
