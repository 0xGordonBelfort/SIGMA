// A trade ends as landed or not landed, whatever happens to the answers.
//
// Runs the real web3.js Connection against a server on this machine that plays
// a Solana node: it loses replies, answers with a gateway's error page, goes
// down, lags behind, drops the transaction.
//
// Run: npx tsx src/lib/solana/landSigned.check.ts

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Connection, Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { askChain, landSigned, refusedByNode, signatureOf, type Landing } from "./landSigned";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

// ── A node, and what it does with each request ──
type Reply = { result: unknown } | { error: { code: number; message: string } } | "drop" | { http: number; page: string };
interface Chain {
  height: number;
  slot: number;
  /** The transaction's status, once the node has seen it. */
  tx: { confirmationStatus: string; confirmations: number | null; err: unknown } | null;
}
let chain: Chain = { height: 100, slot: 1_000, tx: null };
let onSend: (n: number) => Reply = () => ({ result: "sig" });
/** Turns this node answers nothing but errors for. */
let down = 0;
/** The slot a lagging node reports. */
let lag = 0;
/** What the outside world does between two looks. */
let world: (look: number) => void = () => {};
let sends = 0;
let looks = 0;

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  let raw = "";
  req.on("data", (d) => (raw += String(d)));
  req.on("end", () => {
    const { id, method } = JSON.parse(raw) as { id: string; method: string };
    const answer = (r: Reply) => {
      if (r === "drop") return void req.socket.destroy();
      if ("http" in r) return void res.writeHead(r.http, { "content-type": "text/html" }).end(r.page);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, ...r }));
    };
    if (method === "sendTransaction") return answer(onSend(++sends));
    if (method === "getSignatureStatuses") {
      world(++looks);
      if (down > 0) {
        down--;
        return answer("drop");
      }
      return answer({
        result: { context: { slot: chain.slot - lag }, value: [chain.tx && { slot: chain.slot, status: { Ok: null }, ...chain.tx }] },
      });
    }
    if (method === "getEpochInfo") {
      return answer({
        result: { absoluteSlot: chain.slot, blockHeight: chain.height, epoch: 1, slotIndex: 1, slotsInEpoch: 432_000, transactionCount: 1 },
      });
    }
    answer({ error: { code: -32601, message: `unexpected ${method}` } });
  });
});

const CONFIRMED = { confirmationStatus: "confirmed", confirmations: 1, err: null };
const LAST_BLOCK = 150;
const LOST: Reply = "drop";
const refusal = (message: string): Reply => ({ error: { code: -32002, message } });

