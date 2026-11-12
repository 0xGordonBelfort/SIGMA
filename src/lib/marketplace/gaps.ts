// THE BLOCKER REGISTRY — every marketplace capability that has no backing in
// the data model today, defined once.
//
// Why a registry rather than a sentence in each loader: the marketplace is
// wired against a minting schema that has no secondary market, so a dozen
// surfaces are each missing a piece of the same few things. Written inline,
// those notes drift — one route says "no listings table", another says
// "listings aren't indexed yet", and the actual scope of the work is
// recoverable only by reading every file.
//
// Declared here, each loader attaches the SAME object, `/api/marketplace/
// blockers` enumerates them, and the handover document lives in the comments
// above each builder. When a capability lands, deleting its entry here is a
// type error at every site that claimed it — which is exactly the reminder you
// want.
//
// ⚠️ WHAT GOES ON THE WIRE IS VIEWER COPY, NOTHING ELSE (founder 2026-11-12:
// "no raw internals reaching the client"). A gap's `reason` is shown to
// viewers — in the "Not real data" hover, in the listings note, in the
// blockers aside — so it is short plain English with no model, table,
// column, route, env or file names. The developer notes that used to travel
// as `reason`/`needs` strings now live in the `/** … */` comment above each
// builder. That is deliberate twice over: a comment never reaches a response,
// AND it never reaches the browser bundle — this file is imported by a
// "use client" component (DockNftSemiView), so a string literal here ships
// to every visitor whatever the routes send. Keep the handover in comments.
//
// THIS IS THE ONLY FILE IN src/ THAT WRITES A `reason`. Every other module
// imports a builder from here; `scripts/verify-viewer-copy.ts` pins that.

import type { MarketGap } from "./types";

/** The one constructor for a MarketGap.
 *
 *  `live` is the copy when the loader served nothing in the gap's place;
 *  `sample` (optional) is the copy when it served sample data instead
 *  (mocked = true). They differ because, with the Demo switch OFF, a gap like
 *  GAP_LISTINGS must not claim "these prices are samples" — there are no
 *  prices on screen at all. */
export function gap(
  g: { field: string; live: string; sample?: string },
  mocked = false
): MarketGap {
  return {
    field: g.field,
    reason: mocked && g.sample ? g.sample : g.live,
    mocked,
  };
}

/* ────────────────────────────────────────────────────────────────────
   THE SECONDARY MARKET
   ──────────────────────────────────────────────────────────────────── */

/** LISTINGS.
 *
 *  Why: There is no Listing model. The NFT schema is a MINTING schema:
 *  Collection, GeneratedItem, TraitLayer/TraitValue and Mint (one row per
 *  primary sale). Nothing records that an owner has offered a piece for sale
 *  at a price, so `listed`, `priceUsd` and every figure derived from them
 *  (floor, listed count, listed %, best deals, trait floors) have no source.
 *
 *  Needs: A Listing model — (id, collectionId, itemIndex, sellerUserId,
 *  sellerWallet, priceMicroUsd, createdAt, expiresAt, status, chain, txSig)
 *  with a unique (collectionId, itemIndex) over ACTIVE rows — plus the escrow
 *  or delegate authority that makes a listing fillable, and a cancel path. */
export const GAP_LISTINGS = (mocked = false) =>
  gap(
    {
      field: "listings",
      live: "Listings aren't live yet, so nothing here is for sale.",
      sample: "Listings aren't live yet — these prices are samples.",
    },
    mocked
  );

/** SECONDARY SALES.
 *
 *  Why: No table records a sale between two users. Mint.priceMicroUsdAtMint is
 *  the PRIMARY mint price and the only real sale price in the schema, so 'last
 *  sale', secondary volume, top sales and the price candles have no truthful
 *  source. Auction/AuctionBid record timed sales only, and settlement there is
 *  phase 2.
 *
 *  Needs: A Sale (or Fill) model — (id, collectionId, itemIndex, buyerUserId,
 *  sellerUserId, priceMicroUsd, feeMicroUsd, royaltyMicroUsd, at, txSig,
 *  chain) written by whatever fills a listing or settles an auction. */
export const GAP_SECONDARY_SALES = (mocked = false) =>
  gap(
    {
      field: "secondarySales",
      live: "Resales aren't tracked yet — only mints show here.",
    },
    mocked
  );

