"use client";

// Content filter tabs sitting under the metrics row. On the real page
// each tab is a Link with a ?tab= query param so the server re-renders
// the content list; the dev replica passes `onSelect` instead and the
// tiles render as buttons switching client state.
//
// Round 37 (item 3): the set is Posts · Replies · Media · Call Outs ·
// Holdings — Media merges the old Videos+Photos filters, Call Outs
// lists the user's callout record (the Callout model), Holdings shows
// the wallet's token holdings. Highlights retired from the row.
import Link from "next/link";
import { cn } from "@/lib/utils";

export type ProfileTab =
  | "posts"
  | "replies"
  | "media"
  | "callouts"
  | "holdings";

const TABS: { id: ProfileTab; label: string }[] = [
  { id: "posts", label: "Posts" },
  { id: "replies", label: "Replies" },
  { id: "media", label: "Media" },
  { id: "callouts", label: "Call Outs" },
  { id: "holdings", label: "Holdings" },
];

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
            href={`/profile/${username}${t.id === "posts" ? "" : `?tab=${t.id}`}`}
            className={tileClass(active === t.id)}
          >
            <span className={labelClass(active === t.id)}>{t.label}</span>
          </Link>
        )
      )}
    </div>
  );
}
