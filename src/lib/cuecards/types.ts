// Cue-card view models — PLAIN serializable types only (no Prisma Decimal /
// BigInt / Date) so the server pages can hand them straight to the client
// card components. Shapes follow the LOCKED cue-card system (artifact
// dec0d81b, V15): grid card = borderless 1:1 art + spark + 7-seg LCD +
// identity rows + ◆/♥ metrics.

export interface CueCreator {
  handle: string;
  avatarUrl: string | null;
  /** true → @handle routes to a real /profile page. */
  isReal: boolean;
  /** Round 23 (optional): affiliation badges — rendered data-driven via
   *  the canonical BadgeRow (gold check / Δ org / Matrix seal). Only the
   *  market-card demo creators carry these today. */
  badges?: import("@/components/org/BadgeIcon").UserBadge[];
}

/** Creator-token grid card (live or graduated launches). */
export interface TokenCueCardVM {
  kind: "token";
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  /** REAL indexer aggregates (null / 0 when the indexer has no value). */
  marketCapUsd: number | null;
  change24hPct: number;
  /** Bonding-curve fill 0-100. Real (raisedSol / graduationSol) whenever the
   *  indexer has curve data; seeded fallback otherwise (bondIsReal=false). */
  bondPct: number;
  bondIsReal: boolean;
  graduated: boolean;
  /** Creator currently hosts a LIVE stream (real signal; demo rows keep the
   *  locked mockup's LIVE states so the review shows the treatment). */
  creatorLive: boolean;
  creator: CueCreator;
  /** Demo baselines. Hearts persist for real through /api/cue-hearts (the
   *  CueHeart ledger, via useCardEngagement) — this is only the starting
   *  number that ledger adds to. TODO: a real launch-DIAMOND API; that half
   *  is still unbuilt. */
  hearts: number;
  diamonds: number;
  /** Round 24 (optional): launch time for the age stamp on the ticker
   *  line ("2m" green < 1h, "3d" gray). */
  launchedAt?: string;
  /** Procedural-art recipe (used when imageUrl is null). */
  motif: string;
  hue: number;
  /** Round 22 (optional): launch-contract + pair flags for the creator
   *  card's handle-row icons. REAL flags off the launch row (docs/
   *  TOKEN_CONTRACTS_SPEC.md §6.1) — the card hands them to
   *  resolveTokenBadges (src/lib/launchpad/badges.ts) and renders what it
   *  says, never its own precedence ladder. Server-built VMs (token-pages
   *  preview) omit them → no icons there. `gold`/`marketing`/`quoteAssetKey`
   *  are optional so fixture builders that predate them stay valid; absent
   *  reads as false / native pair. */
  features?: {
    goldenHour: boolean;
    bigRed: boolean;
    tokenizedAgent: boolean;
    pairUsdc: boolean;
    /** The locked fee split (whole bps of the creator leg); absent on a
     *  pre-pivot row. The resolver reads all three present as the Split glyph. */
    teamBps?: number;
    devBps?: number;
    holdersBps?: number;
    gold?: boolean;
    marketing?: boolean;
    /** Registry key of the paired asset — the stock chip keys off it. */
    quoteAssetKey?: string | null;
  };
  /** The chain the token lives on — drives the bottom-right chain pill on
   *  the art (§6.1). Optional for the same fixture-builder reason; absent
   *  renders no pill rather than guessing Solana. */
  chain?: "solana" | "robinhood";
  /** The launch's own chain, pill or not — the four EVM pair chains included.
   *  `chain` above is what the PILL shows (nothing for an external pair);
   *  this is what a card quoted from this one must inherit, so an Ethereum
   *  pair does not come back as a Solana row (toQuotedLaunch). */
  pairChain?: import("@/lib/launchpad/serialize").LaunchChain;
}

/** Pre-sale grid card (PUMP_MAX launches still raising). Blue accents. */
export interface PresaleCueCardVM {
  kind: "presale";
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  /** REAL raise progress: raisedLamports / 1e9 vs the PUMP_MAX target. */
  raisedSol: number;
  targetSol: number;
  /** Curve fill 0-100 — real (raisedSol / targetSol). */
  bondPct: number;
  creator: CueCreator;
  hearts: number;
  diamonds: number;
  motif: string;
  hue: number;
  /** Round 24 (optional): launch time for the age stamp. */
  launchedAt?: string;
}

/** Prediction-market grid card. Odds LCD is colored by the WINNING side
 *  (YES → green, NO → red) — locked global rule. */
export interface MarketCueCardVM {
  kind: "market";
  id: string;
  slug: string;
  question: string;
  /** A THESIS market (founder correction 2026-10-23): where its bet flow
   *  lives — the token's trading view — since the prediction board carries
   *  no thesis rows. Null for a prediction market. */
  thesisHref?: string | null;
  imageUrl: string | null;
  /** Display-ready category label, e.g. "Crypto". */
  category: string;
  /** REAL cached volume aggregate (USDC ≈ USD). */
  volumeUsd: number;
  /** Relative close label, e.g. "3d" / "18h" / "closing". */
  endsLabel: string;
  /** REAL implied YES probability 0-100 (outcome currentPrice). */
  yesPct: number;
  yesPriceUsd: number;
  noPriceUsd: number;
  winningSide: "YES" | "NO";
  /** Market author — null when the data source doesn't carry one (the
   *  Terminal's LivePredictionCardData feed); the card hides the row. */
  creator: CueCreator | null;
  /** REAL PredictionMarket.heartCount baseline. */
  hearts: number;
  /** Demo baseline — no diamond aggregate exists for markets yet. */
  diamonds: number;
  /** Round 24 (optional): created time for the age stamp — the feed
   *  carries no createdAt, so builders seed it deterministically. */
  createdAt?: string;
  /** The creator's case for the market (founder 2026-08-24: the green
   *  magnifier Thesis peek on the creator line). REAL
   *  PredictionMarket.description when the feed carries one; demo
   *  markets get the same clearly-sample text the semi modal's Thesis
   *  tab shows; null hides the magnifier. */
  thesis?: string | null;
  motif: string;
  hue: number;
}
