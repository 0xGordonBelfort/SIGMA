# Sigma Diamonds — On-Chain NFT Design (devnet-first)

Status: **design / pre-build**. Front-end (visuals, grid, buy modal, SOL-purchase realism,
Vault) is complete as a demo. This doc plans the move to real Solana NFTs.

Hard rule for this feature: **study Fable 5 / Sigma Terminal patterns, never import or edit
them.** Every file below is NEW and lives under `src/lib/diamonds/onchain/` (+ a separate
Anchor program dir). We mimic the DEX/launchpad/escrow architecture; we do not touch it.

Economic model (confirmed with product): buys settle in **SOL**, seller nets 90% via a
**10% platform fee**, **Green Diamonds stay an off-chain points ledger** (Vault-only), and
the chosen distribution is **pre-mint the collection to a treasury → transfer on a Vault win**.

---

## Part 1 — Reuse audit (mimic, never import)

The app already has a complete Solana stack from the DEX/launchpad. Everything the NFT layer
needs — wallet, signing, RPC config, tx pipeline, escrow + fee patterns — exists to **copy
the shape of**. Source files are listed as *study references only*.

| Layer | What's there (study ref) | What we mimic in `diamonds/onchain/` |
|---|---|---|
| **Wallet / signer** | Privy embedded wallet (provisioned at signup) is primary; `useSigmaWallet()` snapshot hook + a `<SigmaWalletBridge/>` that publishes `{ address, signTransaction }` to `window.__sigmaWalletSigner__` so async callbacks can sign. External Phantom via raw-window helpers in `wallet/connectWallet.ts` (no wallet-adapter). | A `DiamondWalletBridge.tsx` + `useDiamondWallet()` that read Privy **directly** (Privy is an npm dep, not Fable 5) and publish to our own `window.__diamondsWalletSigner__`. Same `{address, signTransaction}` interface, same null-gating + `NoWalletError`. |
| **RPC / network config** | `solanaConfig.ts`: **devnet default** (safety), `NEXT_PUBLIC_SOLANA_RPC_URL` override, lazy `Connection` singleton @ `confirmed`, cluster-keyed constants, `IS_MAINNET`. | `onchain/config.ts` mirror — devnet default, **DAS-enabled** RPC (Helius/Triton), program/tree/collection ids from `NEXT_PUBLIC_DIAMONDS_*` env with `tryParsePubkey` + sentinel fallback + `isDiamondsConfigured()` gate. |
| **Tx pipeline** | `useSigma.sendInstructions()`: `getLatestBlockhash` → `Transaction` → `ComputeBudget` priority fee → `partialSign` co-signers → wallet sign via window bridge → `sendRawTransaction` → `confirmTransaction` bounded by `lastValidBlockHeight` → typed errors (`NoWalletError`/`NotConfiguredError`/`TxError`). | `onchain/tx.ts` `sendInstructions()` copy. Priority-fee config mirrors `priorityFee.ts` (localStorage `diamonds:priorityFee:v1`). Skip the Jito/bloXroute sniper fan-out (not needed for NFTs). |
| **Program client** | **No `@coral-xyz/anchor` at runtime** — hand-rolled Borsh (`encodeU64/U8/U32`, `concatBytes`), discriminators = `sha256('global:<name>')[0:8]` cached, PDAs via `findProgramAddressSync([seeds], programId)`. Keeps the bundle ~3MB lighter. | `onchain/programs.ts` — same hand-rolled approach for our settlement program's instruction builders + PDA derivations. |
| **Escrow + fee split** | Prediction escrow: value held in a **vault PDA**, atomic fee split at settle (platform-treasury as a *writable* account, on-chain address-match enforced). Launchpad: `create_launch` with a **mint Keypair co-signer**, vault ATA seeded with full supply, a **vault-authority PDA** signs transfers. Fee master table `launchpad/fees.ts` is the single source of truth, mirrored in Rust constants. | `onchain/fees.ts` — one `DIAMOND_FEE` tier (`1000 bps` = 10%, all to platform). The settlement program enforces the 10/90 split atomically with treasury address-match. (cNFTs change *how* we hold inventory — see Part 2.4.) |
| **Status lifecycle + janitor** | Launches go `PENDING → LIVE → GRADUATED`; a `janitor.ts` cron flips stale `PENDING` → `FAILED` so a user whose tx never confirmed can re-claim. | Listing lifecycle `LISTED → SETTLEMENT_PENDING → SETTLED → FAILED` + a settlement janitor that refunds stale `SETTLEMENT_PENDING` and unlocks the asset. |

**Net:** wallet, signing, RPC, tx send/confirm, priority fees, env-gating, and the fee/vault
*shape* are all reusable-by-mimicry. The genuinely **new** work is everything NFT-specific
(below): cNFT minting, metadata, a DAS read layer, the win-transfer, and an NFT-aware
(delegate-based) settlement program.

---

## Part 2 — Technical design

### 2.1 NFT standard — CONFIRMED: Compressed NFTs (Metaplex Bubblegum + state compression)

