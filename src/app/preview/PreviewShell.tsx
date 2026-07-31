"use client";

// PreviewShell — the view switcher for the consolidated DEV-ONLY /preview
// route. Replaces the four separate replicas (/rail-preview,
// /communities-preview, /userprofile-preview, /foryou-preview).
//
// TWO RULES drive the structure here:
//
//  1. EXACTLY ONE view mounts at a time. Profile and For You each mount their
//     OWN AppShell (fixed left nav, sticky shell bar, the Docking Station
//     column); two shells alive at once fight over fixed positioning and the
//     dock slot registration. So this is a switch, never four hidden panes.
//
//  2. The switcher is a FIXED overlay rendered as a SIBLING of the view, not
//     inside it. AppShell's <main> carries `@container`, and a container
//     becomes the containing block for fixed descendants — a control mounted
//     inside would be positioned against the middle column instead of the
//     viewport. z-[400] clears everything the shell paints: the sticky shell
//     bar is z-50 and the dock's tallest layer (its card menu) is z-[210].

import { useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import type { CommunityCardVM } from "@/lib/communities/discovery";
import { CommunitiesView } from "@/components/communities/CommunitiesView";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import { ShellTopBar, TopBarProvider } from "@/components/chrome/TopBarContext";
import { TwoToneTheme } from "@/components/chrome/TwoToneTheme";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import { ProfilePreviewClient } from "./ProfilePreviewClient";
import { ForYouPreviewClient } from "./ForYouPreviewClient";

const VIEWS = [
  { key: "rail", label: "Rail" },
  { key: "communities", label: "Communities" },
  { key: "profile", label: "Profile" },
  { key: "foryou", label: "For You" },
] as const;

export type PreviewView = (typeof VIEWS)[number]["key"];

const DEFAULT_VIEW: PreviewView = "rail";

function parseView(raw: string | null): PreviewView {
  return VIEWS.some((v) => v.key === raw) ? (raw as PreviewView) : DEFAULT_VIEW;
}

// Fixture columns for the rail — supplied DIRECTLY (see page.tsx), never via
// the global NEXT_PUBLIC_DEMO_MODE flag. Deterministic, so SSR and hydration
// produce the identical rail.
const PREVIEW_COLUMNS = getMockTerminalColumns("trending");

/** The floating view switcher. Modelled on DiamondMarketTabs (ink track,
 *  raised active pill) with the green accent + uppercase label grammar the
 *  rest of the dev chrome uses. */
function PreviewSwitcher({
  view,
  onSelect,
}: {
  view: PreviewView;
  onSelect: (v: PreviewView) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Preview view"
      // Seated in the shell top bar's empty middle gap. Dead centre clipped
      // the search field's right edge (search ends x=677, a centred 350px
      // control starts at x=665) and bottom-centre buried the stat tiles, so
      // it is nudged right into the run of empty bar between the search and
      // the Σ / Live Spaces / Go Live cluster — the one band of this layout
      // that carries no controls in any of the four views.
      className="fixed top-2 left-[calc(50%+2.5rem)] z-[400] inline-flex -translate-x-1/2 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900/95 p-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] backdrop-blur-sm"
    >
      {VIEWS.map((v) => {
        const active = v.key === view;
        return (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(v.key)}
            className={cn(
              "h-8 rounded-lg px-3 text-[12px] font-bold uppercase tracking-wide transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400",
              active
                ? "bg-ink-800 text-green-400 shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                : "text-ink-400 hover:bg-ink-800/60 hover:text-white"
            )}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}

/** Rail view — the standalone PageRailAlternator mount, as on Profile /
 *  For You, with a tall spacer so the offscreen-pause IntersectionObserver
 *  can be exercised by scrolling the rail out of view. */
function RailPreview() {
  return (
    <div className="min-h-screen bg-ink-900 px-8 pt-16">
      <div className="mx-auto max-w-[1100px]">
        <div className="mb-3 text-xs font-bold uppercase tracking-wider text-ink-500">
          PageRailAlternator — standalone mount (as on Profile / For You)
        </div>
        <PageRailAlternator columns={PREVIEW_COLUMNS} />
        <div aria-hidden className="h-[1800px]" />
      </div>
    </div>
  );
}

/** Communities view — the REAL CommunitiesView under the same provider stack
 *  AppShell gives it (rewards bus, platform top bar, two-tone palette). */
function CommunitiesPreview({
  communities,
}: {
  communities: CommunityCardVM[];
}) {
  return (
    <DiamondRewardsProvider>
      <TopBarProvider>
        <div className="min-h-screen bg-ink-900 px-4 pt-14 pb-6 sm:px-7">
          <TwoToneTheme />
          <ShellTopBar />
          <CommunitiesView
            communities={communities}
            railColumns={PREVIEW_COLUMNS}
          />
        </div>
      </TopBarProvider>
    </DiamondRewardsProvider>
  );
}

export function PreviewShell({
  communities,
}: {
  communities: CommunityCardVM[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const view = parseView(params.get("view"));

  const select = useCallback(
    (next: PreviewView) => {
      if (next === view) return;
      // scroll:false — swapping views must not yank the page to the top (the
      // fixed-pane shells own their own scroll regions).
      router.push(`/preview?view=${next}`, { scroll: false });
    },
    [router, view]
  );

  return (
    <>
      <PreviewSwitcher view={view} onSelect={select} />
      {/* key= forces a clean unmount/remount between views so no two AppShell
          trees ever overlap during the transition. */}
      {view === "profile" ? (
        <ProfilePreviewClient key="profile" />
      ) : view === "foryou" ? (
        <ForYouPreviewClient key="foryou" />
      ) : view === "communities" ? (
        <CommunitiesPreview key="communities" communities={communities} />
      ) : (
        <RailPreview key="rail" />
      )}
    </>
  );
}