/** OFFERS.
 *
 *  Why: No Offer model. Collection offers (one offer any holder can fill),
 *  trait offers and item offers are all unbacked, so the Offers tab's book,
 *  the top-offer figures and the modal's Make Offer drawer have nothing to
 *  read or write. The offer store in offers.ts is process-memory only.
 *
 *  Needs: An Offer model — (id, collectionId, scope: COLLECTION|TRAIT|ITEM,
 *  traitKey, itemIndex, bidderUserId, priceMicroUsd, quantity, remaining,
 *  createdAt, expiresAt, status) — plus the USDC escrow that makes an offer
 *  good for its duration, and the fill path that decrements `remaining` and
 *  expires the rest. */
export const GAP_OFFERS = (mocked = false) =>
  gap(
    {
      field: "offers",
      live: "Offers aren't live yet.",
      sample: "Offers are a preview — they aren't binding and may disappear.",
    },
    mocked
  );

/** TRANSFERS.
 *
 *  Why: Nothing indexes NFT transfers. Mint.ownerWallet is overwritten in
 *  place with no history, so the Activity tab cannot show a Transfer row,
 *  'transferred' sort has no key, and holder changes over time are not
 *  reconstructible.
 *
 *  Needs: A transfer indexer (Helius webhook on the collection's mints, or a
 *  DAS poll) writing an ItemTransfer model — (collectionId, itemIndex,
 *  fromWallet, toWallet, at, txSig) — and updating Mint.ownerWallet from it
 *  rather than ad hoc. */
export const GAP_TRANSFERS = (mocked = false) =>
  gap(
    {
      field: "transfers",
      live: "Transfers aren't tracked yet, so ownership history isn't shown.",
    },
    mocked
  );

/** FLOOR.
 *
 *  Why: A floor price is the cheapest ACTIVE listing. With no Listing model
 *  there is no floor — not a stale one, none. Every surface that quotes a
 *  floor (the banner stat, the Analytics floor chart, the modal's floor chart,
 *  trait floors, 'price below floor' validation on item offers) is downstream
 *  of this.
 *
 *  Needs: GAP_LISTINGS, then min(priceMicroUsd) over ACTIVE listings per
 *  collection. */
export const GAP_FLOOR = (mocked = false) =>
  gap(
    {
      field: "floorUsd",
      live: "No floor yet — it appears once pieces are listed for sale.",
      sample: "This floor is a sample — listings aren't live yet.",
    },
    mocked
  );

/** ROYALTY.
 *
 *  Why: Collection.royaltyBps exists since 2026-11-09 (the creator's 0-500
 *  bps, written at create and signed into sigma-nft-royalty's initialize on
 *  Solana) and the loader now reads it, but no fill path collects or routes it
 *  yet, so the figure shown is a declaration — the term of a sale nothing
 *  enforces.
 *
 *  Needs: Route the royalty to the RoyaltyConfig PDA at fill time (Solana) /
 *  ERC-2981 (EVM) rather than trusting it at display time; the display side
 *  is done. */
export const GAP_ROYALTY = (mocked = false) =>
  gap(
    {
      field: "royaltyPct",
      live: "Set by the creator. It's paid on resales once trading opens.",
    },
    mocked
  );

/** ITEM ↔ MINT LINK.
 *
 *  Why: NOTHING LINKS A MINT TO THE ITEM IT MINTED. Mint has (collectionId,
 *  chain, tokenId, mintAddress, ownerWallet) and GeneratedItem has
 *  (collectionId, index) — there is no generatedItemId and, until 2026-11-09,
 *  no itemIndex. Mint.itemIndex now exists and /api/collections/[id]/mints
 *  writes it for Solana mints (read from the asset's on-chain uri), but the
 *  loaders still join on the EVM tokenId convention and pre-existing rows
 *  carry NULL. So the catalog knows that a wallet minted SOMETHING from a
 *  collection, but not WHICH piece. On EVM, Mint.tokenId is the ERC-721 token
 *  id and conventionally equals the item index, so the loaders use it as a
 *  best-effort join; on Solana, mintAddress has no derivable relation to an
 *  index and per-item ownership is simply unknown. This is why an item's
 *  owner, a holder's thumbnail strip and an item's mint price can be null on a
 *  collection whose cap table is otherwise real — the aggregate is sound, the
 *  attribution is not.
 *
 *  Needs: Mint.generatedItemId (relation to GeneratedItem) or Mint.itemIndex
 *  Int, written at mint time by the adapter that chose which piece to mint —
 *  plus a backfill for existing rows, which on Solana means reading each
 *  mint's metadata URI to recover its index. */
