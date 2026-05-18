"use client";

// Compact top bar — mobile only (≤lg). Desktop renders the LeftSidebar
// instead and never shows this bar.
//
// Per spec the only affordance up here is the Sigma logo on the left;
// tapping it opens the full-height MobileNavDrawer. The previous Post
// + Connect Wallet buttons have been moved into the drawer / removed.
//
// Self-suppresses on the For You feed (/feed) — that page renders its
// own combined Sigma + Tabs sticky row inside FeedTabs so the Sigma
// and the For You / Trending / Live tabs share a single horizontal
// eyeline. Showing this bar on top of that row would double-stack.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";

export function MobileTopBar({
  onOpenDrawer,
}: {
  onOpenDrawer: () => void;
}) {
  const pathname = usePathname();
  if (pathname === "/feed") return null;

  return (
    <header className="lg:hidden fixed top-0 inset-x-0 z-30 bg-black/80 backdrop-blur border-b border-ink-600 h-14 flex items-center justify-between px-4">
      <button
        type="button"
        onClick={onOpenDrawer}
        aria-label="Open navigation"
        className="h-10 w-10 rounded-2xl hover:bg-ink-700 inline-flex items-center justify-center transition"
      >
        <SigmaMark size={28} />
      </button>
      {/* Direct Messages shortcut — small chat icon on the right
          of the top bar. Same eye line as the Sigma drawer
          trigger on the left. Uses MessageCircle (chat symbol)
          instead of Mail for consistency with the rest of the
          app's DM affordances. */}
      <Link
        href="/messages"
        aria-label="Direct messages"
        title="Direct messages"
        className="h-10 w-10 rounded-2xl hover:bg-ink-700 inline-flex items-center justify-center text-ink-200 hover:text-white transition"
      >
        <MessageCircle size={20} />
      </Link>
    </header>
  );
}
