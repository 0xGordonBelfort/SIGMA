# Auction settlement — scope, 2026-11-14

Checked against the working tree at cd12a94a. That is one comment-only commit past 5841d7b3 and only touches SigmaPool.sol. This is read-only scoping: nothing here has been applied.

## 1. What exists today

- **Schema.** `prisma/schema.prisma:3753-3844`. `AuctionStatus` defines DRAFT, LIVE, ENDED, SETTLED and CANCELED, but only the first three are ever written. `Auction` has `assetId` (line 3804, never written; documented as a cNFT asset id) and the winner and claim columns. It has no escrow, PDA, fee, royalty, payout-signature, `collectionId` or `itemIndex` columns. `AuctionBid` holds `amount`, `bidderWallet`, a `txSig` memo (unique) and `outbid`.
- **Create.** `src/app/api/auctions/route.ts:55-60` no longer accepts a client `assetId`. Lines 120-129 refuse NFT auctions priced in DIAMONDS unless the seller is an admin.
- **List.** `[id]/list/route.ts:23-54` verifies a seller-signed SPL memo only. It never checks that the seller owns the asset.
- **Bid.**
  - SOL bids are a memo only; no lamports move (`[id]/bid/route.ts:58-105`, `src/lib/auctions/bidTx.ts:1-8`).
  - DIAMONDS bids debit `greenDiamonds` and refund the previous top bidder in the same database transaction (`:205-227`, using `Number()` on BigInt).
  - Anti-snipe resets the end to now + 2 minutes using the server clock, with no cap on extensions (`:36`, `:193-199`).
- **Claim.** `[id]/claim/route.ts:35-46` accepts only status ENDED and the winner, and only stamps `claimedAt`. Nothing is delivered.
- **Cron.**
  - Schedule and auth: `/api/auctions/cron/close` runs every minute (`vercel.json:35-38`) with a 60-second `maxDuration`. It already uses `isCronAuthorized` (timingSafeEqual), so audit F145 is fixed.
  - Settlement: `src/lib/auctions/settle.ts` settles each auction in its own interactive `prisma.$transaction` (line 50), up to 200 per run (`BATCH`). It flips LIVE to ENDED.
  - DIAMONDS payouts: the seller gets 100%, with no fee and no royalty (`:93-100`). The top bidder is refunded when the reserve is not met.
  - SOL: nothing moves.
  - Pre-gate DIAMONDS rows are settled unchanged on purpose (`:15-23`).
  - SETTLED is never written, and there is no path for a lapsed claim.
- **Readers assume ENDED.** `getAuctions.ts:134` builds the "won" list from ENDED rows only, and the claim route accepts only ENDED (`claim/route.ts:35`). `getAuctions.ts:88` already hardcodes `verified: false`.
- **Amount conversion.** `clientUnits.ts:7-13` treats every non-SOL currency as whole units. A USDC currency added to the enum would be mispriced by 10^6.
- **On-chain: no auction logic exists.**
  - `programs/sigma-nft-royalty`:
    - Trade fee is 100 bps and the creator cap is 500 bps (`lib.rs:141`, `:145`). `total_bps = 100 + royalty_bps`.
    - `split` is permissionless and divides lamports only (`:186-223`). `claim` is pull-based (`:226-268`), and `split_amount` is public (`:390`).
    - `initialize` is permissionless (`:156-170`, `:296-314`). Both `collection` and `treasury` are UncheckedAccounts chosen by the caller.
  - Sigma collections (`src/lib/solana/nftCore.ts:336-362`) are mpl-core. The creator is the update authority. The Royalties plugin has the RoyaltyConfig PDA as sole creator at 100%, at `100 + r` bps, with ruleSet None. There is an optional `UpdateDelegate` that names Sigma's mint key.
  - Treasury checks: `verifyCollectionRoyaltyWiring` (`nftCore.ts:646`) does not check the treasury. `collections/[id]/confirm/route.ts:182` does, but only off-chain.
  - `diamonds-settlement` handles Bubblegum cNFTs at a fixed 10% fee, pays no royalty and does not escrow funds. Its init is gated to the upgrade authority, its config authority can be rotated, and pausing leaves cancel open.
  - No program under `programs/` depends on mpl-core.
  - EVM: there is no marketplace contract. The EVM mint path is PR 60, still unmerged.
