// A reward is paid once: the real POST /api/affiliates/claim and the hourly job's look at
// what it left, on a pretend node and a pretend pair of tables.
//
// The node loses answers, refuses, lags, forgets, lands late, or never. The database
// stops answering before a write or after it. Every story ends with the same sum: what
// reached the friend's wallet is what their rewards say was paid, and nothing is gone.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/referralClaim.check.ts

import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";

let passed = 0;
const failed: string[] = [];
const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x));
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed.push(what);
  process.stdout.write(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${text(got)}`}\n`);
};
const section = (title: string) => process.stdout.write(`\n${title}\n`);

// The route waits in seconds. Here they pass fifty times as fast.
const clock = globalThis.setTimeout;
globalThis.setTimeout = ((work: () => void, ms = 0, ...rest: unknown[]) => clock(work, ms / 50, ...(rest as []))) as typeof setTimeout;

/* ───────────── a pretend node ───────────── */

/** Slots run ahead of blocks. None is empty here (askLater.check.ts has those). */
const AHEAD = 5_000;
type Sent = { tx: string; micro: bigint; to: string; times: number; at: number; lands: number | null };
/** Every block has two others in it. */
const landedIn = (slot: number) => [`${slot}a`, `${slot}b`];
const usual = () => ({
  /** Blocks that pass each time somebody asks. */
  pace: 1,
  /** A transfer sent from now on is on chain after this many blocks. Null: never. */
  lands: 2 as number | null,
  fails: false,
  /** "lost": taken, and the connection drops. "gone": it never arrives. "refused": turned
   *  away. "passed on": turned away by one node, and on its way through another. */
  send: "ok" as "ok" | "lost" | "refused" | "passed on" | "gone" | "busy",
  /** What trying it out comes to. */
  tried: "ok" as "ok" | "fails" | "lost",
  /** It is asked for the newest block, and gives the same one again. */
  stands: null as { blockhash: string; lastValidBlockHeight: number } | null,
  /** The node that is asked for a transfer is this many slots behind the one that knows the height. */
  behind: 0,
  /** The oldest slot it has kept. */
  since: 0,
  /** Its records answer nothing, and it doesn't say so. */
  silent: false,
  down: false,
  float: 1_000_000_000n as bigint | null,
});
let node = usual();
let height = 1_000;
let sent: Sent[] = [];
let asked: string[] = [];
/** The blockhashes it gave out, and the last block each is good for. */
let hashes = new Map<string, number>();

const onChain = (s: Pick<Sent, "at" | "lands">) => s.lands !== null && height >= s.at + s.lands;
const wallet = Keypair.generate().publicKey.toBase58();
const hot = Keypair.generate();
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const THEIRS = getAssociatedTokenAddressSync(USDC, new PublicKey(wallet)).toBase58();

