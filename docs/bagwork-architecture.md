# Bagwork — architecture, integration points, and what was measured

**Status: IMPLEMENTED ON BOTH CHAINS, NOTHING DEPLOYED (2026-09-30).** This is the
build of [`BAGWORK_CONTRACT_SPEC.md`](../BAGWORK_CONTRACT_SPEC.md): the creator-set
reflection tax on every movement of a launch token, the two-gate throttle on every
movement out of a wallet, the $1,000 floor, and the O(1) reflection accumulator —
on EVM (Robinhood Chain / Arbitrum One) and on Solana, same rules, same numbers,
same accumulator arithmetic. The spec is the authority on the rules; this document
is the authority on where they live, what they cost, and the decisions the build
had to make that the spec did not.

The pasted "holder reflection and sell-throttle" prompt of 2026-09-28 (one gate,
swap-only, graduated-only) is the draft the spec's provenance paragraph
supersedes. It was not built. Its one sound observation survives in §6 below:
a reflection index over live balances is unsound unless the token sees every
transfer, which is why both chains hook the transfer path and not the swap.

---

## 1. One rule set, one enforcement point per chain

| | EVM | Solana |
| --- | --- | --- |
| Where the rules run | `SigmaBagworkToken._update` — the ERC-20's own transfer path | `sigma_bagwork::transfer_hook` — the mint's Token-2022 transfer hook, invoked by Token-2022 on every transfer |
| Who collects the tax | the token itself: the tax is a second `_update` into its own balance | the mint's Token-2022 transfer-fee config: withheld in the receiving account, harvested to the mint, withdrawn by the hook program into the accumulator vault |
| Where the accumulator lives | the token contract's own balance | `["bagwork_vault", mint]` — an ATA owned by a **launchpad** PDA (§4) |
| The venue's swap paths | unchanged in rule content; they now credit what **arrived** | unchanged in rule content; they credit what **arrived** and append the hook's accounts |
| The pool | `SigmaPool.sol` carries no Bagwork code and exempts nothing | `sigma-dex` carries no rule logic; its extension guard admits Sigma's own hook and fee config |

Every rule in the spec's §2–§4.6 is enforced in exactly one function per chain,
and both functions have the same shape: checkpoint the sender and receiver at the
current index on their pre-movement balances; apply the throttle to the sender;
move the tokens; update eligibility; distribute this movement's own tax.

```
_update(from, to, value)                          transfer_hook(amount)
  if from == 0 or from == to: plain transfer         if src_owner == dst_owner: income only
  checkpoint(from); checkpoint(to)                   checkpoint(src); checkpoint(dst if enrolled)
  if from is a wallet: throttle(from)                if src is a wallet: throttle(src)
  tax = venue↔venue ? 0 : value·bps/1e4              fee = the extension's ceil(amount·bps/1e4)
  move value−tax to `to`, tax to self                (Token-2022 already moved amount−fee, withheld fee)
  eligibleSupply −= value / += value−tax             eligible −= amount / += net
  distribute(tax)                                    take_income(fee) unless venue↔venue or a claim payout
```

---

## 2. Contracts and programs

### 2.1 EVM

| File | Role |
| --- | --- |
| [`contracts/evm/SigmaBagworkToken.sol`](../contracts/evm/SigmaBagworkToken.sol) | The token. ERC-20 (OpenZeppelin 5) whose `_update` carries the rules. Immutable `taxBps` (0–300), constant 20% / 5% / 24 h / $1,000. Two one-shot introductions from the venue: `setBigRed` at creation, `setPool` at graduation. `claim()`, `claimable()`, `disqualified()`, `holdingsUsd()`, `windowOf()`. |
| [`contracts/evm/SigmaBagworkFactory.sol`](../contracts/evm/SigmaBagworkFactory.sol) | Deploys the token; nothing else. Exists so the token's creation bytecode is not inlined into the curve (the Big Red lesson: 10.9 KB → 16.4 KB). |
| [`contracts/evm/SigmaBondingCurve.sol`](../contracts/evm/SigmaBondingCurve.sol) | `createBagworkLaunch` (new), `setBagworkConfig` (new, authority), `curveSpot` (new view), `_registerMarket` (the one market writer both launch kinds share), `sell` prices what arrived, `_migrateInto` introduces the pool before the seed moves. `createLaunch` is unchanged. |
| [`contracts/evm/SigmaPool.sol`](../contracts/evm/SigmaPool.sol) | `swapTokenForQuote` and `addLiquidity` credit what arrived. No Bagwork code. |
| [`contracts/evm/SigmaBigRed.sol`](../contracts/evm/SigmaBigRed.sol) | `_swap` returns what landed, not the pool's figure, so LEG B pairs tokens the vault holds. |

