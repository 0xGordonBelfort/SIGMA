// Thesis markets on a token (founder 2026-10-23, beta item 26).
//
//   GET  → the OPEN paper markets about this mint: question, the poster,
//          the poster's opening side and size (their earliest bet), the
//          current odds (the Yes outcome's price), pool depth, the outcome
//          ids a buy needs
//   POST → REFUSED, always (founder 2026-12-11). This route used to open a
//          paper market from a free-text question, a side and a stake. A
//          thesis market is now created only with its thesis, in Create
//          Thesis (POST /api/theses with `market`), from a machine-readable
//          exit condition: the asset, above or below, the exact level and the
//          deadline, which the oracle checks at resolution. "No free-text
//          questions for real-money markets; the condition has to be
//          machine-readable or the resolution can't run."
//
// The reader is getThesisMarketCards (src/lib/predictions/getOpenMarkets.ts)
// — the prediction feed's own card shape with `thesis` set, so every surface
// (this modal, the DEX's Thesis Markets tab, the live room's deck, the
// timeline's discovery slots) draws the SAME card and bet flow, rebranded
// (founder correction 2026-10-23: "rebrand, don't rebuild"). The paper
// markets already open stay listed and bettable until they close.
//
// A thesis market is SCOPED TO ITS TOKEN PAGE. It is user-created without
// the admin approval a suggested market goes through, so every site-wide
// open-market read (the /prediction-markets feed, the home feed's discovery
// cards, the live cards) excludes rows with a tokenMint — the market is
// reachable from the token it is about, and from its own /prediction-
// markets/<slug> page, nowhere else (review 2026-10-23).
import { NextResponse } from "next/server";
import { safeDecodeURIComponent } from "@/lib/safeDecode";
import { getThesisMarketCards } from "@/lib/predictions/getOpenMarkets";
import { getDemoMode } from "@/lib/demoModeServer";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  const { mint: raw } = await params;
  const mint = safeDecodeURIComponent(raw);
  const markets = await getThesisMarketCards({ mint, demo: await getDemoMode() });
  return NextResponse.json({ markets });
}

/** No market is created here, with or without a question: a thesis market
 *  is made with its thesis in Create Thesis, from its exit condition. */
export async function POST() {
  return NextResponse.json(
    {
      error: "THESIS_MARKET_NEEDS_CONDITION",
      detail:
        "Thesis markets are created with their thesis in Create Thesis, from an exit condition: the asset, above or below, the level and the deadline. Free-text questions are not taken.",
    },
    { status: 410 }
  );
}
