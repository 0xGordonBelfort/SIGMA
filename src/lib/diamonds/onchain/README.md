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
| **1** | DAS read verification | **VERIFIED ✅** — Helius devnet later indexed the collection; the reads + the full list→buy path are proven on devnet. |
| 2 | `transferV2` treasury → winner on a Vault win | not started |
| 3 | custom Anchor settlement program (delegate listing + 10/90 split) | **DONE ✅** — built, deployed + upgraded in place on devnet; list/buy/cancel + the audit-fix negative tests verified on devnet; internal adversarial audit + fixes F1–F8 (see [`program/THREAT_MODEL.md`](./program/THREAT_MODEL.md)). |
| 4 | harden + external audit + mainnet cutover (user-run) | not started |

### ✅ Resolved: Helius devnet DAS now indexes these cNFTs

Originally the Helius devnet indexer wasn't picking up these compressed-NFT trees (compression
indexing was mainnet-first), so the live DAS read was blocked. Helius later caught up — `getAsset`
/ `getAssetsByGroup` / `getAssetWithProof` now return the collection's 9 cNFTs on devnet, and the
full `list → buy` marketplace path is verified on devnet against DAS.

## Files (Phase 1)

- `config.ts` — cluster (**devnet default**), the `DIAMONDS_ONCHAIN` flag + `isDiamondsOnchain()`,
  DAS RPC (falls back to `NEXT_PUBLIC_SOLANA_RPC_URL`) + collection/tree/treasury env, tree params.
- `types.ts` — minimal DAS asset shapes + the `DiamondNft` domain type.
- `dasClient.ts` — JSON-RPC-over-fetch DAS reads (`getAssetsByOwner`, `getCollectionAssets`,
  `getAssetProof`) + `dasAssetToDiamond()` mapper. No SDK dependency.
- `market.ts` — **server-only** `fetchOnchainMarket()`: reads the settlement program's Listing
  PDAs (`listings.ts`) for the REAL ask + seller, joined with DAS metadata (tier/serial) → the
  grid `DiamondMarketData`. Returns empty on a real no-listings market, null on error.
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
flag-on + on-chain data → grid renders the real on-chain bundles. With Helius now indexing the
devnet collection, the flag-on path renders real Listing-PDA-driven bundles on devnet.

> Safety: devnet-first throughout; the settlement program (Phase 3) gets an external audit
> before mainnet; mainnet deploys + real-fund movement stay the user's to run.
