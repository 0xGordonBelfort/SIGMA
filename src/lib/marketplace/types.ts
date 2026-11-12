// The NFT marketplace's WIRE CONTRACT — one set of view models shared by the
// server loaders in this directory, the /api/marketplace routes that serve
// them, and the client surfaces that render them (the collection page's nine
// tabs and the NFT semi-expanded trading modal in the docking station).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY EVERY MARKET FIGURE IS NULLABLE
// ─────────────────────────────────────────────────────────────────────────────
// Sigma's NFT data model is a MINTING model, not a secondary-market one. It
// has Collection, GeneratedItem (traits + rarity), TraitLayer/TraitValue, and
// Mint (one row per primary sale, carrying priceMicroUsdAtMint and
// ownerWallet). It has Auction/AuctionBid for timed sales.
//
// It has NO Listing table, NO Offer table, and NO secondary-sale table. So
// there is no such thing as a floor price, a listed count, a 24h secondary
// volume or an offer book in this database today — those are not "missing
// data", they are concepts the schema does not yet express.
//
// Every one of those figures is therefore `number | null` and every block
// carries its own `source`. A null prints an em dash. It never prints $0.00,
// and it is never quietly swapped for a plausible-looking number: a fabricated
// floor on a page with a Buy button is the exact failure the launchpad's
// holders route refuses ("what this route deliberately does NOT return,
// because nothing backs it"), and it applies here with money on the line.
//
// MOCK is a THIRD state, distinct from both real and null, and it is explicit.
// Where a whole mechanic has no real source at all — the offer book, the 404
// peg — the loader may serve fixture data so the design stays reviewable, but
// it MUST stamp `source: "mock"` and list the blocker in `gaps`. Callers can
// then mark the surface, and `GET /api/marketplace/blockers` enumerates every
// such stamp in one place so nothing fake can hide.

import type { UserBadge } from "@/components/org/BadgeIcon";

/* ════════════════════════════════════════════════════════════════════
   PROVENANCE
   ════════════════════════════════════════════════════════════════════ */

/** Where a block's figures came from.
 *
 *  "db"        — read from Postgres. Real.
 *  "chain"     — read from an RPC / indexer. Real.
 *  "derived"   — computed truthfully from real rows (e.g. a trait
 *                distribution counted over GeneratedItem). Real, but not
 *                stored anywhere, so it can disagree with a cached figure.
 *  "mock"      — FIXTURE DATA. Nothing backs it. Always paired with a gap.
 *  "empty"     — the real source exists and is genuinely empty (no mints
 *                yet). Distinct from "mock": an empty collection is a true
 *                answer and the UI shows its empty state, not fake rows. */
export type DataSource = "db" | "chain" | "derived" | "mock" | "empty";

/** One missing capability, named at the point it bites.
 *
 *  ⚠️ EVERYTHING HERE GOES TO THE BROWSER. `reason` is viewer copy — shown in
 *  the "Not real data" hover and the listings note — so it is short plain
 *  English with no model, table, column, route or env names (founder
 *  2026-11-12: no raw internals reaching the client). The developer handover
 *  — why the capability is missing and what has to exist for it to become
 *  real — lives as a comment above each builder in `gaps.ts`, which is the
 *  only place a MarketGap is constructed. There used to be a `needs` field
 *  carrying that handover over the wire; it was removed for that reason. */
export interface MarketGap {
  /** Machine code for the field or mechanic that is unavailable, e.g.
   *  "floorUsd". Branched on by routes and looked up by the client; never
   *  shown as text. */
  field: string;
  /** Viewer copy, shown in the UI: what isn't live, in plain words. */
  reason: string;
  /** True when the loader served sample data in its place. */
  mocked: boolean;
}

/** Mixed into every payload this module serves. */
export interface Provenanced {
  source: DataSource;
  gaps: MarketGap[];
  /** Set when the READ ITSELF FAILED — a machine code, not prose.
   *
   *  ⚠️ THIS IS THE FAILED-VERSUS-ZERO CHANNEL, AND IT IS LOAD-BEARING.
   *  The house rule for a DB, chain or third-party read is to degrade INSIDE a
   *  200, riding an error string next to empty data, "so the client can tell
   *  'failed' from 'zero'" — because the two want different surfaces: a failure
   *  gets an inline retry, an empty table gets an empty state.
   *
   *  This field did not exist in the first draft of these types, and six
   *  independent loaders hit the same wall: `source: "empty"` means the real
   *  source answered and had nothing, and there was no way to say the source
   *  never answered at all. Two of them worked around it by synthesising a fake
   *  gap, and two more by re-detecting the failure in the route — which is how
   *  a payload comes to disagree with the route serving it.
   *
   *  So: null (or absent) on success. When set, `source` carries the honest
   *  "empty" and this says why nothing is there. */
  error?: string | null;
}

