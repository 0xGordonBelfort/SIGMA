// The EVM fee and curve constants live in two inlined libraries —
// contracts/evm/SigmaFeeSplit.sol and contracts/evm/SigmaCurveMath.sol — and
// every venue (SigmaBondingCurve, SigmaMarket) declares its public constants
// as ALIASES of them:
//
//     uint16 public constant TRADE_FEE_BPS = SigmaFeeSplit.TRADE_FEE_BPS;
//
// A gate that parses `NAME = <literal>` out of a venue therefore finds an
// identifier, not a number. This resolves each alias to the literal the
// library declares, so the gate reads the ONE number the bytecode is compiled
// from — and an alias to a constant the library does not declare THROWS, so a
// misspelt or retired name is a failure and never a silent null.
//
// ⚠️ ONLY `= SigmaFeeSplit.X;` / `= SigmaCurveMath.X;` ARE RESOLVED. A venue
// that writes its own literal is read as written, which is exactly what the
// gates that pin "one source" need to be able to see and refuse.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripComments } from "./strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SOL_LIB_FILES = {
  SigmaFeeSplit: path.join(ROOT, "contracts/evm/SigmaFeeSplit.sol"),
  SigmaCurveMath: path.join(ROOT, "contracts/evm/SigmaCurveMath.sol"),
};

const libConsts = new Map();
function constsOf(lib) {
  if (libConsts.has(lib)) return libConsts.get(lib);
  const src = stripComments(fs.readFileSync(SOL_LIB_FILES[lib], "utf8"), ".sol");
  const out = new Map();
  for (const m of src.matchAll(/^\s*(uint\d*)\s+internal\s+constant\s+(\w+)\s*=\s*([^;]+);/gm)) {
    out.set(m[2], { type: m[1], expr: m[3].trim() });
  }
  libConsts.set(lib, out);
  return out;
}

/** The literal a library constant is declared as. Library-internal aliases
 *  (`LP_RESERVED_TOKENS = TOTAL_SUPPLY - CURVE_TOKENS`) are returned as
 *  written; the venues' gates only ever read the plain literals. */
export function libConstExpr(lib, name) {
  const c = constsOf(lib).get(name);
  if (!c) throw new Error(`sol-libs: ${lib} declares no internal constant ${name} (aliased from a venue)`);
  return c.expr;
}

/** `src` with every `= SigmaFeeSplit.X;` / `= SigmaCurveMath.X;` replaced by
 *  that constant's literal. */
export function resolveSolLibAliases(src) {
  return src.replace(/=\s*(SigmaFeeSplit|SigmaCurveMath)\.(\w+)\s*;/g, (_, lib, name) => `= ${libConstExpr(lib, name)};`);
}

/** Read a .sol venue with its library aliases resolved. */
export function readSolResolved(file) {
  return resolveSolLibAliases(fs.readFileSync(file, "utf8"));
}
