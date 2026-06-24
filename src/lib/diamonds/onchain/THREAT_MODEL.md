# Sigma Diamonds settlement program — invariants & threat model

> Status: **living document.** The invariants, trust assumptions, and per-instruction
> analysis below are derived directly from the program source. The **Findings** section is
> populated from the multi-agent adversarial review (in progress) and from the fixes that
> land in response. This doc is meant to be the starting artifact for the eventual external
> audit, and the checklist we re-run before any mainnet move.

Program: `programs/diamonds-settlement` · Anchor 0.31 · program id
`6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT` · **devnet, mainnet-bound, real funds.**

Companion docs: [`SETTLEMENT.md`](./SETTLEMENT.md) (architecture + the S1–S5 model),
[`README.md`](./README.md) (build/deploy), [`DESIGN.md`](./DESIGN.md) (collection/mint design).

---

## 1. What the program does

A custom compressed-NFT (Bubblegum v2 / MPL-Core) **secondary-sale settlement** program — NOT
Tensor/Magic Eden, because the 10% platform fee is only non-bypassable when the SOL split and
the cNFT transfer live in **one instruction we control**.

Eight instructions (reflects the F1–F10 fixes):

| Instruction | Who | Effect |
|---|---|---|
| `initialize_config` | the program **upgrade authority** (F1) | Creates the singleton Config PDA `[b"config"]`: `authority`, `treasury`, `platform_fee_bps` (pinned `== DIAMOND_PLATFORM_FEE_BPS`, F5), `paused=false`. |
| `update_config` | **authority only** (F7) | Repoints `treasury` (only). Rejects the zero pubkey. |
| `update_authority` | authority (F6) | Rotates `config.authority`. Rejects the zero pubkey. |
| `set_paused` | authority (F4) | Toggles `config.paused` (blocks list/buy; cancel stays open). |
| `list_diamond` | seller | Creates a Listing PDA `[b"listing", asset_id]` **and** delegates the leaf to it via an in-program Bubblegum `delegateV2` CPI — the on-chain proof the seller owns the leaf (F2). Binds `asset_id` to the leaf (F3) and `require`s `price ≥ MIN_PRICE_LAMPORTS` (F10). **No escrow.** |
| `buy_diamond` | buyer | Atomic: split buyer SOL 90% → seller / 10% → treasury via `system_program::transfer`, then CPI Bubblegum `TransferV2` (Listing PDA signs as leaf delegate) moving the leaf to the buyer; Listing PDA closes (rent → seller). Binds `asset_id` to the leaf (F3). |
| `cancel_listing` | seller (`has_one`) | Closes the Listing PDA (rent → seller). |

The **asset move** is a CPI into Bubblegum that proves the current leaf and rewrites it with
`new_leaf_owner = buyer` (see [`cnft.rs`](./program/programs/diamonds-settlement/src/cnft.rs)).
There is no SPL token to move — a diamond is a 32-byte leaf in a concurrent merkle tree.

---

## 2. Actors & assets

**Actors** (none trusted except where noted):
- **Authority** — the config admin set at init. Trusted to set the initial fee/treasury; can repoint treasury.
- **Treasury** — fee recipient. Can repoint itself.
- **Seller** — any wallet that lists an asset.
- **Buyer** — any wallet that buys.
- **Anyone** — an unprivileged attacker submitting arbitrary instructions/accounts.

**Assets at risk:**
- **Buyer SOL** (the sale price) — moved in `buy_diamond`.
- **The diamond cNFT** — moved in `buy_diamond`.
- **Platform fees** — the 10% cut routed to `treasury`.
- **Listing rent** — ~0.0015 SOL per listing, reclaimed to the seller on buy/cancel.
- **Protocol control** — the Config `authority`/`treasury` (fee stream + treasury repoint).

**Trust boundaries:** every account and instruction arg is attacker-controlled unless a
`#[account(...)]` constraint, a PDA seed, a signer requirement, or the Bubblegum CPI's own
leaf-hash validation pins it. The buyer supplies the merkle tree, the proof
(`remaining_accounts`), and the leaf args (`root`/hashes/`nonce`/`index`).

---

## 3. Invariants (the properties that must hold)

These are the security goals. Each is followed by *how* it's enforced; the audit checks
whether the enforcement is actually airtight.