For a ~20,000-piece collection (Gold 750 / Blue 4,000 / Green 15,000) cNFTs are the only sane
choice: they store NFT state as leaves in one on-chain concurrent **Merkle tree** instead of a
rent-paying account per NFT, which is **~1000× cheaper** (whole collection ≈ **1–3 SOL one-time**
vs *tens-to-hundreds of SOL* for regular Token-Metadata NFTs — Helius benchmarks 10M cNFTs at
~57 SOL).

- **Version: Bubblegum v2** (current standard, 2025+) — plugin-**enforced royalties**, **freeze/thaw**
  (handy to keep un-won treasury inventory non-transferable), MPL-Core collections, permanent
  delegates. Trade-off: **v2 trees can't decompress to regular NFTs** (v1 can). We don't need
  decompression, so v2's enforced royalties + freeze win. *(LOCKED D1: v2.)*
- **Tree params:** `maxDepth 15` (capacity 32,768 — covers 20k with headroom), `maxBufferSize 64`,
  `canopyDepth 11` (so `maxDepth − canopy = 4 ≤ 10` → composable with Tensor/ME and small enough
  proofs to fit our settlement tx). One-time tree rent ≈ 1–3 SOL. One tree is enough.
- **Reads require DAS**: cNFTs aren't normal accounts — ownership/inventory must come from a
  **DAS (Digital Asset Standard) RPC** (`getAssetsByOwner`, `getAssetsByGroup`, `getAssetWithProof`).
  Pick **Helius or Triton**. This single dependency also resolves the long-standing "real
  diamond/holder counts" data-layer gap.

### 2.2 Metadata schema (the three tiers)

On-chain leaf (`MetadataArgsV2`): `name`, `uri` (→ off-chain JSON), `sellerFeeBasisPoints` (creator
royalty — *separate* from the 10% platform fee), `collection` (the MPL-Core collection pubkey),
`creators[]`. Off-chain JSON (Metaplex/OpenSea standard), one per token:

```jsonc
{
  "name": "Sigma Diamond — Gold #0142",
  "symbol": "SIGMAD",
  "description": "A Gold-tier collectible diamond revealed in The Sigma Vault.",
  "image": "https://<host>/diamonds/posters/gold.png",      // poster frame (DAS/wallets show this)
  "animation_url": "https://<host>/diamonds/vault/gold.mp4", // the existing ~1.4MB tier clip
  "external_url": "https://sigma.app/diamonds/<assetId>",
  "attributes": [
    { "trait_type": "Tier",      "value": "Gold" },
    { "trait_type": "Rarity",    "value": "Legendary" },     // Gold→Legendary, Blue→Rare, Green→Common
    { "trait_type": "Edition",   "value": 142 },             // serial within the tier
    { "trait_type": "Tier Supply","value": 750 }
  ],
  "properties": {
    "category": "video",
    "files": [
      { "uri": "https://<host>/diamonds/posters/gold.png", "type": "image/png" },
      { "uri": "https://<host>/diamonds/vault/gold.mp4",   "type": "video/mp4" }
    ]
  }
}
```

Per-tier constants (drive the generator), aligned with the existing `tiers.ts` + supply targets:

| Tier | Supply | Rarity trait | Accent (existing) | `animation_url` |
|---|---|---|---|---|
| Gold | 750 | Legendary | `251,191,36` | `/diamonds/vault/gold.mp4` |
| Blue | 4,000 | Rare | `96,165,250` | `/diamonds/vault/blue.mp4` |
| Green | 15,000 | Common | `74,222,128` | `/diamonds/vault/green.mp4` |

Hosting (LOCKED D2: **Arweave** for the JSON). Since all Gold pieces share one clip, that's 3
media files + 20k tiny JSONs — Arweave for the immutable per-token JSON, and either Arweave or the
existing CDN for the 3 `.mp4`s.

### 2.3 Architecture — minting, treasury, settlement

**Inventory model.** One MPL-Core collection ("Sigma Diamonds") + one Merkle tree. All ~20k
diamonds are **pre-minted to a treasury wallet** up front (a one-time setup script). Green
Diamonds remain an **off-chain Prisma points ledger** — they are engagement points, not a token,
and a scan debits them server-side.

**Mint (one-time setup, devnet → later mainnet).** A standalone script (`scripts/diamonds/`)
creates the tree + collection, then `mintV2`s every leaf to the treasury, tagged with its tier +
serial. Sequential, ~1–3 SOL all-in. Not part of the app bundle; imports Bubblegum directly, no
Fable 5 code.

