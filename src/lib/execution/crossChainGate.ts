// Server-side switch for the cross-chain trade routes (Base, BNB, Ethereum,
// HyperEVM): POST /api/intents/quote, POST /api/intents/[id]/submit and
// POST /api/positions/sell.
//
// Those routes are live, authenticated and build mainnet transactions, but no
// shipped screen calls them (the cross-chain buy and positions panels are
// unmounted; /xchain-test is development-only). Until that surface ships they
// answer 503 unless CROSS_CHAIN_TRADING_ENABLED=1, so an unshipped money path
// is off by default instead of reachable by a hand-built request.
//
// Deliberately NOT gated: GET /api/positions (the live Portfolio reads it),
// GET /api/intents/[id] and POST /api/intents/[id]/cancel (an existing lock
// must always be releasable).

import { NextResponse } from "next/server";

export function crossChainTradingEnabled(): boolean {
  return process.env.CROSS_CHAIN_TRADING_ENABLED === "1";
}

/** The refusal to return when the switch is off, or null when it is on. */
export function crossChainTradingRefusal(): NextResponse | null {
  if (crossChainTradingEnabled()) return null;
  return NextResponse.json(
    {
      error: "CROSS_CHAIN_TRADING_DISABLED",
      detail: "Cross-chain trading isn't available yet.",
    },
    { status: 503 }
  );
}
