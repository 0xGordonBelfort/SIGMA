# Sigma Diamonds — Settlement Layer Plan (Phase 3)

Status: **decisions locked (2026-06-21) → scaffolding.** This is the real-SOL piece — buying a
diamond moves money and transfers the cNFT. Highest-risk part of the feature; **devnet-first,
external audit before mainnet**, and I will not deploy to mainnet or move real funds (that stays
yours to run). The five open decisions (S1–S5) are now locked — see the bottom section.

Rule unchanged: **study Fable 5, never import/edit it.** The new program + client live in the
diamonds files (a new Anchor program dir + `onchain/`), mimicking the patterns below.

---

## The one insight that shapes everything

**A compressed NFT can't be escrowed coin-style.** A cNFT isn't a token in an account — it's a
32-byte leaf hash in a merkle tree; ownership is just a field hashed into the leaf. There's no
account to "move the NFT into." So the canonical cNFT-marketplace pattern (Tensor, Magic Eden)
is **delegation**, not escrow:

- To **list**, the seller keeps ownership and calls Bubblegum `delegateV2` to make a **program
  PDA the leaf's delegate** (a delegate can transfer on the owner's behalf; only one at a time;
  it auto-resets to the new owner after any transfer, so a sale self-clears the listing).
- To **settle**, our program — acting as that delegate — does, in **one atomic instruction**:
  pull the buyer's SOL → split 90% seller / 10% treasury → CPI the Bubblegum transfer to the
  buyer. All-or-nothing: the buyer can't get the NFT without the 10% landing, and can't pay
  without getting the NFT.

**Why a custom program (not Tensor/ME):** their on-chain programs enforce *their* fee to *their*
wallet — you can't inject a 90/10 split to *your* treasury through their buy ix. The 10% is only
non-bypassable if the SOL movement and the transfer live in one instruction *we* control.

---

## What we mimic from Fable 5 (fee model)

Straight from `sigma-launchpad` / `prediction-escrow` (study refs — never imported):

| Pattern | Fable 5 (ref) | Our settlement program |
|---|---|---|
| **Treasury enforcement** | `#[account(mut, address = config.platform_treasury)]` on the fee-bearing ix (`lib.rs:622`) | Same — a `Config` PDA holds `platform_treasury`; the settle ix hard-constrains the treasury account address, so fees can't be routed to a rogue wallet. |
| **Fee math** | `fee_cut = (amount * bps) / 10_000`, u128 intermediate, floored; dust stays put (`curve.rs:10-18`) | Identical helper. `PLATFORM_FEE_BPS = 1000` (10%). `fee = price*1000/10_000`; `seller = price − fee`. |
| **Atomic split at settle** | prediction-escrow `resolve` computes cuts from the pot and transfers to platform + creator *before* paying winners (`lib.rs:365-396`) | On `buy`: one ix transfers fee→treasury + remainder→seller, then CPIs the cNFT transfer. |
| **Single recipient (v1)** | entire fee → one `platform_treasury`; per-recipient splits are "future work" (`constants.rs:39`) | Same — all 10% to the treasury PDA for v1. Creator-royalty / referral splits deferred. |
| **TS ↔ Rust lockstep** | `fees.ts` numbers MUST mirror the Rust `constants.rs` (`fees.ts:44-49`) | `onchain/fees.ts` (`DIAMOND_PLATFORM_FEE_BPS=1000`, already exists) is the source of truth; the Rust `constants.rs` mirrors it. Changing one without the other breaks enforcement. |

Note: Fable 5's escrow *holds* SOL in a vault PDA and releases on resolve (a deposit→hold→settle
lifecycle, with refund-on-void + a janitor for stale-pending). We **don't need the hold/refund
machinery** — because the cNFT settle is a single atomic tx (no pending state), the buyer's SOL
is pulled and split in the same instruction that transfers the NFT. Simpler + safer.

---

## The cNFT transfer CPI (the hard part)

The settle ix CPIs **Bubblegum `transferV2`** with our program PDA signing (`invoke_signed`) as
`leaf_delegate`, `new_leaf_owner = buyer`. We minted into a **v2** tree, so the v2 stack:

- **Bubblegum**: `BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY`
- **Compression (v2)**: `mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW` (the MPL fork — *not* the SPL `cmtDvX…`; v1/v2 are not interchangeable)
- **MPL Noop** log-wrapper (v2 fork), **system program**, the **tree config** PDA, the **merkle tree** (mut), and the **MPL-Core collection** account (v2 requires it for plugin/royalty checks).
- **Args**: `root, data_hash, creator_hash, nonce, index` — pulled **live from DAS `getAssetWithProof`** per purchase (never cached; hashes change on metadata updates).
- **Merkle proof**: passed as **ordered `remaining_accounts`** (leaf→root). With our prod tree
  (**depth 15 / canopy 11**) only **4 nodes (128 bytes)** go on the wire — the canopy caches the
  rest on-chain, which is what leaves room in the 1232-byte tx for the SOL split + all the CPI
  accounts. The program reads `remaining_accounts.len()` dynamically (never hardcodes proof length).

**Hardest things to get right** (these are where settlement programs break):
1. **Stale proof / concurrency** — the tree root can change between building and landing the tx; fetch the proof fresh right before send and retry on root-mismatch (the concurrent merkle tree tolerates `maxBufferSize` concurrent changes).
2. **Proof account order** — one wrong/missing sibling = invalid root.
3. **Delegate signing** — `invoke_signed` seeds must match the PDA the leaf was actually delegated to, and the delegate flag must be set so Bubblegum checks the delegate (not owner) signature.
4. **v1/v2 program-id match** — mixing SPL vs MPL compression/noop fails. We're v2 (`mcmt…`).
5. **Front-run de-list** — the program must re-validate the Listing PDA (still open, price unchanged) inside the settle ix so a seller can't cancel mid-flight and still collect.
6. **Compute budget** — proof verification + CPI is heavy; prepend a `ComputeBudget` ix.

