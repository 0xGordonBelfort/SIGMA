# Auction app work: surfacing escrowed auctions in Sigma — 2026-11-14

Write-up only. Nothing here is built, no SQL is applied, and nothing is deployed. Checked against main at 2812f9ff, which carries the auction program (`programs/sigma-nft-auction`, `Cjne8t7n…`, PR 78) and the scope doc (PR 77).

**The devnet deploy is held** until the founder signs off on this doc and on the SQL in §9.

**2026-11-15:** the founder answered §11 (D1–D13). D3, D4, D6, D8 and D12 changed; see §11. D6 needs a program change (§11.2).

Scope: everything the app needs before a user can mint an item, list it, bid, and receive it. That covers the scope doc's P0 (memo-path deletion, ENDED audit, the reveal rule) and its P3 (routes, crank, reconciler, UI). The scope doc is `docs/auction-settlement-scope-2026-11-14.md`.

**Revision note.** This version folds in an adversarial review: four lenses, each finding checked by an independent refuter. 37 of 40 findings survived. The largest corrections are in §5 (the sealed reveal had four leak paths), §6.1 (the existing cron would have hijacked escrow rows) and §3.4 (orphaned listings).

## 0. A live issue found on the way (not auction-specific)

`src/lib/mint/traits/renderWorker.ts:105` writes every rendered piece to `collections/<id>/items/<index>.png`, a **predictable, public, immutable-cached** key. That includes pieces not yet minted.

So today anyone can fetch the next unminted index's art and judge its rarity before minting. The reveal rule (`reveal.ts`, audit F073) gates the JSON but not the bucket.

The auction's sealed reveal needs the same fix (§5.4), and it is worth doing on its own, independent of auctions:
- give each piece an unguessable key;
- never return `imageUrl` for an unrevealed index;
- re-render already-public pieces to new keys.

Objects already published under the old keys stay fetchable until they are deleted, and deleting bucket objects is the founder's call.

## 1. Prerequisites

1. **The canonical origin must be right before the first ImmutableMetadata mint.**
   - Each item's uri is `${canonicalOrigin()}/api/collections/<id>/items/<n>/metadata.json` (`nftCoreClient.ts:353`, `:595`). Once ImmutableMetadata is on (decision 6), whatever origin is baked in can never be rewritten.
   - sigma-beta's `NEXT_PUBLIC_APP_URL` is still a dev value, so `canonicalOrigin()` falls back to `window.location.origin` (`:63-71`), possibly a preview URL.
   - **Founder step:** set it to `https://sigmadex.io` (set it, don't delete it). Updated 2026-11-30: sigmadex.io is the live domain; this step first named the older `sigma-beta-sigmasocial.vercel.app` alias.
   - **Code:** both client builders refuse rather than fall back when the origin is unusable. The server mint verifiers (`mint/submit`, `mints`) and the auction eligibility check compare the **whole** uri, not just the path, against `${canonical origin}/api/collections/<id>/items/<n>/metadata.json`. An asset whose uri does not point at the snapshot-serving route can never be hash-committed or listed.
2. **The program is deployed to devnet (P2), and `initialize_config` has run** with:
   - `config_authority` = the founder's dedicated key (decision 5);
   - `treasury` = the launchpad Config's `platform_treasury`. That is the value `requireTreasury` (`nftCoreClient.ts`) records into every collection's RoyaltyConfig. Any other value makes `create_auction` refuse every collection with **`WrongTreasury`** (`lib.rs:264`).
3. **A crank keypair** (`AUCTION_CRANK_SECRET_KEY`), a new secret held by the founder (decision 4).
   - It only pays fees and signs permissionless `settle` calls. It is not an authority on the program.
   - It cannot withdraw anyone's Credit (`withdraw` requires the owner's signature).
4. **Funding** (D3). Every action costs real SOL from the user's wallet.

   | Who | Pays |
   |---|---|
   | Seller at listing | Auction PDA rent (~279 B, returned at settle or cancel) + their Credit's rent on first use (`init_if_needed`, **never returned**: Credit is never closed) + fees |
   | Bidder | The bid + their Credit's rent on first use (**never returned**) + fees |

   Under the display fiction a user holding only USDC cannot list or bid until a swap leg exists.

## 2. Mint path: ImmutableMetadata

- **Where it goes:** D2. The recommendation is the collection, at creation: add `pluginAuthorityPair({ type: "ImmutableMetadata", authority: { __kind: "None" } })` to `buildCreateCollectionTx` (`nftCore.ts:337-360`).
  - One plugin covers every item, so neither mint builder (`buildMintAssetTx` :391, `buildPaidMintTx` :465) changes.
  - The program accepts either placement.
  - Cost: the collection's own name and uri freeze too, so §1.1 applies to them.
- **Authority must be `None`.** The program raises the same **`MetadataNotImmutable`** (`lib.rs:253-256`) whether the plugin is missing or its authority could remove it.
- **Existing collections** (one on beta, 8qUJ4gY2…, whose uri is already permanently localhost): not back-filled. They cannot be auctioned, and the listing flow says so.
- **The confirm route** (`collections/[id]/confirm/route.ts`) and `verifyCollectionRoyaltyWiring` (`nftCore.ts:646`) also check that the plugin is present with authority None.

## 3. Listing flow

### 3.1 Two kinds of listing (D1)

- **Primary, sealed ("mint to auction").** The creator mints the next index straight into a listing, and nobody sees the item until it leaves escrow. That is decision 6 read literally. Whether the creator sees it in-app is D10.
- **Secondary.** The owner re-lists an item that is already public. It was revealed at its own mint and indexers hold it, so hiding it again hides nothing. It is shown, but its JSON is still frozen and hash-committed, so the content cannot change mid-auction or after.

### 3.2 Picking the asset

