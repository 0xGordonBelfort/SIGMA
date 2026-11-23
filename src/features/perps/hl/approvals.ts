// Sigma Perps — the ONLY two things a tester's own wallet is ever asked to
// sign for perps: approveBuilderFee and approveAgent, on the TEST network.
//
// Pure and isomorphic. The Privy bridge (src/lib/privy/PrivySdkHost.tsx
// `signHyperliquidTestnetApproval`) is the one caller that signs: it hands
// this file a narrow request, gets back typed data THIS file built, asserts it
// again with assertTestnetApprovalTypedData, has the embedded wallet sign it,
// and checks the signature recovers to that wallet. Nothing else in the app
// can get typed data signed by the user's wallet — that key also holds real
// assets on Base, Ethereum, BNB and Robinhood, so a generic signer would let
// any script on the page sign a permit, or a MAINNET approval, silently.
//
// What is pinned, and refused when it differs:
//   - domain: name "HyperliquidSignTransaction", version "1", zero
//     verifyingContract, chainId = PERPS_SIGNATURE_CHAIN_ID (one constant);
//   - primaryType: ApproveAgent or ApproveBuilderFee, with the venue's exact
//     field lists and nothing else in `types`;
//   - hyperliquidChain: "Testnet";
//   - approveBuilderFee: builder === the configured BUILDER_ADDRESS, and a
//     maxFeeRate at or under the configured ceiling (and the venue's 0.1%);
//   - approveAgent: a fixed "sigma-N" slot name with a valid_until no more
//     than 180 days out, and a real, non-zero agent address;
//   - the nonce: a millisecond time inside the venue's window.
import { recoverTypedDataAddress } from "viem";
import {
  BUILDER_ADDRESS,
  BUILDER_MAX_APPROVED_TENTHS_BP,
  HL_PERPS_BUILDER_FEE_CAP_TENTHS_BP,
  PERPS_AGENT_SLOTS,
  PERPS_SIGNATURE_CHAIN_ID,
  tenthsBpToPercent,
} from "../config";

export type AgentSlot = (typeof PERPS_AGENT_SLOTS)[number];

/** What a caller may ask for. The builder approval takes NOTHING from the
 *  caller: the builder and the rate come from config. */
export type TestnetApprovalRequest =
  | { kind: "approveAgent"; agentAddress: `0x${string}`; slot: AgentSlot; validUntil: number }
  | { kind: "approveBuilderFee" };

export type ApprovalAction =
  | {
      type: "approveAgent";
      signatureChainId: typeof PERPS_SIGNATURE_CHAIN_ID;
      hyperliquidChain: "Testnet";
      agentAddress: `0x${string}`;
      agentName: string;
      nonce: number;
    }
  | {
      type: "approveBuilderFee";
      signatureChainId: typeof PERPS_SIGNATURE_CHAIN_ID;
      hyperliquidChain: "Testnet";
      maxFeeRate: string;
      builder: `0x${string}`;
      nonce: number;
    };

export interface SignedTestnetApproval {
  action: ApprovalAction;
  signature: { r: `0x${string}`; s: `0x${string}`; v: number };
  nonce: number;
}

export const ZERO = "0x0000000000000000000000000000000000000000";
export const DOMAIN_TYPES = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];
/** The venue's field lists, as the SDK has them (ApproveAgentTypes /
 *  ApproveBuilderFeeTypes in @nktkas/hyperliquid 0.32.2). */
const PRIMARY = {
  "HyperliquidTransaction:ApproveAgent": [
    { name: "hyperliquidChain", type: "string" },
    { name: "agentAddress", type: "address" },
    { name: "agentName", type: "string" },
    { name: "nonce", type: "uint64" },
  ],
  "HyperliquidTransaction:ApproveBuilderFee": [
    { name: "hyperliquidChain", type: "string" },
    { name: "maxFeeRate", type: "string" },
    { name: "builder", type: "address" },
    { name: "nonce", type: "uint64" },
  ],
} as const;
type PrimaryType = keyof typeof PRIMARY;

const DAY = 86_400_000;
/** The venue's own ceiling on an agent's valid_until. */
const MAX_AGENT_DAYS = 180;
export const SIG_CHAIN = Number.parseInt(PERPS_SIGNATURE_CHAIN_ID, 16);
const ADDRESS = /^0x[0-9a-f]{40}$/;

