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
| `POST /api/collections/[id]/confirm` | creator-only; re-reads the chain (tx confirmed, touches the address, collection is mpl-core, plugin wiring exact, config `royalty_bps` and `creator` match); writes `onChain`, `collectionMint`, `createTxSig`, `chain`, `deployStatus`, `mintAuthority` |
| `POST /api/collections/[id]/mints` | creator-only; re-reads the asset (mpl-core, update authority is this collection), owner read from chain; inserts the `Mint` row and increments `minted` in one transaction under the existing CHECK |
| `GET /api/collections/[id]/metadata.json` | the collection `uri` |
| `GET /api/collections/[id]/items/[index]/metadata.json` | each asset's `uri`: traits as attributes and the rendered image when generated, the collection's art otherwise |

**Surfaces** — the create console's NFT tab sends `royaltyBps` and `chain: "SOLANA"` when the Sigma wallet is connected and runs the chain leg right after the row is saved; a failure leaves a saved off-chain row and says so. The collection page shows the creator a chain panel: **Create on chain** when off-chain, **Mint #n** when on chain. Every figure it shows comes back from the server after a chain read.

**Schema, additive** — `prisma/sql/2026-11-09-nft-royalty-bps.sql`: `Collection.royaltyBps INTEGER NOT NULL DEFAULT 0` with a 0..500 CHECK, `Mint.itemIndex INTEGER NULL`. Hand-applied only.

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

## What this deliberately does not do yet

- **Public minting.** Only the collection's update authority can mint into an mpl-core collection, so the creator mints today. Opening it to buyers needs either an `UpdateDelegate` plugin on the collection granted to a Sigma-held authority that co-signs buyer mints, or a PDA authority; either is a design decision about who pays and who signs. The `/mints` route is written so a buyer-signed path can open it (owner is already read from the chain, not the body).
- **Payment.** The mint takes no payment leg. `priceMicroUsdAtMint` records the collection's price; nothing collects it.
- **Metadata pinning.** URIs are served from Sigma's origin, not pinned. A writer that fills `GeneratedItem.metadataUrl` from S3 can replace the hosted route later without touching the chain.
- **Rule set.** `None`, so the royalty is advisory, as ERC-2981 is. `ProgramAllowList` would make it enforceable and narrows where holders can trade; that is a product decision the program header leaves to creation time.
- **EVM and the hybrid tab.** Untouched, per the brief.

## Operator notes

- The schema columns must be in the database **before** this merges: the Prisma client now selects them, so every `findUnique` on `Collection` or `Mint` without a projection fails until then. Apply the SQL file by hand, then merge.
- The royalty treasury is read from the launchpad's on-chain Config (`platform_treasury`), the same value every buy and sell is constrained to; `NEXT_PUBLIC_PLATFORM_TREASURY` is only the fallback for a cluster without that Config, and the chain leg refuses when neither yields a real address (by design).
- The royalty program id defaults to its `declare_id!`; `NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID` overrides it for a cluster that deploys it elsewhere. The devnet deployment has zero byte headroom; `solana program extend` before any upgrade.