- **Gaps and audit findings.**
  - Gaps in `src/lib/marketplace/gaps.ts`: `GAP_ROYALTY` (170), `GAP_NFT_SETTLEMENT` (374), `GAP_AUCTION_COLLECTION_LINK` (486, needs `collectionId` and `itemIndex`), `GAP_NFT_FEE_MODEL` (530, says the fee belongs in `fees.ts`), `GAP_ITEM_MINT_LINK` (200).
  - Audit (`src/app/audit/findings.ts`):

    | Finding | Line | Status | Disposition |
    |---|---|---|---|
    | F007 | 335 | open | needs-infra |
    | F021 (non-binding SOL bids) | 532 | open | deferred-feature |
    | F206 | 3146 | closed | closed-no-defect |
    | F145 | 2279 | fixed | fixed |

## 2. What "settled" must mean

1. The winner receives the asset, or provably gets their full bid back.
2. The seller receives the price minus Sigma's fee minus the creator royalty, computed exactly with no double charge.
3. Every outbid or losing bidder can always recover their funds. No third party can block that: not a frozen account, not an empty wallet, not a stalled cron.
4. No step needs trust in Sigma or the seller. Neither can redirect, freeze or pick the outcome of a live auction.
5. The database is a projection of chain state. It is never the source of truth for money.

## 3. Recommended design

**New Anchor program `programs/sigma-nft-auction`, scoped to SOL and mpl-core in v1.** No changes to `diamonds-settlement`, `sigma-nft-royalty`, the launchpad, the DEX, Gold, marketing or zerocap.

**Accounts**

- **`AuctionConfig` PDA `["config"]`.**
  - Fields: `config_authority`, a key separate from the upgrade authority; `treasury`, which only the config authority can set; and `paused_new`, which gates `create_auction` only.
  - The quote mint is a compiled constant: native SOL in v1, USDC later. There is no settable allow-list.
  - Hard bounds are compiled constants: duration 3,600 s to 30 days (matching `route.ts:53`), anti-snipe 120 s, a hard cap on extensions, and `MIN_BID_LAMPORTS` at or above the rent-exempt minimum (about 890,880 lamports).
  - There are no gas, tip or fee-payer fields.
- **`Auction` PDA `["auction", asset, nonce]`.** The nonce lets an asset be re-auctioned without its PDA address colliding.
  - Fields: seller, asset, collection, royalty_config, start, min_increment, reserve, end_ts, hard_end_ts, top_bidder, top_bid, bid_count, `royalty_bps` snapshot, state, bump.
  - The bid lamports sit in this PDA above its rent.
- **`Credit` PDA `["credit", owner]`.** A global pull ledger per wallet, not per auction, so a bidder who never withdraws cannot block a later auction of the same asset.

**Instructions**

1. **`create_auction`.** The seller signs. It requires all of the following:
   - The asset's update authority is `Collection(c)`.
   - `RoyaltyConfig[c]` exists, is owned by the royalty program, and has `RoyaltyConfig.treasury == AuctionConfig.treasury`.
   - The collection's Royalties plugin has creators exactly equal to [that PDA at 100%], basisPoints equal to `total_bps`, and ruleSet None.
   - No `Permanent{Transfer,Freeze,Burn}Delegate`, Oracle, LifecycleHook or other external plugin on the asset or the collection.
   - `start >= MIN_BID_LAMPORTS`.

   Then a mpl-core `TransferV1` CPI moves the asset into the Auction PDA. The treasury check matters because RoyaltyConfig existence alone proves nothing: initialize is permissionless.