const refuse = (why: string): never => {
  throw new Error(`Refused to sign: ${why}`);
};

let lastNonce = 0;
/** A millisecond nonce, strictly rising within this page. */
export function nextApprovalNonce(now = Date.now()) {
  lastNonce = Math.max(now, lastNonce + 1);
  return lastNonce;
}

export const agentName = (slot: AgentSlot, validUntil: number) => `${slot} valid_until ${validUntil}`;

/** The fee ceiling the tester approves, as the venue's percent string. */
export const approvedFeeRate = () => tenthsBpToPercent(BUILDER_MAX_APPROVED_TENTHS_BP);

function percentToTenthsBp(rate: unknown): number {
  if (typeof rate !== "string") return refuse("the fee rate is not a percent.");
  const m = /^([0-9]+(?:\.[0-9]+)?)%$/.exec(rate);
  if (!m) return refuse("the fee rate is not a percent.");
  // 1% = 1000 tenths of a basis point.
  return Math.round(Number(m[1]) * 1000);
}

/** The typed data for one request, built here and nowhere else. */
export function buildTestnetApproval(
  req: TestnetApprovalRequest,
  nonce: number = nextApprovalNonce()
): { action: ApprovalAction; typedData: TestnetApprovalTypedData } {
  let action: ApprovalAction;
  if (req.kind === "approveBuilderFee") {
    if (!BUILDER_ADDRESS) refuse("no builder is configured.");
    action = {
      type: "approveBuilderFee",
      signatureChainId: PERPS_SIGNATURE_CHAIN_ID,
      hyperliquidChain: "Testnet",
      maxFeeRate: approvedFeeRate(),
      builder: BUILDER_ADDRESS as `0x${string}`,
      nonce,
    };
  } else if (req.kind === "approveAgent") {
    action = {
      type: "approveAgent",
      signatureChainId: PERPS_SIGNATURE_CHAIN_ID,
      hyperliquidChain: "Testnet",
      agentAddress: String(req.agentAddress).toLowerCase() as `0x${string}`,
      agentName: agentName(req.slot, req.validUntil),
      nonce,
    };
  } else {
    return refuse("only an agent or builder-fee approval can be signed.");
  }
  const typedData = typedDataFor(action);
  assertTestnetApprovalTypedData(typedData, action);
  return { action, typedData };
}

export interface TestnetApprovalTypedData {
  domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: PrimaryType;
  message: Record<string, string | number>;
}

function typedDataFor(action: ApprovalAction): TestnetApprovalTypedData {
  const primaryType: PrimaryType =
    action.type === "approveAgent" ? "HyperliquidTransaction:ApproveAgent" : "HyperliquidTransaction:ApproveBuilderFee";
  const fields = PRIMARY[primaryType];
  const message = Object.fromEntries(
    fields.map((f) => [f.name, (action as unknown as Record<string, string | number>)[f.name]])
  );
  return {
    domain: { name: "HyperliquidSignTransaction", version: "1", chainId: SIG_CHAIN, verifyingContract: ZERO },
    types: { EIP712Domain: DOMAIN_TYPES.map((f) => ({ ...f })), [primaryType]: fields.map((f) => ({ ...f })) },
    primaryType,
    message,
  };
}

export const sameFields = (got: unknown, want: readonly { name: string; type: string }[]) =>
  Array.isArray(got) &&
  got.length === want.length &&
  got.every(
    (f, i) =>
      f &&
      typeof f === "object" &&
      Object.keys(f).length === 2 &&
      (f as { name?: unknown }).name === want[i].name &&
      (f as { type?: unknown }).type === want[i].type
  );

export const exactKeys = (o: object, keys: string[]) => {
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
};

/** Throws unless `td` is EXACTLY a test-network approveAgent or
 *  approveBuilderFee this app would build, and (when `action` is given) the
 *  action that will be posted says the same thing as what is signed. */
