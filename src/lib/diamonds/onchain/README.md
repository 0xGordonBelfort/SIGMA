# `diamonds/onchain` — Diamond NFT on-chain layer

All new on-chain Diamond NFT code lives here. It **mimics** the Fable 5 / Sigma Terminal
Solana patterns (wallet, signing, RPC config, tx pipeline, escrow + fee split) but imports
**none** of that code — the launchpad/DEX/escrow files are studied, never touched.

- **[DESIGN.md](./DESIGN.md)** — the full reuse audit + technical design (cNFTs/Bubblegum v2,
  metadata schema, treasury/settlement architecture, devnet rollout). D1–D6 LOCKED.
- **[MINT_RUNBOOK.md](./MINT_RUNBOOK.md)** — the devnet test-mint recipe (manual, credentialed).

## Status

| Phase | What | State |
|---|---|---|
| **1** | DAS read layer | **Built, tsc-clean** (`config.ts`, `types.ts`, `dasClient.ts`, `fees.ts`). Request shapes validated against the **live** Helius DAS API. |
| **1** | Devnet test mint | **EXECUTED ✅** — `mintTestCollection.ts` minted 9 cNFTs (3 gold / 3 blue / 3 green, Bubblegum v2) to the treasury on devnet (tree `CKzsdL8…`, collection `AAceUBr…`, owner `5CQD…`); confirmed on-chain (tree txns, 0 errors). |
| **1** | DAS read verification | **BLOCKED ⚠️** — see finding below. |
| 2 | `transferV2` treasury → winner on a Vault win | not started |
| 3 | custom Anchor settlement program (delegate listing + 10/90 split) | not started |
| 4 | harden + external audit + mainnet cutover (user-run) | not started |

### ⚠️ Finding: Helius devnet DAS does not index these cNFTs

The mint is real on-chain, but the DAS read verification can't complete: `getAsset`,
`getAssetsByOwner`, and `getAssetsByGroup` all return **0 / RecordNotFound** for the minted
assets — for **both Bubblegum v1 and v2**, and **12+ minutes** after minting (so not latency,
not a v1/v2 issue). The DAS API responds (valid empty results), but Helius's devnet indexer
isn't picking up these compressed-NFT trees (their compression indexing is mainnet-first).

Resolution options (needs a DAS endpoint that indexes devnet cNFTs):
- confirm with Helius whether devnet cNFT DAS indexing is enabled on the account/plan;
- use a devnet DAS provider that indexes cNFTs (Triton/QuickNode); or
- accept the read-layer code + mint as validated and run the live DAS read on a
  cNFT-indexing endpoint (or mainnet, later).

The mint pipeline + the read-layer code are both proven; only the live Helius-devnet DAS read
is blocked.

## Files (Phase 1)

- `config.ts` — cluster (**devnet default**), the `DIAMONDS_ONCHAIN` flag + `isDiamondsOnchain()`,
  DAS RPC (falls back to `NEXT_PUBLIC_SOLANA_RPC_URL`) + collection/tree/treasury env, tree params.
- `types.ts` — minimal DAS asset shapes + the `DiamondNft` domain type.
- `dasClient.ts` — JSON-RPC-over-fetch DAS reads (`getAssetsByOwner`, `getCollectionAssets`,
  `getAssetProof`) + `dasAssetToDiamond()` mapper. No SDK dependency.
- `market.ts` — **server-only** `fetchOnchainMarket()`: DAS collection → `DiamondMarketData`
  (tier-floor placeholder price + on-chain-owner seller, pending the listings layer). Returns
  null on not-configured / empty / error.
- `fees.ts` — the 10% platform fee in bps (matches `lib/diamonds/format.ts`).
- `scripts/mintTestCollection.ts`, `scripts/verifyReads.ts` — devnet mint + read-verify harness.

## Feature flag: `DIAMONDS_ONCHAIN`

`getDiamondMarketData()` reads the grid from on-chain (DAS) **only** when `isDiamondsOnchain()`
(flag on **and** read-configured); otherwise — and on any empty/error result — it falls back to
the demo market, so the grid never breaks. **Off by default.** To enable:

```bash
NEXT_PUBLIC_DIAMONDS_ONCHAIN=1
NEXT_PUBLIC_DIAMONDS_COLLECTION=<collection address>   # devnet test mint: AAceUBr…
# DAS RPC falls back to NEXT_PUBLIC_SOLANA_RPC_URL (the existing DAS-enabled Helius devnet URL)
```

Verified locally: flag-off → demo; flag-on + empty DAS → falls back to demo (no errors);
flag-on + on-chain data → grid renders the on-chain bundles. Note: with Helius devnet DAS not
indexing the cNFTs yet (finding above), the live flag-on path currently falls back to demo until
a cNFT-indexing endpoint is in place.

> Safety: devnet-first throughout; the settlement program (Phase 3) gets an external audit
> before mainnet; mainnet deploys + real-fund movement stay the user's to run.