export const GAP_ITEM_MINT_LINK = (mocked = false) =>
  gap(
    {
      field: "itemOwnership",
      live: "Some mints can't be matched to a specific piece yet.",
    },
    mocked
  );

/** RARITY, for one collection.
 *
 *  Why: A collection minted through the mpl-core path writes Mint rows and
 *  no GeneratedItem rows, so it has no trait assignment and no rarityRank.
 *  Its Items grid is served off Mint (items.ts getMintedMarketItems), and
 *  the rank sorts have nothing to order by. The items route REFUSES them for
 *  such a collection (SORT_UNAVAILABLE) rather than quietly ordering by mint
 *  number; this gap rides on its items page so the client disables the
 *  rarity controls with this reason (CollectionPreviewClient sortRefusal).
 *
 *  Not in ALL_GAPS: it is a fact about ONE collection, not a capability the
 *  marketplace is missing — the blockers report lists what is left to build.
 *
 *  Needs: Nothing, unless such collections should get rarity — that would
 *  need their traits recorded at mint. */
export const GAP_RARITY = (mocked = false) =>
  gap(
    {
      field: "rarity",
      live: "This collection has no rarity ranks, so it can't be sorted by rarity.",
    },
    mocked
  );

/* ────────────────────────────────────────────────────────────────────
   THE 404 HYBRID
   ──────────────────────────────────────────────────────────────────── */

/** 404 PEG.
 *
 *  Why: THE PEG DOES NOT EXIST IN THE LAUNCH DATA MODEL. Nothing links a
 *  TokenLaunch to a Collection — no column, no join table, no convention. The
 *  trending rail's `features.nftPegged` is an optional flag on a client-side
 *  fixture (src/components/launchpad/terminalData.ts), not a database fact: an
 *  explicit list of mock tickers (NFT_PEGGED_FIXTURES), never a database link.
 *  So '404 Collections' cannot be enumerated truthfully and the 404 Tokens tab
 *  cannot resolve its token.
 *
 *  Needs: A peg link — TokenLaunch.peggedCollectionId (unique, nullable) with
 *  the reciprocal Collection.peggedLaunchMint, set at launch time by whatever
 *  creates a 404 pair. Until it exists, resolvePeggedToken() is the only call
 *  site to change. */
export const GAP_404_PEG = (mocked = false) =>
  gap(
    {
      field: "peggedToken",
      live: "This collection isn't paired with a 404 token yet.",
      sample: "404 pairing isn't live yet — this token is a sample.",
    },
    mocked
  );

/** 404 ESCROW.
 *
 *  Why: The 404 swap leg is ESCROW-BASED, NOT BURN-BASED (founder
 *  2026-10-08): the NFT is escrowed when swapped for tokens and released when
 *  the tokens come back. No escrow program, no vault account and no escrow
 *  table exist, so the Swap tab cannot quote or execute either direction, and
 *  `escrowedCount` is unknowable.
 *
 *  Needs: The 404 vault program (deposit NFT → mint/release pegged tokens;
 *  return tokens → release NFT), its PDA layout, and an Escrow404 model
 *  recording which items are held against which supply. Pairs with Big Red /
 *  Gold / the fee split as a contract-layer item, so check the fee invariants
 *  before wiring it. */
export const GAP_404_ESCROW = (mocked = false) =>
  gap(
    {
      field: "escrow404",
      live: "Swapping between this NFT and its token isn't live yet.",
    },
    mocked
  );

/** PEGGED-TOKEN FDV (formerly two entries: GAP_PEG_FDV here and a local
 *  GAP_TOKEN_FDV in peg.ts — same field, `fdvUsd`, merged).
 *
 *  Why: TokenLaunch has no FDV column and no total-supply column (it stores
 *  circulatingRaw). MarketToken does carry fdvUsd (the DEX's listing table),
 *  but nothing links a TokenLaunch to a MarketToken row and the market-token
 *  routes never read TokenLaunch, so the figure cannot be borrowed.
 *
 *  ⚠️ AND IT IS NOT DERIVABLE FROM WHAT IT DOES HAVE. FDV is lastPriceUsd ×
 *  TOTAL supply; TokenLaunch caches `circulatingRaw`, which is circulating
 *  supply — that product is the MARKET CAP, already cached as `marketCapUsd`.
 *  Multiplying by circulating and calling the answer FDV would print market
 *  cap twice under two different labels, which is worse than an em dash
 *  because both numbers would look independent.
 *
 *  Needs: TokenLaunch.totalSupplyRaw (the mint's total supply, which the
 *  program fixes at 1B) written by the indexer alongside circulatingRaw — then
 *  fdv = lastPriceUsd × totalSupplyRaw / 10^decimals, computed in the same
 *  aggregate sweep that already computes marketCapUsd. */
