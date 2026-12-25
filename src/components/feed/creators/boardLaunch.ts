// BoardToken -> the launch shape the ticket pipeline expects, for every opener
// of a board row: the centre dock's (useCenterDockOpen) and the phone's search
// for a token to link (token/phone/linkable). Types only are imported here, so
// a page that wants the mapping does not take the dock with it.

import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { BoardToken } from "./useWorkspaceTokens";

/**
 * A COMPATIBILITY SHIM, not a claim. terminalEntryFromLaunch/entryToTv2Token
 * were built around Sigma launches, so the row is dressed in that shape with
 * the REAL figures where they exist and inert values where they do not —
 * `raisedSol: null`, `chartSeries: []`, `holders: 0` — rather than seeded
 * fiction. The ticket then renders real price, market cap and 24h move.
 */
export function toLaunch(token: BoardToken): FakeSigmaLaunch {
  return {
    mint: token.tokenAddress,
    ticker: token.symbol,
    name: token.name,
    emoji: "🪙",
    imageUrl: null,
    logoUrl: token.imageUrl,
    tagline: "",
    creator: "",
    kind: "fair",
    phase: "live",
    // The row's REAL chain (the vendor says "bsc" where the launch union
    // says "bnb") — without it the ticket defaulted every board token to
    // Solana, so Chainlink wore a Solana badge (beta item 24).
    chain: (token.chain === "bsc" ? "bnb" : token.chain) as FakeSigmaLaunch["chain"],
    priceUsd: token.priceUsd ?? 0,
    change24h: token.change24hPct ?? 0,
    marketCapUsd: token.marketCapUsd ?? 0,
    volumeUsd24h: token.volume24hUsd ?? 0,
    holders: 0,
    raisedSol: null,
    graduationSol: 0,
    chartSeries: [],
    // The row's real pair-creation time; unknown stays empty (unparseable),
    // never an invented "launched yesterday". Only a fixture fallback row
    // (`sample`, which exists only behind the viewer's demo switch) keeps
    // today's 1-day demo age.
    launchedAt:
      token.pairCreatedAt ??
      (token.sample ? new Date(Date.now() - 86_400_000).toISOString() : ""),
  };
}
