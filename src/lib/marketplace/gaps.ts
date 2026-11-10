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
// blockers` enumerates them, and the handover document is generated rather
// than remembered. When a capability lands, deleting its entry here is a type
// error at every site that claimed it — which is exactly the reminder you want.

import type { MarketGap } from "./types";

/** Helper so a loader can stamp a gap and say whether it served fixtures. */
function gap(g: Omit<MarketGap, "mocked">, mocked = false): MarketGap {
  return { ...g, mocked };
}

/* ────────────────────────────────────────────────────────────────────
   THE SECONDARY MARKET
   ──────────────────────────────────────────────────────────────────── */

export const GAP_LISTINGS = (mocked = false) =>
  gap(
    {
      field: "listings",
      reason:
        "There is no Listing model. The NFT schema is a MINTING schema: Collection, " +
        "GeneratedItem, TraitLayer/TraitValue and Mint (one row per primary sale). " +
        "Nothing records that an owner has offered a piece for sale at a price, so " +
        "`listed`, `priceUsd` and every figure derived from them (floor, listed count, " +
        "listed %, best deals, trait floors) have no source.",
      needs:
        "A Listing model — (id, collectionId, itemIndex, sellerUserId, sellerWallet, " +
        "priceMicroUsd, createdAt, expiresAt, status, chain, txSig) with a unique " +
        "(collectionId, itemIndex) over ACTIVE rows — plus the escrow or delegate " +
        "authority that makes a listing fillable, and a cancel path.",
    },
    mocked
  );

export const GAP_SECONDARY_SALES = (mocked = false) =>
  gap(
    {
      field: "secondarySales",
      reason:
        "No table records a sale between two users. Mint.priceMicroUsdAtMint is the " +
        "PRIMARY mint price and the only real sale price in the schema, so 'last sale', " +
        "secondary volume, top sales and the price candles have no truthful source. " +
        "Auction/AuctionBid record timed sales only, and settlement there is phase 2.",
      needs:
        "A Sale (or Fill) model — (id, collectionId, itemIndex, buyerUserId, " +
        "sellerUserId, priceMicroUsd, feeMicroUsd, royaltyMicroUsd, at, txSig, chain) " +
        "written by whatever fills a listing or settles an auction.",
    },
    mocked
  );

export const GAP_OFFERS = (mocked = false) =>
  gap(
    {
      field: "offers",
      reason:
        "No Offer model. Collection offers (one offer any holder can fill), trait " +
        "offers and item offers are all unbacked, so the Offers tab's book, the top-offer " +
        "figures and the modal's Make Offer drawer have nothing to read or write. The " +
        "offer store in offers.ts is process-memory only.",
      needs:
        "An Offer model — (id, collectionId, scope: COLLECTION|TRAIT|ITEM, traitKey, " +
        "itemIndex, bidderUserId, priceMicroUsd, quantity, remaining, createdAt, " +
        "expiresAt, status) — plus the USDC escrow that makes an offer good for its " +
        "duration, and the fill path that decrements `remaining` and expires the rest.",
    },
    mocked
  );

export const GAP_TRANSFERS = (mocked = false) =>
  gap(
    {
      field: "transfers",
      reason:
        "Nothing indexes NFT transfers. Mint.ownerWallet is overwritten in place with " +
        "no history, so the Activity tab cannot show a Transfer row, 'transferred' sort " +
        "has no key, and holder changes over time are not reconstructible.",
      needs:
        "A transfer indexer (Helius webhook on the collection's mints, or a DAS poll) " +
        "writing an ItemTransfer model — (collectionId, itemIndex, fromWallet, toWallet, " +
        "at, txSig) — and updating Mint.ownerWallet from it rather than ad hoc.",
    },
    mocked
  );

export const GAP_FLOOR = (mocked = false) =>
  gap(
    {
      field: "floorUsd",
      reason:
        "A floor price is the cheapest ACTIVE listing. With no Listing model there is " +
        "no floor — not a stale one, none. Every surface that quotes a floor (the banner " +
        "stat, the Analytics floor chart, the modal's floor chart, trait floors, " +
        "'price below floor' validation on item offers) is downstream of this.",
      needs: "GAP_LISTINGS, then min(priceMicroUsd) over ACTIVE listings per collection.",
    },
    mocked
  );

