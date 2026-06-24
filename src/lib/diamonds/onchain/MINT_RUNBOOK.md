# Devnet test-mint runbook (Phase 1)

Goal: stand up a **small devnet** Diamond collection (a handful per tier) so the DAS read
layer (`dasClient.ts`) can be wired to real on-chain data. **Devnet only** — no real funds.

> **✅ EXECUTED on devnet (2026-06-23).** This manual, credentialed step has been run: 9 cNFTs
> (3 gold / 3 blue / 3 green, Bubblegum v2) minted to the treasury — tree `CKzsdL8…`, collection
> `AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd`, owner `5CQD…`; Helius DAS indexes them and the
> downstream list→buy settlement is verified on devnet. The recipe below is the historical
> recipe (re-run it for a fresh mint / the production tree). It is NOT run from the app.

## 0. What I need from you to actually run this

1. **Helius devnet DAS RPC URL** (D4) — `https://devnet.helius-rpc.com/?api-key=…`. cNFT
   reads require a DAS endpoint; a plain RPC won't work.
2. **A funded devnet keypair** for the treasury/payer — either provide one, or OK for me to
   generate `keypair.json` + `solana airdrop 2` from the devnet faucet. (Devnet SOL is free.)
3. **OK to add the Metaplex dev-dependencies** below (script-only Node deps — they are NOT
   imported by the app, so they don't touch the client bundle).

## 1. Dev-dependencies (script-only)

```bash
npm i -D @metaplex-foundation/umi @metaplex-foundation/umi-bundle-defaults \
         @metaplex-foundation/mpl-bubblegum @metaplex-foundation/mpl-core \
         @metaplex-foundation/mpl-token-metadata
```

## 2. Env

```bash
export DIAMONDS_DEVNET_RPC="https://devnet.helius-rpc.com/?api-key=…"   # DAS-enabled
export DIAMONDS_KEYPAIR="$PWD/.secrets/diamonds-treasury-devnet.json"   # gitignored
```

## 3. Steps (the mint script will perform, in order)

1. **umi + signer**: `createUmi(DIAMONDS_DEVNET_RPC)` → load the keypair → set as identity.
2. **Merkle tree** (`mpl-bubblegum` `createTree`): `maxDepth=15`, `maxBufferSize=64`,
   `canopyDepth=11` (constants exported from `./config.ts`). One-time ~1–3 SOL of devnet rent.
3. **Collection** (`mpl-core` `createCollection`, per D1 = Bubblegum v2 / MPL-Core): name
   "Sigma Diamonds", the collection authority = treasury keypair.
4. **Mint test batch** (`mintV2` to the tree, owner = treasury): a few per tier — e.g. 3 Gold
   / 3 Blue / 3 Green — each with `MetadataArgsV2`:
   - `name`: `Sigma Diamond — {Tier} #{serial}`
   - `uri`: the per-token JSON (Arweave per D2; for the test batch, a temporary URL is fine)
   - `sellerFeeBasisPoints`: `0` (D3 — creator royalty 0; the 10% platform fee is enforced by
     the settlement program, not here)
   - `collection`: the collection from step 3
   - off-chain JSON shape = DESIGN §2.2 (attributes Tier/Rarity/Edition, `animation_url` = the
     tier `.mp4`).
5. **Print** the tree address, collection address, and treasury address.

## 4. Wire the env + verify

```bash
# .env.local
NEXT_PUBLIC_SOLANA_NETWORK=devnet
NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL=https://devnet.helius-rpc.com/?api-key=…
NEXT_PUBLIC_DIAMONDS_COLLECTION=<collection address from step 3>
NEXT_PUBLIC_DIAMONDS_MERKLE_TREE=<tree address from step 2>
NEXT_PUBLIC_DIAMONDS_TREASURY=<treasury address>
```

Then confirm the read layer sees them:
- `getCollectionAssets()` → returns the test batch (per-tier counts).
- `getAssetsByOwner(treasury)` → returns the same (all owned by treasury pre-win).
- `dasAssetToDiamond(asset)` → maps tier/serial/owner correctly.

When this checks out on devnet, Phase 1 is done and we move to Phase 2 (the `transferV2`
treasury → winner on a Vault win).

## Notes / caveats

- **Verify the mpl-bubblegum v2 API against the installed version** — v2 is recent (docs
  updated 2026-02); the exact `createTree`/`mintV2`/collection calls can shift between minor
  versions. Pin versions, read the installed package's types, test on devnet.
- The full 20k mint (Gold 750 / Blue 4k / Green 15k) is a **later** step — Phase 1 mints only
  a tiny verification batch.
- Mainnet is out of scope here and stays your call to run (DESIGN §2.4 / safety posture).
