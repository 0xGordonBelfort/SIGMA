// What became of a transaction that was sent a while ago: a payment whose window was
// closed, a claim that broke off.
//
// askChain (landSigned.ts) believes a node that finds no trace of it. Within a few minutes
// that is right, because everything from the last 300 blocks is in every node's mind. Later
// it is a word about the node's records, which can be wrong without a sign of it: one that
// was restarted has a hole in them, and one whose archive does not answer finds nothing
// there. A payment taken for unpaid on such a word is paid again.
//
// So the node is asked for its neighbours in the same breath: some out of the first block it
// could be in, some out of the last. Only a node that has both has the minute in between, and
// only one that gives the same answer three times over loses none.
//
// That holds where all of the minute is in its mind, or none of it. While its end still is and
// its beginning no longer, a hole between the two shows in neither: then nobody can tell, and a
// minute later somebody can.

import type { Connection } from "@solana/web3.js";
import { askChain } from "./landSigned";

/** From the first block it can be in to the last, which is one more than its last valid
 *  one: a block that is being made does not count itself. */
const GOOD_FOR = 150;
/** So many out of a block, from all over it. Most can be votes, and not every archive has
 *  those. A node takes 256 in one question. */
const NEIGHBOURS = 100;
/** How many blocks back a node has in its mind, whatever its records hold. They are counted
 *  from the last one that is final, so it is somewhat more than the 300 that are written in
 *  its rules: every one under `sure` is, and none from `never` on. */
const IN_MIND = { sure: 300, never: 400 };

type Chain = Pick<Connection, "getSignatureStatuses" | "getEpochInfo" | "getBlocks" | "getBlock" | "getBlockSignatures">;
interface Place {
  slot: number;
  height: number;
}

const cannotTell = () => new Error("this node's records can't tell");

/** Where the block of that height is, counted back from any later one. */
async function blockOf(chain: Chain, height: number, from: Place): Promise<Place> {
  // A slot holds one block at most, so it is at least as many slots back as it is blocks back.
  let slot = from.slot - (from.height - height);
  for (let step = 0; step < 10; step++) {
    const at = (await chain.getBlocks(Math.max(0, slot - 50), slot, "confirmed")).pop();
    if (at === undefined) break;
    const block = (await chain.getBlock(at, { commitment: "confirmed", transactionDetails: "none", rewards: false, maxSupportedTransactionVersion: 0 })) as { blockHeight?: number | null } | null;
    const over = (block?.blockHeight ?? NaN) - height;
    if (over === 0) return { slot: at, height };
    if (!(over > 0)) break;
    slot = at - over;
  }
  throw cannotTell();
}

async function neighboursIn(chain: Chain, { slot }: Place): Promise<string[]> {
  const { signatures } = await chain.getBlockSignatures(slot, "confirmed");
  const every = Math.max(1, Math.floor(signatures.length / NEIGHBOURS));
  return signatures.filter((_, i) => i % every === 0).slice(0, NEIGHBOURS);
}

/** As askChain, however long ago it was sent. Throws where this node can't tell: ask again. */
export async function askLater(chain: Chain, signature: string, lastValidBlockHeight: number): ReturnType<typeof askChain> {
  const told = await askChain(chain, signature, lastValidBlockHeight);
  if (!told || told.landed) return told;

  const now = await chain.getEpochInfo("confirmed");
  if (now.blockHeight === undefined) throw cannotTell();
  const last = await blockOf(chain, lastValidBlockHeight + 1, { slot: now.absoluteSlot, height: now.blockHeight });
  const age = now.blockHeight - last.height;
  if (age + GOOD_FOR >= IN_MIND.sure && age < IN_MIND.never) throw cannotTell();
  const first = await blockOf(chain, last.height - GOOD_FOR, last);
  const [early, late] = await Promise.all([neighboursIn(chain, first), neighboursIn(chain, last)]);

  const answers = new Set<string>();
  for (let turn = 0; turn < 3; turn++) {
    const { value } = await chain.getSignatureStatuses([signature, ...early, ...late], { searchTransactionHistory: true });
    const [it, ...others] = value;
    // Far too old to be in a block that is still being voted on.
    if (it) return { landed: true, err: it.err };
    if (!others.slice(0, early.length).some(Boolean) || !others.slice(early.length).some(Boolean)) throw cannotTell();
    answers.add(others.map((other) => (other ? "1" : "0")).join(""));
  }
  if (answers.size > 1) throw cannotTell();
  return told;
}
