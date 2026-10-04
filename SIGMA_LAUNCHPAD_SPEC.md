# Sigma Launchpad Program — Spec (bonding curve + presales + graduation)

Pump.fun-style token launchpad. Real-money on-chain program. **First draft for
devnet; needs audit + legal review before mainnet** (same posture as the escrow
program).

## Launch modes (one program, three modes)

1. **FAIR_LAUNCH** — pump.fun bonding curve. Anyone buys/sells on the curve.
   Graduates at the threshold.
2. **PRESALE_FIXED** — a flat **1,000 SOL** raise. Contributors deposit SOL up to
   the cap (no curve trading during the raise); tokens are allocated **pro-rata**
   to contributors at graduation. Graduates when the cap is hit (or deadline).
3. **PRESALE_WHITELIST** — the *same bonding curve* as FAIR_LAUNCH, but `buy` is
   gated: only wallets in the creator's whitelist may buy. Whitelist is set by
   the creator as a **merkle root**; the app maps the creator's `@handle`-based
   allowlist → wallets → merkle leaves. Graduates like FAIR_LAUNCH.

All three **graduate to a Sigma-DEX liquidity pool at the $69K threshold** (NOT
Raydium).

## Bonding curve (pump.fun mechanics)

Constant-product with **virtual reserves**. Price = `virtual_sol / virtual_token`.
Buy adds SOL → `virtual_sol`, removes tokens; sell reverses. Defaults (stored in
`Config`, overridable):

| Param | Default | Note |
|---|---|---|
| Total supply | 1,000,000,000 (1e9), 6 decimals | pump.fun |
| Virtual SOL reserves (init) | 30 SOL | pump.fun |
| Virtual token reserves (init) | 1,073,000,000 | pump.fun |
| Curve tokens (sellable) | 793,100,000 | sold along the curve |
| LP-reserved tokens | ~206,900,000 | seeded into the DEX pool at graduation |
| Graduation threshold | `real_sol_reserves ≥ ~85 SOL` | the SOL-denominated equivalent of ~$69K FDV (on-chain can't read USD; pump.fun graduates on the SOL completion point) |
| Trade fee | 1.30% | Solana bonding curve · 0.50 creator / 0.20 LP / 0.60 house — THREE legs summing to the total. The 0.10 team-wallet slice is carved out of the creator's 0.50 and kept by the creator when none is named; house is 0.60 either way. See src/lib/launchpad/fees.ts (`FEE_TIERS.bonding`, `referralInsideCreator`). |

> ⚠️ THE ROW ABOVE READ `0.45 creator / 0.15 referral / 0.70 house` AND WAS TWO
> GENERATIONS STALE. 0.45/0.15 was the pre-2026-06 split; the four-leg shape
> with a separate `referral` addend and a 0.70 house is the retired model in
> which Sigma booked 60 bps under two names (house 50 + an undelegated referral
> 10 "held in treasury"). Both were superseded: the creator's leg is 0.50 GROSS
> and the slice is INSIDE it, so no unreferred trade has ever paid house 0.70.
> `fees.ts` is the single source of truth and this table mirrors it.

> NOTE: "$69K market cap" is implemented as the **SOL completion point** of the
> curve (~85 SOL real reserves / curve tokens exhausted), exactly like pump.fun —
> because the program can't read a USD price on-chain. The $ figure is the FDV at
> a reference SOL price.

## Graduation → Sigma DEX

At the threshold (or the 1,000 SOL cap for PRESALE_FIXED):
1. **Lock** the curve (`finalized = true`); no more buy/sell.
2. Move the **real SOL reserves** (minus the graduation fee) + the **LP-reserved
   tokens** into a graduation vault.
3. **Open the pool on the Sigma DEX** — a CPI into the Sigma DEX (AMM) program,
   seeding the pool with that SOL + token, and handling LP-token custody the same
   way pump.fun does (LP burned / locked).
4. Emit `Graduated`.

### ⚠ Dependency — the Sigma DEX (AMM) program does not exist yet
Graduation's pool-creation step needs a **Sigma DEX/AMM program** to CPI into.
That program isn't in the repo (the Liquidity Pools UI is presentational mock).
So this launchpad ships graduation as **finalize-and-reserve**: it locks the
curve, reserves the LP assets in a graduation vault, marks the market
`Graduated`, and exposes a **`migrate` seam** — the actual pool CPI is wired once
the Sigma DEX program is built. **Building the Sigma DEX is the required next
program.**

## Accounts

- **`Config`** (PDA `["config"]`) — authority (Squads multisig), platform_treasury,
  curve constants, fees, graduation threshold, paused, launch_count.
- **`Market`** (PDA `["market", mint]`) — mint, creator, launch_mode, virtual_sol,
  virtual_token, real_sol_reserves, real_token_reserves, lp_reserved_tokens,
  fixed_raise_target (PRESALE_FIXED), whitelist_root (PRESALE_WHITELIST),
  total_contributed (PRESALE_FIXED), status (Active/Graduated), finalized, bump.
- **`Vault`** (PDA `["vault", mint]`) — holds curve SOL (lamports on the PDA) + the
  token reserves (a PDA token account).
- **`Contribution`** (PDA `["contribution", market, user]`, PRESALE_FIXED only) —
  per-contributor SOL in, for pro-rata token allocation + claim.

## Instructions

- `initialize_config` / `update_config` — authority-only params.
- `create_fair_launch(first_buy_sol)` — mint SPL token, init Market (FAIR_LAUNCH) +
  vault, optional atomic first buy.
- `create_pump_max(mode, fixed_raise_target?, whitelist_root?)` — create a presale
  (PRESALE_FIXED or PRESALE_WHITELIST). (Name kept for client compatibility.)
- `buy(sol_in, min_tokens_out, whitelist_proof?)` — curve buy (FAIR_LAUNCH /
  PRESALE_WHITELIST, proof required for the latter) OR fixed-raise contribution
  (PRESALE_FIXED).
- `sell(tokens_in, min_sol_out)` — curve sell (FAIR_LAUNCH / PRESALE_WHITELIST).
  PRESALE_FIXED has no sell during the raise.
- `graduate` — permissionless once the threshold/cap is met: lock + reserve LP +
  emit `Graduated` (+ `migrate` seam → Sigma DEX).
- `claim_presale` (PRESALE_FIXED) — contributors claim their pro-rata tokens after
  graduation.

## Events (consumed by `scripts/sigma-indexer.ts`)

`MarketCreated { mint, creator, launch_mode }`,
`TradeEvent { mint, trader, side, sol_in, tokens_out, virtual_sol, virtual_token }`,
`Graduated { mint, total_sol }`.

## Client contract (must match `src/lib/solana/programs.ts` / `useSigma.ts`)

Seeds `["market", mint]` / `["vault", mint]`; instruction names
`create_pump_max` / `create_fair_launch` / `buy` / `sell` (Anchor discriminators).
The richer `Market` layout here extends the current 91-byte client decoder — the
client decoder will be updated to match.

## Security / threat model (for the auditor)

- No instruction may let anyone drain curve SOL or the vault outside buy/sell
  payouts + graduation.
- Curve math: u128 checked, floor; slippage guards (`min_*_out`).
- Whitelist: merkle proof verified on-chain; root set only by the creator.
- Fixed-raise: cap enforced; pro-rata claim can't be double-claimed.
- Graduation: idempotent, threshold-gated, locks the curve atomically.
- Untested first draft — audit + legal (KYC/geo) before mainnet money.