/* ════════════════════════════════════════════════════════════════════
   IDENTITY
   ════════════════════════════════════════════════════════════════════ */

/** A counterparty on any marketplace row — an owner, a bidder, a lister, the
 *  from/to of an activity event.
 *
 *  ⚠️ `href` IS THE NAVIGATION CONTRACT. The founder's rule is that every
 *  profile picture and every @handle navigates to that user's profile, and
 *  this field is how a renderer honours it without re-deriving a URL. It is
 *  NULL when the wallet belongs to nobody we know — which is most of a real
 *  cap table. A bare wallet is not a dead link to be styled like a link; it
 *  renders as a truncated address with no anchor, exactly as
 *  resolveWalletIdentities' "unresolved wallets are simply absent" implies. */
export interface MarketIdentity {
  /** Sigma @handle (User.username), or null for a wallet with no account. */
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  /** The raw address. Always present for chain-sourced rows. */
  wallet: string | null;
  /** Gold check. Derived from the badge payload (a badge with goldCheck),
   *  because there is no User.verified column — see identity.ts/isVerified. */
  verified: boolean;
  /** The single badge render path's payload (BadgeIcon / BadgeRow). */
  badges: UserBadge[];
  /** `/profile/<handle>`, or null when there is no profile to open. */
  href: string | null;
}

/* ════════════════════════════════════════════════════════════════════
   THE COLLECTION
   ════════════════════════════════════════════════════════════════════ */

/** Which chain a collection's contract lives on, as the UI spells it.
 *
 *  Maps 1:1 onto the Prisma MintChain enum (SOLANA | ETHEREUM | ROBINHOOD),
 *  which is exactly the three options in the marketplace's chain dropdown —
 *  so the dropdown filters on a real column rather than a display string. */
export type MarketChain = "Solana" | "Ethereum" | "Robinhood";

/** The dock's category pills. "All" is the absence of a filter.
 *
 *  ⚠️ NOT BACKED BY A COLUMN. Collection has no category field, so these are
 *  classified by a heuristic in `category.ts` over supply/traits/name. The
 *  pills therefore filter deterministically and usefully, but a creator
 *  cannot yet DECLARE a category — see the gap this emits. */
export type MarketCategory = "All" | "PFPs" | "404" | "TCG" | "Art" | "Gaming";

export interface MarketTraitCategory {
  name: string;
  /** Distinct values defined for this layer. */
  count: number;
}

export interface MarketCollection extends Provenanced {
  id: string;
  slug: string;
  name: string;
  symbol: string | null;
  /** Operator-set curation check (Collection.verified). */
  verified: boolean;
  /** Null when the collection has not chosen a chain — a DB-only collection,
   *  which is the normal state before a deploy. */
  chain: MarketChain | null;
  /** Token standard, decided by the chain. Null with no chain. */
  standard: string | null;
  creator: MarketIdentity;
  /** Collection.supply — the declared size, which is what "items" means on
   *  a drop. `minted` is how many exist. */
  items: number;
  minted: number;
  supply: number;
  status: "UPCOMING" | "LIVE" | "SOLD_OUT";
  /** ISO. Collection.createdAt. */
  createdIso: string;
  /** Mint-window clock, same derivation as CollectionVM.clockIso. */
  clockIso: string | null;
  /** Creator royalty, in percent. NULL — no royalty column exists. */
  royaltyPct: number | null;
  /** The on-chain address: Solana collection mint or EVM contract. */
  address: string | null;
  /** Block explorer NAME for the address link ("Solscan", "Etherscan"). */
  explorer: string | null;
  explorerUrl: string | null;
  website: string | null;
  /** X handle, without the @. */
  x: string | null;
  about: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  glyph: string;
  tier: "gold" | "blue" | "green" | null;
  /** The primary mint price in whole USD (Collection.mintPriceMicroUsd),
   *  which IS real and chain-agnostic. */
  mintPriceUsd: number | null;
  /** Derived category — see MarketCategory's warning. */
  category: Exclude<MarketCategory, "All">;

