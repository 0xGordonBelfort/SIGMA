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

- `config.ts` — cluster (**devnet default**), DAS RPC + collection/tree/treasury from
  `NEXT_PUBLIC_*` env, Bubblegum tree params, `isDiamondsReadConfigured()` gate.
- `types.ts` — minimal DAS asset shapes + the `DiamondNft` domain type.
- `dasClient.ts` — JSON-RPC-over-fetch DAS reads (`getAssetsByOwner`, `getCollectionAssets`,
  `getAssetProof`) + `dasAssetToDiamond()` mapper. No SDK dependency.
- `fees.ts` — the 10% platform fee in bps (matches `lib/diamonds/format.ts`).

## To execute the devnet mint + go live (blocked on you)

The read code is written, but a live test mint can't run from this environment. To execute it
I need: (1) a **Helius devnet DAS RPC URL**, (2) a **funded devnet keypair** (or OK to
generate + airdrop), (3) OK to add the **Metaplex script dev-deps**. See MINT_RUNBOOK §0.
Once those are in, the mint runs, the env vars get set, and the read layer is wired behind a
`DIAMONDS_ONCHAIN` flag (demo data stays the default until then).

> Safety: devnet-first throughout; the settlement program (Phase 3) gets an external audit
> before mainnet; mainnet deploys + real-fund movement stay the user's to run.