2. **`bid(amount)`.** The full amount is deposited. The previous top bid is credited to the previous bidder's `Credit` ledger, never pushed. Anti-snipe sets `end_ts = min(now + 120, hard_end_ts)`. Pause never blocks bidding.
3. **`withdraw`.** A wallet pulls its `Credit` balance.
4. **`settle`.** Permissionless once `now >= end_ts`.
   - Sold:
     - `fee_royalty = floor(top_bid × (100 + r) / 10000)`. Send it as lamports to the RoyaltyConfig PDA; the existing `split` and `claim` divide it later.
     - The remainder is credited to the seller's `Credit` ledger.
     - `TransferV1` moves the asset to the winner.
   - No sale: the asset goes back to the seller and the top bid is credited to the bidder.
   - Settle emits events.
5. **`cancel`.** Seller only, and only while `bid_count == 0`.
6. **`abort_undeliverable`.** Permissionless after `end_ts + GRACE`, if the auction is still unsettled. It credits the top bid back to the bidder and marks the auction Aborted. The asset stays in the PDA, and the seller can retry a return.

   This is the escape hatch for the case where `TransferV1` is vetoed. The collection authority, or Sigma's own `UpdateDelegate` mint key, can add plugins mid-auction. Payment and delivery happen together in one transaction, and a failed CPI cannot be caught, so without this instruction the funds would be stranded.

No instruction gives the config authority access to escrowed assets or funds. Error codes live in the new crate, so the launchpad (6062-6102) and DEX (6026-6028) error rosters are untouched.

**Off-chain**

- `[id]/list` builds `create_auction` and verifies the confirmed transaction plus the PDA. It is the only writer of `assetId` and `collectionId`.
- `[id]/bid` builds the bid and mirrors the PDA state. The database CAS check becomes a guard only.
- `[id]/claim` becomes a settle-transaction builder that anyone may call.
- A new `[id]/withdraw` route builds the ledger withdrawal.
- The cron keeps its slot.
  - For escrow rows, it sends `settle` **outside** any database transaction, then records the result idempotently by signature.
  - A reconciler reads PDAs and events. Settle closes the PDA, so outcomes come from events and transaction logs, not from account reads.
  - Database rows are written at `confirmed` and flagged when `finalized`.
  - Who pays the crank's fees is a runtime environment or database setting (margin-driven). The crank keypair is a **new secret**, which is a founder step.
- Every reader of ENDED (`getAuctions.ts:134`, `claim/route.ts:35`, the AuctionsView "won" logic) must be audited before SETTLED is ever written.
- Proposed additive SQL. Shown here only: not applied, never `db push`.
  - **`Auction` (all nullable unless stated):**
    - `settlementMode TEXT NOT NULL DEFAULT 'MEMO_V1'`
    - `chain TEXT`
    - `auctionPda TEXT`: a plain index, **not unique**
    - `nonce BIGINT`
    - `collectionId TEXT` plus an index and the reciprocal relation
    - `itemIndex INT`
    - `quoteMint TEXT`
    - `royaltyBpsSnapshot INT`
    - `hardEndsAt TIMESTAMPTZ`
    - `escrowTxSig TEXT UNIQUE`, `settleTxSig TEXT UNIQUE`
    - `feeRoyaltyAmount BIGINT`, `sellerProceeds BIGINT`
    - `deliveredAt TIMESTAMPTZ`, `finality TEXT`
  - **`AuctionBid`:** `slot BIGINT`, `finality TEXT`.
  - **New table `AuctionChainEvent`:** `(signature, ixIndex)` unique, plus `kind`, `slot`, `payload` (JSONB).

## 4. DIAMONDS path changes

- DIAMONDS stays custodial and off-chain. NFT auctions priced in DIAMONDS stay admin-only (`route.ts:120-129`). Points cannot be escrowed on-chain.
- Pre-gate rows keep settling unchanged, as `settle.ts:15-23` intends.
- For new rows only, marked `settlementMode = 'DIAMONDS_V2'`:
  - Deduct a DIAMONDS sale fee.
  - Write `deliveredAt` when the platform actually delivers: a loot-box reveal or a cNFT transfer. A `claimedAt` stamp is not delivery.
  - Add a lapse sweep, scoped strictly to `settlementMode = 'DIAMONDS_V2' AND deliveredAt IS NULL AND refundedAt IS NULL`. A broader predicate would refund legacy rows whose seller was already paid, minting diamonds.