export const GAP_ROYALTY = (mocked = false) =>
  gap(
    {
      field: "royaltyPct",
      reason:
        "Collection.royaltyBps exists since 2026-11-09 (the creator's 0-500 bps, written at " +
        "create and signed into sigma-nft-royalty's initialize on Solana) and the loader now " +
        "reads it, but no fill path collects or routes it yet, so the figure shown is a " +
        "declaration — the term of a sale nothing enforces.",
      needs:
        "Route the royalty to the RoyaltyConfig PDA at fill time (Solana) / ERC-2981 (EVM) " +
        "rather than trusting it at display time; the display side is done.",
    },
    mocked
  );

export const GAP_ITEM_MINT_LINK = (mocked = false) =>
  gap(
    {
      field: "itemOwnership",
      reason:
        "NOTHING LINKS A MINT TO THE ITEM IT MINTED. Mint has (collectionId, chain, tokenId, " +
        "mintAddress, ownerWallet) and GeneratedItem has (collectionId, index) — there is no " +
        "generatedItemId and, until 2026-11-09, no itemIndex. Mint.itemIndex now exists and " +
        "/api/collections/[id]/mints writes it for Solana mints (read from the asset's on-chain " +
        "uri), but the loaders below still join on the EVM tokenId convention and pre-existing " +
        "rows carry NULL. So the catalog knows " +
        "that a wallet minted SOMETHING from a collection, but not WHICH piece. On EVM, " +
        "Mint.tokenId is the ERC-721 token id and conventionally equals the item index, so the " +
        "loaders use it as a best-effort join; on Solana, mintAddress has no derivable relation " +
        "to an index and per-item ownership is simply unknown. This is why an item's owner, a " +
        "holder's thumbnail strip and an item's mint price can be null on a collection whose " +
        "cap table is otherwise real — the aggregate is sound, the attribution is not.",
      needs:
        "Mint.generatedItemId (relation to GeneratedItem) or Mint.itemIndex Int, written at " +
        "mint time by the adapter that chose which piece to mint — plus a backfill for existing " +
        "rows, which on Solana means reading each mint's metadata URI to recover its index.",
    },
    mocked
  );

/* ────────────────────────────────────────────────────────────────────
   THE 404 HYBRID
   ──────────────────────────────────────────────────────────────────── */

export const GAP_404_PEG = (mocked = false) =>
  gap(
    {
      field: "peggedToken",
      reason:
        "THE PEG DOES NOT EXIST IN THE LAUNCH DATA MODEL. Nothing links a TokenLaunch " +
        "to a Collection — no column, no join table, no convention. The trending rail's " +
        "`features.nftPegged` is an optional flag on a client-side fixture " +
        "(src/components/launchpad/terminalData.ts), not a database fact: an explicit " +
        "list of mock tickers (NFT_PEGGED_FIXTURES), never a database link. So '404 " +
        "Collections' cannot be enumerated " +
        "truthfully and the 404 Tokens tab cannot resolve its token.",
      needs:
        "A peg link — TokenLaunch.peggedCollectionId (unique, nullable) with the " +
        "reciprocal Collection.peggedLaunchMint, set at launch time by whatever creates " +
        "a 404 pair. Until it exists, resolvePeggedToken() is the only call site to change.",
    },
    mocked
  );

export const GAP_404_ESCROW = (mocked = false) =>
  gap(
    {
      field: "escrow404",
      reason:
        "The 404 swap leg is ESCROW-BASED, NOT BURN-BASED (founder 2026-10-08): the NFT " +
        "is escrowed when swapped for tokens and released when the tokens come back. No " +
        "escrow program, no vault account and no escrow table exist, so the Swap tab " +
        "cannot quote or execute either direction, and `escrowedCount` is unknowable.",
      needs:
        "The 404 vault program (deposit NFT → mint/release pegged tokens; return tokens " +
        "→ release NFT), its PDA layout, and an Escrow404 model recording which items are " +
        "held against which supply. Pairs with Big Red / Gold / the fee split as a " +
        "contract-layer item, so check the fee invariants before wiring it.",
    },
    mocked
  );

/* ────────────────────────────────────────────────────────────────────
   SETTLEMENT
   ──────────────────────────────────────────────────────────────────── */

export const GAP_NFT_SETTLEMENT = (mocked = false) =>
  gap(
    {
      field: "nftSettlement",
      reason:
        "There is no path that moves an NFT from a seller to a buyer for money. The " +
        "launchpad settles TOKEN trades and Auction settles timed sales at phase-1 " +
        "proof-of-wallet only (funds settle at win via a marketplace one-tx pattern that " +
        "is itself phase 2). So quick buy, Buy Now and offer acceptance can be quoted but " +
        "not filled.",
      needs:
        "A marketplace fill instruction (Solana: a one-tx atomic swap against the " +
        "listing's delegate authority; EVM: a Seaport-style order fill), wired through " +
        "lib/execution's router so the USD→USDC leg stays invisible, plus the fee split " +
        "that Big Red's creator-fee routing already assumes.",
    },
    mocked
  );

