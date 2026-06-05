# Predictions V3 — Real-Money Parimutuel (Spec)

**Status:** Phases 1–2 in progress (schema + UI). Phases 3–5 gated on the on-chain
escrow program + legal review. This document is the source of truth.

**Decisions locked in:**
- **Real money from day one** — users bet **SOL or USDC** and win real funds.
- **Custody: Option A — on-chain escrow program.** Trustless, non-custodial,
  every bet + payout **verifiable on Solscan**. We're getting a platform audit
  anyway, so we do this properly from the start.
- **Engine: simple parimutuel (shared pot).** "Winners split the pot minus 5%."
- **Fee: 5% of the pot at resolution → 4% platform + 1% market creator.**
- **Market types (multiple):**
  - **PRICE_PYTH** — crypto price markets auto-resolved on-chain from a Pyth
    price account (flagship, fully trustless).
  - **LIVE_SOCIAL** — quick social / live-stream markets (host- or community-
    resolved) that spawn inside Live rooms and Communities.
  - (later) **HOST**, **COMMUNITY** as explicit resolution variants.
- **Duration: a slider, any length 5 minutes → 24 hours** (no fixed presets).
- **Points-only is dropped.** Real money only.

> ⚠️ **Legal:** real-money prediction markets are commonly regulated (gambling /
> derivatives / money-transmission). This needs legal counsel before Phase 3 and
> will likely require **KYC + geo-restrictions**. Not a coding task — but it gates
> launch alongside the program.

---

## 1. Parimutuel mechanics

A market has two pools in **one currency** (SOL or USDC, chosen at creation):
`poolYes` and `poolNo`. Total pot `P = poolYes + poolNo`.

On resolution to winning side `W`, **winners split the whole pot minus 5%**,
pro-rata to stake:

```
fee        = 5% × P           (= 4% platform + 1% creator)
distributable = 0.95 × P
payout_i   = (stake_i / winningPool) × distributable
```

- Live "odds"/multiple shown per side = `0.95 × P / sidePool` (what it pays if it
  resolved now). Equal pools ≈ **1.9×**.
- **Void / refund (fairness backstop):** if a side has **no bets** at close, or the
  market can't be settled (feed stale/unavailable) → **VOIDED, 100% refund, no
  fee.** A rake is only taken on a genuine two-sided resolution.
- **Resolution timing buffer:** betting closes a short window **before** the
  resolve time so nobody can snipe a near-certain outcome at the last second.

## 2. On-chain escrow program (Option A)

A minimal Anchor program (separate repo, audited). Per-market escrow PDA.
Bets + payouts are real Solana transactions (Solscan-verifiable).

- `place_bet(market, side, amount)` — user's wallet transfers SOL/USDC into the
  escrow PDA; pools tracked on-chain; emits a `BetPlaced` event. A per-bet PDA (or
  position record) lets the user later claim.
- `resolve(market)` — permissionless after `resolvesAt`.
  - **PRICE_PYTH:** reads the **Pyth price account on-chain** at resolve time
    (with publish-time + confidence guards; stale → void). Picks the winner
    trustlessly, no oracle authority.
  - **LIVE_SOCIAL / HOST / COMMUNITY:** a resolution authority (host, or a
    governance/multisig) submits the outcome.
  - Pays the **4% platform + 1% creator** fees to their wallets, snapshots the
    winning pool + total, emits `Resolved`.
- `claim(market, betPda)` — each winner **pulls** their pro-rata payout (pull
  model: one tx per winner, no gas-bomb of pushing to N winners). Voided markets
  expose a `refund` claim.

**Off-chain role (what this app does, never custodies keys / moves funds):**
- Build **unsigned** `place_bet` / `claim` transactions for the user's wallet to
  sign (same pattern as the launchpad).
- An **indexer/listener** mirrors on-chain events into Postgres (pools, bets,
  resolution, payouts) so the UI is fast — analogous to the launchpad indexer.
- A **resolve trigger** (cron) calls the permissionless `resolve` after
  `resolvesAt` for markets that haven't been resolved yet.

## 3. Resolution engine (Pyth)

