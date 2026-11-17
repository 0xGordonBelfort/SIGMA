// HeroTokenChart — the small green price chart on the LEFT of the featured-live
// hero, for TOKEN-LIVE items only.
//
// It pulls REAL data from useTokenChart (the same launchpad source LaunchMiniChart
// uses) via the token's mint, and feeds priceSeries straight into Sparkline.
//
// HONESTY: when a token has no indexed trades yet (presale / fresh launch /
// indexer miss) priceSeries is empty. We DO NOT fabricate a price line in prod —
// drawing an invented chart next to a real ticker + market cap would mislead.
// With the viewer's demo switch off we render nothing; only with it on (investor
// demos / design review on an empty DB) do we draw a clearly-synthetic seeded
// line so the hero isn't empty. We also suppress the fallback while the fetch is in flight so a
// real-data token never flashes a fake line before its points arrive.
//
// Rules of hooks: useTokenChart is called unconditionally (first statement); the
// component is mounted ONLY for token-live items with a mint (the hero guards on
// token.mint), so the hook never receives an empty mint. Cycling to a different
// token just changes the `mint` prop (it's in the hook's effect deps).
"use client";

import { useTokenChart } from "@/lib/launchpad/useTokenChart";
import { isValidMintParam } from "@/lib/launchpad/mintParam";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { seededSeries } from "@/lib/streams/seededSeries";
import { Sparkline } from "./Sparkline";

/** Point count for the hero chart — shared so the real series and the seeded
 *  DEMO fallback render at the same density. */
const HERO_CHART_POINTS = 48;

export function HeroTokenChart({
  mint,
  className,
}: {
  mint: string;
  className?: string;
}) {
  // Synthetic fixture mints ("Demo…", "<ticker>sigmadex") aren't valid base58 —
  // skip the fetch (it would 400) and let the DEMO seeded fallback draw the
  // line. Same predicate the chart route applies, so nothing it refuses is sent.
  const fetchMint = isValidMintParam(mint) ? mint : null;
  const { priceSeries, loading } = useTokenChart({
    mint: fetchMint,
    range: "24h",
    points: HERO_CHART_POINTS,
    refreshMs: 0,
  });
  const demo = useDemoMode();

  // Real trade data → real line.
  if (priceSeries.length >= 2) {
    return <Sparkline points={priceSeries} className={className} strokeWidth={2} />;
  }
  // No real series: synthetic line ONLY with the viewer's demo switch on, and
  // only once the fetch has settled. Off, render nothing rather than fabricate
  // a chart.
  if (demo && !loading) {
    return (
      <Sparkline points={seededSeries(mint)} className={className} strokeWidth={2} />
    );
  }
  return null;
}
