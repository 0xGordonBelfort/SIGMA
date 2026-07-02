// LiveRow — a titled section for the Live page (Pump.fun-style): a heading on
// the left and a STATIC responsive grid of cards beneath (NO horizontal
// scrolling).
//
// On desktop it shows up to 6 cards in a single row (fewer columns as the
// viewport narrows); when there are more than fit, the caller caps the list to
// 6. A "Show all → full category page" affordance existed here but was removed
// (2026-07-01, per user direction) until the destination pages actually exist —
// re-add a link prop alongside the real /streams category routes, not before.
import type { ReactNode } from "react";

export function LiveRow({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-bold text-white lg:text-xl">{title}</h2>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {children}
      </div>
    </section>
  );
}
