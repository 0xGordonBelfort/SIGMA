// Self-check for cash going out of a phone's profile (cashOut.ts).
// Run:
//   npx tsx src/components/profile/phone/cashOut.check.ts
// Pure: fetches nothing, sends nothing.
import { isValidAddressFor } from "@/lib/wallets/chains";
import { OUT_MIN_USD, addressProblem, networksOf, outLabel, refusalWords } from "./cashOut";
import { depositNetworks } from "./deposit";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const SOL = "47qrS2LT6Xf5EhXxxCTphJzudjp3fYzMkCAut4UApump";
const EVM = "0x39dBED3a2bd333467115dE45665cC57F813C4571";
const all = depositNetworks(true);
const on = (text: string) => networksOf(text, all, isValidAddressFor).map((n) => n.chain);

// ── Which network: the address says ─────────────────────────────────────────
check("a Solana address is on Solana, and there is nothing to ask", on(SOL).join() === "solana", on(SOL));
check("a 0x address could be on any of the others, and never on Solana", on(EVM).join() === "robinhood,ethereum,bsc,base", on(EVM));
check("spaces around a pasted address don't matter", on(`  ${SOL}\n`).join() === "solana", on(`  ${SOL}\n`));
check("half an address is on none, nor is nothing at all", on(EVM.slice(0, 20)).length === 0 && on("").length === 0, [on(EVM.slice(0, 20)), on("")]);

// ── Why an address can't be sent to ─────────────────────────────────────────
const own = { solana: "BzqmuSECsS7VCAdMZ9aMTFtQTVGinUVGLDo5G9rp3n8c", other: EVM };
const why = (text: string, curve = true, mine = { solana: null as string | null, other: null as string | null }) => addressProblem(text, networksOf(text, all, isValidAddressFor), mine, () => curve);
check("nothing is said while it is being typed", why("") === null && why("0x39dB") === null, [why(""), why("0x39dB")]);
check("what is no address says so", why("x".repeat(40)) === "That's not a wallet address.", why("x".repeat(40)));
check("your own wallet, in capitals or not", why(own.solana, true, own) === "That's your own Sigma wallet." && why(EVM.toLowerCase(), true, own) === "That's your own Sigma wallet.", [why(own.solana, true, own), why(EVM.toLowerCase(), true, own)]);
check("a token account is not a wallet", why(SOL, false) === "That's a token account, not a wallet." && why(EVM, false) === null, [why(SOL, false), why(EVM, false)]);
check("a good one has nothing against it", why(SOL) === null && why(EVM) === null, [why(SOL), why(EVM)]);

// ── What the slide says ─────────────────────────────────────────────────────
check("off until there is an amount", outLabel("send", 0, 100, false).label === "Enter an amount" && !outLabel("send", 0, 100, false).ready, outLabel("send", 0, 100, false));
check("the server's own dollar at the least", OUT_MIN_USD === 1 && outLabel("withdraw", 0.99, 100, false).label === "$1 minimum" && outLabel("withdraw", 1, 100, false).ready, [outLabel("withdraw", 0.99, 100, false), outLabel("withdraw", 1, 100, false)]);
check("the whole balance can go, a cent more can't", outLabel("send", 750.47, 750.47, false).ready && !outLabel("send", 750.48, 750.47, false).ready, [outLabel("send", 750.47, 750.47, false), outLabel("send", 750.48, 750.47, false)]);
check("a balance still being read is not nought", outLabel("send", 5, null, false).label === "Reading your balance", outLabel("send", 5, null, false));
check("it stays lit while it works", outLabel("send", 5, 10, true).ready && outLabel("send", 5, 10, true).label === "Sending…" && outLabel("withdraw", 5, 10, true).label === "Withdrawing…", outLabel("send", 5, 10, true));

// ── When it does not go ─────────────────────────────────────────────────────
check("what is held back says when it returns", refusalWords({ error: "X", balanceReleased: false }, "solana").includes("about a minute") && refusalWords({ error: "X", balanceReleased: false }, "base").includes("15 minutes"), [refusalWords({ error: "X", balanceReleased: false }, "solana")]);
check("an unknown reason is still plain words", refusalWords({ error: "WHAT" }, "base") === "That didn't go through. Try again.", refusalWords({ error: "WHAT" }, "base"));
const words = ["DESTINATION_IS_YOUR_OWN_WALLET", "AMOUNT_TOO_SMALL", "INSUFFICIENT_BALANCE", "INSUFFICIENT_CUSTODY_ON_CHAIN", "LEDGER_UNHEALTHY", "NO_WALLET_ON_CHAIN", "NO_SOLANA_WALLET", "INSUFFICIENT_SOL_FOR_FEE", "INVALID_DESTINATION", "WHAT"].map((error) => refusalWords({ error }, "solana"));
check("no maybe about a payment, and no code in the words", words.every((w) => !/may have|might|unclear|_|devnet|not live|soon/i.test(w)), words);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
