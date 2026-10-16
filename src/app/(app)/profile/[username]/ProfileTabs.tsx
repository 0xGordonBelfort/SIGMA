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
      // min-h-[40px]: at 375px five tiles across land at ~64×33px, under the
      // touch floor, and these are the profile's primary content switchers.
      // sm:+ already clears 40px, so this only bites on mobile.
      "group flex items-center justify-center rounded-xl border min-h-[40px] px-1 py-2.5 sm:py-3 text-center transition-all duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
      isActive
        ? "border-green-400/40 bg-ink-800 -translate-y-px"
        : "border-ink-700/70 bg-ink-950 hover:border-green-400/40 hover:bg-ink-800 hover:-translate-y-px"
    );
  const labelClass = (isActive: boolean) =>
    cn(
      "w-full truncate text-[9px] sm:text-[11px] font-semibold uppercase tracking-wide sm:tracking-wider transition-colors",
      isActive ? "text-white" : "text-ink-400 group-hover:text-green-300"
    );
  return (
    // Round 35 (item 1): no backdrop plate — the five buttons are the
    // EXACT stats-tile chrome (StatTile in ProfileHeader) in the same
    // 5-col grid gutter, in-flow.
    <div className="px-4 py-3 grid grid-cols-5 gap-1.5 sm:gap-2">
      {TABS.map((t) =>
        onSelect ? (
          <button
            key={t.id}
            type="button"
            onClick={() => onSelect(t.id)}
            className={tileClass(active === t.id)}
          >
            <span className={labelClass(active === t.id)}>{t.label}</span>
          </button>
        ) : (
          <Link
            key={t.id}
            href={`/profile/${username}${
              t.id === DEFAULT_PROFILE_TAB ? "" : `?tab=${t.id}`
            }`}
            className={tileClass(active === t.id)}
          >
            <span className={labelClass(active === t.id)}>{t.label}</span>
          </Link>
        )
      )}
    </div>
  );
}
