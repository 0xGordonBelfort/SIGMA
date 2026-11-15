/**
 * SigmaBondingCurve's `splits(token)` getter — `mapping(address => LaunchSplit)
 * public splits`, the struct's five fields in declaration order
 * (contracts/evm/SigmaBondingCurve.sol). Written once by createLaunchSplit, no
 * setter.
 *
 * A plain module, NOT under "use client": the record route
 * (src/app/api/launchpad/evm/record/route.ts) reads the split back from the
 * chain with it, and a server route importing a value from a "use client"
 * module gets a client reference, not the literal.
 *
 * ⚠️ THIS LITERAL IS THE SELECTOR. scripts/evm/verify-curve-parity.mjs §7 reads
 * this file and compares the entry against the Solidity.
 */
export const LAUNCHPAD_SPLITS_ABI = [
  {
    type: "function",
    name: "splits",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "teamWallet", type: "address" },
      { name: "teamBps", type: "uint16" },
      { name: "devBps", type: "uint16" },
      { name: "holdersBps", type: "uint16" },
      { name: "hourUtc", type: "uint8" },
    ],
  },
] as const;