type Reply = { result: unknown } | { error: { code: number; message: string } } | "drop" | { status: number };
function answer(method: string, params: unknown[]): Reply {
  asked.push(method);
  if (node.down) return "drop";
  const context = { slot: height + AHEAD, apiVersion: "2" };
  switch (method) {
    case "getTokenAccountBalance":
      return node.float === null
        ? { error: { code: -32602, message: "Invalid param: could not find account" } }
        : { result: { context, value: { amount: String(node.float), decimals: 6, uiAmount: 1, uiAmountString: "1" } } };
    case "getLatestBlockhash": {
      const value = node.stands ?? { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: height + 150 };
      hashes.set(value.blockhash, value.lastValidBlockHeight);
      return { result: { context, value } };
    }
    case "simulateTransaction":
      if (node.tried === "lost") return "drop";
      return { result: { context, value: { err: node.tried === "fails" ? { InstructionError: [2, { Custom: 1 }] } : null, logs: [], unitsConsumed: 1, accounts: null, returnData: null } } };
    case "sendTransaction": {
      const no = { error: { code: -32002, message: "Transaction simulation failed: Blockhash not found" } };
      if (node.send === "refused") return no;
      if (node.send === "busy") return { status: 503 };
      if (node.send === "gone") return "drop";
      const tx = VersionedTransaction.deserialize(Buffer.from(String(params[0]), "base64"));
      if (!(height <= (hashes.get(tx.message.recentBlockhash) ?? 0))) return no;
      const keys = tx.message.staticAccountKeys;
      const last = tx.message.compiledInstructions[tx.message.compiledInstructions.length - 1];
      const id = bs58.encode(tx.signatures[0]);
      const was = sent.find((s) => s.tx === id);
      if (was) was.times++;
      else sent.push({ tx: id, micro: Buffer.from(last.data).readBigUInt64LE(1), to: keys[last.accountKeyIndexes[1]].toBase58(), times: 1, at: height, lands: node.lands });
      return node.send === "lost" ? "drop" : node.send === "passed on" ? no : { result: id };
    }
    case "getBlocks": {
      const [from, to] = params as [number, number];
      const last = Math.min(to, height + AHEAD);
      const first = Math.max(from, node.since);
      return { result: Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i) };
    }
    case "getBlock": {
      const [slot, { transactionDetails }] = params as [number, { transactionDetails: string }];
      if (slot < node.since) return { error: { code: -32001, message: "Block cleaned up, does not exist on node" } };
      const block = { blockhash: "x", previousBlockhash: "y", parentSlot: slot - 1, blockTime: null, blockHeight: slot - AHEAD };
      return { result: transactionDetails === "none" ? block : { ...block, signatures: landedIn(slot) } };
    }
    case "getSignatureStatuses": {
      height += node.pace;
      const seen = (params[0] as string[]).map((id) => {
        const s = sent.find((x) => x.tx === id) ?? (/^\d+[ab]$/.test(id) ? { at: parseInt(id) - AHEAD, lands: 0 } : undefined);
        if (!s || !onChain(s) || s.at + AHEAD < node.since || node.silent || node.behind > 0) return null;
        return { slot: s.at + AHEAD, confirmations: null, err: node.fails ? { InstructionError: [1, { Custom: 1 }] } : null, status: {}, confirmationStatus: "finalized" };
      });
      return { result: { context: { ...context, slot: height + AHEAD - node.behind }, value: seen } };
    }
    case "getEpochInfo":
      return { result: { absoluteSlot: height + AHEAD, blockHeight: height, epoch: 1, slotIndex: 1, slotsInEpoch: 432_000, transactionCount: 1 } };
    default:
      return { error: { code: -32601, message: `nobody should ask for ${method}` } };
  }
}
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    const ask = JSON.parse(body) as { id: string; method: string; params?: unknown[] };
    const said = answer(ask.method, ask.params ?? []);
    if (said === "drop") return void res.destroy();
    if ("status" in said) return void res.writeHead(said.status).end("no");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id: ask.id, ...said }));
  });
});

/* ───────────── a pretend pair of tables ───────────── */

type Payout = { id: string; payeeId: string; status: string; amountUsdCents: number; externalId: string | null; paidAt: Date | null };
type Note = { v: 1; userId: string; microUsd: string; state: string; tx?: string; till?: number; at?: string };
type Order = { id: string; state: string; note: Note };
let tables = { payouts: [] as Payout[], orders: [] as Order[] };
/** What goes wrong with the nth write from now: before it is kept, or only its answer. */
let trouble: { before?: number; after?: number } = {};
let writes = 0;
/** Somebody else's claim gets in between a read and a write. */
let between: (() => void) | null = null;

type Where = { id?: { in: string[] }; payeeId?: string; status: string; externalId?: string | null | { contains: string } };
const fits = (p: Payout, w: Where) =>
  (!w.id || w.id.in.includes(p.id)) &&
  (w.payeeId === undefined || p.payeeId === w.payeeId) &&
  p.status === w.status &&
  (w.externalId === undefined || (w.externalId === null || typeof w.externalId === "string" ? p.externalId === w.externalId : (p.externalId ?? "").includes(w.externalId.contains)));

