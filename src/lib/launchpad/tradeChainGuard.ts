// Is this mint tradable through Sigma's SOLANA trade paths, and if not, why?
//
// ── WHY THIS EXISTS ──
// SIX quick-buy entry points used `new PublicKey(mint)` as an accidental chain
// gate. This header said five, and listed five, for as long as the sixth went
// unfixed — NewLiveRoomPreview, which is mounted in production through
// LiveRoomController and fell into its SIMULATED FILL branch, calling a live
// Robinhood market a demo token. A count written into a comment is a claim like
// any other; scripts/verify-indexer.mjs §6c now DERIVES the list instead of
// carrying a hand-typed copy of it. It is not one: it is a base58 parser that happens to throw on `0x…`, and
// each of the six did something different with the throw —
//
//   • DexScreener      fell into the FIXTURE branch and called fireReward(),
//                      animating a purchase that never happened.
//   • DockSemiExpanded fell into the same fixture branch and told the user
//                      "$TICKER is a demo token — SAMPLE fill only" about a
//                      real, live Robinhood market.
//   • LiveTokensModule let the throw reach its catch, after already toasting
//                      "Buying $50 of $TICKER…", and surfaced
//                      "Fast Buy failed — Non-base58 character".
//   • LaunchpadPageLayout — the same.
//   • TokenTradingView   disabled the button, which is correct, and was the
//                      only one of the six that was.
//   • NewLiveRoomPreview fell into the SIMULATED FILL branch and told the user
//                      a live Robinhood market was a demo token with a sample
//                      fill. Nothing was charged there and the copy said so —
//                      the defect is the classification and the sentence, not
//                      a lost fill.
//
// And one that was never a quick-buy entry point, so never on this list:
//   • useTokenTrade    the shared router the swap panels trade through threw
//                      "Invalid token mint" for a live Robinhood market — the
//                      parser's verdict again. Found by the third sweep, and
//                      invisible to §6c while its walk stopped at src/components.
//
// Four different wrong answers to one question, because the question was never
// asked out loud. Ask it here, once, and the answer is a sentence a user can
// act on rather than a parser's error text.
//
// This says nothing about whether EVM trading is possible in principle — only
// that THESE paths (sigma.buy, dex.swap, quoteBuy, all PublicKey-typed) are
// Solana's. When an EVM leg lands, this is the one place that learns about it.
import { isEvmMintParam } from "@/lib/launchpad/mintParam";

/** A base58 mint is Solana's; anything else these paths cannot sign for. */
const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export type TradeBlockReason = "evm" | "not-an-address";

export interface TradeBlock {
  reason: TradeBlockReason;
  /** What to actually say. Names the token and the reason; never a parser error
   *  string, and never the word "demo" for a real market on another chain. */
  message: string;
}

/**
 * Null when the mint can go down a Solana trade path. Otherwise the reason and
 * the sentence to show.
 *
 * ⚠️ "not-an-address" is NOT the same as "fixture". A caller that has its own
 * fixture check (getTerminalEntryByMint, isFixtureMint) must run it FIRST and
 * keep its sample-fill copy — this only knows that the string is not a mint on
 * either chain, which is true of a fixture and of a typo alike.
 */
export function solanaTradeBlock(mint: string, ticker?: string | null): TradeBlock | null {
  if (BASE58_MINT.test(mint)) return null;
  // A caller holding only a mint — the shared useTokenTrade router — still gets
  // a sentence that names the token as well as it can, never "$undefined".
  if (isEvmMintParam(mint)) {
    return {
      reason: "evm",
      message: `Trading ${ticker ? `$${ticker}` : "this token"} on Robinhood isn’t wired up here yet — nothing was charged.`,
    };
  }
  return {
    reason: "not-an-address",
    message: `${ticker ? `$${ticker}` : "This token"} has no tradable mint address — nothing was charged.`,
  };
}
