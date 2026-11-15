/**
 * verify-trade-abi — the app's EVM trade ABI must match the compiled contracts.
 *
 * A stale selector does not fail loudly: the call reverts with no data and the
 * user sees a generic failure (verify-curve-parity.mjs §7 records the time that
 * happened to a claim ABI). src/lib/evm/tradeAbi.ts is hand-copied from
 * SigmaBondingCurve.sol, SigmaPool.sol and SigmaPoolFactory.sol, so this gate
 * compiles the contracts with forge and requires every function, error and
 * event in it to exist there with the SAME signature, outputs and mutability
 * (events: the same indexed flags too, since topics vs data decode differently).
 * §7 pins the two calls that open a sold-out market's pool (graduate, migrate)
 * and the curve errors the client maps for them.
 *
 *   npx tsx scripts/evm/verify-trade-abi.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { toFunctionSelector } from "viem";
import {
  CURVE_TRADE_ABI,
  TRADE_ERRORS_ABI,
  ERC20_TRADE_ABI,
  POOL_TRADE_ABI,
  CURVE_EVENTS_ABI,
  CURVE_LIFECYCLE_ABI,
  CURVE_LIFECYCLE_ERRORS_ABI,
  POOL_EVENTS_ABI,
  POOL_FACTORY_EVENTS_ABI,
  POOL_ERRORS_ABI,
  POOL_ONLY_ERRORS_ABI,
} from "../../src/lib/evm/tradeAbi";

type Param = { readonly type: string; readonly indexed?: boolean; readonly components?: readonly Param[] };
type Item = {
  readonly type: string;
  readonly name?: string;
  readonly inputs?: readonly Param[];
  readonly outputs?: readonly Param[];
  readonly stateMutability?: string;
  readonly anonymous?: boolean;
};

// `forge` on PATH, else foundryup's default install (~/.foundry/bin), so the
// gate runs from a shell that never sourced foundry's PATH line.
const FORGE = (() => {
  try {
    execFileSync("forge", ["--version"], { stdio: "ignore" });
    return "forge";
  } catch {
    const fallback = join(homedir(), ".foundry", "bin", "forge");
    return existsSync(fallback) ? fallback : "forge";
  }
})();
function forgeAbi(target: string): Item[] {
  const out = execFileSync(FORGE, ["inspect", target, "abi", "--json"], { encoding: "utf8", maxBuffer: 64 << 20 });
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

const pool = forgeAbi("contracts/evm/SigmaPool.sol:SigmaPool");
const factory = forgeAbi("contracts/evm/SigmaPoolFactory.sol:SigmaPoolFactory");
const indexed = (ps: readonly Param[] | undefined) => (ps ?? []).map((p) => (p.indexed ? "i" : "-")).join("");

console.log("\n── 4. Pool trade functions match SigmaPool ──");
for (const f of POOL_TRADE_ABI as readonly Item[]) {
  if (f.type !== "function") continue;
  const c = pool.find((x) => x.type === "function" && sig(x) === sig(f));
  if (!c) { fail(`${sig(f)} is not a function on SigmaPool (selector ${toFunctionSelector(sig(f))})`); continue; }
  if (t(c.outputs) !== t(f.outputs)) fail(`${sig(f)} outputs (${t(f.outputs)}) != contract (${t(c.outputs)})`);
  else if (c.stateMutability !== f.stateMutability) fail(`${sig(f)} mutability ${f.stateMutability} != contract ${c.stateMutability}`);
  else ok(`${sig(f)} → (${t(c.outputs)}) ${c.stateMutability}`);
}

console.log("\n── 5. Pool errors exist on SigmaPool ──");
for (const e of [...POOL_ERRORS_ABI, ...POOL_ONLY_ERRORS_ABI] as readonly Item[]) {
  if (pool.some((x) => x.type === "error" && sig(x) === sig(e))) ok(`error ${sig(e)}`);
  else fail(`error ${sig(e)} is not declared by SigmaPool`);
}
// Every error SigmaPool declares that a swap can reach must decode: the whole
// pool roster minus the liquidity/admin ones a trade cannot hit.
const notTradeReachable = new Set(["NotLaunchpad", "AlreadySeeded", "InsufficientShares", "NothingToClaim", "FeeSplitMismatch", "AlreadySet", "WrongToken"]);
for (const e of pool.filter((x) => x.type === "error")) {
  if (notTradeReachable.has(e.name ?? "")) continue;
  if ((POOL_ERRORS_ABI as readonly Item[]).some((x) => sig(x) === sig(e))) ok(`roster covers ${sig(e)}`);
  else fail(`SigmaPool declares ${sig(e)} but POOL_ERRORS_ABI does not decode it`);
}

console.log("\n── 6. Events match SigmaPool / SigmaPoolFactory / SigmaBondingCurve (signature + indexed) ──");
const checkEvents = (mine: readonly Item[], theirs: Item[], home: string) => {
  for (const ev of mine) {
    const c = theirs.find((x) => x.type === "event" && sig(x) === sig(ev));
    if (!c) fail(`event ${sig(ev)} is not emitted by ${home}`);
    else if (indexed(c.inputs) !== indexed(ev.inputs)) fail(`event ${sig(ev)} indexed ${indexed(ev.inputs)} != ${home} ${indexed(c.inputs)}`);
    else ok(`event ${sig(ev)} [${indexed(c.inputs)}] on ${home}`);
  }
};
checkEvents(POOL_EVENTS_ABI as readonly Item[], pool, "SigmaPool");
checkEvents(POOL_FACTORY_EVENTS_ABI as readonly Item[], factory, "SigmaPoolFactory");
// The curve leg of the tape. poolEvents.ts takes all three event ABIs from
// tradeAbi.ts, so this section pins the indexer's topics too (one copy).
checkEvents(CURVE_EVENTS_ABI as readonly Item[], curve, "SigmaBondingCurve");

console.log("\n── 7. Open-the-pool calls (graduate / migrate) match SigmaBondingCurve ──");
// evmGraduation.ts sends these from any wallet. A drifted signature would hit
// no function and revert with no data, which the client would then report as
// a generic failure instead of the step-specific sentence.
for (const f of CURVE_LIFECYCLE_ABI as readonly Item[]) {
  const c = curve.find((x) => x.type === "function" && sig(x) === sig(f));
  if (!c) { fail(`${sig(f)} is not a function on the curve (selector ${toFunctionSelector(sig(f))})`); continue; }
  if (t(c.outputs) !== t(f.outputs)) fail(`${sig(f)} outputs (${t(f.outputs)}) != contract (${t(c.outputs)})`);
  else if (c.stateMutability !== f.stateMutability) fail(`${sig(f)} mutability ${f.stateMutability} != contract ${c.stateMutability}`);
  else ok(`${sig(f)} → (${t(c.outputs)}) ${c.stateMutability}`);
}
// The errors must be the CURVE's own: NotAuthority is how an authority-gated
// deployment is recognised, so a name that only another contract declares
// would never decode there.
for (const e of CURVE_LIFECYCLE_ERRORS_ABI as readonly Item[]) {
  if (curve.some((x) => x.type === "error" && sig(x) === sig(e))) ok(`error ${sig(e)} on the curve`);
  else fail(`error ${sig(e)} is not declared by SigmaBondingCurve`);
}

if (failed) { console.log(`\n${failed} check(s) FAILED.`); process.exit(1); }
console.log("\nThe app's trade ABI matches the compiled contracts.");
