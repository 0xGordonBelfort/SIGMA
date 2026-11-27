"use client";

// CreatorsWorkspace — the center-column docking station.
//
// Founder 2026-08-27: "The new secondary docking station goes inside the
// center column, between the left navigation and the existing right-side
// Docking Station. It does not touch or replace the right-side dock."
//
// Nothing in this directory imports, wraps or configures <DockStation/>.
// The one line that reaches the right-hand column is the token click,
// which routes through the SAME useDockOrModal path the cue-card grid
// already used (see useCenterDockOpen) — so the right dock's behaviour is
// not merely untouched, it is literally the existing behaviour.
//
// LAYOUT NOTE. The reference app GROWS its rail as you split (280 -> 572px)
// because the chart beside it can give up the space. Here the center
// column is a fixed 680px reading column between two fixed neighbours, so
// a split DIVIDES rather than grows: one panel fills the column, two sit
// at ~334px each. That is the same gesture adapted to a fixed host, not a
// different one.
//
// ⚠️ HYDRATION — the stored layout is read AFTER mount and swapped in, never
// during render. A lazy localStorage initializer would emit server HTML for
// the default layout and client HTML for the stored one — the mismatch class
// the RelativeTime fixture-clock incident was. So the first paint is always
// DEFAULT_STATE on both sides, and the mount effect below replaces it.
// suppressHydrationWarning is not an option here or anywhere.
//
// ⚠️ AND THE `hydrated` GATE ON THE WRITE EFFECT IS LOAD-BEARING. Without it
// the write would fire on the very first commit — before the mount effect's
// setState has landed — and persist DEFAULT_STATE over the user's real
// layout on every cold mount. That turns a per-session reset into a
// permanent one. Do not "simplify" the two effects into one.
//
// This matters because FeedTabs renders the workspace as
// `tab === "thesis" ? <ThesisMarketsPanel/> : <CreatorsWorkspace/>`, so a
// trip to Thesis Markets UNMOUNTS it: without persistence a split workspace
// came back as one default panel. Persistence is what makes the split
// survive a tab switch, not just a reload.

import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_STATE,
  canSplitBottom as canSplitBottomOf,
  canSplitRight as canSplitRightOf,
  closePanel,
  panelCount,
  readStored,
  setPanelChip,
  setPanelTab,
  splitBottom,
  splitRight,
  writeStored,
  type PanelTab,
  type WorkspaceState,
} from "./panelLayout";
import { WorkspacePanel } from "./WorkspacePanel";
import type { BoardToken } from "./useWorkspaceTokens";
import { useCenterDockOpen } from "./useCenterDockOpen";

// NO `viewerUserId` PROP ANY MORE. It existed for exactly one consumer — the
// FeedPanel, which rendered the real PostCard and needed to know who was
// reading so a post could show its own delete affordance. The centre column's
// top-level choices are Memes / Stocks / NFTs now (founder 2026-10-09) and
// none of the three renders a post, so threading a viewer id three components
// deep to be ignored at the bottom would be chrome pretending to be wiring.
// The identity the boards DO need (the watchlist) is device-local by design —
// see useLocalFavorites on why it is localStorage and not a table.
export function CreatorsWorkspace() {
  const [state, setState] = useState<WorkspaceState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);
  // Founder 2026-08-28: the in-house trade flow is the priority, even for
  // tokens that never launched here. A Memes or Stocks row (founder
  // 2026-11-25: the same card on its own tab) opens the semi-expanded ticket
  // in the RIGHT-hand dock (or its modal shell below 1200px), and ⤢ from
  // there goes to the full trading view. The pair-page redirect this replaced
  // is gone. See useCenterDockOpen for what Buy does on an external row: a
  // registry stock fills through the intent rail inside that ticket; any
  // other external token still fails honestly.
  const { openToken, dockedKey, portal } = useCenterDockOpen();

  // READ — once, after mount. readStored() is TOTAL (any malformed or
  // out-of-key payload is null), so a bad blob leaves DEFAULT_STATE standing
  // rather than throwing a render. `hydrated` flips either way: a first-time
  // user with nothing stored must still be allowed to save.
  useEffect(() => {
    const s = readStored();
    if (s) setState(s);
    setHydrated(true);
  }, []);

  // WRITE — every layout change, but ⚠️ ONLY once the read has landed. See
  // the header: an ungated write persists DEFAULT_STATE over the real layout
  // on the first commit of every cold mount.
  useEffect(() => {
    if (hydrated) writeStored(state);
  }, [hydrated, state]);

  const total = panelCount(state);

  const onTab = useCallback(
    (id: string, tab: PanelTab) => setState((s) => setPanelTab(s, id, tab)),
    []
  );
  const onChip = useCallback(
    (id: string, chip: string) => setState((s) => setPanelChip(s, id, chip)),
    []
  );

  return (
    <div
      data-testid="creators-workspace"
      className={[
        // Below lg the page scrolls and panels stack at a usable height.
        // At lg+ /feed is a FIXED PANE: the workspace fills it exactly and
        // each panel scrolls inside itself, so the page never scrolls.
        "flex flex-col gap-2 pb-4",
        "lg:h-full lg:min-h-0 lg:flex-row lg:pb-0",
      ].join(" ")}
    >
      {state.columns.map((col, colIdx) => (
        <div
          key={colIdx}
          className="flex min-w-0 flex-col gap-2 lg:min-h-0 lg:flex-1"
        >
          {col.map((panel, rowIdx) => (
            <div
              key={panel.id}
              className="flex min-h-[60svh] min-w-0 flex-col lg:min-h-0 lg:flex-1"
            >
              <WorkspacePanel
                panel={panel}
                canSplitRight={canSplitRightOf(state)}
                canSplitBottom={canSplitBottomOf(state, colIdx)}
                canClose={total > 1}
                onTab={(t) => onTab(panel.id, t)}
                onChip={(c) => onChip(panel.id, c)}
                onSplitRight={() => setState((s) => splitRight(s, colIdx))}
                onSplitBottom={() => setState((s) => splitBottom(s, colIdx, rowIdx))}
                onClose={() => setState((s) => closePanel(s, colIdx, rowIdx))}
                selectedKey={dockedKey}
                onOpenToken={openToken}
              />
            </div>
          ))}
        </div>
      ))}
      {/* The no-dock branch (below 1200px) portals its ticket from here.
          Rendered once for the whole workspace. */}
      {portal}
    </div>
  );
}