/* ────────────────────────────────────────────────────────────────────
   SMALLER ONES
   ──────────────────────────────────────────────────────────────────── */

export const GAP_CATEGORY = (mocked = false) =>
  gap(
    {
      field: "category",
      reason:
        "Collection has no category column, so the dock's pills (PFPs / 404 / TCG / Art / " +
        "Gaming) classify by a heuristic over supply, trait layers and name. It is " +
        "deterministic and useful, but a creator cannot DECLARE what their collection is.",
      needs:
        "Collection.category enum, chosen in the create modal and editable by the " +
        "creator — then classify() becomes the fallback for legacy rows only.",
    },
    mocked
  );

export const GAP_COLLECTION_SOCIALS = (mocked = false) =>
  gap(
    {
      field: "socials",
      reason:
        "Collection has no website / x / discord columns (TokenLaunch does). The " +
        "collection page's link row therefore has nothing to link to.",
      needs: "Collection.websiteUrl / xUrl / discordUrl, mirroring TokenLaunch's three.",
    },
    mocked
  );

export const GAP_PORTFOLIO_BREADTH = (mocked = false) =>
  gap(
    {
      field: "portfolioBreadth",
      reason:
        "A holder's portfolio percentage and the sigma drawer's holdings are computed " +
        "over SIGMA-MINTED collections and known token launches only. A wallet's holdings " +
        "elsewhere on Solana or on EVM are not indexed, so the figures are a floor, not a " +
        "total, and are labelled as such.",
      needs:
        "A DAS / portfolio indexer per wallet (Helius getAssetsByOwner plus an EVM " +
        "equivalent), cached, feeding one holdings reader.",
    },
    mocked
  );

export const GAP_NFT_CHAT_ROOM = (mocked = false) =>
  gap(
    {
      field: "collectionChatRoom",
      reason:
        "NOT A MISSING FEATURE — A KEY MISMATCH, AND THIS ENTRY PREVIOUSLY GOT IT WRONG. " +
        "An earlier draft of this registry claimed, in the past tense, that an " +
        "`n-<collectionId>` room kind had been added to the rooms API. It had not, and it " +
        "should not be: parseRoomKey already parses `col-<collectionId>` for collections, " +
        "already treats it as an OPEN door (like m- and p-), and already grants " +
        "`admin: collection.createdById === userId`. The real defect is that the NFT modal " +
        "asks for `n-<slug>` — a kind no branch matches, so all three verbs answer 400 " +
        "BAD_ROOM_KEY before requireUser runs, and the client reads that as 'no backend' and " +
        "silently falls back to device-local storage. The collection page meanwhile uses " +
        "`col-<id>`, so one subject had two keys — exactly the failure the route header and " +
        "CreatorChatSubject.commentsRoomKey exist to prevent.",
      needs:
        "Nothing new on the server: point the modal at `col-<Collection.id>`, the key the " +
        "collection page already uses. Note the open-door caveat the route documents for m-/p- " +
        "applies here too — `col-<anything>` 404s only when the collection row is absent, and " +
        "rows accumulate until a reaper runs. A holder gate is the natural rule and is NOT " +
        "possible yet for EVM and off-chain rows: their Mint catalog is empty (no mint path), so " +
        "a gate would refuse every user including the creator. Solana collections record " +
        "mints since 2026-11-09 (/api/collections/[id]/mints), so a gate is buildable there.",
    },
    mocked
  );

export const GAP_AUCTION_COLLECTION_LINK = (mocked = false) =>
  gap(
    {
      field: "auctionCollectionLink",
      reason:
        "Auction/AuctionBid rows are the ONLY real bid tape in the schema, and the Activity " +
        "tab's Bid and Auction kinds still cannot be served from them, because Auction has no " +
        "collectionId, no `collection` relation and no relation to Mint. Its only candidate " +
        "join key is the nullable `assetId`, which nothing writes today and whose own doc " +
        "comment forbids trusting a client-supplied value — a 'verified cNFT' badge was once " +
        "derived from its mere presence and that was recorded as a listing-fraud surface. So an " +
        "NFT auction cannot be attributed to the collection it belongs to.",
      needs:
        "Auction.collectionId (nullable, indexed) plus Auction.itemIndex, written at listing " +
        "time by whatever creates an NFT auction, with the reciprocal relation on Collection.",
    },
    mocked
  );