- **INV-1 — Fee is enforced and cannot be redirected.** Every successful `buy_diamond` sends
  exactly `fee = floor(price · bps / 10_000)` to `config.treasury` and `price − fee` to
  `listing.seller`. *Enforced by:* `math::split_price`; `treasury` pinned `address = config.treasury`;
  split + asset-move in one atomic ix (`lib.rs:157–207`).
- **INV-2 — Atomic delivery (no pay-without-receive).** Buyer SOL leaves only if the cNFT
  transfer CPI succeeds in the same transaction. *Enforced by:* transaction atomicity — the
  `system_program::transfer`s and the Bubblegum CPI are in one instruction; a CPI failure reverts the lot.
- **INV-3 — Seller authenticity.** Proceeds + rent go only to `listing.seller`; the asset moves
  only *from* `listing.seller`. *Enforced by:* `seller` pinned `address = listing.seller`
  (`lib.rs:297`); `leaf_owner = seller` fed to the CPI, which validates the leaf hash includes that owner.
- **INV-4 — Ownership-at-settle.** `buy_diamond` succeeds only if `listing.seller` still owns the
  leaf **and** the Listing PDA is still its delegate. *Enforced by:* the Bubblegum leaf-hash
  recomputation (owner + delegate are inputs); a moved/undelegated asset → CPI fails → revert.
- **INV-5 — One open listing per asset.** At most one Listing PDA exists per `asset_id`.
  *Enforced by:* PDA seed `[b"listing", asset_id]` + `init`.
- **INV-6 — Price bound.** The buyer never pays more than `max_price_lamports`. *Enforced by:*
  `require!(price <= max_price_lamports)` (`lib.rs:153`).
- **INV-7 — Cancel authority.** Only `listing.seller` can cancel; rent returns to the seller.
  *Enforced by:* `has_one = seller` + `close = seller` (`lib.rs:333–334`).
- **INV-8 — Fee ceiling.** `platform_fee_bps ≤ MAX_FEE_BPS` (2000 = 20%), set at init, immutable
  thereafter. *Enforced by:* `require!` at init (`lib.rs:48`); no instruction mutates fee.
- **INV-9 — Treasury repoint is gated.** `treasury` changes **only via the `authority`** (F7), never
  to the zero pubkey. *Enforced by:* `update_config` `has_one = authority` + the zero-pubkey `require!`.
- **INV-10 — No custody.** The program holds no SOL and no assets; the Listing PDA holds only
  its own rent. *Enforced by:* design — buyer pays seller directly; no escrow account.
- **INV-11 — Admin is a single, rotatable authority.** `authority` is the sole admin (treasury
  repoint, pause, rotation); it can be rotated to a new key but never to the zero pubkey, and the
  rotation is authority-gated. *Enforced by:* `update_authority` `has_one = authority` + zero `require!`.
- **INV-12 — Fee is the canonical 10%.** `platform_fee_bps == DIAMOND_PLATFORM_FEE_BPS` at init (F5),
  so the on-chain split always matches `fees.ts`. *Enforced by:* `require!` at init.

---

## 4. Trust assumptions / things NOT enforced on-chain

These were the load-bearing assumptions the audit pressure-tested. **A1–A5 have since been CLOSED by
the F1–F10 fixes** (annotated below; see §7 for detail); A6 remains an operational decision.

- **A1 — `list_diamond` does not verify on-chain leaf ownership or delegation.** ⇒ was: **listing
  squatting / DoS**. **✅ CLOSED (F2)** — `list_diamond` now does the `delegateV2` CPI in-program, so
  a non-owner's list reverts.
- **A2 — `asset_id` ↔ transferred-leaf binding is indirect.** ⇒ was: relied on the delegate binding
  + honest client. **✅ CLOSED (F3)** — `list` + `buy` `require!` `get_asset_id(tree, nonce) ==
  asset_id`, so the program self-enforces "listed asset == moved leaf."
- **A3 — `initialize_config` trusts the deploy procedure.** ⇒ was: **init front-running**.
  **✅ CLOSED (F1)** — init is gated to the program's BPF upgrade authority.
- **A4 — The pause kill-switch has no setter.** ⇒ was: the kill-switch is inert. **✅ CLOSED (F4)** —
  `set_paused(bool)` (authority-only) added.
