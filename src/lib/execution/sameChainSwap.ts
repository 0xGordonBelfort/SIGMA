// NOT `import "server-only"` — shared with the sidecars, like the rest of the
// execution layer.

// Selling a bought token back into the USD balance, WITHOUT a bridge.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS EXISTS INSTEAD OF §3.8's EVM SELL ARM
// ══════════════════════════════════════════════════════════════════════════
// §3.8 routes a sell back through deBridge: token on Base → USDC on Solana.
// Measured live, that costs a FLAT fee in the SOURCE chain's NATIVE token,
// charged as msg.value — 0.001 ETH (~$2.37) on Base, 0.005 BNB (~$3.35) on
// BNB — which no paymaster can sponsor, because paymasters cover gas and this
// is value. On a $5 position that is roughly half of it.
//
// But the token is ALREADY on a chain whose stablecoin the ledger accepts. It
// does not need to travel. Swapping it same-chain into that chain's stablecoin
// costs ~$0.003 of gas, and the deposit watcher then credits the proceeds to
// the USD balance exactly as it credits any other deposit — a path already
// proven in production when a WETH→USDC swap credited $5.104766 unprompted.
//
// So: no bridge, no intent row, no ledger lock. The user swaps a token they
// already hold, and the money reappears as balance. The ONLY thing that moves
// the ledger is the deposit watcher, which is the same code that has been
// crediting deposits all along.
//
// ── WHERE THIS DOES NOT WORK, AND WHY THAT IS STATED NOT HIDDEN ──
// Robinhood Chain has no Uniswap V3 deployment. Verified by reading bytecode
// at the canonical factory/router/quoter addresses: no code. A token bought on
// Robinhood cannot be sold this way and needs the deBridge path. Returning a
// clear NO_DEX_ON_CHAIN is better than quoting a swap that cannot execute.

import { createPublicClient, http, encodeFunctionData } from "viem";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { assetFor } from "@/lib/ledger/assets";
import { CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { DEFAULT_SLIPPAGE_BPS } from "@/lib/trading/slippage";

/** Uniswap V3 deployments. Every address VERIFIED by reading its bytecode on
 *  the chain itself — an address with no code silently makes every quote fail
 *  with an opaque revert. */
export const UNISWAP: Partial<
  Record<SigmaChain, { factory: `0x${string}`; router: `0x${string}`; quoter: `0x${string}` }>
> = {
  base: {
    factory: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
    router: "0x2626664c2603336E57B271c5C0b26F421741e481",
    quoter: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
  },
  bsc: {
    factory: "0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7",
    router: "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2",
    quoter: "0x78D78E420Da98ad378D7799bE8f4AF69033EB077",
  },
  ethereum: {
    factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  },
  // HyperSwap V3. PROVEN on-chain, not transcribed:
  //   factory  24,351 bytes; getPool(WHYPE, USDC, ·) populated at 4 tiers
  //   router   router.factory() -> 0xb1c0fa0b…  (matches the factory above)
  //            router.WETH9()   -> 0x5555…5555 (matches WRAPPED_NATIVE)
  //   quoter   quoteExactInputSingle(1 WHYPE -> USDC, fee 3000) -> 83.0035,
  //            against a pool holding 2,249 WHYPE + $530,682 whose own slot0
  //            spot is 83.26 — correct once fees and slippage are taken out.
  //
  // ⚠️ DO NOT PASTE BASE/BSC ADDRESSES ONTO 999. The canonical Uniswap V3
  // factory address carries 2,109 bytes of unrelated code on this chain, so
  // a getCode()-only check — the standard this file sets one paragraph up —
  // would have waved it straight through.
  //
  // ⚠️ THE FEE-500 WHYPE/USDC POOL IS DUST: 0 WHYPE and $1.04 of USDC, while
  // still reporting a $62.50 slot0 price. Quoting 1 HYPE through it returns
  // $0.94. FEE_TIERS below picks by QUOTED OUTPUT across all four tiers,
  // which is exactly what makes this chain safe to add — a fixed-tier
  // integration would be robbed on every single swap.
  hyperevm: {
    factory: "0xB1c0fa0B789320044A6F623cFe5eBda9562602E3",
    router: "0x4E2960a8cd19B467b82d26D83fAcb0fAE26b094D",
    quoter: "0x03A918028f22D9E1473B7959C927AD7425A45C7C",
  },
  // robinhood: deliberately absent — no Uniswap deployment exists there.
};

/** The wrapped form of each chain's gas token.
 *
 *  Needed because a position CAN be the native coin — the intent rail records
 *  it as the 0x0…0 sentinel — and Uniswap has no pool for a sentinel. Quoting
 *  the wrapped equivalent is exact, not an approximation: wrapping is 1:1 by
 *  construction.
 *
 *  VERIFIED on-chain, not transcribed — getCode() returns bytecode, symbol()
 *  matches, decimals() == 18, and a USDC pool exists at all four fee tiers on
 *  both chains. An address with no code fails every quote with an opaque
 *  revert, which is indistinguishable from "this token is worthless".
 */
export const WRAPPED_NATIVE: Partial<Record<SigmaChain, `0x${string}`>> = {
  base: "0x4200000000000000000000000000000000000006", // WETH
  bsc: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",  // WBNB
  ethereum: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
  // WHYPE. Verified: symbol() -> "WHYPE", decimals() -> 18, and it is the
  // address the router itself returns from WETH9().
  hyperevm: "0x5555555555555555555555555555555555555555",
  // robinhood: absent — no Uniswap deployment to quote against anyway.
};

/** Fee tiers, cheapest first. The best tier is chosen by QUOTED OUTPUT, never
 *  assumed: a WETH/USDC quote differed between the 0.01% and 0.05% pools by
 *  254 micro-USD on $5, and the cheaper tier is not always the deeper one. */
export const FEE_TIERS = [100, 500, 3000, 10000] as const;

const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view",
    inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view",
    inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view",
    inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "allowance", stateMutability: "view",
    inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }],
    outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable",
    inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }],
    outputs: [{ type: "bool" }] },
] as const;

