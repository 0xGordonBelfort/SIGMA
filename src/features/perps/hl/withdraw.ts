// Sigma Perps — a tester's WITHDRAW from their own test-network account.
//
// Pure and isomorphic, like approvals.ts, and deliberately a SEPARATE file
// with its own builder, its own assert and its own Privy bridge function
// (PrivySdkHost `signHyperliquidTestnetWithdraw`): the approvals bridge
// refuses this primary type and this bridge refuses every other one. A
// withdraw moves money, so it is narrower than an approval:
//
//   - destination: ALWAYS the signing embedded wallet, lowercased. The caller
//     never supplies it; a request that carries one is refused, and typed
//     data naming any other address is refused;
//   - domain: "HyperliquidSignTransaction" / "1" / zero verifyingContract /
//     chainId = PERPS_SIGNATURE_CHAIN_ID (the same one constant);
//   - primaryType "HyperliquidTransaction:Withdraw" with the SDK's exact
//     field list (@nktkas/hyperliquid 0.32.2 Withdraw3Types): destination is
//     a STRING and the nonce field is `time`. UsdSend has the identical shape
//     under another name, so the primary type is whitelisted exactly;
//   - hyperliquidChain "Testnet";
//   - amount: a canonical decimal string (no exponent, no sign, no leading or
//     trailing zeros, at most 6 decimals), above the venue's $1 withdraw fee
//     and at or under the account's `withdrawable`, which the bridge re-reads
//     from the test network just before it asks the wallet to sign;
//   - the posted nonce === action.time (testnetClients.postTestnetWithdraw).
import { recoverTypedDataAddress } from "viem";
import { HL_ENDPOINTS, PERPS_NETWORK, PERPS_SIGNATURE_CHAIN_ID } from "../config";
import { DOMAIN_TYPES, SIG_CHAIN, ZERO, exactKeys, nextApprovalNonce, sameFields } from "./approvals";

/** The venue's flat withdraw fee, in USD (exchange-endpoint docs, 2026-11). */
export const WITHDRAW_FEE_USD = 1;
const DAY = 86_400_000;
const ADDRESS = /^0x[0-9a-f]{40}$/;
/** Plain decimal dollars: no sign, no exponent, no leading zeros, no trailing
 *  fractional zeros, at most 6 decimals. */
const CANONICAL = /^(0|[1-9][0-9]*)(\.[0-9]{0,5}[1-9])?$/;

export const WITHDRAW_PRIMARY = "HyperliquidTransaction:Withdraw" as const;
/** Withdraw3Types, field for field. */
export const WITHDRAW_FIELDS = [
  { name: "hyperliquidChain", type: "string" },
  { name: "destination", type: "string" },
  { name: "amount", type: "string" },
  { name: "time", type: "uint64" },
] as const;

/** What a caller may ask for: an amount, nothing else. */
export interface TestnetWithdrawRequest {
  amount: string;
}

export interface WithdrawAction {
  type: "withdraw3";
  signatureChainId: typeof PERPS_SIGNATURE_CHAIN_ID;
  hyperliquidChain: "Testnet";
  destination: `0x${string}`;
  amount: string;
  time: number;
}

export interface TestnetWithdrawTypedData {
  domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: typeof WITHDRAW_PRIMARY;
  message: Record<string, string | number>;
}

export interface SignedTestnetWithdraw {
  action: WithdrawAction;
  signature: { r: `0x${string}`; s: `0x${string}`; v: number };
  nonce: number;
}

const refuse = (why: string): never => {
  throw new Error(`Refused to sign: ${why}`);
};

/** Dollars as integer micro-dollars, or null when not a plain decimal. Digits
 *  past the sixth decimal are dropped (used only on the venue's own figure,
 *  which is the ceiling: truncating it can only lower it). */
function toMicros(s: string): bigint | null {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(s);
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").slice(0, 6).padEnd(6, "0"));
}

/** A dollar figure as the canonical string this file signs, or null. Accepts
 *  what a person types ("2", "2.50", "002.5") and normalises it ("2.5"). */