export const GAP_TOKEN_FDV = (mocked = false) =>
  gap(
    {
      field: "fdvUsd",
      live: "Fully diluted value isn't available for this token yet.",
    },
    mocked
  );

/** PEGGED-TOKEN 7-DAY CHANGE (moved here from peg.ts).
 *
 *  Why: No 7d change column exists anywhere in the schema — the indexer caches
 *  change24hPct only. It could be approximated from the oldest fill inside a
 *  7d tape scan, but that is the price of the oldest trade IN THE SCANNED
 *  WINDOW, not the price 7 days ago: a token whose first trade was two days
 *  ago would report a 2d change under a 7d label, and a token whose 7d window
 *  overflows the row cap would report an arbitrary one. A mislabelled window
 *  is a fabricated figure, so this stays null.
 *
 *  Needs: Either a PriceSnapshot model (mint, at, priceUsd) written hourly by
 *  the indexer — which also unlocks the floor-history and sparkline-over-time
 *  surfaces — or a change7dPct column maintained in the aggregate sweep
 *  against a real 7-day-old anchor. */
export const GAP_TOKEN_CHANGE_7D = (mocked = false) =>
  gap(
    {
      field: "change7dPct",
      live: "7-day change isn't tracked yet.",
    },
    mocked
  );

/** PEGGED-TOKEN VERIFICATION (moved here from peg.ts).
 *
 *  Why: TokenLaunch has no `verified` column (Collection does; a launch does
 *  not), and verification on Sigma is not a stored boolean anyway — it is a
 *  BADGE with goldCheck:true, bought per user or per org (see identity.ts
 *  isVerified). MarketPeggedToken.verified is a non-nullable boolean, so the
 *  fail-closed value is false. ⚠️ false here means 'no verification exists for
 *  a token on this platform yet', NOT 'we checked and it failed'. It is
 *  deliberately NOT borrowed from the collection's `verified` flag or from the
 *  creator's badges: an operator curating a drop, and a creator paying for a
 *  check, are different claims from 'this token is the real one'.
 *
 *  Needs: A curation signal for launches — TokenLaunch.verified
 *  (operator-set, like Collection.verified), or the token-level equivalent of
 *  the goldCheck badge. */
export const GAP_TOKEN_VERIFIED = (mocked = false) =>
  gap(
    {
      field: "peggedTokenVerified",
      live: "Token verification isn't offered yet — unverified doesn't mean it failed a check.",
    },
    mocked
  );

/* ────────────────────────────────────────────────────────────────────
   SETTLEMENT
   ──────────────────────────────────────────────────────────────────── */

/** NFT SETTLEMENT.
 *
 *  Why: There is no path that moves an NFT from a seller to a buyer for
 *  money. The launchpad settles TOKEN trades and Auction settles timed sales
 *  at phase-1 proof-of-wallet only (funds settle at win via a marketplace
 *  one-tx pattern that is itself phase 2). So quick buy, Buy Now and offer
 *  acceptance can be quoted but not filled.
 *
 *  Needs: A marketplace fill instruction (Solana: a one-tx atomic swap against
 *  the listing's delegate authority; EVM: a Seaport-style order fill), wired
 *  through lib/execution's router so the USD→USDC leg stays invisible, plus
 *  the fee split that Big Red's creator-fee routing already assumes. */
export const GAP_NFT_SETTLEMENT = (mocked = false) =>
  gap(
    {
      field: "nftSettlement",
      live: "Buying and selling NFTs isn't live yet.",
    },
    mocked
  );

/* ────────────────────────────────────────────────────────────────────
   SMALLER ONES
   ──────────────────────────────────────────────────────────────────── */

/** CATEGORY.
 *
 *  Why: Collection has no category column, so the dock's pills (PFPs / 404 /
 *  TCG / Art / Gaming) classify by a heuristic over supply, trait layers and
 *  name. It is deterministic and useful, but a creator cannot DECLARE what
 *  their collection is.
 *
 *  Needs: Collection.category enum, chosen in the create modal and editable by
 *  the creator — then classify() becomes the fallback for legacy rows only. */
