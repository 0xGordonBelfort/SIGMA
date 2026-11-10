# The Solana NFT mint path — mpl-core + sigma-nft-royalty, 2026-11-09

Built on top of `docs/nft-hybrid-create-audit-2026-11-09.md`, whose headline was that no NFT had ever been minted through the app. This closes that for Solana: a creator can create an mpl-core collection with its royalty declared to Sigma's splitter, and mint pieces into it, from the app, with the server recording only what it re-reads from the chain.

## What was built

**On chain, one module** — `src/lib/solana/nftCore.ts`, isomorphic (browser and node use the same builders):

- `buildCreateCollectionTx` — one transaction, two instructions: mpl-core `createCollectionV1` with the Royalties plugin (`basis_points = 100 + royaltyBps`, creators = exactly the `RoyaltyConfig` PDA at 100%, rule set None), then `sigma-nft-royalty::initialize(royalty_bps)` with accounts creator · collection · treasury · config · system. The creator signs; the collection keypair co-signs.
- `buildMintAssetTx` — mpl-core `createV1` of one asset into the collection. The collection's update authority (the creator) signs; the asset keypair co-signs.
- `fetchRoyaltyConfig` / `decodeRoyaltyConfig`, `fetchCoreCollection`, `fetchCoreAsset`, and `verifyCollectionRoyaltyWiring`, the check the confirm route runs: mpl-core owner, plugin total and sole-creator PDA at 100%, config `royalty_bps` equal to what was signed.

umi builds the mpl-core instructions with no-op signers; they are converted to web3.js before anything signs, so the wallet bridge trades already use (`readWindowSigner`) signs them unchanged.

**Browser** — `src/lib/solana/nftCoreClient.ts`: `createCollectionOnChain` and `mintNextAsset` sign through the bridge, send, confirm, then POST to the routes. The treasury recorded by `initialize` is the launchpad Config's `platform_treasury` read from chain (env fallback), and the leg refuses rather than record the System Program's address.

**Routes**

