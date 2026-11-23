// Sigma Perps — a tester's DEPOSIT into their own test-network account, over
// Circle's CCTP: Arbitrum Sepolia → HyperEVM testnet forwarder → HyperCore
// PERPS (dex 0). Pure and isomorphic; the Privy bridge
// (PrivySdkHost `depositPerpsTestnet`) is the one caller that signs and sends.
//
// Why CCTP and not the legacy Bridge2: the venue's docs mark Bridge2
// deprecated and name CCTP the preferred route; the testnet Bridge2 tracks the
// venue's own mock token, so Circle's faucet dollars sent there would be lost.
//
// Two wallet steps, each with Privy's confirmation modal ON:
//   1. an EIP-3009 ReceiveWithAuthorization on Circle USDC (to = CctpExtension),
//   2. one transaction: CctpExtension.batchDepositForBurnWithAuth(auth, deposit).
// There is no approve.
//
// MONEY-LOSS GUARDS (a wrong mintRecipient or destinationCaller strands the
// funds for good, per Circle):
//   - every address is a pinned constant in CCTP_ROUTES; the mainnet row is
//     present for later but cctpRoute() refuses anything but the test network
//     (config.ts PERPS_NETWORK);
//   - before anything is sent the calldata is DECODED and every field is
//     compared with what this file would build (assertDepositCall):
//     mintRecipient === destinationCaller === bytes32(forwarder), domain 19,
//     hookData === "cctp-forward" | v0 | len 24 | the signing wallet | dex 0,
//     both amounts equal, the fee within its ceiling;
//   - maxFee = Circle's forwarding fee + the Fast Transfer protocol fee
//     (amount x minimumFee bps, rounded up), both from the same fee row; no
//     row, no deposit (depositMaxFee / fetchForwardFee);
//   - the extension's token() and the token's decimals() are read on chain
//     and must equal the pinned USDC and 6 (verifyRouteOnChain);
//   - a deposit that credits under $5 AFTER the most it can be charged
//     (maxFee) is refused: the venue's floor applies to what is credited;
//   - the send is not "done" until its receipt succeeds on the source chain
//     (waitForDepositReceipt).
// GAS is never decided here as policy: sponsorship is the runtime flag
// NEXT_PUBLIC_SIGMA_PERPS_DEPOSIT_SPONSORED (default off; CLAUDE.md "never
// hardcode gas policy"). Without it the wallet pays its own test gas.
import { createPublicClient, decodeFunctionData, encodeFunctionData, http, parseAbi, type Hex } from "viem";
import { PERPS_NETWORK } from "../config";

const refuse = (why: string): never => {
  throw new Error(`Refused to deposit: ${why}`);
};

export interface CctpRoute {
  /** The source chain the wallet signs and sends on. */
  chainId: number;
  chainName: string;
  /** CCTP domain of the source chain (Arbitrum = 3). */
  sourceDomain: number;
  /** CCTP domain of HyperEVM (19). */
  destinationDomain: number;
  /** Circle USDC on the source chain (read on chain: decimals 6, "USD Coin" v"2"). */
  usdc: Hex;
  usdcDecimals: number;
  usdcName: string;
  usdcVersion: string;
  /** CctpExtension on the source chain. */
  extension: Hex;
  /** CctpForwarder on HyperEVM: mintRecipient AND destinationCaller. */
  forwarder: Hex;
  rpc: string;
  feeApi: string;
}

/** Pinned addresses (Circle "HyperCore contract addresses" + "USDC contract
 *  addresses", checked 2026-11-22; the testnet USDC's decimals, name and
 *  version and the extension's token() were read on chain the same day). */
