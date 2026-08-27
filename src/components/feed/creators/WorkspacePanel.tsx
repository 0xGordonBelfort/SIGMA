"use client";

// WorkspacePanel — one panel of the center docking station.
//
// Structure follows the reference app: a 40px header carrying the panel's
// own tab row and its close control, a chip rail under it, the scrolling
// body, and a button band at the foot with Split bottom / Split right.
// Every panel is self-contained — its own tabs, its own chip, its own
// scroll — which is what makes a split useful rather than decorative.
//
// The vessel is the platform's LOCKED two-tone recipe: ink-900/85 +
// backdrop blur for the shell, ink-800 charcoal for the header plate,
// ink-700/70 hairlines, green as an accent only. The reference app's own
// palette is not used anywhere here.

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
import { TokensPanel } from "./panels/TokensPanel";
import { LeaderboardPanel } from "./panels/LeaderboardPanel";
import { FeedPanel } from "./panels/FeedPanel";
import { AlertsPanel } from "./panels/AlertsPanel";
import type { WorkspaceLaunch } from "./useWorkspaceTokens";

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
  dockedMint,
  onOpenToken,
  viewerUserId,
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
  dockedMint: string | null;
  onOpenToken: (launch: WorkspaceLaunch) => void;
  viewerUserId?: string | null;
}) {
  const chip = chipFor(panel);

  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl",
        "border border-ink-700/70 bg-ink-900/85 backdrop-blur-md"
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
        {panel.tab === "tokens" && (
          <TokensPanel chip={chip} dockedMint={dockedMint} onOpen={onOpenToken} />
        )}
        {panel.tab === "leaderboard" && (
          <LeaderboardPanel chip={chip} dockedMint={dockedMint} onOpen={onOpenToken} />
        )}
        {panel.tab === "feed" && <FeedPanel chip={chip} viewerUserId={viewerUserId} />}
        {panel.tab === "alerts" && <AlertsPanel chip={chip} />}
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