**State.** Per launch: the immutables above, `pool`, `bigRed`, `accPerShare` (1e18-scaled),
`eligibleSupply`, `totalTaxCollected`, `undistributedTax`. Per holder, three slots:
`Holder { uint256 accPaid; uint128 pending; uint64 lastOutflowAt; bool disqualified }`
and `Window { uint128 base; uint128 outflow }`. No arrays, no per-holder vesting, no loop.

**Interface the venue uses.**

```solidity
interface ISigmaBagworkFactory { function create(string,string,uint256,address creator,uint16 taxBps) external returns (address); }
interface ISigmaBagworkToken  { function setPool(address) external; function setBigRed(address) external; }
// read by the token, provided by the curve:
function curveSpot(address token) external view returns (uint256 virtualQuote, uint256 virtualToken);
function quoteUsdPool() external view returns (address);
```

### 2.2 Solana

| Crate / file | Role |
| --- | --- |
| [`programs/sigma-bagwork`](../programs/sigma-bagwork/src/lib.rs) | The hook program. `initialize` (venue-only, verifies both mint extensions, writes the validation account), `enroll`, `transfer_hook` (the rules), `settle_claim`, `withdraw_withheld_to_vault`, `restore_venue_transfer`, `quote_holdings_usd`. |
| [`programs/sigma-launchpad`](../programs/sigma-launchpad/src/lib.rs) | `create_launch_bagwork` (new), `claim_reflections` (new), `open_market` (the one market writer both launch kinds share), every launch-mint transfer through `transfer_launch_token`, `sell`/`sell_v2` price what arrived, `migrate` restores the seed's withheld fee before `seed_pool` snapshots it. |
| [`programs/sigma-dex`](../programs/sigma-dex/src/lib.rs) | `reject_hazardous_mint_extensions` admits Sigma's own extension set and refuses everything else; every pool-token transfer through `transfer_pool_token`; `swap` (sell) and `add_liquidity` credit what arrived; `seed_venue_pool` (new, authority) seeds the venue's dollar-stable pool. |

**Accounts.**

```
BagworkConfig  ["bagwork", mint]           mint, tax_bps, curve_vault_authority, pool, big_red,
                                           accumulator_authority, accumulator_vault, quote_usd_pool,
                                           stable_decimals, acc_per_share (u128, 2^64-scaled),
                                           eligible_supply, total_tax_collected, undistributed_tax
HolderState    ["holder", mint, wallet]    acc_paid, pending, tracked_balance, disqualified,
                                           last_outflow_at, window_base, window_outflow
validation     ["extra-account-metas", mint]  the 8 extra accounts Token-2022 appends to Execute:
                                           config · holder(source owner) · holder(destination owner) ·
                                           launchpad id · market PDA · dex id · pool PDA · dollar-stable pool
```

