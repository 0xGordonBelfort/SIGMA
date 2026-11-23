// Self-check for the global funding sheet's chain rules (fundingSheet.ts). Run:
//   npx tsx src/components/wallet/fundingSheet.check.ts
// Pure: opens nothing, reads nothing, sends nothing.
import {
  DEFAULT_FUNDING_CHAIN,
  FUNDING_CHAINS,
  FUNDING_CHAIN_LABEL,
  FUNDING_CHAIN_PLATE,
  FUNDING_SOON_CHAINS,
  cardOpenOn,
  closeFundingSheet,
  fundingAddressKind,
  getFundingSheetState,
  openFundingSheet,
  setFundingChain,
  subscribeFundingSheet,
  type FundingChain,
} from "./fundingSheet";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const live = { hasAddress: true, perpsMainnet: false };
check("three active chains, Solana first", FUNDING_CHAINS.join() === "solana,arbitrum,robinhood", FUNDING_CHAINS);
check("Base, BNB, Ethereum are coming soon", FUNDING_SOON_CHAINS.join() === "base,bnb,ethereum", FUNDING_SOON_CHAINS);
check("six chains in all, none both active and soon", new Set([...FUNDING_CHAINS, ...FUNDING_SOON_CHAINS]).size === 6, 6);
check("a coming-soon chain cannot be picked", (() => { openFundingSheet({ chain: "base" as FundingChain }); const c = getFundingSheetState().chain; closeFundingSheet(); return c === DEFAULT_FUNDING_CHAIN; })(), "default");
check("Arbitrum is labelled Arbitrum and wears the Hyperliquid mark", FUNDING_CHAIN_LABEL.arbitrum === "Arbitrum" && FUNDING_CHAIN_PLATE.arbitrum === "hyperevm", FUNDING_CHAIN_LABEL.arbitrum);
check("Solana takes a card", cardOpenOn("solana", live), cardOpenOn("solana", live));
check("Arbitrum: no card on the test network", !cardOpenOn("arbitrum", live), cardOpenOn("arbitrum", live));
check("Arbitrum: card on perps mainnet", cardOpenOn("arbitrum", { hasAddress: true, perpsMainnet: true }), true);
check("Robinhood never takes a card", !cardOpenOn("robinhood", { hasAddress: true, perpsMainnet: true }), false);
check("no address, no card anywhere", FUNDING_CHAINS.every((c) => !cardOpenOn(c, { hasAddress: false, perpsMainnet: true })), false);
check("Solana funds the Solana wallet", fundingAddressKind("solana") === "solana", fundingAddressKind("solana"));
check("Arbitrum and Robinhood fund the EVM wallet", fundingAddressKind("arbitrum") === "evm" && fundingAddressKind("robinhood") === "evm", "evm");

let calls = 0;
const off = subscribeFundingSheet(() => (calls += 1));
check("starts closed on the default chain", !getFundingSheetState().open && getFundingSheetState().chain === DEFAULT_FUNDING_CHAIN, getFundingSheetState());
openFundingSheet({ chain: "robinhood" });
check("opens on the named chain", getFundingSheetState().open && getFundingSheetState().chain === "robinhood", getFundingSheetState());
check("opens on Deposit by default", getFundingSheetState().mode === "deposit", getFundingSheetState().mode);
openFundingSheet({ chain: "solana", mode: "withdraw" });
check("opens on Withdraw when asked", getFundingSheetState().mode === "withdraw" && getFundingSheetState().chain === "solana", getFundingSheetState());
openFundingSheet({ chain: "dogechain" as FundingChain });
check("a fresh open without a side is Deposit again", getFundingSheetState().mode === "deposit", getFundingSheetState().mode);
check("an unknown chain opens on the default", getFundingSheetState().chain === DEFAULT_FUNDING_CHAIN, getFundingSheetState());
setFundingChain("arbitrum");
check("switches chain", getFundingSheetState().chain === "arbitrum", getFundingSheetState());
const before = calls;
setFundingChain("arbitrum");
check("same chain does not notify", calls === before, calls - before);
closeFundingSheet();
check("closes, keeping the chain", !getFundingSheetState().open && getFundingSheetState().chain === "arbitrum", getFundingSheetState());
off();
openFundingSheet();
check("unsubscribed listener is quiet", calls === before + 1, calls);
closeFundingSheet();

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
