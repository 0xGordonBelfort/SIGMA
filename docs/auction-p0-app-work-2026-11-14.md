# Auction app work: surfacing escrowed auctions in Sigma — 2026-11-14

Write-up only. Nothing here is built, no SQL is applied, and nothing is deployed. Checked against main at 2c42ff2b (PR 77 merged) and the program in PR 78 (`programs/sigma-nft-auction`, `Cjne8t7n…`).

**The devnet deploy is held** until the founder signs off on this doc and on the SQL in §9.

Scope: everything the app needs before a user can mint an item, list it, bid, and receive it. That covers the scope doc's P0 (memo-path deletion, ENDED readers, the reveal rule) and its P3 (routes, crank, reconciler, UI). The scope doc is `docs/auction-settlement-scope-2026-11-14.md`, and section references below (§3, §8.6 and so on) point to it unless they name this doc.

## 1. Prerequisites — nothing below works without these

1. **The canonical origin must be right before the first ImmutableMetadata mint.**
   - Each item's uri is `${canonicalOrigin()}/api/collections/<id>/items/<n>/metadata.json` (`src/lib/solana/nftCoreClient.ts:353`, `:595`). Today the update authority can still rewrite a wrong uri. ImmutableMetadata (decision 6) takes that away, so whatever origin is baked in at mint stays forever.
   - sigma-beta's `NEXT_PUBLIC_APP_URL` is still a dev value. `canonicalOrigin()` then falls back to `window.location.origin` (`:63-71`), which can be a preview URL.
   - **Founder step:** set `NEXT_PUBLIC_APP_URL` on sigma-beta to `https://sigma-beta-sigmasocial.vercel.app` (set it, don't delete it).
   - **Code:** every path that adds ImmutableMetadata refuses to run when the configured origin is unusable. It never falls back to the page's origin.
2. **The program is deployed to devnet (P2), and `initialize_config` has run** with:
   - `config_authority` = the founder's dedicated key (decision 5).
   - `treasury` = the launchpad Config's `platform_treasury`. That is the value `requireTreasury` (`nftCoreClient.ts`) records into every collection's RoyaltyConfig. Any other value makes `create_auction` refuse every existing collection with `TreasuryMismatch`.
3. **A crank keypair** (`AUCTION_CRANK_SECRET_KEY`), a new secret held by the founder (decision 4). The crank only pays fees: it is not an authority on the program, and leaking it moves no funds.
4. **Funding the bid** (decision D3 in §11). A bid moves real SOL out of the bidder's wallet.

## 2. Mint path: ImmutableMetadata

- **Where it goes:** decision D2 (§11). The recommendation is the collection, at creation: add `pluginAuthorityPair({ type: "ImmutableMetadata", authority: { __kind: "None" } })` to `buildCreateCollectionTx` (`src/lib/solana/nftCore.ts:337-360`).
  - Why the collection: one plugin covers every item, and neither mint builder (`buildMintAssetTx` :391, `buildPaidMintTx` :465) has to change.
  - The program accepts either placement (spec: "accepts ImmutableMetadata on the asset instead of the collection").
  - Cost: it also freezes the collection's own name and uri, so the origin rule in §1.1 applies there too.
- **Authority must be `None`.** Any other authority can remove the plugin, and the program refuses it (`MissingImmutableMetadata`; spec "refuses ImmutableMetadata its authority could still remove").
- **Existing collections.** Only one collection exists on beta (8qUJ4gY2…), and its uri is already permanently localhost. Recommend not back-filling: older collections simply cannot be auctioned, and the listing flow says so.
- **The confirm route** (`collections/[id]/confirm/route.ts`) and `verifyCollectionRoyaltyWiring` (`nftCore.ts:646`) gain one check: the plugin is present and its authority is None. That way a collection recorded as auction-eligible is eligible on chain.

## 3. Listing flow

### 3.1 Two kinds of listing (decision D1)

- **Primary, sealed ("mint to auction").** The creator mints the next index straight into a listing. The item is never revealed until the auction settles, which is the literal reading of decision 6.
  - Today's reveal rule (`src/lib/marketplace/reveal.ts`) reveals every index below the `minted` counter. So a sealed item must be subtracted from that rule explicitly (§5.3).
- **Secondary (owner re-lists an item already public).** The item was revealed at its own mint, and caches and indexers already hold it. Hiding it again hides nothing.
  - Recommend: show it, but still freeze and hash-commit its JSON, so the content cannot change mid-auction or after.

### 3.2 Picking the asset

- **New route `GET /api/auctions/eligible-assets`.**
  - Source: the viewer's Mint rows (`ownerWallet`, CONFIRMED, chain SOLANA). Each candidate's current owner is re-checked on chain with `fetchCoreAsset` (`nftCore.ts:620`), because the Mint row records who minted the item, not who holds it now.
  - It returns only items that pass a server-side mirror of the program's gates:
    - Sigma collection, `onChain`.
    - Royalty wiring and treasury.
    - ImmutableMetadata with authority None.
    - No permanent delegate or owner-managed delegate.
    - No external plugin.
  - The mirror lives in `src/lib/auctions/eligibility.ts` and exists only for early, readable errors. The program stays the authority.
- **UI entry points.**
  - Step 1 of `CreateAuctionModal` gets an asset picker for kind NFT. It replaces today's free image picker for NFTs.
  - An "Auction" action on owned items in the NFT modal and σ holdings drawer opens the modal with the item preselected.
  - "Mint to auction" sits on the creator's collection page.

### 3.3 Terms

- Prices are entered in USD and converted to lamports at entry. The modal already does this for SOL auctions (`CreateAuctionModal.tsx:236-253`). Copy says: "fixed in SOL when listed; the USD value moves with SOL."
- Client-side bounds mirror the program. Configurable values are read from the on-chain `AuctionConfig`, never hardcoded:

  | Field | Rule |
  |---|---|
  | Start | ≥ 0.001 SOL |
  | Reserve | 0, or ≥ start |
  | Increment | > 0 |
  | Duration | ≥ `config.min_duration_secs`, ≤ 30 days |

  The anti-snipe window (`config.anti_snipe_secs`) and the hard end (+24 h) are displayed.
- NFT auctions priced in DIAMONDS stay admin-only (§4). The currency toggle shows SOL only for escrow listings.

### 3.4 Sequence

1. `POST /api/auctions` creates the DRAFT row: kind NFT, `settlementMode = 'ESCROW_V1'`, plus `assetId`, `collectionId`, `itemIndex` and `sealed`.
   - The asset fields are **candidates only** at this point. Nothing displays them until step 4 has verified them on chain.
   - That respects the warning at `schema.prisma` (`assetId`: "write only from a VERIFIED path").
2. **New `POST /api/auctions/[id]/list/build`.** The server:
   - freezes the item's metadata snapshot (§5.1), or reuses the existing one;
   - picks the nonce: random, below 2^63 so it fits a Postgres BIGINT;
   - builds the unsigned `create_auction` transaction, including `metadata_hash` = the snapshot's SHA-256;
   - returns the transaction plus the expected Auction PDA.

   For a sealed primary listing, the build also prepends the mint (`createV1`) to the same transaction if it fits. If it doesn't fit, the Mint reservation carries `sealed` from the moment of reservation, so the item is never public between the two transactions.
3. The client signs and sends with the Sigma wallet.
4. **`POST /api/auctions/[id]/list { signature }`, rewritten.** The memo verification is deleted. The route verifies all of the following:
   - the transaction is confirmed and succeeded;
   - it contains `create_auction` for the program id;
   - the Auction PDA exists, with `seller` = one of the user's wallets, and `asset`, `collection`, `nonce` and prices equal to the DRAFT;
   - **`metadata_hash` equals the frozen snapshot's hash.**

   It then writes `auctionPda`, `escrowTxSig`, `endsAt` from the chain's `end_ts`, `hardEndsAt` and `royaltyBpsSnapshot`, and flips the row to LIVE. This route is the only writer of the verified asset and collection link.
   - If the hash mismatches, the row is **not** made LIVE. Because the transaction was built server-side this should not happen; if it does, the seller can still `cancel` (no bids yet).
   - The route is idempotent on `escrowTxSig`.

## 4. Auction UI

### 4.1 Cards, detail and countdown

- **Display.**
  - USD first, with SOL secondary.
  - Escrow rows get an "Escrowed on-chain" mark.
  - The "no escrow" copy is shown only for non-escrow rows: `AuctionDetailView.tsx:~471`, `BidModal.tsx:~528`, `CreateAuctionModal.tsx:~682/813`.
- **Sealed items** show a mystery tile with the collection's name and "Revealed to the winner when the auction settles", never the item's art or traits. Reuse the violet mystery tone `LootBoxCard` already uses.
- **The countdown** reads the chain's `end_ts`, because anti-snipe moves it. It shows the hard end ("can extend until …"). The server clock is never the authority.

### 4.2 Bid (`BidModal`)

- The client builds `bid(amount)` from fresh PDA state. A new `POST /api/auctions/[id]/bid/build` builds it server-side, mainly so the previous top bidder's Credit PDA is named correctly.
  - Floor: the start price if there are no bids, otherwise `top_bid + min_increment`. This mirrors `next_min_bid`.
- Errors are mapped to plain copy:
  - `BidTooLow`: someone outbid you; here is the new minimum.
  - `AlreadyTopBidder`
  - `AuctionEnded`
  - `SellerCannotBid`
- After confirmation, `POST /api/auctions/[id]/bid { signature }` mirrors the bid. It verifies the transaction and reads the PDA; the database's compare-and-set check becomes a guard only.
- Realtime keeps using `useAuctionChannel`.

### 4.3 After the end

- **Settle button** for anyone, shown when `now ≥ end_ts` and the row is unsettled. Settlement is permissionless, so a stalled crank never strands an auction.
  - If `settleAttempts > 0`: "Settlement pending — retrying automatically."
  - If it has been alerted: show the disclosed residual from §8a B, worded plainly.
- **Refund button** (`refund_unsold`) when the reserve was not met, for the losing top bidder or anyone.
- **Cancel** for the seller while `bid_count == 0`. It is hidden once a bid lands.
- **The claim action is removed for escrow rows.** Delivery happens inside `settle`; there is nothing to claim.

### 4.4 Balance and withdraw

- Outbid bids, refunds and seller proceeds all land in the wallet's on-chain Credit (a pull ledger).
- An "Auction balance: $X (Y SOL) — Withdraw" line appears in the σ holdings drawer and on the detail page for anyone with a non-zero Credit. It is read live from the Credit PDA, with no table.
- `withdraw` must be signed by the owner, so the crank cannot do it for them.
- **New `POST /api/auctions/withdraw/build`.**

### 4.5 Won list

`getAuctions.ts:134` reads `status: "ENDED"` only. It becomes `status IN (ENDED, SETTLED)`. The audit of every ENDED reader (§5 P0) has three readers:
- `getAuctions.ts:134`
- `claim/route.ts:35` (claim is ESCROW-irrelevant after §4.3; the DIAMONDS path keeps ENDED)
- AuctionsView's won strip

## 5. The reveal-hash serving route

### 5.1 Freezing (at `list/build`)

1. Build the item's **final** JSON: the full traits, the rendered image and `seller_fee_basis_points`. This is what `items/[index]/metadata.json` serves once revealed.
2. **Pin the image too** (decision D5). The JSON's `image` is a URL, so a hash of the JSON commits to the URL, not to the picture. Recommendation:
   - copy the rendered image to a content-addressed key (its own SHA-256 in the path);
   - point `image` there;
   - record `properties.image_sha256` in the JSON.

   Then the hash commits to the picture as well.
3. Serialize **once**, deterministically: sorted keys, no whitespace, UTF-8. Store those **exact bytes** as TEXT, not JSONB, because JSONB re-orders keys and normalizes numbers and would break the hash.
4. `sha256(bytes)` gives the hex stored in the snapshot and the 32 bytes passed to `create_auction`.
5. A snapshot is written once per `(collectionId, itemIndex)` and never rewritten. Every later auction of the same item reuses it, so the hash committed on chain never changes for that item.

### 5.2 Serving (`GET /api/collections/[id]/items/[index]/metadata.json`)

- **A snapshot exists and the item is sealed** (a sealed primary listing whose auction has not settled):
  - serve the existing placeholder JSON (`cache-control: no-store`);
  - **never** serve the snapshot to anyone, the seller included. The creator exemption in `reveal.ts` applies only in the app, never on this public uri, and it already does not apply here (`revealScope(c, null)`).
- **A snapshot exists and the item is unsealed:**
  1. recompute `sha256(snapshot.json)`;
  2. compare it with `snapshot.sha256`;
  3. if the item has ever been in an escrow auction, also compare it with that auction's `metadataHash`, which mirrors the on-chain value;
  4. if everything matches, serve the bytes **verbatim** (`content-type: application/json`, header `x-sigma-metadata-sha256`, short public cache).
  - **Any mismatch:** serve nothing (409, `no-store`) and raise the auction alert. That is the founder's rule: "serves only matching JSON."
- **No snapshot** (never auctioned): unchanged. Today's dynamic JSON is gated by `reveal.ts`.
- **Unsealing:** the reconciler sets `revealedAt` when the `AuctionSettled` event for that auction is recorded, in the sold branch and in the reserve-not-met branch alike. "Reveal at settlement" covers both outcomes: the item leaves escrow either way.

### 5.3 The app-side rule

`revealScope()` (`reveal.ts`) gains one subtraction: indexes with a snapshot that is `sealed AND revealedAt IS NULL` are hidden even below the `minted` counter. One rule, so every reader inherits it:
- `generate`
- `getMarketItems` / `getMarketItem`
- Explore
- Traits mosaics
- the NFT modal

`traitCounts` stays ungated: counts never name an index.

## 6. Settlement crank, reconciler, alert

### 6.1 Crank

The existing `/api/auctions/cron/close` keeps its every-minute slot. For rows where `settlementMode = 'ESCROW_V1' AND status = 'LIVE' AND endsAt <= now()`, it:
- re-reads `end_ts` from the PDA (anti-snipe may have moved it) and skips the row if it has not passed;
- sends `settle` signed by the crank key, **outside** any `prisma.$transaction`;
- records `settleTxSig` idempotently;
- on failure, increments `settleAttempts` and stores `lastSettleError`.

It retries on every run forever (decision 7, §8a B). On the Nth failure it raises the alert once and stamps `settleAlertedAt`.

Who pays the fee is margin-driven and set in env, never in the contract. The crank either settles proactively or leaves it to the user's Settle button.

### 6.2 Reconciler

- **Chain is truth.** `settle` closes the PDA, so outcomes come from events in transaction logs: `AuctionCreated`, `BidPlaced`, `AuctionSettled`, `UnsoldBidRefunded`, `AuctionCancelled` and `CreditWithdrawn`.
- For each LIVE or recently ended escrow row, it pages `getSignaturesForAddress(auctionPda)`, decodes the events, and upserts `AuctionChainEvent` on `(signature, eventIndex)`. It then projects them onto `Auction`: status SETTLED or CANCELED, `winnerWallet`, `winnerUserId` when the wallet maps to a user, `winningBid`, `feeRoyaltyAmount`, `sellerProceeds`, `deliveredAt` and `finality`.
- **Off-app bids are real.** The program is permissionless, so anyone can bid without the app.
  - Those bids are recorded in `AuctionChainEvent` and shown in bid history from there.
  - `AuctionBid.bidderUserId` is NOT NULL, so off-app bidders get no `AuctionBid` row. **No existing column is altered.**
  - Bid history reads events, and `AuctionBid` remains the app's own record.
- **Finality.** Rows are written at `confirmed` and flipped to `finalized` on a later pass.
- **Truncated logs.** If logs are truncated (`settle` performs an mpl-core CPI that logs too), the projection falls back to the transaction's balance changes and the asset's new owner. It marks the event `payload.source = 'balances'`.

### 6.3 The alert (decision D6)

There is no ops alert channel in the repo today; I found no webhook or alert helper. Something must exist before a permanently blocked settle can raise the alert decision 7 promises.

## 7. Deletions (decision 10)

- `bid/route.ts`: the SOL branch for NFT auctions.
- `list/route.ts`: `verifyListMemo` and the memo path. The route is rewritten (§3.4).
- `listTx.ts`: deleted entirely. `CreateAuctionModal.tsx:44` and `:353` stop importing it.
- UI: the SOL-memo copy goes.
- **`bidTx.ts` cannot simply be deleted** (decision D4). It also carries SOL bids for platform LOOT_BOX auctions (`auctions/route.ts:93` allows SOL loot boxes; §4 of the scope keeps them non-binding, F021). Either keep it scoped to loot boxes, or make loot boxes DIAMONDS-only and delete it.
- The DB holds zero `Auction` rows (checked 2026-11-14), so no data is touched. Enum values stay.

## 8. DIAMONDS path (scope §4, unchanged)

Only for new rows with `settlementMode = 'DIAMONDS_V2'`:
- 100 bps out of the price, burned (decision 9, §8b).
- `deliveredAt` is written on real delivery.
- A lapse sweep refunds the winner. It is scoped strictly to `settlementMode = 'DIAMONDS_V2' AND deliveredAt IS NULL AND refundedAt IS NULL`.

The scope's §3 column list omitted `refundedAt`, which that predicate needs. It is added in §9.

## 9. Database additions — proposed SQL (NOT applied)

Additive only:
- new tables, new nullable columns, new indexes;
- nothing dropped, truncated, deleted or rewritten, and no existing column altered;
- every statement is `IF NOT EXISTS`;
- shown one statement at a time before it runs, never via `prisma db push`.

The Prisma models land in the change right after the apply, as with `2026-11-13-evm-trade.sql`. Timestamps are `TIMESTAMP(3)` to match Prisma's `DateTime` (no column in this schema is `timestamptz`). The scope doc's `TIMESTAMPTZ` is corrected here.

### 9.1 `Auction`: new columns on an existing table (zero rows today)

```sql
-- S1: settlement metadata (all nullable except the two with defaults)
ALTER TABLE "Auction"
  ADD COLUMN IF NOT EXISTS "settlementMode"     TEXT CHECK ("settlementMode" IN ('ESCROW_V1', 'DIAMONDS_V2')),
  ADD COLUMN IF NOT EXISTS "chain"              TEXT,             -- 'SOLANA' in v1
  ADD COLUMN IF NOT EXISTS "auctionPda"         TEXT,             -- NOT unique: re-auctions get a new nonce
  ADD COLUMN IF NOT EXISTS "nonce"              BIGINT,           -- app picks < 2^63
  ADD COLUMN IF NOT EXISTS "collectionId"       TEXT,
  ADD COLUMN IF NOT EXISTS "itemIndex"          INTEGER,
  ADD COLUMN IF NOT EXISTS "sealed"             BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "metadataHash"       TEXT CHECK ("metadataHash" ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS "royaltyBpsSnapshot" INTEGER,
  ADD COLUMN IF NOT EXISTS "hardEndsAt"         TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "escrowTxSig"        TEXT,
  ADD COLUMN IF NOT EXISTS "settleTxSig"        TEXT,
  ADD COLUMN IF NOT EXISTS "winnerWallet"       TEXT,             -- winner may not be a Sigma user
  ADD COLUMN IF NOT EXISTS "feeRoyaltyAmount"   BIGINT,
  ADD COLUMN IF NOT EXISTS "sellerProceeds"     BIGINT,
  ADD COLUMN IF NOT EXISTS "deliveredAt"        TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "refundedAt"         TIMESTAMP(3),     -- DIAMONDS_V2 lapse sweep (§8)
  ADD COLUMN IF NOT EXISTS "finality"           TEXT CHECK ("finality" IN ('confirmed', 'finalized')),
  ADD COLUMN IF NOT EXISTS "settleAttempts"     INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastSettleError"    TEXT,
  ADD COLUMN IF NOT EXISTS "settleAlertedAt"    TIMESTAMP(3);

-- S2–S6: indexes
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_escrowTxSig_key" ON "Auction" ("escrowTxSig");
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_settleTxSig_key" ON "Auction" ("settleTxSig");
CREATE INDEX IF NOT EXISTS "Auction_auctionPda_idx" ON "Auction" ("auctionPda");
CREATE INDEX IF NOT EXISTS "Auction_collectionId_itemIndex_idx" ON "Auction" ("collectionId", "itemIndex");
CREATE INDEX IF NOT EXISTS "Auction_settlementMode_status_endsAt_idx" ON "Auction" ("settlementMode", "status", "endsAt");

-- S7 (optional): the FK behind Prisma's Auction.collection relation. Prisma
-- queries work without it; it adds integrity. SET NULL so a collection
-- deletion never cascades into auction history.
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_collectionId_fkey"
  FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

Notes on S1 and S7:
- One deliberate deviation from the scope's §3 list: **`quoteMint` is dropped.** Decision 1 made the quote the chain's native token, a compiled constant, so `chain` carries it.
- The S7 constraint has no `IF NOT EXISTS` form in Postgres. Run it once, guarded by a `pg_constraint` lookup.

### 9.2 `AuctionBid`: two columns

```sql
-- S8
ALTER TABLE "AuctionBid"
  ADD COLUMN IF NOT EXISTS "slot"     BIGINT,
  ADD COLUMN IF NOT EXISTS "finality" TEXT CHECK ("finality" IN ('confirmed', 'finalized'));
```

### 9.3 New table `AuctionChainEvent`: the reconciler's ledger

```sql
-- S9
CREATE TABLE IF NOT EXISTS "AuctionChainEvent" (
  "id"         TEXT PRIMARY KEY,
  "signature"  TEXT NOT NULL,
  -- position of the event within the transaction's logs (an instruction index
  -- is not enough: one tx could carry several auction instructions)
  "eventIndex" INTEGER NOT NULL,
  "programId"  TEXT NOT NULL,
  "auctionPda" TEXT,                    -- null for CreditWithdrawn / ConfigUpdated
  "auctionId"  TEXT REFERENCES "Auction"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "kind"       TEXT NOT NULL CHECK ("kind" IN (
                 'AuctionCreated', 'BidPlaced', 'AuctionSettled', 'UnsoldBidRefunded',
                 'AuctionCancelled', 'CreditWithdrawn', 'ConfigUpdated')),
  "wallet"     TEXT,                    -- the actor: seller / bidder / owner
  "amount"     BIGINT,                  -- lamports, when the event carries one
  "slot"       BIGINT NOT NULL,
  "blockTime"  TIMESTAMP(3),
  "finality"   TEXT NOT NULL DEFAULT 'confirmed' CHECK ("finality" IN ('confirmed', 'finalized')),
  "payload"    JSONB NOT NULL,          -- the decoded event, plus "source": 'logs' | 'balances'
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- S10–S12
CREATE UNIQUE INDEX IF NOT EXISTS "AuctionChainEvent_signature_eventIndex_key" ON "AuctionChainEvent" ("signature", "eventIndex");
CREATE INDEX IF NOT EXISTS "AuctionChainEvent_auctionPda_slot_idx" ON "AuctionChainEvent" ("auctionPda", "slot");
CREATE INDEX IF NOT EXISTS "AuctionChainEvent_wallet_slot_idx" ON "AuctionChainEvent" ("wallet", "slot");
```

### 9.4 New table `ItemMetadataSnapshot`: the frozen JSON behind the hash

```sql
-- S13
CREATE TABLE IF NOT EXISTS "ItemMetadataSnapshot" (
  "id"           TEXT PRIMARY KEY,
  "collectionId" TEXT NOT NULL REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "itemIndex"    INTEGER NOT NULL CHECK ("itemIndex" >= 0),
  -- the EXACT bytes served — TEXT, never JSONB (JSONB reorders keys and breaks the hash)
  "json"         TEXT NOT NULL,
  "sha256"       TEXT NOT NULL CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  "imageSha256"  TEXT CHECK ("imageSha256" ~ '^[0-9a-f]{64}$'),
  -- sealed primary listing: hidden everywhere until revealedAt is set at settlement
  "sealed"       BOOLEAN NOT NULL DEFAULT false,
  "revealedAt"   TIMESTAMP(3),
  "frozenAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- S14
CREATE UNIQUE INDEX IF NOT EXISTS "ItemMetadataSnapshot_collectionId_itemIndex_key"
  ON "ItemMetadataSnapshot" ("collectionId", "itemIndex");
```

The snapshot's `CASCADE` matches `Mint`'s. If a collection is deleted, its uri already 404s.

### 9.5 Not in the database

- Credit balances are read live from the Credit PDA.
- The program config (min duration, anti-snipe, pause) is read live from `AuctionConfig`.
- Secrets and env values (`AUCTION_CRANK_SECRET_KEY`, the crank fee policy) are founder steps, not SQL.

## 10. Gates

- **New `scripts/verify-auction-invariants.ts`**, added to `verify:all` and the CI ts-gates job. It pins:
  - the program's fee constant, the royalty program's `SIGMA_TRADE_FEE_BPS` and the TS mirror, all equal to 100;
  - the TS `saleSplit` against the Rust `sale_split` vectors;
  - that no file under `src/` imports `listTx`, or (if D4 = delete) `bidTx`;
  - that the metadata route serves snapshot bytes only after the hash check;
  - that `revealScope` subtracts sealed snapshots.
- `verify-launchpad-id-parity` gains the auction id (`Anchor.toml` = `declare_id!` = the `src/` constant).
- The IDL-reading gates (`verify:caller-accounts`, `verify:client-ordinals`) gain the auction IDL deliberately, never by a casual `--record`.
- The NFT fee stays **out of `FEE_TIERS`** (scope §7), and CLAUDE.md gets the new gate named next to §4c.

## 11. Decisions needed from the founder

| # | Decision | Recommendation |
|---|---|---|
| D1 | Sealed reveal applies to **primary** listings only (creator mints into the auction); secondary re-listings of already-public items are shown but still hash-frozen | Yes: un-revealing a public item hides nothing |
| D2 | Where ImmutableMetadata goes | The collection, at creation; existing collections are not back-filled and cannot be auctioned |
| D3 | Funding a bid under the display fiction: v1 bids from the wallet's SOL balance with a clear "you need X SOL" message, or block on the USDC→SOL swap leg | Ship v1 on SOL balance; the swap leg follows with the funding work |
| D4 | SOL loot-box bids still use the memo (`bidTx.ts`) | Make loot boxes DIAMONDS-only and delete the memo path entirely |
| D5 | Pin the image too: copy it to a content-addressed key and put `image_sha256` in the JSON | Yes: otherwise the hash commits to a URL, not a picture |
| D6 | Where the "settle permanently blocked" alert goes (no channel exists today) | Founder's pick: a webhook URL in env |
| D7 | Founder steps before any of this is live: `NEXT_PUBLIC_APP_URL` on sigma-beta (§1.1); the crank key (§1.3); the config-authority key, with the treasury = launchpad `platform_treasury` (§1.2); the SQL in §9; the devnet deploy | All held until sign-off |

## 12. Order of work

1. **PR A — no schema, no chain.**
   - Delete the memo NFT path (and `bidTx.ts` if D4 = delete).
   - Audit the ENDED readers.
   - Make the "no escrow" copy conditional.
   - Add the canonical-origin refusal.

   Mergeable before anything else is signed off.
2. **SQL §9, on the founder's go, one statement at a time.** Then **PR B — models + reveal**:
   - the Prisma models;
   - `ItemMetadataSnapshot` freezing and serving;
   - the `revealScope` subtraction;
   - ImmutableMetadata in `buildCreateCollectionTx`;
   - the confirm-route check;
   - `verify-auction-invariants` (first half).
3. **Devnet deploy, on the founder's go:** `initialize_config` with the dedicated config key and the launchpad treasury. Then **PR C — escrow flow**:
   - eligibility, build/verify routes for list, bid, settle, refund, cancel and withdraw;
   - the crank and the reconciler;
   - the UI in §4;
   - the rest of the gate.
4. **One end-to-end auction on beta (devnet):** mint a sealed item, list it, bid from two wallets, outbid, anti-snipe, settle, check the reveal hash, withdraw both credits.