export function assertTestnetApprovalTypedData(
  td: unknown,
  action?: ApprovalAction,
  now: number = Date.now()
): asserts td is TestnetApprovalTypedData {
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

  const primaryType = t.primaryType;
  if (primaryType !== "HyperliquidTransaction:ApproveAgent" && primaryType !== "HyperliquidTransaction:ApproveBuilderFee") {
    refuse("only an agent or builder-fee approval can be signed.");
  }
  const pt = primaryType as PrimaryType;
  const types = t.types as Record<string, unknown> | null;
  if (!types || typeof types !== "object" || !exactKeys(types, ["EIP712Domain", pt])) refuse("unexpected types.");
  const ty = types as Record<string, unknown>;
  if (!sameFields(ty.EIP712Domain, DOMAIN_TYPES)) refuse("unexpected domain types.");
  if (!sameFields(ty[pt], PRIMARY[pt])) refuse("unexpected action types.");

  const m = t.message as Record<string, unknown> | null;
  if (!m || typeof m !== "object" || !exactKeys(m, PRIMARY[pt].map((f) => f.name))) refuse("unexpected message fields.");
  const msg = m as Record<string, unknown>;
  if (msg.hyperliquidChain !== "Testnet") refuse("hyperliquidChain must be Testnet.");
  const nonce = msg.nonce;
  if (typeof nonce !== "number" || !Number.isSafeInteger(nonce) || nonce < now - 2 * DAY || nonce > now + DAY) {
    refuse("the nonce is not a current time.");
  }

  if (pt === "HyperliquidTransaction:ApproveBuilderFee") {
    if (!BUILDER_ADDRESS) refuse("no builder is configured.");
    if (typeof msg.builder !== "string" || msg.builder.toLowerCase() !== BUILDER_ADDRESS) {
      refuse("the builder is not Sigma's.");
    }
    const tenths = percentToTenthsBp(msg.maxFeeRate);
    if (!(tenths > 0) || tenths > BUILDER_MAX_APPROVED_TENTHS_BP || tenths > HL_PERPS_BUILDER_FEE_CAP_TENTHS_BP) {
      refuse("the fee rate is above the configured ceiling.");
    }
  } else {
    if (typeof msg.agentAddress !== "string" || !ADDRESS.test(msg.agentAddress) || msg.agentAddress === ZERO) {
      refuse("the agent address is not valid.");
    }
    const name = typeof msg.agentName === "string" ? /^(sigma-[1-3]) valid_until ([0-9]{13})$/.exec(msg.agentName) : null;
    if (!name || !(PERPS_AGENT_SLOTS as readonly string[]).includes(name[1])) refuse("the agent name is not a Sigma slot.");
    const until = Number((name as RegExpExecArray)[2]);
    if (!(until > now) || until > now + MAX_AGENT_DAYS * DAY) refuse("the agent expiry is out of range.");
  }

  if (action) {
    const wantType = pt === "HyperliquidTransaction:ApproveAgent" ? "approveAgent" : "approveBuilderFee";
    if (action.type !== wantType) refuse("the action does not match what is signed.");
    if (action.signatureChainId !== PERPS_SIGNATURE_CHAIN_ID) refuse("the action's chain does not match.");
    for (const f of PRIMARY[pt]) {
      if ((action as unknown as Record<string, unknown>)[f.name] !== msg[f.name]) {
        refuse("the action does not match what is signed.");
      }
    }
    const extra = Object.keys(action).filter(
      (k) => k !== "type" && k !== "signatureChainId" && !PRIMARY[pt].some((f) => f.name === k)
    );
    if (extra.length) refuse("the action carries fields that are not signed.");
  }
}

/** Splits a 65-byte signature and checks it recovers to `signer` — so only a
 *  plain key (the embedded EOA, never a smart wallet) can pass. */
export async function checkedSignature(
  typedData: Pick<TestnetApprovalTypedData, "domain" | "types"> & { primaryType: string; message: object },
  signature: string,
  signer: string
): Promise<SignedTestnetApproval["signature"]> {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) refuse("the wallet returned a malformed signature.");
  const recovered = await recoverTypedDataAddress({
    domain: typedData.domain,
    types: typedData.types,
    primaryType: typedData.primaryType,
    message: typedData.message as Record<string, unknown>,
    signature: signature as `0x${string}`,
  });
  if (recovered.toLowerCase() !== signer.toLowerCase()) refuse("the signature is not from this wallet.");
  let v = Number.parseInt(signature.slice(130, 132), 16);
  if (v === 0 || v === 1) v += 27;
  if (v !== 27 && v !== 28) refuse("the wallet returned a malformed signature.");
  return { r: `0x${signature.slice(2, 66)}`, s: `0x${signature.slice(66, 130)}`, v };
}
