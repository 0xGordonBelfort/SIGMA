"use client";

// WorkspacePanel — one panel of the center docking station.
//
// Structure follows the reference app: a 40px header carrying the panel's
// own tab row and its close control, a chip rail under it, the scrolling
// body, and a button band at the foot with Split bottom / Split right.
// Every panel is self-contained — its own tabs, its own chip, its own
// scroll — which is what makes a split useful rather than decorative.
//
// The vessel is #151815, the one shared token — see the note on the section
// below. ink-800 charcoal for the header plate, green as an accent only.
// The reference app's own palette is not used anywhere here.

import { PanelBottomClose, Columns2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PanelTabRow, FilterChipRail } from "./PanelChrome";
import {
  PANEL_CHIPS,
  PANEL_TABS,
  chipFor,
  type Panel,
  type PanelTab,
} from "./panelLayout";
// All three boards live in one module — see that file's header for why.
import { MemesPanel, StocksPanel, NftsPanel } from "./panels/TokensPanel";
import type { BoardToken } from "./useWorkspaceTokens";

export function WorkspacePanel({
  panel,
  canSplitRight,
  canSplitBottom,
  canClose,
  onTab,
  onChip,
  onSplitRight,
  onSplitBottom,
  onClose,
  selectedKey,
  onOpenToken,
}: {
  panel: Panel;
  canSplitRight: boolean;
  canSplitBottom: boolean;
  canClose: boolean;
  onTab: (t: PanelTab) => void;
  onChip: (c: string) => void;
  onSplitRight: () => void;
  onSplitBottom: () => void;
  onClose: () => void;
  selectedKey: string | null;
  onOpenToken: (token: BoardToken) => void;
}) {
  const chip = chipFor(panel);

  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl",
        // ⚠️ #151815 — THE ONE SHARED TOKEN (founder 2026-10-11): the
        // semi-expanded trading modal's plate, the dashboard bubbles, and
        // this column are all the same warmer charcoal, on the same #0e100e
        // ground. "No third shade."
        //
        // ⚠️ THIS SUPERSEDES THE PREVIOUS PASS, WHICH MATCHED THE DOCK.
        // Before that, this panel was `bg-ink-900/85` — the one alpha step
        // TwoToneTheme has no rule for (it remaps /60, /40 and /95 and
        // leaves the rest), so it fell through to raw Tailwind #18181B, a
        // bluer tone from a different palette. That was fixed by matching
        // the dock's `bg-ink-900/60`. The founder has since set the target
        // to the semi-modal plate instead, so this is now #151815 — which
        // is LIGHTER than the dock's rgba(14,16,14,.72) by design, not by
        // accident. If the dock should match too, change DockStation.tsx:222;
        // do not quietly drag this one back.
        "border border-[#232723] bg-[#151815] backdrop-blur-sm"
      )}
    >
      {/* Header plate — the charcoal tone of the two-tone pair. */}
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-ink-700/70 bg-ink-800 pl-3 pr-2">
        <PanelTabRow tabs={PANEL_TABS} active={panel.tab} onChange={onTab} />
        {canClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink-400 transition hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X size={13} />
          </button>
        )}
      </header>

      <FilterChipRail chips={PANEL_CHIPS[panel.tab]} active={chip} onChange={onChip} />

      {/* min-h-0 is load-bearing at EVERY level of this tree: /feed is a
          fixed-pane route, so without it a flex child either collapses to
          nothing or pushes the pane past the viewport instead of scrolling
          inside itself. */}
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto" style={{ scrollbarWidth: "none" }}>
        {/* THREE BOARDS (founder 2026-10-09), replacing the v1
            Tokens / Alerts / Leaderboard / Feed row:
              Memes   — the old Tokens board, plus New pairs and Alerts as
                        chips. Alerts moved INTO it: an alert is about a
                        token, so it belongs under the token board.
              Stocks  — the registry's tokenised equities, on the SAME row
                        as Memes (founder 2026-11-25: "same card layout,
                        same styling, just its own tab").
              NFTs    — real Collection rows from the marketplace feed.
            Leaderboards left the centre column for the right-hand Docking
            Station, and the social Feed left the page with its tab.

            Memes and Stocks rows both open the docking station's token
            ticket, which is why both take selectedKey / onOpenToken. A
            registry stock's buy runs through the intent rail inside that
            ticket — TradePanel's dock-only stock prop and the bolt — never
            from the row. NFT rows still open the collection page (pending a
            founder decision), so that board takes neither. */}
        {panel.tab === "memes" && (
          <MemesPanel chip={chip} selectedKey={selectedKey} onOpen={onOpenToken} />
        )}
        {panel.tab === "stocks" && (
          <StocksPanel chip={chip} selectedKey={selectedKey} onOpen={onOpenToken} />
        )}
        {panel.tab === "nfts" && <NftsPanel chip={chip} />}
      </div>

      {/* Button band. A split control that cannot split is REMOVED, not
          disabled — a permanently greyed button at the foot of every
          panel reads as broken chrome rather than a reached limit. */}
      {(canSplitBottom || canSplitRight) && (
        <div className="mx-2 mb-2 mt-1 flex shrink-0 items-center gap-2">
          {canSplitBottom && (
            <SplitButton icon={<PanelBottomClose size={12} />} label="Split bottom" onClick={onSplitBottom} />
          )}
          {canSplitRight && (
            <SplitButton icon={<Columns2 size={12} />} label="Split right" onClick={onSplitRight} />
          )}
        </div>
      )}
    </section>
  );
}

function SplitButton({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-ink-700/70 bg-ink-800",
        "py-1.5 text-[11px] font-semibold text-ink-400 transition",
        "hover:border-green-400/40 hover:text-white",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      )}
    >
      {icon}
      {label}
    </button>
  );
}