export const GAP_CATEGORY = (mocked = false) =>
  gap(
    {
      field: "category",
      live: "Category is assigned automatically for now.",
    },
    mocked
  );

/** COLLECTION SOCIALS.
 *
 *  Why: Collection has no website / x / discord columns (TokenLaunch does).
 *  The collection page's link row therefore has nothing to link to.
 *
 *  Needs: Collection.websiteUrl / xUrl / discordUrl, mirroring TokenLaunch's
 *  three. */
export const GAP_COLLECTION_SOCIALS = (mocked = false) =>
  gap(
    {
      field: "socials",
      live: "Collection links aren't available yet.",
    },
    mocked
  );

/** PORTFOLIO BREADTH.
 *
 *  Why: A holder's portfolio percentage and the sigma drawer's holdings are
 *  computed over SIGMA-MINTED collections and known token launches only. A
 *  wallet's holdings elsewhere on Solana or on EVM are not indexed, so the
 *  figures are a floor, not a total, and are labelled as such.
 *
 *  Needs: A DAS / portfolio indexer per wallet (Helius getAssetsByOwner plus
 *  an EVM equivalent), cached, feeding one holdings reader. */
export const GAP_PORTFOLIO_BREADTH = (mocked = false) =>
  gap(
    {
      field: "portfolioBreadth",
      live: "Counts holdings on Sigma only, so this is a minimum, not a total.",
    },
    mocked
  );

/** COLLECTION CHAT ROOM.
 *
 *  Why: NOT A MISSING FEATURE — A KEY MISMATCH, AND THIS ENTRY PREVIOUSLY GOT
 *  IT WRONG. An earlier draft of this registry claimed, in the past tense,
 *  that an `n-<collectionId>` room kind had been added to the rooms API. It
 *  had not, and it should not be: parseRoomKey already parses
 *  `col-<collectionId>` for collections, already treats it as an OPEN door
 *  (like m- and p-), and already grants `admin: collection.createdById ===
 *  userId`. The real defect is that the NFT modal asks for `n-<slug>` — a kind
 *  no branch matches, so all three verbs answer 400 BAD_ROOM_KEY before
 *  requireUser runs, and the client reads that as 'no backend' and silently
 *  falls back to device-local storage. The collection page meanwhile uses
 *  `col-<id>`, so one subject had two keys — exactly the failure the route
 *  header and CreatorChatSubject.commentsRoomKey exist to prevent.
 *
 *  Needs: Nothing new on the server: point the modal at `col-<Collection.id>`,
 *  the key the collection page already uses. Note the open-door caveat the
 *  route documents for m-/p- applies here too — `col-<anything>` 404s only
 *  when the collection row is absent, and rows accumulate until a reaper runs.
 *  A holder gate is the natural rule and is NOT possible yet for EVM and
 *  off-chain rows: their Mint catalog is empty (no mint path), so a gate would
 *  refuse every user including the creator. Solana collections record mints
 *  since 2026-11-09 (/api/collections/[id]/mints), so a gate is buildable
 *  there. */
export const GAP_NFT_CHAT_ROOM = (mocked = false) =>
  gap(
    {
      field: "collectionChatRoom",
      live: "Chat from the item view isn't connected yet.",
    },
    mocked
  );

/** AUCTION ↔ COLLECTION LINK.
 *
 *  Why: Auction/AuctionBid rows are the ONLY real bid tape in the schema, and
 *  the Activity tab's Bid and Auction kinds still cannot be served from them,
 *  because Auction has no collectionId, no `collection` relation and no
 *  relation to Mint. Its only candidate join key is the nullable `assetId`,
 *  which nothing writes today and whose own doc comment forbids trusting a
 *  client-supplied value — a 'verified cNFT' badge was once derived from its
 *  mere presence and that was recorded as a listing-fraud surface. So an NFT
 *  auction cannot be attributed to the collection it belongs to.
 *
 *  Needs: Auction.collectionId (nullable, indexed) plus Auction.itemIndex,
 *  written at listing time by whatever creates an NFT auction, with the
 *  reciprocal relation on Collection. */
export const GAP_AUCTION_COLLECTION_LINK = (mocked = false) =>
  gap(
    {
      field: "auctionCollectionLink",
      live: "Auction bids don't show in collection activity yet.",
    },
    mocked
  );

