// Which failed sends are a no, and which are only a lost answer.
//
// The errors are viem's own, from a server on this machine that answers a
// broadcast the ways a node, a gateway and a dropped connection do. Privy's are
// its library's sentences (react-auth 3.25.0; evmSendWatch.check.ts holds the
// version). What becomes of a lost answer is proven on a copy of the chain:
// scripts/evm/trade-fork-proof.ts, "a send whose answer gets lost".
//
// Run: npx tsx src/lib/evm/decodeSendError.check.ts

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createPublicClient, http } from "viem";
import { NoAnswer, decodeSendError, decodeTradeError, type SendFacts } from "./evmTradeCore";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${got instanceof Error ? `${got.name} ${got.message}` : JSON.stringify(got)}`}`);
}

type Answer = (id: number, req: IncomingMessage, res: ServerResponse) => void;
let answer: Answer = (_id, _req, res) => res.end();
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += String(d)));
  req.on("end", () => answer((JSON.parse(raw) as { id: number }).id, req, res));
});
const page = (status: number, body: string): Answer => (_id, _req, res) => void res.writeHead(status, { "content-type": "text/html" }).end(body);
const node = (code: number, message: string): Answer => (id, _req, res) =>
  void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));

async function main() {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const client = createPublicClient({
    transport: http(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { retryCount: 0, timeout: 300 }),
  });
  const send = async (a: Answer): Promise<unknown> => {
    answer = a;
    return client.request({ method: "eth_sendRawTransaction" as never, params: ["0x02"] as never }).then(
      () => null,
      (e: unknown) => e
    );
  };

  const lost: [string, Answer][] = [
    ["the connection dropped after the node had it", (_id, req) => void req.socket.destroy()],
    ["502 from the gateway", page(502, "<html>502 Bad Gateway</html>")],
    ["503 from the gateway", page(503, "Service Unavailable")],
    ["504 from the gateway", page(504, "upstream request timeout")],
    ["no answer in time", () => {}],
    ["\"already known\"", node(-32000, "already known")],
    ["\"nonce too low\": an earlier copy landed", node(-32000, "nonce too low: next nonce 8, tx nonce 7")],
    ["\"replacement transaction underpriced\"", node(-32000, "replacement transaction underpriced")],
    ["an error that says nothing of the send", node(-32603, "Internal error")],
  ];
  for (const [what, a] of lost) {
    const e = await send(a);
    // One plain send, and the same one behind Privy's screen, confirmed once.
    const plain = decodeSendError(e);
    const screen = decodeSendError(e, { failed: 1 });
    check(`a lost answer: ${what}`, plain instanceof NoAnswer && screen instanceof NoAnswer, [plain, screen]);
  }

  const refused: [string, Answer, RegExp][] = [
    ["the price moved past the limit", node(3, "execution reverted: SlippageExceeded"), /./],
    ["not enough ETH", node(-32000, "insufficient funds for gas * price + value"), /ETH/i],
    ["the fee cap is under the block's", node(-32000, "max fee per gas less than block base fee"), /./],
    ["too many requests", page(429, "slow down"), /./],
    ["forbidden", page(403, "forbidden"), /./],
  ];
  for (const [what, a, says] of refused) {
    const e = await send(a);
    const plain = decodeSendError(e);
    const screen = decodeSendError(e, { failed: 1 });
    check(
      `a no: ${what}`,
      !(plain instanceof NoAnswer) && !(screen instanceof NoAnswer) && says.test(plain.message) && !/timed? ?out|check your/i.test(plain.message),
      [plain, screen]
    );
  }

  // ── Privy's screen ──
  const no = new Error("The user rejected the request.");
  const on = (e: unknown, facts: SendFacts) => decodeSendError(e, facts);
  check("closed without confirming: nothing was sent", !(on(no, { failed: 0 }) instanceof NoAnswer) && (on(no, { failed: 0 }) as { code?: string }).code === "USER_REJECTED", on(no, { failed: 0 }));
  check("confirmed once, the answer lost, then closed: a lost answer", on(no, { failed: 1 }) instanceof NoAnswer, on(no, { failed: 1 }));
  check("two confirms and no hash: nothing is known of the first", on(await send(refused[1][1]), { failed: 2 }) instanceof NoAnswer);
  check("\"Unable to connect to wallet\" with the screen still up: a lost answer", on(new Error("Unable to connect to wallet"), { failed: 0 }) instanceof NoAnswer);
  const api = Object.assign(new Error("Unable to sign transaction"), { name: "PrivyApiError", status: 500 });
  check("the signing itself failed: never sent", !(on(api, { failed: 1 }) instanceof NoAnswer), on(api, { failed: 1 }));

  // ── Gas paid by Sigma: Privy's server does the sending ──
  const by = (status: number, message: string) => on(Object.assign(new Error(message), { name: "PrivyApiError", status }), { failed: 1, sponsored: true });
  check("sponsored, any server trouble: a lost answer", [by(500, "x"), by(429, "x"), by(400, "insufficient funds")].every((e) => e instanceof NoAnswer));
  check("sponsored, turned away outright: a no", ![by(401, "x"), by(403, "x"), by(400, "Cannot sponsor this transaction")].some((e) => e instanceof NoAnswer));

  // ── Nobody reads a maybe ──
  const said = [...(await Promise.all([lost[0][1], lost[4][1]].map(async (a) => decodeTradeError(await send(a)).message))), decodeTradeError(new NoAnswer()).message];
  check("no sentence says a trade may have gone through", !said.some((s) => /may have|check your|confirm in time/i.test(s)), said);

  server.closeAllConnections();
  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
