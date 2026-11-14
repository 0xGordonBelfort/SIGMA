# Which block clock should SigmaPool count on Robinhood? — design note, 2026-11-14

**Status: DECIDED 2026-11-14 — NO. Keep Ethereum's 12 s clock. The founder answered
the yes/no below with "No — keep 12 s". The only edit is comments in
`SigmaPool.sol`; there is no logic change and no redeploy.**

## The fact

On Robinhood Chain (Arbitrum Nitro, settling to Ethereum), Solidity's
`block.number` is **Ethereum's L1 block number**, not Robinhood's own block.
Measured today against both RPCs, by running the `NUMBER` opcode in an
`eth_call` and comparing it with the block header:

| | `NUMBER` opcode | Robinhood block (header) | header `l1BlockNumber` |
|---|---|---|---|
| mainnet 4663 | 26,415,747 | 114,442,444 | 26,415,747 |
| testnet 46630 | 12,135,615 | 153,345,207 | 12,135,615 |

Cadence over the last 36,000 Robinhood blocks:

| | Robinhood block | Ethereum block | 600 "blocks" as the contract counts them |
|---|---|---|---|
| mainnet | 0.109 s | 12.05 s | **~120 min** |
| testnet | 0.194 s | 12.11 s | **~121 min** |

## What this changes in SigmaPool

`block.number` is used in exactly one contract, `contracts/evm/SigmaPool.sol`, in
two places. Both protect the **Big Red fire bound** (`reserveQuoteForSizeBound`, read by
`SigmaBigRed`), and nothing else:

1. **Per-block snapshot (`_touch`, `reserveQuotePrevBlock`).** The intent is
   "depth as of the end of the previous block". On Robinhood, one "block" is
   one Ethereum block, which is about 110 Robinhood blocks. The snapshot is the
   reserve at the start of a ~12 s window, not the previous 0.1 s block.
2. **Liquidity maturity (`LIQUIDITY_MATURITY_BLOCKS = 600`).** Its doc says
   "~60s at Robinhood's MEASURED 0.1009 s/block". In practice it is **~2 hours**.
   New LP depth does not raise Big Red's firing cap for two hours, and the
   anti-laundering carry chain lasts two hours.

Nothing else reads the block number. Every TWAP, deadline, Golden Hour and
marketing window runs on `block.timestamp`, which is real seconds on every
chain. The bonding curve, Gold, Big Red and the factories never read
`block.number`.

## Why it is not a vulnerability

Every term in the size bound is a **minimum**. It can only lower the cap and
never raise it (the contract's own doc says so, and the 94.76× JIT findings were
fixed on that property). A coarser snapshot and a longer maturity are strictly
more conservative:

- The JIT trick (add depth, then fire on the next block) now has to span an
  Ethereum block, and the added depth then waits two hours, not one minute.
- If the sequencer's L1 number stalls, maturity stalls too. Firings only get
  smaller, and a firing clamped to nothing reverts with the AUTO latch still
  armed.

The cost is product-side only: for two hours after a third party adds
liquidity, Big Red firings are sized against the pre-add depth. Graduation's
seed is not an "add" and counts at once.

## The question

**Should the pool count Robinhood's own 0.1 s blocks instead of Ethereum's 12 s ones?**

- **No: keep Ethereum's clock (recommended).** No contract change and no
  redeploy. The only edit is a comment fix: the doc on `LIQUIDITY_MATURITY_BLOCKS`
  and `_touch` would say "Ethereum L1 blocks on Nitro, ~2 h / ~12 s windows".
  The same bytecode behaves the same on Ethereum mainnet, where Sigma also
  launches. If two hours later proves too slow, a retune of the constant
  (600 → 5 ≈ 60 s) is a one-line change. That change would ship with the next
  pool redeploy.
- **Yes: count Robinhood blocks.** This reads `ArbSys(0x64).arbBlockNumber()`
  in place of `block.number`, which restores the 60 s / 0.1 s figures the docs
  promise. The cost:
  - a precompile call on every mutating pool call
  - a chain switch, because that address has no code on Ethereum mainnet, so
    the decode would revert
  - a weaker per-block snapshot, which would cover 0.1 s of activity instead
    of about 12 s
  - a new factory and pool deployment on testnet; existing pools keep
    today's behaviour forever, because the code is immutable

A third option sits outside the yes/no: key both rules on `block.timestamp`
seconds. It is portable and gives true wall-clock maturity. It is the same
redeploy cost as "yes" and has its own review surface, because the sequencer
sets the timestamp. It is listed only so that it is on the record.

Either answer leaves `scripts/verify-fee-invariants.ts` untouched: this is not
a fee-split change.