export const CCTP_ROUTES: Record<"testnet" | "mainnet", CctpRoute> = {
  testnet: {
    chainId: 421614,
    chainName: "Arbitrum Sepolia",
    sourceDomain: 3,
    destinationDomain: 19,
    usdc: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    usdcDecimals: 6,
    usdcName: "USD Coin",
    usdcVersion: "2",
    extension: "0x8e4e3d0e95c1bec4f3ec7f69aa48473e0ab6eb8d",
    forwarder: "0x02e39ecb8368b41bf68ff99ff351ac9864e5e2a2",
    rpc: "https://sepolia-rollup.arbitrum.io/rpc",
    feeApi: "https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/3/19?forward=true&hyperCoreDeposit=true",
  },
  // PRESENT, UNREACHABLE: cctpRoute() never returns it while PERPS_NETWORK is
  // pinned to "testnet" (config.ts). Lifting that is the founder's edit.
  mainnet: {
    chainId: 42161,
    chainName: "Arbitrum",
    sourceDomain: 3,
    destinationDomain: 19,
    usdc: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
    usdcDecimals: 6,
    usdcName: "USD Coin",
    usdcVersion: "2",
    extension: "0xa95d9c1f655341597c94393fddc30cf3c08e4fce",
    forwarder: "0xb21d281dedb17ae5b501f6aa8256fe38c4e45757",
    rpc: "https://arb1.arbitrum.io/rpc",
    feeApi: "https://iris-api.circle.com/v2/burn/USDC/fees/3/19?forward=true&hyperCoreDeposit=true",
  },
};

/** The route in force: the test network's, and nothing else. */
export function cctpRoute(): CctpRoute {
  if (PERPS_NETWORK !== "testnet") return refuse("only the test network is allowed.");
  return CCTP_ROUTES.testnet;
}

/** The smallest deposit, in USD. */
export const MIN_DEPOSIT_USD = 5;
/** HyperCore destination dex: 0 credits PERPS (0xFFFFFFFF would be spot). */
export const PERPS_DEX = 0;
/** Circle's Fast Transfer threshold. */
export const MIN_FINALITY_THRESHOLD = 1000;
/** Never authorise a total fee (forwarding + protocol) above this (1.00),
 *  whatever the endpoint says. */
export const MAX_FORWARD_FEE_UNITS = 1_000_000n;
/** A protocol fee rate above this many bps is refused as implausible. */
export const MAX_PROTOCOL_FEE_BPS = 100;
/** How long the signed authorisation stays valid (seconds). */
export const AUTH_TTL_S = 3600;

/** Gas sponsorship is runtime config, off by default. */
export const DEPOSIT_SPONSORED = process.env.NEXT_PUBLIC_SIGMA_PERPS_DEPOSIT_SPONSORED === "1";

const ADDRESS = /^0x[0-9a-f]{40}$/;
const MAGIC = "cctp-forward";

export const CCTP_EXTENSION_ABI = [
  {
    type: "function",
    name: "batchDepositForBurnWithAuth",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "_receiveWithAuthorizationData",
        type: "tuple",
        components: [
          { name: "amount", type: "uint256" },
          { name: "authValidAfter", type: "uint256" },
          { name: "authValidBefore", type: "uint256" },
          { name: "authNonce", type: "bytes32" },
          { name: "v", type: "uint8" },
          { name: "r", type: "bytes32" },
          { name: "s", type: "bytes32" },
        ],
      },
      {
        name: "_depositForBurnData",
        type: "tuple",
        components: [
          { name: "amount", type: "uint256" },
          { name: "destinationDomain", type: "uint32" },
          { name: "mintRecipient", type: "bytes32" },
          { name: "destinationCaller", type: "bytes32" },
          { name: "maxFee", type: "uint256" },
          { name: "minFinalityThreshold", type: "uint32" },
          { name: "hookData", type: "bytes" },
        ],
      },
    ],
    outputs: [],
  },
] as const;

const READ_ABI = parseAbi([
  "function token() view returns (address)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
]);

// ── encoding ────────────────────────────────────────────────────────────────
/** An address as a left-zero-padded bytes32. */
export function toBytes32(address: string): Hex {
  const a = address.toLowerCase();
  if (!ADDRESS.test(a)) return refuse("not an address.");
  return `0x${a.slice(2).padStart(64, "0")}`;
}

/** The CctpForwarder hook data: "cctp-forward" zero-padded to 24 bytes |
 *  uint32 version 0 | uint32 length 24 | 20-byte HyperCore recipient |
 *  uint32 destination dex (big-endian). 56 bytes. */
