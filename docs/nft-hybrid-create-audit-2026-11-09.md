# NFT and Hybrid (404) creation flows — audit, 2026-11-09

> **Superseded in part the same day.** The Solana mint path was built after this audit: mpl-core collection + sigma-nft-royalty initialize, creator mint, `/api/collections/[id]/confirm` and `/mints`, `Collection.royaltyBps`, `Mint.itemIndex` — see `docs/nft-mint-path-2026-11-09.md`. Statements below about the missing mint path, the missing confirm route, the unpersisted royalty and the unreferenced royalty program describe the state **before** that build; the gaps (trait entry, whitelist, non-SOL pairs, EVM, hybrid) still stand.

Read-only audit of `main` at 74e8381f. Four readers (hybrid trait entry, whitelist, non-SOL pairs, plain-mint end to end) with every claim sent to an independent refuter; only confirmed claims appear below. The 404 "spec" is `SELL_RATE_LIMITER_SPEC.md` on the unmerged branch `spec/404-contract` (design only, revision 8, zero code).

## Headline

**No NFT has ever been minted through the app on any chain.** The console's NFT tab creates a database row. Upload, trait layers, deterministic generation and compositing are real server-side, but no collection deploy and no item mint instruction is built or signed anywhere, no `Mint` row is ever written, and the royalty program is invoked nowhere in `src/`. Every gap below sits on top of that.

## Gap 1 — trait entry during creation

**Hybrid tab.** No trait entry of any kind. `HybridFields` is a static two-card panel (fixed supply 1,000,000,000 and a "404 · blind auction" chip). The tab cannot submit; `submitState` is permanently disabled with "The 404 contract isn't deployed yet". The spec names the creator-set constants (N, royaltyBps 0–500, two auction reserves, MINT_DEADLINE, earliestReleaseAt) but defines no trait or metadata schema and no collection creation flow. The peg has no data model (no `Collection.peggedLaunchMint`, no `TokenLaunch.peggedCollectionId`).

**NFT tab.** Also no trait entry at creation. The "Single files / Generative layers" toggle is cosmetic: not sent, not persisted. Traits exist only post-creation and API-only: `PUT /api/collections/[id]/traits` (whole-document replace, 1–50 layers × 1–500 values, refused once generated) → `POST /generate` → `POST /render`. That PUT has **zero callers** in `src/`, `scripts/` or `tests/`. There is no upload route for layer PNGs (`TraitValue.imageUrl` must be an already-hosted URL). The "Single files" mode has no backend at all. No per-item metadata JSON is ever written (`GeneratedItem.metadataUrl` has no writer), so even a fully traited collection has nothing to hand an mpl-core `uri` or an ERC-721 `tokenURI`.

**Scope.**
- Generative path at creation, ~M: a LayerEditor component in console state; a `/api/upload/collection-layer` route (clone of avatar/banner → S3); `submitCollection` chains POST collection → PUT traits → POST generate → POST render. No schema change.
- Single-files path, ~M–L: new `POST /api/collections/[id]/items` writing `GeneratedItem` rows with per-item attributes, a multi-file upload, a nullable `Collection.artworkMode`.
- Metadata writer, ~M, blocks every mint path: per-item JSON (`attributes`, `seller_fee_basis_points`, `properties.creators`) to S3 filling `metadataUrl`; plus `Collection.royaltyBps` and `royaltyRecipient` (additive, DEFAULT needed).
- Hybrid tab, ~L and gated: reuse the same editor and pipeline (a 404 collection is a `Collection` row), but pointless before the peg columns, the spec constants in `HybridFields`, and a 404 program.

## Gap 2 — whitelist for NFT and hybrid mints

**Exists.** `WhitelistFields` (spots + curated handles) and `GrindScoring` render on the NFT and hybrid tabs, but `submitCollection` drops `wlSpots`, `wlCurated` and `hashtag`; `POST /api/collections` has no whitelist key and `Collection` has no whitelist columns. The console thus promises a grind whitelist it silently discards, while the `NftNotYet` card beside it says allowlists are not settable: two contradictory messages on one tab. `GrindedMint` / `/api/mint/grinded` is **not** a whitelist; it is the vanity-keypair pool for token launches.