  /* ── SECONDARY MARKET. Every one of these needs a Listing or a sale
     history that does not exist; see this file's header. ── */
  floorUsd: number | null;
  floor1dPct: number | null;
  topOfferUsd: number | null;
  vol24hUsd: number | null;
  volTotalUsd: number | null;
  listed: number | null;
  listedPct: number | null;

  /* ── OWNERS. These ARE real: counted over Mint.ownerWallet. ── */
  owners: number | null;
  ownersPct: number | null;

  /** Banner palette for the fallback hero when bannerUrl is null. Derived
   *  from the slug so a collection's page is the same colour every render. */
  art: { ground: string; wash: [string, string]; disc: string };
  traitCategories: MarketTraitCategory[];
}

/* ════════════════════════════════════════════════════════════════════
   THE ITEM
   ════════════════════════════════════════════════════════════════════ */

export interface MarketTrait {
  label: string;
  value: string;
  /** How many items in the collection carry this value. Counted. */
  count: number;
  /** count / total, as a percent. */
  pct: number;
}

/** Fallback art seed. GeneratedItem.imageUrl is NULL until the render worker
 *  composites the collection (generation assigns traits in milliseconds;
 *  compositing 10k images is a batch job), and `imagesRendered` is false for
 *  most rows in practice. Rather than show a blank tile, the loader derives a
 *  deterministic figure from the item's own trait assignment — so the grid is
 *  populated, legible and stable, and swaps to real art the moment a render
 *  lands. */
export interface MarketItemArt {
  bg: string;
  fig: { skin: string; hat: string; torso: string; tie: string };
}

export interface MarketItem {
  /** Stable id — GeneratedItem.id when one exists, else `<collectionId>:<index>`. */
  id: string;
  /** 0-based position in the collection (GeneratedItem.index). */
  index: number;
  /** The number shown on the card. Display is 1-based. */
  num: number;
  name: string;
  /** Composited art, when it exists. */
  imageUrl: string | null;
  /** Deterministic stand-in used when imageUrl is null. */
  art: MarketItemArt;
  /** 1 = rarest (GeneratedItem.rarityRank). Real. */
  rank: number | null;
  rarityScore: number | null;
  traits: MarketTrait[];

  /* ── OWNERSHIP. Real: Mint.ownerWallet, resolved through
     resolveWalletIdentities. Null when the piece has not been minted. ── */
  owner: MarketIdentity | null;
  minted: boolean;
  /** Mint.mintedAt, ISO. */
  mintedIso: string | null;
  /** What the minter paid, whole USD (Mint.priceMicroUsdAtMint). Real — and
   *  the ONLY real sale price in the schema. */
  mintPriceUsd: number | null;
  chain: MarketChain | null;
  /** Solana mint address or EVM token id. */
  assetId: string | null;

  /* ── LISTING + OFFERS. No model. See header. ── */
  listed: boolean;
  priceUsd: number | null;
  lastSaleUsd: number | null;
  topOfferUsd: number | null;
  listedAgoMin: number | null;
  lastSaleAgoMin: number | null;
  transferredAgoMin: number | null;
  /** Real: minutes since GeneratedItem.createdAt. */
  createdAgoMin: number | null;
}

/** What the grid's sort control orders by. Every option moves the grid — a
 *  sort that silently does nothing is worse than no sort, so options whose
 *  key is unavailable are refused by the route rather than ignored. */
export type MarketItemSort =
  | "price-asc"
  | "price-desc"
  | "rank-asc"
  | "rank-desc"
  | "recent-listed"
  | "recent-sale"
  | "recent-transfer"
  | "recent-created";

export interface MarketItemsPage extends Provenanced {
  items: MarketItem[];
  /** Total matching the filter, for the "N results" readout. */
  total: number;
  skip: number;
  take: number;
  nextSkip: number | null;
}

/* ════════════════════════════════════════════════════════════════════
   EXPLORE
   ════════════════════════════════════════════════════════════════════ */

