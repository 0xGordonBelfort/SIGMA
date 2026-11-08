# EVM Big Red keeper (Robinhood Chain)

`scripts/evm/bigred-keeper.ts`, with its decision and transaction in `src/lib/evm/bigRedKeeper.ts`. It is the EVM twin of `scripts/bigred-keeper.ts` (Solana). Built 2026-11-07.

## What it does

`SigmaBigRed.fire(true, …)` is permissionless, and nothing on chain calls it. The keeper is that caller:

1. **Discover.** It scans `MarketCreated(token, creator, …, bigRed)` on every configured source. The shared `SigmaBondingCurve` and the per-token `SigmaLaunchFactory` emit the same event, and only vaults with a non-zero `bigRed` are kept. Each vault is recorded before the scan cursor moves past its block.
2. **Plan.** For each vault it reads everything at one pinned block and asks the vault's own `canAutoFire()`. The keeper never decides that a firing is due on its own. A vault is skipped in these cases:

   | Status | Why the vault is skipped |
   |---|---|
   | `MANUAL_ONLY` | No auto trigger. |
   | `AUTO_FIRED` | The one-shot is latched. |
   | `NO_POOL` | The creator has not run `setPool`. That is creator-only, and the dashboard now has a **Connect pool** button for it. |
   | `POOL_NOT_SEEDED` | The pool exists but has not been seeded. |
   | `NO_PRIOR_BLOCK_DEPTH` | The pool's seed block: the size-bound depth is 0, so the 0.5% cap is 0. It is retried next block. |
   | `BELOW_TRIGGER` | The market cap has not reached the trigger. |
   | `TOO_SMALL` | Even after sweeping, the firing would be under the contract's auto floor or its buyback leg rounds to 0. No gas is spent. |

3. **Sweep, then fire.** The dev share accrues as `claimable` on the curve or market and on the pool. When the trigger is met and sweeping would raise the budget, the keeper sends `pull()` and/or `claimFromPool()` first, so the one-shot fires at full size. It then sends `fire(true, 0)`.
   - Every send is simulated first and estimated with `estimateContractGas` × 1.5.
   - The contract's own refusals (`PriceOffTwap`, `TargetNotReached`, `FireTooSmall`, …) are logged as **deferred**. Nothing is sent and the next pass retries.
4. **Log.** Every fire logs one record with these fields:
   - vault, token and quote;
   - trigger, and the TWAP market cap;
   - depth at fire: pool depth at the end of the block before the fire;
   - spent, in bps of depth against the 50 bps cap;
   - payout: buyback quote → tokens bought, plus liquidity quote;
   - the allowance left on the pool (ERC-20 quotes; it must be 0);
   - gas used, gas price and cost;
   - the sweep hashes and the fire transaction.

**What the contract enforces, not the keeper:**
- the 0.5%-of-depth cap per firing (`MAX_FIRE_BPS_OF_DEPTH`);
- the auto floor;
- spot within 2% of the 30-minute TWAP;
- the derived slippage floor;
- exact approvals, cleared after each leg;
- the latch.

The keeper holds no USD rate. `autoTriggerMarketCap` and `marketCapQuote()` are both in the market's quote base units: wei on ETH, the token's own base units on an ERC-20 quote.

**Payout.** The keeper pays gas and nothing else. The bought tokens and the LP shares stay in the vault. The creator withdraws them, and any unspent quote, from the dashboard, in the market's own quote asset (`withdrawQuote` / `withdrawTokens` / `removeLiquidityToCreator`).

## Safety

- **Dry-run by default.** `--execute` is needed to send anything.
- **Opt-in loop.** Sidecar mode (`--interval`) refuses to start unless `BIGRED_EVM_KEEPER_ENABLED=1`, `--execute` and the key are all present.
- **One dedicated key, and only that key.** `BIGRED_EVM_KEEPER_PRIVATE_KEY` is 0x-hex, bare hex, or the path of an existing file holding it. There is no fallback to the deployer's or any other key, and the value never appears in an error message.
- **Backoff.** A vault whose send fails, or whose sweep did not lead to a fire, sits out 2, 4, 8 … 64 passes.
- **Receipts.** A receipt that does not arrive within 300 s is tracked as in flight. It is never re-sent and is logged in full when it lands.
- **Gate.** `npm run verify:bigred` §C1c pins all of the above.

## Configuration

```
BIGRED_EVM_KEEPER_PRIVATE_KEY=~/.config/sigma/bigred-evm-keeper-testnet.key   # path or hex
BIGRED_EVM_KEEPER_ENABLED=1
BIGRED_EVM_KEEPER_SOURCES=<curve>@<deployBlock>,<factory>@<deployBlock>
BIGRED_EVM_KEEPER_INTERVAL_SEC=45
```

Run commands:

```bash
npm run bigred:keeper:evm -- --testnet                          # dry run, one pass
npm run bigred:keeper:evm -- --testnet --execute --interval 45  # sidecar
```

