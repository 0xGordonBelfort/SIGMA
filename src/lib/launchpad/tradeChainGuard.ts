// Is this mint tradable through Sigma's SOLANA trade paths, and if not, why?
//
// ── WHY THIS EXISTS ──
// Trade paths used `new PublicKey(mint)` as an accidental chain gate. It is not
// one: it is a base58 parser that happens to throw on `0x…`, and each path did
// something different with the throw.
//
// ⚠️ NO COUNT IN THIS HEADER. It said "five", then "SIX" beside "each of the
// five" and "Four different wrong answers" — three numbers for three different
// sets, none of them the set scripts/verify-indexer.mjs §6c derives and
// enforces. That walk is the authority on how many paths there are. This is
// only the record of what they did:
//
//   • DexScreener        fell into the FIXTURE branch and called fireReward(),
//                        animating a purchase that never happened.
//   • DockSemiExpanded   fell into the same fixture branch and told the user
//                        "$TICKER is a demo token — SAMPLE fill only" about a
//                        real, live Robinhood market.
//   • LiveTokensModule   let the throw reach its catch, after already toasting
//                        "Buying $50 of $TICKER…", and surfaced
//                        "Fast Buy failed — Non-base58 character".
//   • LaunchpadPageLayout — the same.
//   • LaunchActionPanel  parsed inside its submit try/catch, so the catch
//                        surfaced the parser's "Non-base58 character" as if it
//                        were a trading error.
//   • PumpMaxActionModal — the same.
//   • NewLiveRoomPreview fell into its SIMULATED FILL branch and told the user a
//                        live Robinhood market was a demo token with a sample
//                        fill. Nothing was charged and the copy said so — the
//                        defect is the classification and the sentence.
//   • useTokenTrade      the shared router the swap panels trade through threw
//                        "Invalid token mint" — the parser's verdict again —
//                        invisible to §6c while its walk stopped at src/components.
//   • TokenTradingView   trades through that router, and disabled its button on
//                        a failed parse: the one path that was already right.
//
// The question is asked here, once, so the answer is a sentence a user can act
// on rather than a parser's error text.
//
// This says nothing about whether EVM trading is possible in principle — only
// that THESE paths (sigma.buy, dex.swap, quoteBuy, all PublicKey-typed) are
// Solana's. Robinhood (EVM) trading phase 1 lives on the token page
// (TradeViewV2's trade panel) only, so the EVM refusal points the user there.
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
 * Which chain's trade path a launch mint belongs to: a base58 mint is
 * Solana's, an 0x address is a Robinhood (EVM) launch, anything else (a
 * fixture id, a `<chain>:<address>` row identity, a typo) is neither.
 *
 * The same classification solanaTradeBlock uses, exposed for callers that
 * branch on the chain (route an EVM launch to the token page) without
 * building a refusal.
 */
export function launchTradeChain(mint: string): "solana" | "evm" | null {
  if (BASE58_MINT.test(mint)) return "solana";
  if (isEvmMintParam(mint)) return "evm";
  return null;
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
  const chain = launchTradeChain(mint);
  if (chain === "solana") return null;
  // A caller holding only a mint — the shared useTokenTrade router — still gets
  // a sentence that names the token as well as it can, never "$undefined".
  if (chain === "evm") {
    return {
      reason: "evm",
      message: `${ticker ? `$${ticker}: ` : ""}Robinhood trading happens on the token page for now — nothing was charged.`,
    };
  }
  return {
    reason: "not-an-address",
    message: `${ticker ? `$${ticker}` : "This token"} has no tradable mint address — nothing was charged.`,
  };
}
