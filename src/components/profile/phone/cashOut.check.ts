// Self-check for cash going out of a phone's profile (cashOut.ts).
// Run:
//   npx tsx src/components/profile/phone/cashOut.check.ts
// Pure: fetches nothing, sends nothing.
import { sentAlready, stillOnItsWay } from "@/lib/execution/cashOutAttempt";
import { assetFor } from "@/lib/ledger/assets";
import { EVM_STOCK_TOKENS } from "@/lib/stocks/spotEquities";
import { isValidAddressFor } from "@/lib/wallets/chains";
import { OUT_MIN_USD, addressProblem, amountProblem, networksOf, refusalWords, tooMuchThere, usualOf } from "./cashOut";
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
check("one that starts with 0x goes to Base until they say another", usualOf(networksOf(EVM, all, isValidAddressFor))?.chain === "base", on(EVM));
check("where Base isn't offered, to the first that is", usualOf(networksOf(EVM, all.filter((n) => n.chain !== "base"), isValidAddressFor))?.chain === "robinhood" && usualOf([]) === null, on(EVM));
check("and a Solana address to Solana", usualOf(networksOf(SOL, all, isValidAddressFor))?.chain === "solana", on(SOL));
check("half an address is on none, nor is nothing at all", on(EVM.slice(0, 20)).length === 0 && on("").length === 0, [on(EVM.slice(0, 20)), on("")]);

// ── Why an address can't be sent to ─────────────────────────────────────────
const own = { solana: "BzqmuSECsS7VCAdMZ9aMTFtQTVGinUVGLDo5G9rp3n8c", other: EVM };
const why = (text: string, curve = true, mine = { solana: null as string | null, other: null as string | null }) => addressProblem(text, networksOf(text, all, isValidAddressFor), mine, () => curve);
check("nothing is said while it is being typed", why("") === null && why("0x39dB") === null, [why(""), why("0x39dB")]);
check("what is no address says so", why("x".repeat(40)) === "That's not a wallet address.", why("x".repeat(40)));
check("your own wallet, in capitals or not", why(own.solana, true, own) === "That's your own Sigma wallet." && why(EVM.toLowerCase(), true, own) === "That's your own Sigma wallet.", [why(own.solana, true, own), why(EVM.toLowerCase(), true, own)]);
check("a token account is not a wallet", why(SOL, false) === "That's a token account, not a wallet." && why(EVM, false) === null, [why(SOL, false), why(EVM, false)]);
check("a good one has nothing against it", why(SOL) === null && why(EVM) === null, [why(SOL), why(EVM)]);
const COINS = [assetFor("solana").address, assetFor("bsc").address, assetFor("robinhood").address.toLowerCase(), `0x${assetFor("base").address.slice(2).toUpperCase()}`, EVM_STOCK_TOKENS[0].address, `0x${"0".repeat(40)}`];
check("a coin's own address is nobody's wallet, however it is written", COINS.every((coin) => why(coin) === "That's a coin's address, not a wallet."), COINS.map((coin) => why(coin)));
const TYPOS = [EVM.replace("39dB", "39db"), EVM.replace("4571", "4572")];
check("one that says itself that a letter is wrong", TYPOS.every((typo) => why(typo) === "Check the address. A letter in it is wrong."), TYPOS.map((typo) => why(typo)));
check("all in small letters or all in capitals, it can't say that", why(EVM.toLowerCase()) === null && why(`0x${EVM.slice(2).toUpperCase()}`) === null, [why(EVM.toLowerCase()), why(`0x${EVM.slice(2).toUpperCase()}`)]);

// ── How much ────────────────────────────────────────────────────────────────
check("off until there is an amount", amountProblem(0, 100) === "Enter an amount", amountProblem(0, 100));
check("the server's own dollar at the least", OUT_MIN_USD === 1 && amountProblem(0.99, 100) === "$1 minimum" && amountProblem(1, 100) === null, [amountProblem(0.99, 100), amountProblem(1, 100)]);
check("the whole balance can go, a cent more can't", amountProblem(750.47, 750.47) === null && amountProblem(750.48, 750.47) === "More than you have", [amountProblem(750.47, 750.47), amountProblem(750.48, 750.47)]);
check("a balance still being read is not nought", amountProblem(5, null) === "Reading your balance", amountProblem(5, null));
const THERE = [tooMuchThere(20, 20), tooMuchThere(20, 20.004), tooMuchThere(20, null), tooMuchThere(20, 4.109), tooMuchThere(20, 0.99), tooMuchThere(20, 0)];
check(
  "where less can go to an address, how much, and never a cent more than is there",
  THERE.slice(0, 3).every((w) => w === null) && THERE[3] === "At most $4.10 can go to this address now." && THERE[4] === "Can't send to this address right now." && THERE[5] === THERE[4],
  THERE
);

