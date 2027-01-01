// A Super Chat is paid once, in the parts its room's server says, and ends as sent or not sent.
//
// The server and the chain are made up here; the transaction is a real one, signed and read back.
//
// Run: npx tsx --tsconfig tsconfig.json src/components/liveroom/phone/real/superChatPay.check.ts

import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, decodeTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { signatureOf } from "@/lib/solana/landSigned";
import type { Said } from "./ask";
import { becameOf, pay, tell, wordsOf, type Payment, type Till } from "./superChatPay";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

const reader = Keypair.generate();
const host = Keypair.generate().publicKey;
const sigma = Keypair.generate().publicKey;
const MINT = Keypair.generate().publicKey;
const mint = MINT.toBase58();
const ROOM = "room1";
const LAST_BLOCK = 150;
const CONFIRMED = { slot: 1, confirmations: 1, confirmationStatus: "confirmed", err: null };

const bill = (usd: number, over: object = {}): Said<object> => ({
  ok: true,
  answer: { superChat: { id: "sc1" }, usdc: { mint, split: { creator: { wallet: host.toBase58(), atomic: usd * 750_000 }, platform: { wallet: sigma.toBase58(), atomic: usd * 250_000 } }, ...over } },
});

interface World {
  server?: (path: string, body: object, n: number) => Said<object>;
  /** The chain, at the n-th look for the payment. */
  seen?: (look: number) => object | null;
  height?: (look: number) => number;
  sends?: () => string;
  lamports?: number;
  opened?: boolean;
  signs?: boolean;
}
/** One Super Chat, from the slide to its end. */
async function one(usd: number, words: string, world: World = {}) {
  const asked: { path: string; body: Record<string, unknown> }[] = [];
  const kept: (Payment | null)[] = [];
  const order: string[] = [];
  let looks = 0;
  let sends = 0;
  let signed: Transaction | null = null;
  const till: Till = {
    room: ROOM,
    mint,
    post: async (path, body) => {
      asked.push({ path, body: body as Record<string, unknown> });
      return world.server?.(path, body, asked.length) ?? bill(usd);
    },
    keep: (payment) => {
      kept.push(payment);
      order.push(payment ? "kept" : "dropped");
    },
    sleep: () => Promise.resolve(),
    connection: {
      getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: LAST_BLOCK }),
      getMultipleAccountsInfo: async (keys: PublicKey[]) => keys.map(() => (world.opened === false ? null : {})),
      getBalance: async () => world.lamports ?? 1_000_000_000,
      sendRawTransaction: async () => {
        sends++;
        order.push("sent");
        return world.sends?.() ?? "sig";
      },
      getSignatureStatuses: async () => ({ context: { slot: 1_000 + looks }, value: [(world.seen ?? (() => CONFIRMED))(++looks)] }),
      getEpochInfo: async () => ({ blockHeight: world.height?.(looks) ?? 100, absoluteSlot: 1_000 }),
    } as unknown as Till["connection"],
  };
  const end = await pay(
    till,
    {
      address: reader.publicKey.toBase58(),
      sign: async (tx) => {
        if (world.signs === false) throw new Error("User rejected the request");
        tx.sign(reader);
        signed = tx;
        return tx;
      },
    },
    usd,
    words
  );
  return { end, asked, kept, order, sends, looks, tx: signed as Transaction | null, till };
}