- F206 is recorded as closed-no-defect. Reopening it is optional, not required.
- LOOT_BOX auctions have no asset to escrow and stay on this path, including those priced in SOL. That means their SOL bids stay non-binding (F021) until the founder decides otherwise.

## 5. Phases

- **P0, no chain work.** Founder decisions (section 8). Stop creating new SOL memo NFT auctions; live rows finish under today's honest copy. Audit the ENDED readers. Show the founder the proposed SQL.
- **P1, localnet program.**
  - Build: SOL, mpl-core, the create-time checks above, pull credits, `abort_undeliverable`, the nonce seeds.
  - Specs:
    - an empty-wallet outbid bidder
    - a bid below the rent minimum (refused)
    - a self-treasury RoyaltyConfig (refused)
    - a foreign collection (refused)
    - Permanent and Oracle plugins (refused)
    - a plugin added mid-auction (abort path)
    - anti-snipe up to the hard end
    - reserve not met
    - cancel after a bid (refused)
    - re-auction of the same asset
    - fee and royalty exactness for r from 0 to 500
  - Wire the specs into an existing localnet gate. Do not add a third, unchecked gate.
- **P2, devnet.** Deploy with the config authority separate from the upgrade authority. `git add -f` the IDL and `.so`. Extend the IDL-parity and fingerprint lockfiles deliberately; never `--record` them casually. Run one end-to-end auction on an asset minted through the existing mint path.
- **P3, backend and UI.**
  - Backend: routes, crank, reconciler, events table, a new `verify-auction-invariants` gate (`FEE_BPS == SIGMA_TRADE_FEE_BPS == 100`).
  - UI: flip the "no escrow" copy for escrow rows only (`AuctionDetailView.tsx:~471`, `BidModal.tsx:~528`, `CreateAuctionModal.tsx:~682/813`), and add an asset picker (there is none today).
- **P4, external audit, then a mainnet deploy run by the founder.**
- **Later.**
  - USDC quote: needs a USDC fee leg and a `clientUnits` fix.
  - Buy-now listings reusing the same custody, which would unblock `marketplace/collections/[key]/buy`.
  - A Robinhood `SigmaNFTAuction.sol` after PR 60, using `block.timestamp` only (`SigmaPool.sol:324-330`) and pull refunds.
  - Non-Sigma collections under an aggregated fee tier.

## 6. Risks and how the design survives them

- **Seller moves or burns the NFT mid-auction.** The asset is in program custody from create time.
- **Winner walks away.** The full bid is escrowed at bid time.
- **Refund griefing.** An empty wallet, below-rent credits or frozen accounts cannot block anything: all refunds and payouts go to pull credits, and bids have a minimum at or above the rent-exempt amount.
- **Delivery vetoed by a plugin added later.** `abort_undeliverable` returns the funds. Residual: the asset may stay stuck in the PDA.
- **RoyaltyConfig squatting or fee evasion.** On-chain treasury equality plus a check of the Royalties plugin's shape.
- **Admin picks the winner by pausing.** Pause gates creation only.
- **Cron outage.** Settle and abort are permissionless, and the UI gets a settle button.
- **Database and chain drift.** Events are indexed by signature, the reconciler runs, chain sends happen outside the database transaction, and finality is tracked.
- **Metadata or attributes edited mid-auction** by the creator or Sigma's delegate. **Unsolved in v1.** A name/uri hash cannot see changes to off-chain JSON, and a dispute state gives the seller a free option to cancel with bids. This is disclosed as a founder decision.
- **Shill bidding.** It cannot be prevented on-chain; the reserve and the fee only bound it. Real sales will feed price history, so leaderboard and diamonds credit from self-dealing needs an off-chain rule.
- **Double rounding.** Splitting the fee and royalty a second time can leave Sigma's 1% a lamport short. Pin this in tests; do not "fix" it with a different ratio.
- **One key is both upgrade and config authority in practice.** The repo has no multisig today. Until one exists, the deploy wallet holds upgrade power over escrow. This is disclosed, not solved.
- **Unknowns.**
  - mpl-core Rust crate compatibility with Anchor 0.31.1.
  - Transaction size if a swap leg is bundled with the bid.
  - USD display drift of a reserve fixed in lamports.

