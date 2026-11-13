// /prediction-markets — DEPRECATED standalone route. The predictions
// experience was consolidated into the Sigma Terminal's Predictions tab
// (/launchpad?tab=predictions) so there is ONE canonical surface: the
// standalone mount here still rendered the OLD page chrome (the
// "Predictions" h1 + Paper-trading badge) and opened the full
// MarketViewV2 takeover on every card click and ?market= deep link,
// while the Terminal tab rendered the redesigned cue grid + dock semi —
// the "flips between new and old depending on how I navigate" bug
// (founder 2026-08-24).
//
// This file stays only to keep saved bookmarks, share links,
// notification hrefs and profile-callout rows working — the /presale
// precedent. ?market=<id> deep links are forwarded so they land on the
// same market inside the Terminal (its embed opens the dock semi ticket
// on dock-bearing viewports, the in-page V2 below them).

import { redirect } from "next/navigation";
import { HashMarketRedirect } from "./HashMarketRedirect";

export const metadata = {
  title: "Thesis Markets · Sigma",
};

export default async function PredictionMarketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const market = typeof sp?.market === "string" ? sp.market : "";
  // Founder 2026-10-24: the surface is THESIS MARKETS now — token-conviction
  // bets, no oracle settlement, no external resolution — and the word
  // "prediction" is gone from it on purpose.
  //
  // The ?market=<id|slug> deep link is FORWARDED, never dropped: the feed's
  // and dock's Bet buttons, the dock share URL and profile MARKET callouts all
  // name one market, and the board loads that market on demand (launchpad
  // page → getMarketCardByRef) and opens its ticket. Dropping it landed every
  // one of those taps on a board without the market.
  if (market) {
    redirect(`/launchpad?tab=thesis&market=${encodeURIComponent(market)}`);
  }
  // The `#<slug>` form (quote posts, Expand → copy link, the cue card's
  // fallback) never reaches the server — the fragment is client-only — so a
  // tiny client hop reads it and forwards it the same way. With no fragment
  // it lands on the tab itself.
  return <HashMarketRedirect />;
}
