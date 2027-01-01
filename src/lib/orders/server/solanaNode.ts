// Spot orders: the Solana node that the server asks.
//
// Its own where there is one: SOLANA_RPC_URL, as in the app's other server code.
// The app's shared one is there for browsers. A public one turns away a watcher
// that looks every fifteen seconds, and one that answers the app's pages only
// turns a server away.
//
// ── ⚠️ ONE OF THE OTHER NETWORK IS NEVER ASKED ──
// The network's name and this address are two settings, and one of them can be
// changed without the other. A node of another network answers, and knows none of
// the trades that it is asked about: "there is no such trade" would be believed,
// and a trade that is there would be made again. So it is asked once which
// network it is of. Where that is another one, or nobody can say, the shared one
// is asked instead.

import "server-only";
import { Connection } from "@solana/web3.js";
import { SOLANA_NETWORK, getConnection } from "@/lib/solanaConfig";
import { settleWithin } from "./pricesDecide";
import { pasted } from "./switches";

/** What a network is known by: the hash of its first block. */
const FIRST_BLOCK: Record<typeof SOLANA_NETWORK, string> = {
  "mainnet-beta": "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  testnet: "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
};

const WAIT_MS = 3_000;
/** After no answer it is asked again, but not in every read of the meantime. */
const ASK_AGAIN_MS = 60_000;

interface Own {
  url: string;
  node: Connection | null;
  /** Of the app's own network? Null: nobody could say yet. */
  ours: boolean | null;
  asking: Promise<void> | null;
  askAt: number;
}
let own: Own | null = null;

/** (An address that is none is one that nobody can ask.) */
function open(url: string): Own {
  let node: Connection | null = null;
  try {
    node = new Connection(url, "confirmed");
  } catch {
    console.error("[orders] SOLANA_RPC_URL is no address of a node: the app's shared one is asked instead");
  }
  return { url, node, ours: node ? null : false, asking: null, askAt: 0 };
}

async function look(its: Own, node: Connection): Promise<void> {
  const said = await settleWithin(() => node.getGenesisHash(), WAIT_MS);
  its.asking = null;
  its.askAt = Date.now() + ASK_AGAIN_MS;
  if (!said.ok) return;
  its.ours = said.value === FIRST_BLOCK[SOLANA_NETWORK];
  if (!its.ours) {
    console.error("[orders] SOLANA_RPC_URL is a node of another network than NEXT_PUBLIC_SOLANA_NETWORK: the app's shared one is asked instead");
  }
}

/** Never throws, and says nothing of the address: there can be a key in it. */
export async function solanaNode(): Promise<Connection> {
  const url = pasted(process.env.SOLANA_RPC_URL);
  if (url === null) return getConnection();
  if (own?.url !== url) own = open(url);
  const its = own;
  if (its.node && its.ours === null && (its.asking !== null || Date.now() >= its.askAt)) await (its.asking ??= look(its, its.node));
  return its.node && its.ours === true ? its.node : getConnection();
}
