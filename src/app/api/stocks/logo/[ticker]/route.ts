// GET /api/stocks/logo/<ticker> — a company's logo, as a picture of this site's
// (lib/marketTokens/ownPicture says why). The logos stand on five other hosts:
// lib/stocks/companyLogos.ts.
//
// Only that table's tickers: no address is ever taken from the request.

import { NextResponse } from "next/server";
import { ownPicture } from "@/lib/marketTokens/ownPicture";
import { COMPANY_LOGOS } from "@/lib/stocks/companyLogos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 10;

export async function GET(_req: Request, { params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  if (!Object.hasOwn(COMPANY_LOGOS, ticker)) return NextResponse.json({ error: "UNKNOWN_STOCK" }, { status: 404 });
  return ownPicture(`stock:${ticker}`, [COMPANY_LOGOS[ticker]]);
}