- **A5 — TS/Rust fee lockstep is manual.** ⇒ was: drift silently mismatches UI vs chain.
  **✅ CLOSED (F5)** — init pins `platform_fee_bps == DIAMOND_PLATFORM_FEE_BPS`, so the chain can't be
  off-spec.
- **A6 — Program mutability is operational.** Whoever holds the program upgrade authority can
  replace the logic; key custody / eventual immutability is a deploy-time decision, not enforced here.
  ⇒ **STILL OPEN** — the one remaining pre-mainnet decision (multisig / timelock / immutability); see §8.

---

## 5. The cNFT delegate model (the crux)

Because a diamond is a merkle leaf, the program cannot hold it in escrow. Instead:

1. **List:** the seller signs a Bubblegum `delegateV2` setting the **leaf delegate = the Listing
   PDA**, and calls `list_diamond` to record the price. The asset stays in the seller's ownership.
2. **Buy:** `buy_diamond` signs the `TransferV2` CPI **as the Listing PDA** (`invoke_signed` with
   seeds `[b"listing", asset_id, bump]`). Bubblegum v2 permits the leaf *delegate* to authorize a
   transfer. Bubblegum recomputes the leaf hash from `(owner=seller, delegate=ListingPDA, data/creator/
   asset_data hashes, nonce, index, flags)` and the supplied `root`+proof; a mismatch fails the CPI.
   A successful transfer auto-resets the delegate to the new owner, self-clearing the delegation.

**Why this is safe against theft (audit-confirmed):** to settle, the leaf presented must hash to a
tree leaf whose `owner == listing.seller` and `delegate == ListingPDA(asset_id)`. The Listing PDA is
unique per `asset_id`, and only the asset's owner could have delegated to it. So a buyer cannot
substitute an arbitrary *foreign* leaf — it wouldn't carry that delegate — and the SOL split is
independently address-pinned to `listing.seller`/`config.treasury`. **No third-party asset theft or
fund redirection exists** (verified against pinned `mpl-bubblegum` 2.1.1).

**Resolution of the open question (audit):** the binding is only *transitive* — the program itself
never asserts `get_asset_id(merkle_tree, nonce) == listing.asset_id` (Bubblegum's `TransferV2` takes
no `asset_id`; the leaf is identified solely by `(merkle_tree, nonce)`). The "listed asset ==
transferred asset" invariant is therefore enforced only by Bubblegum's delegate check **plus the
honest client** (which derives the buy args from the same on-chain `asset_id` it displays — see
`buyArgs.ts`/`market.ts`). An **honest buyer cannot be served a different leaf**. The residual is
**integrity, not theft**: a *self-dealing* seller can delegate a second leaf `B` to `ListingPDA(A)`
and have a colluding/self-owned buyer settle `B` against listing `A` — moving `B` while
`DiamondSold` emits `asset_id = A`. This forges the on-chain audit trail and enables wash/mislabel
trades, but harms no honest counterparty. See **F3**; the one-line fix makes `asset_id`
self-enforcing.

---

## 6. Per-instruction account-constraint map

`buy_diamond` (the critical path), context `lib.rs:281–324`:

| Account | Constraint | Note |
|---|---|---|
| `config` | `seeds=[b"config"], bump=config.bump` | canonical singleton; read-only |
| `listing` | `seeds=[b"listing", asset_id], bump, mut, close=seller` | binds asset_id; rent → seller |
| `buyer` | `Signer, mut` | pays SOL + CPI rent |
| `seller` | `SystemAccount, mut, address=listing.seller` | proceeds + rent recipient; also CPI `leaf_owner` |
| `treasury` | `UncheckedAccount, mut, address=config.treasury` | fee recipient; pinned |
| `tree_config`, `merkle_tree` | `UncheckedAccount, mut` | validated by Bubblegum during CPI |
| `core_collection` | `UncheckedAccount` | validated by Bubblegum |
| `log_wrapper`, `compression_program`, `bubblegum_program` | `address = <pinned id>` | spoof-proof program ids |
| `system_program` | `Program<System>` | |
| proof nodes | `remaining_accounts` (read-only, non-signer) | merkle proof |

The other contexts (`InitializeConfig`, `UpdateConfig`, `ListDiamond`, `CancelListing`) are mapped
in §3/§4's enforcement notes.

---

## 7. Findings

