// Sigma Perps — the ONLY place a venue client that can sign is built, and it
// can only be built for the TEST network. Isomorphic: the server's shared
// path and each tester's browser both come here.
//
// Nothing in this file takes a URL, a network or an `isTestnet` argument. The
// SDK derives the signed `hyperliquidChain` ("Testnet" / "Mainnet") and the L1
// `source` ("b" / "a") from `transport.isTestnet` ALONE, while the request
// goes to `transport.apiUrl` — so a transport could say testnet and post to
// mainnet. Both are asserted, on every client this file hands out and again
// on every exchange call (exec.ts `signer`).
//
// The mainnet info URL (config.ts HL_MAINNET_INFO_URL) is for the header
// strip's read-only figures and must never reach this file.
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";
import { HL_ENDPOINTS, PERPS_NETWORK } from "../config";
import { assertSignedByDestination, type SignedTestnetWithdraw } from "./withdraw";

/** The test network's API root. Pinned here AND equal to HL_ENDPOINTS.http;
 *  the assertion below checks both. */
export const TESTNET_API_URL = "https://api.hyperliquid-testnet.xyz";

const refuse = (why: string): never => {
  throw new Error(`Refused: ${why} Only the test network is allowed.`);
};

/** Throws unless `t` is an HTTP transport that is flagged testnet AND posts
 *  to the testnet API root. */
export function assertTestnetTransport(t: unknown): asserts t is HttpTransport {
  if (PERPS_NETWORK !== "testnet") refuse("the perps network is not testnet.");
  if (!(t instanceof HttpTransport)) refuse("not an HTTP transport.");
  const h = t as HttpTransport;
  if (h.isTestnet !== true) refuse("the transport is not flagged testnet.");
  const url = String(h.apiUrl).replace(/\/+$/, "");
  if (url !== TESTNET_API_URL || url !== HL_ENDPOINTS.http) refuse("the transport does not post to the test network.");
}

/** Throws unless the client's transport passes assertTestnetTransport. */
export function assertTestnetClient(c: ExchangeClient | InfoClient) {
  assertTestnetTransport((c as { config_?: { transport?: unknown } }).config_?.transport);
}

export function testnetTransport(): HttpTransport {
  const t = new HttpTransport({ isTestnet: true, apiUrl: TESTNET_API_URL });
  assertTestnetTransport(t);
  return t;
}

export function testnetInfo(): InfoClient {
  const c = new InfoClient({ transport: testnetTransport() });
  assertTestnetClient(c);
  return c;
}

/** An agent's client: signs L1 actions (order, cancel, updateLeverage,
 *  scheduleCancel) with the agent key, on the test network. The nonce source
 *  is the caller's: the browser passes a cross-tab one (client/nonce.ts); the
 *  server leaves it to the SDK's in-process manager, as it always has. */
export function agentExchange(
  agentKey: `0x${string}`,
  nonceManager?: (address: string) => number | Promise<number>
): ExchangeClient {
  const c = new ExchangeClient({
    transport: testnetTransport(),
    wallet: privateKeyToAccount(agentKey),
    ...(nonceManager ? { nonceManager } : {}),
  });
  assertTestnetClient(c);
  return c;
}

/** Posts an approval the tester's wallet signed (see hl/approvals.ts) to the
 *  test network's exchange endpoint, exactly as signed. Throws with the
 *  venue's words when it is not accepted. */
export async function postTestnetApproval(signed: {
  action: Record<string, unknown> & { hyperliquidChain: "Testnet" };
  signature: { r: `0x${string}`; s: `0x${string}`; v: number };
  nonce: number;
}): Promise<void> {
  if (signed.action.hyperliquidChain !== "Testnet") refuse("the approval is not for the test network.");
  const res = await testnetTransport().request<{ status?: unknown; response?: unknown }>("exchange", {
    action: signed.action,
    signature: signed.signature,
    nonce: signed.nonce,
  });
  if (res?.status !== "ok") {
    throw new Error(typeof res?.response === "string" ? res.response.slice(0, 300) : "The approval was not accepted.");
  }
}

/** Posts a withdraw the tester's wallet signed (hl/withdraw.ts) to the test
 *  network's exchange endpoint, exactly as signed, through testnetTransport()
 *  only. Refused unless it is a "Testnet" withdraw3 whose nonce is its signed
 *  time and whose signature recovers to its own destination. Throws with the
 *  venue's words when it is not accepted. */
export async function postTestnetWithdraw(signed: SignedTestnetWithdraw): Promise<void> {
  if (signed?.action?.hyperliquidChain !== "Testnet") refuse("the withdraw is not for the test network.");
  await assertSignedByDestination(signed);
  const res = await testnetTransport().request<{ status?: unknown; response?: unknown }>("exchange", {
    action: signed.action,
    signature: signed.signature,
    nonce: signed.nonce,
  });
  if (res?.status !== "ok") {
    throw new Error(typeof res?.response === "string" ? res.response.slice(0, 300) : "The withdraw was not accepted.");
  }
}