export function canonicalUsd(input: string): string | null {
  const t = input.trim();
  if (!/^[0-9]+(\.[0-9]{0,6})?$/.test(t) && !/^\.[0-9]{1,6}$/.test(t)) return null;
  const micros = toMicros(t.startsWith(".") ? `0${t}` : t.replace(/\.$/, ""));
  if (micros === null) return null;
  const whole = micros / 1_000_000n;
  const frac = (micros % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

/** The venue's `withdrawable` as micro-dollars, or a refusal. */
function withdrawableMicros(withdrawable: string): bigint {
  if (typeof withdrawable !== "string") return refuse("the withdrawable balance was not read.");
  const w = toMicros(withdrawable);
  if (w === null) return refuse("the withdrawable balance was not read.");
  return w;
}

/** Throws unless `amount` is a canonical figure above the fee and within
 *  `withdrawable` (the venue's string). */
export function assertWithdrawAmount(amount: unknown, withdrawable: string) {
  if (typeof amount !== "string" || !CANONICAL.test(amount)) refuse("the amount is not a plain dollar figure.");
  const a = toMicros(amount as string) as bigint;
  if (a <= BigInt(WITHDRAW_FEE_USD) * 1_000_000n) refuse(`the amount must be above the $${WITHDRAW_FEE_USD} fee.`);
  if (a > withdrawableMicros(withdrawable)) refuse("the amount is more than can be withdrawn.");
}

/** The account's live `withdrawable`, read from the TEST network's info
 *  endpoint (the pinned URL; a plain fetch so the wallet chunk does not carry
 *  the venue SDK). Read just before signing. */
export async function readTestnetWithdrawable(user: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (PERPS_NETWORK !== "testnet") return refuse("only the test network is allowed.");
  if (!ADDRESS.test(user)) return refuse("not a wallet address.");
  const res = await fetchImpl(`${HL_ENDPOINTS.http}/info`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "clearinghouseState", user }),
    cache: "no-store",
  });
  if (!res.ok) return refuse("the withdrawable balance was not read.");
  const body = (await res.json()) as { withdrawable?: unknown };
  if (typeof body?.withdrawable !== "string") return refuse("the withdrawable balance was not read.");
  return body.withdrawable;
}

/** The typed data for one withdraw, built here and nowhere else. `master` is
 *  the SIGNING wallet; it is also the destination. */
export function buildTestnetWithdraw(
  req: TestnetWithdrawRequest,
  master: string,
  withdrawable: string,
  time: number = nextApprovalNonce()
): { action: WithdrawAction; typedData: TestnetWithdrawTypedData } {
  if (PERPS_NETWORK !== "testnet") refuse("only the test network is allowed.");
  if (!req || typeof req !== "object" || !exactKeys(req, ["amount"])) {
    refuse("a withdraw request carries an amount and nothing else.");
  }
  const destination = String(master).toLowerCase();
  if (!ADDRESS.test(destination) || destination === ZERO) refuse("not a wallet address.");
  const amount = canonicalUsd(String(req.amount));
  if (amount === null) refuse("the amount is not a plain dollar figure.");
  const action: WithdrawAction = {
    type: "withdraw3",
    signatureChainId: PERPS_SIGNATURE_CHAIN_ID,
    hyperliquidChain: "Testnet",
    destination: destination as `0x${string}`,
    amount: amount as string,
    time,
  };
  const typedData = withdrawTypedData(action);
  assertTestnetWithdrawTypedData(typedData, { signer: destination, withdrawable, action });
  return { action, typedData };
}

/** The typed data a withdraw action is signed as. */
function withdrawTypedData(action: WithdrawAction): TestnetWithdrawTypedData {
  return {
    domain: { name: "HyperliquidSignTransaction", version: "1", chainId: SIG_CHAIN, verifyingContract: ZERO },
    types: { EIP712Domain: DOMAIN_TYPES.map((f) => ({ ...f })), [WITHDRAW_PRIMARY]: WITHDRAW_FIELDS.map((f) => ({ ...f })) },
    primaryType: WITHDRAW_PRIMARY,
    message: {
      hyperliquidChain: action.hyperliquidChain,
      destination: action.destination,
      amount: action.amount,
      time: action.time,
    },
  };
}

/** Throws unless `td` is EXACTLY a test-network withdraw this app would build:
 *  to `signer`, for a valid amount within `withdrawable`, and (when `action`
 *  is given) the action that will be posted says the same as what is signed. */
