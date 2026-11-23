// Self-check for the card / Apple Pay on-ramp request (hl/onramp.ts). Run:
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/perps/hl/onramp.check.ts
// Pure: builds requests only, never opens Privy, reads nothing, sends nothing.
// Prints one line per case and exits non-zero on any failure.
import { CIRCLE_TESTNET_FAUCET_URL, PERPS_NETWORK, PERPS_TESTNET_FAUCET_URL } from "../config";
import { CCTP_ROUTES } from "./deposit";
import { ONRAMP_ASSET, buildOnrampRequest, onrampAvailable, onrampChainId, onrampTarget, type OnrampWallet } from "./onramp";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: string) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}
function refuses(name: string, fn: () => unknown, match: RegExp) {
  try {
    const r = fn();
    check(name, false, `did not throw: ${JSON.stringify(r)}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check(name, match.test(msg), msg);
  }
}

const OWN = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
const OWN_CHECKSUMMED = "0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD";
const OTHER = "0x2222222222222222222222222222222222222222";
const ARB = 42161;
// A connected wallet listed FIRST: the embedded one must still be the target.
const wallets: OnrampWallet[] = [
  { address: OTHER, walletClientType: "metamask" },
  { address: OWN_CHECKSUMMED, walletClientType: "privy" },
];
const ok = { wallets, expected: OWN, chainId: ARB, amount: "25", network: "mainnet" as const };

// ── the pins ────────────────────────────────────────────────────────────────
check("network pinned to testnet", PERPS_NETWORK === "testnet", PERPS_NETWORK);
check("on-ramp closed on testnet", onrampAvailable("testnet") === false && onrampChainId("testnet") === null, "closed");
check("on-ramp closed in force today", onrampAvailable() === false, String(onrampAvailable()));
check("mainnet chain is the deposit's source", onrampChainId("mainnet") === CCTP_ROUTES.mainnet.chainId && ARB === CCTP_ROUTES.mainnet.chainId, String(onrampChainId("mainnet")));
check("faucet URL set on testnet", PERPS_TESTNET_FAUCET_URL === "https://app.hyperliquid-testnet.xyz/drip", String(PERPS_TESTNET_FAUCET_URL));
// Testers' "Get test funds" link: Circle's faucet serves any address (Arbitrum Sepolia).
check("tester faucet is Circle's", CIRCLE_TESTNET_FAUCET_URL === "https://faucet.circle.com/", CIRCLE_TESTNET_FAUCET_URL);
check("tester faucet is the deposit's test source", CCTP_ROUTES.testnet.chainId === 421614, String(CCTP_ROUTES.testnet.chainId));

// ── the happy path (mainnet, given explicitly) ─────────────────────────────
try {
  const r = buildOnrampRequest(ok);
  check(
    "mainnet request built",
    r.address === OWN && r.chainId === ARB && r.asset === ONRAMP_ASSET && r.amount === "25",
    JSON.stringify(r)
  );
} catch (e) {
  check("mainnet request built", false, String(e));
}
try {
  check("amount canonicalised", buildOnrampRequest({ ...ok, amount: "25.500000" }).amount === "25.5", "25.5");
} catch (e) {
  check("amount canonicalised", false, String(e));
}
check("expected compared case-blind", onrampTarget(wallets, OWN_CHECKSUMMED) === OWN, OWN);

// ── refusals ────────────────────────────────────────────────────────────────
refuses("test network refused", () => buildOnrampRequest({ ...ok, network: "testnet" }), /^Refused to fund: card payments are not available/);
refuses("default network (pinned testnet) refused", () => buildOnrampRequest({ wallets, expected: OWN, chainId: ARB, amount: "25" }), /test network/);
refuses("wrong chain: Arbitrum Sepolia", () => buildOnrampRequest({ ...ok, chainId: 421614 }), /pinned/);
refuses("wrong chain: Ethereum mainnet", () => buildOnrampRequest({ ...ok, chainId: 1 }), /pinned/);
refuses("wrong chain: BNB", () => buildOnrampRequest({ ...ok, chainId: 56 }), /pinned/);
refuses("wrong chain: Robinhood", () => buildOnrampRequest({ ...ok, chainId: 4663 }), /pinned/);
refuses("foreign address (a connected wallet)", () => buildOnrampRequest({ ...ok, expected: OTHER }), /only your own wallet/);
refuses("foreign address (made up)", () => buildOnrampRequest({ ...ok, expected: "0x3333333333333333333333333333333333333333" }), /only your own wallet/);
refuses("empty expected", () => buildOnrampRequest({ ...ok, expected: "" }), /only your own wallet/);
refuses("no embedded wallet", () => buildOnrampRequest({ ...ok, wallets: [{ address: OWN, walletClientType: "metamask" }] }), /no embedded wallet/);
refuses("no wallets", () => buildOnrampRequest({ ...ok, wallets: [] }), /no embedded wallet/);
refuses("embedded entry not an address", () => buildOnrampRequest({ ...ok, wallets: [{ address: "nope", walletClientType: "privy" }] }), /not an address/);
refuses("amount not a figure", () => buildOnrampRequest({ ...ok, amount: "1e3" }), /plain dollar/);
refuses("amount negative", () => buildOnrampRequest({ ...ok, amount: "-5" }), /plain dollar/);
refuses("amount too many decimals", () => buildOnrampRequest({ ...ok, amount: "5.1234567" }), /plain dollar/);
refuses("amount under the floor", () => buildOnrampRequest({ ...ok, amount: "4.99" }), /smallest amount is \$5/);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