export const GAP_AIRDROP_DISTINCTION = (mocked = false) =>
  gap(
    {
      field: "activityAirdrop",
      reason:
        "Nothing distinguishes a free distribution from a free mint: both are a Mint row with " +
        "priceMicroUsdAtMint 0, so the Activity feed cannot label an Airdrop and a genuinely " +
        "free mint differently. Guessing from the price would call every zero-price mint an " +
        "airdrop, which is wrong for a free public mint.",
      needs:
        "Mint.kind enum (SALE | AIRDROP | TEAM | RESERVE) set by the mint adapter, or the " +
        "ItemTransfer model from GAP_TRANSFERS carrying a `reason`.",
    },
    mocked
  );

export const GAP_NFT_FEE_MODEL = (mocked = false) =>
  gap(
    {
      field: "nftFeeModel",
      reason:
        "THERE IS NO PLATFORM FEE DEFINED FOR AN NFT SALE. src/lib/launchpad/fees.ts declares " +
        "itself the single source of truth for every trading fee Sigma charges and covers token " +
        "trades only — and CLAUDE.md's fee model is TIERED on whether the asset launched with " +
        "us, which is a policy decision nobody has made for NFTs. So a buy quote cannot state " +
        "its fee, and inventing a percentage at the call site is exactly what that file forbids.",
      needs:
        "A marketplace fee tier inside src/lib/launchpad/fees.ts (never a constant in the " +
        "marketplace code), split by launched-with-us vs aggregated, plus the creator-royalty " +
        "split it has to compose with — and a decision on whether Big Red's creator-fee routing " +
        "applies to an NFT sale as it does to a pool.",
    },
    mocked
  );

export const GAP_PRICE_SNAPSHOTS = (mocked = false) =>
  gap(
    {
      field: "priceHistory",
      reason:
        "Nothing stores a price over time for an NFT collection or for a pegged token. The " +
        "indexer caches change24hPct and nothing longer, so a 7-day change, a floor history, " +
        "and any sparkline spanning more than the live tape cannot be computed — the oldest " +
        "fill in a 7-day scan is the oldest TRADE, not the price 7 days ago, and treating one " +
        "as the other is a fabricated figure.",
      needs:
        "A PriceSnapshot model (subject, at, priceMicroUsd) written hourly by the indexer. It " +
        "unlocks the 7d/30d changes, the Analytics floor chart and the modal's candles in one " +
        "move, which is why it is worth more than any single one of them.",
    },
    mocked
  );

export const GAP_PEG_FDV = (mocked = false) =>
  gap(
    {
      field: "fdvUsd",
      reason:
        "TokenLaunch has no FDV column and no total-supply column (it stores circulatingRaw). " +
        "MarketToken does carry fdvUsd, but nothing links a TokenLaunch to a MarketToken row " +
        "and the market-token route never reads TokenLaunch. So a Sigma-launched pegged token " +
        "cannot report FDV.",
      needs:
        "TokenLaunch.totalSupplyRaw written by the indexer alongside circulatingRaw; then " +
        "FDV = price x total supply.",
    },
    mocked
  );

export const GAP_EVM_WALLET_IDENTITY = (mocked = false) =>
  gap(
    {
      field: "evmWalletIdentity",
      reason:
        "An EVM NFT holder can never resolve to a Sigma @handle. resolveWalletIdentities gates " +
        "its input on a base58 regex, so an 0x address never reaches the query, and the User " +
        "columns it searches are the two SOLANA ones — the ethereum/bitcoin/dogecoin columns are " +
        "documented as display-only and DELIBERATELY not searched. But Mint.chain can be " +
        "ETHEREUM or ROBINHOOD, so an EVM collection's owner wallets WILL be 0x and every one " +
        "of them renders as a bare address with no profile to open. Left as-is rather than " +
        "widened unilaterally: that exclusion is a recorded decision, not an oversight, and " +
        "changing it changes the holders, trades and callouts tables too.",
      needs:
        "A decision to make the EVM address columns identity-bearing, then an EVM branch in " +
        "resolveWalletIdentities matching /^0x[0-9a-fA-F]{40}$/ case-insensitively.",
    },
    mocked
  );

/** Every gap this module knows about, for the blockers report. */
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
  GAP_PEG_FDV(),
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
