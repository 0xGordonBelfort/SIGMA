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
    <div className="sticky top-0 z-10 bg-black/85 backdrop-blur border-b border-ink-600 grid grid-cols-5">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={`/profile/${username}${t.id === "posts" ? "" : `?tab=${t.id}`}`}
          className={cn(
            "h-12 text-xs sm:text-sm font-bold relative transition flex items-center justify-center",
            active === t.id
              ? "text-white"
              : "text-ink-400 hover:bg-ink-800/40"
          )}
        >
          {t.label}
          {active === t.id && (
            <span className="absolute bottom-0 left-1/2 -translate-x-1/2 h-1 w-12 rounded-full bg-white" />
          )}
        </Link>
      ))}
    </div>
  );
}