From the multi-agent adversarial review: **6 attacker lenses + a completeness critic, 79 agents, 36
raw findings**, each independently verified by two perspective-diverse skeptics (exploitability +
code-accuracy). The 36 deduplicate to the 10 distinct issues below; severities are **re-calibrated
here** (a few agents over-rated — most notably F3, see §5). **Status: all OPEN — flagged for review
before any fix lands.**

### 7.1 Summary

| ID | Severity | Kind | Issue | Status |
|----|----------|------|-------|--------|
| **F1** | **High** | exploit | `initialize_config` is unauthenticated → front-runnable on deploy to seize `authority` + `treasury` | ✅ Fixed (`9cf06e7`) — gated to the upgrade authority (structural) |
| **F2** | **High** | exploit (DoS) | `list_diamond` never checks leaf ownership → anyone can squat a Listing PDA and permanently block an asset from being listed | ✅ Fixed + **verified on devnet** (`1969d09`) — in-program `delegateV2` ownership proof |
| **F3** | **Medium** | integrity | `asset_id` not bound to the transferred leaf → forgeable sale events / wash-trade under seller self-dealing (no honest-buyer harm) | ✅ Fixed + **verified on devnet** — `buy` now `require!`s the binding |
| **F4** | **Medium** | safety-gap | Pause kill-switch is **inert** — no instruction can set `paused = true` | ✅ Fixed + **verified on devnet** — new `set_paused` (authority-only) |
| **F5** | **Medium** | hardening | On-chain fee is configurable to 20% and **not pinned** to the 10% constant; UI always shows 10% (couples with F1) | ✅ Fixed — init pins `platform_fee_bps == DIAMOND_PLATFORM_FEE_BPS` (structural) |
| **F6** | **Medium** | hardening | Admin lifecycle: no authority rotation; program upgrade authority is an unconstrained root of trust | ✅ Fixed + **verified on devnet** — new `update_authority`; upgrade-authority custody = pre-mainnet ops decision |
| **F7** | **Low** | hardening | The treasury key (not just authority) can repoint `config.treasury` | ✅ Fixed + **verified on devnet** — `update_config` is authority-only |
| **F8** | **Low** | hygiene | Dead errors (`CnftTransferNotWired`, `InvalidProof`) + stale `cnft-cpi-verified` gating comments; `init-if-needed` feature enabled but unused | ✅ Fixed — dead errors (+`FeeTooHigh`) + feature removed, comments refreshed (source-only) |
| **F9** | **Low** | telemetry | `listing_count` incremented on list but never decremented | ✅ Fixed — renamed `lifetime_listings` (clarifies it's a monotonic lifetime counter) |
| **F10** | **Info** | hardening | `core_collection` not address-pinned; no proof-length/compute bound; fee floors to 0 sub-10-lamport prices; listings have no expiry | ✅ Mostly fixed — min-price + proof-bound added (verified); `core_collection` pin + expiry deferred-by-design (see detail) |

### 7.2 Confirmed safe (negative results worth recording)

- **Payment half is airtight.** `seller` pinned `address = listing.seller`, `treasury` pinned
  `address = config.treasury` — no fund redirection or underpayment. Buyer pays exactly
  `listing.price`, split correctly.
- **Atomic delivery holds.** SOL split + cNFT CPI are one instruction; a CPI failure reverts the
  payment. **No pay-without-receive.**
- **Fee math is correct.** u128 intermediate, checked, floored; dust to the seller; no overflow.
- **Self-trade + slippage guards** function as intended (`buyer != seller`; `price ≤ max_price`).
- **No third-party theft.** The delegate model prevents an attacker from moving a leaf they don't
  own / aren't delegated for (Bubblegum validates owner + delegate against the proven leaf).

### 7.3 Detail

**F1 — Unauthenticated `initialize_config` (front-run on deploy).** `lib.rs:43–67` / context
`240–253`. `authority: Signer` has no `address` pin, no `program_data`/upgrade-authority check, no
hardcoded admin; the handler writes `config.authority`/`treasury`/`fee_bps` for whoever signs first.
Deploy and init are two non-atomic txs (per the runbook). On a fresh mainnet deploy an attacker can
race `initialize_config(treasury = ATTACKER, fee_bps = 2000)` between deploy and the operator's init;
the winner permanently owns the singleton Config (`init`, no re-init), collects all fees via the
`address = config.treasury` pin, and solely controls `update_config`. Irreversible — the operator
must redeploy under a new program id. *No existing user funds/assets at risk (deploy-phase only), but
total protocol-control + fee capture.* **Fix:** pass `program_data` and
`require_keys_eq!(program_data.upgrade_authority_address, authority.key())`, or hardcode
`EXPECTED_ADMIN` with `#[account(address = EXPECTED_ADMIN)]`; bundle deploy+init.
> **✅ FIXED.** `InitializeConfig` now carries `program` + `program_data` with constraints
> `program.programdata_address()? == Some(program_data.key())` and
> `program_data.upgrade_authority_address == Some(authority.key())`, so **only the BPF upgrade
> authority can initialize** — the front-run fails the constraint regardless of deploy/init timing.
> TS `buildInitializeConfigIx` + `init-config.mjs` updated to pass the accounts. (Existing devnet
> Config is already initialized; this protects the mainnet deploy / any fresh redeploy.) The
> fee-pinning half (F5) is deferred to the next pass.
> *Verification:* the gate is present in the upgraded devnet bytecode, but can't be exercised live —
> the singleton Config is already initialized, so any re-init fails on the `init` constraint before
> reaching the authority check. (A true runtime test needs a fresh program id; structural only here.)

**F2 — `list_diamond` doesn't verify leaf ownership → squatting DoS.** `lib.rs:101–128` / context
`263–279`. The context is only `{config, listing, seller, system_program}` — no tree/proof/CPI —
and the handler sets `listing.seller = signer` for *any* `asset_id`. The Listing PDA is `init`
(not `init_if_needed`), keyed by `asset_id` alone. An attacker reads any diamond's `asset_id` from
the public grid/DAS and calls `list_diamond(victim_asset_id, any_price)` with a throwaway wallet,
occupying the slot. Only `has_one = seller` can cancel and there is **no admin override**, so the
real owner's `list_diamond` reverts forever (`init` on an existing PDA). Cost: one rent deposit
(~0.0015 SOL) per asset to brick its listing slot. *DoS / griefing — no theft; the owner keeps the
cNFT and can transfer it, just can't list it here.* **Fix:** prove leaf control at list time (verify
the delegate via a Bubblegum CPI / passed proof, as `buy` does), and/or add an authority-gated
reaper that closes a Listing PDA whose on-chain delegate ≠ the PDA (un-settleable squat), returning
rent to the protocol.
> **✅ FIXED.** `list_diamond` now runs the Bubblegum `delegateV2` CPI *inside the instruction*
> (`cnft.rs::delegate_to_listing`): Bubblegum recomputes the leaf hash with `leaf_owner = the signing
> seller` and verifies it against the tree root + proof, requiring the owner's signature — so **a
> non-owner's `list_diamond` reverts** (no settleable squat). It also `require!`s
> `get_asset_id(merkle_tree, nonce) == asset_id`, binding the listing to the exact leaf (this closes
> the *list-side* of F3; the buy-side bind is still pending). The honest list→buy flow is unchanged
> (one wallet-signed tx); the client (`listFlow.ts`) now just fetches the proof + leaf args like
> `buyArgs.ts` instead of building a separate delegate ix.
> **✅ VERIFIED END-TO-END ON DEVNET** (program upgraded in-place, same id; `verify-audit-fixes.mjs`):
> (1) a non-owner's `list_diamond` REVERTS with no Listing PDA left behind; (2) the owner lists via
> the new single-ix flow; (3) the buyer settles it — treasury +exactly 10%, seller +≥90%, cNFT
> transferV2'd to the buyer, listing closed. (Listing now also needs a 400k compute budget — the
> CPI + proof verification exceeds the 200k default; added to `useDiamondSettlement.listDiamond`.)

