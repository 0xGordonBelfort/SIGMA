// GET /api/theses/market-modes: which thesis markets take real money right
// now, per price source (src/lib/thesis/moneyMode.ts). Create Thesis reads it
// once to label a play-money market. POST /api/theses decides the mode again
// when it writes the market, so this answer is a label and never a promise.
//
// 200 { modes: { MAJOR, SIGMA, STOCK } }   each "REAL" | "PLAY"
//
// It carries no key and no user data, so it needs no sign-in.

import { NextResponse } from "next/server";
import { thesisMoneyModes } from "@/lib/thesis/moneyMode";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ modes: thesisMoneyModes() }, { headers: { "Cache-Control": "no-store" } });
}
