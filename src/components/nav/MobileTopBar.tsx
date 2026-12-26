"use client";

// Compact top bar — mobile only (≤lg). Desktop renders the LeftSidebar
// instead and never shows this bar.
//
// Per spec the only affordance up here is the Sigma logo on the left;
// tapping it opens the full-height MobileNavDrawer. The previous Post
// + Connect Wallet buttons have been moved into the drawer / removed.
//
// Self-suppresses on the feed page (/feed). That page used to carry its own
// combined Sigma + Tabs row inside FeedTabs, and this bar stood down so the
// two would not double-stack. The founder removed that row on 2026-12-22
// ("Remove the top header strip entirely … That real estate goes back to the
// feed"), so /feed has NO top bar on a phone, on purpose: its page starts at
// the balance header. Do not bring this bar back there to "fill the gap". A
// profile has none either: its cover starts at the top (phoneTop.ts).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { drawsOwnPhoneTop } from "./phoneTop";
import { BetaHeaderControls } from "@/components/beta/BetaHeaderControls";

export function MobileTopBar({
  onOpenDrawer,
}: {
  onOpenDrawer: () => void;
}) {
  const pathname = usePathname();
  if (drawsOwnPhoneTop(pathname)) return null;

  return (
    <header className="lg:hidden fixed top-0 inset-x-0 z-30 bg-ink-800 backdrop-blur border-b border-ink-700 h-14 flex items-center justify-between px-4">
      <button
        type="button"
        onClick={onOpenDrawer}
        aria-label="Open navigation"
        className="h-10 w-10 rounded-2xl hover:bg-ink-700 inline-flex items-center justify-center transition"
      >
        <SigmaMark size={28} />
      </button>
      <div className="flex items-center gap-1">
        {/* Beta feedback pad (and, in its header, the demo switch). Renders
            nothing outside a beta build or signed out, leaving the DM link
            alone on the right exactly as before. */}
        <BetaHeaderControls variant="mobile" />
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
      </div>
    </header>
  );
}
