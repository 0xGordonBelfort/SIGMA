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
  // "prediction" is gone from it on purpose. The old ?market= deep link
  // lands on the tab; the board lists every open market.
  void market;
  redirect("/launchpad?tab=thesis");
}