type Sql = { sql: string; values: unknown[] };
/** A statement by its words, and its values in the order they stand in it. */
const flat = (q: Sql) => q.sql.replace(/\s+/g, " ").trim();
function clientOf(t: () => typeof tables) {
  return {
    affiliatePayout: {
      findMany: async ({ where, distinct }: { where: Where; distinct?: string[] }) => {
        const hit = t().payouts.filter((p) => fits(p, where)).map((p) => ({ ...p }));
        return distinct ? hit.filter((p, i) => hit.findIndex((q) => q.payeeId === p.payeeId && q.externalId === p.externalId) === i) : hit;
      },
      count: async ({ where }: { where: Where }) => t().payouts.filter((p) => fits(p, where)).length,
      updateMany: async ({ where, data }: { where: Where; data: Partial<Payout> }) => {
        const hit = t().payouts.filter((p) => fits(p, where));
        hit.forEach((p) => Object.assign(p, data));
        return { count: hit.length };
      },
    },
    $queryRaw: async (q: Sql) => {
      const said = flat(q);
      if (/^SELECT "id", .* AS "micro" FROM "CrossChainIntent" WHERE "state" IN \('FILLED', 'PARTIAL'\) AND .*->>'userId' = \? AND .*->>'state' = 'owed'$/.test(said)) {
        const [userId] = q.values;
        return t().orders.filter((o) => ["FILLED", "PARTIAL"].includes(o.state) && o.note.userId === userId && o.note.state === "owed").map((o) => ({ id: o.id, micro: BigInt(o.note.microUsd) }));
      }
      if (/^SELECT DISTINCT .* FROM "CrossChainIntent" WHERE .*->>'state' = 'processing' AND (.*->>'userId' = \?|TRUE)$/.test(said)) {
        const [userId] = q.values;
        const rows = t().orders.filter((o) => o.note.state === "processing" && (userId === undefined || o.note.userId === userId));
        return [...new Map(rows.map(({ note: { userId: whose, tx, till } }) => [tx, { userId: whose, tx, till }])).values()];
      }
      throw new Error(`a statement nobody here knows: ${said}`);
    },
    $executeRaw: async (q: Sql) => {
      const said = flat(q);
      if (/^UPDATE "CrossChainIntent" SET "quote" = jsonb_set\("quote", '\{referral\}', .* \|\| \?::jsonb\) WHERE "id" = ANY\(\?::text\[\]\) AND .*->>'state' = 'owed'$/.test(said)) {
        const [now, ids] = q.values as [string, string[]];
        const hit = t().orders.filter((o) => ids.includes(o.id) && o.note.state === "owed");
        hit.forEach((o) => (o.note = { ...o.note, ...(JSON.parse(now) as Partial<Note>) }));
        return hit.length;
      }
      if (/^UPDATE "CrossChainIntent" SET "quote" = jsonb_set\("quote", '\{referral\}', \(.* - \?::text\[\]\) \|\| \?::jsonb\) WHERE .*->>'userId' = \? AND .*->>'tx' = \? AND .*->>'state' = 'processing'$/.test(said)) {
        const [over, now, userId, tx] = q.values as [string[], string, string, string];
        const hit = t().orders.filter((o) => o.note.userId === userId && o.note.tx === tx && o.note.state === "processing");
        hit.forEach((o) => (o.note = { ...(Object.fromEntries(Object.entries(o.note).filter(([k]) => !over.includes(k))) as Note), ...(JSON.parse(now) as Partial<Note>) }));
        return hit.length;
      }
      throw new Error(`a statement nobody here knows: ${said}`);
    },
  };
}
(globalThis as { prisma?: unknown }).prisma = {
  ...clientOf(() => tables),
  $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
    between?.();
    between = null;
    const copy = structuredClone(tables);
    const out = await work(clientOf(() => copy));
    const n = ++writes;
    if (n === trouble.before) throw new Error("the connection is gone");
    tables = copy;
    if (n === trouble.after) throw new Error("the connection is gone");
    return out;
  },
};

/* ───────────── the server ───────────── */

const ME = { id: "friend", embeddedWalletAddress: wallet as string | null, walletAddress: null as string | null };
const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("@/lib/auth", { requireUser: async () => ({ ...ME }) });
stand("@/lib/rateLimit", { rateLimit: async () => ({ ok: true }), rateLimited: () => new Response(null, { status: 429 }) });

let logged: string[] = [];
for (const k of ["warn", "error"] as const) console[k] = (...a: unknown[]) => void logged.push(a.map(String).join(" "));

type Body = { error?: string; status?: string; signature?: string; claimedCents?: number; payouts?: number; pendingCents?: number };
async function claim(): Promise<{ status: number; body: Body }> {
  const { POST } = load("@/app/api/affiliates/claim/route") as { POST: () => Promise<Response> };
  const res = await POST();
  return { status: res.status, body: (await res.json()) as Body };
}
/** The hourly job's part of it. */
async function hour(): Promise<number> {
  const { closeOpenClaims } = load("@/lib/referralClaim") as typeof import("@/lib/referralClaim");
  const { getConnection } = load("@/lib/solanaConfig") as typeof import("@/lib/solanaConfig");
  return closeOpenClaims(getConnection());
}

