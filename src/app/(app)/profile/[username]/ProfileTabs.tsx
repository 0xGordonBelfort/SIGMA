// Server-rendered content filter tabs sitting under the metrics row.
// Each tab is a Link with ?tab= query param so server can re-render the post list.
import Link from "next/link";
import { cn } from "@/lib/utils";

export type ProfileTab =
  | "posts"
  | "replies"
  | "highlights"
  | "videos"
  | "photos";

const TABS: { id: ProfileTab; label: string }[] = [
  { id: "posts", label: "Posts" },
  { id: "replies", label: "Replies" },
  { id: "highlights", label: "Highlights" },
  { id: "videos", label: "Videos" },
  { id: "photos", label: "Photos" },
];

export function ProfileTabs({
  username,
  active,
}: {
  username: string;
  active: ProfileTab;
}) {
  return (
    // Round 35 (item 1): the r32 translucent backdrop plate (bg-ink-900/90 +
    // backdrop-blur + border-b, sticky) is GONE — nothing renders behind the
    // row. The five buttons are the EXACT stats-tile chrome from the
    // Following/Followers/Posts/Streams/Referrals row above (StatTile in
    // ProfileHeader): same grid gutter, same rounded-xl border-ink-700/70
    // bg-ink-950 tiles, same hover treatment (green border + ink-800 +
    // raise). Active = that hover state held. In-flow (non-sticky): with
    // the r33 fixed panes the header region is already pinned, and a
    // floating plateless row over scrolling posts would collide.
    <div className="px-4 py-3 grid grid-cols-5 gap-1.5 sm:gap-2">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={`/profile/${username}${t.id === "posts" ? "" : `?tab=${t.id}`}`}
          className={cn(
            "group flex items-center justify-center rounded-xl border px-1 py-2.5 sm:py-3 text-center transition-all duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
            active === t.id
              ? "border-green-400/40 bg-ink-800 -translate-y-px"
              : "border-ink-700/70 bg-ink-950 hover:border-green-400/40 hover:bg-ink-800 hover:-translate-y-px"
          )}
        >
          <span
            className={cn(
              "w-full truncate text-[9px] sm:text-[11px] font-semibold uppercase tracking-wide sm:tracking-wider transition-colors",
              active === t.id
                ? "text-white"
                : "text-ink-400 group-hover:text-green-300"
            )}
          >
            {t.label}
          </span>
        </Link>
      ))}
    </div>
  );
}