export function encodeForwardHookData(recipient: string, dex: number = PERPS_DEX): Hex {
  const r = recipient.toLowerCase();
  if (!ADDRESS.test(r)) return refuse("the recipient is not an address.");
  if (!Number.isInteger(dex) || dex < 0 || dex > 0xffffffff) return refuse("the dex is not a uint32.");
  const magic = Array.from(MAGIC, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("").padEnd(48, "0");
  return `0x${magic}${"00000000"}${"00000018"}${r.slice(2)}${dex.toString(16).padStart(8, "0")}`;
}

/** A typed dollar figure as USDC units (6 decimals), or null. */
export function usdToUnits(input: string): bigint | null {
  const t = String(input).trim();
  const m = /^([0-9]+)(?:\.([0-9]{0,6}))?$/.exec(t);
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
}

/** Units as a plain dollar string ("5.2"). */
export function unitsToUsd(units: bigint): string {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

const FLOOR_UNITS = BigInt(MIN_DEPOSIT_USD) * 1_000_000n;

/** Units as dollars to the cent, rounded UP ("5.21"). */
export function centsUpUsd(units: bigint): string {
  const cents = (units + 9_999n) / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/** Circle's fee row for a Fast Transfer: the forwarding fee in units and the
 *  protocol fee in thousandths of a bp (rounded UP from the endpoint's bps). */
export interface ForwardFeeQuote {
  forwardUnits: bigint;
  protocolMilliBps: bigint;
}

/** The maxFee to sign for `units`: forwarding fee + ceil(units x minimumFee
 *  / 10000). Refused above the ceiling. */
export function depositMaxFee(units: bigint, q: ForwardFeeQuote): bigint {
  if (typeof units !== "bigint" || units < 0n) return refuse("the amount is not a plain dollar figure.");
  if (
    !q ||
    typeof q.forwardUnits !== "bigint" ||
    q.forwardUnits < 0n ||
    typeof q.protocolMilliBps !== "bigint" ||
    q.protocolMilliBps < 0n ||
    q.protocolMilliBps > BigInt(MAX_PROTOCOL_FEE_BPS) * 1000n
  ) {
    return refuse("the fee is out of range.");
  }
  const protocol = (units * q.protocolMilliBps + 9_999_999n) / 10_000_000n;
  const total = q.forwardUnits + protocol;
  if (total > MAX_FORWARD_FEE_UNITS) return refuse("the fee is above its ceiling.");
  return total;
}

/** The smallest deposit, in units rounded up to a cent, that still credits
 *  at least $MIN_DEPOSIT_USD after the most it can be charged. */
export function minDepositUnits(q: ForwardFeeQuote): bigint {
  let u = FLOOR_UNITS + q.forwardUnits;
  for (let i = 0; i < 8; i += 1) {
    const next = FLOOR_UNITS + depositMaxFee(u, q);
    if (next <= u) break;
    u = next;
  }
  u = ((u + 9_999n) / 10_000n) * 10_000n;
  while (u - depositMaxFee(u, q) < FLOOR_UNITS) u += 10_000n;
  return u;
}

/** Refuses an amount whose credit after `maxFeeUnits` is under the floor,
 *  or a fee out of range. */
export function assertDepositAmount(units: bigint, maxFeeUnits: bigint) {
  if (typeof units !== "bigint" || units < FLOOR_UNITS) refuse(`the smallest deposit is $${MIN_DEPOSIT_USD}.`);
  if (typeof maxFeeUnits !== "bigint" || maxFeeUnits < 0n || maxFeeUnits > MAX_FORWARD_FEE_UNITS) refuse("the fee is out of range.");
  if (maxFeeUnits >= units) refuse("the fee is more than the deposit.");
  if (units - maxFeeUnits < FLOOR_UNITS) {
    refuse(`the smallest deposit is $${centsUpUsd(FLOOR_UNITS + maxFeeUnits)}, so $${MIN_DEPOSIT_USD} arrives after the fee.`);
  }
}

// ── step 1: the authorisation ───────────────────────────────────────────────
export interface ReceiveAuth {
  from: Hex;
  to: Hex;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
}

export const RECEIVE_AUTH_FIELDS = [
  { name: "from", type: "address" },
  { name: "to", type: "address" },
  { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" },
  { name: "validBefore", type: "uint256" },
  { name: "nonce", type: "bytes32" },
] as const;

export interface ReceiveAuthTypedData {
  domain: { name: string; version: string; chainId: number; verifyingContract: Hex };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: "ReceiveWithAuthorization";
  message: ReceiveAuth;
}

function randomNonce(): Hex {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/** The ReceiveWithAuthorization the wallet signs: from the signing wallet, to
 *  the pinned extension, for exactly `value`. */
export function buildReceiveAuth(
  master: string,
  value: bigint,
  nowS: number = Math.floor(Date.now() / 1000),
  nonce: Hex = randomNonce()
): ReceiveAuthTypedData {
  const route = cctpRoute();
  const from = master.toLowerCase();
  if (!ADDRESS.test(from)) refuse("not a wallet address.");
  const td: ReceiveAuthTypedData = {
    domain: { name: route.usdcName, version: route.usdcVersion, chainId: route.chainId, verifyingContract: route.usdc },
    types: { ReceiveWithAuthorization: RECEIVE_AUTH_FIELDS.map((f) => ({ ...f })) },
    primaryType: "ReceiveWithAuthorization",
    message: {
      from: from as Hex,
      to: route.extension,
      value,
      validAfter: 0n,
      validBefore: BigInt(nowS + AUTH_TTL_S),
      nonce,
    },
  };
  assertReceiveAuth(td, from, value, nowS);
  return td;
}

/** Throws unless `td` is exactly the authorisation this file would build. */
export function assertReceiveAuth(td: ReceiveAuthTypedData, master: string, value: bigint, nowS = Math.floor(Date.now() / 1000)) {
  const route = cctpRoute();
  const d = td?.domain;
  if (!d || d.name !== route.usdcName || d.version !== route.usdcVersion || d.chainId !== route.chainId) {
    refuse("the authorisation's domain is not the pinned token.");
  }
  if (String(d.verifyingContract).toLowerCase() !== route.usdc) refuse("the authorisation is not for the pinned token.");
  if (td.primaryType !== "ReceiveWithAuthorization") refuse("only a ReceiveWithAuthorization can be signed here.");
  const keys = Object.keys(td.types ?? {});
  const fields = td.types?.ReceiveWithAuthorization;
  if (keys.length !== 1 || !Array.isArray(fields) || fields.length !== RECEIVE_AUTH_FIELDS.length ||
      !fields.every((f, i) => f.name === RECEIVE_AUTH_FIELDS[i].name && f.type === RECEIVE_AUTH_FIELDS[i].type && Object.keys(f).length === 2)) {
    refuse("unexpected authorisation types.");
  }
  const m = td.message;
  if (Object.keys(m ?? {}).sort().join() !== RECEIVE_AUTH_FIELDS.map((f) => f.name).sort().join()) refuse("unexpected authorisation fields.");
  if (String(m.from).toLowerCase() !== master.toLowerCase()) refuse("the authorisation is not from this wallet.");
  if (String(m.to).toLowerCase() !== route.extension) refuse("the authorisation does not pay the pinned extension.");
  if (m.value !== value) refuse("the authorisation's amount differs.");
  if (m.validAfter !== 0n) refuse("unexpected validAfter.");
  if (!(m.validBefore > BigInt(nowS)) || m.validBefore > BigInt(nowS + AUTH_TTL_S + 60)) refuse("the authorisation window is out of range.");
  if (!/^0x[0-9a-f]{64}$/i.test(m.nonce)) refuse("the authorisation nonce is malformed.");
}

// ── step 2: the transaction ─────────────────────────────────────────────────
export interface DepositCall {
  to: Hex;
  data: Hex;
  value: 0n;
  chainId: number;
}

/** The batchDepositForBurnWithAuth call for a signed authorisation. */
export function buildDepositCall(
  auth: ReceiveAuth,
  sig: { r: Hex; s: Hex; v: number },
  maxFeeUnits: bigint
): DepositCall {
  const route = cctpRoute();
  assertDepositAmount(auth.value, maxFeeUnits);
  const fwd = toBytes32(route.forwarder);
  const data = encodeFunctionData({
    abi: CCTP_EXTENSION_ABI,
    functionName: "batchDepositForBurnWithAuth",
    args: [
      {
        amount: auth.value,
        authValidAfter: auth.validAfter,
        authValidBefore: auth.validBefore,
        authNonce: auth.nonce,
        v: sig.v,
        r: sig.r,
        s: sig.s,
      },
      {
        amount: auth.value,
        destinationDomain: route.destinationDomain,
        mintRecipient: fwd,
        destinationCaller: fwd,
        maxFee: maxFeeUnits,
        minFinalityThreshold: MIN_FINALITY_THRESHOLD,
        hookData: encodeForwardHookData(auth.from, PERPS_DEX),
      },
    ],
  });
  const call: DepositCall = { to: route.extension, data, value: 0n, chainId: route.chainId };
  assertDepositCall(call, auth.from, auth.value);
  return call;
}

/** DECODES `call` and throws unless every field is what this file builds for
 *  `master` and `units`. Run again right before the send. */
export function assertDepositCall(call: DepositCall, master: string, units: bigint) {
  const route = cctpRoute();
  if (String(call?.to).toLowerCase() !== route.extension) refuse("the call is not to the pinned extension.");
  if (call.chainId !== route.chainId) refuse(`the call is not on ${route.chainName}.`);
  if (call.value !== 0n) refuse("the call must carry no value.");
  let decoded: ReturnType<typeof decodeFunctionData<typeof CCTP_EXTENSION_ABI>>;
  try {
    decoded = decodeFunctionData({ abi: CCTP_EXTENSION_ABI, data: call.data });
  } catch {
    return refuse("the call does not decode.");
  }
  if (decoded.functionName !== "batchDepositForBurnWithAuth") refuse("unexpected function.");
  // Re-encoding must reproduce the bytes: no trailing data rides along.
  if (encodeFunctionData({ abi: CCTP_EXTENSION_ABI, functionName: decoded.functionName, args: decoded.args }) !== call.data.toLowerCase()) {
    refuse("the call carries extra bytes.");
  }
  const [auth, dep] = decoded.args;
  const fwd = toBytes32(route.forwarder);
  if (auth.amount !== units || dep.amount !== units) refuse("the amounts differ.");
  if (dep.destinationDomain !== route.destinationDomain) refuse("the destination domain is not the pinned one.");
  if (dep.mintRecipient.toLowerCase() !== fwd) refuse("mintRecipient is not the pinned forwarder.");
  if (dep.destinationCaller.toLowerCase() !== fwd) refuse("destinationCaller is not the pinned forwarder.");
  if (dep.minFinalityThreshold !== MIN_FINALITY_THRESHOLD) refuse("unexpected finality threshold.");
  if (dep.hookData.toLowerCase() !== encodeForwardHookData(master, PERPS_DEX)) {
    refuse("the hook data does not credit this wallet's perps account.");
  }
  assertDepositAmount(units, dep.maxFee);
}

// ── reads ───────────────────────────────────────────────────────────────────
function client() {
  const route = cctpRoute();
  return createPublicClient({ transport: http(route.rpc) });
}

/** Reads the extension's token() and the token's decimals() and refuses
 *  unless both equal the pinned values. */
export async function verifyRouteOnChain(): Promise<void> {
  const route = cctpRoute();
  const c = client();
  const [chainId, token, decimals] = await Promise.all([
    c.getChainId(),
    c.readContract({ address: route.extension, abi: READ_ABI, functionName: "token" }),
    c.readContract({ address: route.usdc, abi: READ_ABI, functionName: "decimals" }),
  ]);
  if (chainId !== route.chainId) refuse(`the RPC is not ${route.chainName}.`);
  if (String(token).toLowerCase() !== route.usdc) refuse("the route's asset is not the pinned one.");
  if (Number(decimals) !== route.usdcDecimals) refuse("the route's decimals are not the pinned ones.");
}

/** Waits for the deposit transaction on the pinned route's RPC and refuses
 *  unless it succeeded: a broadcast that reverts must not read as sent. */
export async function waitForDepositReceipt(hash: Hex, timeoutMs = 120_000): Promise<void> {
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) refuse("the wallet returned no transaction.");
  let status: string;
  try {
    status = (await client().waitForTransactionReceipt({ hash, timeout: timeoutMs })).status;
  } catch {
    return refuse("the deposit was sent but is not confirmed yet. Check your balance in a few minutes.");
  }
  if (status !== "success") refuse("the deposit failed on chain, so nothing moved.");
}

export interface DepositReadiness {
  /** Native gas balance on the source chain, wei. */
  gasWei: bigint;
  /** Dollar balance on the source chain, USDC units. */
  usdcUnits: bigint;
}

export async function readDepositReadiness(master: string): Promise<DepositReadiness> {
  const route = cctpRoute();
  const a = master.toLowerCase();
  if (!ADDRESS.test(a)) return refuse("not a wallet address.");
  const c = client();
  const [gasWei, usdcUnits] = await Promise.all([
    c.getBalance({ address: a as Hex }),
    c.readContract({ address: route.usdc, abi: READ_ABI, functionName: "balanceOf", args: [a as Hex] }),
  ]);
  return { gasWei, usdcUnits: usdcUnits as bigint };
}

/** Circle's Fast Transfer fee row (finality 1000): the forwarding fee (med)
 *  and the protocol fee rate. REFUSED when the endpoint or that row cannot be
 *  read: there is no flat fallback, a guessed maxFee can strand the burn. */
export async function fetchForwardFee(fetchImpl: typeof fetch = fetch): Promise<ForwardFeeQuote> {
  const route = cctpRoute();
  let rows: unknown;
  try {
    const res = await fetchImpl(route.feeApi, { cache: "no-store" });
    if (!res.ok) return refuse("the fee could not be read.");
    rows = await res.json();
  } catch {
    return refuse("the fee could not be read.");
  }
  type Row = { finalityThreshold?: unknown; minimumFee?: unknown; forwardFee?: { med?: unknown } } | null;
  const row = Array.isArray(rows)
    ? (rows as Row[]).find((r) => !!r && r.finalityThreshold === MIN_FINALITY_THRESHOLD)
    : undefined;
  const med = row?.forwardFee?.med;
  const bps = row?.minimumFee;
  if (typeof med !== "number" || !Number.isSafeInteger(med) || med < 0) return refuse("the fee could not be read.");
  if (typeof bps !== "number" || !Number.isFinite(bps) || bps < 0) return refuse("the fee could not be read.");
  if (bps > MAX_PROTOCOL_FEE_BPS) return refuse("the fee is above its ceiling.");
  // Thousandths of a bp, rounded UP (the epsilon absorbs float noise such as
  // 1.3 x 1000 = 1300.0000000000002).
  const quote: ForwardFeeQuote = { forwardUnits: BigInt(med), protocolMilliBps: BigInt(Math.ceil(bps * 1000 - 1e-6)) };
  if (quote.forwardUnits > MAX_FORWARD_FEE_UNITS) return refuse("the fee is above its ceiling.");
  return quote;
}

/** The one line shown when an integrity check (route, call, typed data,
 *  signature) refuses a deposit or withdraw: its detail stays out of the UI. */
export const FUNDS_SAFETY_REFUSAL = "A safety check stopped this, so nothing was sent.";
const USER_REFUSAL = /\b(fee|amount|deposit|withdrawable|withdrawn|smallest|dollar)\b/i;
const INTEGRITY_WORDS =
  /usdc|token|hyperevm|hyperliquid|decimals|mintrecipient|destinationcaller|domain|chainid|extension|forwarder|hook|asset|pinned|signature|nonce|typed|authoris|agent|builder|route/i;

/** A deposit or withdraw refusal's detail (after "Refused ...: ") as the
 *  sheet may show it: the user-meaningful ones (floor, fee, amount, balance,
 *  receipt) as written and capitalised, every integrity refusal as
 *  FUNDS_SAFETY_REFUSAL, so no token or venue wording reaches the UI. */
export function fundsRefusalText(detail: string): string {
  const d = String(detail ?? "").trim();
  if (!d || !USER_REFUSAL.test(d) || INTEGRITY_WORDS.test(d)) return FUNDS_SAFETY_REFUSAL;
  return d.charAt(0).toUpperCase() + d.slice(1);
}

/** What is missing for a deposit of `units`, worded for the sheet, or null.
 *  No token names: dollars and test gas. */
export function depositBlocker(
  units: bigint | null,
  fee: ForwardFeeQuote,
  r: DepositReadiness | null,
  sponsored: boolean = DEPOSIT_SPONSORED
): string | null {
  const route = cctpRoute();
  if (!r) return null;
  const noGas = !sponsored && r.gasWei === 0n;
  const noDollars = r.usdcUnits === 0n;
  if (noDollars && noGas) return `Your wallet has no test dollars and no test gas on ${route.chainName}.`;
  if (noDollars) return `Your wallet has no test dollars on ${route.chainName}.`;
  if (noGas) return `Your wallet has no test gas on ${route.chainName}.`;
  if (units === null) return null;
  const min = minDepositUnits(fee);
  if (units < min) return `The smallest deposit is $${centsUpUsd(min)}.`;
  if (units > r.usdcUnits) return `Your wallet has $${unitsToUsd(r.usdcUnits)} on ${route.chainName}.`;
  return null;
}
