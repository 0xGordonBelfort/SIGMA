// Dollars between the person's own perps account and a model's: in by a slide on its card, and
// back the same way. What a wallet signs for it is built here and nowhere else, and is held
// against its exact shape before it is signed and again before it is posted.
//
// It is narrower than what the exchange would take, which is any address at all:
//   · both ends are wallets of the one person, and one of the two is their own. The bridge looks
//     them up in their sign-in by itself (PrivySdkHost, signModelMove) and takes no address but
//     the model's, which has to be among them;
//   · no more than what the sending account has free, read again just before it is signed;
//   · the test network, the primary type of a transfer, and nothing else.
//
// Pure, and made like features/perps/hl/withdraw.ts, whose bridge refuses this primary type as
// this one refuses that.

import { PERPS_NETWORK, PERPS_SIGNATURE_CHAIN_ID } from "@/features/perps/config";
import { checkedSignature, DOMAIN_TYPES, exactKeys, nextApprovalNonce, sameFields, SIG_CHAIN, ZERO } from "@/features/perps/hl/approvals";
import { canonicalUsd, readTestnetWithdrawable } from "@/features/perps/hl/withdraw";
import { ADDRESS } from "./types";

type Hex = `0x${string}`;
const DAY = 86_400_000;
const PRIMARY = "HyperliquidTransaction:UsdSend" as const;
/** UsdSendTypes of the exchange's kit (@nktkas/hyperliquid 0.32.2), field for field. */
const FIELDS = [
  { name: "hyperliquidChain", type: "string" },
  { name: "destination", type: "string" },
  { name: "amount", type: "string" },
  { name: "time", type: "uint64" },
] as const;

/** "in": to the model's account. "out": back to the person's own. */
export type MoveWay = "in" | "out";
/** One that is asked for. `amount`: in plain dollars, "50" or "12.5". Null: all that is free. */
export type Move = { way: MoveWay; account: string; amount: string | null };
/** What signs it: the two wallets are looked up there (PrivyAppProvider, modelWallets.move). */
export type SignMove = (o: Move) => Promise<SignedMove>;

export interface MoveAction {
  type: "usdSend";
  signatureChainId: typeof PERPS_SIGNATURE_CHAIN_ID;
  hyperliquidChain: "Testnet";
  destination: Hex;
  amount: string;
  time: number;
}
export interface MoveTypedData {
  domain: { name: string; version: string; chainId: number; verifyingContract: Hex };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: typeof PRIMARY;
  message: Record<string, string | number>;
}
export interface SignedMove {
  /** The account it comes from, which is the one that signed it. */
  from: Hex;
  action: MoveAction;
  signature: { r: Hex; s: Hex; v: number };
  nonce: number;
}

const refuse = (why: string): never => {
  throw new Error(`Refused to sign: ${why}`);
};

/** Plain decimal dollars in millionths. What is past the sixth place is dropped. */
function micros(s: unknown): bigint {
  const m = typeof s === "string" ? /^([0-9]+)(?:\.([0-9]+))?$/.exec(s) : null;
  return m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").slice(0, 6).padEnd(6, "0")) : refuse("not a plain dollar figure.");
}
const figure = (n: bigint): string => canonicalUsd(`${n / 1_000_000n}.${(n % 1_000_000n).toString().padStart(6, "0")}`) as string;

interface Ends {
  from: string;
  to: string;
  /** What `from` has free, as the exchange said a moment ago. */
  withdrawable: string;
}

/** What a transfer is signed as. */
const typedDataOf = ({ hyperliquidChain, destination, amount, time }: MoveAction): MoveTypedData => ({
  domain: { name: "HyperliquidSignTransaction", version: "1", chainId: SIG_CHAIN, verifyingContract: ZERO },
  types: { EIP712Domain: DOMAIN_TYPES.map((f) => ({ ...f })), [PRIMARY]: FIELDS.map((f) => ({ ...f })) },
  primaryType: PRIMARY,
  message: { hyperliquidChain, destination, amount, time },
});

