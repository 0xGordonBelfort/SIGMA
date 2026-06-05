# Prediction Escrow Program — Design Doc

**Status:** Architecture proposal for review. **No Rust written yet** — review this
first. Companion to `PREDICTIONS_V3_SPEC.md` (the product side, already shipped
through Phase 2 + the additive DB migration).

**Goal:** a trustless, non-custodial, **Solscan-verifiable** on-chain escrow for
**parimutuel** prediction markets. Users bet **SOL or USDC**; winners split the
pot minus a **5% fee (4% platform / 1% creator)**; **SOL & BTC** price markets
resolve trustlessly from **Pyth on-chain**; host/community markets resolve via an
authority. The program never lets anyone (including us) touch user stakes except
to pay winners, fees, and refunds.

---

## 0. Decisions locked in
- **Location:** new Anchor program at **`programs/prediction-escrow/`** in this
  repo (establishes the first Anchor workspace here — `Anchor.toml` + a Cargo
  workspace). When the existing `sigma` program source lands, we fold it into the
  same workspace (separate program IDs, shared `Anchor.toml`).
- **v1 Pyth feeds:** **SOL/USD** and **BTC/USD**.
- **Engine:** parimutuel (shared pot). **Currencies:** SOL + USDC.
- **Fees:** 4% platform + 1% creator, taken at resolution.
- **Durations:** 5 min – 24 h (300–86,400 s), enforced on-chain.

> ⚠️ **Gating (not code):** real-money markets need a **security audit** of this
> program + a **legal review** (KYC / geo) before mainnet. Devnet drafting can
> proceed without them.

---

## 1. Tech & workspace layout
```
programs/
  prediction-escrow/
    Cargo.toml
    src/
      lib.rs            // program entry + instruction handlers
      state.rs          // Config / Market / Position accounts
      events.rs         // emit! event structs
      errors.rs         // custom error codes
      math.rs           // parimutuel payout (u128, checked)
      pyth.rs           // price-account read + freshness/confidence guards
Anchor.toml             // workspace (this program now; + sigma later)
```
- **Framework:** Anchor (Rust). **SPL Token** for USDC. **Pyth** via
  `pyth-solana-receiver-sdk` (the modern "pull" price-feed accounts) — see §5.
- **Client:** the Next.js app builds **unsigned** txs for the user's Privy wallet
  to sign (same non-custodial pattern as the launchpad `useSigma`). We can read
  the program with raw `@solana/web3.js` (matching the sigma client style) or add
  `@coral-xyz/anchor`; TBD in §11.

---

## 2. Accounts (on-chain state)

### `Config` — global singleton, PDA `["config"]`
| field | type | notes |
|---|---|---|
| `authority` | Pubkey | admin (multisig recommended) — updates params, never user funds |
| `platform_wallet` | Pubkey | receives the 4% platform fee |
| `platform_fee_bps` | u16 | default 400; capped (see §7) |
| `creator_fee_bps` | u16 | default 100 |
| `usdc_mint` | Pubkey | the accepted USDC mint (validated on USDC bets) |
| `paused` | bool | blocks `create_market` + `place_bet` only (claims always allowed) |
| `market_count` | u64 | monotonic id source for new markets |
| `bump` | u8 | |

### `Market` — PDA `["market", market_id.to_le_bytes()]`
| field | type | notes |
|---|---|---|
| `market_id` | u64 | from `Config.market_count` |
| `creator` | Pubkey | receives the 1% creator fee |
| `currency` | enum `{ Sol, Usdc }` | |
| `resolution` | enum `{ PricePyth, Host, Community }` | |
| `pyth_feed` | Pubkey | the price-update account (PricePyth only) |
| `comparator` | enum `{ Gte, Lte }` | "price ≥/≤ threshold → YES" |
| `threshold_e6` | i64 | threshold in USD scaled to 1e6 (compared after normalizing Pyth expo) |
| `resolver` | Pubkey | authority allowed to resolve Host/Community markets |
| `closes_at` | i64 | unix; no bets after this |
| `resolves_at` | i64 | unix; resolvable after this (`> closes_at`, enforced) |
| `resolved_at` | i64 | 0 until resolved |
| `status` | enum `{ Open, Resolved, Voided }` | |
| `winning_side` | enum `{ None, Yes, No }` | |
| `pool_yes` | u64 | total staked YES (base units) |
| `pool_no` | u64 | total staked NO |
| `fee_total` | u64 | platform+creator fee taken at resolve (snapshot) |
| `bump`, `vault_bump` | u8 | |

