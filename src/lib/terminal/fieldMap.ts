// ─────────────────────────────────────────────────────────────────────
//  SIGMA TERMINAL — BOARD CARD DATA MAP  (the "go-live wiring diagram")
// ─────────────────────────────────────────────────────────────────────
//
// This file is the single source of truth for WHERE every bubble / stat
// on a Sigma Terminal board card (TerminalTokenRow) gets its value from
// once we switch off mock data.
//
// Today the board renders DETERMINISTIC MOCK data (see terminalData.ts).
// Nothing here is fetched yet. When we flip the env flag to "live"
// (see source.ts → TERMINAL_DATA_SOURCE), `mapApiTokenToEntry()` reads
// the exact API response paths documented below and produces the SAME
// `TerminalEntry` shape the cards already consume — so no UI component
// needs to change.
//
// HOW TO READ A ROW:
//   entryField   → the property on TerminalEntry the card renders
//   service      → which backend/indexer owns the truth for it
//   endpoint     → the HTTP route we call (see source.ts TERMINAL_ENDPOINTS)
//   responsePath → dotted path into that endpoint's JSON for ONE token
//   transform    → any client-side conversion before it hits the card
//
// Keep this table and the TerminalApiToken interface (source.ts) in sync:
// if you add a bubble, add (a) a field on TerminalEntry, (b) a row here,
// (c) the mapping line in mapApiTokenToEntry().

export type TerminalDataService =
  | "sigma-db" //         our own Postgres/Prisma (launch + social graph)
  | "sigma-indexer" //    our chain indexer (curve %, holders, dev wallet)
  | "jupiter-price" //    Jupiter/Pyth price oracle (USD + SOL price)
  | "birdeye" //          Birdeye/DEX aggregator (volume, trades, change)
  | "helius" //           Helius RPC (holder count, snipers, bundling)
  | "derived"; //         computed client-side from other fields

export interface TerminalFieldMapping {
  /** TerminalEntry property the card binds to. */
  entryField: string;
  /** Which on-card bubble / element this drives (human label). */
  bubble: string;
  /** Backend system that owns the canonical value. */
  service: TerminalDataService;
  /** HTTP endpoint we read it from (key into TERMINAL_ENDPOINTS). */
  endpoint: keyof typeof TERMINAL_ENDPOINTS | "—";
  /** Dotted path into that endpoint's per-token JSON object. */
  responsePath: string;
  /** Any transform applied in mapApiTokenToEntry before render. */
  transform: string;
}

// The HTTP surface the live board reads. These are the routes we still
// need to build server-side; the client fetcher in source.ts already
// points at them so going live is a backend task, not a UI one.
export const TERMINAL_ENDPOINTS = {
  /** Primary board feed — one row per token, pre-joined across services
   *  by the backend so the client makes a single request per tab. */
  board: "/api/terminal/board",
  /** Per-token holder breakdown (lazy — only when a card's Top-10
   *  popover opens, if we choose not to inline it in the board feed). */
  holders: "/api/terminal/holders",
  /** Live quote for the Fast Buy button (price + route). */
  quote: "/api/terminal/quote",
} as const;

