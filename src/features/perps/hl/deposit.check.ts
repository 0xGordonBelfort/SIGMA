// Self-check for the tester DEPOSIT encoding (hl/deposit.ts): the CCTP hook
// data bytes, the bytes32 recipients, dollars → units, the $5 floor, and the
// refusal of every tampered field. Run:
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/perps/hl/deposit.check.ts
// Pure: it signs with a key generated here and thrown away, reads nothing and
// sends nothing. Prints one line per case and exits non-zero on any failure.
import { decodeFunctionData, encodeFunctionData, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { checkedSignature } from "./approvals";
import {
  CCTP_EXTENSION_ABI,
  CCTP_ROUTES,
  FUNDS_SAFETY_REFUSAL,
  MAX_FORWARD_FEE_UNITS,
  MIN_FINALITY_THRESHOLD,
  assertDepositCall,
  assertReceiveAuth,
  buildDepositCall,
  buildReceiveAuth,
  cctpRoute,
  depositBlocker,
  depositMaxFee,
  encodeForwardHookData,
  fetchForwardFee,
  fundsRefusalText,
  minDepositUnits,
  waitForDepositReceipt,
  type ForwardFeeQuote,
  toBytes32,
  unitsToUsd,
  usdToUnits,
  type DepositCall,
} from "./deposit";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: string) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}
function refuses(name: string, fn: () => unknown, match: RegExp) {
  try {
    fn();
    check(name, false, "did not throw");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check(name, match.test(msg), msg);
  }
}

/** Circle's reference encoder (developers.circle.com, "Transfer USDC from
 *  Arbitrum to HyperCore"), re-typed independently of deposit.ts. */
function circleHookData(recipient: string, dex: number): string {
  const magicHex = Buffer.from("cctp-forward", "utf-8").toString("hex").padEnd(48, "0");
  return `0x${magicHex}00000000${"00000018"}${recipient.slice(2).toLowerCase()}${(dex >>> 0).toString(16).padStart(8, "0")}`;
}

const wallet = privateKeyToAccount(generatePrivateKey());
const master = wallet.address.toLowerCase();
const other = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
const route = CCTP_ROUTES.testnet;