A complete, production-shaped whitelist stack exists on the **token** launchpad and is the thing to reuse: handle→wallet resolve, frozen `LaunchWhitelistEntry` leaves, sha256 sorted-pair merkle (`src/lib/launchpad/merkleWhitelist.ts`) matching `sigma-launchpad`'s `verify_merkle`, `whitelist_root` on `create_launch`, `/api/launchpad/whitelist/{check,proof,resolve}`. It is hard-bound to `TokenLaunch.mint` (FK, routes query by launch mint, `check` reads a `Market` account). The marketing module has a second pattern: authority-written per-wallet PDA rows (`set_marketing_member`). The X hashtag grind leaderboard is real for marketing campaigns, keyed to `TokenLaunch`.

**Missing.** Any persistence, any enforcement, any on-chain allowlist primitive: `SigmaNFTCollection.sol` / `SigmaBasicNFT.sol` have only an immutable `maxPerWallet` cap, no merkle root, no voucher, no setter (deployed collections cannot be retrofitted); Solana has no creator-drop program. No spot-allocation mechanism turns "N spots, K curated, rest from the leaderboard" into a set; the leaderboard ranks only `MarketingCampaign` rows. No hybrid whitelist in any form; the spec explicitly declares no allowlist on the limiter and routes the hybrid's token through plain `create_launch`.

**Scope.**
- Layer 1, persist intent, ~S–M, additive DB only: `CollectionWhitelistEntry` mirroring `LaunchWhitelistEntry` with FK → `Collection.id`; `spots` and `hashtag` columns or a sibling table; accept it in `CreateSchema`; send it from the console.
- Layer 2, enforcement, blocked on a mint path existing: on EVM the buyer signs `mint()` in their wallet, so server checks are bypassable and the root must live in the contract (new contract variant: `allowlistRoot` + `MerkleProof`, keccak sorted-pair, a **different** builder from the Solana one). On Solana it rides the creator-drop program that does not exist yet. A Collection-keyed `check`/`proof` clone must not echo usernames (the deanonymization finding in AUDIT-2026-07-27).
- Grind half, ~L: decouple `MarketingCampaign` from `TokenLaunch` (nullable `collectionId`), a window-close job that fills spots top-down, and a root that can be set once **after** the grind closes; the launchpad's frozen-at-create root pattern does not fit grind mode.
- Hybrid: a spec decision, not a ticket. Gating peg redemption or rolls contradicts the spec's "no allowlist" design and the arb-loop revenue model.

## Gap 3 — non-SOL pairs for NFTs and hybrids

**Exists.** A collection's denomination is exactly `SOL | DIAMONDS` plus an optional whole-USD `priceUsd`. `/api/mint/quote` prices in micro-USD or SOL lamports only. The EVM NFT contracts take `msg.value` (native ETH) and the EVM royalty receiver accrues native ETH. The Solana royalty program splits native lamports from its config PDA and has no mint or vault field. Marketplace buy is USD-denominated with settlement pinned to USDC-on-Solana as the house display fiction. The `PairPicker` is mounted only in the coin `ContractStep`; the NFT and hybrid tabs have no pair control or state. On the token side the pattern to copy is `TokenLaunch.quoteAssetKey`, validated at the write route against the registry.

**Caveat.** Even on the token console non-native pairs are not selectable: `TRANSPORT_SUPPORT.nonNative` is false on both chains and the program admits only 9-decimal quote mints. "Same as the token console" today means parity with a greyed list. "Meme" is a tab class with no registry rows and no pricing axis; a meme without a USD feed is unpriceable under the fail-closed rule. Ethereum is a `MintChain` but not a `QuoteChain`.

**Scope.**
- Tier A, record and display a stock/meme/stable pair on a collection, ~M: `Collection.quoteAssetKey` (additive), accepted and validated in `POST /api/collections`, `PairPicker` on the NFT (and later hybrid) tab with the same `availabilityForPair` derivation, `/api/mint/quote` reading it. No program change while USD stays the displayed figure.
- Tier B, actually collecting the pair asset as mint payment on chain, ~XL: a Solana collection/mint program with an SPL payment leg, a token vault and SPL split/claim appended to `sigma-nft-royalty` (devnet deployment has zero byte headroom; `solana program extend` first; keep the whole-1% Sigma leg invariant), an ERC-20 payment variant of the EVM contract.
- Tier C, marketplace listing or settlement in a non-USDC asset, largest and most blocked: a listing table with an asset, a fee tier in `fees.ts`, a fill instruction per chain, two-asset royalty. Exposing a buyer-side settlement picker contradicts the display-fiction rule; a pair here is coherent only as the seller/creator payout asset.
- Tier D, a 404 pool in a stock/meme/stable pair: zero code exists. The spec admits custom pairs for the limiter, but D32 fixes the pool seed as native constants (9 ETH / 180 SOL) and §19.7 names the royalty asset as ETH/SOL, so a paired 404 needs a spec amendment before code.