/** The Explore tab's rails. Each carries its own provenance because they do
 *  NOT share one: "Rarest" is derived from real rarity ranks, while "Best
 *  deals" needs a listing price the schema has no column for. Stamping the
 *  tab as a whole would have to take the worst of the four and would hide
 *  that two of them are real. */
export interface MarketExploreRail extends Provenanced {
  key: "best-deals" | "rarest" | "top-sales-7d" | "recent-sales";
  title: string;
  /** One-line honest caption — what the rail is ranked by. */
  subtitle: string;
  items: MarketItem[];
}

export interface MarketExplore extends Provenanced {
  rails: MarketExploreRail[];
}

/* ════════════════════════════════════════════════════════════════════
   TRAITS
   ════════════════════════════════════════════════════════════════════ */

export interface MarketTraitCard {
  /** `<category>:<value>` — also the filter token the Items tab accepts. */
  key: string;
  category: string;
  value: string;
  /** Items carrying the trait. Counted over GeneratedItem.traits. Real. */
  count: number;
  /** count / minted-or-supply, percent. Real. */
  pct: number;
  /** Cheapest LISTED item carrying it. Null without a listing model — and a
   *  trait with no listings genuinely has no floor, so null is also the
   *  correct answer once listings exist. */
  floorUsd: number | null;
  topOfferUsd: number | null;
  /** Up to four items for the card's mosaic. Real. */
  samples: MarketItem[];
}

export interface MarketTraits extends Provenanced {
  cards: MarketTraitCard[];
  categories: MarketTraitCategory[];
}

/* ════════════════════════════════════════════════════════════════════
   HOLDERS
   ════════════════════════════════════════════════════════════════════ */

export interface MarketHolder {
  rank: number;
  identity: MarketIdentity;
  /** Items of THIS collection held. Counted over Mint.ownerWallet. Real. */
  owned: number;
  /** owned / minted, percent. Real. */
  ownedPct: number;
  /** Up to four held items for the thumbnail strip. Real. */
  items: MarketItem[];
  /** Share of this holder's whole book sitting in this collection.
   *  Real but NARROW: computed across Sigma-minted collections only, because
   *  a wallet's holdings elsewhere are not indexed. */
  portfolioPct: number | null;
}

export interface MarketHolders extends Provenanced {
  holders: MarketHolder[];
  /** Distinct owning wallets. Real. */
  total: number;
  /** Top-10 concentration, percent of minted supply. Real. */
  top10Pct: number | null;
}

/* ════════════════════════════════════════════════════════════════════
   ACTIVITY
   ════════════════════════════════════════════════════════════════════ */

/** The event vocabulary the Activity tab filters on.
 *
 *  Mint and Auction events are REAL (Mint rows, Auction/AuctionBid rows).
 *  Sale, Transfer, Listing and the three Offer kinds have no source — a
 *  secondary sale, a transfer and a listing are all events this schema never
 *  records. The route returns only the kinds it can prove and reports the
 *  rest as gaps, so the filter bar can disable what cannot appear instead of
 *  offering a filter that always returns nothing. */
export type MarketActivityEvent =
  | "Mint"
  | "Sale"
  | "Transfer"
  | "Listing"
  | "Item Offer"
  | "Collection Offer"
  | "Trait Offer"
  | "Airdrop"
  | "Bid"
  | "Auction";

export interface MarketActivityRow {
  id: string;
  event: MarketActivityEvent;
  /** The item, when the event names one. */
  item: MarketItem | null;
  /** Null for events that carry no price. */
  priceUsd: number | null;
  qty: number;
  rank: number | null;
  from: MarketIdentity | null;
  to: MarketIdentity | null;
  agoMin: number;
  atIso: string;
  /** Chain tx, when one exists — the row's receipt. */
  txHash: string | null;
}

export interface MarketActivity extends Provenanced {
  rows: MarketActivityRow[];
  /** Which event kinds this collection can actually produce. The filter bar
   *  renders the others disabled rather than silently empty. */
  availableEvents: MarketActivityEvent[];
  unavailableEvents: MarketActivityEvent[];
  nextCursor: string | null;
}

/* ════════════════════════════════════════════════════════════════════
   ANALYTICS
   ════════════════════════════════════════════════════════════════════ */

export interface MarketSeriesPoint {
  /** Bucket start, ISO date. */
  t: string;
  v: number;
}

