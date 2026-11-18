// readHandoverFlags — "is this mint handed over?" for MANY mints in one read,
// for a server route that lists launches (/api/launchpad/live).
//
// THE FACT. The launchpad writes ["creator_handoff", mint] ONCE, in
// `hand_over_creator_fees`, with no setter and no close (programs.ts
// deriveCreatorHandoff). So the record existing, owned by the launchpad, IS
// the handover. One getMultipleAccountsInfo per 100 mints answers a page.
//
// FAIL SOFT, NEVER BLOCK. The flag rides beside a feed whose rows come from
// the DB; a slow or failed RPC must not hold the feed up or fail it. Each read
// is raced against a short timeout (the read carries on and fills the cache
// for the next caller; concurrent callers share one read per mint), and a
// mint the read did not answer is
// `null` (unknown) — never false, because "not handed over" is a claim a
// surface prints (the creation split) and a timeout is not evidence of it.
//
// UNCONFIGURED LAUNCHPAD = UNKNOWN. With no launchpad id the record's
// address would be derived under the sentinel, where nothing ever lives — a
// read would say "false" for every coin. So every mint is null instead.
//
// RPC: the server's own SOLANA_RPC_URL when set (the key-bearing endpoint the
// other server reads use), else the network default from solanaConfig.
//
// CACHE. A handover is permanent, so a `true` is kept for good. A `false` is
// kept briefly (FALSE_TTL_MS), so a coin handed over a moment ago is noticed
// on the next read after that. Unknowns are never cached.

import { Connection, PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { SIGMA_PROGRAM_ID, deriveCreatorHandoff, missingProgramEnvKeys } from "@/lib/solana/programs";

/** How long a "not handed over" answer is reused. */
const FALSE_TTL_MS = 20_000;
/** The longest a caller waits for the chain before answering unknown. A
 *  feed that only decorates its rows with the flag should pass far less. */
const DEFAULT_TIMEOUT_MS = 1_500;
/** getMultipleAccountsInfo's per-call cap. */
const CHUNK = 100;
/** Solana mint: base58, 32-44 chars. */
const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

let serverConn: { url: string; conn: Connection } | null = null;
function serverConnectionFor(url: string): Connection {
  if (serverConn?.url !== url) serverConn = { url, conn: new Connection(url, "confirmed") };
  return serverConn.conn;
}

const known = new Map<string, { at: number; handedOver: boolean }>();

function cachedFlag(mint: string): boolean | undefined {
  const hit = known.get(mint);
  if (!hit) return undefined;
  if (hit.handedOver) return true;
  return Date.now() - hit.at < FALSE_TTL_MS ? false : undefined;
}

/** Resolves with the read's answer, or null when it has not answered within
 *  `ms` — the read itself keeps going and still fills the cache when it
 *  lands, so the NEXT caller gets the answer without waiting. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

/** One chain read per mint at a time: a caller that arrives while a mint is
 *  being read waits on that read instead of starting another. */
const pending = new Map<string, Promise<boolean | null>>();

function startRead(conn: Connection, batch: { mint: string; pda: PublicKey }[]) {
  const read = conn.getMultipleAccountsInfo(batch.map((c) => c.pda)).then(
    (infos) => {
      const now = Date.now();
      return batch.map(({ mint }, i) => {
        const info = infos[i];
        const handedOver = !!info && info.owner.equals(SIGMA_PROGRAM_ID) && info.data.length > 0;
        known.set(mint, { at: now, handedOver });
        return handedOver;
      });
    },
    (e: unknown) => {
      console.warn("[handoverFlags] read failed:", e instanceof Error ? e.message : e);
      return null;
    }
  );
  batch.forEach(({ mint }, i) => {
    pending.set(
      mint,
      read.then((flags) => (flags ? flags[i] : null)).finally(() => pending.delete(mint))
    );
  });
}

/**
 * The handover flag for each mint: true (handed over), false (the chain says
 * no record), or null (not a Solana mint, or the chain did not answer in
 * time). Never throws.
 */
export async function readHandoverFlags(
  mints: readonly string[],
  opts: { timeoutMs?: number } = {}
): Promise<Map<string, boolean | null>> {
  const out = new Map<string, boolean | null>();
  const toRead: { mint: string; pda: PublicKey }[] = [];
  for (const mint of new Set(mints)) {
    if (!BASE58_MINT.test(mint)) {
      out.set(mint, null);
      continue;
    }
    const hit = cachedFlag(mint);
    if (hit !== undefined) {
      out.set(mint, hit);
      continue;
    }
    try {
      toRead.push({ mint, pda: deriveCreatorHandoff(new PublicKey(mint))[0] });
    } catch {
      out.set(mint, null);
    }
  }
  if (toRead.length === 0) return out;
  if (missingProgramEnvKeys().includes("NEXT_PUBLIC_SIGMA_PROGRAM_ID")) {
    for (const { mint } of toRead) out.set(mint, null);
    return out;
  }

  let conn: Connection;
  try {
    const serverUrl = process.env.SOLANA_RPC_URL?.trim();
    conn = serverUrl ? serverConnectionFor(serverUrl) : getConnection();
  } catch {
    for (const { mint } of toRead) out.set(mint, null);
    return out;
  }

  const fresh = toRead.filter(({ mint }) => !pending.has(mint));
  for (let i = 0; i < fresh.length; i += CHUNK) startRead(conn, fresh.slice(i, i + CHUNK));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const answers = await Promise.all(
    toRead.map(({ mint }) => withTimeout(pending.get(mint) ?? Promise.resolve(cachedFlag(mint) ?? null), timeoutMs))
  );
  toRead.forEach(({ mint }, i) => out.set(mint, answers[i]));
  return out;
}