The mint itself, created client-side in the same transaction as
`create_launch_bagwork` (extensions cannot be expressed by Anchor's `init`):
`TransferFeeConfig { rate = tax_bps, maximum_fee = u64::MAX, config_authority = None,
withdraw_withheld_authority = ["bagwork", mint] }` and
`TransferHook { program = sigma_bagwork, authority = None }`. `initialize` refuses any
other configuration, and the DEX guard refuses any other hook or fee config on a pool.

---

## 3. Exact integration points

### 3.1 EVM — what changed in existing files, and why each line

| Where | Change | Why |
| --- | --- | --- |
| `SigmaBondingCurve.createBagworkLaunch` | new entrypoint: factory-deployed token, `isBagwork[token] = true`, `setBigRed` if a vault is attached | A9: the token learns the curve (it is the factory's caller) and the vault at creation. Opt-in per launch; `createLaunch` untouched. |
| `SigmaBondingCurve.setBagworkConfig` | authority sets `bagworkFactory` and `quoteUsdPool` | venue plumbing, not a rule; read live by every token (§5, D-4). |
| `SigmaBondingCurve.sell` | `transferFrom` FIRST, `received = Δbalance`, price on `received`, reserves += `received`, event carries `received` | the tax is carved from the amount moved (§2); crediting the request would price later trades against tokens the curve does not hold. Byte-identical arithmetic for a plain token. |
| `SigmaBondingCurve._migrateInto` | `setPool(pool)` before the transfer | A9's corollary: the seed is venue→venue, untaxed, unmeasured. |
| `SigmaBondingCurve.curveSpot` | new view | the token's pre-graduation price source. |
| `SigmaPool.swapTokenForQuote` | price on `received`, reserve += `received`, event carries `received` | same reason as the curve. Not Bagwork code; the pool "refuses to believe a number it did not measure". |
| `SigmaPool.addLiquidity` | on a short arrival, re-quote shares on `received` | shares for what arrived; reserve is what the pool holds. A plain token never enters the branch. |
| `SigmaBigRed._swap` | return what landed | LEG B approves and pairs what `_swap` returns; the pool's figure would revert every firing with a small buyback leg. |

Nothing in the platform fee moved: 130 bps, the four legs, the snipe tax, the
graduation fee, the tiers. `verify:fees`, `verify:bigred`, `verify:curve-parity`,
`verify:attestation`, `harness:evm` and `harness:bigred` all pass unchanged.

### 3.2 Solana — what changed in existing files

| Where | Change | Why |
| --- | --- | --- |
| `sigma-dex::reject_hazardous_mint_extensions` | admits `TransferHook{program = sigma_bagwork, authority None}` and `TransferFeeConfig{config authority None, withdraw authority = ["bagwork", mint]}`; refuses all else | the founder's decision of 2026-09-30, §7 item 1. The two hazards the guard names are met: neither can be repointed, and the DEX credits arrivals. |
| `sigma-dex::transfer_pool_token` (new) | `spl_token_2022::onchain::invoke_transfer_checked` with the instruction's **remaining accounts** as the hook's extras | the hook needs its accounts on every transfer; remaining accounts keep every named account and ordinal where it is, so no client and no gate changes. |
| `sigma-dex::swap` (sell), `add_liquidity` | transfer first, `received = Δvault`, price/credit on `received` | §7 item 2: "amounts measured as received". The six reserve writes `docs/token2022-stage2.md` deferred are exactly these. |
| `sigma-dex::seed_venue_pool` (new) | authority seeds a locked SOL pool for the dollar stable | the valuation reads "the SOL/USDC pool" (§4.6) and the DEX had no path to create one: `add_liquidity` is gated on `graduated`, `seed_pool` on the launchpad's market PDA. |
| `sigma-launchpad::create_launch_bagwork` (new) | verifies the client-made mint, mints and revokes as `create_launch` does, opens the market through the shared writer, CPIs `sigma_bagwork::initialize` with the market PDA signing | A9 at creation. |
| `sigma-launchpad::transfer_launch_token` (new) | every launch-mint transfer (buy, sell, buy_v2, sell_v2, claim_presale, migrate, reclaim_big_red) | as above. |
| `sigma-launchpad::sell`, `sell_v2` | transfer first, price on `received` | as above. |
| `sigma-launchpad::migrate` | after the seed transfer, CPI `restore_venue_transfer(pool_token)` (two optional trailing accounts) | A10 (d): the extension exempts nothing, so the seed's withheld fee is put back before `seed_pool` snapshots the vault. I38 pins the pool holding every reserved token. |
| `sigma-launchpad::claim_reflections` (new) | CPI `settle_claim`, gross up on the mint's own fee schedule, transfer from the accumulator vault | a hook program cannot transfer the mint it hooks (§4). |
| `scripts/test-localnet.sh` | deploys `sigma_bagwork` too | the suite. |

The Solana handlers that now hand `remaining_accounts` to a CPI carry explicit
`'info` lifetimes (`Context<'_, '_, '_, 'info, T<'info>>`); the IDL is unchanged by
that.

---

## 4. Decisions the build made, and the assumptions it states

Each of these is a place the spec is silent or where the chain forced a shape.
Each is one function to change if the founder decides otherwise.

| # | Decision | Where | Why, and the alternative |
| --- | --- | --- | --- |
| D-1 | **Bagwork is opt-in per launch** (`createBagworkLaunch` / `create_launch_bagwork`); plain launches are untouched. | curve / launchpad | The spec lists Bagwork beside Golden Hour and Cashback as one contract, and the throttle-at-zero-tax rule only makes sense for a launch that chose Bagwork. Making it universal is one line: route `createLaunch` to the Bagwork path. |
| D-2 (D-BR) | **The Big Red vault is a counterparty for the throttle and for eligibility, and its movements ARE taxed.** | `SigmaBagworkToken._isCounterparty`, `sigma_bagwork::is_counterparty` | Big Red buys tokens and immediately pairs them as liquidity in one firing; as a wallet it would be walled at 20% and disqualified at 5%, so every firing above $1,000 would revert — the cross-contract break CLAUDE.md warns about. As a counterparty it is never walled and never earns (its reflections would be stranded). Its buys and adds still pay the tax, which the spec's "no exemption" asks for and which the Solana extension would do regardless. Told to the token at creation, by the venue, never by the creator (A9's own rule). |
| D-3 | **Self-transfer is not a movement** on EVM; on Solana a wallet moving tokens between its own accounts pays the fee (the extension exempts nothing) and it counts as income, but opens no window and strikes no line. | `_update`, `transfer_hook` | Nothing left the wallet. Stated because the two chains differ by the extension's mechanics. |
| D-4 | **The venue's dollar-stable pool is venue configuration, read live**: `setBagworkConfig` on the curve, `quote_usd_pool` in the Solana config. | curve, `BagworkConfig` | Pinning it per token at creation strands every old launch on a retired stable. The curve's authority already rotates the treasury; this is the same trust. |
| D-5 | **Spot, not time-weighted.** The floor reads the live reserves at the moment of the outflow. | `_valuation`, `valuation_usd_e6` | The founder's word was "live"; §6 leaves hardening to the implementer and says to ask before excluding a TWAP. `SigmaPool` already keeps a previous-block quote snapshot for Big Red; a `min(spot, prevBlock)` read is one function. **Open item, as the spec files it.** |
| D-6 | **Unpriceable is walled.** A bag whose venue has no priced pool to read is treated as at or above the floor. | same | A venue with nothing to read is one where nothing has sold; the wall is the default and the floor is a relief. |
| D-7 | **Tax with no eligible holder waits** in `undistributedTax` and is folded into the next distribution with a recipient. | `_distribute`, `take_income` | Spec §3: forfeited earnings "stay with the pool's remaining eligible holders by the accumulator's own arithmetic"; with none, they wait rather than strand. |
| D-8 | **Enrollment on Solana.** A wallet must be enrolled before its first movement OUT (the hook refuses `NotEnrolled`); a wallet that receives before enrolling holds and earns nothing until it enrolls, and enrollment snapshots its balance at the current index (never retroactive). The venue clients enroll on first touch. | `enroll`, `transfer_hook` | A hook runs with no payer and cannot create a row. The EVM token creates a holder's slots on first touch because the transferring party pays the gas. |
| D-9 | **Claims are paid by the launchpad on Solana.** `sigma_bagwork::settle_claim` folds and zeroes; `sigma_launchpad::claim_reflections` pays from a launchpad-PDA-owned vault, grossed up. | both | Solana forbids A→Token-2022→A re-entry, and a payout of the mint from the hook program would be exactly that. |
| D-10 | **Ceiling on Solana, floor on EVM** for the tax on `x`. | Token-2022's `TransferFee::calculate_fee` | The extension's arithmetic; one unit per movement at most. The suites assert each chain's own rounding. |
| D-11 | **Counterparties are derived from the venue's own seeds** on Solana (`["vault", mint, "auth"]`, `["pool", mint]`, `["bigred", mint]`, `["bagwork_vault", mint]`), on EVM introduced by the curve's calls. | `initialize`, `setPool`/`setBigRed` | Both are "the venue telling the token"; a PDA is not a list anyone keeps by hand. |

**Trust assumptions, stated.** The curve's authority can point future Bagwork
launches at a different factory and can rotate the dollar-stable pool (D-4). The
DEX authority can seed the venue pool. Neither can change any rule of a token
already created: `taxBps` is an immutable, the four numbers are constants, the two
introductions are one-shot, and the Solana mint's fee config and hook have their
authorities burned at creation (verified by `initialize` and by the DEX guard).

---

## 5. The falsification record

### 5.1 EVM — Foundry, 65 tests, all passing

| Suite | What it pins |
| --- | --- |
| `test/evm/BagworkSpec.t.sol` + [`SigmaBagworkSpec.t.sol`](../test/evm/SigmaBagworkSpec.t.sol) | the founder's 38 specs, I1–I38, bound to the real curve, pool and token through the venue's own graduation path. Nothing re-implements a rule. |
| [`test/evm/SigmaBagworkFalsification.t.sol`](../test/evm/SigmaBagworkFalsification.t.sol) | what the 38 do not: **solvency and the eligibility ledger under random activity** (fuzzed: every claim payable, `eligibleSupply` == the sum of eligible wallets' balances, the venue's reserve == what it holds, across graduation); the tax exact at every rate and size (fuzzed); the wall over any partition of a window (fuzzed); the introductions one-shot and venue-only; a counterparty named while holding retires its bag; self-transfer moves nothing; disqualification freezes to the unit; tax with nobody eligible reaches the next holder; `addLiquidity` credits arrivals; a plain launch has none of this. |
| `FeeSplit`, `TradingStartsAt`, `SigmaCreate2Factory` (pre-existing) | unchanged and green: the curve and pool edits changed nothing for a plain token. |

Two binding facts, both measured rather than assumed, are recorded in the binding:
the abstract suite needs ALICE's base to be bps-exact (two 10% slices must meet the
20% wall to the wei), which a real curve does not give and the binding provides by
nudging the venue fixture, not the spend; and I4 tolerates the rounding of exactly
one taxed movement, so the whale the price-crash spec needs is seeded lazily.