**F3 — `asset_id` not bound to the transferred leaf (integrity).** `lib.rs:135–207`, `cnft.rs`. See
§5: the program never asserts `get_asset_id(merkle_tree, nonce) == listing.asset_id`. **Not
exploitable against an honest buyer** (their client builds the buy args from the displayed
`asset_id`); two attacker agents over-rated this as High by assuming a forced bait-and-switch, which
the cross-verification refuted. The real impact is **forgeable `DiamondSold` events / wash-trade
under seller self-dealing** (delegate a 2nd leaf `B` to `ListingPDA(A)`, settle `B` against listing
`A`). **Fix (cheap, high-value):** `require!(mpl_bubblegum::utils::get_asset_id(&merkle_tree.key(),
args.nonce) == listing.asset_id, WrongAsset)` — makes `asset_id` cryptographically authoritative.
> **✅ FIXED + VERIFIED ON DEVNET.** `buy_diamond` now `require!`s `get_asset_id(merkle_tree, nonce)
> == asset_id` (`WrongAsset`), so the program — not just the honest client + delegate check —
> guarantees "listed asset == asset moved" and the `DiamondSold` event can't be forged. `list_diamond`
> already bound the sell side (F2). `verify-f3-f4.mjs`: a buy with a mismatched nonce reverts with
> `WrongAsset` (listing left intact); the correct buy still settles. No honest-flow change.