export function assertTestnetWithdrawTypedData(
  td: unknown,
  opts: { signer: string; withdrawable: string; action?: WithdrawAction; now?: number }
): asserts td is TestnetWithdrawTypedData {
  const now = opts.now ?? Date.now();
  if (PERPS_NETWORK !== "testnet") refuse("only the test network is allowed.");
  if (!td || typeof td !== "object") refuse("not typed data.");
  const t = td as Record<string, unknown>;
  if (!exactKeys(t, ["domain", "types", "primaryType", "message"])) refuse("unexpected typed-data fields.");

  const d = t.domain as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || !exactKeys(d, ["name", "version", "chainId", "verifyingContract"])) {
    refuse("unexpected domain fields.");
  }
  const dom = d as Record<string, unknown>;
  if (dom.name !== "HyperliquidSignTransaction") refuse("wrong domain name.");
  if (dom.version !== "1") refuse("wrong domain version.");
  if (dom.chainId !== SIG_CHAIN) refuse(`domain chainId must be ${PERPS_SIGNATURE_CHAIN_ID}.`);
  if (typeof dom.verifyingContract !== "string" || dom.verifyingContract.toLowerCase() !== ZERO) {
    refuse("domain verifyingContract must be zero.");
  }

  if (t.primaryType !== WITHDRAW_PRIMARY) refuse("only a withdraw can be signed here.");
  const types = t.types as Record<string, unknown> | null;
  if (!types || typeof types !== "object" || !exactKeys(types, ["EIP712Domain", WITHDRAW_PRIMARY])) {
    refuse("unexpected types.");
  }
  const ty = types as Record<string, unknown>;
  if (!sameFields(ty.EIP712Domain, DOMAIN_TYPES)) refuse("unexpected domain types.");
  if (!sameFields(ty[WITHDRAW_PRIMARY], WITHDRAW_FIELDS)) refuse("unexpected action types.");

  const m = t.message as Record<string, unknown> | null;
  if (!m || typeof m !== "object" || !exactKeys(m, WITHDRAW_FIELDS.map((f) => f.name))) {
    refuse("unexpected message fields.");
  }
  const msg = m as Record<string, unknown>;
  if (msg.hyperliquidChain !== "Testnet") refuse("hyperliquidChain must be Testnet.");
  const signer = String(opts.signer).toLowerCase();
  if (!ADDRESS.test(signer)) refuse("not a wallet address.");
  if (typeof msg.destination !== "string" || msg.destination !== signer) {
    refuse("a withdraw can only go to the wallet that signs it.");
  }
  const time = msg.time;
  if (typeof time !== "number" || !Number.isSafeInteger(time) || time < now - 2 * DAY || time > now + DAY) {
    refuse("the time is not a current time.");
  }
  assertWithdrawAmount(msg.amount, opts.withdrawable);

  if (opts.action) {
    const a = opts.action as unknown as Record<string, unknown>;
    if (a.type !== "withdraw3") refuse("the action does not match what is signed.");
    if (a.signatureChainId !== PERPS_SIGNATURE_CHAIN_ID) refuse("the action's chain does not match.");
    for (const f of WITHDRAW_FIELDS) {
      if (a[f.name] !== msg[f.name]) refuse("the action does not match what is signed.");
    }
    if (!exactKeys(a, ["type", "signatureChainId", ...WITHDRAW_FIELDS.map((f) => f.name)])) {
      refuse("the action carries fields that are not signed.");
    }
  }
}

/** Throws unless a signed withdraw is fit to post: test network, the exact
 *  action shape, and the posted nonce equal to the signed time. */
export function assertPostableWithdraw(signed: SignedTestnetWithdraw) {
  const a = signed?.action as unknown as Record<string, unknown> | undefined;
  if (!a || a.type !== "withdraw3") refuse("not a withdraw.");
  if ((a as Record<string, unknown>).hyperliquidChain !== "Testnet") refuse("hyperliquidChain must be Testnet.");
  if ((a as Record<string, unknown>).signatureChainId !== PERPS_SIGNATURE_CHAIN_ID) refuse("the action's chain does not match.");
  if (!exactKeys(a as object, ["type", "signatureChainId", ...WITHDRAW_FIELDS.map((f) => f.name)])) {
    refuse("the action carries fields that are not signed.");
  }
  if (typeof (a as Record<string, unknown>).destination !== "string" || !ADDRESS.test((a as Record<string, string>).destination)) {
    refuse("not a wallet address.");
  }
  if (signed.nonce !== (a as Record<string, unknown>).time) refuse("the nonce must equal the signed time.");
}

/** assertPostableWithdraw, then the signature must recover to the action's
 *  own destination: only the wallet a withdraw pays can have signed it. */
export async function assertSignedByDestination(signed: SignedTestnetWithdraw) {
  assertPostableWithdraw(signed);
  const { r, s, v } = signed.signature ?? ({} as SignedTestnetWithdraw["signature"]);
  if (!/^0x[0-9a-f]{64}$/i.test(String(r)) || !/^0x[0-9a-f]{64}$/i.test(String(s)) || (v !== 27 && v !== 28)) {
    refuse("the signature is malformed.");
  }
  const td = withdrawTypedData(signed.action);
  const recovered = await recoverTypedDataAddress({
    domain: td.domain,
    types: td.types,
    primaryType: td.primaryType,
    message: td.message,
    signature: `${r}${s.slice(2)}${v.toString(16)}` as `0x${string}`,
  });
  if (recovered.toLowerCase() !== signed.action.destination) refuse("the signature is not from the destination wallet.");
}