- **New `GET /api/auctions/eligible-assets`.** Candidates come from the viewer's CONFIRMED SOLANA Mint rows (`ownerWallet`), each re-checked on chain with `fetchCoreAsset` (`nftCore.ts:620`). The Mint row records the minter, not the current holder.
- **New `src/lib/auctions/eligibility.ts`** mirrors the program's checks exactly, as **allowlists** (`lib.rs:211-276`, `:646-694`). The mirror exists for early, readable errors; the program stays the authority. It requires:
  - the asset's update authority is `Collection(c)`;
  - asset plugins ⊆ `ASSET_ALLOWED`, collection plugins ⊆ `COLLECTION_ALLOWED`;
  - no external plugin on either;
  - ImmutableMetadata with authority None on one of them;
  - Royalties with `basis_points == 100 + royalty_config.royalty_bps`, exactly one creator (the royalty_config PDA at 100%), and `RuleSet::None`;
  - `royalty_config.treasury == AuctionConfig.treasury`;
  - the uri is exactly the canonical one (§1.1).
- **UI entry points.**
  - An asset picker in step 1 of `CreateAuctionModal` for kind NFT, replacing today's free image picker for escrow listings.
  - An "Auction" action on owned items in the NFT modal and the σ holdings drawer.
  - "Mint to auction" on the creator's collection page.

### 3.3 Terms

- Prices are entered in USD and fixed in lamports at entry (`CreateAuctionModal.tsx:236-253` already does this). Copy says: "fixed in SOL when listed; the USD value moves with SOL."
- Today's app floors are hardcoded:
  - `auctions/route.ts:52`: duration ≥ 3600 s;
  - `route.ts:131` and `CreateAuctionModal.tsx:67`: start ≥ 0.01 SOL.

  The program's bounds:

  | Field | Program bound |
  |---|---|
  | Start | `MIN_START_LAMPORTS` = 0.001 SOL |
  | Duration | `AuctionConfig.min_duration_secs` (default 3600) to 30 days |
  | Reserve | 0 or ≥ start |
  | Increment | > 0 |

  D12 picks which floors escrow listings use. The anti-snipe window and the hard end (+24 h) are displayed. For a live auction they are read from the auction's own snapshot (`anti_snipe_secs`, `hard_end_ts`), never from the current config.
- NFT auctions priced in DIAMONDS stay admin-only. Escrow listings are SOL-only.

### 3.4 Sequence

1. **`POST /api/auctions`** creates the DRAFT.
   - `CreateSchema` (`route.ts:42-60`) gains `settlementMode`, `assetId`, `collectionId`, `itemIndex` and `sealed`, accepted **only** for `settlementMode = 'ESCROW_V1'` and stored as unverified candidates. The comment at `route.ts:55-60` about stripping `assetId` is updated to say that.
   - For escrow rows the server **ignores client `title`, `description` and `imageUrl`** and derives the display itself. Sealed rows get the collection name and a mystery tile with `imageUrl` null. Unsealed rows get the name and image from the frozen snapshot, once verified (§3.4.4).
2. **New `POST /api/auctions/[id]/list/build`.**
   - **The asset already exists (secondary, or an unsealed primary).** The server:
     - freezes the snapshot (§5.1), or reuses the existing one;
     - picks a random nonce below 2^63;
     - **stores `nonce` and the derived `auctionPda` (`["auction", asset, nonce_le]`) on the DRAFT row**;
     - returns the unsigned `create_auction` transaction.
   - It refuses a new nonce while the stored PDA already exists on chain, so one asset never ends up with several drafts.
   - **Sealed primary.** In **one Prisma transaction** it:
     - reserves the index: increments `minted` and writes the PENDING Mint row, exactly as `mints/route.ts:52-60` does;
     - writes the `ItemMetadataSnapshot` with `sealed = true` and `revealedAt` null.

     Only then does it return the transaction or transactions: mint + `create_auction` in one transaction if it fits, otherwise two. No committed state ever has the index below the counter without its sealed snapshot. The plain mint paths (`mintNextAsset`, `POST /mints` reserve, `mint/submit`) refuse an index that has a sealed snapshot, so a sealed item can only be minted through `list/build`.
