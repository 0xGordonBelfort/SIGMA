// npx tsx --tsconfig tsconfig.json src/lib/privy/quietSend.check.ts
// A purchase, a claim or a cash-out on an EVM network, signed without a screen:
// every way it can go wrong, and that it says "not sent" only when it was not.
// The wallet is a throwaway key that signs for real, the network is made up.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { hexToBigInt, hexToNumber, keccak256, parseTransaction, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { decodeSendError, EvmTradeError } from "@/lib/evm/evmTradeCore";
import { handOver, networkAt, NotSent, offersTooLittle, sendQuietly, signQuietly, wentStale, within, type By, type Network, type Signed, type ToSign, type Wanted } from "./quietSend";

let passed = 0;
let failed = 0;
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : ` … ${got instanceof Error ? got.stack : JSON.stringify(got)}`}`);
};

const me = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const SHOP = "0x1111111111111111111111111111111111111111" as const;
/** A new contract, and a call of one. */
const MAKE: Wanted = { chainId: 4663, from: me.address, data: "0xAbCdEf01", value: 5_000_000_000_000_000n, gas: 210_000n };
const WANT: Wanted = { ...MAKE, to: SHOP };

/** What Privy's wallet does with what it is handed: signs it, and hands the bytes back. */
const signedBy =
  (who: PrivateKeyAccount, change: Partial<Record<keyof ToSign, unknown>> = {}) =>
  async (tx: ToSign): Promise<string> => {
    const t = { ...tx, ...change } as ToSign;
    return who.signTransaction({
      type: "eip1559",
      chainId: t.chainId,
      ...(t.to ? { to: t.to } : {}),
      data: t.data,
      value: hexToBigInt(t.value),
      nonce: hexToNumber(t.nonce),
      gas: hexToBigInt(t.gasLimit),
      maxFeePerGas: hexToBigInt(t.maxFeePerGas),
      maxPriorityFeePerGas: hexToBigInt(t.maxPriorityFeePerGas),
    });
  };

type Answer = "takes it" | "takes it, answer lost" | "loses it" | Error;
/** A network that answers each try as told, then as the last one. */
function world(answers: Answer[] = ["takes it"], nonce = 7) {
  const w = {
    nonce,
    pool: new Set<Hex>(),
    sent: [] as Hex[],
    asked: [] as ToSign[],
    paused: 0,
    filled: 0,
    looks: true,
    /** What it counts as the wallet's next turn, where that is not what it hands out. */
    next: null as number | null,
    network: null as unknown as Network,
  };
  w.network = {
    fill: async (want) => {
      w.filled += 1;
      return { nonce: w.nonce, gas: want.gas ?? 61_000n, maxFeePerGas: 120_000_000n, maxPriorityFeePerGas: 0n };
    },
    send: async (raw) => {
      const answer = answers[Math.min(w.sent.length, answers.length - 1)];
      w.sent.push(raw);
      const hash = keccak256(raw);
      if (answer === "takes it" || answer === "takes it, answer lost") {
        w.pool.add(hash);
        w.nonce += 1;
      }
      if (answer === "takes it") return hash;
      throw answer instanceof Error ? answer : new Error("Failed to fetch");
    },
    has: async (hash) => {
      if (!w.looks) throw new Error("Failed to fetch");
      return w.pool.has(hash);
    },
    turn: async (hash) => ({ has: await w.network.has(hash), next: w.next ?? w.nonce }),
  };
  return w;
}
const by = (w: ReturnType<typeof world>, sign: By["sign"] = signedBy(me), limits = { fill: 60, sign: 60 }): By => ({
  network: w.network,
  sign: (tx) => {
    w.asked.push(tx);
    return sign(tx);
  },
  pause: async (ms) => {
    w.paused += ms;
  },
  limits,
});
const rpc = (message: string, status?: number) => Object.assign(new Error("HTTP request failed."), status ? { status } : {}, { cause: Object.assign(new Error("RPC Request failed."), { details: message }) });
async function end(want: Wanted, w: ReturnType<typeof world>, how?: By): Promise<{ hash?: Hex; error?: Error }> {
  try {
    return { hash: await sendQuietly(want, how ?? by(w)) };
  } catch (e) {
    return { error: e as Error };
  }
}
/** The trade engine reads it as a plain "nothing was traded", and as which one. */
const readAs = (e: Error | undefined) => {
  const d = decodeSendError(e, { failed: 0, sponsored: false });
  return d instanceof EvmTradeError ? d.code : "NO ANSWER, LOOK FOR IT";
};

void (async () => {
  // Some of these wait on a wallet or a node that never answers.
  const awake = setInterval(() => {}, 1_000);

  {
    const w = world();
    const r = await end(WANT, w);
    const t = parseTransaction(w.sent[0] as `0x02${string}`);
    say(w.sent.length === 1 && r.hash === keccak256(w.sent[0]), "sent once, and it answers with that transaction's own hash", r);
    say(
      t.to === SHOP && t.value === WANT.value && t.data === "0xabcdef01" && t.gas === 210_000n && t.nonce === 7 && t.chainId === 4663,
      "to the letter what was asked for, with the gas it was told",
      JSON.stringify(t, (_, v) => (typeof v === "bigint" ? v.toString() : v))
    );
    const asked = w.asked[0] as unknown as Record<string, unknown>;
    say(
      w.asked.length === 1 && asked.gasLimit === "0x33450" && asked.gas === "0x33450" && !("gasPrice" in asked) && asked.type === 2 && asked.nonce === "0x7",
      "the wallet is asked once, with the gas limit under both names it may look for",
      asked
    );
  }
  {
    const w = world();
    const r = await end({ ...WANT, gas: undefined }, w);
    say(!!r.hash && parseTransaction(w.sent[0] as `0x02${string}`).gas === 61_000n, "no gas given: the network's own estimate");
  }
  {
    const w = world();
    const r = await end(MAKE, w);
    const t = parseTransaction(w.sent[0] as `0x02${string}`);
    say(!!r.hash && !("to" in w.asked[0]) && !t.to && t.data === "0xabcdef01", "a new contract: nobody is named as its receiver", r);
  }

  // ── before it is signed ──
  {
    const w = world();
    w.network.fill = async () => {
      throw rpc("insufficient funds for gas * price + value");
    };
    // viem puts what the node said into its own message.
    const plain = world();
    plain.network.fill = async () => {
      throw new Error("The total cost of executing this transaction exceeds the balance.\nDetails: insufficient funds for transfer");
    };
    const r = await end(WANT, w);
    const p = await end(WANT, plain);
    say(r.error instanceof NotSent && w.asked.length === 0 && w.sent.length === 0, "the network says no beforehand: the wallet is not even asked", r);
    say(readAs(p.error) === "INSUFFICIENT_FUNDS", "and too little for it is said as that", readAs(p.error));
  }
  {
    const w = world();
    w.network.fill = () => new Promise(() => {});
    const r = await end(WANT, w);
    say(r.error instanceof NotSent && readAs(r.error) === "NO_ANSWER" && w.asked.length === 0, "the network never answers: it ends all the same", r);
  }

  // ── the wallet ──
  for (const [what, thrown] of [
    ["can't be reached", new Error("Unable to connect to wallet")],
    ["says no", new Error("The user rejected the request.")],
    ["is not signed in", new Error("User must be authenticated before signing with a Privy wallet")],
  ] as const) {
    const w = world();
    const r = await end(WANT, w, by(w, async () => Promise.reject(thrown)));
    say(r.error instanceof NotSent && w.sent.length === 0, `the wallet ${what}: nothing was sent`, r);
    say(readAs(r.error) === "TRADE_FAILED", `the wallet ${what}: and nobody goes looking for it on chain`, readAs(r.error));
  }
  {
    const w = world();
    let later: (raw: string) => void = () => {};
    const r = await end(
      WANT,
      w,
      by(w, (tx) => new Promise<string>((done) => (later = () => void signedBy(me)(tx).then(done))))
    );
    later("");
    await new Promise((d) => setTimeout(d, 60));
    say(r.error instanceof NotSent && readAs(r.error) === "NO_ANSWER", "the wallet never answers: it ends all the same", r);
    say(w.sent.length === 0, "and a signature that comes after that goes nowhere", w.sent);
  }
  for (const [what, change] of [
    ["another receiver", { to: "0x2222222222222222222222222222222222222222" }],
    ["no receiver", { to: undefined }],
    ["more money", { value: "0x11c37937e08001" }],
    ["another call", { data: "0xabcdef02" }],
    ["another turn", { nonce: "0x8" }],
    ["more gas", { gasLimit: "0x33451" }],
    ["a higher fee", { maxFeePerGas: "0x7270e01" }],
    ["a tip", { maxPriorityFeePerGas: "0x1" }],
    ["another network", { chainId: 1 }],
  ] as const) {
    const w = world();
    const r = await end(WANT, w, by(w, signedBy(me, change)));
    say(r.error instanceof NotSent && w.sent.length === 0, `the wallet signed ${what}: it is not sent`, r);
  }
  {
    const w = world();
    const r = await end(WANT, w, by(w, signedBy(other)));
    say(r.error instanceof NotSent && w.sent.length === 0, "another wallet signed it: it is not sent", r);
    const x = world();
    const bad = await end(WANT, x, by(x, async () => "0x1234"));
    say(bad.error instanceof NotSent && x.sent.length === 0, "what came back is no transaction: it is not sent", bad);
    const y = world();
    const listed = await end(
      WANT,
      y,
      by(y, (tx) =>
        me.signTransaction({
          type: "eip1559",
          chainId: tx.chainId,
          to: tx.to,
          data: tx.data,
          value: hexToBigInt(tx.value),
          nonce: hexToNumber(tx.nonce),
          gas: hexToBigInt(tx.gasLimit),
          maxFeePerGas: hexToBigInt(tx.maxFeePerGas),
          maxPriorityFeePerGas: hexToBigInt(tx.maxPriorityFeePerGas),
          accessList: [{ address: SHOP, storageKeys: [] }],
        })
      )
    );
    say(listed.error instanceof NotSent && y.sent.length === 0, "nor with a list nobody asked for", listed);
  }

  // ── the network has it in its hands ──
  for (const [text, code] of [
    ["insufficient funds for gas * price + value: balance 0, tx cost 1", "INSUFFICIENT_FUNDS"],
    ["intrinsic gas too low", "TRADE_FAILED"],
    ["the method eth_sendRawTransaction does not exist/is not available", "TRADE_FAILED"],
  ] as const) {
    const w = world([rpc(text)]);
    const r = await end(WANT, w);
    say(r.error instanceof NotSent && w.sent.length === 1 && w.asked.length === 1, `turned away (${text.slice(0, 26)}…): nothing was sent, and it is not tried again`, r);
    say(readAs(r.error) === code, `and it is read as ${code}`, readAs(r.error));
  }

  // ── a "no" that a fresh look puts right ──
  for (const text of ["nonce too low: next nonce 8, tx nonce 7", "replacement transaction underpriced", "max fee per gas less than block base fee"]) {
    const w = world([rpc(text), "takes it"]);
    const fill = w.network.fill;
    // The first look was at a node that is one behind.
    w.network.fill = async (want) => ({ ...(await fill(want)), nonce: w.filled === 1 ? 6 : 7 });
    const r = await end(WANT, w);
    say(
      !!r.hash && w.pool.size === 1 && w.sent.length === 2 && w.filled === 2 && w.asked.length === 2 && parseTransaction(w.sent[1] as `0x02${string}`).nonce === 7,
      `${text.slice(0, 26)}…: looked at afresh and signed again, and one is out`,
      { r, sent: w.sent.length }
    );
    const never = world([rpc(text)]);
    never.next = 8;
    const n = await end(WANT, never);
    say(n.error instanceof NotSent && never.sent.length === 3 && readAs(n.error) === "TRADE_FAILED", "three times at most, and then nothing was sent", { n, sent: never.sent.length });
  }
  {
    // The line dropped, and the browser sent the request again by itself: the network
    // took the first and says no to the second. One purchase, not two.
    const w = world([rpc("nonce too low: next nonce 8, tx nonce 7")]);
    const send = w.network.send;
    w.network.send = async (raw) => {
      w.pool.add(keccak256(raw));
      return send(raw);
    };
    const r = await end(WANT, w);
    say(!!r.hash && w.sent.length === 1 && w.asked.length === 1, "its turn was taken by itself: that is a yes, and nothing is signed again", { r, sent: w.sent.length });

    const late = world([rpc("nonce too low: next nonce 8, tx nonce 7")]);
    let looks = 0;
    late.network.has = async () => ++looks > 2;
    const l = await end(WANT, late);
    say(!!l.hash && late.sent.length === 1, "also when the node that is asked is a little behind", { l, looks });

    const dark = world([rpc("nonce too low: next nonce 8, tx nonce 7")]);
    dark.looks = false;
    const d = await end(WANT, dark);
    say(!!d.hash && dark.sent.length === 1 && dark.asked.length === 1, "and when nobody can say: it is followed, never signed again", { d, sent: dark.sent.length });

    // The node that is asked has not heard of either: it is behind, and knows nothing yet.
    const behind = world([rpc("nonce too low: next nonce 8, tx nonce 7")]);
    const b = await end(WANT, behind);
    say(!!b.hash && behind.sent.length === 1 && behind.asked.length === 1, "nor when the node that is asked still counts the turn as free: it is followed", { b, sent: behind.sent.length });

    // It is behind at first, and then knows that another one took the turn.
    const other = world([rpc("nonce too low: next nonce 8, tx nonce 7"), "takes it"]);
    let asked = 0;
    other.network.turn = async (hash) => ({ has: other.pool.has(hash), next: ++asked > 2 ? 8 : 7 });
    const o = await end(WANT, other);
    say(!!o.hash && other.asked.length === 2 && other.pool.size === 1 && asked === 3, "another one took it, once the node has caught up: signed again, and one is out", { o, asked });
  }
  {
    // Words nobody knows, by a node that read it, each time, and the network has nothing.
    const read = (message: string) => Object.assign(new Error("RPC Request failed."), { name: "RpcRequestError", details: message });
    const w = world([read("tx pool is having a day")]);
    const r = await end(WANT, w);
    say(r.error instanceof NotSent && w.sent.length === 5 && new Set(w.sent).size === 1 && w.asked.length === 1, "refused in words nobody knows, five times, and it is nowhere: nothing was sent", { r, sent: w.sent.length });
    const dropped = world([read("tx pool is having a day"), "loses it", read("tx pool is having a day")]);
    const d = await end(WANT, dropped);
    say(!!d.hash && dropped.asked.length === 1, "with one try whose answer got lost among them, it is followed", d);
    const dark = world([read("tx pool is having a day")]);
    dark.looks = false;
    say(!!(await end(WANT, dark)).hash, "and so it is when the network can't be asked");
    const late = world([read("tx pool is having a day")]);
    let looks = 0;
    late.network.has = async () => ++looks > 3;
    say(!!(await end(WANT, late)).hash && late.asked.length === 1, "it did take it, whatever it said: that is a yes");
  }
  {
    // With no screen, nobody sees what the network would take.
    const w = world();
    const fill = w.network.fill;
    w.network.fill = async (want) => ({ ...(await fill(want)), maxFeePerGas: 1_000_000_000_000n });
    const r = await end(WANT, w);
    say(r.error instanceof NotSent && w.asked.length === 0 && w.sent.length === 0 && readAs(r.error) === "TRADE_FAILED", "a fee far past anything a network takes: not even signed", r);
  }
  {
    const w = world([rpc("unread", 403)]);
    const r = await end(WANT, w);
    say(r.error instanceof NotSent && w.sent.length === 1, "turned away at the door: nothing was sent", r);
  }
  for (const text of ["already known", "existing tx with same hash", "existing txn with same hash", "AlreadyKnown"]) {
    const w = world([rpc(text)]);
    const r = await end(WANT, w);
    say(r.hash === keccak256(w.sent[0]) && w.sent.length === 1, `the network has it already ("${text}"): that is a yes`, r);
  }
  {
    const w = world(["loses it", "takes it"]);
    const r = await end(WANT, w);
    say(!!r.hash && w.sent.length === 2 && w.sent[0] === w.sent[1] && w.asked.length === 1, "it got lost on the way: the very same bytes go again, signed once", r);
  }
  {
    const w = world(["takes it, answer lost"]);
    const r = await end(WANT, w);
    say(!!r.hash && w.sent.length === 1, "only the answer got lost: the network is asked, and has it", { r, sent: w.sent.length });
  }
  {
    const w = world(["takes it, answer lost", rpc("nonce too low: next nonce 8, tx nonce 7")]);
    w.looks = false;
    const r = await end(WANT, w);
    say(!!r.hash && w.sent.length === 2, "the answer got lost, and its turn is used: that may well be this one, so it is never called unsent", r);
  }
  {
    const w = world(["takes it, answer lost", rpc("insufficient funds for gas * price + value")]);
    w.looks = false;
    const r = await end(WANT, w);
    say(!!r.hash, "the answer got lost, and the money is gone: the same", r);
  }
  {
    const w = world(["loses it"]);
    w.looks = false;
    const r = await end(WANT, w);
    say(r.hash === keccak256(w.sent[0]) && w.sent.length === 5 && w.paused > 5_000, "no answer at all, five times over: it may be out, so the hash comes back to be followed", { r, sent: w.sent.length });
  }
  for (const status of [408, 500, 502, 503]) {
    const w = world([rpc("upstream", status), "takes it"]);
    const r = await end(WANT, w);
    say(!!r.hash && w.sent.length === 2, `a ${status} says nothing about it: again`, r);
  }
  {
    const w = world([rpc("Too Many Requests", 429), rpc("rate limit"), "takes it"]);
    const r = await end(WANT, w);
    say(!!r.hash && w.sent.length === 3, "too many at once: a little later it goes in", r);
    const busy = world([rpc("Too Many Requests", 429)]);
    const b = await end(WANT, busy);
    say(b.error instanceof NotSent && busy.sent.length === 5, "turned away unread every time: nothing was sent", b);
    for (const [by429, no] of [["the number alone", rpc("slow down", 429)], ["the words alone", rpc("rate limit")]] as const) {
      const full = world([no]);
      const f = await end(WANT, full);
      say(f.error instanceof NotSent && full.sent.length === 5, `and it is known by ${by429}`, f);
    }
    const both = world(["loses it", rpc("Too Many Requests", 429)]);
    both.looks = false;
    say(!!(await end(WANT, both)).hash, "but not when one of them got lost before that");
  }
  {
    const w = world(["loses it"]);
    w.network.has = () => new Promise(() => {});
    const began = Date.now();
    const quick = await Promise.race([end(WANT, w), new Promise<null>((d) => setTimeout(() => d(null), 30_000))]);
    say(quick !== null && !!quick.hash && Date.now() - began < 30_000, "the network takes it and then says nothing about it, for ever: that ends too");
  }

  // ── two at once ──
  {
    const w = world();
    const [a, b] = await Promise.all([end(WANT, w), end({ ...WANT, value: 1n }, w)]);
    const turns = w.sent.map((raw) => parseTransaction(raw as `0x02${string}`).nonce);
    say(!!a.hash && !!b.hash && a.hash !== b.hash && JSON.stringify(turns) === "[7,8]", "two at once from one wallet: one after the other, each with its own turn", turns);
  }
  {
    const w = world();
    await Promise.all([end(WANT, w), end({ ...WANT, from: me.address.toLowerCase() as Hex, value: 1n }, w)]);
    const turns = w.sent.map((raw) => parseTransaction(raw as `0x02${string}`).nonce);
    say(JSON.stringify(turns) === "[7,8]", "also where its address is written in small letters", turns);
  }
  {
    const w = world([rpc("insufficient funds"), "takes it"]);
    const [a, b] = await Promise.all([end(WANT, w), end({ ...WANT, value: 1n }, w)]);
    say(a.error instanceof NotSent && !!b.hash, "one that was turned away does not hold up the next", { a, b });
  }
  {
    const w = world();
    let open: () => void = () => {};
    const shut = new Promise<void>((d) => (open = d));
    const slow = end(WANT, w, by(w, async (tx) => (await shut, signedBy(me)(tx)), { fill: 5_000, sign: 5_000 }));
    const elsewhere = await Promise.race([
      end({ ...WANT, chainId: 8453 }, w, by(w)),
      new Promise<null>((d) => setTimeout(() => d(null), 2_000)),
    ]);
    const hers = await Promise.race([
      end({ ...WANT, from: other.address }, w, by(w, signedBy(other))),
      new Promise<null>((d) => setTimeout(() => d(null), 2_000)),
    ]);
    open();
    say(!!elsewhere?.hash && !!hers?.hash && !!(await slow).hash, "another network, or another wallet, waits for nobody");
  }

  // ── signed here and sent by somebody else ──
  {
    const w = world();
    const got: Signed[] = [];
    const r = await signQuietly(WANT, by(w), async (signed) => {
      got.push(signed);
      return "written down";
    });
    const t = parseTransaction(got[0].raw as `0x02${string}`);
    say(
      r === "written down" && got.length === 1 && got[0].hash === keccak256(got[0].raw) && t.to === SHOP && t.value === WANT.value && t.nonce === 7 && w.asked.length === 1,
      "a cash-out is signed once and given on, with its id, and what comes back is the other's answer",
      r
    );
    say(w.sent.length === 0, "and nothing of it is sent from here", w.sent);

    let hands = 0;
    const thrown = await signQuietly(WANT, by(w), async () => {
      hands += 1;
      throw new Error("no answer");
    }).catch((e: Error) => e);
    say(
      thrown instanceof Error && !(thrown instanceof NotSent) && thrown.message === "no answer" && hands === 1 && w.asked.length === 2 && w.sent.length === 0,
      "where the other one fails, that is its own error, never a \"not sent\", and nothing is signed again",
      thrown
    );
    const stale = await signQuietly(WANT, by(w), async () => {
      hands += 1;
      throw new NotSent("nonce too low");
    }).catch((e: Error) => e);
    say(stale instanceof NotSent && hands === 2 && w.asked.length === 3, "not even where that would put it right", { stale, hands });
  }
  {
    let given = 0;
    const hand = async () => void (given += 1);
    const poor = world();
    poor.network.fill = async () => {
      throw rpc("insufficient funds for gas * price + value");
    };
    const p = await signQuietly(WANT, by(poor), hand).catch((e: Error) => e);
    const wrong = world();
    const x = await signQuietly(WANT, by(wrong, signedBy(me, { value: "0x1" })), hand).catch((e: Error) => e);
    const shut = world();
    const s = await signQuietly(WANT, by(shut, async () => Promise.reject(new Error("Unable to connect to wallet"))), hand).catch((e: Error) => e);
    say([p, x, s].every((e) => e instanceof NotSent) && given === 0 && poor.asked.length === 0, "turned away beforehand, signed wrongly or not at all: nothing is given on, and it says so", [p, x, s].map(String));
  }
  {
    const w = world();
    let done: (v: string) => void = () => {};
    const first = signQuietly(WANT, by(w), () => new Promise<string>((d) => (done = d)));
    const next = end({ ...WANT, value: 1n }, w);
    await new Promise((d) => setTimeout(d, 60));
    const waiting = w.filled;
    // Its bytes went out meanwhile, from somewhere else.
    w.nonce += 1;
    done("sent");
    const [a, b] = await Promise.all([first, next]);
    say(
      waiting === 1 && a === "sent" && !!b.hash && parseTransaction(w.sent[0] as `0x02${string}`).nonce === 8,
      "until the other one has ended, the wallet's next one waits, and then finds that number taken",
      { waiting, sent: w.sent.length }
    );
    const failing = signQuietly(WANT, by(w), async () => Promise.reject(new Error("no answer")));
    const after = end({ ...WANT, value: 2n }, w);
    await failing.catch(() => {});
    say(!!(await after).hash, "one that failed holds up nobody");
  }
  {
    // What our server uses to send what it was given: as many tries as it has time for.
    const raw = (await signedBy(me)({ to: SHOP, data: "0xabcdef01", value: "0x1", chainId: 4663, type: 2, nonce: "0x7", gasLimit: "0x5208", gas: "0x5208", maxFeePerGas: "0x1", maxPriorityFeePerGas: "0x0" })) as Hex;
    const tries = async (answers: Answer[], pauses: number[], looks = true, next?: number) => {
      const w = Object.assign(world(answers), { looks, next });
      const pause = async (ms: number) => void (w.paused += ms);
      const e = await handOver(raw, { from: me.address, nonce: 7 }, w.network, pause, pauses).catch((no: Error) => no);
      const { unread = null, unknown = null, late = null } = e instanceof NotSent ? e : {};
      return { w, e, unread, unknown, late };
    };
    const busy = rpc("Too Many Requests", 429);
    const one = await tries([busy, "takes it"], [0]);
    const three = await tries([busy, busy, "takes it"], [0, 700, 1_500]);
    say(one.w.sent.length === 1 && one.unread === true && three.e === keccak256(raw) && three.w.sent.length === 3 && three.w.paused === 2_200, "it is tried as often as the caller says, and no more", {
      one: one.w.sent.length,
      three: three.w.sent.length,
    });
    const no = await tries([rpc("insufficient funds for gas * price + value")], [0, 700]);
    const odd = Object.assign(new Error("RPC Request failed."), { name: "RpcRequestError", details: "tx pool is having a day" });
    const unknown = await tries([odd], [0, 700]);
    const lost = await tries(["loses it", busy], [0, 700], false);
    say(
      no.unread === false && unknown.unread === false && lost.e === keccak256(raw),
      "too busy to read it is not the same as not wanting it; and after one that got lost, neither is said",
      { no: no.unread, unknown: unknown.unread, lost: String(lost.e) }
    );
    const past = await tries([rpc("nonce too low: next nonce 8, tx nonce 7")], [0], true, 8);
    say(
      one.unknown === false && no.unknown === false && past.unknown === false && unknown.unknown === true,
      "words that nobody here knows are told apart from a clear no, for whoever can look again later",
      { busy: one.unknown, no: no.unknown, past: past.unknown, unknown: unknown.unknown }
    );
    const waits = await tries([rpc("replacement transaction underpriced")], [0], true, 8);
    say(past.late === true && no.late === false && unknown.late === false && waits.late === false, "and so is a turn that another one has had, not one that still waits for it", {
      past: past.late,
      no: no.late,
      waits: waits.late,
    });
    // Whether a node has them, apart from the id, which is also the answer where nobody can say.
    const has = async (answers: Answer[], over: Partial<ReturnType<typeof world>["network"]> = {}) => {
      const w = world(answers);
      Object.assign(w.network, over);
      const said: string[] = [];
      const e = await handOver(raw, { from: me.address, nonce: 7 }, w.network, async () => {}, [0, 700], async () => void (await new Promise((d) => setTimeout(d, 5)), said.push("taken"))).catch((no: Error) => no);
      return [said.join(), e === keccak256(raw)].join();
    };
    const silent = { has: async () => Promise.reject(new Error("nobody can say")), turn: async () => Promise.reject(new Error("nobody can say")) };
    const nobody = { has: async () => false, turn: async () => ({ has: false, next: 7 }) };
    const shown = { has: async () => true, turn: async () => ({ has: true, next: 8 }) };
    const used = rpc("nonce too low: next nonce 8, tx nonce 7");
    const taken = await Promise.all([has(["takes it"]), has([rpc("already known")]), has(["loses it", "takes it"], silent), has(["loses it", rpc("nope")], shown), has([used], shown)]);
    const open = await Promise.all([has(["loses it", "loses it"], silent), has(["loses it", rpc("insufficient funds for gas * price + value")], nobody), has([used], silent), has([busy, "loses it"], silent)]);
    const not = await Promise.all([has([busy, busy]), has([rpc("insufficient funds for gas * price + value")]), has([odd, odd], nobody)]);
    say(taken.every((t) => t === "taken,true") && open.every((t) => t === ",true") && not.every((t) => t === ",false"), "that a node has it is said only where one has said it or shown it, and before the answer is given", { taken, open, not });
    const full = ["txpool is full", "baseFee sub-pool is full", "fee too low", "out of capacity", "FeeTooLow, EffectivePriorityFeePerGas too low 0 < 1", "transaction gas price below minimum: gas tip cap 0, minimum needed 1"];
    const little = ["max fee per gas less than block base fee", "transaction underpriced", "replacement transaction underpriced", ...full].map((text) => offersTooLittle(new NotSent(text)));
    say(little.every(Boolean) && !["nonce too low: next nonce 8, tx nonce 7", "insufficient funds for gas * price + value"].some((text) => offersTooLittle(new NotSent(text))), "a no about the fee is told from every other one", little);
    const stale = ["nonce too low: next nonce 8, tx nonce 7", "nonce has already been used", "max fee per gas less than block base fee", "max priority fee per gas higher than max fee per gas", "replacement transaction underpriced", "transaction underpriced"].map((text) => wentStale(new NotSent(text)));
    say(
      stale.every(Boolean) && !["insufficient funds for gas * price + value", ...full].some((text) => wentStale(new NotSent(text))) && !wentStale(new Error("nonce too low")),
      "a fresh one would go through where the turn or the fee has moved, and only there. Not where a node had no room: it may have kept it",
      stale
    );
  }
  {
    const late = await within(new Promise<never>(() => {}), 20, () => new Error("late")).catch((e: Error) => e.message);
    const fine = await within(Promise.resolve(3), 20, () => new Error("late"));
    const no = await within(Promise.reject(new Error("no")), 20, () => new Error("late")).catch((e: Error) => e.message);
    say(late === "late" && fine === 3 && no === "no", "a time limit ends what never ends, and leaves the rest as it is");
  }

  // ── one node, over the line ──
  {
    interface Asked {
      method: string;
      params: unknown[];
    }
    const asked: Asked[] = [];
    let answer: (a: Asked) => { result: unknown } | { error: { code: number; message: string } } | null = () => null;
    const node = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        const q = JSON.parse(body) as Asked & { id: number };
        asked.push({ method: q.method, params: q.params });
        const a = answer(q);
        res.writeHead(a ? 200 : 502, { "content-type": "application/json" });
        res.end(a ? JSON.stringify({ jsonrpc: "2.0", id: q.id, ...a }) : "");
      });
    });
    await new Promise<void>((up) => node.listen(0, "127.0.0.1", up));
    const at = networkAt(`http://127.0.0.1:${(node.address() as AddressInfo).port}`);
    const about = (method: string) => asked.filter((a) => a.method === method).map((a) => a.params);
    const HASH = `0x${"7a".repeat(32)}` as const;

    answer = ({ method }) =>
      method === "eth_getTransactionCount"
        ? { result: "0x9" }
        : method === "eth_estimateGas"
          ? { result: "0x5208" }
          : method === "eth_getBlockByNumber"
            ? { result: { baseFeePerGas: "0x64", number: "0x1", transactions: [] } }
            : method === "eth_maxPriorityFeePerGas"
              ? { result: "0x3" }
              : { error: { code: -32601, message: `the method ${method} does not exist/is not available` } };
    const told = await at.fill(WANT);
    say(
      told.nonce === 9 && told.gas === 210_000n && told.maxPriorityFeePerGas === 3n && told.maxFeePerGas === 203n && about("eth_estimateGas").length === 0,
      "a node is asked for its turn and the fee, and not for a gas limit that is known. It may cost twice what it does now",
      { ...told, gas: String(told.gas), maxFeePerGas: String(told.maxFeePerGas), maxPriorityFeePerGas: String(told.maxPriorityFeePerGas) }
    );
    say((await at.fill({ ...WANT, chainId: 1 })).maxFeePerGas === 153n, "and on Ethereum, where twice would be dollars that lie there for nothing, half as much again");
    say(about("eth_getTransactionCount").every((p) => p[1] === "pending"), "its turn is after those that still wait", about("eth_getTransactionCount"));
    const guessed = await at.fill({ ...WANT, gas: undefined });
    const [call] = (about("eth_estimateGas")[0] ?? []) as { to?: string; value?: string; data?: string; from?: string }[];
    say(
      guessed.gas === 21_000n && call?.to === SHOP && call.value === "0x11c37937e08000" && call.data === WANT.data && call.from?.toLowerCase() === me.address.toLowerCase(),
      "and where it is not known, for this very call with this money in it",
      call
    );
    asked.length = 0;
    await at.fill({ ...MAKE, gas: undefined });
    say(!("to" in ((about("eth_estimateGas")[0] ?? [{ to: 1 }])[0] as object)), "a new contract is asked for without a receiver");

    asked.length = 0;
    answer = () => null;
    const lost = await at.send("0x1234").then(
      () => null,
      (e: Error) => e
    );
    say(lost !== null && about("eth_sendRawTransaction").length === 1, "bytes go to the node once for each time it is told to", about("eth_sendRawTransaction").length);

    answer = () => ({ result: null });
    const none = await at.has(HASH);
    answer = () => ({ result: { hash: HASH } });
    const there = await at.has(HASH);
    answer = () => ({ error: { code: -32602, message: "Archive requests require a personal token. Get one at: https://example.test" } });
    const bnb = await at.has(HASH);
    answer = () => ({ error: { code: -32602, message: "invalid argument 0" } });
    const odd = await at.has(HASH).catch(() => "nobody can say");
    say(none === false && there === true && bnb === false && odd === "nobody can say", "a transaction it does not have is not there, in BNB's words as well; any other answer says nothing", {
      none,
      there,
      bnb,
      odd,
    });
    node.close();
    node.closeAllConnections();
  }

  // ── the wallet's own screen is off, everywhere ──
  {
    const kit = (JSON.parse(readFileSync("node_modules/@privy-io/react-auth/package.json", "utf8")) as { version: string }).version;
    say(kit === "3.25.0", "react-auth is the version this was read from. If not: read again what its send does outside its `try` when no screen is shown", kit);

    const bare = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
    const host = bare(readFileSync("src/lib/privy/PrivySdkHost.tsx", "utf8"));
    say(
      /const PRIVY_CONFIG = \{[\s\S]*?embeddedWallets: \{(?:[^{}]|\{[^{}]*\})*showWalletUIs: false,/.test(host),
      "no wallet screen: it is switched off for the whole app, whatever Privy's dashboard says"
    );
    const files = execFileSync("find", ["src", "-name", "*.ts", "-o", "-name", "*.tsx"], { encoding: "utf8" }).split("\n").filter(Boolean);
    const names = files.filter((f) => !f.includes(".check.") && /showWalletUIs/.test(bare(readFileSync(f, "utf8"))));
    const said = (how: RegExp) => (host.match(how) ?? []).length;
    say(
      JSON.stringify(names) === '["src/lib/privy/PrivySdkHost.tsx"]' && said(/showWalletUIs/g) === said(/showWalletUIs: false[,;]/g),
      "and nothing switches it on again for itself",
      names
    );
    const own = host.match(/sendEvmTx\(/g) ?? [];
    say(
      own.length === 1 && /sendEvmTx\([\s\S]{0,700}?\{ address: want\.from, sponsor: true \}/.test(host),
      "Privy sends an EVM transaction itself only where Sigma pays the network; its own send can hang for ever without its screen",
      own.length
    );
  }

  clearInterval(awake);
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