**Vault win → transfer.** User scans (off-chain points debit) → **server-side RNG** picks the
outcome tier (Gold 2% / Blue 10% / Green 38% / Nothing 50%) → server selects an unassigned
treasury leaf of that tier → `getAssetWithProof` + **`transferV2`** (treasury → winner's wallet)
→ record assignment. *RNG is off-chain for v1* (the prize is just which pre-minted leaf moves —
no on-chain wager to manipulate); **must be server-side, never derived from slothash/timestamp
client-side.** Upgrade path: Switchboard On-Demand VRF / ORAO if draws ever go on-chain with
real value (LOCKED D5: off-chain server RNG for v1; VRF deferred).

**Marketplace settlement (the real version of the current SOL stub).** cNFTs can't sit in a
coin-style escrow account, so use a **delegate-based listing** (the standard cNFT-marketplace
pattern):
1. **List** — seller delegates their leaf to our settlement program; a `Listing` PDA stores price.
2. **Buy** — buyer sends SOL; the program **atomically** splits 90% → seller + **10% → platform
   treasury** (reusing the existing `/diamonds` 10% math), then **CPIs Bubblegum `transfer`**
   (passing the merkle proof) to move the leaf to the buyer. One failure-safe tx.
3. **Janitor** — stale `SETTLEMENT_PENDING` (>5 min) auto-refunds the buyer + unlocks the leaf.

This is a **new custom Anchor program** (`programs/diamonds-settlement/`) — needed to enforce
*our* 10% (Tensor/ME charge ~2% and wouldn't). It lives in its own program dir and shares
nothing with `sigma-launchpad`. Canopy 11 keeps the proof + our ix under the ~1232-byte tx limit.

**Reads (DAS).** `getAssetsByGroup(collection)` → marketplace grid + live per-tier supply
counts; `getAssetsByOwner(user)` → "your collection" + the Owned state. Replaces all demo data
behind a flag.

**New file layout (all new, mimics Fable 5, imports none of it):**
```
src/lib/diamonds/onchain/
  config.ts          # RPC (DAS), cluster, program/tree/collection ids, isDiamondsConfigured()
  wallet.ts + DiamondWalletBridge.tsx   # Privy snapshot + window signer (mimics SigmaWalletBridge)
  tx.ts              # sendInstructions() (mimics useSigma)
  programs.ts        # hand-rolled ix builders + PDAs for the settlement program
  dasClient.ts       # getAssetsByOwner/Group/WithProof wrappers
  fees.ts            # the 10% DIAMOND_FEE tier (mirrors launchpad/fees.ts)
  useDiamondNft.ts   # hook: list / buy / transfer-on-win / fetch
scripts/diamonds/
  createTree.ts  mintCollection.ts       # one-time setup
programs/diamonds-settlement/            # the new Anchor program (Rust)
```

### 2.4 Devnet rollout plan (each phase shippable + verifiable before the next)

- **Phase 1 — Reads on devnet (no money).** Add the DAS RPC; create the tree + MPL-Core
  collection on **devnet**; mint a **small test batch** (~30: 10/tier) to a devnet treasury;
  build `dasClient.ts`; wire "your collection" + the grid to read **real devnet assets** behind
  a `DIAMONDS_ONCHAIN` flag (demo stays the default). Proves metadata + collection + reads.
- **Phase 2 — Win transfer on devnet.** Build `DiamondWalletBridge` + the `transferV2`
  treasury→winner path on a Vault win (server-triggered). Prove a real cNFT lands in a user's
  devnet wallet on a win.
- **Phase 3 — Settlement program on devnet.** Write + deploy the custom Anchor settlement
  program (delegate-listing + 10/90 split + Bubblegum transfer CPI) to **devnet**; wire the buy
  modal + `DiamondListingView` Buy to the real flow (replacing the SOL-realism stub); add the
  settlement janitor. End-to-end buy/sell with devnet SOL.
- **Phase 4 — Harden + audit, then mainnet (your call).** Full test coverage; the full-20k mint
  script; **external security audit of the Anchor program**; then a deliberate mainnet cutover —
  **which I will not execute** (deploying programs / moving real funds stays with you).

### 2.5 Product decisions — LOCKED (2026-06-20)

Locked to the recommended defaults (per product sign-off). These drive the build.

| # | Decision | LOCKED |
|---|---|---|
| D1 | Bubblegum version | **v2** — plugin-enforced royalties + freeze; decompression not needed. |
| D2 | Metadata / media hosting | **Arweave** for the per-token JSON (immutable, cheap at 20k tiny files); the 3 tier `.mp4`s on Arweave or the existing CDN. |
| D3 | Creator royalty (`sellerFeeBasisPoints`) | **0%** for v1 (platform-10%-only). Separate from the 10% platform fee; can add a creator royalty later. |
| D4 | DAS RPC provider | **Helius** (best DAS DX). |
| D5 | On-chain VRF | **Later** — off-chain *server-side* RNG for v1; Switchboard On-Demand / ORAO only if draws ever go on-chain with real value. |
| D6 | Treasury authority for win-transfers | **Guarded server wallet** for v1; move to a program PDA authority before mainnet. |

### Safety posture (non-negotiable)

Devnet-first for everything. The settlement program moves real SOL and is largely irreversible
on mainnet, so it gets an **external audit before mainnet**. I help design, build, and test on
devnet; I do **not** execute mainnet transactions, move real funds, or deploy programs to
mainnet — those remain yours to run.
