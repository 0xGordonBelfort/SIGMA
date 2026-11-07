// The EVM Big Red keeper's decision and its one transaction — shared by the
// sidecar (scripts/evm/bigred-keeper.ts) and anything else that has to agree
// with it about what fires. The Solana twin is scripts/bigred-keeper.ts.
//
// ── WHAT THIS DOES NOT DECIDE ──
// Every rule that makes a firing safe lives in SigmaBigRed and is applied by
// the contract to whoever calls `fire(true, …)`: the 0.5%-of-depth size cap
// (MAX_FIRE_BPS_OF_DEPTH, against `reserveQuoteForSizeBound` — the smaller of
// spot, the previous block's depth and pre-add depth for 600 blocks), the
// floor below which an auto firing is refused (MIN_AUTO_FIRE_BPS_OF_DEPTH),
// the spot-near-TWAP check, the derived slippage floor, the exact approval
// that is cleared after each leg, and the one-shot latch. The keeper asks the
// vault's own `canAutoFire()` — the same `_sizeFiring` the contract fires
// through — so the two cannot disagree about whether a firing is due. It
// never computes a trigger, a price or a size itself, and it holds no
// ETH/USD rate: `autoTriggerMarketCap` and `marketCapQuote()` are both in the
// market's quote base units already.
//
// ── WHAT IT DOES DECIDE ──
//   · which vaults exist — `MarketCreated(…, bigRed)` on every configured
//     source (the shared curve and the per-token SigmaLaunchFactory emit the
//     same event), bigRed != 0;
//   · whether to SWEEP first — the vault's dev share accrues as `claimable`
//     on the curve/market and on the pool, not in the vault. `pull()` and
//     `claimFromPool()` are permissionless and move value only into the vault,
//     so the keeper sweeps when the trigger is met and the swept balance is
//     what makes the firing real;
//   · when NOT to try — no pool set, pool not seeded, no prior-block depth
//     (the seed block: `reserveQuoteForSizeBound` is 0 there and the size cap
//     is 0, so nothing can fire), below the trigger, already fired.
//
// The keeper is a cranker. It pays gas and nothing else: the bought tokens
// and the LP shares stay in the vault for the creator, who withdraws them —
// and the unspent quote — in the market's own quote asset (withdrawQuote /
// withdrawTokens / removeLiquidityToCreator). The keeper never touches them.

import {
  decodeEventLog,
  parseAbi,
  parseAbiItem,
  zeroAddress,
  type Account,
  type Address,
  type Chain,
  type Hash,
  type PublicClient,
  type TransactionReceipt,
  type Transport,
  type WalletClient,
} from "viem";

/** SigmaBigRed, the keeper's slice. `quote()` exists only on the
 *  quote-generic vault (Stage 4); a vault without it is a native-ETH vault. */
export const KEEPER_VAULT_ABI = parseAbi([
  "function creator() view returns (address)",
  "function token() view returns (address)",
  "function curve() view returns (address)",
  "function pool() view returns (address)",
  "function quote() view returns (address)",
  "function autoTriggerMarketCap() view returns (uint256)",
  "function autoFired() view returns (bool)",
  "function buybackBps() view returns (uint16)",
  "function canAutoFire() view returns (bool)",
  "function marketCapQuote() view returns (uint256)",
  "function fire(bool auto_, uint256 minTokensOut)",
  "function pull()",
  "function claimFromPool()",
  "event Fired(bool auto_, uint256 quoteSpent, uint256 tokensBought, uint256 quoteToLiquidity)",
  // Declared so a simulated revert names its reason instead of a selector.
  "error NothingToFire()",
  "error TargetNotReached()",
  "error NoPool()",
  "error NothingToClaim()",
  "error AutoAlreadyFired()",
  "error SlippageExceeded()",
  "error FireTooSmall()",
  "error PriceOffTwap()",
  "error Reentrancy()",
]);

/**
 * Reverts that mean "not now", not "broken": the chain moved between the plan
 * and the send (another caller fired, a trade moved spot off the TWAP, the
 * size cap fell under the floor). Nothing was sent — `fireVault` simulates
 * first — so the keeper defers to its next pass instead of counting a failure.
 * PriceOffTwap in particular is EXPECTED after a price move: canAutoFire()
 * reads the TWAP cap, fire() additionally requires spot within 2% of the TWAP,
 * so a vault can be due by the first and refused by the second until the
 * average catches up.
 */