async function main() {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const connection = new Connection(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
  });
  const payer = Keypair.generate();
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer.publicKey,
      recentBlockhash: Keypair.generate().publicKey.toBase58(),
      instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: payer.publicKey, lamports: 1 })],
    }).compileToV0Message()
  );
  tx.sign([payer]);
  const raw = tx.serialize();
  const signature = signatureOf(raw);

  /** One trade, from the send to its ending, at the test's own speed. */
  async function trade(
    set: { onSend?: (n: number) => Reply; world?: (look: number) => void; down?: number; lag?: number; attempts?: number; relayed?: boolean }
  ): Promise<{ end: Landing; sends: number; looks: number }> {
    chain = { height: 100, slot: 1_000, tx: null };
    onSend = set.onSend ?? (() => ({ result: "sig" }));
    world = set.world ?? (() => {});
    down = set.down ?? 0;
    lag = set.lag ?? 0;
    sends = looks = 0;
    const end = await landSigned(connection, raw, {
      lastValidBlockHeight: LAST_BLOCK,
      attempts: set.attempts,
      relayed: set.relayed,
      sleep: () => Promise.resolve(),
    });
    return { end, sends, looks };
  }
  const landsAt = (n: number, tx: Chain["tx"] = CONFIRMED) => (look: number) => {
    if (look >= n) chain.tx = tx;
  };
  const passes = (look: number) => {
    chain.height = 100 + look * 10;
    chain.slot = 1_000 + look * 10;
  };
  const yes = (r: { end: Landing }) => r.end.landed && r.end.signature === signature && r.end.err === null;

  check("the id is read from the signed bytes", signature !== undefined && Buffer.from(tx.signatures[0]).length === 64, signature);
  check("an unsigned transaction has none", signatureOf(new VersionedTransaction(tx.message).serialize()) === undefined);

  // ── Bought ──
  let r = await trade({ world: landsAt(2) });
  check("sent and confirmed: landed", yes(r), r);
  r = await trade({ onSend: () => LOST, world: landsAt(3) });
  check("the reply to the send lost, and it landed: landed", yes(r), r);
  r = await trade({ onSend: () => ({ http: 502, page: "<html>Bad Gateway</html>" }), world: landsAt(3) });
  check("a gateway's error page instead of the reply, and it landed: landed", yes(r), r);
  r = await trade({ onSend: () => refusal("Internal error"), world: landsAt(3) });
  check("a node that could not say, and it landed: landed", yes(r), r);
  r = await trade({
    attempts: 2,
    onSend: (n) => (n === 1 ? LOST : refusal("Transaction simulation failed: This transaction has already been processed")),
    world: landsAt(1),
  });
  check("lost, then \"already been processed\": landed", yes(r), r);
  r = await trade({ relayed: true, onSend: () => refusal("Transaction simulation failed: Blockhash not found"), world: landsAt(4) });
  check("the node refused it and the relay landed it: landed", yes(r), r);
  r = await trade({ down: 7, world: landsAt(3) });
  check("the network down for seven looks: still landed", yes(r) && r.looks > 7, r);
  r = await trade({ world: (look) => (chain.tx = look < 5 ? { confirmationStatus: "processed", confirmations: 0, err: null } : CONFIRMED) });
  check("in a block, not yet confirmed: waits for the confirmation", yes(r) && r.looks >= 5, r);

  // ── Not bought ──
  const slippage = refusal("Transaction simulation failed: Error processing Instruction 2: custom program error: 0x1771");
  r = await trade({ onSend: () => slippage });
  check("the node refused it: not landed, at once", !r.end.landed && r.looks === 0 && /0x1771/.test(r.end.error?.message ?? ""), r);
  r = await trade({ onSend: () => ({ http: 429, page: "slow down" }) });
  check("turned away unread (429): not landed, at once", !r.end.landed && r.looks === 0, r);
  r = await trade({ onSend: () => LOST, world: passes });
  check("lost, and the chain went past its last block without it: not landed", !r.end.landed && chain.height > LAST_BLOCK, { r, chain });
  r = await trade({ world: passes });
  check("accepted by the node and then dropped by the network: not landed", !r.end.landed && chain.height > LAST_BLOCK, { r, chain });
  r = await trade({ world: landsAt(2, { ...CONFIRMED, err: { InstructionError: [2, { Custom: 6001 }] } } as Chain["tx"]) });
  check("landed and failed there: says what with", r.end.landed && JSON.stringify(r.end.err).includes("6001"), r);

  // ── Never too early ──
  chain = { height: LAST_BLOCK, slot: 2_000, tx: null };
  world = () => {};
  lag = 0;
  check("at its last block it can still land", (await askChain(connection, signature!, LAST_BLOCK)) === null);
  chain.height = LAST_BLOCK + 1;
  check("one block later it can be in that one", (await askChain(connection, signature!, LAST_BLOCK)) === null);
  chain.height += 32;
  chain.slot += 32;
  const gone = await askChain(connection, signature!, LAST_BLOCK);
  check("that one settled, and not there: gone", gone?.landed === false, gone);
  lag = 1;
  check("a node that has not seen it settled is not believed", (await askChain(connection, signature!, LAST_BLOCK)) === null);
  lag = 0;
  // As many blocks on, but thirty of the slots stayed empty: that block is further back.
  chain.slot += 30;
  check("nor is the one that says how far the chain is, where the two differ", (await askChain(connection, signature!, LAST_BLOCK))?.landed === false);
  check("with no last block on record it is never called gone", (await askChain(connection, signature!, Infinity)) === null);
  looks = 0;
  world = (look) => (chain.tx = look >= 2 ? CONFIRMED : null);
  const late = await askChain(connection, signature!, LAST_BLOCK);
  check("found on the second look, in the full history: landed", late?.landed === true, late);

  // ── The node's words ──
  check("refusals are read as refusals", ["Transaction simulation failed: x", "Transaction signature verification failure", "Node is unhealthy", "Transaction too large: 1281 bytes"].every(refusedByNode));
  check("anything else is not", !["Internal error", "", "fetch failed", "Transaction simulation failed: This transaction has already been processed"].some(refusedByNode));

  server.closeAllConnections();
  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