## Plain NFT mint, end to end

| Step | Status | Evidence |
|---|---|---|
| Console submit | Real, DB only | `POST /api/collections` with currency SOL, mintPrice 0, supply, 7-day window; redirect to `/collections/[id]` |
| Validation | Real | zod: name 3–48, symbol `^[A-Z0-9]{2,10}$`, supply 1..100,000, compressed only on Solana |
| Upload | Real | `ImageDropzone` → `/api/upload/bounty-graphic` → S3 under `bounties/<userId>`, 8 MB cap |
| Trait layers | Real API, no UI | `PUT /traits`, CHECK-backed weights, zero callers |
| Generate | Real | deterministic from collection id, writes `GeneratedItem` rows |
| Render | Real | `RenderJob` → cron worker → sharp composite → S3 `imageUrl` |
| Metadata JSON | Missing | `metadataUrl` never written |
| Collection deploy | Missing | `COLLECTIONS_ONCHAIN` off everywhere; no `create_collection` program; the cited `/api/collections/[id]/confirm` route does not exist, so `onChain` can never flip |
| Item mint | Missing | every adapter refuses on all three chains; no caller; Mint buttons are no-ops on real rows |
| Supply | DB-enforced, never moves | `Collection_minted_within_supply_ck`; route caps at 100,000; `minted` never incremented, no `Mint` row ever written |
| Mint ↔ item link | Missing | `Mint` has no `itemIndex` / `generatedItemId` |
| Royalty | UI only | 0–500 bps slider, not sent, no `Collection.royaltyBps` column |

**Royalty program match.** `sigma-nft-royalty` (devnet `EytkXB53…`) is a secondary-trade fee splitter: `initialize(royalty_bps ≤ 500)` signed by the creator, PDA `["royalty", collection]`, then `split` / `claim` of native lamports. It does not mint and is referenced nowhere in `src/`. Its design expects the client to create the mpl-core collection and assets and to set the Royalties plugin with the RoyaltyConfig PDA as the **sole creator at 100%** and `basis_points = 100 + royaltyBps`; splitting via the plugin's u8 percentages would misprice most royalty choices. So nothing in the current mint path contradicts the program, because there is no mint path; the program's inputs (`royaltyBps`, collection address) are exactly the two values the app does not persist.

**EVM.** `SigmaBasicNFT.sol` (ERC-721 + ERC-2981, immutable `royaltyBps ≤ 500`) exists with a Foundry test but has no deploy script; the only deploy script deploys `SigmaNFTCollection` (no royalty). Robinhood/Ethereum mints must be buyer-signed in the browser; a server-side mint is the wrong design.

## Two bugs found on the shipped NFT path, both fixed the same day

1. **Unit mismatch** (fixed, PR 48, cca5bee2). The input was labelled "Mint price (SOL)" but the value is posted as `priceUsd`, so a creator typing 0.75 stored a $0.75 mint price. The label now reads USD with a live SOL equivalent under the field; storage was already USD and is unchanged.
2. **Banner dropped** (fixed, PR 49, c02be19e). `submitCollection` sent `bannerUrl: artUrl` (the square main graphic) although a separate required banner upload exists, so every console-created collection page showed the avatar as its banner. Rows created before the fix keep the avatar; the original banner URL was never sent, so they cannot be repaired server-side.

## Constraints that apply to all of it

Additive DB only, hand-applied SQL, no `prisma db push`, no DROP. `Collection.royaltyBps` needs a DEFAULT. Any minted-counter increment must be in the same transaction as the `Mint` insert. Do not point `NEXT_PUBLIC_COLLECTIONS_PROGRAM_ID` at the royalty program. Gates likely to go red when pair-aware collections land: `verify-quote-registry`, `verify-pump-pairs`, and the IDL-parity gate if either program changes (never `--record` before a redeploy).