| Route | Does |
|---|---|
| `POST /api/collections` | now accepts and persists `royaltyBps` (0..500) |
| `POST /api/collections/[id]/confirm` | creator-only; re-reads the chain (tx confirmed and touching the address, collection is mpl-core, plugin wiring exact, config `royalty_bps` equal to the row's) and **binds** it: the on-chain `uri` path names this row, `RoyaltyConfig.creator` is one of the signed-in user's wallets, the collection's update authority is that creator, and `RoyaltyConfig.treasury` is Sigma's treasury as the server reads it (launchpad Config `platform_treasury`, env fallback) and not the creator; writes `onChain`, `collectionMint`, `createTxSig`, `chain`, `deployStatus`, `mintAuthority` (from chain) |
| `POST /api/collections/[id]/mints` | creator-only; re-reads the asset (mpl-core, update authority is this collection); owner **and item index** read from chain (the index parsed from the asset's `uri`, bound to this collection id, below supply, unique per collection); inserts the `Mint` row and increments `minted` in one transaction under the existing CHECK; a race past the pre-check answers SOLD_OUT, not a server fault; price-at-mint is 0 for a creator self-mint |
| `GET /api/collections/[id]/metadata.json` | the collection `uri` |
| `GET /api/collections/[id]/items/[index]/metadata.json` | each asset's `uri`: traits as attributes and the rendered image when generated, the collection's art otherwise |

**Surfaces** — the create console's NFT tab sends `royaltyBps` and `chain: "SOLANA"` when the Sigma wallet is connected; the server answers `onchain.status: "SIGNATURE_REQUIRED"` for a Solana row (or saves a DB-only row with `OFF` and the reason when it has no RPC to verify with) and the chain leg runs right after. The older `CreateCollectionModal` (still mounted on /diamonds) runs the same leg at 0 bps. A failure leaves a saved off-chain row and says so. The collection page shows the creator a chain panel on Solana rows: **Create on chain** when off-chain, **Mint #n** when on chain. Every figure it shows comes back from the server after a chain read.

**Idempotent client steps** — a transaction can land on chain before the server's node sees it. Each landed-but-unrecorded step is remembered in `localStorage` and the next attempt re-posts it instead of signing again, so a retry never creates a second collection or a second asset at the same index; `TX_NOT_FOUND` is retried with a pause first. Metadata uris use `NEXT_PUBLIC_APP_URL` when configured so a preview or localhost origin is never baked on chain.

**Schema, additive** — `prisma/sql/2026-11-09-nft-royalty-bps.sql`: `Collection.royaltyBps INTEGER NOT NULL DEFAULT 0` with a 0..500 CHECK, `Mint.itemIndex INTEGER NULL`, and a partial unique index on `(collectionId, itemIndex)`. Hand-applied only.

## Proof

`scripts/nft-core-e2e-devnet.ts` runs the same builders against devnet with a keypair and asserts every read-back. First run, 2026-11-10 01:11 UTC, deploy wallet, `--royalty-bps 250`:

| | |
|---|---|
| collection | `4HCCdLhsnmctUanaDXM1YUThcKr5UQz2bnHVEpppyWxT` |
| royalty config | `H2JveRWZBYrSUws7Mmh7TAL54QXWbn6b9j6JSGz5aM4k` |
| create tx | `3aPh5VVGM3CHyktSJCHavMTzJb4SdUVpQ7Lxvv1EcsxVSZLhEv8GJyX79BmyC92cZqowxamEPGNzh6B5hs6n7nwN` |
| plugin | 350 bps · creators `[H2JveR…@100%]` |
| RoyaltyConfig | `royalty_bps=250`, creator and treasury = the deploy wallet |
| asset | `A1aGgkQdPuAGDbZS81BSdXLCuDbtVwUqBqLhxJB3EaA` |
| mint tx | `5CF1BraCRJ9UdHiZKsw2X5gF1axQXcVHAYMGZpBUFrzTuYChrN3SxhtDruoipEUaEJLiwXuKHMou1AdKktKnNMCh` |
| asset read-back | owner = deploy wallet, update authority = the collection |

## First run on beta, 2026-11-10 — the product path, end to end

Created from the NFT tab on https://sigma-beta-sigmasocial.vercel.app with the founder's Sigma wallet (`Bzqm…3n8c`), 2.5% royalty, supply 5, $1:

| | |
|---|---|
| collection row | `cmwa1igyo00011233p8fxptsq` · `/collections/sigma-mint-path-test` |
| collection | `8qUJ4gY2jtixEk1ccTkAUxkwKFhBP5ahSbrxdrvuBSB7` |
| create tx | `5LRPYYMLs2AKKgEAtW65SDSNyUFzd1VccGQzegV8HC4dPvdJsnhqzFdY7WyrqiZKeqrLSRcb1VXvCFVyiVHGbye9` |
| plugin | 350 bps · sole creator the RoyaltyConfig PDA `7SLSdKFF…` at 100% |
| RoyaltyConfig | `royalty_bps=250` · creator `Bzqm…3n8c` · treasury `3ZjdGtXA…` (the launchpad Config's) |
| asset #0 | `9rSgrDPaWMsZPpAifrDBSpBjioe8RaB3GE29sLAY4RcZ` · owner `Bzqm…3n8c` · Mint row `itemIndex 0`, `CONFIRMED`, price 0 |
| mint tx | `3LtVXoGLVr2Vwo7d69tJBB7rJ8YMS6xp7ciZvY1Md3jmJgunzobpizi88CnxkSjpzvtRh6ffjjYA1zZSGkAyXBjH` |

Both routes verified the chain before writing; `minted` moved 0 → 1 inside the record transaction.

Two things the run taught:

- **The public devnet RPC is load-balanced** and answered "Blockhash not found" in preflight on 3 of 5 sends for blockhashes that were valid cluster-wide (a direct probe showed every fresh hash valid on the next call). The client now rebuilds and re-signs on that error, skipping preflight on the retry (PR 52).
- **`NEXT_PUBLIC_APP_URL` on the beta deployment still holds `http://localhost:3000`**, so this collection's on-chain uris begin with that origin, permanently (mpl-core metadata is only ever fetched by marketplaces, so the app's own pages are unaffected). The origin helper now ignores a non-https or localhost value (PR 52); the deployment's variable should be set to the real origin, not deleted.

## Payment leg — buyer-paid public minting, 2026-11-10

**Can the royalty program carry the mint fee? No.** `split` divides whatever lands on the RoyaltyConfig PDA by `100 / (100 + royalty_bps)`, the secondary ratio, and takes no fee argument. A mint payment sent there would give Sigma 100% at 0 bps, 28.6% at 250 bps, 16.7% at 500 bps. A one-percent take would need `royalty_bps = 9,900`. So the fee is a plain `SystemProgram.transfer` in the buyer's transaction, to the same treasury the royalty config records. No new program.

**Who may mint.** mpl-core lets only the collection's update authority, or an `UpdateDelegate` plugin's additional delegates, create assets into a collection. The devnet log confirms it (`update_delegate.rs … Approve`). The creator names Sigma's mint authority, a server-held key (`NFT_MINT_AUTHORITY_SECRET_KEY`), as an additional delegate: at creation, or later with one signature ("Open to buyers"), recorded by `/api/collections/[id]/public-mint/confirm` after a chain read. `Collection.mintDelegate` (additive SQL `prisma/sql/2026-11-10-nft-mint-delegate.sql`) records it. The key signs only the buyer's `createV1`; it never pays or holds funds.

**The buyer's one signature.** `/mint/quote` prices `mintPriceMicroUsd` at the live oracle rate, rounded up to the lamport, and returns creator, treasury, delegate and next index, all read server-side. The buyer signs: price to creator, fee to treasury, `createV1` with the mint authority as `authority` and the buyer as payer and owner. Gas is theirs as fee payer. `/mint/submit` decodes the transaction and checks every instruction: buyer signature valid, all transfers from the buyer, price within 3% of the live quote, fee exactly `SIGMA_NFT_MINT_FEE_BPS` of the price paid, nothing paid elsewhere, the create targets this collection with this authority, the uri names the next item, the window is open. It reserves the index (PENDING `Mint` row plus `minted` increment, one DB transaction), co-signs, sends, reads the asset back, marks CONFIRMED. A failed send releases the reservation and clears its index. Re-posting the same signed transaction is idempotent.

**Devnet proof**, `scripts/nft-paid-mint-e2e-devnet.ts`, real lamports:

| | |
|---|---|
| collection (with delegate) | `67ZxxHo3eNVx61eXZFxUkgg81cqAB5EBh6MLfPJm2BW9` |
| buyer | `D6R9dK5Me9rGChWRFMprL3UGqiLwgtLM8xFaLpV4vn1b` |
| paid | 10,000,000 lamports to creator, 100,000 to treasury `3ZjdGtXA…` |
| asset | `GcmZLPuuzcpg2K7SbQ4xRgLpUGoRigPVNWi5dskr64Rc`, owned by the buyer, in the collection |
| mint tx | `wWNhPzsXrE5EzeuUVKRbCPm6R3ciEdbDkmqm88WXaH8Wivh4TuTSBmKWr2ddJQdbbHD4bhKCMRDvHQXq6ht9UaL` |

Balances read before and after matched exactly. The devnet treasury held 0 lamports and had to be funded to rent-exemption first; the quote route now refuses a destination that would fall below it.

**Fee decision (founder, 2026-11-10).** Sigma's NFT mint fee is **1% flat on both Solana and EVM**. The 0–5% figure is the creator-set resale royalty, separate and not Sigma's call. This leg implements the 1% on Solana. The EVM contracts still declare `PLATFORM_MINT_FEE_BPS = 500`, pinned by a Foundry test and `verify-usd-surfaces`; bringing them to 100 is a separate contract PR.

## What this deliberately does not do yet

- **Public minting.** Done 2026-11-10, see the payment leg above. (Previously: only the collection's update authority could mint, so the creator minted.) Opening it to buyers needs either an `UpdateDelegate` plugin on the collection granted to a Sigma-held authority that co-signs buyer mints, or a PDA authority; either is a design decision about who pays and who signs. The `/mints` route is written so a buyer-signed path can open it (owner is already read from the chain, not the body).
- **Payment.** The mint takes no payment leg; a creator self-mint records `priceMicroUsdAtMint = 0`. A buyer-paid path records what was paid when it exists.
- **Metadata pinning.** URIs are served from Sigma's origin, not pinned. A writer that fills `GeneratedItem.metadataUrl` from S3 can replace the hosted route later without touching the chain.
- **Rule set.** `None`, so the royalty is advisory, as ERC-2981 is. `ProgramAllowList` would make it enforceable and narrows where holders can trade; that is a product decision the program header leaves to creation time.
- **Marketplace attribution.** `Mint.itemIndex` is written for Solana mints, but the marketplace loaders still join on the EVM `tokenId` convention; per-item Solana owners stay unattributed until they read it. The marketplace collection loader now shows `royaltyPct` from `royaltyBps` (a declaration; no fill path collects it).
- **EVM and the hybrid tab.** Untouched, per the brief.

## Operator notes

- The schema columns must be in the database **before** this merges: the Prisma client now selects them, so every `findUnique` on `Collection` or `Mint` without a projection fails until then. Apply the SQL file by hand, then merge.
- The royalty treasury is read from the launchpad's on-chain Config (`platform_treasury`), the same value every buy and sell is constrained to; `NEXT_PUBLIC_PLATFORM_TREASURY` is only the fallback for a cluster without that Config, and the chain leg refuses when neither yields a real address (by design).
- The royalty program id defaults to its `declare_id!`; `NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID` overrides it for a cluster that deploys it elsewhere. The devnet deployment has zero byte headroom; `solana program extend` before any upgrade.
