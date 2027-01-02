// Nobody is told that an old transaction never landed by a node that wouldn't know.
//
// The real web3.js Connection over a pretend node: a chain with empty slots in it, and a
// node that was restarted, whose archive is silent, or that loses an answer now and then.
//
// Run: npx tsx src/lib/solana/askLater.check.ts

import { Connection } from "@solana/web3.js";
import { askLater } from "./askLater";

let passed = 0;
const failed: string[] = [];
function say(ok: boolean, what: string, got?: unknown) {
  if (ok) passed++;
  else failed.push(what);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

/* ───────────── the chain, and what this node has of it ───────────── */

interface World {
  /** How far the chain is. */
  height: number;
  /** Every so many slots one stays empty. */
  gaps: number;
  /** Where ours landed. Null: it never did. */
  landed: number | null;
  /** Blocks this node has no records of: it was being restarted. */
  hole: [number, number] | null;
  /** Blocks it is asked for come out of an archive, which has them all. */
  archive: boolean;
  /** So many looks miss ours alone. */
  misses: number;
  /** Its archive finds nothing and doesn't say so. */
  silent: boolean;
  /** How often a single look into it comes back empty. */
  loses: number;
  /** It kept the votes. */
  votes: boolean;
  /** So many blocks are in its mind, counted from the newest. */
  mind: number;
}
const base: World = { height: 0, gaps: 10, landed: null, hole: null, archive: false, misses: 0, silent: false, loses: 0, votes: true, mind: 300 };
let world: World = base;
let calls = 0;

const slotOf = (height: number) => 90_000 + height + Math.floor(height / world.gaps);
const heightAt = (slot: number) => {
  for (let h = Math.max(0, Math.floor((slot - 90_000) * (1 - 1 / world.gaps)) - 2); slotOf(h) <= slot; h++) if (slotOf(h) === slot) return h;
  return null;
};
const OURS = "1".repeat(64);
const PER_BLOCK = 1_234;
const nameOf = (height: number, i: number) => `${height}x${i}`;
/** Nine of ten are, one here and one there. */
const isVote = (height: number, i: number) => Math.abs(Math.sin(height * 12.9898 + i * 78.233) * 43_758.5453) % 1 > 0.1;
const inHole = (height: number) => world.hole !== null && height >= world.hole[0] && height <= world.hole[1];

/** Is what landed there known to this node? */
function knows(height: number, history: boolean): boolean {
  if (height > world.height) return false;
  // The last ones are in its mind, whatever its records hold.
  if (world.height - height < world.mind) return true;
  return history && !inHole(height) && !world.silent && Math.random() >= world.loses;
}
function answer(method: string, params: unknown[]): unknown {
  calls++;
  const context = { slot: slotOf(world.height) };
  switch (method) {
    case "getEpochInfo":
      return { absoluteSlot: slotOf(world.height), blockHeight: world.height, epoch: 1, slotIndex: 1, slotsInEpoch: 432_000, transactionCount: 1 };
    case "getBlocks": {
      const [from, to] = params as [number, number];
      const out: number[] = [];
      for (let slot = from; slot <= to; slot++) {
        const height = heightAt(slot);
        if (height !== null && height <= world.height && (world.archive || !inHole(height))) out.push(slot);
      }
      return out;
    }
    case "getBlock": {
      const [slot, how] = params as [number, { transactionDetails: string }];
      const blockHeight = heightAt(slot);
      if (blockHeight === null || (!world.archive && inHole(blockHeight))) throw new Error(`Slot ${slot} was skipped, or missing due to ledger jump to recent snapshot`);
      const block = { blockhash: "x", previousBlockhash: "y", parentSlot: slot - 1, blockTime: null, blockHeight };
      return how.transactionDetails === "none" ? block : { ...block, signatures: Array.from({ length: PER_BLOCK }, (_, i) => nameOf(blockHeight, i)) };
    }
    case "getSignatureStatuses": {
      const [ids, how] = params as [string[], { searchTransactionHistory?: boolean }?];
      const value = ids.map((id) => {
        const [height, i] = id === OURS ? [world.landed, null] : (id.split("x").map(Number) as [number, number]);
        if (height === null || (!world.votes && i !== null && isVote(height, i)) || !knows(height, how?.searchTransactionHistory === true)) return null;
        if (id === OURS && world.misses-- > 0) return null;
        return { slot: slotOf(height), confirmations: null, err: null, status: { Ok: null }, confirmationStatus: "finalized" };
      });
      return { context, value };
    }
    default:
      throw new Error(`nobody should ask for ${method}`);
  }
}
const connection = new Connection("http://a.node", {
  commitment: "confirmed",
  disableRetryOnRateLimit: true,
  fetch: (async (_: unknown, init: { body: string }) => {
    const { id, method, params } = JSON.parse(init.body) as { id: string; method: string; params?: unknown[] };
    let said: object;
    try {
      said = { result: answer(method, params ?? []) };
    } catch (e) {
      said = { error: { code: -32007, message: (e as Error).message } };
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, ...said }), { headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch,
});

/** The last block ours can name, and what the node says of it. */
const LAST = 20_000;
type Said = "landed" | "never" | "open" | "can't tell";
async function ask(set: Partial<World>): Promise<Said> {
  world = { ...base, ...set };
  calls = 0;
  try {
    const told = await askLater(connection, OURS, LAST);
    return told === null ? "open" : told.landed ? "landed" : "never";
  } catch (e) {
    if (!/can't tell|skipped/.test((e as Error).message)) throw e;
    return "can't tell";
  }
}

async function main() {
  const soon = LAST + 60;
  const nextDay = LAST + 216_000;

  for (const [when, height] of [["a minute after its last block", soon], ["the next day", nextDay]] as const) {
    let got = await ask({ height, landed: LAST - 80 });
    say(got === "landed", `${when}: it landed`, got);
    got = await ask({ height, landed: LAST + 1 });
    say(got === "landed", `${when}: in the last block there was for it`, got);
    got = await ask({ height, landed: LAST - 149, misses: 3 });
    say(got === "landed", `${when}: in the first, and missed by three looks`, got);
    got = await ask({ height });
    say(got === "never", `${when}: it never did`, got);
    say(calls <= 30, `${when}: in no more than 30 questions`, calls);
    got = await ask({ height, votes: false });
    say(got === "never", `${when}: nor by a node that keeps no votes`, got);
    got = await ask({ height, gaps: 4 });
    say(got === "never", `${when}: nor where every fifth slot is empty`, got);
  }
  let got = await ask({ height: LAST });
  say(got === "open", "before its last block it can still land", got);

  for (const landed of [LAST - 80, null]) {
    const what = landed === null ? "it never landed" : "it landed";
    for (const archive of [false, true]) {
      for (const [where, hole] of [
        ["that it falls into", [LAST - 900, LAST + 900]],
        ["that begins after the first block it could be in", [LAST - 148, LAST + 900]],
        ["that ends before the last", [LAST - 900, LAST]],
      ] as const) {
        got = await ask({ height: nextDay, landed, archive, hole: [...hole] });
        say(got === "can't tell", `a restarted node with a hole ${where}${archive ? ", and blocks from elsewhere" : ""}: can't tell (${what})`, got);
      }
    }
    got = await ask({ height: nextDay, landed, silent: true });
    say(got === "can't tell", `a silent archive: can't tell (${what})`, got);
  }

  for (const [what, landed, hole] of [
    ["first", LAST - 149, [LAST - 900, LAST - 149]],
    ["last", LAST + 1, [LAST + 1, LAST + 900]],
  ] as const) {
    got = await ask({ height: nextDay, landed, hole: [...hole] });
    say(got === "can't tell", `it landed in the ${what} block it could be in, and that is the end of the hole: can't tell`, got);
  }

  // The end of that minute is still in its mind, and the beginning is not: a hole between the
  // two is seen in neither of them.
  const past: string[] = [];
  for (let age = 0; age <= 700; age += 7) {
    for (const mind of [300, 331]) {
      got = await ask({ height: LAST + 1 + age, landed: LAST - 80, hole: [LAST - 120, LAST + 900], mind });
      // Ours is in its mind itself for so long.
      if (got !== (age + 81 < mind ? "landed" : "can't tell")) past.push(`${age} blocks later, ${mind} in its mind: ${got}`);
    }
  }
  say(past.length === 0, "a hole in the middle of it, at any time in the minutes after: never a 'never'", past);
  got = await ask({ height: LAST + 1 + 149 });
  say(got === "never", "a minute after its last block a sound node can tell", got);
  got = await ask({ height: LAST + 1 + 400 });
  say(got === "never", "and so it can from three minutes on", got);

  // Whatever is wrong with the node, what it says is never wrong.
  const between = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
  const wrong: unknown[] = [];
  const counts: Record<string, number> = {};
  for (let i = 0; i < 3_000; i++) {
    const height = LAST + (Math.random() < 0.5 ? between(-20, 700) : between(700, 400_000));
    const at = between(LAST - 149, LAST + 1);
    const landed = Math.random() < 0.7 && at <= height ? at : null;
    const from = between(LAST - 2_000, LAST + 400);
    // Ours alone is missed by three looks of four, or anything is now and then. Not both:
    // that is a node nobody could find out.
    const misses = Math.random() < 0.2 ? between(1, 3) : 0;
    const set: Partial<World> = {
      height,
      landed,
      gaps: between(2, 60),
      votes: Math.random() < 0.7,
      // Nobody is back, and up to date, in under four minutes.
      hole: Math.random() < 0.6 ? [from, from + between(600, 3_000)] : null,
      archive: Math.random() < 0.5,
      misses,
      silent: Math.random() < 0.15,
      loses: !misses && Math.random() < 0.3 ? Math.random() * 0.5 : 0,
      mind: between(300, 332),
    };
    const said = await ask(set);
    counts[said] = (counts[said] ?? 0) + 1;
    if (said === "never" ? landed !== null || height <= LAST : said === "landed" ? landed === null : false) wrong.push({ set, said });
  }
  say(wrong.length === 0, `3,000 nodes, most with something wrong: never a wrong word (${JSON.stringify(counts)})`, wrong.slice(0, 3));
  say((counts.never ?? 0) > 100 && (counts.landed ?? 0) > 300, "and often enough a word", counts);

  console.log(`\n${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
}
void main();
