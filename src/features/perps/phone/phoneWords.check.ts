// npx tsx src/features/perps/phone/phoneWords.check.ts
import { phoneWords } from "./phoneWords";

let failed = 0;
const reads = (said: string, wanted: string) => {
  const got = phoneWords(said);
  const ok = got === wanted;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${said}${ok ? "" : `\n      read "${got}", not "${wanted}"`}`);
};

reads("Couldn't reach the test network. Try again.", "Couldn't reach the network. Try again.");
reads("Hyperliquid testnet is busy", "the network is busy");
reads("Order refused by Hyperliquid", "Order refused by the venue");
reads("Your wallet has no test dollars and no test gas on Arbitrum Sepolia.", "Your wallet has no dollars and no gas on Arbitrum Sepolia.");
reads("Perps is switched off.", "Perps trading isn't available right now.");
reads("Only the test network is allowed.", "Perps trading isn't available right now.");
reads("Testnet execution is switched off.", "Perps trading isn't available right now.");
reads("Trading is blocked by the region gate.", "Perps trading isn't available right now.");
reads("Card payments aren't switched on yet.", "Card payments aren't available right now.");
reads("Card payments are not available on the test network.", "Card payments aren't available right now.");
reads("Trading isn't available in your region.", "Trading isn't available in your region.");
reads("The smallest deposit is $5.20.", "The smallest deposit is $5.20.");

if (failed > 0) process.exit(1);
