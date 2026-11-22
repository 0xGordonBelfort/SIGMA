// Sigma Perps — this browser's agent keys and halt flags, in IndexedDB.
// BROWSER ONLY. Called from effects and handlers, never during render.
//
// One record per tester (keyed by their lowercase EVM address): the agent key
// this browser generated, the slot it was approved under and its expiry. The
// key is never logged, never sent to Sigma's server and never put in a URL.
// It can only sign orders, cancels and leverage changes on the TEST network
// for that tester's account (it cannot move funds), and it expires.
//
// The halt flag is kept per tester as well, so a halt survives a reload, and
// every change is broadcast to this browser's other tabs.

const DB = "sigma-perps";
const VERSION = 1;
const AGENTS = "agents";
const HALTS = "halts";

export interface AgentRecord {
  /** The tester's address, lowercase. */
  master: string;
  agentKey: `0x${string}`;
  /** Lowercase. */
  agentAddress: `0x${string}`;
  slot: string;
  /** Milliseconds; the venue drops the agent after this. */
  validUntil: number;
  approvedAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser has no IndexedDB."));
      return;
    }
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AGENTS)) db.createObjectStore(AGENTS);
      if (!db.objectStoreNames.contains(HALTS)) db.createObjectStore(HALTS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB did not open."));
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB request failed."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB request aborted."));
    });
  } finally {
    db.close();
  }
}

const key = (master: string) => master.toLowerCase();

export async function getAgent(master: string): Promise<AgentRecord | null> {
  const r = await run<AgentRecord | undefined>(AGENTS, "readonly", (s) => s.get(key(master)));
  // Only a record that is really this tester's.
  return r && r.master === key(master) ? r : null;
}

export async function putAgent(record: AgentRecord): Promise<void> {
  await run(AGENTS, "readwrite", (s) => s.put({ ...record, master: key(record.master) }, key(record.master)));
}

export async function removeAgent(master: string): Promise<void> {
  await run(AGENTS, "readwrite", (s) => s.delete(key(master)));
}

/** Every agent key this browser holds, for every tester — on sign-out and on
 *  an account switch, so the next person at this browser cannot trade the
 *  last one's account. Halt flags are kept (they only ever stop trading). */
export async function clearAgents(): Promise<void> {
  await run(AGENTS, "readwrite", (s) => s.clear());
}

const PROBE = "\u0000probe";
/** Rejects unless this browser can open the store AND keep a write in it —
 *  checked before any wallet signature, so an approval is never made for a
 *  key that could not be kept. */
export async function probeWritable(): Promise<void> {
  await run(AGENTS, "readwrite", (s) => s.put({ probe: true }, PROBE));
  await run(AGENTS, "readwrite", (s) => s.delete(PROBE));
}

export async function getHalted(master: string): Promise<boolean> {
  return (await run<boolean | undefined>(HALTS, "readonly", (s) => s.get(key(master)))) === true;
}

/** Sets the halt for this tester in this browser and tells every other tab. */
export async function setHalted(master: string, on: boolean): Promise<void> {
  await run(HALTS, "readwrite", (s) => s.put(on, key(master)));
  haltChannel()?.postMessage({ master: key(master), halted: on });
}

let channel: BroadcastChannel | null | undefined;
function haltChannel(): BroadcastChannel | null {
  if (channel === undefined) {
    channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("sigma-perps-halt");
  }
  return channel;
}

/** Calls `fn` when another tab of this browser halts or resumes `master`. */
export function onHaltChange(master: string, fn: (halted: boolean) => void): () => void {
  const ch = haltChannel();
  if (!ch) return () => {};
  const listener = (e: MessageEvent) => {
    const d = e.data as { master?: unknown; halted?: unknown } | null;
    if (d && d.master === key(master) && typeof d.halted === "boolean") fn(d.halted);
  };
  ch.addEventListener("message", listener);
  return () => ch.removeEventListener("message", listener);
}