### 5.2 Solana — three tiers

| Tier | What it pins |
| --- | --- |
| `cargo test -p sigma-bagwork` — 15 unit tests | the window, the rolling clock and the index against the very functions the hook runs, with `now` supplied: I8–I17, I32, I34, the §4.4 worked rows, prospective disqualification to the unit, income with nobody eligible. The validator cannot move its clock; these can. |
| [`tests/bagwork.ts`](../tests/bagwork.ts) — localnet, the 38 by name | everything that needs no clock, end to end through `create_launch_bagwork`, the curve, `migrate` and the DEX: **33 passing, 5 pending, 0 failing** (`bash scripts/test-localnet.sh tests/bagwork.ts`, 3 min). The five pending are the clock-bound specs, each named with its Rust twin. |
| the existing suites | `tests/big-red.ts` and the gates: unchanged call sites, because the integration used remaining accounts. |

---

## 6. Why the swap path alone was never enough

A reflection index over live balances credits a holder `balance × (index − paid)`.
That is exact only if every balance change is a checkpoint. With swap-only
visibility a wallet can move its bag to a fresh wallet between checkpoints and
back, and both wallets claim the same interval on the same tokens: a solvency
hole, not a rounding one. So on EVM the rules live in the token's transfer path,
and on Solana in a transfer hook — the spec's own conclusion, reached here
independently and pinned by the fuzzed solvency invariant in §5.1.