### Escrow vault — holds the pot, owned by the program
- **SOL:** PDA `["vault", market]` as a **SystemAccount**; holds lamports. Its
  **rent-exempt minimum is tracked and never paid out** (only `pool_yes+pool_no`
  is the distributable pot).
- **USDC:** an **SPL token account** at `["vault", market]` whose authority is the
  market/vault PDA. Decimals = 6.

### `Position` — PDA `["position", market, user, side]`
One per (market, user, side) — a user may hold both a YES and a NO position.
| field | type | notes |
|---|---|---|
| `market` | Pubkey | |
| `user` | Pubkey | |
| `side` | enum `{ Yes, No }` | |
| `amount` | u64 | total staked on this side (base units) |
| `claimed` | bool | true after payout or refund |
| `bump` | u8 | |

This Position **is the bet record** — it's what the user "verifies on Solscan,"
and what `claim` pays out against.

---

## 3. Instructions

1. **`initialize_config`** *(authority, one-time)* — sets `platform_wallet`,
   fee bps, `usdc_mint`. Creates the `Config` PDA.
2. **`update_config`** *(authority)* — fee bps (capped), `platform_wallet`,
   `paused`, `usdc_mint`. **Cannot touch markets or user funds.**
3. **`create_market`** *(creator)* — args: currency, resolution, pyth_feed?,
   comparator?, threshold_e6?, closes_at, resolves_at, resolver?. Validates
   `300 ≤ resolves_at − created ≤ 86_400`, `closes_at < resolves_at`,
   `!paused`, and (PricePyth) that `pyth_feed` is an allowed SOL/BTC feed.
   Inits `Market` + the empty vault. Optional small **creation rent/fee**
   (TBD §11). Emits `MarketCreated`.
4. **`place_bet`** *(bettor)* — args: side, amount. Requires `status==Open`,
   `now < closes_at`, `amount ≥ MIN_BET`. Transfers `amount` from the user into
   the vault (System transfer for SOL / SPL transfer for USDC). Inits-or-adds the
   `Position`. Increments `pool_yes`/`pool_no`. **State is updated before/with the
   transfer; all math is `checked_*`.** Emits `BetPlaced`.
5. **`resolve`** *(permissionless for PricePyth; `resolver` only for Host/Community)* —
   requires `now ≥ resolves_at`, `status==Open`.
   - **PricePyth:** load the passed Pyth price-update account; assert its key ==
     `market.pyth_feed`; read price/expo/publish_time/conf; **freshness** (publish
     within `MAX_STALENESS` of `resolves_at`) + **confidence** (`conf/price ≤
     MAX_CONF_RATIO`) guards. Normalize to 1e6, compare to `threshold_e6` per
     `comparator` → `winning_side`. On stale/low-confidence → **void** (or leave
     Open for retry within a window; TBD §11).
   - **Host/Community:** signer must be `market.resolver`; passes the outcome.
   - **One-sided guard:** if `pool_yes==0 || pool_no==0` → `status=Voided`, **no
     fee** (everyone refunds).
   - Else: `fee_total = (pool_yes+pool_no) * (platform_bps+creator_bps)/10_000`;
     transfer platform & creator cuts from the vault to `platform_wallet` /
     `creator`; set `winning_side`, `resolved_at`, `status=Resolved`. Emits
     `MarketResolved` / `MarketVoided`.
