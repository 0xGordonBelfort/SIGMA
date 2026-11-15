/**
 * ABIs for trading a Robinhood (EVM) bonding-curve token: the curve's trade,
 * quote and state entry points, the custom-error roster a revert is decoded
 * against, and the minimal ERC-20 surface a sell needs (balance, allowance,
 * approve, decimals).
 *
 * ── THESE LITERALS ARE THE SIGNATURES ──
 * encodeFunctionData derives the selector from the input types written here,
 * so a type that drifts from contracts/evm/SigmaBondingCurve.sol does not send
 * a short call: it names a different function, hits the fallback and reverts
 * with no data. TypeScript cannot see that (viem types the call FROM this
 * literal). Every entry below was copied from the Solidity:
 *
 *   buy(address,uint256,address,uint256)            payable  (:1178)
 *   sell(address,uint256,uint256,address,uint256)            (:1323)
 *   quoteBuy(address,uint256)                       view     (:1837)
 *   quoteBuyFor(address,uint256,address)            view     (:1849)
 *   quoteSell(address,uint256)                      view     (:1893)
 *   curveSpot(address)                              view     (:1829)
 *   markets(address)  public getter, 18 components           (struct :472)
 *   paused() / minBuyQuote() / isBagwork(address)   public state
 *
 * The `referrer` slot on buy/sell is RETIRED and ignored by the contract; it
 * stays in the ABI because it is part of the selector. Pass the zero address.
 */