- **On-chain (PRICE_PYTH):** the program reads the Pyth price account directly →
  trustless. We store the market's **Pyth feed id**, comparator (`≥`/`≤`), and
  threshold; the program compares at resolve time.
- **Off-chain mirror:** the app can read **Pyth Hermes (HTTP)** to preview the
  current price on the card ("SOL $172.4 — needs ≥ $180"). Display only; the
  on-chain read is the source of truth.

## 4. Data model (additive — does NOT break existing AMM markets)

Existing markets stay on `engine = AMM` (the current stake-ratio system). New
real-money markets use `engine = PARIMUTUEL` + the fields below. Migration only
**adds** columns + enums and **loosens** a few `NOT NULL`s; nothing is dropped.

**New enums:** `PredictionEngine {AMM, PARIMUTUEL}`,
`PredictionCurrency {SOL, USDC}`,
`PredictionResolutionKind {PRICE_PYTH, LIVE_SOCIAL, HOST, COMMUNITY}`,
`PredictionSide {YES, NO}`, `PredictionComparator {GTE, LTE}`.

**`PredictionMarket` adds:** `engine` (default AMM), `currency`, `resolutionKind`,
`pythFeedId`, `comparator`, `thresholdUsd`, `durationSeconds` (300–86400, the
slider), `poolYesRaw`/`poolNoRaw` (base units), `winningSide`, `voided`,
`totalPotRaw`, `feePlatformRaw`/`feeCreatorRaw`, `platformFeeBps` (400),
`creatorFeeBps` (100), `escrowAddress`, `escrowBump`, `resolveTxHash`.

**`PredictionBet` adds:** `side`, `stakeRaw`, `currency`, `depositTxHash` (unique,
idempotent + Solscan), `betPda` (unique), `payoutRaw`, `claimTxHash` (unique).
`outcomeId`/`stakeUsdc`/`priceAtBet`/`shares` become nullable so parimutuel bets
(which use `side`/`stakeRaw`) don't need the AMM columns. Claim state = presence
of `claimTxHash` (no enum change needed).

Raw amounts are base units of the market currency: **lamports** for SOL, **1e6**
for USDC.

## 5. UI changes

- **Keep:** the market cards (custom graphic, YES/NO, volume, time-left), the
  right-rail betting panel, the 3-column middle layout.
- **Remove:** category tabs (+ the demo Geopolitics map); the old top buttons under
  the Communities carousel.
- **Restyle:** the search bar → Sigma pill style, de-emphasized.
- **Create flow → left-nav `+ Create → Prediction`** (the on-page create button is
  removed). The new **simplified composer** (Phase 3): market type toggle
  (Live/Social vs Crypto Price) → for price: asset + comparator + threshold; for
  social: the question → **duration slider (5m–24h)** → currency (SOL/USDC) →
  graphic. ~5-second creation.
- **Card additions (parimutuel):** show `poolYes`/`poolNo`, the live multiple per
  side, a countdown, and a clean resolved state ("Resolved YES · +1.8×").

## 6. Phased plan

- **Phase 0 (gating, not app code):** pick Pyth feeds; **build + deploy + audit the
  escrow program**; legal review (KYC/geo); fund the platform-fee wallet.
- **Phase 1 (this PR):** additive schema migration. ✅ no money, safe.
- **Phase 2 (this PR):** UI cleanup (tabs/top-buttons removed, search restyled,
  Create moved to nav). ✅ no money, safe.
- **Phase 3:** simplified create composer (slider, market types) + bet flow
  (wallet-signed `place_bet`, pool display, live parimutuel odds).
- **Phase 4:** resolution + payout (Pyth resolve, fee split, winner `claim`,
  void/refund) + the events→DB mirror.
- **Phase 5:** Live + Communities integration (spawn a short market in a Space,
  resolve in-context).

## 7. Risk register

1. **Legal/regulatory** — licensing, KYC, geo-restrictions. Gates Phase 3.
2. **Program security** — must be audited before mainnet money.
3. **Oracle integrity** — Pyth staleness/confidence + resolve-time front-running;
   mitigate with a betting-close buffer + confidence/void guards.
4. **One-sided pools** — strict void-and-refund.
5. **Failed deposits / stuck bets** — idempotent recording (depositTxHash) + a
   refund path.
</content>
</invoke>
