// DeckTarget — a "deep link" into the Decks (DEX) drawer: which tab to open and,
// for token/ticker items, which token's chart to jump straight to. Clicking a
// pinned bubble, an on-video overlay, or a pinned chart routes the viewer to the
// exact tradeable item so they can engage/buy without hunting for it — the point
// is frictionless commerce during a live stream.
export type DeckTarget =
  | {
      kind: "token";
      ticker?: string;
      /** WHO opened this link. The bottom-bar BOLT is the only caller that
       *  passes "bolt", and the drawer reads it for exactly one reason: the
       *  bolt's own tap 2 is the buy, so the detail view it lands on drops the
       *  Buy CTA + its footer and runs the chart FULL BLEED with the metrics
       *  overlaid (founder 2026-08-13). Every other route into the same token
       *  — the top bar's "Trade $TICKER" chip, a pinned/overlay bubble, a card
       *  tap — omits it and keeps the CTA, because for them the CTA is the
       *  only forward action there is. */
      via?: "bolt";
    } // Creator Tokens tab (+ that token's chart)
  | { kind: "ticker"; ticker: string } // DEX tab + that token's chart
  | { kind: "presale"; ticker?: string } // Pre-Sales tab
  | { kind: "prediction" } // Predictions tab
  | { kind: "pool"; ticker?: string } // Liquidity Pools tab
  | { kind: "diamonds" }; // Diamond Marketplace tab
