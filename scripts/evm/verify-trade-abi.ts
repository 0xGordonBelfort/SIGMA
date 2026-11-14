/**
 * verify-trade-abi — the app's EVM trade ABI must match the compiled contracts.
 *
 * A stale selector does not fail loudly: the call reverts with no data and the
 * user sees a generic failure (verify-curve-parity.mjs §7 records the time that
 * happened to a claim ABI). src/lib/evm/tradeAbi.ts is hand-copied from
 * SigmaBondingCurve.sol, so this gate compiles the contracts with forge and
 * requires every function and error in it to exist there with the SAME
 * signature, outputs and mutability.
 *
 *   npx tsx scripts/evm/verify-trade-abi.ts
 */
import { execFileSync } from "node:child_process";
import { toFunctionSelector } from "viem";
import { CURVE_TRADE_ABI, TRADE_ERRORS_ABI, ERC20_TRADE_ABI } from "../../src/lib/evm/tradeAbi";

type Param = { readonly type: string; readonly components?: readonly Param[] };
type Item = { readonly type: string; readonly name?: string; readonly inputs?: readonly Param[]; readonly outputs?: readonly Param[]; readonly stateMutability?: string };

function forgeAbi(target: string): Item[] {
  const out = execFileSync("forge", ["inspect", target, "abi", "--json"], { encoding: "utf8", maxBuffer: 64 << 20 });
  return JSON.parse(out) as Item[];
}
const t = (ps: readonly Param[] | undefined): string =>
  (ps ?? []).map((p) => (p.type.startsWith("tuple") ? `(${t(p.components)})${p.type.slice(5)}` : p.type)).join(",");
const sig = (i: Item) => `${i.name}(${t(i.inputs)})`;

let failed = 0;
const ok = (m: string) => console.log(`  OK    ${m}`);
const fail = (m: string) => { failed++; console.log(`  FAIL  ${m}`); };

const curve = forgeAbi("contracts/evm/SigmaBondingCurve.sol:SigmaBondingCurve");
const bagwork = forgeAbi("contracts/evm/SigmaBagworkToken.sol:SigmaBagworkToken");
const launchToken = forgeAbi("contracts/evm/SigmaLaunchToken.sol:SigmaLaunchToken");
// Big Red runs inside a trade on a Big Red market, so its errors can surface too.
const bigRed = forgeAbi("contracts/evm/SigmaBigRed.sol:SigmaBigRed");

console.log("\n── 1. Curve trade functions match SigmaBondingCurve ──");
for (const f of CURVE_TRADE_ABI as readonly Item[]) {
  if (f.type !== "function") continue;
  const c = curve.find((x) => x.type === "function" && sig(x) === sig(f));
  if (!c) { fail(`${sig(f)} is not a function on the curve (selector ${toFunctionSelector(sig(f))})`); continue; }
  if (t(c.outputs) !== t(f.outputs)) fail(`${sig(f)} outputs (${t(f.outputs)}) != contract (${t(c.outputs)})`);
  else if (c.stateMutability !== f.stateMutability) fail(`${sig(f)} mutability ${f.stateMutability} != contract ${c.stateMutability}`);
  else ok(`${sig(f)} → (${t(c.outputs)}) ${c.stateMutability}`);
}

console.log("\n── 2. Decoded errors exist on the contract that throws them ──");
const errorHome = [...curve, ...bagwork, ...launchToken, ...bigRed].filter((x) => x.type === "error");
for (const e of TRADE_ERRORS_ABI as readonly Item[]) {
  if (errorHome.some((x) => sig(x) === sig(e))) ok(`error ${sig(e)}`);
  else fail(`error ${sig(e)} is not declared by the curve, Big Red, the Bagwork token or the launch token`);
}

console.log("\n── 3. ERC-20 calls match the launch token ──");
for (const f of ERC20_TRADE_ABI as readonly Item[]) {
  if (f.type !== "function") continue;
  const c = launchToken.find((x) => x.type === "function" && sig(x) === sig(f));
  if (!c || t(c.outputs) !== t(f.outputs)) fail(`${sig(f)} missing or different on SigmaLaunchToken`);
  else ok(`${sig(f)}`);
}

if (failed) { console.log(`\n${failed} check(s) FAILED.`); process.exit(1); }
console.log("\nThe app's trade ABI matches the compiled contracts.");
