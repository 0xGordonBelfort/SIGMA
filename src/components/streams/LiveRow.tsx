// LiveRow — a titled section for the Live page (Pump.fun-style): a heading on
// the left, an optional "Show all" link on the right, and a STATIC responsive
// grid of cards beneath (NO horizontal scrolling).
//
// On desktop it shows up to 6 cards in a single row (fewer columns as the
// viewport narrows); when there are more than fit, the caller caps the list to
// 6 and the user clicks "Show all" to see the full category. Card children are
// fluid (w-full) and fill the grid cells.
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export function LiveRow({
  title,
  showAllHref,
  children,
}: {
  title: string;
  /** When set, renders a "Show all ›" link to the full category. */
  showAllHref?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-bold text-white lg:text-xl">{title}</h2>
        {showAllHref && (
          <Link
            href={showAllHref}
            className="inline-flex shrink-0 items-center gap-0.5 rounded text-sm font-semibold text-ink-300 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            Show all
            <ChevronRight size={16} />
          </Link>
        )}
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {children}
      </div>
    </section>
  );
}