Without `--testnet` the target is Robinhood **mainnet**, as with every script in `scripts/evm/`.

**Polling interval: 30–60 s, 45 s recommended.** The trigger is a 30-minute TWAP and an auto fire also waits for spot to settle within 2% of it, so a shorter interval buys nothing. On testnet, `getLogs` accepts 1M-block spans; discovery uses 200k-block chunks and halves them on error.

## Hot key and funding

Create a dedicated key outside the repo. Only the address is printed:

```bash
node -e 'const{generatePrivateKey,privateKeyToAccount}=require("viem/accounts");const k=generatePrivateKey();require("fs").writeFileSync(process.argv[1],k+"\n",{mode:0o600,flag:"wx"});console.log(privateKeyToAccount(k).address)' ~/.config/sigma/bigred-evm-keeper.key
```

**Measured gas** (Robinhood testnet, 0.01 gwei, 2026-11-07):

| Transaction | Gas | Cost |
|---|---|---|
| `fire(true, 0)` (native vault) | 488,356 | 0.0000049 ETH |
| `pull()` + `claimFromPool()` (both sweeps) | ~86,000 | 0.0000009 ETH |
| One complete auto-fire (sweeps + fire) | ~575,000 | **0.0000057 ETH** |

On the Anvil fork the fires measured 533,544 gas (native) and 563,238 gas (ERC-20 quote).

**Funding:**
- **Testnet:** 0.002 ETH, about 350 complete fires at 0.01 gwei.
- **Mainnet:** fund 0.005 ETH. Mainnet gas prices are higher and there is an L1 data component; the testnet receipt reported `gasUsedForL1 = 0`. At 0.05 gwei a complete fire is about 0.00003 ETH, so 0.005 ETH covers about 170 fires.
- **Top-up:** the keeper warns when the key holds less than 0.0001 ETH. Refill to 0.005 at that point.
- Each vault fires its auto trigger once, so the spend is roughly the number of armed vaults that cross their trigger.

## Testnet dry run (2026-11-07)

This was a rehearsal-only per-token stack on Robinhood testnet (46630). Native graduation was scaled to 1/1000 (0.0042 ETH) so a graduation fits faucet funds; the contract code is unchanged and nothing in the app points at it.

| Item | Address |
|---|---|
| SigmaLaunchFactory | `0x4995CEfCbb7EBF8a154DA5d8874E117156Af6891` (block 149808591) |
| SigmaPoolFactory / SigmaBigRedFactory | `0xd024dfd6D93F8AdeaF6876F8F1Db3Cbd09454821` / `0x9f6AB3f4E674dFfC971ba3De284136EB963118a5` |
| Market | `0x3BbbB63CBD637394cCFeBa2938Ba0cbE53A6A478` |
| Token | `0x2B8Eca2eF344CE3d7c9121A1F67d3181Bcd94109` |
| Vault | `0x17c862dBc9A76B45Fc924a2012d944bdF5b22615` (Big Red 50/50) |
| Pool | `0xdcDe0E4871D856769d9891c1b367348C63ae277E` |
| Keeper hot key | `0x7C884c44C8C45e4CE1a63B21FF6B36EEcdFfB8e6`, funded 0.002 ETH |

Sequence:
1. Armed the vault with trigger 0.022376 ETH, 10% above the 0.020342 ETH seed cap. Sold out, graduated, migrated, and the creator ran `setPool`.
2. The keeper sidecar (30 s, both sources) discovered the vault and reported it below the trigger.
3. A pool buy of 15% of depth took the spot cap to 0.02682 ETH.
4. Once the TWAP cap crossed the trigger, the keeper swept (`0x92c9…276a`) and then deferred `PriceOffTwap` on each pass while spot was more than 2% above the TWAP. Nothing was sent during those deferrals.
5. About 15 minutes after the buy it fired on its own: tx `0xb7dec403…c1ca7`, block 149810793.
   - Spent 0.00002409 ETH, which is 49.85 bps of 0.00483314 ETH depth (cap 50).
   - Buyback 0.00001208 ETH; liquidity 0.00001201 ETH.
   - Gas 488,356.
6. Later passes saw `autoFired = true`, `firings = 1`, and sent nothing.

The ERC-20 quote path ran on the Anvil fork instead. The quote registry's 48-hour timelock cannot be waited out on a live testnet. On the fork it fired at 49.85 bps of depth with the allowance to the pool back at 0. The fork also covered a real shared-curve vault, the seed-block skip, `NO_POOL` and manual-only vaults.

## Not covered here

- **EVM graduation is still unkeepered.** `graduate`/`migrate` are manual; see `docs/evm-bringup-2026-10-16.md`.
- **The creator must connect the pool.** `setPool` is creator-only and nothing calls it at graduation. Until the creator presses **Connect pool**, the keeper reports `NO_POOL`. Having the market call `setPool` at migrate would remove the step, but that is a contract change and has not been made.
- **No cron route.** The keeper is a sidecar loop. Vercel Cron's minimum interval is far above 45 s.
