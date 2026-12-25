// Which market a ticker means, on a board that shows each ticker once.
//
// Run: npx tsx src/components/feed/creators/useWorkspaceTokens.check.ts

import { outranks } from "./useWorkspaceTokens";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`);
}
const at = (marketCapUsd: number | null, liquidityUsd: number | null) => ({ marketCapUsd, liquidityUsd });
/** Whichever of the two came first. */
const wins = (a: ReturnType<typeof at>, b: ReturnType<typeof at>) => outranks(a, b) && !outranks(b, a);

check("SOL is Solana's, though Base's reads a little more", wins(at(36.7e9, 15.5e6), at(36.8e9, 5e5)));
check("the coin, never a small one under its ticker, however deep that one's pool", wins(at(36.8e9, 5e5), at(2.6e6, 2.3e6)));
check("a market cap that is known, over one that is not", wins(at(1_000, 1), at(null, 9e9)));
check("neither is known: the first stays", !outranks(at(null, 9e9), at(null, 1)) && !outranks(at(null, 1), at(null, 9e9)));
check("the same coin and the same depth: the first stays", !outranks(at(5e9, 1e6), at(5e9, 1e6)));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
