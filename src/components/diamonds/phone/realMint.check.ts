// Self-check for minting on Robinhood and Ethereum (realMint.ts, mintOnEvm).
// Run:
//   npx tsx --tsconfig tsconfig.json src/components/diamonds/phone/realMint.check.ts
// Pure: fetches nothing, sends nothing. The engine is stood in for by one that keeps its
// rule: a transaction it has sent is remembered until it has failed or is recorded.
import { EvmNftError, type MintResult } from "@/lib/evm/nft/useEvmNftCollection";
import { mintOnEvm, whyNotMinted } from "./realMint";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const kept = new Map<string, string>();
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
const real = globalThis.setTimeout;
Object.assign(globalThis, {
  window: { localStorage: storage },
  setTimeout: (f: () => void) => real(f, 0), // Its waits, without the waiting.
});

const what = { collectionId: "c1", chainId: 46630, contract: "0x0000000000000000000000000000000000000001" as const, quantity: 5 };
const KEY = "sigma:evm-nft:pending-mint:c1";
const no = (code: string) => new EvmNftError(code, code);

/** One mint, whose engine says each of `says` in turn: its number, or what it throws. A
 *  transaction is sent by the first call that has none and is not `unsent`. */
async function run(says: (string | Error)[], unsent = false) {
  kept.clear();
  let calls = 0;
  let paid = 0;
  const mint = async ({ quantity }: { quantity: number }): Promise<MintResult> => {
    const one = says[Math.min(calls++, says.length - 1)];
    if (!kept.has(KEY) && !unsent) {
      paid += 1;
      kept.set(KEY, JSON.stringify({ txHash: "0x1", quantity }));
    }
    if (one instanceof Error) {
      if ((one as EvmNftError).code === "TX_REVERTED") kept.delete(KEY);
      throw one;
    }
    kept.delete(KEY);
    return { txHash: "0x1", tokenId: one, count: quantity, minted: 1, supply: 1, pricePaidWei: 1n };
  };
  const end = await mintOnEvm(mint, what).then(
    (got) => ({ ...got, said: null as string | null }),
    (e) => ({ count: 0, n: undefined, said: whyNotMinted(e) })
  );
  return { ...end, calls, paid };
}

async function main() {
  const plain = await run(["7"]);
  check("minted: all five, and the first one's number", plain.count === 5 && plain.n === 7 && plain.paid === 1, plain);
  const slow = await run([no("TX_PENDING"), no("TX_PENDING"), no("TX_PENDING"), "8"]);
  check("slow to confirm: waited for, and paid once", slow.n === 8 && slow.paid === 1 && slow.calls === 4, slow);
  const broke = await run([no("SERVER"), new TypeError("Failed to fetch"), "9"]);
  check("the recorder broke twice: asked again, and paid once", broke.n === 9 && broke.paid === 1, broke);
  const unwritten = await run([no("SERVER")]);
  check("never recorded: all five are theirs all the same, without a number", unwritten.count === 5 && unwritten.n === null && unwritten.paid === 1, unwritten);
  const refused = await run([no("SEND_FAILED")], true);
  check("not sent: ends at once, and says what to do", refused.said === "Try again in a moment." && refused.calls === 1, refused);
  const reverted = await run([no("TX_REVERTED")]);
  check("failed on the network: nothing was minted", typeof reverted.said === "string" && reverted.calls === 1, reverted);
  const late = await run([no("TX_PENDING"), no("TX_REVERTED")]);
  check("failed after a wait: the same", typeof late.said === "string" && late.calls === 2 && late.paid === 1, late);
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

void main();