export const DEFERRABLE_REVERTS = [
  "PriceOffTwap",
  "TargetNotReached",
  "FireTooSmall",
  "NothingToFire",
  "AutoAlreadyFired",
  "NothingToClaim",
] as const;

export function deferrableRevert(e: unknown): (typeof DEFERRABLE_REVERTS)[number] | null {
  const msg = e instanceof Error ? e.message : String(e);
  return DEFERRABLE_REVERTS.find((n) => new RegExp(`\\b${n}\\b`).test(msg)) ?? null;
}

export const KEEPER_POOL_ABI = parseAbi([
  "function seeded() view returns (bool)",
  "function reserveQuote() view returns (uint256)",
  "function reserveQuoteForSizeBound() view returns (uint256)",
  "function claimable(address) view returns (uint256)",
]);

/** The curve or per-token market the vault pulls its dev share from. */
export const KEEPER_VENUE_ABI = parseAbi(["function claimable(address) view returns (uint256)"]);

const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);

/** Emitted by BOTH SigmaBondingCurve and SigmaLaunchFactory, same signature. */
export const MARKET_CREATED_EVENT = parseAbiItem(
  "event MarketCreated(address indexed token, address indexed creator, uint256 virtualQuote, uint256 virtualToken, address bigRed)"
);

/** Mirrors SigmaBigRed.MAX_FIRE_BPS_OF_DEPTH — used only to CHECK a firing
 *  in the log, never to size one (the contract sizes). */
export const MAX_FIRE_BPS_OF_DEPTH = 50n;
/** Mirrors SigmaBigRed.MIN_AUTO_FIRE_BPS_OF_DEPTH (MAX / 10) — used to decide
 *  whether a SWEEP can lead to a fire, so gas is never spent on one that can't. */
export const MIN_AUTO_FIRE_BPS_OF_DEPTH = 5n;
const BPS = 10_000n;

export type KeeperSource = { label: string; address: Address; fromBlock: bigint };

export type KeeperVault = { vault: Address; token: Address; creator: Address; source: Address };

type Client = PublicClient<Transport, Chain | undefined>;

/**
 * Scan each source for `MarketCreated` with a vault, from the source's cursor
 * to `toBlock`. Ranges are halved on error (providers cap getLogs spans
 * differently) down to `minChunk`.
 *
 * ⚠️ VAULTS ARE HANDED TO `onFound` BEFORE THE CURSOR MOVES PAST THEM. The
 * cursor is the caller's long-lived state; the return value is not. Advancing
 * the cursor and then throwing on a later chunk (or source) used to drop every
 * vault already found in this call — and the next pass started past them, so
 * they were never polled until a restart.
 */
export async function discoverVaults(
  client: Client,
  sources: KeeperSource[],
  cursors: Map<Address, bigint>,
  opts: { toBlock: bigint; chunk?: bigint; minChunk?: bigint; onFound: (v: KeeperVault) => void }
): Promise<KeeperVault[]> {
  const found: KeeperVault[] = [];
  const minChunk = opts.minChunk ?? 1_000n;
  for (const s of sources) {
    let from = cursors.get(s.address) ?? s.fromBlock;
    let chunk = opts.chunk ?? 200_000n;
    while (from <= opts.toBlock) {
      const to = from + chunk - 1n > opts.toBlock ? opts.toBlock : from + chunk - 1n;
      let logs;
      try {
        logs = await client.getLogs({ address: s.address, event: MARKET_CREATED_EVENT, fromBlock: from, toBlock: to });
      } catch (e) {
        if (chunk > minChunk) {
          chunk = chunk / 2n;
          continue;
        }
        throw e;
      }
      for (const l of logs) {
        const { token, creator, bigRed } = l.args;
        if (!token || !creator || !bigRed || bigRed === zeroAddress) continue;
        const v = { vault: bigRed, token, creator, source: s.address };
        found.push(v);
        opts.onFound(v);
      }
      from = to + 1n;
      cursors.set(s.address, from);
    }
  }
  return found;
}