// ── The mapping table ──────────────────────────────────────────────────
// Grouped by data domain. `responsePath` is relative to a single
// TerminalApiToken object returned by the `board` endpoint.
export const TERMINAL_FIELD_MAP: TerminalFieldMapping[] = [
  // ── Identity / contract ──────────────────────────────────────────
  { entryField: "launch.mint", bubble: "Contract address (copy + Solscan + Pump.fun links)", service: "sigma-indexer", endpoint: "board", responsePath: "mintAddress", transform: "verbatim; truncated for display via truncMint()" },
  { entryField: "launch.ticker", bubble: "$TICKER", service: "sigma-db", endpoint: "board", responsePath: "symbol", transform: "verbatim" },
  { entryField: "launch.name", bubble: "Token name", service: "sigma-db", endpoint: "board", responsePath: "name", transform: "verbatim" },
  { entryField: "launch.imageUrl", bubble: "Token artwork", service: "sigma-db", endpoint: "board", responsePath: "imageUrl", transform: "verbatim; emoji fallback when null" },

  // ── Market data (headline numbers) ───────────────────────────────
  { entryField: "launch.priceUsd", bubble: "(price basis for SOL price)", service: "jupiter-price", endpoint: "board", responsePath: "priceUsd", transform: "verbatim" },
  { entryField: "priceSol", bubble: "Price in SOL", service: "jupiter-price", endpoint: "board", responsePath: "priceSol", transform: "if null → priceUsd / solUsd oracle" },
  { entryField: "launch.marketCapUsd", bubble: "MC (glowing)", service: "birdeye", endpoint: "board", responsePath: "marketCapUsd", transform: "verbatim → fmtUsd()" },
  { entryField: "launch.volumeUsd24h", bubble: "V (24h volume)", service: "birdeye", endpoint: "board", responsePath: "volumeUsd24h", transform: "verbatim → fmtUsd()" },
  { entryField: "vol5mUsd", bubble: "5m volume (sort key + mini-modal)", service: "birdeye", endpoint: "board", responsePath: "volumeUsd5m", transform: "if null → 0" },
  { entryField: "launch.change24h", bubble: "24h % change", service: "birdeye", endpoint: "board", responsePath: "change24hPct", transform: "verbatim; sign drives green/rose" },
  { entryField: "trades", bubble: "Trade count (mini-modal)", service: "birdeye", endpoint: "board", responsePath: "tradeCount", transform: "if null → 0" },
  { entryField: "launch.holders", bubble: "Holders count", service: "helius", endpoint: "board", responsePath: "holderCount", transform: "verbatim → fmtCompact()" },
  { entryField: "launch.launchedAt", bubble: "Age (e.g. 11s)", service: "sigma-db", endpoint: "board", responsePath: "createdAt", transform: "ISO → fmtAge()/fmtAgeLong()" },

  // ── Bonding curve / lifecycle ────────────────────────────────────
  { entryField: "bondingPct", bubble: "Bonding-curve % pill + green perimeter ring", service: "sigma-indexer", endpoint: "board", responsePath: "bondingCurvePct", transform: "clamp 0-100" },
  { entryField: "bucket", bubble: "Column (New / Mid / Graduated)", service: "sigma-indexer", endpoint: "board", responsePath: "lifecycle", transform: "verbatim; or derive from graduated + bondingCurvePct" },
  { entryField: "devMigrated", bubble: "Dev hold pill = 'migrated'", service: "sigma-indexer", endpoint: "board", responsePath: "dev.migrated", transform: "verbatim" },

  // ── Holders / concentration ──────────────────────────────────────
  { entryField: "top10Pct", bubble: "Top-10 (shield) pill", service: "helius", endpoint: "board", responsePath: "holders.top10Pct", transform: "verbatim; tone thresholds in card" },
  { entryField: "topHolders", bubble: "Top-10 popover breakdown bars", service: "helius", endpoint: "board", responsePath: "holders.breakdown[]", transform: "array of {label,pct}; first = 'Dev'" },
  { entryField: "proHolders", bubble: "Pro Traders (award) bubble", service: "sigma-db", endpoint: "board", responsePath: "holders.proTraders", transform: "verbatim → fmtCompact()" },

  // ── Risk / security flags ────────────────────────────────────────
  { entryField: "insiderPct", bubble: "Insider % (mask) pill", service: "helius", endpoint: "board", responsePath: "risk.insiderPct", transform: "verbatim; >10% → amber" },
  { entryField: "snipers", bubble: "Snipers (crosshair) pill", service: "helius", endpoint: "board", responsePath: "risk.snipers", transform: "verbatim; >12 → amber" },
  { entryField: "bundlePct", bubble: "Bundled buys (boxes) pill", service: "helius", endpoint: "board", responsePath: "risk.bundlePct", transform: "verbatim; >12% → amber" },

  // ── Dev wallet ───────────────────────────────────────────────────
  { entryField: "devWalletAddress", bubble: "Dev wallet → Solscan account link (popover)", service: "sigma-indexer", endpoint: "board", responsePath: "dev.wallet", transform: "full address; Solscan /account/<addr>" },
  { entryField: "devWallet", bubble: "Dev wallet (truncated display)", service: "derived", endpoint: "—", responsePath: "dev.wallet", transform: "truncWallet(dev.wallet)" },
  { entryField: "devSoldAgoMin", bubble: "Dev hold/sold pill", service: "sigma-indexer", endpoint: "board", responsePath: "dev.soldAgoMinutes", transform: "null = still holding" },

  // ── Engagement / social ──────────────────────────────────────────
  { entryField: "hearts", bubble: "Heart (likes) chip", service: "sigma-db", endpoint: "board", responsePath: "engagement.hearts", transform: "verbatim → fmtCompact()" },
  { entryField: "diamonds", bubble: "Diamond reward chip", service: "sigma-db", endpoint: "board", responsePath: "engagement.diamonds", transform: "verbatim → fmtCompact()" },
  { entryField: "views", bubble: "Views (eye) stat", service: "sigma-db", endpoint: "board", responsePath: "engagement.views", transform: "verbatim → fmtCompact()" },
  { entryField: "retweets", bubble: "Retweets (mini-modal)", service: "sigma-db", endpoint: "board", responsePath: "engagement.retweets", transform: "verbatim" },
  { entryField: "comments", bubble: "Comments (mini-modal)", service: "sigma-db", endpoint: "board", responsePath: "engagement.comments", transform: "verbatim" },

  // ── Creator (Sigma social graph) ─────────────────────────────────
  { entryField: "launch.creator", bubble: "@handle (large blue) + avatar seed", service: "sigma-db", endpoint: "board", responsePath: "creator.handle", transform: "verbatim" },
  { entryField: "creatorFollowers", bubble: "Followers (users) bubble", service: "sigma-db", endpoint: "board", responsePath: "creator.followers", transform: "verbatim → fmtCompact()" },
  { entryField: "creatorFollowing", bubble: "Following (user-plus) bubble", service: "sigma-db", endpoint: "board", responsePath: "creator.following", transform: "verbatim → fmtCompact()" },
  { entryField: "twitterUrl", bubble: "X / Twitter link (popover)", service: "sigma-db", endpoint: "board", responsePath: "creator.twitterUrl", transform: "stored link only — absent hides the icon" },

  // ── Product features (glowing icon row) ──────────────────────────
  // RAW facts off TokenLaunch — never hashed. The badge resolver
  // (src/lib/launchpad/badges.ts) picks the one contract glyph: bigRed when
  // armed, else the Split glyph when the three split columns are present (or
  // the legacy gold || goldenHour flag, read as the whole leg to holders),
  // else none (a legacy row with neither → plain, no contract glyph).
  { entryField: "features.teamBps", bubble: "Split glyph — the team wallet's share of the creator leg", service: "sigma-db", endpoint: "board", responsePath: "features.teamBps", transform: "whole bps of the creator leg, or absent on a pre-pivot row; the popover prints the three shares from the row, never a typed figure" },
  { entryField: "features.devBps", bubble: "Split glyph — the dev's share of the creator leg", service: "sigma-db", endpoint: "board", responsePath: "features.devBps", transform: "whole bps; team + dev + holders == the chain's creator leg (50 Solana / 70 EVM)" },
  { entryField: "features.holdersBps", bubble: "Split glyph — the holders' share (paid through Gold; waived in the hour)", service: "sigma-db", endpoint: "board", responsePath: "features.holdersBps", transform: "whole bps; 0 means no Golden Hour" },
  { entryField: "features.gold", bubble: "LEGACY Gold flag (pre-pivot whole-leg reflections) — the resolver reads it as the split 0 / 0 / leg", service: "sigma-db", endpoint: "board", responsePath: "features.gold", transform: "boolean" },
  { entryField: "features.bigRed", bubble: "Big Red contract glyph", service: "sigma-db", endpoint: "board", responsePath: "features.bigRed", transform: "boolean" },
  { entryField: "features.goldenHour", bubble: "LEGACY standalone Golden Hour — folded into the Gold glyph", service: "sigma-db", endpoint: "board", responsePath: "features.goldenHour", transform: "boolean; resolver reads it as gold" },
  { entryField: "features.tokenizedAgent", bubble: "Tokenized Agent glyph", service: "sigma-db", endpoint: "board", responsePath: "features.tokenizedAgent", transform: "boolean" },
  { entryField: "features.marketing", bubble: "Pre-launch marketing glyph", service: "sigma-db", endpoint: "board", responsePath: "features.marketing", transform: "boolean — MarketingCampaign relation present (board include)" },
  { entryField: "features.pairUsdc", bubble: "USDC pair feature icon", service: "sigma-db", endpoint: "board", responsePath: "features.pairUsdc", transform: "boolean; superseded by quoteAssetKey for the pair's truth" },

  // ── Token-side contract fields (docs/TOKEN_CONTRACTS_SPEC.md §5) ────
  // On the wire today. `quoteAssetKey` binds to `features.quoteAssetKey` —
  // it rides OUTSIDE `features` on the wire but the surfaces read it off the
  // entry's feature object (resolveTokenBadges), so the mapper folds it in.
  // The other two have no TerminalEntry field yet; entryField names the
  // intended binding. null is "not recorded" on every one — never a default.
  { entryField: "goldHourUtc", bubble: "Gold hour window (UTC) in the token popover", service: "sigma-db", endpoint: "board", responsePath: "goldHourUtc", transform: "verbatim; null → not Gold" },
  { entryField: "bigRedBuybackBps", bubble: "Big Red split readout (buyback / liquidity)", service: "sigma-db", endpoint: "board", responsePath: "bigRedBuybackBps", transform: "bps/100 → %; null → '—', never 50" },
  { entryField: "features.quoteAssetKey", bubble: "STOCK chip (one generic badge when the registry class is equity)", service: "sigma-db", endpoint: "board", responsePath: "quoteAssetKey", transform: "folded into features by mapApiTokenToEntry; isEquityQuote(key) (src/lib/launchpad/quoteClass.ts); null → native coin" },

  // ── Interactions (not bubbles, but wired to contract/token) ──────
  { entryField: "onOpen(entry)", bubble: "Card click → LaunchDetailModal", service: "derived", endpoint: "—", responsePath: "(entry.launch)", transform: "modal reads launch built from this token" },
  { entryField: "onFastBuy(entry)", bubble: "Fast Buy button", service: "derived", endpoint: "quote", responsePath: "mintAddress", transform: "POST quote → swap; stubbed today" },
];
