// Self-check for where cash can be sent in from (deposit.ts).
// Run:
//   npx tsx src/components/profile/phone/deposit.check.ts
// Pure: fetches nothing.
import { DEPOSIT_WATCHED_CHAINS, MONEY_CHAINS } from "@/lib/wallets/chains";
import { depositNetworks, networksFrom } from "./deposit";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const every = depositNetworks(true);
const live = depositNetworks();
check("Robinhood first, by its name alone, then Solana", every[0].chain === "robinhood" && every[1].chain === "solana" && every[0].name === "Robinhood", every.map((n) => n.name));
check("only where a deposit is counted: anywhere else it would never be their balance", live.every((n) => DEPOSIT_WATCHED_CHAINS.includes(n.chain) && MONEY_CHAINS.includes(n.chain)), live.map((n) => n.chain));
check("every network that counts one is offered", DEPOSIT_WATCHED_CHAINS.filter((c) => MONEY_CHAINS.includes(c)).every((c) => live.some((n) => n.chain === c)), [DEPOSIT_WATCHED_CHAINS, live.map((n) => n.chain)]);
check("the dollar is USDG on Robinhood Chain and USDC everywhere else", every.every((n) => n.coin === (n.chain === "robinhood" ? "USDG" : "USDC")), every.map((n) => [n.chain, n.coin]));

// ── From an exchange ────────────────────────────────────────────────────────
const from = (name: string) => networksFrom(name, every).map((n) => n.chain);
check("Robinhood sends on its own chain first", from("Robinhood").join() === "robinhood,solana,ethereum,base", from("Robinhood"));
check("Binance has BNB Chain, and never Robinhood Chain", from("Binance").join() === "solana,ethereum,bsc,base", from("Binance"));
check("every other one: Solana, Ethereum, Base", ["Coinbase", "Kraken", "OKX", "Crypto.com", "Bybit"].every((n) => from(n).join() === "solana,ethereum,base"), from("Coinbase"));
check("never a network that counts nothing", networksFrom("Robinhood", live).every((n) => live.includes(n)), networksFrom("Robinhood", live).map((n) => n.chain));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