export type VaultStatus =
  | "MANUAL_ONLY" // autoTriggerMarketCap == 0
  | "AUTO_FIRED" // the one-shot latch is closed
  | "NO_POOL" // the creator has not pointed the vault at the pool (setPool)
  | "POOL_NOT_SEEDED"
  | "NO_PRIOR_BLOCK_DEPTH" // seed block / zero size-bound depth: the size cap is 0
  | "BELOW_TRIGGER"
  | "TOO_SMALL" // trigger met, but even with every sweep the firing is under the floor
  | "NEEDS_SWEEP" // trigger met and sweeping makes the firing larger: pull()/claimFromPool() first
  | "READY"; // canAutoFire() is true and nothing pending would make the firing larger

export type VaultPlan = {
  status: VaultStatus;
  vault: Address;
  token: Address;
  /** address(0) = native ETH. */
  quote: Address;
  decimals: number;
  symbol: string;
  pool: Address | null;
  venue: Address;
  trigger: bigint;
  /** marketCapQuote(): TWAP price × supply, quote base units. */
  marketCap: bigint;
  /** reserveQuoteForSizeBound(): the depth the size cap is taken from. */
  depth: bigint;
  /** Owed to the vault on the curve/market and on the pool. */
  sweepVenue: bigint;
  sweepPool: bigint;
  /** The vault's quote balance — what a firing spends now. */
  balance: bigint;
  buybackBps: number;
  /** min(balance, cap) now, and after every sweep — the contract's budget. */
  budgetNow: bigint;
  budgetSwept: bigint;
  /** The block every read above was pinned to. */
  block: bigint;
};

const describeStatus: Record<VaultStatus, string> = {
  MANUAL_ONLY: "manual only (no auto trigger)",
  AUTO_FIRED: "already fired (one-shot latched)",
  NO_POOL: "no pool set — the creator must connect it from the dashboard (setPool is creator-only)",
  POOL_NOT_SEEDED: "pool not seeded",
  NO_PRIOR_BLOCK_DEPTH: "no prior-block depth (seed block) — the size cap is 0, retry next block",
  BELOW_TRIGGER: "below the trigger",
  TOO_SMALL: "trigger met, but the vault's firing is under the auto floor even after sweeping — waiting for fees",
  NEEDS_SWEEP: "trigger met — sweeping accrued dev share into the vault first, so the one-shot fires at full size",
  READY: "READY — canAutoFire() is true",
};
export function describeVaultStatus(s: VaultStatus): string {
  return describeStatus[s];
}

