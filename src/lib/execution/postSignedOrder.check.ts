// A signed stock order whose answer got lost is asked about until it is known.
//
// Plays /api/intents/[id]/submit as the server words it (its own error codes),
// with replies that get lost on the way.
//
// Run: npx tsx src/lib/execution/postSignedOrder.check.ts

import { NotBroadcast, postSigned } from "./postSignedOrder";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

type Reply = "lost" | { status: number; body: unknown };
const no = (status: number, error: string, detail = ""): Reply => ({ status, body: { error, detail } });
const node = (said: string) => no(502, "BROADCAST_REJECTED", said);
const sent: Reply = { status: 200, body: { txId: "chain-sig" } };

const SIGNATURE = "own-sig";
const now = { ms: 0 };
Date.now = () => now.ms;

async function send(replies: Reply[], record: Reply = { status: 200, body: { txId: SIGNATURE } }) {
  now.ms = 1_000_000;
  const bodies: string[] = [];
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body);
    const reply = init.body.includes("solanaSignature") ? record : (replies[Math.min(bodies.length, replies.length) - 1] as Reply);
    if (reply === "lost") throw new TypeError("Load failed");
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status });
  }) as unknown as typeof fetch;
  let txId: string | null = null;
  let error: Error | null = null;
  try {
    txId = await postSigned("order", "0xab", SIGNATURE, async (ms) => void (now.ms += ms));
  } catch (e) {
    error = e as Error;
  }
  return { txId, error: error?.message ?? null, nowhere: error instanceof NotBroadcast, tries: bodies.length, bodies, tookMs: now.ms - 1_000_000 };
}

async function main() {
  let r = await send([sent]);
  check("answered: its transaction, in one try", r.txId === "chain-sig" && r.tries === 1, r);
  r = await send(["lost", "lost", sent]);
  check("lost twice, then answered: its transaction", r.txId === "chain-sig" && r.tries === 3, r);
  check("the same signed bytes each time", new Set(r.bodies).size === 1, r.bodies);
  r = await send([{ status: 504, body: "<html>Gateway Timeout</html>" }, sent]);
  check("a gateway's error page is asked again", r.txId === "chain-sig" && r.tries === 2, r);

  // ── Nowhere: said at once, and only when it is certain ──
  r = await send([node("Error: failed to send transaction: Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.")]);
  check("the node refused it: nowhere, in one try", r.nowhere && r.tries === 1, r);
  r = await send([no(409, "QUOTE_EXPIRED")]);
  check("the price had expired: nowhere", r.nowhere && r.tries === 1, r);
  r = await send(["lost", no(409, "QUOTE_EXPIRED")]);
  check("lost, then expired: the lost one may be out, so not called nowhere", !r.nowhere && r.error === "QUOTE_EXPIRED", r);
  r = await send([node("TypeError: fetch failed"), node("Error: Transaction simulation failed: Blockhash not found")]);
  check("the server lost the node, then the node refused a copy: not called nowhere", !r.nowhere && r.tries === 2, r);

  // Jupiter pays for some orders, and lands them itself.
  const turnedAway = no(502, "RAIL_REFUSED", "HTTP 200, -1: Order not found, it might have expired");
  r = await send([turnedAway]);
  check("Jupiter turned it away: nowhere, in one try", r.nowhere && r.tries === 1, r);
  r = await send([node("The order was handed on and no answer came back."), turnedAway]);
  check("handed to Jupiter without an answer, then turned away: not called nowhere", !r.nowhere && r.error === "RAIL_REFUSED" && r.tries === 2, r);
  r = await send([node("The order was handed on and no answer came back."), sent]);
  check("handed to Jupiter without an answer: asked again", r.txId === "chain-sig" && r.tries === 2, r);

  // ── An earlier try got through ──
  r = await send(["lost", no(409, "WRONG_STATE")]);
  check("lost, then \"already submitted\": over to the order's own status", !r.nowhere && r.error === "WRONG_STATE", r);
  r = await send([node("TypeError: fetch failed"), node("Transaction simulation failed: This transaction has already been processed")]);
  check("already on chain: named to the server and returned", r.txId === SIGNATURE && r.bodies.at(-1) === JSON.stringify({ solanaSignature: SIGNATURE }), r);
  r = await send([node("This transaction has already been processed")], no(409, "WRONG_STATE"));
  check("already on chain and already on the order: over to its status", r.error === "WRONG_STATE" && !r.nowhere, r);

  // ── No connection at all ──
  r = await send(["lost"]);
  check("no answer for three minutes: stops asking, and promises nothing", r.error === "NO_ANSWER" && !r.nowhere && r.tookMs > 180_000 && r.tookMs < 190_000, r.tookMs);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