**F4 — Inert pause kill-switch.** `state.rs:21`, checked at `lib.rs:106,141`. `Config.paused` is
read by `list`/`buy` but **no instruction sets it `true`** (`update_config` only touches `treasury`).
The documented emergency stop cannot be activated. **Fix:** add an authority-gated `set_paused(bool)`.
> **✅ FIXED + VERIFIED ON DEVNET.** New `set_paused(bool)` instruction, gated to the config
> `authority` (`has_one = authority`); cancel stays available while paused so sellers can always exit.
> `verify-f3-f4.mjs`: pausing makes `list` revert, unpausing restores it; `config.paused` flips as
> expected. (Client: `buildSetPausedIx` + `useDiamondSettlement.setPaused`.)

**F5 — Fee not pinned; UI/chain can diverge.** `constants.rs:19` vs `lib.rs:48–56,158`.
`DIAMOND_PLATFORM_FEE_BPS = 1000` is decorative — `initialize_config` stores the caller's
`platform_fee_bps` arg (bounded only by `MAX_FEE_BPS = 2000`) and `buy` splits on
`config.platform_fee_bps`. `fees.ts` hardcodes 10%, so an off-spec init (or an F1 attacker setting
2000) makes the UI show 10% while the chain takes up to 20% — sellers silently underpaid. **Fix:**
`require!(platform_fee_bps == DIAMOND_PLATFORM_FEE_BPS)` at init (folds into the F1 hardening), or
have `fees.ts` read `config.platform_fee_bps`.
> **✅ FIXED.** `initialize_config` now `require!`s `platform_fee_bps == DIAMOND_PLATFORM_FEE_BPS`
> (`FeeNotCanonical`), so the program can't be initialized off-spec — the on-chain split always
> matches the 10% the UI shows. Structural only (like F1): the live Config is already initialized at
> 1000 bps and can't be re-initialized to test it, but the check is in the deployed bytecode.

**F6 — Admin lifecycle hardening.** No way to rotate `authority` (a lost/compromised authority key
is permanent); the program **upgrade authority** is the de-facto root of trust and is unconstrained
on-chain (key-custody / multisig / timelock / eventual immutability is a deploy decision). **Fix:**
add gated authority rotation; decide upgrade-authority custody before mainnet (see checklist).
> **✅ FIXED (rotation) + VERIFIED ON DEVNET.** New `update_authority(new_authority)` instruction,
> authority-only (`has_one = authority`), rejects the zero pubkey. `verify-f6-f10.mjs`: rotated
> A→B→A and confirmed a non-authority can't rotate. The **upgrade-authority custody** half is
> operational, not code — tracked as a pre-mainnet decision in the checklist below (multisig /
> timelock / eventual immutability).

**F7 — Treasury key can repoint fees. ✅ FIXED + VERIFIED ON DEVNET.** `update_config` is now
**authority-only** — the `UpdateConfig` context uses `has_one = authority` and the handler dropped the
old "treasury OR authority" check (it still rejects the zero treasury). A compromised treasury key can
no longer divert fees; the authority is the single admin, and is itself rotatable (F6), so the
"don't get locked in" intent still holds. `verify-f6-f10.mjs`: the authority can repoint the treasury;
a non-authority (which now includes the treasury) is rejected.