/** $7.02 for a subscription, $9 and $9 for two trades; and somebody else's. */
function owed() {
  const plan = (id: string, payeeId: string, cents: number): Payout => ({ id, payeeId, status: "pending", amountUsdCents: cents, externalId: null, paidAt: null });
  const order = (id: string, userId: string, microUsd: string, state = "FILLED"): Order => ({ id, state, note: { v: 1, userId, microUsd, state: "owed" } });
  tables = {
    payouts: [plan("p1", ME.id, 702), plan("p9", "other", 1_980)],
    orders: [order("o1", ME.id, "9000000"), order("o2", ME.id, "9000000", "PARTIAL"), order("o3", ME.id, "5000000", "SOURCE_SUBMITTED"), order("o9", "other", "4000000")],
  };
  node = usual();
  ME.embeddedWalletAddress = wallet;
  sent = [];
  hashes = new Map();
  asked = [];
  logged = [];
  trouble = {};
  writes = 0;
  between = null;
}
const MINE = 25_020_000n;

const plans = () => tables.payouts.filter((p) => p.payeeId === ME.id);
const trades = () => tables.orders.filter((o) => o.note.userId === ME.id && o.state !== "SOURCE_SUBMITTED");
const states = () => [...new Set([...plans().map((p) => p.status), ...trades().map((o) => (o.note.state === "owed" ? "pending" : o.note.state))])].join("+");
const sumIn = (state: string) =>
  plans().filter((p) => p.status === state).reduce((n, p) => n + BigInt(p.amountUsdCents) * 10_000n, 0n) +
  trades().filter((o) => (o.note.state === "owed" ? "pending" : o.note.state) === state).reduce((n, o) => n + BigInt(o.note.microUsd), 0n);
/** What is in the friend's wallet. */
const arrived = () => sent.filter((s) => onChain(s) && !node.fails && s.to === THEIRS).reduce((n, s) => n + s.micro, 0n);
/** What reached them is what is written as paid; nothing under way is left over; and
 *  nobody else's rewards moved. */
function square(what: string, total = MINE) {
  const others = tables.payouts[1].status === "pending" && tables.orders[3].note.state === "owed" && tables.orders[2].note.state === "owed";
  const got = { arrived: arrived(), paid: sumIn("paid"), pending: sumIn("pending"), processing: sumIn("processing"), others };
  say(got.arrived === got.paid && got.paid + got.pending === total && got.processing === 0n && others, `${what}: what arrived is what is paid`, got);
}
/** Until nothing is open. What an open claim is waiting for comes within the minute. */
async function inTheEnd() {
  for (let i = 0; i < 200 && (await hour()) > 0; i++);
}