---

## The two flows

| Flow | Owner / signer | SOL | When |
|---|---|---|---|
| **Vault win** (treasury → winner) | treasury PDA signs as **leaf_owner** | **none** (it's a reward) | Phase 2 (simpler, no money) |
| **Secondary resale** (seller → buyer) | program PDA signs as **leaf_delegate** | **90% seller / 10% treasury** | **this layer** |
| **Primary sale** (treasury → buyer, optional) | treasury PDA signs as leaf_owner | buyer pays → treasury (split internal) | optional, reuses the settle ix |

The **90/10 split only makes sense with a third-party seller**, so the core settlement layer is
the **secondary resale** (matches the existing demo: SOL price, seller nets 90%, 10% platform).
Treasury→buyer reuses the same transfer mechanics with the treasury as owner.

---

## The new Anchor program (`src/lib/diamonds/onchain/program/`)

A standalone program in a **self-contained Anchor workspace** under the diamonds
folder — its own `Cargo.toml` (`[workspace]`) + `Anchor.toml`, sharing nothing
with and never editing Fable 5's root workspace (whose `members = ["programs/*"]`
glob never reaches this path). Instruction set:

- **`init_config`** (one-time) — set `platform_treasury` + `platform_fee_bps` (1000) in a `Config` PDA.
- **`update_config`** — change the fee-recipient treasury later (callable by the current treasury OR the authority; rejects the zero pubkey). Keeps S5's single-treasury model but makes the recipient mutable so you're not locked in.
- **`list`** — seller `delegateV2`'s the leaf to a per-asset **`Listing` PDA** (`[LISTING_SEED, asset_id]`) and writes `{ seller, price, asset_id }`.
- **`buy` / `settle`** — the atomic one: validate the listing → debit buyer `price` → `fee→treasury` (address-enforced) + `seller_payment→seller` → CPI `transferV2` (program PDA signs as delegate, `new_owner=buyer`, proof in remaining_accounts) → close the listing.
- **`cancel_listing`** — seller re-takes the delegate / closes the `Listing` PDA (program rejects `buy` once closed).

Client side (in `onchain/`, mimicking the existing hand-rolled-Borsh `programs.ts` pattern — no
Anchor runtime in the bundle): `useDiamondSettlement()` (list / buy / cancel) reusing the
`window.__diamondsWalletSigner__` bridge + the `sendInstructions` tx pipeline; a `settlement.ts`
instruction builder; `getAssetWithProof` for the proof. Wire the buy modal + `DiamondListingView`
Buy to this (replacing the front-end SOL-realism stub) behind the same `DIAMONDS_ONCHAIN` flag.

---

## Dependencies, rollout, safety

- **DAS dependency**: the buy flow needs the live merkle proof. The client uses DAS
  `getAssetWithProof` — which hits the **same Helius-devnet-DAS-not-indexing blocker** we
  deferred. For **program devnet testing** we can read the proof straight from the tree via the
  account-compression SDK (no DAS needed), so the program isn't blocked; only the production
  client UX needs DAS working.
- **Rollout**: write + deploy to **devnet** → test the atomic settle (list → buy → 90/10 lands →
  cNFT moves) with devnet SOL → **external security audit** → mainnet cutover (yours to run).
- **Safety**: this moves real SOL on mainnet and is largely irreversible. Audit is non-negotiable.
  I build + test on devnet only; I don't deploy programs to mainnet or move real funds.

## Locked decisions (2026-06-21)

All five locked to the recommended defaults. These are the binding spec for the build.

| # | Decision | **Locked** |
|---|---|---|
| S1 | Scope: secondary resale only, or also primary (treasury→buyer) sales? | **Secondary resale first** — the 90/10 marketplace. Primary (treasury inventory sales) deferred; the same settle ix will accommodate it later with the treasury as seller. |
| S2 | Is the 10% the whole take, or a separate creator royalty on top? | **10% is the whole take** for v1. No separate creator royalty. |
| S3 | Seller payout: direct lamport transfer in the settle tx, or a claim/pull step? | **Direct** — atomic lamport transfer inside the settle tx. Matches the demo. |
| S4 | Referrals / per-recipient fee split now or later? | **Later** — monolithic 10% → single treasury for v1 (mirror Fable 5's single-recipient model). |
| S5 | Treasury authority for fees: server hot wallet or program PDA? | **Program PDA** owns settlement; fees route to the `Config.platform_treasury` address (address-enforced). The Vault-win transfer treasury stays the guarded server wallet (D6) until maincut. |

### What this locks in for the build

- **One instruction set:** `init_config` · `list` (delegate + Listing PDA) · `buy` (atomic SOL-split + cNFT transfer CPI) · `cancel_listing`.
- **Fee:** `DIAMOND_PLATFORM_FEE_BPS = 1000` (10%), floored `(price * 1000)/10_000`, seller gets the remainder, **direct** in the settle tx.
- **Treasury:** a `Config` PDA holds `platform_treasury`; the settle ix hard-constrains that address. Single recipient.
- **No hold/refund/janitor** machinery — atomic settle means no pending state.
- **Secondary resale only** for v1; treasury-as-seller (primary) is a later reuse of the same ix.