/** One transfer. `amount`: as it was typed, or null for all that is free. */
export function buildMove({ from, to, withdrawable, amount }: Ends & { amount: string | null }, time: number = nextApprovalNonce()): { action: MoveAction; typedData: MoveTypedData } {
  const action: MoveAction = {
    type: "usdSend",
    signatureChainId: PERPS_SIGNATURE_CHAIN_ID,
    hyperliquidChain: "Testnet",
    destination: to.toLowerCase() as Hex,
    amount: amount === null ? figure(micros(withdrawable)) : (canonicalUsd(amount) ?? refuse("the amount is not a plain dollar figure.")),
    time,
  };
  const typedData = typedDataOf(action);
  assertMove(typedData, action, { from, to, withdrawable });
  return { action, typedData };
}

/** Throws unless this is exactly a transfer as this file builds one, between these two, and what
 *  will be posted says the same as what is signed. */
export function assertMove(td: unknown, action: MoveAction, { from, to, withdrawable }: Ends, now = Date.now()): asserts td is MoveTypedData {
  if (PERPS_NETWORK !== "testnet") refuse("only the test network is allowed.");
  const [a, b] = [from.toLowerCase(), to.toLowerCase()];
  if (!ADDRESS.test(a) || !ADDRESS.test(b) || a === ZERO || b === ZERO || a === b) refuse("these are not two wallets.");

  const t = td as Partial<MoveTypedData> | null;
  if (!t || typeof t !== "object" || !exactKeys(t, ["domain", "types", "primaryType", "message"])) return refuse("unexpected typed-data fields.");
  const d = t.domain;
  if (!d || !exactKeys(d, ["name", "version", "chainId", "verifyingContract"])) return refuse("unexpected domain fields.");
  if (d.name !== "HyperliquidSignTransaction" || d.version !== "1" || d.chainId !== SIG_CHAIN || d.verifyingContract !== ZERO) refuse("wrong domain.");
  if (t.primaryType !== PRIMARY) refuse("only a transfer can be signed here.");
  if (!t.types || !exactKeys(t.types, ["EIP712Domain", PRIMARY]) || !sameFields(t.types.EIP712Domain, DOMAIN_TYPES) || !sameFields(t.types[PRIMARY], FIELDS)) refuse("unexpected types.");

  const m = t.message;
  if (!m || !exactKeys(m, FIELDS.map((f) => f.name))) return refuse("unexpected message fields.");
  if (m.hyperliquidChain !== "Testnet") refuse("hyperliquidChain must be Testnet.");
  if (m.destination !== b) refuse("it goes to another wallet.");
  const time = m.time;
  if (typeof time !== "number" || !Number.isSafeInteger(time) || time < now - 2 * DAY || time > now + DAY) refuse("the time is not a current time.");
  if (typeof m.amount !== "string" || canonicalUsd(m.amount) !== m.amount || micros(m.amount) <= 0n) refuse("the amount is not a plain dollar figure.");
  if (micros(m.amount) > micros(withdrawable)) refuse("it is more than is free.");

  const posted = action as unknown as Record<string, unknown>;
  if (!exactKeys(posted, ["type", "signatureChainId", ...FIELDS.map((f) => f.name)]) || posted.type !== "usdSend" || posted.signatureChainId !== PERPS_SIGNATURE_CHAIN_ID) refuse("the action does not match what is signed.");
  for (const f of FIELDS) if (posted[f.name] !== m[f.name]) refuse("the action does not match what is signed.");
}

/** One transfer, signed. `sign`: the wallet `from`, which is asked for nothing but this. */
export async function signMove(o: { from: string; to: string; amount: string | null }, sign: (typedData: MoveTypedData) => Promise<string>): Promise<SignedMove> {
  const from = o.from.toLowerCase() as Hex;
  const { action, typedData } = buildMove({ ...o, withdrawable: await readTestnetWithdrawable(from) });
  return { from, action, signature: await checkedSignature(typedData, await sign(typedData), from), nonce: action.time };
}

/** Throws unless a signed transfer is fit to be posted: of the shape above, and by the account it
 *  comes from. */
export async function assertPostable({ from, action, signature: { r, s, v }, nonce }: SignedMove): Promise<void> {
  const typedData = typedDataOf(action);
  assertMove(typedData, action, { from, to: action.destination, withdrawable: action.amount });
  if (nonce !== action.time) refuse("the number must be the time that is signed.");
  await checkedSignature(typedData, `${r}${s.slice(2)}${v.toString(16)}`, from);
}
