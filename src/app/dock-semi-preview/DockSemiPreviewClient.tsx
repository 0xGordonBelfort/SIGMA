"use client";

// Renders the REAL DockTokenSemiView (whose token branch is the redesigned
// layout) inside a verbatim replica of AppShell's dock-shell in override
// mode, wrapped in the same `DockTakeoverFrame bare` recipe useOpenTokenSemi
// uses — the dock's own mount, not a lookalike.
//
// ⚠️ Judge FINAL behavior in the real dock: preview routes have disagreed
// with the dock before (the /liveroom-v2-preview parallax lesson).

import { useMemo, useState } from "react";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { DockTakeoverFrame } from "@/components/dock/useDockOrModal";
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { fakeLaunchToTv2Token } from "@/components/launchpad/fakeLaunchToTv2Token";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import {
  LiveRoomProvider,
  LiveRoomHost,
} from "@/components/liveroom/LiveRoomController";
import { cn } from "@/lib/utils";

// Fixture rows ship without banner art, but the redesign's headline feature
// IS the profile-style banner — so the preview stamps a deterministic banner
// per ticker. PREVIEW-ONLY: nothing upstream reads these copies.
const previewBanner = (seed: string) =>
  `https://picsum.photos/seed/${seed}-banner/960/320`;

export function DockSemiPreviewClient() {
  const candidates = useMemo(() => {
    const live = FAKE_SIGMA_LAUNCHES.filter((l) => l.phase !== "presale").slice(
      0,
      4
    );
    // ATH showcase (founder 2026-08-20: "show me the flip") — the first row
    // presented AS GRADUATED, so the bonding bar wears its gold all-time-high
    // face and the rest of the modal renders the graduated state (AMM venue,
    // no curve chip). Preview framing only; the value printed is the
    // fixture's own athUsd.
    const grad = live[0]
      ? [{ ...live[0], isLive: false, phase: "graduated" as const }]
      : [];
    return [...live, ...grad];
  }, []);
  const [idx, setIdx] = useState(0);
  const launch = candidates[idx];
  const token = useMemo(() => {
    const withBanner: FakeSigmaLaunch = {
      ...launch,
      bannerUrl: launch.bannerUrl ?? previewBanner(launch.ticker.toLowerCase()),
      bannerMediaType: launch.bannerMediaType ?? "image",
    };
    return fakeLaunchToTv2Token(withBanner);
  }, [launch]);

  return (
    // LiveRoomProvider + Host: the LIVE pill's openRoom needs the app's
    // room controller. No dock slot registers in this sandbox, so the
    // controller's own fallback presents the room as the MODAL surface —
    // fine for judging the pill; judge the true dock flip in the real app.
    <LiveRoomProvider>
    <main
      className="min-h-screen w-full flex flex-col items-center justify-center gap-4 py-8 px-4"
      style={{ background: "#0b0b0b" }}
    >
      {/* Token picker — iterate the header against different art/name widths. */}
      <div className="flex items-center gap-2">
        {candidates.map((l, i) => (
          <button
            key={`${l.mint}-${l.phase}`}
            type="button"
            onClick={() => setIdx(i)}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition",
              i === idx
                ? "border-green-400/60 bg-green-500/10 text-green-300"
                : "border-ink-700 bg-ink-800 text-ink-300 hover:text-white"
            )}
          >
            ${l.ticker}
            {l.phase === "graduated" ? " · ATH" : ""}
          </button>
        ))}
      </div>
      {/* Verbatim dock-shell replica (AppShell dock column, override mode). */}
      <div
        data-testid="dock-shell"
        className="h-[min(910px,calc(100vh-92px))] w-[520px] rounded-[24px] border border-ink-700 bg-ink-900/80 shadow-[0_28px_70px_-30px_rgba(0,0,0,0.9)] backdrop-blur-sm px-3 py-0 overflow-hidden"
      >
        <div data-testid="dock-semi-view" className="h-full min-h-0">
          <DiamondRewardsProvider>
            <DockTakeoverFrame
              key={`${launch.mint}-${launch.phase}`}
              label="Creator token"
              bare
              seamless
              onClose={() => {}}
            >
              <DockTokenSemiView
                token={token}
                onExpand={() => {}}
                onClose={() => {}}
              />
            </DockTakeoverFrame>
          </DiamondRewardsProvider>
        </div>
      </div>
      <LiveRoomHost currentUser={null} />
    </main>
    </LiveRoomProvider>
  );
}