---

## 7. Gas and compute

### 7.1 EVM, measured (`forge test --match-contract SigmaBagworkGasTest -vv`)

The caller's cost for the whole venue call, plain `SigmaLaunchToken` against
`SigmaBagworkToken` at 300 bps, Robinhood/Arbitrum-equivalent EVM (`paris`, via-IR, 200 runs).

| Operation | Plain | Bagwork | Delta |
| --- | ---: | ---: | ---: |
| Curve buy, first touch of the wallet | 196,507 | 281,493 | +84,986 |
| Curve buy, warm wallet | 108,207 | 182,361 | +74,154 |
| Transfer, fresh receiver | 54,100 | 148,834 | +94,734 |
| Transfer, warm receiver | 37,000 | 116,168 | +79,168 |
| Curve sell, inside the wall | 112,723 | 161,137 | +48,414 |
| Curve sell, 100% under the floor (wall reached, live price read) | — | 221,552 | — |
| Claim | — | 63,266 | — |
| Pool buy | 140,895 | 183,478 | +42,583 |
| Pool sell, inside the wall | 95,630 | 146,674 | +51,044 |

Where it goes: two holder rows (3 slots each), one window slot, the index and the
eligible supply, the tax's second balance write, and one event. The price read —
two pool reserves, the stable pool's reserves and its decimals — costs about
60,000 and is paid only by an outflow that reaches the 20% wall. Every path is
O(1) in the number of holders.