export const FACTORY_ABI = [
  { type: "function", name: "getPool", stateMutability: "view",
    inputs: [{ type: "address" }, { type: "address" }, { type: "uint24" }],
    outputs: [{ type: "address" }] },
] as const;

export const QUOTER_ABI = [
  { type: "function", name: "quoteExactInputSingle", stateMutability: "nonpayable",
    inputs: [{ type: "tuple", components: [
      { name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" },
      { name: "amountIn", type: "uint256" }, { name: "fee", type: "uint24" },
      { name: "sqrtPriceLimitX96", type: "uint160" }] }],
    outputs: [{ name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96After", type: "uint160" },
      { name: "ticksCrossed", type: "uint32" },
      { name: "gasEstimate", type: "uint256" }] },
] as const;

const ROUTER_ABI = [
  { type: "function", name: "exactInputSingle", stateMutability: "payable",
    inputs: [{ type: "tuple", name: "params", components: [
      { name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" },
      { name: "fee", type: "uint24" }, { name: "recipient", type: "address" },
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMinimum", type: "uint256" },
      { name: "sqrtPriceLimitX96", type: "uint160" }] }],
    outputs: [{ name: "amountOut", type: "uint256" }] },
] as const;

export type SwapQuote = {
  chain: SigmaChain;
  token: `0x${string}`;
  tokenSymbol: string;
  tokenDecimals: number;
  /** Everything the wallet holds of this token. */
  balanceRaw: string;
  amountInRaw: string;
  /** The chain's stablecoin — USDC, or USDG on Robinhood. */
  stableSymbol: string;
  stableDecimals: number;
  quotedOutRaw: string;
  minOutRaw: string;
  feeTier: number;
  /** null when the router is already approved for at least amountIn. */
  approve: { to: `0x${string}`; data: `0x${string}` } | null;
  swap: { to: `0x${string}`; data: `0x${string}` };
};

export class NoDexError extends Error {}
export class NoPoolError extends Error {}

/**
 * Price and build a same-chain sell of `token` into the chain's stablecoin.
 *
 * `slippageBps` floors the swap ON CHAIN via amountOutMinimum, so a quote that
 * goes stale between building and signing reverts rather than filling badly.
 */
export async function buildSellToStable(args: {
  chain: SigmaChain;
  owner: `0x${string}`;
  token: `0x${string}`;
  /** Omit to sell the entire balance. */
  amountInRaw?: bigint;
  slippageBps?: number;
}): Promise<SwapQuote> {
  const { chain, owner, token } = args;
  const slippageBps = args.slippageBps ?? DEFAULT_SLIPPAGE_BPS; // the platform default, every chain

  const uni = UNISWAP[chain];
  if (!uni) {
    throw new NoDexError(
      `${CHAINS[chain].label} has no Uniswap V3 deployment, so a token there ` +
        `cannot be sold same-chain. It has to travel by bridge instead.`
    );
  }

  const stable = assetFor(chain);
  const stableAddr = stable.address as `0x${string}`;
  if (token.toLowerCase() === stableAddr.toLowerCase()) {
    throw new NoPoolError(
      `That is already ${stable.symbol} — it is your balance, not a position.`
    );
  }

  const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });

  const [balanceRaw, tokenDecimals, tokenSymbol] = await Promise.all([
    client.readContract({ address: token, abi: ERC20_ABI, functionName: "balanceOf", args: [owner] }) as Promise<bigint>,
    client.readContract({ address: token, abi: ERC20_ABI, functionName: "decimals" }) as Promise<number>,
    client.readContract({ address: token, abi: ERC20_ABI, functionName: "symbol" }) as Promise<string>,
  ]);

  const amountIn = args.amountInRaw ?? balanceRaw;
  if (amountIn <= 0n) throw new NoPoolError("Nothing of that token to sell.");
  if (amountIn > balanceRaw) {
    throw new NoPoolError(
      `You hold ${balanceRaw} raw units of ${tokenSymbol}, less than the ${amountIn} requested.`
    );
  }

  // ── PICK THE TIER BY QUOTED OUTPUT ──
  // SEQUENTIALLY, not concurrently. Firing four tiers at once rate-limits the
  // public RPC (mainnet.base.org), and the failures then look exactly like
  // "no liquidity" — the first version of this reported "No Uniswap pool" for
  // a pair with two healthy pools. Set BASE_RPC_URL/BSC_RPC_URL to a real
  // provider and this is fast either way; four sequential reads is not the
  // bottleneck worth risking a wrong answer for.
  const found: Array<{ fee: number; out: bigint }> = [];
  let rpcFailures = 0;
  for (const fee of FEE_TIERS) {
    let pool: string;
    try {
      pool = (await client.readContract({
        address: uni.factory, abi: FACTORY_ABI, functionName: "getPool",
        args: [token, stableAddr, fee],
      })) as string;
    } catch {
      // Could not ASK whether the pool exists — that is not the same as it not
      // existing, and must never be reported as "cannot be sold".
      rpcFailures++;
      continue;
    }
    if (/^0x0{40}$/i.test(pool)) continue; // genuinely no pool at this tier

    try {
      const sim = await client.simulateContract({
        address: uni.quoter, abi: QUOTER_ABI, functionName: "quoteExactInputSingle",
        args: [{ tokenIn: token, tokenOut: stableAddr, amountIn, fee, sqrtPriceLimitX96: 0n }],
      });
      const out = (sim.result as readonly bigint[])[0];
      if (out > 0n) found.push({ fee, out });
    } catch (e) {
      // A pool that EXISTS but will not quote is usually empty — a real
      // "no liquidity here". An RPC transport failure is not; count it so a
      // total wash-out is reported honestly below.
      if (/RPC Request failed|fetch failed|timeout|rate/i.test(String(e))) rpcFailures++;
    }
  }

  if (found.length === 0 && rpcFailures > 0) {
    throw new NoPoolError(
      `Could not price ${tokenSymbol} → ${stable.symbol} on ${CHAINS[chain].label} ` +
        `right now — ${rpcFailures} of ${FEE_TIERS.length} pool checks failed at the ` +
        `RPC, so this is a temporary read failure rather than a missing market. ` +
        `Try again shortly.`
    );
  }

  const best = found.sort((a, b) => (b.out > a.out ? 1 : -1))[0];
  if (!best) {
    throw new NoPoolError(
      `No Uniswap pool with liquidity for ${tokenSymbol} → ${stable.symbol} on ${CHAINS[chain].label}.`
    );
  }

  const minOut = (best.out * BigInt(10_000 - slippageBps)) / 10_000n;

  // Approve only when the existing allowance is short. Re-approving costs a
  // whole transaction and a signature for nothing.
  // A failed allowance read must NOT abort the quote. Assuming "not approved"
  // costs at most one extra approve transaction, which is idempotent and
  // harmless; aborting would tell the user their position cannot be sold
  // because one read timed out.
  let allowance = 0n;
  try {
    allowance = (await client.readContract({
      address: token, abi: ERC20_ABI, functionName: "allowance", args: [owner, uni.router],
    })) as bigint;
  } catch {
    allowance = 0n;
  }

  return {
    chain,
    token,
    tokenSymbol,
    tokenDecimals,
    balanceRaw: balanceRaw.toString(),
    amountInRaw: amountIn.toString(),
    stableSymbol: stable.symbol,
    stableDecimals: stable.decimals,
    quotedOutRaw: best.out.toString(),
    minOutRaw: minOut.toString(),
    feeTier: best.fee,
    approve:
      allowance >= amountIn
        ? null
        : {
            to: token,
            data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [uni.router, amountIn] }),
          },
    swap: {
      to: uni.router,
      data: encodeFunctionData({
        abi: ROUTER_ABI, functionName: "exactInputSingle",
        args: [{
          tokenIn: token, tokenOut: stableAddr, fee: best.fee, recipient: owner,
          amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n,
        }],
      }),
    },
  };
}