**F8 — Dead code / stale wiring signals.** `errors.rs` (`CnftTransferNotWired`, `InvalidProof`
unused), stale `cnft-cpi-verified` / "not wired" comments in `useDiamondSettlement.ts` (the buy path
is proven on devnet), and `init-if-needed` enabled in `Cargo.toml` but unused (a footgun — remove
it). **Fix:** delete the dead errors + feature; refresh the comments.
> **✅ FIXED.** Removed `CnftTransferNotWired` + `InvalidProof` from `errors.rs` — and `FeeTooHigh`
> too, which the F5 fee-pin had just made dead (its only use became `FeeNotCanonical`). Dropped the
> `init-if-needed` feature from `Cargo.toml` (no `init_if_needed` constraint exists). Rewrote the
> stale "forward-looking / `cnft-cpi-verified` / not-wired / deferred-indexing" comments in
> `settlement.ts`, `useDiamondSettlement.ts`, `buyArgs.ts` to reflect that the buy path is proven on
> devnet (the `cnft-cpi-verified` feature was a phantom — it never existed). Removing the variants
> renumbers the Anchor error codes after them (cosmetic — nothing hard-codes error numbers; the verify
> scripts match by name). Source-only cleanup, no behavior change → **no redeploy needed** (the
> deployed program is functionally identical; the cleanup rides the next real deploy, e.g. F6/F7).
> Program rebuilds clean; client tsc-clean.

**F9 — `listing_count` never decremented.** Incremented at `lib.rs:173–176` (init at `:61`); not touched by buy/cancel. It's a
lifetime counter, but the name reads like "active listings." **Fix:** rename to `lifetime_listings`
(or decrement, or document).
> **✅ FIXED.** Renamed `Config.listing_count` → `lifetime_listings` (byte-compatible u64, same
> offset — no migration) with a doc-comment clarifying it's a monotonic lifetime counter, NOT the
> active-listing count (query the Listing PDAs for that). `init-config.mjs`'s decode label updated.

**F10 — Info / minor hardening.** `core_collection` is an unpinned `UncheckedAccount` (Bubblegum
validates it against the leaf, but pinning to `DIAMONDS_COLLECTION` is cheap defense-in-depth); no
bound on `remaining_accounts` proof length / no in-program compute budget; fee floors to 0 for
sub-10-lamport prices (irrelevant at real prices); listings have no expiry (`created_at` recorded,
never enforced).
> **✅ MOSTLY FIXED + (price guard) VERIFIED ON DEVNET.** Added `MIN_PRICE_LAMPORTS` (1000) — `list`
> now `require!`s `price >= MIN_PRICE_LAMPORTS` (closes the fee-floors-to-0 edge; `verify-f6-f10.mjs`
> confirms a sub-min list reverts). Added `MAX_PROOF_NODES` (32) — `list` + `buy` `require!`
> `remaining_accounts.len() <= 32` so a caller can't pad the tx with junk (32 ≥ any real
> canopy-truncated proof). The in-program compute budget is a client concern (already a 400k
> `ComputeBudget` ix on list + buy). **Deferred by design:** (a) pinning `core_collection` — Bubblegum
> already validates it against the leaf's collection hash; an explicit pin needs a `Config.collection`
> field (an account migration, since Config is already initialized), so it's folded into the mainnet
> Config design. (b) listing expiry — listings are seller-cancellable anytime; a forced expiry is a
> product policy, not a security fix, so it's intentionally not added.

---

## 8. Pre-mainnet checklist (draft)

F1–F10 are all addressed (see §7); the items below track what's *left* before mainnet.

- [x] All §7 findings F1–F10 fixed or explicitly deferred-by-design — **done** (F2/F3/F4/F6/F7/F10
  verified on devnet; F1/F5 structural).
- [x] `initialize_config` gated to the upgrade authority (A3/F1); ✅ pause reachable (A4/F4); fee
  pinned to `fees.ts` (A5/F5).
- [ ] **THE remaining pre-mainnet blocker — program upgrade-authority custody decided** (A6: multisig
  / timelock / eventual immutability). Currently a single deploy-wallet key.
- [ ] Decide the production Config design (e.g. a `collection` field to pin `core_collection`, F10).
- [ ] Re-mint / re-deploy against the production tree + collection; re-run the verify scripts on the
  fresh deploy (the audit-fix verifications ran against the devnet program in place).
- [ ] Every INV-* re-verified against the final code.
- [ ] Independent external audit completed against this document.