### 7.2 Solana, measured on the localnet run

Whole-transaction compute units, hook included, from the localnet run's transaction metadata (`tests/bagwork.ts` records `computeUnitsConsumed` per labelled transaction). The launch mint is Token-2022 with the fee and hook extensions; every buy and sell is one instruction plus a compute-budget instruction.

| Transaction | n | min | median | max |
| --- | ---: | ---: | ---: | ---: |
| `create_launch_bagwork` (mint with two extensions, market, vault, Big Red state, accumulator vault, `initialize` CPI with the validation account) | 39 | 104,795 | 121,295 | 157,295 |
| `enroll` (one holder row) | 73 | 28,963 | 31,963 | 43,963 |
| curve buy (`buy`, hooked transfer) | 101 | 110,853 | 130,950 | 163,353 |
| curve sell (`sell`, hooked transfer, priced on arrival) | 29 | 105,672 | 119,882 | 133,980 |
| plain transfer (`transfer_checked`, hooked) | 7 | 49,846 | 58,615 | 61,759 |
| pool buy (`swap`, hooked) | 3 | 107,736 | 110,735 | 133,236 |
| pool sell (`swap`, hooked, priced on arrival) | 5 | 106,364 | 119,762 | 127,418 |
| `migrate` (hooked seed transfer + `restore_venue_transfer` + `seed_pool`) | 4 | 163,545 | 178,545 | 181,545 |
| `claim_reflections` (`settle_claim` CPI + grossed-up hooked payout) | 2 | 102,235 | 112,568 | 112,568 |

The hook itself costs roughly 12,000 CU per transfer inside those figures (the venue specs' logs show `sigma_bagwork consumed 11,974`), plus Token-2022's own transfer-with-fee-and-hook overhead. Every path is O(1): no instruction touches more than two holder rows, and the price read happens only when the wall would bind. Well inside the 200,000 CU default; the suite requests 1,000,000 and never needs a third of it.

---

## 8. What is open

1. **Hardening the live price read** (spec §6, D-5): spot today; a previous-block
   or time-weighted read of the same pools is one function on each chain.
2. **Roll-out shape** (D-1): opt-in per launch today.
3. **The Solana client**: `src/lib/solana/programs.ts` builders do not yet append the
   hook's accounts or enroll on first touch; `tests/bagwork.ts` shows both. The
   web client's launch flow must create the Token-2022 mint with the two
   extensions in the same transaction as `create_launch_bagwork`.
4. **A harvest crank**: withheld fees sit in receiving accounts until anyone runs
   Token-2022's `harvest_withheld_tokens_to_mint` and `withdraw_withheld_to_vault`;
   the accumulator's balance lags the index until then (A10 (c)). The keeper is the
   natural owner.
5. **The dollar-stable pool on Solana** must be seeded by the DEX authority
   (`seed_venue_pool`) before the first Bagwork launch; `create_launch_bagwork`
   refuses without it.
