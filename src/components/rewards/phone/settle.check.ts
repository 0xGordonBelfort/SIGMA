// Self-check for one claim on chain (settle.ts).
// Run:
//   npx tsx src/components/rewards/phone/settle.check.ts
// Pure: fetches nothing, sends nothing.
import { EvmClaimError } from "@/lib/evm/useEvmClaims";
import { TxError } from "@/lib/solana/useSigma";
import { Cancelled, claimEach } from "./claims";
import { settle } from "./settle";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const LOST = "The claim didn't go through. Your rewards are still here.";
/** The words of Privy 3.25.0 when its Approve screen is closed. */
const CLOSED = () => new Error("The user rejected the request");
const NO = () => new TxError({ message: "Wallet refused to sign: closed", code: "SIGN_REJECTED" });

/** A claim that throws `e`; the balance then reads as `balances` says, one after
 *  another, the last for good. An Error among them is a read that failed. */
async function claim(e: unknown, ...balances: (bigint | Error)[]) {
  let reads = 0;
  const left = async () => {
    const one = balances[Math.min(reads++, balances.length - 1)] ?? 100n;
    if (one instanceof Error) throw one;
    return one;
  };
  const end = await settle(async () => (e === null ? "tx" : Promise.reject(e)), left, 100n, 1).then(
    (came) => ({ ...came, said: null as string | null, cancelled: false }),
    (x: Error) => ({ tx: null, state: null, said: x.message, cancelled: x instanceof Cancelled })
  );
  return { ...end, reads };
}

async function main() {
  const came = await claim(null);
  check("one that came in is in", came.tx === "tx" && came.state === "done" && came.reads === 0, came);
  const no = await claim(NO());
  check("Solana: a no is a no at once", no.cancelled && no.reads === 0, no);
  const closed = await claim(CLOSED());
  check("Robinhood: a closed screen is a no, after one look at the balance", closed.cancelled && closed.reads === 1, closed);
  const both = await claim(CLOSED(), 0n);
  check("Robinhood: a no after a yes whose answer was lost, and the balance is gone: claimed", both.state === "done" && both.tx === null, both);
  const back = await claim(new EvmClaimError("TX_REVERTED", "The transaction reverted on chain. Nothing moved."));
  check("Robinhood: refused by the chain, nothing to wait for", back.said === LOST && !back.cancelled && back.reads === 0, back);
  const paused = await claim(new TxError({ message: "x", code: "TX_ERROR", programError: { code: 6004, name: "Nope" } as TxError["programError"] }));
  check("Solana: refused by the program, in its words", paused.said !== null && paused.said !== LOST && !paused.cancelled && paused.reads === 0, paused);
  const late = await claim(new Error("Request timed out"), 100n, new Error("no node"), 0n);
  check("no answer, and the balance goes a little later: claimed", late.state === "done" && late.reads === 3, late);
  const never = await claim(new Error("Request timed out"), 100n);
  check("no answer, and the balance stays: not claimed", never.said === LOST && !never.cancelled && never.reads === 8, never);
  const blind = await claim(new TxError({ message: "x", code: "TX_UNCONFIRMED" }), new Error("no node"));
  check("a balance that cannot be read is not a claim", blind.said === LOST && blind.reads === 8, blind);
  const asked: string[] = [];
  const paid = { cents: 0, sol: 0, eth: 1 };
  const all = await claimEach(
    ["a", "b", "c"].map((key) => ({ key, name: key, paid, claim: () => settle(async () => (asked.push(key), key === "b" ? Promise.reject(CLOSED()) : key), async () => 100n, 100n, 1) })),
    () => {}
  );
  check("the slide stops at the screen the reader closed", asked.join() === "a,b" && all.brought.eth === 1 && all.refused.length === 1, { asked, all });
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}
void main();