async function main() {
  // ── the route ──────────────────────────────────────────────────────────────
  check("route in force is the test network", cctpRoute() === CCTP_ROUTES.testnet, `${cctpRoute().chainName} ${cctpRoute().chainId}`);
  check("testnet USDC pinned", route.usdc === "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d" && route.usdcDecimals === 6, route.usdc);
  check("testnet extension pinned", route.extension === "0x8e4e3d0e95c1bec4f3ec7f69aa48473e0ab6eb8d", route.extension);
  check("testnet forwarder pinned", route.forwarder === "0x02e39ecb8368b41bf68ff99ff351ac9864e5e2a2", route.forwarder);
  check("destination domain 19, source domain 3", route.destinationDomain === 19 && route.sourceDomain === 3, "");
  check("mainnet row present (unreachable)", CCTP_ROUTES.mainnet.chainId === 42161 && cctpRoute().chainId !== 42161, "");

  // ── encoding ───────────────────────────────────────────────────────────────
  const hd = encodeForwardHookData(master, 0);
  check("hookData is 56 bytes", (hd.length - 2) / 2 === 56, String((hd.length - 2) / 2));
  check("hookData equals Circle's reference encoder", hd === circleHookData(master, 0), hd);
  check("hookData magic", hd.slice(2, 50) === "636374702d666f7277617264000000000000000000000000", hd.slice(2, 50));
  check("hookData version 0, length 24", hd.slice(50, 66) === "0000000000000018", hd.slice(50, 66));
  check("hookData recipient", hd.slice(66, 106) === master.slice(2), hd.slice(66, 106));
  check("hookData dex 0 (perps)", hd.slice(106) === "00000000", hd.slice(106));
  check("hookData spot dex differs", encodeForwardHookData(master, 0xffffffff).slice(106) === "ffffffff", "");
  check("bytes32 forwarder", toBytes32(route.forwarder) === `0x000000000000000000000000${route.forwarder.slice(2)}`, toBytes32(route.forwarder));
  refuses("bytes32 of a non-address refused", () => toBytes32("0x1234"), /not an address/);
  check("usdToUnits 5 → 5000000", usdToUnits("5") === 5_000_000n, String(usdToUnits("5")));
  check("usdToUnits 6.25 → 6250000", usdToUnits("6.25") === 6_250_000n, String(usdToUnits("6.25")));
  check("usdToUnits refuses 7 dp", usdToUnits("5.0000001") === null, String(usdToUnits("5.0000001")));
  check("usdToUnits refuses 1e3", usdToUnits("1e3") === null, String(usdToUnits("1e3")));
  check("unitsToUsd 9800000 → 9.8", unitsToUsd(9_800_000n) === "9.8", unitsToUsd(9_800_000n));

  // ── the authorisation ──────────────────────────────────────────────────────
  const nowS = Math.floor(Date.now() / 1000);
  const units = 6_000_000n;
  const auth = buildReceiveAuth(master, units, nowS);
  check("auth domain is Circle USDC v2 on Arbitrum Sepolia",
    auth.domain.name === "USD Coin" && auth.domain.version === "2" && auth.domain.chainId === 421614 && auth.domain.verifyingContract === route.usdc, JSON.stringify(auth.domain));
  check("auth to = extension, from = master", auth.message.to === route.extension && auth.message.from === master, "");
  refuses("auth to a foreign contract refused", () => assertReceiveAuth({ ...auth, message: { ...auth.message, to: other as Hex } }, master, units, nowS), /pinned extension/);
  refuses("auth from another wallet refused", () => assertReceiveAuth(auth, other, units, nowS), /not from this wallet/);
  refuses("auth for another token refused", () => assertReceiveAuth({ ...auth, domain: { ...auth.domain, verifyingContract: other as Hex } }, master, units, nowS), /pinned token/);
  refuses("auth on another chain refused", () => assertReceiveAuth({ ...auth, domain: { ...auth.domain, chainId: 42161 } }, master, units, nowS), /pinned token/);
  refuses("auth amount differing refused", () => assertReceiveAuth(auth, master, units + 1n, nowS), /amount differs/);
  refuses("auth window too long refused", () => assertReceiveAuth({ ...auth, message: { ...auth.message, validBefore: BigInt(nowS + 86_400) } }, master, units, nowS), /window/);

  const sig = await wallet.signTypedData({
    domain: auth.domain,
    types: auth.types,
    primaryType: auth.primaryType,
    message: auth.message as unknown as Record<string, unknown>,
  });
  const parts = await checkedSignature(auth, sig, master);
  check("auth signature recovers to master", true, "ok");

  // ── the call ───────────────────────────────────────────────────────────────
  // A zero-protocol-fee row: maxFee is the forwarding fee alone.
  const q0: ForwardFeeQuote = { forwardUnits: 200_000n, protocolMilliBps: 0n };
  const fee = depositMaxFee(units, q0);
  const call = buildDepositCall(auth.message, parts, fee);
  const dec = decodeFunctionData({ abi: CCTP_EXTENSION_ABI, data: call.data });
  const [a, d] = dec.args;
  check("call to the extension on 421614, no value", call.to === route.extension && call.chainId === 421614 && call.value === 0n, "");
  check("selector batchDepositForBurnWithAuth", dec.functionName === "batchDepositForBurnWithAuth", dec.functionName);
  check("both amounts are the units", a.amount === units && d.amount === units, `${a.amount} ${d.amount}`);
  check("mintRecipient = bytes32(forwarder)", d.mintRecipient.toLowerCase() === toBytes32(route.forwarder), d.mintRecipient);
  check("destinationCaller = bytes32(forwarder)", d.destinationCaller.toLowerCase() === toBytes32(route.forwarder), d.destinationCaller);
  check("domain 19", d.destinationDomain === 19, String(d.destinationDomain));
  check("maxFee 0.20", d.maxFee === 200_000n, String(d.maxFee));
  check("finality 1000", d.minFinalityThreshold === MIN_FINALITY_THRESHOLD, String(d.minFinalityThreshold));
  check("hookData credits master's perps", d.hookData.toLowerCase() === circleHookData(master, 0), d.hookData);
  check("auth fields carried", a.authNonce === auth.message.nonce && a.authValidBefore === auth.message.validBefore && a.v === parts.v, "");

  const tamper = (f: (args: typeof dec.args) => void): DepositCall => {
    const args = structuredClone(dec.args) as typeof dec.args;
    f(args);
    return { ...call, data: encodeFunctionData({ abi: CCTP_EXTENSION_ABI, functionName: "batchDepositForBurnWithAuth", args }) };
  };
  refuses("mintRecipient = master refused", () => assertDepositCall(tamper((x) => (x[1].mintRecipient = toBytes32(master))), master, units), /mintRecipient/);
  refuses("destinationCaller = zero refused", () => assertDepositCall(tamper((x) => (x[1].destinationCaller = `0x${"0".repeat(64)}`)), master, units), /destinationCaller/);
  refuses("destination domain 0 refused", () => assertDepositCall(tamper((x) => (x[1].destinationDomain = 0)), master, units), /destination domain/);
  refuses("hookData to another wallet refused", () => assertDepositCall(tamper((x) => (x[1].hookData = encodeForwardHookData(other, 0))), master, units), /hook data/);
  refuses("hookData to spot refused", () => assertDepositCall(tamper((x) => (x[1].hookData = encodeForwardHookData(master, 0xffffffff))), master, units), /hook data/);
  refuses("hookData without a recipient refused", () => assertDepositCall(tamper((x) => (x[1].hookData = hd.slice(0, 66) as Hex)), master, units), /hook data/);
  refuses("amounts differing refused", () => assertDepositCall(tamper((x) => (x[1].amount = units - 1n)), master, units), /amounts differ/);
  refuses("fee above the ceiling refused", () => assertDepositCall(tamper((x) => (x[1].maxFee = MAX_FORWARD_FEE_UNITS + 1n)), master, units), /fee is out of range/);
  refuses("finality 2000 refused", () => assertDepositCall(tamper((x) => (x[1].minFinalityThreshold = 2000)), master, units), /finality/);
  refuses("call to another contract refused", () => assertDepositCall({ ...call, to: other as Hex }, master, units), /pinned extension/);
  refuses("call on another chain refused", () => assertDepositCall({ ...call, chainId: 42161 }, master, units), /not on Arbitrum Sepolia/);
  refuses("trailing bytes refused", () => assertDepositCall({ ...call, data: `${call.data}deadbeef` as Hex }, master, units), /extra bytes|does not decode/);
  refuses("call checked against another master refused", () => assertDepositCall(call, other, units), /hook data/);

  // ── floor and blockers ─────────────────────────────────────────────────────
  // The floor applies to what is CREDITED: units - maxFee >= $5.
  refuses("under $5 refused", () => buildDepositCall({ ...auth.message, value: 4_999_999n }, parts, fee), /smallest deposit is \$5/);
  refuses("fee ≥ amount refused", () => buildDepositCall({ ...auth.message, value: 5_000_000n }, parts, 5_000_000n), /fee is out of range|fee is more/);
  refuses("$5.00 with a $0.20 fee refused (credits $4.80)", () => buildDepositCall({ ...auth.message, value: 5_000_000n }, parts, 200_000n), /smallest deposit is \$5\.20/);
  refuses("$5.00 with the $1.00 ceiling fee refused (credits $4.00)", () => buildDepositCall({ ...auth.message, value: 5_000_000n }, parts, MAX_FORWARD_FEE_UNITS), /smallest deposit is \$6\.00/);
  check("$5 + fee ($5.20) builds", buildDepositCall({ ...auth.message, value: 5_200_000n }, parts, 200_000n).chainId === 421614, "");
  refuses("$5 + fee - 1 unit refused", () => buildDepositCall({ ...auth.message, value: 5_199_999n }, parts, 200_000n), /smallest deposit/);
  refuses("calldata whose maxFee leaves under $5 refused", () => assertDepositCall(tamper((x) => { x[0].amount = 5_000_000n; x[1].amount = 5_000_000n; }), master, 5_000_000n), /smallest deposit/);

  // ── the fee row: forwarding + protocol (minimumFee bps of the amount) ──────
  const q1: ForwardFeeQuote = { forwardUnits: 200_000n, protocolMilliBps: 1000n }; // 1 bp
  check("maxFee, 0 bp: the forwarding fee alone", depositMaxFee(500_000_000n, q0) === 200_000n, String(depositMaxFee(500_000_000n, q0)));
  check("maxFee, 1 bp on $500: $0.20 + $0.05", depositMaxFee(500_000_000n, q1) === 250_000n, String(depositMaxFee(500_000_000n, q1)));
  check("maxFee rounds the protocol fee UP", depositMaxFee(6_000_001n, q1) === 200_601n, String(depositMaxFee(6_000_001n, q1)));
  refuses("maxFee above the $1 ceiling refused", () => depositMaxFee(9_000_000_000n, q1), /above its ceiling/);
  check("calldata maxFee for $500 at 1 bp", (() => {
    const a5 = buildReceiveAuth(master, 500_000_000n, nowS);
    const c5 = buildDepositCall(a5.message, parts, depositMaxFee(500_000_000n, q1));
    return decodeFunctionData({ abi: CCTP_EXTENSION_ABI, data: c5.data }).args[1].maxFee === 250_000n;
  })(), "");
  check("min deposit, 0 bp: $5.20", minDepositUnits(q0) === 5_200_000n, String(minDepositUnits(q0)));
  check("min deposit, 1 bp: $5.21 (cent-rounded, clears the floor)", minDepositUnits(q1) === 5_210_000n && 5_210_000n - depositMaxFee(5_210_000n, q1) >= 5_000_000n, String(minDepositUnits(q1)));

  const feeRes = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body }) as unknown as Response) as typeof fetch;
  const rowsOk = [
    { finalityThreshold: 2000, minimumFee: 0, forwardFee: { med: 200_000 } },
    { finalityThreshold: 1000, minimumFee: 1, forwardFee: { low: 150_000, med: 200_000, high: 300_000 } },
  ];
  const got = await fetchForwardFee(feeRes(rowsOk));
  check("fee row: the 1000 row, med + minimumFee", got.forwardUnits === 200_000n && got.protocolMilliBps === 1000n, `${got.forwardUnits} ${got.protocolMilliBps}`);
  const frac = await fetchForwardFee(feeRes([{ finalityThreshold: 1000, minimumFee: 1.3, forwardFee: { med: 200_000 } }]));
  check("fee row: fractional bps kept (1.3 → 1300 milli-bps)", frac.protocolMilliBps === 1300n, String(frac.protocolMilliBps));
  const asyncRefuses = async (name: string, fn: () => Promise<unknown>, match: RegExp) => {
    try {
      await fn();
      check(name, false, "did not throw");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      check(name, match.test(msg), msg);
    }
  };
  await asyncRefuses("fee endpoint down refused (no flat fallback)", () => fetchForwardFee((async () => { throw new Error("offline"); }) as typeof fetch), /fee could not be read/);
  await asyncRefuses("fee endpoint non-OK refused", () => fetchForwardFee(feeRes(rowsOk, false)), /fee could not be read/);
  await asyncRefuses("no 1000-threshold row refused", () => fetchForwardFee(feeRes([rowsOk[0]])), /fee could not be read/);
  await asyncRefuses("row without minimumFee refused", () => fetchForwardFee(feeRes([{ finalityThreshold: 1000, forwardFee: { med: 200_000 } }])), /fee could not be read/);
  await asyncRefuses("forwarding fee above the ceiling refused", () => fetchForwardFee(feeRes([{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { med: 1_000_001 } }])), /above its ceiling/);
  await asyncRefuses("receipt wait refuses a malformed hash", () => waitForDepositReceipt("0x1234" as Hex), /no transaction/);

  const rich = { gasWei: 10n ** 15n, usdcUnits: 20_000_000n };
  check("blocker: none when funded", depositBlocker(6_000_000n, q0, rich, false) === null, String(depositBlocker(6_000_000n, q0, rich, false)));
  check("blocker: under $5", depositBlocker(4_000_000n, q0, rich, false) === "The smallest deposit is $5.20.", String(depositBlocker(4_000_000n, q0, rich, false)));
  check("blocker: exactly $5.00 (credits $4.80)", depositBlocker(5_000_000n, q0, rich, false) === "The smallest deposit is $5.20.", String(depositBlocker(5_000_000n, q0, rich, false)));
  check("blocker: $5 + fee clears", depositBlocker(5_200_000n, q0, rich, false) === null, String(depositBlocker(5_200_000n, q0, rich, false)));
  check("blocker: $5.20 at 1 bp", depositBlocker(5_200_000n, q1, rich, false) === "The smallest deposit is $5.21.", String(depositBlocker(5_200_000n, q1, rich, false)));
  check("blocker: $5.21 at 1 bp clears", depositBlocker(5_210_000n, q1, rich, false) === null, String(depositBlocker(5_210_000n, q1, rich, false)));
  check("blocker: no gas", /no test gas on Arbitrum Sepolia/.test(String(depositBlocker(6_000_000n, q0, { ...rich, gasWei: 0n }, false))), String(depositBlocker(6_000_000n, q0, { ...rich, gasWei: 0n }, false)));
  check("blocker: no gas but sponsored", depositBlocker(6_000_000n, q0, { ...rich, gasWei: 0n }, true) === null, "");
  check("blocker: no dollars", /no test dollars on Arbitrum Sepolia/.test(String(depositBlocker(6_000_000n, q0, { ...rich, usdcUnits: 0n }, true))), "");
  check("blocker: both missing", /no test dollars and no test gas/.test(String(depositBlocker(null, q0, { gasWei: 0n, usdcUnits: 0n }, false))), "");
  check("blocker: more than the wallet holds", /Your wallet has \$20/.test(String(depositBlocker(30_000_000n, q0, rich, false))), String(depositBlocker(30_000_000n, q0, rich, false)));
  check("blocker words name no token", ![depositBlocker(null, q0, { gasWei: 0n, usdcUnits: 0n }, false)].some((t) => /USDC|ETH\b/.test(String(t))), "");

  // ── what a refusal may say in the sheet ────────────────────────────────────
  for (const integrity of [
    "the route's asset is not the pinned one.",
    "the extension's token is not the pinned USDC.",
    "the token's decimals are not 6.",
    "the destination domain is not HyperEVM.",
    "hyperliquidChain must be Testnet.",
    "mintRecipient is not the pinned forwarder.",
    "the amounts differ.",
    "the authorisation's amount differs.",
    "the signature is not from this wallet.",
    "only the test network is allowed.",
  ]) {
    check(`refusal hidden: "${integrity}"`, fundsRefusalText(integrity) === FUNDS_SAFETY_REFUSAL, fundsRefusalText(integrity));
  }
  for (const [user, shown] of [
    ["the smallest deposit is $5.20, so $5 arrives after the fee.", "The smallest deposit is $5.20, so $5 arrives after the fee."],
    ["the fee went up to $0.30. Check the new figures and deposit again.", "The fee went up to $0.30. Check the new figures and deposit again."],
    ["the fee could not be read.", "The fee could not be read."],
    ["the deposit failed on chain, so nothing moved.", "The deposit failed on chain, so nothing moved."],
    ["the amount is more than can be withdrawn.", "The amount is more than can be withdrawn."],
  ] as const) {
    check(`refusal shown: "${user}"`, fundsRefusalText(user) === shown, fundsRefusalText(user));
  }

  console.log(`\n${passed} PASS / ${failed} FAIL`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