/** SigmaBondingCurve, the slice a trade ticket needs. */
export const CURVE_TRADE_ABI = [
  {
    type: "function",
    name: "buy",
    stateMutability: "payable",
    inputs: [
      { name: "token", type: "address" },
      { name: "minTokensOut", type: "uint256" },
      { name: "referrer", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "sell",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token", type: "address" },
      { name: "tokensIn", type: "uint256" },
      { name: "minQuoteOut", type: "uint256" },
      { name: "referrer", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "quoteBuy",
    stateMutability: "view",
    inputs: [
      { name: "token", type: "address" },
      { name: "quoteIn", type: "uint256" },
    ],
    outputs: [
      { name: "tokensOut", type: "uint256" },
      { name: "fee", type: "uint256" },
      { name: "snipeTax", type: "uint256" },
      { name: "refund", type: "uint256" },
    ],
  },
  {
    // Creator-aware: the market's creator is quoted with the snipe tax at
    // zero, exactly as `_buy` charges them. Always quote with the real buyer.
    type: "function",
    name: "quoteBuyFor",
    stateMutability: "view",
    inputs: [
      { name: "token", type: "address" },
      { name: "quoteIn", type: "uint256" },
      { name: "buyer", type: "address" },
    ],
    outputs: [
      { name: "tokensOut", type: "uint256" },
      { name: "fee", type: "uint256" },
      { name: "snipeTax", type: "uint256" },
      { name: "refund", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "quoteSell",
    stateMutability: "view",
    inputs: [
      { name: "token", type: "address" },
      { name: "tokensIn", type: "uint256" },
    ],
    outputs: [
      { name: "quoteOut", type: "uint256" },
      { name: "fee", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "curveSpot",
    stateMutability: "view",
    inputs: [{ name: "token", type: "address" }],
    outputs: [
      { name: "virtualQuote", type: "uint256" },
      { name: "virtualToken", type: "uint256" },
    ],
  },
  {
    // The public getter of `mapping(address => Market) public markets`. The
    // tuple is POSITIONAL and in struct order (SigmaBondingCurve.sol :472-571);
    // the last three fields were appended (never inserted) for exactly that
    // reason. tradingStartsAt is index 17.
    type: "function",
    name: "markets",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "token", type: "address" },
      { name: "creator", type: "address" },
      { name: "virtualQuote", type: "uint256" },
      { name: "virtualToken", type: "uint256" },
      { name: "realQuoteReserves", type: "uint256" },
      { name: "realTokenReserves", type: "uint256" },
      { name: "lpReservedTokens", type: "uint256" },
      { name: "lpFeeReserve", type: "uint256" },
      { name: "protocolFeeReserve", type: "uint256" },
      { name: "lpReservedQuote", type: "uint256" },
      { name: "createdAt", type: "uint64" },
      { name: "bigRed", type: "address" },
      { name: "graduated", type: "bool" },
      { name: "finalized", type: "bool" },
      { name: "migrated", type: "bool" },
      { name: "lastActivityAt", type: "uint64" },
      { name: "pool", type: "address" },
      { name: "tradingStartsAt", type: "uint64" },
    ],
  },
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "minBuyQuote", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  {
    type: "function",
    name: "isBagwork",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

/**
 * Every custom error a curve trade can surface, for decodeErrorResult.
 *
 * The curve's own roster (SigmaBondingCurve.sol :156-216, the ones a buy/sell
 * or quote can reach), plus what bubbles up from INSIDE a trade: the Bagwork
 * token's 20% wall (SigmaBagworkToken.sol :86) fires in the sell's
 * transferFrom, and OpenZeppelin v5's ERC-20 errors fire on a short balance or
 * allowance. QuoteMismatch is SigmaBigRed's (:145) and cannot come from a curve
 * trade; it is listed so a future venue that can raise it decodes to a sentence.
 */
export const TRADE_ERRORS_ABI = [
  { type: "error", name: "Paused", inputs: [] },
  { type: "error", name: "NotActive", inputs: [] },
  { type: "error", name: "UnknownMarket", inputs: [] },
  { type: "error", name: "TradeTooSmall", inputs: [] },
  { type: "error", name: "TradingNotOpen", inputs: [] },
  { type: "error", name: "SlippageExceeded", inputs: [] },
  { type: "error", name: "MinTokensOutZero", inputs: [] },
  { type: "error", name: "InsufficientCurveTokens", inputs: [] },
  { type: "error", name: "Expired", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
  { type: "error", name: "Reentrancy", inputs: [] },
  { type: "error", name: "MathError", inputs: [] },
  { type: "error", name: "QuoteMismatch", inputs: [] },
  {
    type: "error",
    name: "HardWall",
    inputs: [
      { name: "wallet", type: "address" },
      { name: "outflowInWindow", type: "uint256" },
      { name: "windowBase", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "ERC20InsufficientBalance",
    inputs: [
      { name: "sender", type: "address" },
      { name: "balance", type: "uint256" },
      { name: "needed", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "ERC20InsufficientAllowance",
    inputs: [
      { name: "spender", type: "address" },
      { name: "allowance", type: "uint256" },
      { name: "needed", type: "uint256" },
    ],
  },
] as const;

/** The minimal ERC-20 a sell needs. Launch tokens have no permit
 *  (SigmaLaunchToken.sol:26), so a sell is approve-then-sell. */
export const ERC20_TRADE_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
  },
] as const;

/**
 * SigmaPool (contracts/evm/SigmaPool.sol), the slice a post-migration trade
 * needs. Copied from the Solidity, same rule as the curve above:
 *
 *   swapQuoteForToken(uint256,address,uint256)              payable  (:553)
 *   swapExactQuoteForToken(uint256,uint256,uint256)                  (:565)
 *   swapTokenForQuote(uint256,uint256,address,uint256)               (:629)
 *   quoteSwapQuoteForToken(uint256) → (out, fee)            view     (:1107)
 *   quoteSwapTokenForQuote(uint256) → (out, fee)            view     (:1118)
 *   reserveQuote / reserveToken / seeded / quote / token / launchpad /
 *   priceScale / SWAP_FEE_BPS / BPS_DENOMINATOR             public state
 *
 * The middle `address` on swapQuoteForToken / swapTokenForQuote is the RETIRED
 * referrer (unnamed in the Solidity, kept for the selector). Pass zero.
 */
export const POOL_TRADE_ABI = [
  {
    type: "function",
    name: "swapQuoteForToken",
    stateMutability: "payable",
    inputs: [
      { name: "minTokensOut", type: "uint256" },
      { name: "", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "out", type: "uint256" }],
  },
  {
    type: "function",
    name: "swapExactQuoteForToken",
    stateMutability: "nonpayable",
    inputs: [
      { name: "quoteIn", type: "uint256" },
      { name: "minTokensOut", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "out", type: "uint256" }],
  },
  {
    type: "function",
    name: "swapTokenForQuote",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokensIn", type: "uint256" },
      { name: "minQuoteOut", type: "uint256" },
      { name: "", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "out", type: "uint256" }],
  },
  {
    type: "function",
    name: "quoteSwapQuoteForToken",
    stateMutability: "view",
    inputs: [{ name: "quoteIn", type: "uint256" }],
    outputs: [
      { name: "out", type: "uint256" },
      { name: "fee", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "quoteSwapTokenForQuote",
    stateMutability: "view",
    inputs: [{ name: "tokensIn", type: "uint256" }],
    outputs: [
      { name: "out", type: "uint256" },
      { name: "fee", type: "uint256" },
    ],
  },
  { type: "function", name: "reserveQuote", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "reserveToken", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "seeded", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "quote", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "launchpad", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "priceScale", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "SWAP_FEE_BPS", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint16" }] },
  { type: "function", name: "BPS_DENOMINATOR", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint16" }] },
] as const;

/** SigmaPool events (:373-374). Swap carries NO token field: the emitting
 *  pool's address is what identifies the token (one pool per token). */
export const POOL_EVENTS_ABI = [
  {
    type: "event",
    name: "Seeded",
    inputs: [
      { name: "quote", type: "uint256", indexed: false },
      { name: "tokens", type: "uint256", indexed: false },
      { name: "lockedShares", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Swap",
    inputs: [
      { name: "trader", type: "address", indexed: true },
      { name: "quoteIn", type: "bool", indexed: false },
      { name: "amountIn", type: "uint256", indexed: false },
      { name: "amountOut", type: "uint256", indexed: false },
      { name: "fee", type: "uint256", indexed: false },
    ],
  },
] as const;

/** SigmaPoolFactory (contracts/evm/SigmaPoolFactory.sol :39). Emitted for
 *  both `create` (native ETH) and `createWithQuote`. */
export const POOL_FACTORY_EVENTS_ABI = [
  {
    type: "event",
    name: "PoolCreated",
    inputs: [
      { name: "pool", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "launchpad", type: "address", indexed: true },
    ],
  },
] as const;

/** SigmaBondingCurve's Trade event (contracts/evm/SigmaBondingCurve.sol
 *  :615), the curve leg of the trade tape. Pinned against the compiled curve
 *  by verify-trade-abi §6 like the pool's two events above. */
export const CURVE_EVENTS_ABI = [
  {
    type: "event",
    name: "Trade",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "trader", type: "address", indexed: true },
      { name: "isBuy", type: "bool", indexed: false },
      { name: "quoteAmount", type: "uint256", indexed: false },
      { name: "tokenAmount", type: "uint256", indexed: false },
      { name: "feePaid", type: "uint256", indexed: false },
      { name: "snipeTaxPaid", type: "uint256", indexed: false },
      { name: "virtualQuote", type: "uint256", indexed: false },
      { name: "virtualToken", type: "uint256", indexed: false },
      { name: "realQuoteReserves", type: "uint256", indexed: false },
    ],
  },
] as const;

/** SigmaPool's errors a swap or quote can reach (SigmaPool.sol :134-158).
 *  SlippageExceeded, TransferFailed, Reentrancy, Expired and QuoteMismatch
 *  share the curve's name and (argless) selector, so TRADE_ERRORS_ABI already
 *  decodes them; listed here too so this roster is the pool's whole story. */
export const POOL_ERRORS_ABI = [
  { type: "error", name: "NotSeeded", inputs: [] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "SlippageExceeded", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
  { type: "error", name: "Reentrancy", inputs: [] },
  { type: "error", name: "Expired", inputs: [] },
  { type: "error", name: "QuoteMismatch", inputs: [] },
  { type: "error", name: "QuoteDeliveryMismatch", inputs: [] },
  { type: "error", name: "QuoteInvalid", inputs: [] },
] as const;

/**
 * SigmaBondingCurve's two lifecycle calls that open a sold-out market's pool
 * (the "permissionless migrate" path: the client that lands the sell-out buy,
 * or anyone on the token page, sends them and pays the gas):
 *
 *   graduate(address)                                        (:1425)
 *   migrate(address) → (address pool)                        (:1472)
 *
 * graduate has always been permissionless. migrate is permissionless on a
 * deployment built after PR 71 and `onlyAuthority` on an older one; the
 * selector is the same on both, so this one entry serves both and the older
 * deployment answers a stranger with NotAuthority (decoded below). Pinned
 * against the compiled curve by verify-trade-abi §7.
 */
export const CURVE_LIFECYCLE_ABI = [
  {
    type: "function",
    name: "graduate",
    stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "migrate",
    stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ name: "pool", type: "address" }],
  },
] as const;

/**
 * The curve errors graduate / migrate can raise (SigmaBondingCurve.sol
 * :156-216). Kept apart from TRADE_ERRORS_ABI because their MEANING is
 * step-specific: AlreadyGraduated from graduate() means "someone graduated it
 * first", but `_migrateInto` reuses the same error for "already migrated", so
 * a single name → sentence table (the trade roster's shape) would lie for one
 * of the two. evmGraduation.ts maps them per step.
 */
export const CURVE_LIFECYCLE_ERRORS_ABI = [
  { type: "error", name: "NotAuthority", inputs: [] },
  { type: "error", name: "UnknownMarket", inputs: [] },
  { type: "error", name: "NotGraduatable", inputs: [] },
  { type: "error", name: "AlreadyGraduated", inputs: [] },
  { type: "error", name: "NothingToClaim", inputs: [] },
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
  { type: "error", name: "Reentrancy", inputs: [] },
] as const;

/** Curve + errors, for simulateContract so a revert decodes by name. */
export const CURVE_TRADE_ABI_WITH_ERRORS = [...CURVE_TRADE_ABI, ...TRADE_ERRORS_ABI] as const;
/** The pool errors the curve's roster does not already carry (same name =
 *  same argless selector, so the shared ones decode either way). */
export const POOL_ONLY_ERRORS_ABI = [
  { type: "error", name: "NotSeeded", inputs: [] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "QuoteDeliveryMismatch", inputs: [] },
  { type: "error", name: "QuoteInvalid", inputs: [] },
] as const;
/** Every error a curve OR pool trade can surface, deduplicated by name. */
export const ALL_TRADE_ERRORS_ABI = [...TRADE_ERRORS_ABI, ...POOL_ONLY_ERRORS_ABI] as const;
/** Pool + every trade error, for decoding a pool simulation. */
export const POOL_TRADE_ABI_WITH_ERRORS = [...POOL_TRADE_ABI, ...ALL_TRADE_ERRORS_ABI] as const;
/** ERC-20 + errors, for the approve simulation. */
export const ERC20_TRADE_ABI_WITH_ERRORS = [...ERC20_TRADE_ABI, ...TRADE_ERRORS_ABI] as const;