6. **`claim`** *(winner)* — requires `status==Resolved`, `position.side ==
   winning_side`, `!claimed`. `payout = amount * (pot − fee_total) / winning_pool`
   (u128 intermediate, floor). Transfers payout from vault to user;
   `claimed=true`. Emits `PayoutClaimed`. *(Losers' positions stay unclaimed —
   their stake already funded the pot.)*
7. **`claim_refund`** *(any bettor, voided market)* — requires `status==Voided`,
   `!claimed`. Refunds `position.amount`; `claimed=true`. Emits `RefundClaimed`.
8. **`close_market`** *(authority, optional/janitorial)* — after `resolves_at +
   GRACE` and once economically empty, sweep rounding **dust** (not user funds)
   and reclaim vault rent. Emits `MarketClosed`.

**Pull (claim) model, not push:** payouts/refunds are pulled per-winner (one tx
each) so `resolve` is O(1) — no unbounded loop paying N winners (which would hit
compute limits / be grief-able).

---

## 4. Parimutuel payout math
```
pot            = pool_yes + pool_no
fee_total      = pot * (platform_fee_bps + creator_fee_bps) / 10_000   // at resolve
distributable  = pot - fee_total
winning_pool   = (winning_side == Yes) ? pool_yes : pool_no
payout_i       = position_i.amount * distributable / winning_pool       // floor
```
- All intermediates in **u128**, `checked_mul`/`checked_div`; final back to u64.
- **Dust:** floor division leaves a tiny remainder in the vault; swept by
  `close_market`. Never blocks claims.
- Live "odds" shown in the UI = `distributable / winning_pool` (computed
  off-chain from the mirrored pools; not needed on-chain).

---

## 5. Pyth integration (SOL & BTC)
- Use **`pyth-solana-receiver-sdk`** — the modern Pyth "pull" model where a price
  **update account** carries a verified `PriceUpdateV2` for a given **feed id**.
- `Market.pyth_feed` stores the **price-update account** address for the market's
  asset; `resolve` takes it as an account and:
  1. asserts the passed account == `market.pyth_feed`,
  2. reads `price`, `exponent`, `publish_time`, `conf`,
  3. **freshness:** `|publish_time − resolves_at| ≤ MAX_STALENESS` (e.g. 60 s),
  4. **confidence:** `conf * 10_000 / price ≤ MAX_CONF_BPS` (e.g. ≤ 50 bps),
  5. normalize price to **1e6** USD (handle negative expo) and compare to
     `threshold_e6` per `comparator`.
- v1 feed ids (to confirm): **SOL/USD** and **BTC/USD** Pyth feeds. The
  off-chain resolver cron is responsible for posting/refreshing the price update
  near `resolves_at` so a fresh value exists when `resolve` runs.
- Stale/low-confidence at resolve → **void** (fairest) — refund everyone.

---

## 6. Off-chain integration (this app)
- **Bet:** client builds an unsigned `place_bet` tx → Privy wallet signs → submit.
  We record `depositTxHash` (the migration column) for idempotency + Solscan.
- **Resolve:** a Vercel/worker **cron** (mirroring the launchpad crons) scans
  `PredictionMarket where engine=PARIMUTUEL, status=OPEN, resolvesAt <= now`,
  (PricePyth) posts a fresh Pyth update, and calls `resolve`. Writes
  `resolveTxHash`, `winningSide`, `voided`, `feePlatformRaw`/`feeCreatorRaw`.
- **Claim:** client builds `claim`/`claim_refund` → user signs → `claimTxHash`,
  `payoutRaw` recorded.
- **Mirror/indexer:** a listener (same shape as the launchpad indexer) mirrors the
  events below into the **already-migrated** `PredictionMarket`/`PredictionBet`
  columns (`escrowAddress`, pools, `depositTxHash`, `betPda`, `winningSide`,
  `payoutRaw`, `claimTxHash`, …) so the UI is fast. On-chain remains source of truth.