/** AIRDROP vs FREE MINT.
 *
 *  Why: Nothing distinguishes a free distribution from a free mint: both are a
 *  Mint row with priceMicroUsdAtMint 0, so the Activity feed cannot label an
 *  Airdrop and a genuinely free mint differently. Guessing from the price
 *  would call every zero-price mint an airdrop, which is wrong for a free
 *  public mint.
 *
 *  Needs: Mint.kind enum (SALE | AIRDROP | TEAM | RESERVE) set by the mint
 *  adapter, or the ItemTransfer model from GAP_TRANSFERS carrying a
 *  `reason`. */
export const GAP_AIRDROP_DISTINCTION = (mocked = false) =>
  gap(
    {
      field: "activityAirdrop",
      live: "Airdrops and free mints look the same in activity for now.",
    },
    mocked
  );

/** NFT FEE MODEL.
 *
 *  Why: THERE IS NO PLATFORM FEE DEFINED FOR AN NFT SALE.
 *  src/lib/launchpad/fees.ts declares itself the single source of truth for
 *  every trading fee Sigma charges and covers token trades only — and
 *  CLAUDE.md's fee model is TIERED on whether the asset launched with us,
 *  which is a policy decision nobody has made for NFTs. So a buy quote cannot
 *  state its fee, and inventing a percentage at the call site is exactly what
 *  that file forbids.
 *
 *  Needs: A marketplace fee tier inside src/lib/launchpad/fees.ts (never a
 *  constant in the marketplace code), split by launched-with-us vs
 *  aggregated, plus the creator-royalty split it has to compose with — and a
 *  decision on whether Big Red's creator-fee routing applies to an NFT sale as
 *  it does to a pool. */
export const GAP_NFT_FEE_MODEL = (mocked = false) =>
  gap(
    {
      field: "nftFeeModel",
      live: "NFT marketplace fees haven't been announced yet.",
    },
    mocked
  );

/** PRICE SNAPSHOTS.
 *
 *  Why: Nothing stores a price over time for an NFT collection or for a
 *  pegged token. The indexer caches change24hPct and nothing longer, so a
 *  7-day change, a floor history, and any sparkline spanning more than the
 *  live tape cannot be computed — the oldest fill in a 7-day scan is the
 *  oldest TRADE, not the price 7 days ago, and treating one as the other is a
 *  fabricated figure.
 *
 *  Needs: A PriceSnapshot model (subject, at, priceMicroUsd) written hourly by
 *  the indexer. It unlocks the 7d/30d changes, the Analytics floor chart and
 *  the modal's candles in one move, which is why it is worth more than any
 *  single one of them. */
export const GAP_PRICE_SNAPSHOTS = (mocked = false) =>
  gap(
    {
      field: "priceHistory",
      live: "Price history beyond 24 hours isn't available yet.",
    },
    mocked
  );

/** EVM WALLET IDENTITY.
 *
 *  Why: An EVM NFT holder can never resolve to a Sigma @handle.
 *  resolveWalletIdentities gates its input on a base58 regex, so an 0x address
 *  never reaches the query, and the User columns it searches are the two
 *  SOLANA ones — the ethereum/bitcoin/dogecoin columns are documented as
 *  display-only and DELIBERATELY not searched. But Mint.chain can be ETHEREUM
 *  or ROBINHOOD, so an EVM collection's owner wallets WILL be 0x and every one
 *  of them renders as a bare address with no profile to open. Left as-is
 *  rather than widened unilaterally: that exclusion is a recorded decision,
 *  not an oversight, and changing it changes the holders, trades and callouts
 *  tables too.
 *
 *  Needs: A decision to make the EVM address columns identity-bearing, then
 *  an EVM branch in resolveWalletIdentities matching /^0x[0-9a-fA-F]{40}$/
 *  case-insensitively. */
export const GAP_EVM_WALLET_IDENTITY = (mocked = false) =>
  gap(
    {
      field: "evmWalletIdentity",
      live: "Ethereum and Robinhood holders show as wallet addresses, not @handles, for now.",
    },
    mocked
  );

/* ────────────────────────────────────────────────────────────────────
   READ FAILURES — not capabilities, so NOT in ALL_GAPS
   ──────────────────────────────────────────────────────────────────── */