async function main() {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.NEXT_PUBLIC_SOLANA_NETWORK = "mainnet-beta";
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.REFERRAL_PAYOUTS_SECRET_KEY = JSON.stringify([...hot.secretKey]); // made a moment ago, for here

  section("a claim");
  owed();
  let r = await claim();
  say(r.status === 200 && r.body.claimedCents === 2_502 && r.body.payouts === 3 && r.body.signature === sent[0]?.tx, "pays both kinds in one transfer", r);
  say(sent.length === 1 && sent[0].micro === MINE && sent[0].to === THEIRS, "of the whole sum, to their own account", sent);
  say(plans()[0].externalId === r.body.signature && plans()[0].paidAt !== null, "and the payout has its receipt", plans());
  say(trades().every((o) => o.note.tx === r.body.signature && o.note.at && o.note.till === undefined), "the shares too, and nothing more of the way there", trades());
  say(!asked.some((m) => /subscribe/i.test(m)) && logged.length === 0, "nothing but plain questions, and nothing in the log", { asked: [...new Set(asked)], logged });
  square("once it is there");
  r = await claim();
  say(r.status === 400 && r.body.error === "MINIMUM_NOT_MET" && r.body.pendingCents === 0 && sent.length === 1, "a second one has nothing to pay", r);

  section("what goes wrong on the way out");
  for (const [what, tried] of [["it would fail", "fails"], ["nobody can say whether it would", "lost"]] as const) {
    owed();
    node.tried = tried;
    r = await claim();
    say(r.status === 502 && r.body.error === "CLAIM_SEND_FAILED" && sent.length === 0 && writes === 0, `${what}: nothing is taken and nothing is sent`, { r, writes });
    square(what);
    node.tried = "ok";
    r = await claim();
    say(r.status === 200, "the next try pays", r);
    square("after the next try");
  }

  for (const [what, send, status] of [
    ["taken, and the answer lost: the chain has it", "lost", 200],
    ["turned away by one node, and sent on by another: the chain has it", "passed on", 200],
    ["turned away by all of them, for as long as it could land", "refused", 502],
    ["a gateway that is down, for as long as it could land", "busy", 502],
  ] as const) {
    owed();
    node.send = send;
    if (status === 502) node.pace = 20;
    r = await claim();
    say(r.status === status, what, r);
    if (status === 502) say(plans()[0].externalId === null && trades().every((o) => o.note.tx === undefined), "and no reward names it any more", tables);
    square(send);
  }

  owed();
  node.send = "gone";
  node.pace = 20;
  r = await claim();
  say(r.status === 502 && states() === "pending", "never arrived, and too late now: owed again", r);
  square("never arrived");

  owed();
  node.fails = true;
  r = await claim();
  say(r.status === 502 && states() === "pending", "on chain and failed there: owed again", r);
  square("failed there");

  section("the answer that takes too long");
  owed();
  node.pace = 0; // the chain stands still
  r = await claim();
  say(r.status === 202 && r.body.status === "processing" && r.body.signature === sent[0].tx, "is told as one that is under way", r);
  say(states() === "processing" && plans()[0].externalId?.startsWith(`${sent[0].tx}@`) === true && trades().every((o) => o.note.tx === sent[0].tx && o.note.till === height + 150), "and each of its rewards names the transfer", tables);
  r = await claim();
  say(r.status === 409 && r.body.error === "CLAIM_IN_PROGRESS" && sent.length === 1, "another claim meanwhile pays nothing", r);
  node.pace = 1;
  await inTheEnd();
  say(states() === "paid" && plans()[0].externalId === sent[0].tx, "the hourly job finds it paid", tables);
  square("found by the hourly job");

  owed();
  node.pace = 0;
  await claim();
  tables.payouts.push({ id: "p2", payeeId: ME.id, status: "pending", amountUsdCents: 1_980, externalId: null, paidAt: null });
  node.pace = 1;
  node.lands = 10;
  r = await claim();
  say(r.status === 200 && r.body.claimedCents === 1_980 && sent.length === 2, "what was earned since is claimed on its own", r);
  await inTheEnd();
  square("two claims side by side", MINE + 19_800_000n);

  owed();
  node.pace = 0;
  node.lands = null;
  await claim();
  node.pace = 30;
  node.lands = 1;
  r = await claim();
  for (let i = 0; i < 20 && r.status === 409; i++) r = await claim();
  say(r.status === 200 && sent.length === 2 && sent[1].micro === MINE, "one that never got there is ended by the next claim, which pays all of it", { r, sent });
  square("the second transfer alone");

  owed();
  node.pace = 0;
  await claim();
  node.fails = true;
  node.pace = 1;
  await inTheEnd();
  say(states() === "pending", "found on chain and failed there: owed again", states());
  square("found failed");

  owed();
  const theirs = { ...tables.payouts[1], status: "processing", externalId: `another@${height + 9_999}` };
  tables.payouts[1] = { ...theirs };
  r = await claim();
  say(r.status === 200 && text(tables.payouts[1]) === text(theirs), "the end of one says nothing of somebody else's", tables.payouts);

  section("a node that can't say");
  owed();
  node.pace = 0;
  node.lands = null;
  await claim();
  node.pace = 200;
  node.behind = 1_000;
  say((await hour()) === 1 && states() === "processing", "one that is behind is not believed", states());
  node.behind = 0;
  node.since = sent[0].at + AHEAD + 2;
  say((await hour()) === 1 && states() === "processing", "nor one whose records begin after the first block it could be in", states());
  node.since = 0;
  node.silent = true;
  say((await hour()) === 1 && states() === "processing", "nor one that finds nothing at all in them", states());
  node.silent = false;
  node.down = true;
  say((await hour()) === 1 && states() === "processing" && logged.some((l) => l.includes("stays open")), "nor one that does not answer", { states: states(), logged });
  node.down = false;
  say((await hour()) === 0 && states() === "pending", "one that has seen it all is", states());
  square("never on chain");

  owed();
  node.pace = 0;
  await claim();
  node.pace = 200;
  node.since = sent[0].at + AHEAD + 3;
  say((await hour()) === 1 && states() === "processing", "it was paid, by a node that has lost it: not owed again", states());
  node.since = 0;
  await inTheEnd();
  square("paid, and found once the node has it");

  section("a server that stops in the middle");
  for (const [what, t] of [
    ["before its rewards are written down", { before: 1 }],
    ["after that, with the answer lost", { after: 1 }],
    ["before the payment is written down", { before: 2 }],
    ["after that, with the answer lost", { after: 2 }],
  ] as const) {
    owed();
    trouble = t;
    r = await claim();
    say((t as { before?: number; after?: number }).before === 1 || (t as { after?: number }).after === 1 ? r.status === 502 && sent.length === 0 : r.status === 200 && sent.length === 1, `${what}: ${r.status}`, { r, sent });
    trouble = {};
    node.pace = 30;
    await inTheEnd();
    square(what);
    node.pace = 1;
    const before = sent.length;
    r = await claim();
    say(before === 0 ? r.status === 200 && sent.length === 1 : r.status === 400 && sent.length === 1, "and a claim after it pays what is left", r);
    square("after that claim");
  }
  owed();
  node.send = "refused";
  node.pace = 20;
  trouble = { before: 2 };
  r = await claim();
  say(r.status === 502 && states() === "processing" && logged.some((l) => l.includes("not written down")), "turned away, and not written back: they still name it", { r, states: states() });
  trouble = {};
  node.send = "ok";
  node.pace = 30;
  await inTheEnd();
  say(states() === "pending", "so they come back", states());
  square("turned away and not written back");

  section("two at once");
  owed();
  const both = await Promise.all([claim(), claim()]);
  say(both.map((x) => x.status).sort().join() === "200,409" && sent.length === 1, "one pays, the other is told that one is on its way", both);
  square("two at once");
  owed();
  between = () => {
    tables.orders[1].note = { ...tables.orders[1].note, state: "processing", tx: "another", till: 999_999 };
  };
  r = await claim();
  say(r.status === 409 && sent.length === 0 && plans()[0].status === "pending" && tables.orders[0].note.state === "owed", "one share gone to another claim: none of them is taken", { r, tables });
  owed();
  between = () => {
    tables.payouts[0] = { ...tables.payouts[0], status: "processing", externalId: "another@999999" };
  };
  r = await claim();
  say(r.status === 409 && sent.length === 0 && trades().every((o) => o.note.state === "owed"), "one payout gone to another claim: the same", { r, tables });

  owed();
  // A node that stands still, and a claim of the same sum while the last is under way.
  node.stands = { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: height + 150 };
  node.pace = 0;
  await claim();
  tables.payouts.push({ id: "p2", payeeId: ME.id, status: "pending", amountUsdCents: 2_502, externalId: null, paidAt: null });
  await claim();
  say(sent.length === 2 && sent[0].tx !== sent[1].tx, "two of the same sum in the same block are two transfers", sent);
  node.pace = 1;
  await inTheEnd();
  square("both of them", MINE * 2n);

  section("who can't be paid");
  owed();
  tables.payouts[0].amountUsdCents = 99;
  tables.orders[1].note.microUsd = "0";
  r = await claim();
  say(r.status === 400 && r.body.error === "MINIMUM_NOT_MET" && r.body.pendingCents === 999 && sent.length === 0, "$9.99 waits", r);
  tables.payouts[0].amountUsdCents = 100;
  r = await claim();
  say(r.status === 200 && r.body.claimedCents === 1_000, "$10 goes", r);
  for (const [what, set, status, error] of [
    ["the payouts wallet has too little", () => (node.float = MINE - 1n), 503, "PAYOUTS_UNDERFUNDED"],
    ["it has no account", () => (node.float = null), 503, "PAYOUTS_UNDERFUNDED"],
    ["no wallet yet", () => (ME.embeddedWalletAddress = null), 400, "NO_PAYOUT_WALLET"],
    ["an address no wallet can have", () => (ME.embeddedWalletAddress = THEIRS), 400, "NO_PAYOUT_WALLET"],
  ] as const) {
    owed();
    set();
    r = await claim();
    say(r.status === status && r.body.error === error && sent.length === 0 && writes === 0, `${what}: nothing is taken`, { r, writes });
    square(what);
  }

  section("older ones");
  owed();
  tables.payouts[0] = { ...tables.payouts[0], status: "processing" };
  await hour();
  const { unnamedClaims } = load("@/lib/referralClaim") as typeof import("@/lib/referralClaim");
  say(tables.payouts[0].status === "processing" && (await unnamedClaims()) === 1, "one without a transfer on it is nobody's to guess, and is counted", tables.payouts[0]);

  process.stdout.write(`\n${passed} passed, ${failed.length} failed\n`);
  for (const f of failed) process.stdout.write(`  failed: ${f}\n`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => {
  process.stdout.write(`the check itself broke: ${(e as Error).stack}\n`);
  process.exit(1);
});
