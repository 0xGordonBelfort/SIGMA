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
// HYDRATION. The stored layout is read AFTER mount and swapped in, never
// during render. Reading localStorage in a lazy initializer would emit
// server HTML for the default layout and client HTML for the stored one —
// the exact mismatch class the RelativeTime fixture-clock incident was.
// suppressHydrationWarning is not an option here or anywhere.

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
import { useCenterDockOpen } from "./useCenterDockOpen";

export function CreatorsWorkspace({
  viewerUserId,
}: {
  viewerUserId?: string | null;
}) {
  const [state, setState] = useState<WorkspaceState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);
  const { openToken, dockedMint, portal } = useCenterDockOpen();

  // Swap in the stored layout after the first client render.
  useEffect(() => {
    const stored = readStored();
    if (stored) setState(stored);
    setHydrated(true);
  }, []);

  // Persist only AFTER the read has happened — otherwise the mount pass
  // would write DEFAULT_STATE over the user's saved layout before the
  // effect above ever got to load it.
  useEffect(() => {
    if (!hydrated) return;
    writeStored(state);
  }, [state, hydrated]);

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
                dockedMint={dockedMint}
                onOpenToken={openToken}
                viewerUserId={viewerUserId}
              />
            </div>
          ))}
        </div>
      ))}
      {/* The no-dock branch of the token click (below 1200px) portals its
          ticket from here. Rendered once for the whole workspace. */}
      {portal}
    </div>
  );
}