// These three are not things the data model cannot express; they are reads
// that failed on one request. They were declared locally in analytics.ts,
// holders.ts and holdings.ts and are here only so this file stays the single
// writer of viewer copy. They are deliberately absent from ALL_GAPS: the
// blockers report lists what is left to BUILD, and a dropped connection is not
// on that list.

/** ANALYTICS READ FAILURE (moved from analytics.ts `readFailureGap`).
 *
 *  Why: The `${what}` aggregate could not be read from Postgres on this
 *  request. The series is empty because the read FAILED, not because the
 *  collection has no mints — those are different facts and only one of them
 *  is about the collection. The chart's subtitle (analytics.ts) also says so
 *  in words; this gap is the machine-readable signal, branched on by field
 *  prefix `analyticsRead:`.
 *
 *  Needs: Nothing to build. If it persists, it is a DB health problem. */
export const GAP_ANALYTICS_READ = (what: string) =>
  gap({
    field: `analyticsRead:${what}`,
    live: "This chart couldn't load right now. That's not zero activity — try again shortly.",
  });

/** HOLDERS READ FAILURE (moved from holders.ts `readFailureGap`).
 *
 *  ⚠️ The field `holdersRead` is a MACHINE CODE: the holders route branches
 *  on it to emit its `error` string. Do not rename it.
 *
 *  Why: The cap-table aggregate (groupBy over Mint.ownerWallet) failed, and
 *  the collection has CONFIRMED mints — so this empty table is a READ FAILURE,
 *  not a collection with no minters. The route must surface it as an error
 *  rather than render zero holders.
 *
 *  Needs: Nothing in the data model. Retry the read; if it persists, the Mint
 *  index (collectionId, status) or the connection pool is the place to
 *  look. */
export const GAP_HOLDERS_READ = (mocked = false) =>
  gap(
    {
      field: "holdersRead",
      live: "Holders couldn't load right now — try again shortly.",
    },
    mocked
  );

/** HOLDINGS DEGRADED READ (moved from holdings.ts).
 *
 *  Why: MarketHoldings has one `source` and no per-section error, so a
 *  section whose read FAILED (RPC down, DAS down, oracle unreachable)
 *  serialises identically to a section that is genuinely empty. The house rule
 *  is that a client must be able to tell 'failed' from 'zero'; this gap is
 *  attached whenever a section degraded.
 *
 *  Needs: Per-section provenance on MarketHoldings (nfts/tokens/diamonds each
 *  carrying their own source), so a failed leg is distinguishable from an
 *  empty one without reading the gap list. */
export const GAP_HOLDINGS_DEGRADED_READ = (mocked = false) =>
  gap(
    {
      field: "holdingsReadDegraded",
      live: "Some holdings couldn't load right now, so totals may be incomplete. Try again shortly.",
    },
    mocked
  );

/** Every capability gap this module knows about, for the blockers report.
 *  Read failures (above) are excluded on purpose. */
export const ALL_GAPS: MarketGap[] = [
  GAP_LISTINGS(),
  GAP_SECONDARY_SALES(),
  GAP_OFFERS(),
  GAP_TRANSFERS(),
  GAP_ITEM_MINT_LINK(),
  GAP_FLOOR(),
  GAP_ROYALTY(),
  GAP_404_PEG(),
  GAP_404_ESCROW(),
  GAP_NFT_SETTLEMENT(),
  GAP_CATEGORY(),
  GAP_COLLECTION_SOCIALS(),
  GAP_PORTFOLIO_BREADTH(),
  GAP_NFT_CHAT_ROOM(),
  GAP_AUCTION_COLLECTION_LINK(),
  GAP_AIRDROP_DISTINCTION(),
  GAP_NFT_FEE_MODEL(),
  GAP_PRICE_SNAPSHOTS(),
  GAP_TOKEN_FDV(),
  GAP_TOKEN_CHANGE_7D(),
  GAP_TOKEN_VERIFIED(),
  GAP_EVM_WALLET_IDENTITY(),
];

/** De-duplicate gaps assembled from several loaders, keeping the strongest
 *  `mocked` flag — if ANY block served fixtures for a capability, the report
 *  says so. */
export function mergeGaps(...lists: MarketGap[][]): MarketGap[] {
  const out = new Map<string, MarketGap>();
  for (const list of lists) {
    for (const g of list) {
      const hit = out.get(g.field);
      if (!hit) out.set(g.field, g);
      else if (g.mocked && !hit.mocked) out.set(g.field, g);
    }
  }
  return [...out.values()];
}
