# diamonds-settlement — Anchor program

The on-chain settlement program for the Sigma Diamonds marketplace. Buying a
diamond moves real SOL (90% seller / 10% platform treasury) and transfers the
compressed-NFT to the buyer **atomically** in one instruction. Design rationale:
[`../SETTLEMENT.md`](../SETTLEMENT.md).

> **Status: DEPLOYED to devnet + config initialized (2026-06-23). The real
> Bubblegum v2 `transferV2` CPI is implemented AND verified end-to-end** (via
> `mpl-bubblegum` 2.1.1's `TransferV2CpiBuilder`). `scripts/test-buy.mjs` runs the
> full mint → delegate → list → **buy** flow against a local validator with the
> real Bubblegum/MPL-Core programs cloned from devnet, and asserts the atomic SOL
> 90/10 split + the cNFT `transferV2`/`ReplaceLeaf` + listing close all succeed.
> The program has since been upgraded in-place on devnet (same id) through the
> settlement-audit fixes (F1–F5; see [`../THREAT_MODEL.md`](../THREAT_MODEL.md)),
> with list→buy + the negative tests re-verified on devnet each time. It moves
> real funds on mainnet → **devnet-first, external audit before mainnet.**

## Deployed (devnet)

| | |
|---|---|
| Program id | `7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J` |
| Upgrade authority | `HmvhvxnusrwAuFUu3CDL2cZfbFedsVWC8v5Y3ta8prbp` (deploy wallet) |
| Config PDA | `AksbHvdUJwFge1pyHNEoG37EhXoo3fxt9RYrVqaAtfHu` |
| Treasury (fee recipient) | `3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa` |
| Fee | 1000 bps (10%) |
| Deploy tx | `4TstVpWG9zHh3t462Xz2B69GTCgzBpaMwJTWtvy3qsdzDvCwCaWdhQZ8ACzC3nsKyrp1eEJMbJHAsm4x4dN3TecJ` |
| `initialize_config` tx | `59ykNMmrQiLJttackaRVcuRFuCL1ycev9eyp4CxTEBEXJsWJR4gM8fNiw5EQahtNwWkYANkxbN86AtKc1A31sqJb` |
| CPI upgrade tx | `2VU1RuLXHtEasukf9ZGbG8kLCw25WQvU49M9rJMcDiD6PL1tfJNp2Ch3c1HVsyVX1R5828BoiU5rLkAYBek6PWgw` |
| **Verified `buy` on devnet** | `3YvnzYfUq3i8WTPLoFWqvdwocG9dWv4kCAzpE8k2UqboMNmeTJgp8sKtzPr39Wtynrb25tyVyvsMYmC8qzvnuF4E` (`BuyDiamond → TransferV2 → ReplaceLeaf`, 90/10 split + listing close) |

`update_config` verified live (treasury rotated and restored). The full
`scripts/test-buy.mjs` flow (mint → delegate → list → **buy**) passes on devnet.
**All four instructions are live and exercised.** Re-run via
`SOLANA_RPC_URL=<das-rpc> node scripts/test-buy.mjs`.

## Client (List + Buy), both live on devnet

DAS now indexes the collection on devnet (Helius caught up), so the **full
list → buy marketplace path is proven on devnet** — see the verified txs above.

Both surfaces are wired behind the `DIAMONDS_ONCHAIN` flag:

- **List** — `DiamondListModal` shows `DiamondListOnchainForm` (your owned
  diamonds from `getAssetsByOwner`, pick one + price) when the flag is on (else
  the demo `DiamondSellForm`). `useDiamondSettlement().listDiamond()` does it in
  ONE wallet-signed tx: `listFlow.ts` builds the Bubblegum `delegateV2` (leaf →
  Listing PDA) from DAS `getAssetWithProof`, converted to a web3 ix via
  `toWeb3JsInstruction`, combined with `list_diamond`.
- **Buy** — `DiamondAccountProvider.buy()` branches to
  `useDiamondSettlement().buyDiamond()` for real cNFT bundles. `buyArgs.ts`
  fetches the seller + cNFT accounts + leaf args from `getAssetWithProof`.

umi/mpl-bubblegum are lazy-imported in `buyArgs.ts` + `listFlow.ts`, so they stay
out of the default bundle. Both flows surface errors in the modal. End-to-end
proof scripts: `scripts/test-list-das.mjs` (list) + `scripts/test-buy-listing-das.mjs`
(buy a real listing). Note: a freshly-delegated leaf needs DAS to re-index
before its buy proof is fetchable — instant in practice, but the buy script polls
for it.

- **Grid** — when the flag is on, the marketplace shows REAL listings, not every
  owned cNFT. `listings.ts` reads the settlement program's `Listing` PDAs
  (`getProgramAccounts`, 89-byte accounts) for the actual price + seller, and
  `market.ts` joins each with DAS batch metadata (tier/serial) for the cards. 0
  listings = a real empty marketplace (not demo). `MyListings.tsx` shows the
  connected wallet's own listings with a **Cancel** (`cancel_listing` closes the
  PDA, rent refunded). Seed test listings with `scripts/seed-listings.mjs`.