/** One chart on the Analytics tab. `source` is per-series for the same
 *  reason Explore's is per-rail: volume and sales count are real (summed
 *  over Mint), floor is not. */
export interface MarketSeries extends Provenanced {
  key: "volume" | "sales" | "floor" | "owners";
  title: string;
  /** What the numbers mean, stated plainly — "primary mint volume", not
   *  "volume", because conflating primary and secondary is the whole
   *  ambiguity this page would otherwise ship. */
  subtitle: string;
  unit: "usd" | "count";
  points: MarketSeriesPoint[];
}

export interface MarketAnalytics extends Provenanced {
  series: MarketSeries[];
  rangeDays: number;
}

/* ════════════════════════════════════════════════════════════════════
   OFFERS
   ════════════════════════════════════════════════════════════════════ */

/** ⚠️ NO SETTLEMENT ASSET APPEARS ON THIS TYPE, AND NONE MAY BE ADDED.
 *
 *  Sigma's front end is denominated in USD (CLAUDE.md: "we mimic their
 *  front-end USD display"), and that display is a deliberate fiction — the
 *  real asset is USDC on Solana, and whatever the user holds is swapped and
 *  bridged in the background before the instruction fires. The user never
 *  holds the intermediate asset and never sees it named.
 *
 *  An earlier design pass put "wSOL / WETH" on the offer forms, reasoning
 *  from OpenSea and Magic Eden. That is right about those marketplaces and
 *  wrong about this product: it leaks the settlement leg into the one surface
 *  whose job is to hide it. The underlying appears in exactly one place —
 *  when the viewer flips the currency toggle themselves.
 *
 *  So an offer carries a USD amount and nothing else. `money()` renders it,
 *  which is what makes that toggle the single switch for every figure. */
export interface MarketOffer {
  id: string;
  /** Collection-wide, one trait, or one item. */
  scope: "collection" | "trait" | "item";
  /** Set when scope is "trait" — a `<category>:<value>` key. */
  traitKey: string | null;
  /** Set when scope is "item". */
  itemIndex: number | null;
  priceUsd: number;
  /** How many items the offer is good for. One acceptance fills one item. */
  quantity: number;
  /** Remaining fills. */
  remaining: number;
  bidder: MarketIdentity;
  createdIso: string;
  expiresIso: string;
  status: "ACTIVE" | "FILLED" | "CANCELLED" | "EXPIRED";
}

/** One price level in the collection's offer book. */
export interface MarketOfferLevel {
  priceUsd: number;
  /** Which trait the level targets; null = any item. */
  traitKey: string | null;
  traitLabel: string | null;
  offers: number;
  quantity: number;
  volumeUsd: number;
  /** The bidders behind the level, for the stacked avatars. Each navigates. */
  bidders: MarketIdentity[];
}

/** Trait-level demand, richest first. */
export interface MarketTraitOffer {
  traitKey: string;
  category: string;
  value: string;
  rarityPct: number;
  topOfferUsd: number;
  volumeUsd: number;
  offers: number;
}

export interface MarketOffers extends Provenanced {
  book: MarketOfferLevel[];
  traitOffers: MarketTraitOffer[];
  totals: { count: number; volumeUsd: number; topOfferUsd: number | null };
  /** Offers the VIEWER has made here, so the sheet can show and cancel them. */
  mine: MarketOffer[];
}

/* ════════════════════════════════════════════════════════════════════
   THE 404 PEGGED TOKEN
   ════════════════════════════════════════════════════════════════════ */

/** A 404 hybrid is a token PEGGED to an NFT collection, so a collection has
 *  exactly one — which is why the tab reads "404 Tokens" rather than
 *  "Tokens". The distinction is the point: a token search is the DEX's job.
 *
 *  ⚠️ THE PEG DOES NOT EXIST IN THE DATA MODEL. Nothing links a TokenLaunch
 *  to a Collection — no column, no join table, no convention. The trending
 *  rail's `features.nftPegged` is an optional flag on a client-side fixture,
 *  not a database fact. `peg.ts` is the single resolver every surface calls,
 *  so when the real link lands exactly one file changes. */
