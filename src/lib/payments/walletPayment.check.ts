// `nice npx tsx --tsconfig tsconfig.json src/lib/payments/walletPayment.check.ts`
// A payment out of a wallet is paid or not paid, and one that was paid is never paid twice,
// whatever becomes of the server's answer, the window or the page. The node, the server and
// the browser's storage are pretend.

import { createRequire } from "node:module";
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import type * as Keeps from "./keptPayment";
import type * as Pays from "./walletPayment";
import { NOT_PAID, NotPaid, payFromWallet, putOnAccount } from "./walletPayment";

let passed = 0;
let failed = 0;
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` … ${JSON.stringify(got)}`}`);
};

const payer = Keypair.generate();
const LAST = 500;
/** So many blocks later, and it is known to have missed them all. */
const LATER = LAST + 40;
const sign = () => {
  const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: Keypair.generate().publicKey.toBase58() }).add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 })
  );
  tx.sign(payer);
  return tx.serialize();
};
const raw = sign();

/** A node: what it says to a send, from which look on it shows the payment, how that ended,
 *  where the chain is, and how far back this node goes. */
function node(o: { send?: "takes" | "loses" | { refuses: string }; shows?: number; err?: unknown; height?: number; first?: number; down?: boolean; onSend?: () => void }) {
  const seen = { sends: 0, looks: 0 };
  return {
    seen,
    sendRawTransaction: async () => {
      seen.sends++;
      o.onSend?.();
      if (seen.sends === 1 && o.send === "loses") throw new TypeError("fetch failed");
      if (typeof o.send === "object") throw Object.assign(new Error(`Simulation failed. Message: ${o.send.refuses}`), { transactionError: { message: `Transaction simulation failed: ${o.send.refuses}` } });
      return "sent";
    },
    getSignatureStatuses: async ([, ...neighbours]: string[]) => {
      if (o.down) throw new TypeError("fetch failed");
      seen.looks++;
      const is = (err: unknown) => ({ slot: 9, confirmations: null, err, confirmationStatus: "confirmed" });
      const there = o.shows !== undefined && seen.looks >= o.shows;
      return { context: { slot: 10_000 }, value: [there ? is(o.err ?? null) : null, ...neighbours.map((slot) => (Number(slot) >= (o.first ?? 0) ? is(null) : null))] };
    },
    // No slot is empty here, and what landed in a block is called by its number.
    getEpochInfo: async () => ({ blockHeight: o.height ?? 400, absoluteSlot: o.height ?? 400 }),
    getBlocks: async (_: number, to: number) => [to],
    getBlock: async (slot: number) => ({ blockHeight: slot }),
    getBlockSignatures: async (slot: number) => ({ signatures: [String(slot)] }),
  } as unknown as Pays.Till<unknown, unknown>["chain"] & { seen: typeof seen };
}
/** Nobody waits here. What would ask for ever is a fault too, and doesn't hang the run. */
let pauses = 0;
const now = async () => {
  if (++pauses < 5_000) return;
  say(false, "it comes to an end");
  process.exit(1);
};
const end = (n: ReturnType<typeof node>) =>
  payFromWallet(n, raw, LAST, now).then(
    (signature) => ({ signature, error: null }),
    (error: unknown) => ({ signature: null, error })
  );

// ── the browser, and a window with one button in it ─────────────────────────

const disk = new Map<string, string>();
let storageOff = false;
const stored = <T>(does: () => T): T => {
  if (storageOff) throw new Error("denied");
  return does();
};
const localStorage = {
  get length() {
    return stored(() => disk.size);
  },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (k: string) => stored(() => disk.get(k) ?? null),
  setItem: (k: string, v: string) => stored(() => void disk.set(k, v)),
  removeItem: (k: string) => stored(() => void disk.delete(k)),
};
Object.assign(globalThis, { window: { localStorage, sessionStorage: { length: 0 }, addEventListener: () => {}, removeEventListener: () => {} } });

/** The page, loaded afresh: it remembers nothing, and the storage is as it was left. */
const load = createRequire(__filename);
function page() {
  for (const id of Object.keys(load.cache)) if (id.includes("/lib/payments/")) delete load.cache[id];
  return { ...(load("./keptPayment") as typeof Keeps), ...(load("./walletPayment") as typeof Pays) };
}

interface Boosts {
  token: string;
  quantity: number;
}
const A50 = { token: "A", quantity: 50 };
const B100 = { token: "B", quantity: 100 };

/** Its button, what has been signed for, and what the server was told. `answers` throws a no. */
function shop(on: ReturnType<typeof page>, chain: ReturnType<typeof node>, answers: () => string = () => "on") {
  const signed: Boosts[] = [];
  const told: Keeps.KeptPayment<Boosts>[] = [];
  const till: Pays.Till<Boosts, string> = {
    what: "boosts",
    wallet: "me",
    chain,
    sleep: now,
    record: async (kept) => {
      told.push(kept);
      return answers();
    },
  };
  const key = on.keyOf("boosts", "me");
  return {
    signed,
    told,
    press: (bought: Boosts, before: () => Promise<unknown> = now) =>
      on.press(till, async () => {
        await before();
        signed.push(bought);
        return { raw: sign(), lastBlock: LAST, bought };
      }),
    finish: () => on.finish(till),
    close: () => on.clear(key),
    is: () => on.look<Boosts, string>(key),
  };
}
const no = (why = "HTTP 502") => {
  throw new Error(why);
};

async function main() {
  const paid = await end(node({ shows: 1 }));
  say(paid.signature !== null && paid.signature.length > 80, "on chain: paid, and known by its signature", paid);

  const lost = node({ send: "loses", shows: 3 });
  say((await end(lost)).signature !== null, "the answer got lost and the chain has it: paid");

  for (const [what, n] of [
    ["the node turns it away", node({ send: { refuses: "Blockhash not found" } })],
    ["it failed there", node({ shows: 1, err: { InstructionError: [0, { Custom: 17 }] } })],
    ["the chain has gone past it", node({ height: LAST + 1 })],
    ["the answer got lost and the chain has gone past it", node({ send: "loses", height: LAST + 1 })],
  ] as const) {
    const e = await end(n);
    say(e.error instanceof NotPaid && (e.error as Error).message === NOT_PAID, `${what}: not paid, in plain words`, e);
  }

  for (const [what, n] of [
    ["the node says the wallet holds too little", node({ send: { refuses: "Error processing Instruction 0: custom program error: 0x1" } })],
    ["it failed there for want of money", node({ shows: 1, err: { InstructionError: [1, { Custom: 1 }] } })],
  ] as const) {
    const e = await end(n);
    say(e.error instanceof NotPaid && /isn't enough in your wallet.*Nothing was charged/.test((e.error as Error).message), `${what}: said so`, e);
  }

  {
    let asked = 0;
    const waited: number[] = [];
    await putOnAccount(
      async () => {
        if (++asked < 3) throw new Error("not yet");
      },
      async (ms) => void waited.push(ms)
    );
    say(asked === 3 && waited.length === 2, "the server is a moment behind: asked again until it has it, and not once more", { asked, waited });
  }
  {
    let asked = 0;
    const answer = await putOnAccount(async () => {
      asked++;
      throw new Error("down");
    }, now).then(
      () => null,
      (e: Error) => e.message
    );
    say(asked === 5 && answer === "down", "it says no every time: that comes out, for the window to say what is left to do", { asked, answer });
  }

  // ── the button ────────────────────────────────────────────────────────────
  {
    const chain = node({ shows: 1, onSend: () => (atSend = disk.size) });
    let atSend = 0;
    let down = true;
    const answers = () => (down ? no() : "on");
    let on = page();
    let it = shop(on, chain, answers);
    await it.press(A50);
    const first = it.is().kept;
    say(atSend === 1, "it is on the device before it is sent", atSend);
    say(first !== null && !it.is().busy && it.is().paid === null && it.is().said === on.PAID_NOT_ON, "paid, and the server can't be reached: kept, and said so", it.is());
    say(it.is() === it.is(), "what a window is drawn from stays the same until something changes");

    await it.press(B100);
    say(it.signed.length === 1 && chain.seen.sends === 1, "another token and amount picked since: nothing more is signed or sent", it.signed);
    say(it.told.every((t) => t.bought.quantity === 50 && t.bought.token === "A" && t.signature === first?.signature), "and the server is told what was paid for, not what is picked now", it.told);

    it.close();
    say(it.is().said === null && it.is().kept?.signature === first?.signature, "the window closed: the words go, the payment stays", it.is());

    on = page();
    const later = node({ shows: 1 });
    it = shop(on, later, answers);
    say(it.is().kept?.signature === first?.signature && it.is().kept?.bought.quantity === 50, "the page loaded again: it still knows the payment, and what it was for", it.is());
    down = false;
    await it.press(B100);
    say(it.signed.length === 0 && later.seen.sends === 0 && it.told.length === 1 && it.told[0].bought.quantity === 50, "pressed there: only finished", { signed: it.signed, told: it.told });
    say(it.is().kept === null && disk.size === 0 && it.is().paid?.bought.quantity === 50, "on the account: forgotten, and the window can say what was bought", it.is());

    await it.press(A50);
    say(it.signed.length === 0 && later.seen.sends === 0, "slid once more on the same success: nothing", it.signed);
    it.close();
    await it.press(A50);
    say(it.signed.length === 1 && it.is().paid?.bought.quantity === 50 && it.is().kept === null, "closed and opened again: another can be bought", it.is());
  }
  {
    const it = shop(page(), node({ shows: 1 }));
    await Promise.all([it.press(A50), it.press(A50)]);
    say(it.signed.length === 1, "two slides in one breath: one payment", it.signed);
  }
  {
    const it = shop(page(), node({ height: LAST + 1 }));
    await it.press(A50);
    say(it.is().kept === null && disk.size === 0 && it.is().said === NOT_PAID && it.told.length === 0, "it never landed: forgotten, and nothing asked of the server", it.is());
    say(it.signed.length === 1, "and not made again by itself", it.signed);
    await it.press(A50);
    say(it.signed.length === 2, "only by a fresh slide", it.signed);
  }
  {
    // Left by a page that was closed while the payment was on its way.
    const left = async () => {
      await shop(page(), node({ shows: 1 }), no).press(A50);
      return page();
    };
    let on = await left();
    let it = shop(on, node({ height: LATER, first: LAST - 149 }));
    await it.finish();
    say(it.is().kept === null && it.is().said === NOT_PAID && it.told.length === 0, "found not to have landed by a node that goes back that far: forgotten, not paid", it.is());

    for (const [what, chain] of [
      ["a node with a short history finds no trace of it", node({ height: LATER, first: LAST - 148 })],
      ["the chain can't be asked", node({ down: true })],
    ] as const) {
      on = await left();
      it = shop(on, chain, no);
      await it.press(B100);
      say(it.is().kept !== null && it.is().said === on.NOT_ON_YET && it.signed.length === 0, `${what}: that proves nothing, and it is kept`, it.is());
      it = shop(on, chain);
      await it.finish();
      say(it.told.length === 1 && it.is().kept === null && it.is().paid !== null, `${what}, and the server knows it: on the account`, it.is());
    }
  }
  {
    const on = page();
    const it = shop(on, node({ shows: 1 }), () => {
      throw new on.NotOn("Your card pays for this.");
    });
    await it.press(A50);
    say(it.told.length === 1 && it.is().kept !== null && it.is().said === "Your card pays for this.", "the server won't take it for now, and says why: asked once, kept, and told in those words", it.is());
    disk.clear();
  }
  {
    const chain = node({ shows: 1 });
    const other = page();
    const here = page();
    const it = shop(here, chain);
    const left = { signature: "theirs", wallet: "me", lastBlock: LAST, bought: B100 };
    await it.press(A50, async () => void other.keep(other.keyOf("boosts", "me"), left));
    say(chain.seen.sends === 0 && it.is().kept?.signature === "theirs", "another tab paid while this one was signing: this one is never sent, and theirs stays", it.is());
    here.drop(here.keyOf("boosts", "me"), "another");
    say(it.is().kept?.signature === "theirs", "only the payment that is on the account is forgotten", it.is());
    say(here.look(here.keyOf("boosts", "somebody else")).kept === null, "another wallet's window knows nothing of it");
    disk.clear();
  }
  {
    storageOff = true;
    const chain = node({ shows: 1 });
    let down = true;
    const it = shop(page(), chain, () => (down ? no() : "on"));
    await it.press(A50);
    down = false;
    await it.press(B100);
    say(it.signed.length === 1 && chain.seen.sends === 1 && it.is().paid?.bought.quantity === 50, "a browser that stores nothing: kept for as long as the page lives", it.is());
    storageOff = false;
  }
  {
    // The minute and a half a wallet has to answer goes by at once.
    const real = globalThis.setTimeout;
    globalThis.setTimeout = ((does: () => void, ms: number) => real(does, ms === 90_000 ? 0 : ms)) as typeof setTimeout;
    let answer = () => {};
    const chain = node({ shows: 1 });
    const it = shop(page(), chain);
    await it.press(A50, () => new Promise<void>((done) => (answer = done)));
    globalThis.setTimeout = real;
    const said = it.is();
    answer();
    await new Promise((done) => setTimeout(done, 5));
    say(!said.busy && said.said === NOT_PAID && chain.seen.sends === 0 && disk.size === 0, "a wallet that never answers lets the button go, and what it signs later is not sent", said);
  }
  {
    const on = page();
    await shop(on, node({ shows: 1 }), no).press(A50);
    const { clearUserLocalState } = load("@/lib/clearUserLocalState") as typeof import("@/lib/clearUserLocalState");
    disk.set("sigma:quickbuy", "1");
    clearUserLocalState();
    say(!disk.has("sigma:quickbuy") && shop(page(), node({})).is().kept !== null, "signing out wipes what is theirs here, and not a payment they are owed for", [...disk.keys()]);
    disk.clear();
  }
  {
    // The Matrix plan's own store, from before this one.
    disk.set("sigma:matrix-payment", JSON.stringify({ signature: "old", wallet: "me", lastBlock: LAST }));
    const on = page();
    const { MATRIX, keptPayment } = load("@/components/org/matrixPayment") as typeof import("@/components/org/matrixPayment");
    const there = keptPayment();
    const { kept } = on.look(on.keyOf(MATRIX, "me"));
    say(there && kept?.signature === "old" && kept.lastBlock === LAST && !disk.has("sigma:matrix-payment"), "a Matrix payment kept the old way is taken along", { there, kept, keys: [...disk.keys()] });
    disk.clear();
    say(!keptPayment(), "and with none left there is none");
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}
void main();