## Why a separate workspace (and not Fable 5's)

This directory is its **own** Anchor workspace, deliberately isolated from the
repo-root one (which governs Fable 5's `programs/*`):

- The root `Cargo.toml` globs `members = ["programs/*"]`, which never matches
  this path.
- This dir's `Cargo.toml` declares its own `[workspace]`, so Cargo treats it as
  a workspace root and never climbs up to Fable 5's.

→ Building or editing here touches **zero** Fable 5 files. Run every `anchor` /
`cargo` command **from this directory**.

## Layout

```
program/
├── Anchor.toml                         # isolated; devnet; program id pinned
├── Cargo.toml                          # [workspace] root (isolates from Fable 5)
└── programs/diamonds-settlement/
    ├── Cargo.toml                      # anchor-lang 0.31.1 + mpl-bubblegum 2.1.1
    └── src/
        ├── lib.rs                      # #[program]: init_config · list · buy · cancel
        ├── constants.rs                # seeds + fee bps (lockstep with onchain/fees.ts)
        ├── math.rs                     # u128 fee_cut + split_price
        ├── state.rs                    # Config + Listing (InitSpace)
        ├── errors.rs                   # DiamondSettlementError
        ├── events.rs                   # ConfigInitialized/Listed/Sold/Cancelled
        └── cnft.rs                     # Bubblegum v2 transfer CPI (integration boundary)
```

## Instruction set

| ix | what it does |
|---|---|
| `initialize_config(treasury, fee_bps)` | one-time global `Config` PDA `[b"config"]`. Only the program's **upgrade authority** can call it (the context carries `program` + `program_data` and requires the signer to be that authority), and `fee_bps` must equal `DIAMOND_PLATFORM_FEE_BPS` (10%). |
| `update_config(new_treasury)` | change the fee recipient. **Authority-only**; rejects the zero pubkey. |
| `update_authority(new_authority)` | rotate the config authority. Authority-only; rejects the zero pubkey. |
| `set_paused(paused)` | pause or unpause `list_diamond` and `buy_diamond`. Authority-only; `cancel_listing` stays open. |
| `list_diamond(asset_id, price, args)` | creates `Listing` PDA `[b"listing", asset_id]` (seller, price) and, in the same instruction, delegates the leaf to it through a Bubblegum `delegateV2` CPI, which only the leaf's owner can sign. |
| `buy_diamond(asset_id, max_price, args)` | atomic: assert `price <= max_price` (slippage guard), buyer→seller 90% + buyer→treasury 10% (`system_program::transfer`), then Bubblegum `transferV2` to the buyer (Listing PDA signs as leaf delegate; proof in `remaining_accounts`), then closes the listing. |
| `cancel_listing(asset_id)` | seller closes the `Listing` PDA (rent back). A later transfer auto-resets the delegate, so a stale delegate is harmless. |

`args` = `{ root, data_hash, creator_hash, nonce, index }` fetched fresh per
purchase from DAS `getAssetWithProof` (never cached). The canopy-truncated proof
nodes ride as `remaining_accounts` (~4 nodes for our depth-15/canopy-11 tree).

## Mimicked from Fable 5 (study-only, never imported)

- `Config` PDA holds the treasury; `#[account(address = config.treasury)]`
  pins the fee recipient (sigma-launchpad `lib.rs:622`).
- `math::fee_cut` = `(amount as u128) * bps / 10_000`, floored (prediction-escrow
  `math.rs`); dust stays with the seller.
- Buyer→recipient SOL via `system_program::transfer` (sigma-launchpad buy).
- `#[derive(InitSpace)]` + `space = 8 + T::INIT_SPACE`; `#[error_code]`;
  `#[event]`/`emit!`; PDA bump stored in-account.
- **No** hold/refund/janitor machinery — the atomic settle needs no escrow.

## <a id="integration-boundary"></a>Integration boundary — the cNFT transfer CPI

`src/cnft.rs` now issues the real Bubblegum v2 `transferV2` via
`mpl_bubblegum::instructions::TransferV2CpiBuilder` (mpl-bubblegum 2.1.1), signing
as the Listing PDA (`invoke_signed`). The Listing PDA is passed as BOTH `authority`
and `leaf_delegate`; `leaf_owner` = seller, `new_leaf_owner` + `payer` = buyer; the
merkle proof rides in `remaining_accounts`. The crate supplies the discriminator,
account order, and arg encoding — no hand-rolled bytes. The program ids
(`mnoop…`, `mcmt6Yr…`) were verified verbatim against the crate's transferV2
defaults. It compiles for BPF (size-optimized to ~249 KB so an in-place upgrade
fits the existing programdata account).

Closed out on devnet (all done): the program is deployed + upgraded in place, DAS
(`getAssetWithProof`) indexes the devnet collection, and the full
`delegateV2 → list_diamond → buy_diamond` flow is verified on devnet via DAS — see
the "Verified buy on devnet" tx above, plus `scripts/verify-audit-fixes.mjs` /
`scripts/verify-f3-f4.mjs` (the audit-fix list/buy + negative tests).

## Hardening before mainnet (from the scaffold review)

An adversarial review of this scaffold confirmed three items. All three are now
fixed in code. [`../THREAT_MODEL.md`](../THREAT_MODEL.md) §7 holds the later
audit and the state of each of its findings (F1–F10).

1. **Slippage guard — FIXED.** `buy_diamond` takes `max_price_lamports` and
   rejects with `PriceExceedsMax` if the listing price is higher, so a seller
   can't cancel + re-list at a worse price between the buyer building the tx and
   it landing.
2. **Ownership check at `list_diamond` — FIXED (F2).** `list_diamond` runs the
   Bubblegum `delegateV2` CPI itself, which Bubblegum accepts only from the
   leaf's owner, and binds `asset_id` to that leaf. A wallet that does not own a
   diamond cannot create a listing for it.
3. **`initialize_config` is gated — FIXED (F1, F5).** It was first-caller-wins.
   It now requires the signer to be the program's upgrade authority, so the
   order and timing of deploy and init no longer matter, and it accepts only the
   canonical 10% fee, which no other instruction can change. Runbook: run
   `scripts/init-config.mjs` from the upgrade-authority wallet after the deploy
   and read the Config it prints before going further. The script compares the
   treasury and the fee itself; the authority line is for the operator to
   compare with the deploy wallet.

## Build & deploy (devnet)

Requires **Agave 4.0.x** (`agave-install init 4.0.3`) for the BPF compile.

> **Gotcha (verified here):** `anchor build` with anchor-cli 0.31.1 **reverts the
> active Agave to its bundled 2.1.0** mid-build (cargo 1.79), which then can't
> parse the modern `edition2024` dep tree (`crypto-common 0.2.2`). Also, Agave
> 4.0's platform-tools v1.53 renamed the BPF target `sbf-solana-solana →
> sbpf-solana-solana`, so mixing the 2.1.0 driver with v1.53 tools fails with
> "can't find crate for core". **Fix: build the BPF with `cargo build-sbf`
> directly** (an Agave tool that does NOT revert the toolchain), forcing v1.53.

```bash
cd src/lib/diamonds/onchain/program

# host type-check (safe path; no cNFT CPI):
cargo check -p diamonds-settlement

# BPF build — the working path (NOT `anchor build`):
agave-install init 4.0.3
cargo build-sbf --tools-version v1.53
#   → target/deploy/diamonds_settlement.so   (~249 KB, size-optimized)

# initial deploy (needs ~1.85 SOL rent in ~/.config/solana/id.json on devnet):
solana program deploy target/deploy/diamonds_settlement.so \
  --program-id target/deploy/diamonds_settlement-keypair.json \
  --url devnet

# upgrade in place (same command; needs ~1.74 SOL buffer rent transiently —
# refunded after — in the upgrade-authority wallet):
solana program deploy target/deploy/diamonds_settlement.so \
  --program-id target/deploy/diamonds_settlement-keypair.json --url devnet
```

The IDL (for discriminators) isn't needed by the client — `settlement.ts`
hardcodes the `sha256("global:<ix>")[..8]` discriminators. To regenerate it:
`anchor idl build` (host-only) or recompute as in this README.

The program keypair lives at `target/deploy/diamonds_settlement-keypair.json`
(gitignored). Program id: `7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J`.

## Not deployed to mainnet by tooling here

This program moves real SOL. It is built and tested on **devnet only** in this
workspace. Mainnet deploy + any real-fund movement stay a human-run step after an
external audit.