// ── When it does not go ─────────────────────────────────────────────────────
check("what is held back says when it returns", refusalWords({ error: "X", balanceReleased: false }, "solana").includes("about a minute") && refusalWords({ error: "X", balanceReleased: false }, "base").includes("15 minutes"), [refusalWords({ error: "X", balanceReleased: false }, "solana")]);
check("an unknown reason is still plain words", refusalWords({ error: "WHAT" }, "base") === "That didn't go through. Try again.", refusalWords({ error: "WHAT" }, "base"));
const CODES = ["DESTINATION_IS_YOUR_OWN_WALLET", "AMOUNT_TOO_SMALL", "INSUFFICIENT_BALANCE", "INSUFFICIENT_CUSTODY_ON_CHAIN", "LEDGER_UNHEALTHY", "CHAIN_NOT_MONEY_ENABLED", "CUSTODY_UNREADABLE", "NO_WALLET_ON_CHAIN", "NO_SOLANA_WALLET", "NO_EVM_WALLET", "INSUFFICIENT_SOL_FOR_FEE", "CANT_PAY_NETWORK", "INVALID_DESTINATION", "DESTINATION_NOT_A_WALLET", "DESTINATION_IS_A_COIN", "DESTINATION_MISTYPED", "EARLIER_ONE_UNCLEAR", "OFFLINE", "NO_ANSWER", "UNAUTHENTICATED"];
const said = CODES.map((error) => refusalWords({ error }, "solana"));
check("each of these has words of its own", said.every((w) => w !== refusalWords({ error: "WHAT" }, "solana")), said);
// The same has just arrived, and only they know whether it is to go once more.
const wish = { chain: "base" as const, destination: EVM, amountMicroUsd: "5000000" };
const today = new Date(new Date().setHours(15, 41, 0, 0));
const before = new Date(new Date(today).setDate(today.getDate() - 1));
const again = [today, before].map((at) => sentAlready(wish, at.toISOString()));
const day = before.toLocaleDateString("en-US", { month: "short", day: "numeric" });
check(
  "what was sent, where, and when by the clock that they look at",
  again[0] === "You sent $5.00 to 0x39…4571 at 3:41 PM. Slide again to send it once more." && again[1] === `You sent $5.00 to 0x39…4571 on ${day} at 3:41 PM. Slide again to send it once more.`,
  again
);
check("that sentence is what both screens say", refusalWords({ error: "SENT_ALREADY", detail: again[0] }, "base") === again[0], refusalWords({ error: "SENT_ALREADY", detail: again[0] }, "base"));
// They slid for a second one while the first is still out.
const waits = stillOnItsWay(wish);
check("which one is still on its way, and that it stays at that one", waits === "Your $5.00 to 0x39…4571 is still on its way. Nothing more was sent.", waits);
check("both screens say that as well", refusalWords({ error: "STILL_ON_ITS_WAY", detail: waits }, "base") === waits, refusalWords({ error: "STILL_ON_ITS_WAY", detail: waits }, "base"));
const plain = [...said, ...again, waits, THERE[3]!, THERE[4]!, refusalWords({ error: "WHAT" }, "base"), ...(["solana", "base"] as const).map((chain) => refusalWords({ error: "WHAT", balanceReleased: false }, chain))];
check("no maybe about a payment, and no code, coin, network or its fee in the words", plain.every((w) => !/may have|might|unclear|_|devnet|not live|soon|solana|\bSOL\b|\bgas\b|\bfee|bridge|network\b|sign(ing|ed) (it|your)/i.test(w)), plain);
// Nobody has heard what became of it, so neither says that it went or that it did not.
const unheard = ["OFFLINE", "NO_ANSWER", "EARLIER_ONE_UNCLEAR"].map((error) => refusalWords({ error }, "base"));
check("and where nobody has been heard, nothing is said about it", unheard.every((w) => !/go through|sent|charged|balance/i.test(w)), unheard);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
