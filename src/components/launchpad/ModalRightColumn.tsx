"use client";

// ModalRightColumn — the LaunchDetailModal's companion side
// panel. Dynamic content based on the active viewMode.
//
// Layouts per viewMode:
//   • "trading" / "voice" / "studio":
//       Two rounded-3xl green-ringed bubbles:
//         [ Chat 60% ]
//         [ Swap 40% ]
//   • "video":
//       Verbatim copy of the Creator Tokens page right column
//       (SharedLaunchRightRail) — chart → swap → chat, all in
//       rounded-2xl ink-bordered cards on a `flex flex-col
//       gap-3` stack. Same chrome, same order, same proportions,
//       same `ChartMetaBar` band above the chart. Page-rail and
//       modal stay pixel-identical so the visual story doesn't
//       break when the user expands a card into full-video view.

import { cn } from "@/lib/utils";
import { LaunchCandleChart } from "./LaunchCandleChart";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import { TokenChatHoldersPanel } from "./TokenChatHoldersPanel";
import type { StageRole } from "@/components/stream/MobileLiveLayout";
import type { FakeSigmaLaunch } from "./fakeLaunches";

/** Identity passed up when the host invites a Live Chat author onto the
 *  stage. */
export interface StageInvitee {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export type ModalRightColumnViewMode =
  | "trading"
  | "video"
  | "voice"
  | "studio";

interface ModalRightColumnProps {
  launch: FakeSigmaLaunch;
  viewMode: ModalRightColumnViewMode;
  /** Token the SWAP trades. Defaults to `launch`; the live Trading
   *  View points it at whatever token is selected in the DEX drawer
   *  ("Trade"), so the right rail is one live swap that follows the
   *  selection. The chart + chat stay on the modal's own launch. */
  swapLaunch?: FakeSigmaLaunch;
  /** When true (the swap is showing a DEX-selected token), the swap
   *  renders in the brighter "active" green. */
  swapHighlight?: boolean;
  /** Host action — invite a Live Chat author onto the stage as a
   *  speaker or co-host. Wired into the Live Chat rows' ⋯ menu. */
  onInviteToStage?: (invitee: StageInvitee, role: StageRole) => void;
}

// Shared chrome for the modal's default bubble family (Trading /
// Voice / Studio): rounded-3xl + green-ringed shadow. Extracted
// once so it isn't duplicated. The Full Video branch
// intentionally does NOT use this — it mirrors the Creator
// Tokens page rail's `rounded-2xl border-ink-700 bg-ink-900/60`
// chrome instead, per the verbatim copy spec.
const MODAL_BUBBLE_STYLE: React.CSSProperties = {
  transform: "translateZ(0)",
  contain: "layout style paint",
  isolation: "isolate",
  boxShadow:
    "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
};

function ModalBubble({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-3xl border border-ink-600 bg-black overflow-hidden",
        className
      )}
      style={MODAL_BUBBLE_STYLE}
    >
      {children}
    </div>
  );
}

export function ModalRightColumn({
  launch,
  viewMode,
  swapLaunch,
  swapHighlight,
  onInviteToStage,
}: ModalRightColumnProps) {
  // The token the swap trades — follows the DEX selection when set.
  const swapTarget = swapLaunch ?? launch;
  if (viewMode === "video") {
    // Verbatim copy of SharedLaunchRightRail's chart → swap →
    // chat stack — same outer wrapper, same rounded-2xl bubble
    // chrome, same component order. ChartMetaBar (% · holders
    // · age + ATH progress bar) is intentionally OMITTED here:
    // those metrics overlapped with the swap's numeric cluster
    // and were moved up into the modal's center header just
    // above the video (see FullVideoMetricStrip in
    // LaunchDetailModal). The chart still renders cleanly with
    // its own internal timeframe tabs underneath.
    return (
      <div
        className="hidden lg:flex relative shrink-0 flex-col gap-3"
        style={{ width: 320, height: "min(920px, 96vh)" }}
        aria-label="Chat, chart, and swap"
      >
        {/* MINI CHART — sits at the top of the column. */}
        <div className="shrink-0">
          <LaunchCandleChart
            mint={launch.mint}
            height={200}
            showTimeframeTabs
          />
        </div>
        <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
          {/* SimpleSwapPanel — same Pump.fun-style swap surface
              used in the expanded LaunchDetailModal's companion
              side panel. */}
          <SimpleSwapPanel launch={swapTarget} compact highlight={swapHighlight} />
        </div>
        {/* SOCIAL PANEL — same TokenChatHoldersPanel the
            expanded LaunchDetailModal uses. flex-1 absorbs the
            remaining vertical space. */}
        <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
          <TokenChatHoldersPanel
            launch={launch}
            onInviteToStage={onInviteToStage}
          />
        </div>
      </div>
    );
  }

  // Default: Trading / Voice / Studio — Chat 60% + Swap 40%
  // using the modal's rounded-3xl green-ringed bubble chrome.
  return (
    <div
      className="hidden lg:flex relative shrink-0 flex-col gap-3"
      style={{ width: 320, height: "min(920px, 96vh)" }}
      aria-label="Live chat and swap"
    >
      {/* Chat — top 60%. flex-[3] paired with the swap's
          flex-[2] divides the gap-adjusted height in a 3:2
          ratio (= 60% / 40%) so the gap between bubbles
          doesn't push either out of view. */}
      <ModalBubble className="flex-[3] min-h-0 flex flex-col">
        {/* Second tab next to "Live Chat" is "Callouts" on every surface
            (incl. the live Trading View). Trending lives in the Trading
            View's main-area data dropdown instead. */}
        <TokenChatHoldersPanel
          launch={launch}
          secondTab="calls"
          onInviteToStage={onInviteToStage}
        />
      </ModalBubble>
      {/* Swap — bottom 40%. Follows the DEX "Trade" selection. */}
      <ModalBubble className="flex-[2] min-h-0 overflow-y-auto">
        <SimpleSwapPanel launch={swapTarget} highlight={swapHighlight} />
      </ModalBubble>
    </div>
  );
}