/** Format a quote amount in its own units for the log. */
export function fmtQuote(raw: bigint, decimals: number, symbol: string): string {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, "0").slice(0, Math.min(decimals, 8)).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""} ${symbol} (${raw} raw)`;
}

/** Read everything the decision needs at ONE block. */
export async function planVault(client: Client, vault: Address): Promise<VaultPlan> {
  const block = await client.getBlockNumber();
  const at = <T>(address: Address, abi: readonly unknown[], functionName: string, args: unknown[] = []) =>
    client.readContract({ address, abi, functionName, args, blockNumber: block } as never) as Promise<T>;

  const [token, venue, poolRaw, trigger, autoFired] = await Promise.all([
    at<Address>(vault, KEEPER_VAULT_ABI, "token"),
    at<Address>(vault, KEEPER_VAULT_ABI, "curve"),
    at<Address>(vault, KEEPER_VAULT_ABI, "pool"),
    at<bigint>(vault, KEEPER_VAULT_ABI, "autoTriggerMarketCap"),
    at<boolean>(vault, KEEPER_VAULT_ABI, "autoFired"),
  ]);
  // A pre-Stage-4 vault has no quote(): it is native by construction. ONLY a
  // revert means that — a timeout or a lagging node must not turn a 6-decimal
  // vault into an 18-decimal "ETH" one in the plan and the log.
  let quote: Address = zeroAddress;
  try {
    quote = await at<Address>(vault, KEEPER_VAULT_ABI, "quote");
  } catch (e) {
    if (!isContractRevert(e)) throw e;
    quote = zeroAddress;
  }
  let decimals = 18;
  let symbol = "ETH";
  if (quote !== zeroAddress) {
    [decimals, symbol] = await Promise.all([
      at<number>(quote, ERC20_ABI, "decimals").then(Number),
      at<string>(quote, ERC20_ABI, "symbol").catch(() => "QUOTE"),
    ]);
  }
  const pool = poolRaw === zeroAddress ? null : poolRaw;
  const base: VaultPlan = {
    status: "BELOW_TRIGGER",
    vault,
    token,
    quote,
    decimals,
    symbol,
    pool,
    venue,
    trigger,
    marketCap: 0n,
    depth: 0n,
    sweepVenue: 0n,
    sweepPool: 0n,
    balance: 0n,
    buybackBps: 0,
    budgetNow: 0n,
    budgetSwept: 0n,
    block,
  };
  if (trigger === 0n) return { ...base, status: "MANUAL_ONLY" };
  if (autoFired) return { ...base, status: "AUTO_FIRED" };
  if (!pool) return { ...base, status: "NO_POOL" };
  if (!(await at<boolean>(pool, KEEPER_POOL_ABI, "seeded"))) return { ...base, status: "POOL_NOT_SEEDED" };

  const [depth, marketCap, sweepVenue, sweepPool, buybackBps, balance] = await Promise.all([
    at<bigint>(pool, KEEPER_POOL_ABI, "reserveQuoteForSizeBound"),
    at<bigint>(vault, KEEPER_VAULT_ABI, "marketCapQuote"),
    at<bigint>(venue, KEEPER_VENUE_ABI, "claimable", [vault]),
    at<bigint>(pool, KEEPER_POOL_ABI, "claimable", [vault]),
    at<number>(vault, KEEPER_VAULT_ABI, "buybackBps").then(Number),
    quote === zeroAddress
      ? client.getBalance({ address: vault, blockNumber: block })
      : at<bigint>(quote, ERC20_ABI, "balanceOf", [vault]),
  ]);
  // The contract's own sizing (_sizeFiring / _autoFillIsReal), restated ONLY to
  // decide whether a sweep is worth its gas — never to size a firing.
  const cap = (depth * MAX_FIRE_BPS_OF_DEPTH) / BPS;
  const floor = (depth * MIN_AUTO_FIRE_BPS_OF_DEPTH) / BPS;
  const clamp = (x: bigint) => (x > cap ? cap : x);
  const budgetNow = clamp(balance);
  const budgetSwept = clamp(balance + sweepVenue + sweepPool);
  const read = { ...base, depth, marketCap, sweepVenue, sweepPool, balance, buybackBps, budgetNow, budgetSwept };
  // The seed block: the previous block's depth is 0, so the size cap is 0 and
  // the contract refuses (NothingToFire). Ask again next block.
  if (depth === 0n) return { ...read, status: "NO_PRIOR_BLOCK_DEPTH" };
  if (marketCap < trigger) return { ...read, status: "BELOW_TRIGGER" };
  // Even with every sweep the firing would be under the floor, or the buyback
  // leg rounds to nothing: no sweep can help, so none is paid for.
  if (budgetSwept === 0n || budgetSwept < floor || (budgetSwept * BigInt(buybackBps)) / BPS === 0n) {
    return { ...read, status: "TOO_SMALL" };
  }
  // The latch is ONE-SHOT: never spend it on a smaller balance than a sweep
  // would give. Sweep first whenever it raises the budget.
  if (budgetSwept > budgetNow) return { ...read, status: "NEEDS_SWEEP" };
  if (await at<boolean>(vault, KEEPER_VAULT_ABI, "canAutoFire")) return { ...read, status: "READY" };
  return { ...read, status: "TOO_SMALL" };
}

/** A revert (the function is missing or refused) as opposed to a transport
 *  error (timeout, lagging node, rate limit). */
function isContractRevert(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 6 && cur; i++) {
    const name = (cur as { name?: string }).name ?? "";
    if (name === "ContractFunctionRevertedError" || name === "ContractFunctionZeroDataError") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return /execution reverted|returned no data/i.test(e instanceof Error ? e.message : String(e));
}

export type FireRecord = {
  vault: Address;
  token: Address;
  quote: Address;
  symbol: string;
  decimals: number;
  trigger: bigint;
  marketCap: bigint;
  /** reserveQuoteForSizeBound at the plan block. */
  depth: bigint;
  depthBlock: bigint;
  /** The pool's reserveQuote at the end of the block BEFORE the fire — the
   *  previous-block depth the contract sizes against (its denominator is the
   *  min of this, spot and any maturing add, so this is an upper bound). */
  depthPrevBlock: bigint;
  /** Fired.quoteSpent — the BUYBACK leg only. */
  buybackQuote: bigint;
  tokensBought: bigint;
  /** Fired.quoteToLiquidity — the liquidity leg. */
  liquidityQuote: bigint;
  /** Both legs: what left the vault. */
  totalSpent: bigint;
  /** totalSpent ÷ depthPrevBlock, in bps — ≤ MAX_FIRE_BPS_OF_DEPTH whenever the
   *  contract held its cap (the true denominator is ≤ depthPrevBlock). */
  spentBpsOfDepth: number;
  /** ERC-20 quotes only: the vault's allowance to the pool after the fire. */
  allowanceAfter: bigint | null;
  tx: Hash;
  block: bigint;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  gasCostWei: bigint;
  sweeps: Hash[];
};

type Wallet = WalletClient<Transport, Chain, Account>;

/** estimateGas × 1.5 — the margin every EVM send in this repo uses. */
async function sendWithMargin(
  client: Client,
  wallet: Wallet,
  vault: Address,
  functionName: "fire" | "pull" | "claimFromPool",
  args: readonly unknown[]
): Promise<Hash> {
  // Simulate first: a revert surfaces with its reason and nothing is sent.
  const call = { address: vault, abi: KEEPER_VAULT_ABI, functionName, args, account: wallet.account } as never;
  const { request } = await client.simulateContract(call);
  // ⚠️ estimateCONTRACTGas, not estimateGas. estimateGas takes `to`/`data` and
  // silently ignores `address`/`abi`/`functionName` — handed the simulate
  // request it priced an EMPTY call (~53k), and every fire ran out of gas at
  // 1.5x that (~79k) against the ~420k it needs. Measured on the fork.
  const gas = await client.estimateContractGas(call);
  return wallet.writeContract({ ...(request as object), gas: (gas * 3n) / 2n } as never);
}

/** Long enough for a congested L2 sequencer; a timeout is NOT a failure —
 *  the hash was handed to `onBroadcast` and the caller checks it next pass. */
export const RECEIPT_TIMEOUT_MS = 300_000;

/**
 * Sweep if needed, then fire the vault's AUTO trigger. Returns `fired: null`
 * (with the fresh plan) when the vault is not READY after sweeping. Throws on
 * a revert — the latch is set inside the same call, so a revert leaves the
 * vault armed. Every broadcast hash goes to `onBroadcast` BEFORE its receipt
 * is awaited, so a receipt that times out is never mistaken for a failure.
 */
export async function fireVault(
  client: Client,
  wallet: Wallet,
  plan: VaultPlan,
  onBroadcast: (hash: Hash, kind: "pull" | "claimFromPool" | "fire") => void = () => {}
): Promise<{ fired: FireRecord | null; plan: VaultPlan }> {
  const sweeps: Hash[] = [];
  let p = plan;
  if (p.status === "NEEDS_SWEEP") {
    for (const [kind, owed] of [["pull", p.sweepVenue], ["claimFromPool", p.sweepPool]] as const) {
      if (owed === 0n) continue;
      const h = await sendWithMargin(client, wallet, p.vault, kind, []);
      onBroadcast(h, kind);
      const r = await client.waitForTransactionReceipt({ hash: h, timeout: RECEIPT_TIMEOUT_MS });
      if (r.status !== "success") throw new Error(`${kind}() reverted (${h})`);
      sweeps.push(h);
    }
    p = await planVault(client, p.vault);
  }
  if (p.status !== "READY") return { fired: null, plan: p };

  // minTokensOut is the caller's floor; on the AUTO path the contract derives
  // its own floor from the pool's quote less AUTO_MAX_SLIPPAGE_BPS, so 0 here
  // adds nothing and removes nothing.
  const hash = await sendWithMargin(client, wallet, p.vault, "fire", [true, 0n]);
  onBroadcast(hash, "fire");
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
  if (receipt.status !== "success") throw new Error(`fire(true) reverted (${hash})`);
  return { plan: p, fired: await fireRecordFromReceipt(client, p, receipt, sweeps) };
}

/** Build the log record from a mined fire — also used for a receipt that only
 *  arrives on a later pass. */
export async function fireRecordFromReceipt(
  client: Client,
  p: VaultPlan,
  receipt: TransactionReceipt,
  sweeps: Hash[] = []
): Promise<FireRecord> {
  // Fired(auto_, toBuy, bought, spent - toBuy): the first amount is the
  // buyback leg only, the last the liquidity leg.
  let quoteSpent = 0n;
  let tokensBought = 0n;
  let quoteToLiquidity = 0n;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== p.vault.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: KEEPER_VAULT_ABI, data: log.data, topics: log.topics });
      if (ev.eventName === "Fired") {
        ({ quoteSpent, tokensBought, quoteToLiquidity } = ev.args as {
          quoteSpent: bigint;
          tokensBought: bigint;
          quoteToLiquidity: bigint;
        });
      }
    } catch {
      /* not the vault's event */
    }
  }
  const prevBlock = receipt.blockNumber - 1n;
  const depthPrevBlock = p.pool
    ? ((await client.readContract({
        address: p.pool,
        abi: KEEPER_POOL_ABI,
        functionName: "reserveQuote",
        blockNumber: prevBlock,
      })) as bigint)
    : 0n;
  let allowanceAfter: bigint | null = null;
  if (p.quote !== zeroAddress && p.pool) {
    allowanceAfter = (await client.readContract({
      address: p.quote,
      abi: ERC20_ABI,
      functionName: "allowance",
      args: [p.vault, p.pool],
      blockNumber: receipt.blockNumber,
    })) as bigint;
  }
  const totalSpent = quoteSpent + quoteToLiquidity;
  return {
    vault: p.vault,
    token: p.token,
    quote: p.quote,
    symbol: p.symbol,
    decimals: p.decimals,
    trigger: p.trigger,
    marketCap: p.marketCap,
    depth: p.depth,
    depthBlock: p.block,
    depthPrevBlock,
    buybackQuote: quoteSpent,
    tokensBought,
    liquidityQuote: quoteToLiquidity,
    totalSpent,
    spentBpsOfDepth: depthPrevBlock > 0n ? Number((totalSpent * 1_000_000n) / depthPrevBlock) / 100 : 0,
    allowanceAfter,
    tx: receipt.transactionHash,
    block: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    effectiveGasPrice: receipt.effectiveGasPrice,
    gasCostWei: receipt.gasUsed * receipt.effectiveGasPrice,
    sweeps,
  };
}

/** One log line per fire: vault, trigger, depth at fire, payout, gas. */
export function formatFireRecord(f: FireRecord): string {
  const q = (v: bigint) => fmtQuote(v, f.decimals, f.symbol);
  return [
    `FIRED vault=${f.vault} token=${f.token} quote=${f.quote === zeroAddress ? "native" : f.quote}`,
    `  trigger=${q(f.trigger)} marketCap(TWAP)=${q(f.marketCap)}`,
    `  depthAtFire=${q(f.depthPrevBlock)} (pool depth at the end of block ${f.block - 1n}, the block before the fire; plan read ${q(f.depth)} at block ${f.depthBlock})`,
    `  spent=${q(f.totalSpent)} = ${f.spentBpsOfDepth} bps of depth (cap ${MAX_FIRE_BPS_OF_DEPTH} bps)` +
      ` · buyback ${q(f.buybackQuote)} -> ${f.tokensBought} token base units · liquidity ${q(f.liquidityQuote)}`,
    `  payout: the bought tokens and the LP shares` +
      ` — held in the vault for the creator (withdrawn in ${f.symbol})`,
    `  approvalAfter=${f.allowanceAfter === null ? "n/a (native)" : f.allowanceAfter.toString()}` +
      ` gasUsed=${f.gasUsed} gasPrice=${f.effectiveGasPrice} cost=${fmtQuote(f.gasCostWei, 18, "ETH")}` +
      (f.sweeps.length ? ` sweeps=${f.sweeps.join(",")}` : "") +
      ` tx=${f.tx}`,
  ].join("\n");
}