async function main() {
  const account = (owner: PublicKey) => getAssociatedTokenAddressSync(MINT, owner, true).toBase58();

  // ── Sent ──
  let r = await one(20, " great room ");
  check("the server is asked for that much, in words of one's own", r.asked[0]?.path === `/api/streams/${ROOM}/super-chats` && r.asked[0].body.amountUsd === 20 && r.asked[0].body.message === "great room" && r.asked[0].body.recipient === "HOST" && r.asked[0].body.method === "USDC", r.asked);
  check("it is sent", r.end.sent && r.end.payment.id === "sc1", r.end);
  const legs = (r.tx?.instructions ?? []).filter((ix) => !ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).map((ix) => decodeTransferInstruction(ix));
  check(
    "one transaction, three quarters to the host and a quarter to Sigma, out of the reader's own dollars",
    legs.length === 2 &&
      legs[0].keys.destination.pubkey.toBase58() === account(host) &&
      legs[0].data.amount === BigInt(15_000_000) &&
      legs[1].keys.destination.pubkey.toBase58() === account(sigma) &&
      legs[1].data.amount === BigInt(5_000_000) &&
      legs.every((leg) => leg.keys.source.pubkey.toBase58() === account(reader.publicKey) && leg.keys.owner.pubkey.equals(reader.publicKey)),
    legs.map((leg) => String(leg.data.amount))
  );
  check("and nothing else in it but their accounts", r.tx?.instructions.length === 4 && r.tx.feePayer?.equals(reader.publicKey) === true);
  check("it is kept on the phone before it is sent, by its own signature", r.order[0] === "kept" && r.order[1] === "sent" && r.kept[0]?.signature === signatureOf(r.tx!.serialize()) && r.kept[0]?.lastBlock === LAST_BLOCK, r.order);
  check("and stays there until the room has it", r.kept.every((k) => k !== null), r.kept);
  r = await one(7, "");
  check("without words the server gets its own, and nobody reads them", r.asked[0].body.message === "$7 super chat" && wordsOf("$7 super chat") === "" && wordsOf("$1,000 super chat") === "" && wordsOf("a $7 super chat") === "a $7 super chat", r.asked[0].body);
  r = await one(20, "", { sends: () => { throw new TypeError("fetch failed"); }, seen: (look) => (look >= 4 ? CONFIRMED : null) });
  check("the answer to the send lost, and it landed: sent, once", r.end.sent && r.asked.length === 1, r.end);

  // ── Not sent ──
  for (const [what, over] of [
    ["parts that don't add up to it", { split: { creator: { wallet: host.toBase58(), atomic: 20_000_000 }, platform: { wallet: sigma.toBase58(), atomic: 5_000_000 } } }],
    ["another coin", { mint: Keypair.generate().publicKey.toBase58() }],
    ["nobody to pay", { split: { creator: { wallet: "", atomic: 15_000_000 }, platform: { wallet: sigma.toBase58(), atomic: 5_000_000 } } }],
    ["no parts at all", { split: undefined }],
  ] as const) {
    r = await one(20, "", { server: () => bill(20, over) });
    check(`${what}: nothing is signed`, !r.end.sent && r.tx === null && r.sends === 0 && r.kept.length === 0, r.end);
  }
  r = await one(20, "", { server: () => ({ ok: false, code: "STREAM_NOT_LIVE" }) });
  check("the room is over: said, nothing signed", !r.end.sent && /has ended/.test(r.end.words) && r.tx === null, r.end);
  r = await one(20, "", { server: () => ({ ok: false, code: null }) });
  check("no answer from the server: nothing signed", !r.end.sent && r.tx === null, r.end);
  for (const usd of [0, 0.5, 20.5, 5_001, Number.NaN]) {
    r = await one(usd, "");
    check(`$${usd} is not asked for`, !r.end.sent && r.asked.length === 0);
  }
  r = await one(20, "", { signs: false });
  check("the wallet doesn't sign: nothing sent, nothing kept", !r.end.sent && r.end.words === "Nothing was sent. Try again" && r.sends === 0 && r.kept.length === 0, r.end);
  r = await one(20, "", { lamports: 4_000 });
  check("nothing for the network's fee: said before anything is signed", !r.end.sent && r.end.words === "This can't be sent right now. Nothing was charged" && r.tx === null, r.end);
  r = await one(20, "", { lamports: 3_000_000, opened: false });
  check("nor for the accounts of those who never held a dollar", !r.end.sent && r.end.words === "This can't be sent right now. Nothing was charged" && r.tx === null, r.end);
  r = await one(20, "", { lamports: 4_100_000, opened: false });
  check("with enough for them it is sent", r.end.sent, r.end);
  r = await one(20, "", { seen: () => ({ ...CONFIRMED, err: { InstructionError: [1, { Custom: 1 }] } }) });
  check("it failed on the chain: not sent, and forgotten", !r.end.sent && r.order.at(-1) === "dropped", r);
  r = await one(20, "", { seen: () => null, height: (look) => 100 + look * 20 });
  check("it never got there and no longer can: not sent, and forgotten", !r.end.sent && r.order.at(-1) === "dropped", r.end);

  // ── The room is told ──
  const payment: Payment = { id: "sc1", signature: "s".repeat(80), lastBlock: LAST_BLOCK };
  const telling = async (answers: (n: number) => Said<object>) => {
    let asked = 0;
    let dropped = false;
    const waits: number[] = [];
    const has = await tell({ room: ROOM, post: async (path, body) => (path === `/api/streams/${ROOM}/super-chats/sc1/confirm` && (body as { txHash: string }).txHash === payment.signature ? answers(++asked) : { ok: false, code: "WRONG" }), keep: () => (dropped = true), sleep: async (ms) => void waits.push(ms) }, payment);
    return { has, asked, dropped, waits };
  };
  let t = await telling(() => ({ ok: true, answer: {} }));
  check("the room has it: told once, no longer kept", t.has && t.asked === 1 && t.dropped);
  t = await telling((n) => (n < 3 ? { ok: false, code: "PAYMENT_NOT_VERIFIED" } : { ok: true, answer: {} }));
  check("its server doesn't see it yet: told again until it does", t.has && t.asked === 3 && t.dropped, t);
  t = await telling((n) => (n < 3 ? { ok: false, code: null } : { ok: true, answer: {} }));
  check("the phone is offline: told again", t.has && t.asked === 3, t);
  t = await telling(() => ({ ok: false, code: "TX_ALREADY_USED" }));
  check("refused for good: not told again", !t.has && t.asked === 1 && t.dropped, t);
  t = await telling(() => ({ ok: false, code: "VERIFICATION_UNAVAILABLE" }));
  check("never verified: it stays kept for the next visit", !t.has && !t.dropped && t.asked > 5 && t.waits.reduce((a, b) => a + b, 0) >= 180_000, t);

  // ── One that was kept ──
  const became = (seen: (look: number) => object | null, height = 100, waits: (n: number) => boolean = () => true, records = true) => {
    let looks = 0;
    let asks = 0;
    return becameOf(
      {
        connection: {
          getSignatureStatuses: async ([, ...neighbours]: string[]) =>
            seen(++looks) === undefined ? Promise.reject(new Error("offline")) : { context: { slot: 2_000 }, value: [seen(looks), ...neighbours.map(() => (records ? CONFIRMED : null))] },
          // No slot is empty here, and what landed in a block is called by its number.
          getEpochInfo: async () => ({ blockHeight: height, absoluteSlot: height }),
          getBlocks: async (_: number, to: number) => [to],
          getBlock: async (slot: number) => ({ blockHeight: slot }),
          getBlockSignatures: async (slot: number) => ({ signatures: [String(slot)] }),
        } as unknown as Till["connection"],
        sleep: () => Promise.resolve(),
      },
      payment,
      () => waits(++asks)
    );
  };
  check("a kept one that is on the chain was sent", (await became(() => CONFIRMED)) === "sent");
  check("one that failed there was not", (await became(() => ({ ...CONFIRMED, err: "x" }))) === "not");
  check("one that is past its last block was not", (await became(() => null, 900)) === "not");
  check("the chain doesn't answer at first: asked again", (await became((look) => (look < 3 ? (undefined as unknown as null) : CONFIRMED))) === "sent");
  check("the reader has left before it is known: nothing is said", (await became(() => null, 100, (n) => n < 4)) === null);
  check("a node that has lost that time says nothing, and isn't asked for ever", (await became(() => null, 900, () => true, false)) === null);

  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
