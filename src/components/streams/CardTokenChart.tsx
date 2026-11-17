// CardTokenChart — the green price sparkline on a token live card's thumbnail.
//
// Rest state: a small sparkline blended into the bottom of the thumbnail.
// Hover state: the same chart overlays across the whole thumbnail/video (a
// scrim + a larger line), driven by the parent card's `group` hover.
//
// One useTokenChart call feeds both renders. Real trade data wins; with the
// viewer's demo switch on a deterministic seeded line stands in (design
// surfaces); with it off and no data it renders nothing (never a fabricated
// chart next to a real ticker/mcap).
// Mounted ONLY for token-live cards (caller guards on token.mint).
"use client";

import { useTokenChart } from "@/lib/launchpad/useTokenChart";
import { isValidMintParam } from "@/lib/launchpad/mintParam";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { seededSeries } from "@/lib/streams/seededSeries";
import { Sparkline } from "./Sparkline";

export function CardTokenChart({
  mint,
  expandOnHover = true,
}: {
  mint: string;
  /** Expand to a full-card overlay on hover. Off for cards that play a video on
   *  hover (the video takes over) — only the small rest sparkline is shown. */
  expandOnHover?: boolean;
}) {
  // Synthetic fixture mints ("Demo…", "<ticker>sigmadex") aren't valid base58 —
  // skip the fetch (it would 400) and let the DEMO seeded fallback draw the
  // line. Same predicate the chart route applies, so nothing it refuses is sent.
  const fetchMint = isValidMintParam(mint) ? mint : null;
  const demo = useDemoMode();
  const { priceSeries, loading } = useTokenChart({
    mint: fetchMint,
    range: "24h",
    points: 48,
    refreshMs: 0,
  });
  const points =
    priceSeries.length >= 2
      ? priceSeries
      : demo && !loading
        ? seededSeries(mint)
        : null;
  if (!points) return null;

  return (
    <>
      {/* Rest: small sparkline in the bottom-right corner — always visible, no
          background/border (clean + translucent over the thumbnail). */}
      <div className="pointer-events-none absolute bottom-2 right-2 z-[1] h-8 w-24 transition-opacity duration-200 group-hover:opacity-0">
        <Sparkline points={points} className="h-full w-full" strokeWidth={2} />
      </div>
      {/* Hover: the chart expands to cover the whole card (still clean — no scrim).
          Skipped when a video plays on hover so the video isn't overlaid. */}
      {expandOnHover && (
        <div className="pointer-events-none absolute inset-0 z-[5] opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <Sparkline points={points} className="absolute inset-0 h-full w-full p-4" strokeWidth={2} />
        </div>
      )}
    </>
  );
}
