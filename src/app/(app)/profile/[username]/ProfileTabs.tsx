"use client";

// Content filter tabs sitting under the metrics row. On the real page
// each tab is a Link with a ?tab= query param so the server re-renders
// the content list; the dev replica passes `onSelect` instead and the
// tiles render as buttons switching client state.
//
// Founder 2026-10-06: the set is Positions · Call Outs · Posts ·
// Holdings · Launches. Replies and Media are RETIRED — this is a
// trader's profile, and a reply filter was shelf space the book needed.
//
//   • Positions  LEADS, and is the default: the live book is what a
//                visitor actually wants off a trader's profile.
//   • Call Outs  conviction markets (money behind a thesis) AND calls on
//                other people's trades — every callout carries one. Also
//                the diamond-points earner feeding the vault scan.
//   • Posts      the timeline, pinned post included.
//   • Holdings   the archive: open AND closed positions.
//   • Launches   what this account has put through the launchpad.
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

// The type, the default and the table live in ./profileTabs — a module with
// NO "use client" — because the server page needs the DEFAULT as a real
// string. Re-exported here so every existing import of `ProfileTab` /
// `DEFAULT_PROFILE_TAB` from this file keeps working.
// ⚠️ ONLY THE TYPE is re-exported. Re-exporting the VALUES from this
// "use client" module turned them back into client references — the exact
// thing that 500'd every profile on beta — so a server component importing
// `DEFAULT_PROFILE_TAB` from here would have reintroduced the bug with the
// fix already in place. Values come from ./profile-tabs, by every consumer.
export { type ProfileTab } from "./profile-tabs";
import {
  PROFILE_TABS,
  DEFAULT_PROFILE_TAB,
  type ProfileTab,
} from "./profile-tabs";

const TABS = PROFILE_TABS;

/**
 * The five-tile strips' scale (the app-wide responsive rule: the same design
 * smaller, never a breakpoint hop). The DESIGN is the desktop tile — 11px
 * tracking-wider labels, 18px/28px values, 12px vertical padding, 8px gutter,
 * 8px radius (rounded-xl) — and STRIP_DESIGN_W is the grid width at which the longest
 * label on any of the three strips (the profile's stats, the profile's
 * content tabs, the token profile's tabs) sits whole at that size. Below it
 * the strip measures its own content box and every dimension becomes
 * design × k, so a phone shows the desktop tile, smaller — instead of the
 * old text-[9px] hop. Labels floor at 9px (LABEL_MIN_PX), so at the
 * narrowest phones the longest can still ellipsize (founder Q8). Hairline borders stay 1px; the 40px
 * touch floor on the tab tiles stays as it was. All three strips share the
 * one design width, so at any page width they land on the same k.
 */
export const STRIP_DESIGN_W = 540;
/** Strip labels never render below this (no new sub-9px type; Q8). */
export const LABEL_MIN_PX = 9;

export function useStripScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const w =
        el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const raw = w > 0 ? w / STRIP_DESIGN_W : 1;
      const clamped = Math.min(1, Math.max(0.5, raw));
      setK(Math.floor(clamped * 1000) / 1000);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, k] as const;
}

/** Design × k for each part of a strip; the classes carry no sizes. */
export function stripStyle(k: number): {
  grid: CSSProperties;
  tile: CSSProperties;
  value: CSSProperties;
  label: CSSProperties;
} {
  return {
    grid: { columnGap: 8 * k, rowGap: 8 * k },
    tile: {
      paddingTop: 12 * k,
      paddingBottom: 12 * k,
      paddingLeft: 4 * k,
      paddingRight: 4 * k,
      // rounded-xl is 8px under the repo's 0.65 corner scale.
      borderRadius: 8 * k,
      gap: 2 * k,
    },
    // text-lg: 18px on a 28px line (its line-height is what renders on
    // main, not leading-tight's), both × k.
    value: { fontSize: 18 * k, lineHeight: `${28 * k}px` },
    // tracking-wider at 11px is 0.55px; it scales with k. The type itself
    // floors at 9px (main's phone size): no label renders under 9px. Below
    // k ≈ 0.82 the longest labels can ellipsize again at that floor —
    // the type-floor call is the founder's (Q8), a one-line change here.
    label: {
      fontSize: Math.max(LABEL_MIN_PX, 11 * k),
      letterSpacing: `${0.55 * k}px`,
    },
  };
}

export function ProfileTabs({
  username,
  active,
  onSelect,
}: {
  username: string;
  active: ProfileTab;
  /** Client-state mode (the dev replica): tiles become buttons calling
   *  this instead of Links. Omitted on the real server-rendered page. */
  onSelect?: (tab: ProfileTab) => void;
}) {
  const tileClass = (isActive: boolean) =>
    cn(
      // min-h-[40px]: the touch floor for the profile's primary content
      // switchers; it holds while the strip scales (sizes live in
      // stripStyle, design × k).
      "group flex items-center justify-center border min-h-[40px] text-center transition-all duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
      isActive
        ? "border-green-400/40 bg-ink-800 -translate-y-px"
        : "border-ink-700/70 bg-ink-950 hover:border-green-400/40 hover:bg-ink-800 hover:-translate-y-px"
    );
  const labelClass = (isActive: boolean) =>
    cn(
      "w-full truncate font-semibold uppercase tracking-wider transition-colors",
      isActive ? "text-white" : "text-ink-400 group-hover:text-green-300"
    );
  const [stripRef, k] = useStripScale();
  const st = stripStyle(k);
  return (
    // Round 35 (item 1): no backdrop plate — the five buttons are the
    // EXACT stats-tile chrome (StatTile in ProfileHeader) in the same
    // 5-col grid gutter, in-flow.
    <div ref={stripRef} className="px-4 py-3 grid grid-cols-5" style={st.grid}>
      {TABS.map((t) =>
        onSelect ? (
          <button
            key={t.id}
            type="button"
            onClick={() => onSelect(t.id)}
            className={tileClass(active === t.id)}
            style={st.tile}
          >
            <span className={labelClass(active === t.id)} style={st.label}>
              {t.label}
            </span>
          </button>
        ) : (
          <Link
            key={t.id}
            href={`/profile/${username}${
              t.id === DEFAULT_PROFILE_TAB ? "" : `?tab=${t.id}`
            }`}
            className={tileClass(active === t.id)}
            style={st.tile}
          >
            <span className={labelClass(active === t.id)} style={st.label}>
              {t.label}
            </span>
          </Link>
        )
      )}
    </div>
  );
}
