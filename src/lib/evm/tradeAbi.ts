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

/** Curve + errors, for simulateContract so a revert decodes by name. */
export const CURVE_TRADE_ABI_WITH_ERRORS = [...CURVE_TRADE_ABI, ...TRADE_ERRORS_ABI] as const;
/** ERC-20 + errors, for the approve simulation. */
export const ERC20_TRADE_ABI_WITH_ERRORS = [...ERC20_TRADE_ABI, ...TRADE_ERRORS_ABI] as const;