export interface MarketPeggedToken extends Provenanced {
  /** The launch this collection is pegged to, when the peg is real. */
  mint: string | null;
  ticker: string;
  name: string;
  verified: boolean;
  imageUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  holders: number | null;
  vol1dUsd: number | null;
  vol7dUsd: number | null;
  change1dPct: number | null;
  change7dPct: number | null;
  buys7d: number | null;
  sells7d: number | null;
  /** Normalised 0–1 closes, oldest → newest, for the area chart. */
  series: number[];
  /** How many NFTs are escrowed against the token supply.
   *
   *  The 404 leg is ESCROW-BASED, NOT BURN-BASED (founder 2026-10-08): the
   *  NFT is escrowed when swapped for tokens and released when the tokens
   *  come back. Null — no escrow program and no vault account exist yet. */
  escrowedCount: number | null;
}

/* ════════════════════════════════════════════════════════════════════
   THE LISTER'S HOLDINGS  (the modal's lowercase-sigma drawer)
   ════════════════════════════════════════════════════════════════════ */

/** The σ drawer is a HOLDINGS tab, not an NFT view (founder 2026-10-08): it
 *  shows everything the lister owns — NFT positions, token positions, diamond
 *  NFT positions, and the tokens they hold. In the NFT modal it defaults to
 *  NFTs first with tokens below. */
export interface MarketHoldingNft {
  collectionId: string;
  collectionName: string;
  collectionSlug: string;
  item: MarketItem;
  /** Null without a floor to value it against. */
  valueUsd: number | null;
  listed: boolean;
}

export interface MarketHoldingToken {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  /** Raw balance in display units. */
  amount: number | null;
  priceUsd: number | null;
  valueUsd: number | null;
  change24hPct: number | null;
  /** 0–1 closes for the row's sparkline. */
  series: number[];
}

export interface MarketHoldingDiamond {
  id: string;
  title: string;
  imageUrl: string | null;
  glyph: string;
  tier: string | null;
  valueUsd: number | null;
}

export interface MarketHoldings extends Provenanced {
  identity: MarketIdentity;
  /** Ordered NFTs-first for the NFT modal; the token modal reverses it. */
  nfts: MarketHoldingNft[];
  tokens: MarketHoldingToken[];
  diamonds: MarketHoldingDiamond[];
  listed: MarketHoldingNft[];
  totals: {
    nftValueUsd: number | null;
    tokenValueUsd: number | null;
    diamondCount: number;
    /** Spendable green diamonds (User.greenDiamonds). Real. */
    diamondBalance: number | null;
  };
}

/* ════════════════════════════════════════════════════════════════════
   BUYING
   ════════════════════════════════════════════════════════════════════ */

/** A priced, reviewable quote for buying one item — what the quick-buy bolt
 *  and the Buy Now button submit against.
 *
 *  Quote-then-execute rather than one shot, matching /api/mint/quote and
 *  /api/intents/quote: the figure the user approves is the figure that fires,
 *  and a price that moved between the two is a refusal rather than a silent
 *  fill. */
export interface MarketBuyQuote extends Provenanced {
  itemId: string;
  collectionId: string;
  itemIndex: number;
  /** What the buyer pays, all-in, in whole USD. */
  totalUsd: number | null;
  priceUsd: number | null;
  /** Platform fee, in USD. */
  feeUsd: number | null;
  /** Creator royalty, in USD. Null — no royalty column exists. */
  royaltyUsd: number | null;
  /** The gas slice folded invisibly into the figure above, in USD.
   *  Margin-driven and absorbed at the platform's discretion (CLAUDE.md:
   *  never hardcode gas policy), so this is informational only. */
  gasUsd: number | null;
  /** The silent settlement leg, surfaced for the toggle ONLY. */
  settlement: {
    /** Always USDC on Solana today. */
    asset: "USDC";
    chain: "Solana";
    /** Whether a background swap is required to fund it. */
    swapRequired: boolean;
  };
  /** Short-lived quote id the execute call must echo back. */
  quoteId: string;
  expiresIso: string;
  /** Why the quote cannot be filled, when it cannot. */
  refusal: string | null;
}

/** The result of attempting a purchase. */
export interface MarketBuyResult {
  ok: boolean;
  /** Set on success — the receipt. */
  txHash: string | null;
  /** Machine code on failure: NOT_LISTED, PRICE_MOVED, QUOTE_EXPIRED,
   *  INSUFFICIENT_FUNDS, NO_SETTLEMENT_PATH, UNAUTHORIZED. */
  error: string | null;
  message: string | null;
}