3. The client signs and sends with the Sigma wallet.
4. **`POST /api/auctions/[id]/list`, rewritten.**
   - The memo verification is deleted.
   - The route takes no signature from the client. It reads the stored `auctionPda` and finds the `create_auction` signature with `getSignaturesForAddress`.
   - It verifies all of the following:
     - the transaction is confirmed and succeeded;
     - it contains `create_auction` for the program id;
     - `seller` is one of the user's wallets;
     - `asset`, `collection`, `nonce` and prices equal the DRAFT;
     - `metadata_hash` equals the snapshot's hash.
   - On success it writes `escrowTxSig`, `endsAt` (the chain's `end_ts`), `hardEndsAt`, `metadataHash` and `royaltyBpsSnapshot`, and sets status LIVE. This is the only writer of the verified asset and collection link, and it is idempotent.
   - **On a mismatch or an unverifiable listing:**
     - the row stays out of LIVE and gets `listingError`;
     - the alert fires;
     - the seller is offered Cancel while `bid_count == 0`.

     Cancel is **not guaranteed**: bidding is permissionless, so an off-app bid makes `cancel` fail with `HasBids`. The crank and the reconciler therefore select escrow rows by **`auctionPda IS NOT NULL`, whatever the status** (§6), so such an auction still settles and its events are still recorded. The on-chain `metadata_hash` is the authority. If the snapshot does not match it, the metadata route serves 409 until the founder resolves it by hand. Disclosed; it should never happen, because the server builds the transaction.
5. **The orphan sweep.** The reconciler also visits DRAFT escrow rows with a stored `auctionPda`. If the PDA or an `AuctionCreated` event exists, it runs step 4 itself. A listing confirmed on chain but abandoned by the client (closed tab, failed POST) is therefore promoted, not orphaned.
6. **Sealed mint with no listing.** In the two-transaction path, if the mint lands and `create_auction` never does, the item would be sealed with nothing to settle or cancel. A sweep unseals any sealed snapshot with no escrow auction after 1 h (`revealedAt` = now).

## 4. Auction UI

### 4.1 Cards, detail and countdown

- USD first, SOL second, and an "Escrowed on-chain" mark. The "no escrow" copy shows only on non-escrow rows: `AuctionDetailView.tsx:~471`, `BidModal.tsx:~528`, `CreateAuctionModal.tsx:~682/813`.
- **Sealed items:** a mystery tile (the violet tone of `LootBoxCard`), with the collection name and "Revealed when the auction settles". `getAuctions` and `getAuctionDetail` null `imageUrl` and the item title until `revealedAt`.
- **The countdown** reads the chain's `end_ts` (anti-snipe moves it) and shows the hard end.
- **Transfer-rule warning** (founder 2026-11-15: disclose, don't block; §11.2). When the reconciler has stamped `transferRuleChangedAt` on the row, the detail page and the bid modal show a visible amber warning above the bid CTA:
  - "The collection owner changed this collection's transfer rules during the auction. They can block delivery. If the NFT is not delivered within 24 h of the end, your bid is returned in full and the sale is cancelled."
  - The card shows a small amber mark.
  - The warning is shown to everyone, bidding stays open, and nothing is refused.

### 4.2 Bid (`BidModal`)

- **New `POST /api/auctions/[id]/bid/build`** builds `bid(amount)` from a fresh PDA read. It passes the previous top bidder's Credit PDA, which is required when `bid_count > 0`.
- The floor mirrors `next_min_bid`: the start price with no bids, otherwise `top_bid + min_increment`.
- **Error copy:**
  - "You were outbid; the new minimum is X." Covers `BidTooLow` (`lib.rs:1061`), **plus** Anchor `ConstraintSeeds` (2006) on `previous_bidder_credit` and `WrongCreditAccount` (raised at `lib.rs:357` when a first-bid transaction lands after another first bid). All three mean someone bid first. Re-read the PDA, show the new `next_min_bid`, and rebuild through `/bid/build`.
  - `AlreadyTopBidder`, `AuctionEnded` and `SellerCannotBid` get plain copy.
- **The pre-flight balance check** covers bid + first-use Credit rent + fees (§1.4).
- After confirmation, `POST /api/auctions/[id]/bid { signature }` mirrors the bid from the PDA: `currentBid`, `bidCount`, `endsAt`. The database's compare-and-set check becomes a guard only. Realtime stays on `useAuctionChannel`.

### 4.3 After the end

- **Settle button.** Anyone can press it once `now ≥ end_ts`, using the same builder as the crank (§6.1).
  - With `settleAttempts > 0` it shows "retrying automatically".
  - After the alert it shows the disclosed residual from §8a B.
- **Refund button** (`refund_unsold`) when the reserve was not met.
- **Cancel** for the seller while `bid_count == 0`.
- The claim action is removed for escrow rows: delivery happens inside `settle`.

### 4.4 Balance and withdraw

Outbid bids, refunds and seller proceeds land in the wallet's on-chain Credit.
- An "Auction balance: $X (Y SOL) — Withdraw" line appears in the σ drawer and on the detail page. It is read live from the Credit PDA.
- **New `POST /api/auctions/withdraw/build`.** The owner signs.

### 4.5 ENDED readers and writers

**Readers:**
- `getAuctions.ts:134` (`getWonAuctions`, which also feeds AuctionsView's won strip through `GET /api/auctions`) becomes `status IN (ENDED, SETTLED)`.
- `claim/route.ts:35`, `:44` stay ENDED for the DIAMONDS path, and refuse escrow rows.
- `AuctionDetailView.tsx:196` already accepts SETTLED. The `:147` banner stays correct.

**Writer — this one is critical.** `/api/auctions/cron/close` runs only `settleEndedAuctions()` (`settle.ts:117-122`). That function takes **every** LIVE row with `endsAt <= now` and flips it to ENDED, with the app's own top bid as the winner (`:78-89`). Left alone, it would flip escrow rows to ENDED:
- it ignores off-app bids and the chain's anti-snipe end;
- the escrow branch would never see those rows again.

In **PR A**, before any escrow row can exist, both the `findMany` and the guarded `updateMany` get `OR: [{ settlementMode: null }, { settlementMode: 'DIAMONDS_V2' }]`. Not `not: 'ESCROW_V1'`, which in SQL also drops NULL rows. `claim/route.ts` gets the same exclusion, and the gate pins all three.

## 5. The reveal-hash serving route

### 5.1 Freezing (at `list/build`)

**Preconditions** (409 `RENDER_INCOMPLETE` otherwise):
- `GeneratedItem.imageUrl` is non-null for the index;
- no QUEUED or RUNNING `RenderJob` exists for the collection;
- the `avatarUrl` fallback is never used in a snapshot;
- `generate` refuses to regenerate a collection that has any snapshot, so a snapshot never outlives the rows it was built from.

**Building it:**
1. Build the item's final JSON: traits, image, `seller_fee_basis_points`.
2. **Salt it.** Add `properties.commitment_salt`, at least 128 bits from a CSPRNG. Without a salt, the trait vocabulary is public (`traitCounts`), so the hash can be brute-forced from the on-chain commitment and the sealed traits recovered. The salt lives only inside the snapshot bytes, is never served or logged before `revealedAt`, and becomes public with the bytes at reveal, so anyone can then verify the hash.
3. **Pin the image** (D5): hash the image bytes into `imageSha256`, and record `properties.image_sha256` in the JSON.
4. Serialize once, deterministically: sorted keys, no whitespace, UTF-8. Store the **exact bytes** as TEXT, never JSONB (which re-orders keys and breaks the hash).
5. `sha256(bytes)` gives the hex stored in the snapshot and the 32 bytes passed to `create_auction`.

A snapshot is written once per `(collectionId, itemIndex)` and reused by every later auction of that item.

### 5.2 Serving (`GET /api/collections/[id]/items/[index]/metadata.json`)

- **Sealed with `revealedAt` null:** the placeholder (`no-store`) for everyone. This route already applies no creator exemption (`revealScope(c, null)`).
- **Snapshot exists, unsealed:**
  1. recompute `sha256(json)`;
  2. compare it with `snapshot.sha256` and, if the item was ever escrowed, with `Auction.metadataHash`, which mirrors the on-chain value;
  3. if they match, serve the bytes **verbatim** (`application/json`, `x-sigma-metadata-sha256`, short public cache).
  - Any mismatch: 409, `no-store`, alert. The founder's rule is "serves only matching JSON".
- **No snapshot:** unchanged.
- **Unsealing.** The reconciler sets `revealedAt` on **`AuctionSettled`** (sold or reserve-not-met) **and on `AuctionCancelled`**: either way the asset has left escrow. It also sets `revealedAt` in the 1 h sweep for a sealed mint that never listed (§3.4.6). Otherwise an item could stay sealed forever. D8 confirms this rule.
- **External wallets and indexers** re-fetch on their own schedule, and Sigma cannot force them.
  - Every in-app view of an auctioned item reads traits and image from the snapshot once `revealedAt` is set, never from DAS.
  - A best-effort refresh call goes to the indexer if it offers one.
  - D11 accepts that external wallets may show the placeholder until they re-fetch.

### 5.3 The app-side rule

**`revealScope` gains `sealed: Set<number>`**, the sealed snapshots with `revealedAt` null, loaded **before** the `all` short-circuit (`reveal.ts:49-50`). Otherwise a minted-out collection (or a creator viewer) would reveal it.
- `isRevealed` becomes `!sealed.has(i) && (all || i < minted || extra.has(i))`.
- `revealedIndexWhere` always adds `index: { notIn: [...sealed] }` when the set is non-empty, even when `all` is true.
- Readers that test `scope.all` directly use the filtered where: `generate/route.ts:238` and `items.ts:830` (`totalRevealed`).

**Readers that bypass `revealScope` today** must be routed through a shared `sealedUnrevealedIndexes(collectionId)` helper:
- `readMintedPieces` (`items.ts:298-378`), and through it `GET /api/collections/[id]/minted` (public) and the no-pool `getMarketItem` path;
- the holdings fallback (`holdings.ts:503-536`), which feeds the **public** profile drawer with no viewer: gate it unconditionally;
- `/api/portfolio/collectibles` (owner-only): D10 decides whether the creator sees their own sealed item there.

**Counts.** `traitCounts` (`items.ts:109`) and its `total` exclude sealed indexes. A sealed piece is the only one missing from the counts, so leaving it in would single out its traits. Rarity ranks are a permutation of 1..N, so a missing rank still gives away the sealed item's rank (D9).

The gate (§10) fails on any `prisma.generatedItem` read of `imageUrl`, `rarityRank` or `traits` outside the gated helpers.

### 5.4 The image itself

A sealed item's art must not be reachable before reveal. Today it is: `renderWorker.ts:105` publishes `collections/<id>/items/<n>.png`, public and immutable (§0).

For sealable collections the fix is:
- render to an **unguessable** key, or to a private prefix;
- publish the content-addressed copy (its path is the image's SHA-256) **only when `revealedAt` is set**, because publishing it earlier hands out the hash;
- never return `GeneratedItem.imageUrl` for a sealed index before then.

Any piece already rendered under the old key stays public until it is deleted, and deleting bucket objects is the founder's call.

## 6. Settlement crank, reconciler, alert

### 6.1 Crank

The escrow crank is a **separate branch** in `/api/auctions/cron/close`, next to the scoped legacy settler (§4.5). It selects `settlementMode = 'ESCROW_V1' AND auctionPda IS NOT NULL AND deliveredAt IS NULL AND endsAt <= now()`. Then, on every attempt:

1. **Re-read the Auction PDA.** If it is gone, the auction is settled or cancelled; leave it to the reconciler. If `end_ts` has not passed, skip.
2. **Derive settle's accounts from that fresh state** (`lib.rs:423-512`). The Settle button uses the same builder.

   | Account | Value |
   |---|---|
   | cranker | signer |
   | auction | the PDA |
   | seller | must equal `auction.seller`; receives the rent |
   | asset, collection | from the PDA |
   | recipient | `top_bidder` if sold, otherwise the seller (sold = `bid_count > 0 && top_bid >= reserve_price`) |
   | royalty_config | `auction.royalty_config` |
   | seller_credit | `["credit", seller]` |
   | top_bidder_credit | `["credit", top_bidder]` **only when `!sold && top_bid > 0`**, otherwise the program id as the null optional |
   | programs | mpl-core, system |

3. **Send it outside any `prisma.$transaction`** and record `settleTxSig` idempotently.
4. **Handle failures:**
   - `WrongCreditAccount` or `WrongRecipient` means state changed under us (a concurrent `refund_unsold` zeroes `top_bid`). Rebuild at once; it does not count toward the alert.
   - Any other failure increments `settleAttempts` and stores `lastSettleError`.

It retries until `end_ts + unwind_delay_secs` (D6; read from the PDA's snapshot, default 24 h). On the 10th counted failure it raises the alert once (`settleAlertedAt`). A single lost race can never trigger the alert.

5. **From the second `unwind` opens** (`now ≥ end_ts + unwind_delay_secs` on a sale), `settle`'s sale path returns `SettleWindowClosed`. The crank then:
   - sends `unwind` (accounts: the auction, plus `["credit", top_bidder]`) and records `unwindTxSig`;
   - sends `settle` again, which is now the no-sale path: `recipient` = the seller, and no `top_bidder_credit` because `top_bid` is 0.

   The no-sale `settle` may keep failing while a veto stands. It keeps retrying with no deadline, and the bidder is already whole.
6. **Transfer-rule watch** (§11.2, disclose-don't-block). On every pass the crank reads the collection's Royalties plugin for each LIVE or ended-but-unsettled escrow row. It also reads the external plugin registry, because an Oracle adapter added after listing is the other veto path.
   - If the rule set is no longer `None`, or an external adapter appeared, it stamps `transferRuleChangedAt` once and fires the alert once.
   - That stamp drives the bidder warning in §4.1.
   - Nothing is refused, and no listing is blocked.

Who pays the fee is margin-driven and set in env, never in the contract.

### 6.2 Reconciler

Chain is truth. `settle` and `cancel` close the PDA, so outcomes come from the events in transaction logs.

**Paging sources:**
- every escrow row with a stored `auctionPda`, whatever its status (§3.4.4–5): `getSignaturesForAddress(auctionPda)` yields `AuctionCreated`, `BidPlaced`, `AuctionSettled`, `UnsoldBidRefunded`, `AuctionUnwound` and `AuctionCancelled`;
- the Credit PDAs (`["credit", wallet]`) of every wallet seen in those events, for `CreditWithdrawn`;
- the Config PDA, for `ConfigUpdated`.

**Projection** onto `Auction`. Events are upserted on `(signature, eventIndex)` first.
- The **latest `BidPlaced`** (by slot, then event index) sets `currentBid`, `bidCount` and `endsAt` (the chain's `end_ts`). Off-app bids count.
- `topBidId` is **not authoritative** for escrow rows. It is set only when the top bidder's wallet maps to an app `AuctionBid`, and no reader may use it for escrow rows.
- `AuctionSettled` sets status SETTLED, `winnerWallet`, `winnerUserId` (when the wallet maps), `winningBid`, `feeRoyaltyAmount`, `sellerProceeds`, `deliveredAt`, and the snapshot's `revealedAt`.
- `AuctionCancelled` sets status CANCELED and `revealedAt`.
- `AuctionUnwound` (D6) sets `unwoundAt` and `unwindTxSig`; the bid is back in the bidder's Credit. The later no-sale `AuctionSettled` sets status SETTLED with no winner, and the snapshot's `revealedAt` (D8).

**Off-app bids** live in `AuctionChainEvent` and bid history reads them from there. `AuctionBid.bidderUserId` is NOT NULL, so off-app bidders get no `AuctionBid` row, and no existing column is altered.

**Finality:** rows are written at `confirmed` and flipped to `finalized` later. **Truncated logs** fall back to balance changes and the asset's owner, tagged `payload.source = 'balances'`.

### 6.3 The alert (D6)

No ops alert channel exists in the repo today. One is needed for:
- the stuck-settle alert;
- the hash-mismatch alert;
- the listing-verify alert;
- the transfer-rule-change alert (§6.1 step 6).

Decided 2026-11-15 (D6, as recommended): a webhook URL in env, the founder's pick.

## 7. Deletions (decision 10)

- the SOL branch of `bid/route.ts` for NFT auctions;
- `verifyListMemo` in `list/route.ts` (the route is rewritten, §3.4);
- `listTx.ts` (`CreateAuctionModal.tsx:44`, `:353` stop importing it);
- the SOL-memo copy.

**`bidTx.ts` is deleted too** (D4, answered 2026-11-15). It also carried SOL bids for platform loot boxes (`route.ts:49` accepts SOL for any kind; the only currency gate, `:120`, is for NFT with DIAMONDS). Under D4 a loot box is a sealed item on the escrow path, so SOL loot boxes are refused until PR C. Loot boxes stay admin-only (`:93`).

Zero `Auction` rows exist (checked 2026-11-14). Enum values stay.

## 8. DIAMONDS path (scope §4, unchanged)

For new `DIAMONDS_V2` rows only:
- 100 bps out of the price, burned;
- `deliveredAt` is written on real delivery;
- a lapse sweep refunds the winner, scoped strictly to `settlementMode = 'DIAMONDS_V2' AND deliveredAt IS NULL AND refundedAt IS NULL`.

The scope's §3 list omitted `refundedAt`; it is in §9.

## 9. Database additions — proposed SQL (NOT applied)

The same statements, in run order, are in `prisma/sql/2026-11-15-auction-escrow.sql` for review. That file is marked NOT APPLIED and is the one that runs on the founder's go.

Additive only:
- new tables, new nullable or defaulted columns, new indexes, one optional FK;
- nothing dropped, truncated, deleted or rewritten, and **no existing column altered**;
- every statement is idempotent;
- shown one at a time before it runs, never via `prisma db push`.

The Prisma models land right after the apply, as with `2026-11-13-evm-trade.sql`. Timestamps are `TIMESTAMP(3)` to match Prisma's `DateTime` (this schema has no `timestamptz`). The scope doc's `TIMESTAMPTZ` is corrected here.

### 9.1 `Auction`: new columns (zero rows today)

```sql
-- S1
ALTER TABLE "Auction"
  ADD COLUMN IF NOT EXISTS "settlementMode"     TEXT CHECK ("settlementMode" IN ('ESCROW_V1', 'DIAMONDS_V2')),
  ADD COLUMN IF NOT EXISTS "chain"              TEXT,             -- 'SOLANA' in v1
  ADD COLUMN IF NOT EXISTS "auctionPda"         TEXT,             -- stored at list/build; NOT unique (re-auctions)
  ADD COLUMN IF NOT EXISTS "nonce"              BIGINT,           -- app picks < 2^63
  ADD COLUMN IF NOT EXISTS "collectionId"       TEXT,
  ADD COLUMN IF NOT EXISTS "itemIndex"          INTEGER,
  ADD COLUMN IF NOT EXISTS "sealed"             BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "metadataHash"       TEXT CHECK ("metadataHash" ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS "royaltyBpsSnapshot" INTEGER,
  ADD COLUMN IF NOT EXISTS "hardEndsAt"         TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "escrowTxSig"        TEXT,
  ADD COLUMN IF NOT EXISTS "settleTxSig"        TEXT,
  ADD COLUMN IF NOT EXISTS "listingError"       TEXT,             -- §3.4.4 mismatch / unverifiable
  ADD COLUMN IF NOT EXISTS "winnerWallet"       TEXT,             -- winner may not be a Sigma user
  ADD COLUMN IF NOT EXISTS "feeRoyaltyAmount"   BIGINT,
  ADD COLUMN IF NOT EXISTS "sellerProceeds"     BIGINT,
  ADD COLUMN IF NOT EXISTS "deliveredAt"        TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "refundedAt"         TIMESTAMP(3),     -- DIAMONDS_V2 lapse sweep (§8)
  ADD COLUMN IF NOT EXISTS "finality"           TEXT CHECK ("finality" IN ('confirmed', 'finalized')),
  ADD COLUMN IF NOT EXISTS "settleAttempts"     INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastSettleError"    TEXT,
  ADD COLUMN IF NOT EXISTS "settleAlertedAt"    TIMESTAMP(3),
  -- D6 unwind (program 0be1f1e3) and the disclose-don't-block warning (§11.2)
  ADD COLUMN IF NOT EXISTS "unwindDelaySecs"       INTEGER,          -- the PDA's snapshot, from AuctionCreated
  ADD COLUMN IF NOT EXISTS "unwoundAt"             TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "unwindTxSig"           TEXT,
  ADD COLUMN IF NOT EXISTS "transferRuleChangedAt" TIMESTAMP(3);     -- set once by the crank; drives the bidder warning + alert

-- S2–S7
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_escrowTxSig_key" ON "Auction" ("escrowTxSig");
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_settleTxSig_key" ON "Auction" ("settleTxSig");
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_unwindTxSig_key" ON "Auction" ("unwindTxSig");
CREATE INDEX IF NOT EXISTS "Auction_auctionPda_idx" ON "Auction" ("auctionPda");
CREATE INDEX IF NOT EXISTS "Auction_collectionId_itemIndex_idx" ON "Auction" ("collectionId", "itemIndex");
CREATE INDEX IF NOT EXISTS "Auction_settlementMode_status_endsAt_idx" ON "Auction" ("settlementMode", "status", "endsAt");

-- S8 (optional): the FK behind Prisma's Auction.collection relation. SET NULL
-- so a collection deletion never cascades into auction history.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'Auction_collectionId_fkey' AND conrelid = '"Auction"'::regclass) THEN
    ALTER TABLE "Auction" ADD CONSTRAINT "Auction_collectionId_fkey"
      FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
```

There is one deviation from the scope's §3 list: **`quoteMint` is dropped**. Decision 1 made the quote the chain's native token, so `chain` carries it.

No new `AuctionStatus` value is needed. A mismatched listing stays out of LIVE with `listingError` set, and the crank and reconciler key on `auctionPda`, not status.

### 9.2 `AuctionBid`

```sql
-- S9
ALTER TABLE "AuctionBid"
  ADD COLUMN IF NOT EXISTS "slot"     BIGINT,
  ADD COLUMN IF NOT EXISTS "finality" TEXT CHECK ("finality" IN ('confirmed', 'finalized'));
```

### 9.3 New table `AuctionChainEvent`

```sql
-- S10
CREATE TABLE IF NOT EXISTS "AuctionChainEvent" (
  "id"         TEXT PRIMARY KEY,
  "signature"  TEXT NOT NULL,
  "eventIndex" INTEGER NOT NULL,        -- position of the event within the tx's logs
  "programId"  TEXT NOT NULL,
  "auctionPda" TEXT,                    -- null for CreditWithdrawn / ConfigUpdated
  "auctionId"  TEXT REFERENCES "Auction"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "kind"       TEXT NOT NULL CHECK ("kind" IN (
                 'AuctionCreated', 'BidPlaced', 'AuctionSettled', 'UnsoldBidRefunded',
                 'AuctionUnwound', 'AuctionCancelled', 'CreditWithdrawn', 'ConfigUpdated')),
  "wallet"     TEXT,                    -- the actor: seller / bidder / owner
  "amount"     BIGINT,                  -- lamports, when the event carries one
  "slot"       BIGINT NOT NULL,
  "blockTime"  TIMESTAMP(3),
  "finality"   TEXT NOT NULL DEFAULT 'confirmed' CHECK ("finality" IN ('confirmed', 'finalized')),
  "payload"    JSONB NOT NULL,          -- decoded event + "source": 'logs' | 'balances'
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- S11–S13
CREATE UNIQUE INDEX IF NOT EXISTS "AuctionChainEvent_signature_eventIndex_key" ON "AuctionChainEvent" ("signature", "eventIndex");
CREATE INDEX IF NOT EXISTS "AuctionChainEvent_auctionPda_slot_idx" ON "AuctionChainEvent" ("auctionPda", "slot");
CREATE INDEX IF NOT EXISTS "AuctionChainEvent_wallet_slot_idx" ON "AuctionChainEvent" ("wallet", "slot");
```

### 9.4 New table `ItemMetadataSnapshot`

```sql
-- S14
CREATE TABLE IF NOT EXISTS "ItemMetadataSnapshot" (
  "id"           TEXT PRIMARY KEY,
  -- RESTRICT: a hash-committed snapshot must outlive any deletion attempt;
  -- the account-deletion blocker below makes this a backstop, not the gate
  "collectionId" TEXT NOT NULL REFERENCES "Collection"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "itemIndex"    INTEGER NOT NULL CHECK ("itemIndex" >= 0),
  "json"         TEXT NOT NULL,         -- the EXACT bytes served; TEXT, never JSONB
  "sha256"       TEXT NOT NULL CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  "imageSha256"  TEXT CHECK ("imageSha256" ~ '^[0-9a-f]{64}$'),
  "sealed"       BOOLEAN NOT NULL DEFAULT false,
  "revealedAt"   TIMESTAMP(3),
  "frozenAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- S15
CREATE UNIQUE INDEX IF NOT EXISTS "ItemMetadataSnapshot_collectionId_itemIndex_key"
  ON "ItemMetadataSnapshot" ("collectionId", "itemIndex");
```

**Account deletion.** `Collection` cascades from `User`. `accountDeletionBlocker` (`src/lib/accountDeletion.ts:125-137`) blocks only on the user's own auctions and bids. It gains a **`HAS_COMMITTED_COLLECTION`** blocker (409) for a creator whose collection has any snapshot or escrowed auction. That blocker runs **before** `cancelLiveStripeBilling`, because RESTRICT alone would reproduce the 23503-after-Stripe-cancel failure documented at `:110-121`.

No `Mint` column is needed: the sealed state lives only on the snapshot (§3.4.2).

### 9.5 Not in the database

- Credit balances (live from the Credit PDA);
- the program config (live from `AuctionConfig`);
- secrets and env values (founder steps).

## 10. Gates

**New `scripts/verify-auction-invariants.ts`**, added to `verify:all` and the CI ts-gates job. It pins:
- `sigma_nft_royalty::SIGMA_TRADE_FEE_BPS` (`programs/sigma-nft-royalty/src/lib.rs:141`) == `SIGMA_NFT_TRADE_FEE_BPS` (`nftCore.ts:135`) == 100, and that the auction program **imports** the constant (`lib.rs:79`) and declares no fee constant of its own;
- a new TS `saleSplit` (PR C, `src/lib/auctions/`) against the Rust `sale_split` vectors;
- `settle.ts` and `claim/route.ts` excluding `ESCROW_V1` (§4.5);
- `ASSET_ALLOWED` and `COLLECTION_ALLOWED` in `eligibility.ts` equal to the program's;
- the metadata route serving snapshot bytes only after the hash checks;
- `revealScope` subtracting the sealed set in every branch, **including minted-out** (a sealed item at index `supply - 1`);
- no ungated `generatedItem` read of `imageUrl`, `rarityRank` or `traits` (§5.3);
- the snapshot salt being present, and the snapshot's `json` never being logged;
- no file under `src/` importing `listTx` or `bidTx` (D4);
- the crank sending `unwind` only after `SettleWindowClosed` or `unwind_open`, and the no-sale `settle` after it;
- the transfer-rule watch only stamping, alerting and warning. No code path refuses a listing or a bid on it (§11.2).

`verify-launchpad-id-parity` gains the auction id. The IDL-reading gates (`verify:caller-accounts`, `verify:client-ordinals`) gain the auction IDL deliberately, never by a casual `--record`. The NFT fee stays out of `FEE_TIERS`, and CLAUDE.md names the new gate next to §4c.

## 11. Decisions: founder answers (2026-11-15)

| # | Decision | Answer |
|---|---|---|
| D1 | Sealed reveal for **primary** listings only; secondary re-listings shown but hash-frozen | As recommended: yes |
| D2 | ImmutableMetadata placement | As recommended: on the collection at creation, no back-fill |
| D3 | Funding | **As-is.** The program stays SOL-denominated on chain. USD is display only. The existing swap layer converts at settle time. A failed auction refunds with no swap ever executed (§11.1) |
| D4 | SOL loot-box bids on the memo path | **Moot.** A loot box is a sealed item with unknown contents, on the same sealed-reveal mechanic. The memo path goes entirely (§11.1) |
| D5 | Pin the image (`imageSha256`) | As recommended: yes |
| D6 | Stuck settlements | **Retry forever, but if delivery has not landed within 24 h the bid reverts automatically.** Each party keeps its own: the NFT goes back to the seller and the money goes back to the bidder. Nothing partial. **This needs a program change** (§11.2). Alerts: as recommended, a webhook URL in env |
| D7 | Founder steps | As recommended: held until sign-off |
| D8 | Sealed items that never sell | **The same unwind.** The NFT goes back to the seller, the money back to the bidder, and the sealed content reveals at cancel. Read here as: reveal at any end without a sale (cancel, no bids, reserve not met, the D6 unwind). The 1 h reveal for a sealed mint that never listed stands |
| D9 | Rarity ranks while a sealed item is unrevealed | As recommended: withheld collection-wide until reveal |
| D10 | Creator's view of their own sealed item | As recommended: owner-only portfolio only |
| D11 | Stale external wallets after reveal | As recommended: accept, best-effort refresh |
| D12 | Minimum duration | **None.** The seller picks any length, even 20 minutes. Anything that does not clear unwinds. No contract change: `update_config(min_duration_secs = 2)` (the compiled floor, `MIN_DURATION_FLOOR_SECS`) at `initialize_config` time. The app drops its 3600 s and 0.01 SOL floors and reads the program's bounds live. The 0.001 SOL opening floor (`MIN_START_LAMPORTS`) is compiled and stays |
| D13 | §0's render-key leak | As recommended: fix now, in its own PR |

### 11.1 How the answers are read

- **D3.** Bids are SOL, escrowed by the program. The user sees USD.
  - A refund (outbid, reserve not met, cancel, the D6 unwind) returns the **same lamports** to the bidder's Credit. No swap runs on the way back. Its USD value can differ from the bid-time USD if SOL moved; the UI shows the SOL amount beside the USD.
  - The only conversion is at settle, on the seller's proceeds, by the swap layer.
  - **Checked 2026-11-15: no Solana swap layer exists in `src/lib`.** The only swap code is the EVM trade path (`src/lib/evm/`). So v1 settles to the seller's Credit in SOL. Converting proceeds is a later leg, app-side and post-`withdraw`, with no program change. A user holding no SOL cannot bid in v1 (the pre-flight in §4.2 says so).
- **D4.** Today a loot box is an odds-table drop (`route.ts:99`), not an asset. Under D4 a loot box becomes a sealed mpl-core item in a platform collection. Its contents are fixed and hash-committed at listing, exactly like a sealed primary. The odds table becomes the collection's trait distribution. So:
  - `bidTx.ts`, the SOL branch of `bid/route.ts` and `verifyListMemo` are deleted outright in PR A;
  - SOL loot boxes are refused until PR C lands (zero rows exist, and loot boxes are admin-only, `route.ts:93`);
  - DIAMONDS loot boxes keep today's path until the DIAMONDS_V2 work.

### 11.2 D6: the `unwind` instruction (BUILT 2026-11-15, branch `claude/auction-unwind`, 0be1f1e3; not deployed)

§8 decision 7 ("no abort_undeliverable; settle retries until it lands") is reversed by D6. Built on top of PR 78; the program is not deployed, so there is no migration.

- **`unwind(auction)`**: permissionless, no signer required. Valid only when:
  - the auction is a sale (a bid at or above the reserve);
  - it has not been unwound or settled;
  - `now ≥ end_ts + unwind_delay_secs`.

  It moves the top bid from the escrow into the top bidder's Credit (seeds pinned to `auction.top_bidder`). It marks the auction `unwound` and emits `AuctionUnwound`. **It moves no asset.**
- **The asset leg is `settle`.** After an unwind, `settle` runs its no-sale path: the asset goes back to the seller and the auction closes. This is the same shape as `refund_unsold`. There is no separate `return_asset`; the proposal's split is `unwind` + `settle`.
- **The sale and the unwind never overlap.**
  - `settle`'s SALE path is refused (`SettleWindowClosed`) from the second `unwind` opens.
  - Both read one predicate, `unwind_open()`.
  - The no-sale path has no deadline.
- **The delay.**
  - A config value: `unwind_delay_secs`, default 86 400, bounds 2 s to 7 days.
  - Snapshotted per listing, like the anti-snipe window, so a config change never reaches a live auction.
  - The 2 s floor exists for localnet, which cannot warp its clock.
  - The config authority (the founder's key, decision 5) can set it for NEW listings anywhere in those bounds. A short delay makes a sale revert if `settle` is not sent in time.
- **Proven on localnet (19/19):**
  - the window boundary;
  - the refund and the asset return;
  - no fee and no proceeds on an unwound sale;
  - snapshot isolation;
  - the split-leg case under a real veto.

**The veto is real, and easy (confirmed by the split-leg spec).** The collection's update authority, or an UpdateDelegate, can change the collection's Royalties rule set after listing to a `ProgramDenyList` naming the auction program. mpl-core then refuses every transfer the program signs: the delivery, and the return to the seller. The listing gate only sees the rule set at listing. Lifting the rule set lets `settle` land again. That is why the money leg is separate: the bidder is made whole whatever the asset does.

**What D6 newly allows (a decision for the founder).** Before D6, a veto could only freeze a sale. Now, after the delay, it voids the sale. Who holds that power depends on the collection:
- the creator;
- Sigma's own mint key, an UpdateDelegate on collections with public mint.

Two consequences:
1. **A seller who is the collection authority** (every primary sealed listing) can back out of a sale. They veto and wait out the delay. The bidder is refunded and the sale is lost.
2. **A collection authority who is NOT the seller** (a resale in their collection) can shill-bid risk-free. They bid from another wallet to win any auction, veto, then unwind. They get their bid back, and the real bidders lose the auction. Before D6 that bid stayed locked until the veto lifted, and then the sale went through.

The program cannot tell a veto from a slow crank, because both look like "not settled". Off-chain mitigations, for the founder to pick:
- (a) The crank and the reconciler detect a non-`None` Royalties rule set on a live auction's collection. They alert, mark the collection, and refuse its future listings.
- (b) The app refuses listings in collections whose update authority is not the seller or Sigma.
- (c) Accept.

Recommendation: (a) now. Then (b) if resale volume in third-party collections grows.

**DECIDED 2026-11-15 (founder): disclose, don't block.** This is the industry standard.
- **Kept from (a):** the alert when a live auction's collection changes its transfer rules (§6.1 step 6, §6.3).
- **Added:** a visible warning on that auction's page telling bidders the collection owner can alter transfer rules (§4.1).
- **Dropped from (a):** refusing future listings.
- **Not built:** (b).
- **No program change and no listing-gate change.** The shill-bid and back-out costs above are accepted and disclosed.

## 12. Order of work

1. **PR A — no schema, no chain.**
   - Delete the memo NFT path, `bidTx.ts` included (D4).
   - Drop the app's 3600 s / 0.01 SOL floors to the program's (D12).
   - Make the "no escrow" copy conditional.
   - ~~Add the canonical-origin refusal in both client builders.~~ Moved to PR B (2026-11-15): beta's `NEXT_PUBLIC_APP_URL` is still a dev value, so refusing now would stop every NFT mint on beta. The uri only becomes permanent with ImmutableMetadata, which is PR B.
   - Make `settle.ts`, the claim route and the ENDED readers settlement-mode-aware. The schema field arrives in PR B, so PR A lands the guard as a no-op that compiles against the current model, and PR B switches it on.
2. **§0's render-key fix** (D13), its own PR.
3. **The §9 SQL, on the founder's go, one statement at a time.** Then **PR B — models + reveal**:
   - the Prisma models;
   - the canonical-origin refusal in both client builders (moved from PR A);
   - snapshot freezing and serving;
   - the `revealScope` sealed set and the gated helpers;
   - ImmutableMetadata in `buildCreateCollectionTx` and the confirm-route check;
   - the whole-uri check in the mint verifiers;
   - the `HAS_COMMITTED_COLLECTION` blocker;
   - the first half of `verify-auction-invariants`.
4. **The D6 `unwind` instruction** (§11.2): BUILT on `claude/auction-unwind` (0be1f1e3), localnet 19/19, not deployed.
5. **Devnet deploy, on the founder's go.** `initialize_config` with the dedicated config key and the launchpad treasury. Then **PR C — escrow flow**:
   - eligibility, the build/verify routes (list, bid, settle, refund, cancel, withdraw);
   - `saleSplit`;
   - the crank, the reconciler and the orphan sweeps;
   - the §4 UI;
   - the rest of the gate.
6. **One end-to-end auction on beta (devnet):**
   - mint a sealed item, list it, bid from two wallets with an outbid, an anti-snipe extension and an off-app bid;
   - settle, check the reveal hash with the salt, and withdraw both credits;
   - then a cancel-before-bid run, checking the reveal on cancel.
