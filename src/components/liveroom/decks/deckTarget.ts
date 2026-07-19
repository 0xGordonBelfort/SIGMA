// DeckTarget — a "deep link" into the Decks (DEX) drawer: which tab to open and,
// for token/ticker items, which token's chart to jump straight to. Clicking a
// pinned bubble, an on-video overlay, or a pinned chart routes the viewer to the
// exact tradeable item so they can engage/buy without hunting for it — the point
// is frictionless commerce during a live stream.
export type DeckTarget =
  | { kind: "token"; ticker?: string } // Creator Tokens tab (+ that token's chart)
  | { kind: "ticker"; ticker: string } // DEX tab + that token's chart
  | { kind: "presale"; ticker?: string } // Pre-Sales tab
  | { kind: "prediction" } // Predictions tab
  | { kind: "pool"; ticker?: string } // Liquidity Pools tab
  | { kind: "diamonds" }; // Diamond Marketplace tab