---

## 7. Fees & limits
- `platform_fee_bps` (400) + `creator_fee_bps` (100), in `Config`, **capped**
  (e.g. total ≤ 1_000 bps = 10%) so a misconfig can't rug bettors.
- Fees taken **only at resolve**, **only on two-sided** markets (voids pay no fee).
- `MIN_BET` (per currency) to keep dust/spam down. Optional `create_market` fee.

---

## 8. Security & threat model
| Risk | Mitigation |
|---|---|
| **Custody / rug** | Funds live only in the vault PDA; program can move them **only** for payouts, fees, refunds, dust. **No admin instruction can withdraw user stakes.** |
| **Resolution front-running** | Betting closes at `closes_at` **before** `resolves_at` (buffer enforced) so nobody snipes a near-certain outcome at T-1s. |
| **Oracle manipulation / staleness** | Only the market's configured Pyth feed; **freshness + confidence** guards; stale/uncertain → void. |
| **One-sided pot** | Hard **void + full refund** (else free money). |
| **Integer overflow / rounding** | u128 intermediates, `checked_*`, floor payouts, dust swept — never blocks a claim. |
| **Double claim** | `Position.claimed` flag, set atomically with transfer. |
| **Pause abuse** | `paused` blocks new markets/bets but **never** claims/refunds — users can always exit. |
| **Authority compromise** | `authority` = **multisig**; can only tune fees/pause/platform wallet, never user funds. Host markets resolved only by `market.resolver`. |
| **USDC spoofing** | Validate `mint == config.usdc_mint`; use ATAs; correct decimals. |
| **Rent griefing** | Vault rent-exempt minimum excluded from the pot; reclaimed via `close_market`. |
| **Re-init** | PDA seeds + Anchor `init` guards prevent re-initialization. |

---

## 9. Events (`emit!`) — for the off-chain mirror
`ConfigUpdated`, `MarketCreated{ market, creator, currency, resolution, pyth_feed, comparator, threshold_e6, closes_at, resolves_at }`, `BetPlaced{ market, user, side, amount, pool_yes, pool_no }`, `MarketResolved{ market, winning_side, pot, fee_total, resolved_at }`, `MarketVoided{ market, reason }`, `PayoutClaimed{ market, user, amount }`, `RefundClaimed{ market, user, amount }`, `MarketClosed{ market }`.

---

## 10. Testing & rollout
1. **Anchor localnet tests** — happy path, one-sided void, double-claim guard,
   fee math, freshness/confidence voids (mock Pyth), pause behavior.
2. **Devnet** — real Pyth SOL/BTC feeds, end-to-end create → bet → resolve →
   claim, wired to the app + the events mirror.
3. **Audit** + **legal review** → **mainnet** (gated).

**Program phasing:** v1 = `PricePyth` (SOL/BTC) + `Host`, SOL+USDC, claim model.
v2 = `Community`/governance resolver, more feeds, batched-claim helper.

---

## 11. Open questions for your review (before any Rust)
1. **Market id:** `Config.market_count` counter (chosen above) vs client-provided
   keypair/seed. Counter is simplest + collision-free — OK?
2. **SOL + USDC both at launch**, or **USDC-only** first (simpler, one transfer
   path)?
3. **Stale-oracle behavior:** hard **void**, or leave `Open` for a retry window
   before voiding?
4. **`create_market` fee** — none, or a small flat SOL fee (anti-spam)?
5. **`resolver` for Host markets** — the market `creator`, or a dedicated
   platform/governance key?
6. **Min bet** per currency (e.g. 0.01 SOL / 1 USDC)?
7. **Anchor client** in the app (`@coral-xyz/anchor`) vs **raw web3.js** to match
   the existing sigma client style?
8. **Authority** = a Squads/multisig from day one? (Strongly recommended.)

Answer these (plus drop the sigma program source so I can match its conventions),
and I'll write the Rust as a reviewed first draft for your auditor.
</content>