## 7. Interactions with other contracts

- **Fee split, Gold, marketing, Bagwork, Big Red.** These are mechanics for Token-2022 mints and pools, so mpl-core sales never reach `SplitMissing`. NFT royalties must not reuse the "creator leg" vocabulary. Recommendation: no Big Red on NFT royalties; a basic collection has no pool.
- **verify-fee-invariants.**
  - Keep the NFT fee **out of `FEE_TIERS`**: the gate iterates every tier (lines ~136, 173-188, ~1110 and the §4c `splitCutsForTier` check).
  - The badge vocabulary is pinned exactly as `split | bigRed | zeroCap` (line 1999). Leave it alone. CLAUDE.md's `split | bigRed` is stale.
  - The "cashback" scan (around line 1407) covers the new crate automatically.
  - `GAP_NFT_FEE_MODEL`'s instruction to put the fee in `fees.ts` must be updated deliberately, and the new gate added to CLAUDE.md.
- **Royalty program.** It is used unchanged as the fee sink. Its permissionless initialize is why the auction program has to do its own treasury and plugin checks. Any USDC change to it needs an `extend` first: it was deployed with zero headroom, and a redeploy shifts its fingerprint.
- **`diamonds-settlement`.** Diamond cNFTs stay outside this program. Their 10% fee and the 1% NFT fee coexist, and nothing yet says which applies to an auctioned Diamond.
- **404 and hybrid collections.** They cannot be told apart on-chain if they are wired like Sigma collections. Excluding them is UI-only in v1 and is a founder decision.

## 8. Founder decisions needed

1. Quote asset for v1. [Native SOL shown as USD. It reuses the lamport split exactly. Bidders who are refunded would then hold SOL, which conflicts with the USDC rule; USDC follows in a later phase.]
2. Fee on an auction sale. [The existing 100 bps plus the creator royalty, taken out of the price. No extra marketplace fee.]
3. Collection scope. [Sigma collections only, checked on-chain by treasury equality and plugin shape.]
4. Who pays settle and crank fees, and whether the crank keypair secret may be added. [Margin-driven, set in env; the founder adds the secret.]
5. Holder of the config authority, and the upgrade-authority plan after audit. [A dedicated key now; a multisig or freeze before mainnet.]
6. Mid-auction metadata mutation. [Accept the v1 risk and disclose it. Revisit by requiring an immutable-metadata plugin later.]
7. Grace period for `abort_undeliverable`. [72 hours.]
8. Anti-snipe hard cap. [Hard end at the original end + 24 hours.]
9. DIAMONDS sale fee rate and destination, and whether a lapsed claim refunds the winner or forfeits to the seller. [100 bps burned as a sink; a lapse refunds the winner, on V2 rows only.]
10. Stop new SOL memo NFT auctions now. [Yes; live rows finish.]
11. Big Red on NFT royalties. [No.]

## 9. Out of scope

- Robinhood/EVM auctions, which wait for PR 60.
- Escrowing cNFTs or Diamonds.
- On-chain DIAMONDS.
- LOOT_BOX escrow.
- USDC in v1.
- Foreign mpl-core collections.
- Fixed-price listings.
- Any change to the royalty program, the fee split or `FEE_TIERS`.
- Any deploy, SQL, environment or secret change before the founder signs off.

Key paths:

- `/Users/maxgains/SIGMA/src/lib/auctions/settle.ts`
- `/Users/maxgains/SIGMA/src/app/api/auctions/`
- `/Users/maxgains/SIGMA/programs/sigma-nft-royalty/src/lib.rs`
- `/Users/maxgains/SIGMA/src/lib/solana/nftCore.ts`
- `/Users/maxgains/SIGMA/prisma/schema.prisma`
- `/Users/maxgains/SIGMA/src/lib/marketplace/gaps.ts`
- `/Users/maxgains/SIGMA/src/app/audit/findings.ts`
- `/Users/maxgains/SIGMA/scripts/verify-fee-invariants.ts`
