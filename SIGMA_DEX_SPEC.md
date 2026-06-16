# Sigma DEX — Spec (own constant-product AMM)

Our own AMM (NOT Raydium). Graduated launchpad tokens create + seed a SOL/token
pool here. Real-money on-chain program — **first draft for devnet; audit + legal
before mainnet.**

## Scope
SOL ↔ token constant-product pools (one side is native SOL — the graduation use
case). Token↔token can come later; graduation always pairs the token with SOL.

## Pool
- **`Pool`** PDA `["pool", token_mint]` — token_mint, sol_reserves, token_reserves,
  lp_mint, lp_supply, fee_bps, bump, vault_bump.
- **SOL** held as lamports on the Pool PDA (program-owned; debited directly).
- **Tokens** held in a pool token account, authority = Pool PDA.
- **LP mint** — SPL mint, authority = Pool PDA; LP tokens represent pool share.

## Constant-product math (`x·y = k`)
- **swap(amount_in, min_out, dir)** — fee on input (`fee_bps`; master model: 1.25% for $69K–$15M MC, 0.30% for $15M+ — see src/lib/launchpad/fees.ts):
  `out = reserve_out − k / (reserve_in + amount_in·(1−fee))`. Slippage guard
  `out ≥ min_out`. Updates reserves.
- **add_liquidity(sol_in, max_token_in, min_lp_out)** — deposit proportional
  SOL + token. First deposit: `lp = sqrt(sol·token)`. Later:
  `lp = min(sol_in·lp_supply/sol_res, token_in·lp_supply/token_res)`. Mint LP.
- **remove_liquidity(lp_in, min_sol_out, min_token_out)** — burn LP, withdraw
  `lp_in/lp_supply` of each reserve.

## Instructions
- `initialize_config` / `update_config` — authority (Squads), default fee.
- `init_pool(token_mint)` — create Pool PDA + token vault + LP mint. Permissionless
  (idempotent per mint).
- `add_liquidity` / `remove_liquidity`.
- `swap`.

## Graduation wiring (the whole point)
The launchpad's `graduate` reserves `lp_sol` + `lp_reserved_tokens`. A
launchpad **`migrate`** instruction then CPIs the DEX: `init_pool` →
`add_liquidity` with the reserved SOL + tokens, seeding the pool. **LP tokens are
locked/burned** (pump.fun-style permanent liquidity) so no one can pull the
graduated liquidity. After migrate, the token trades on the Sigma DEX (the
SwapPanel / Liquidity Pools UI become real).

## Events (for the indexer)
`PoolCreated { token_mint, pool }`, `SwapEvent { pool, ... }`,
`LiquidityChanged { pool, ... }`.

## Security (auditor)
- No instruction may drain reserves outside swap/remove payouts.
- u128 checked curve math; slippage guards; fee cap.
- LP mint authority = Pool PDA only; graduation LP locked.
- Untested first draft — audit + legal before mainnet.
