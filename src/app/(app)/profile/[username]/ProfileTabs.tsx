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
    // Round 32 (item 6): the black-plate strip (full-bleed bg-black/85 +
    // underline indicator) becomes a row of rounded-square TILE buttons —
    // the house ghost-tile idiom (translucent gray rest, solid ink-700
    // active per DashboardTabs/PortfolioTabs). Still sticky under the
    // shell bar; the translucent ink backdrop keeps posts legible as
    // they scroll beneath.
    // Round 32 (amendment): the shell bar is FIXED on desktop (60px), so
    // this row pins beneath it rather than sliding underneath.
    <div className="sticky top-0 lg:top-[60px] z-10 bg-ink-900/90 backdrop-blur border-b border-white/5 px-3 py-2 flex items-center gap-1.5">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={`/profile/${username}${t.id === "posts" ? "" : `?tab=${t.id}`}`}
          className={cn(
            "h-9 flex-1 min-w-0 rounded-lg text-xs sm:text-sm font-bold transition-all duration-150 ease-out flex items-center justify-center active:scale-[0.97]",
            active === t.id
              ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
              : "bg-white/[0.05] border border-white/10 text-ink-400 hover:bg-white/[0.09] hover:text-white"
          )}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
