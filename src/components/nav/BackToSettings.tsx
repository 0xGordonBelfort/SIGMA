// BackToSettings — shared back-affordance used at the top of every
// page that's reachable from /settings. Provides one consistent way
// to return to the Settings hub from any sub-page (Privacy Policy,
// Terms of Service, Wallet, etc.) so users never have to fall back
// on the browser back button.
//
// Style is intentionally lightweight: a small arrow + "Settings"
// label rendered at the natural top of the page above the heading.
// Hover treatment matches Sigma's other nav rows (background lift +
// text brightening) so it reads as a familiar back affordance.
//
// Lives in src/components/nav/ rather than under /settings/ because
// it's used from /terms and other top-level routes that aren't
// under the /settings/ folder. Keep it stateless and dependency-
// free so any future sub-page can drop it in with a single import.

import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function BackToSettings({
  /** Override the label for routes where "Settings" doesn't make
   *  sense (e.g. a sub-page reached from somewhere else as well). */
  label = "Settings",
  /** Override the destination if a page wants to go back somewhere
   *  other than /settings. Defaults to the Settings hub. */
  href = "/settings",
}: {
  label?: string;
  href?: string;
} = {}) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 -ml-2 px-2 py-1.5 rounded-full text-[13px] font-bold text-ink-300 hover:text-white hover:bg-ink-800/80 transition"
    >
      <ArrowLeft size={16} strokeWidth={2.5} />
      <span>{label}</span>
    </Link>
  );
}
