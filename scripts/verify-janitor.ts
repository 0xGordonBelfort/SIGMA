#!/usr/bin/env tsx
/**
 * The janitor may not reap a row whose definitive signal is absent.
 *
 * ── THE FAILURE MODE ──
 * flipStalePending flipped PENDING -> FAILED on ELAPSED TIME ALONE, and FAILED
 * is recoverable by nobody: metadata/route.ts 409s "metadata is frozen" on every
 * retry. So a creator whose launch actually confirmed on chain lost it.
 *
 * And the losing path is ordinary, not exotic. The metadata route DELIBERATELY
 * writes PENDING when verifyCreateLaunch hits an RPC error — its own comment
 * says "An RPC outage is not a failed launch" — and the indexer is a hand-run
 * sidecar that can start late with a cleared slot cache and skip catch-up
 * entirely. The janitor's first tick then reaps a live market.
 *
 * A clock is not evidence. The Market PDA existing is.
 *
 * Usage: npx tsx scripts/verify-janitor.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PublicKey } from "@solana/web3.js";
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

import {
  flipStalePending,
  resolveStalePendingMs,
  STALE_PENDING_DEFAULT_MS,
  STALE_PENDING_FLOOR_MS,
} from "../src/lib/launchpad/janitor";
import { MARKET_ACCOUNT_DISCRIMINATOR } from "../src/lib/solana/marketDecode";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const MINTS = [
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
];

/** A decodable Market account. */
function goodMarket() {
  const b = Buffer.alloc(8 + 206);
  Buffer.from(MARKET_ACCOUNT_DISCRIMINATOR).copy(b, 0);
  return { data: b };
}
/** A market that has ALREADY GRADUATED on chain.
 *  marketDecode indexes the RAW account (`const bytes = toBuffer(data)`, then
 *  `bytes.subarray(8, 40)` for the mint), so 161/162 already include the
 *  8-byte discriminator — no offset of my own.
 *
 *  ⚠️ THE DOCSTRING NAMED THE WRONG FIELD. It said adding the offset "put the
 *  flags in the whitelist root": 161+8 and 162+8 are 169 and 170, which land in
 *  `lpReservedSol` (bytes 164..172), not `whitelistRoot` (129..161). The
 *  whitelist-root case is the one where you would SURVIVE the mistake — those
 *  bytes are not read by the status check — so naming it made the error sound
 *  harmless when in fact it corrupts a lamport figure the decode does read. */
function graduatedMarket() {
  const b = Buffer.alloc(8 + 206);
  Buffer.from(MARKET_ACCOUNT_DISCRIMINATOR).copy(b, 0);
  b[161] = 1; // status = graduated
  b[162] = 1; // finalized
  b[163] = 1; // migrated — GRADUATED means migrated into the DEX pool
  return { data: b };
}
/** A curve that SOLD OUT (status graduated, finalized) but has NOT migrated —
 *  awaiting graduate/migrate. aggregateSweep's rule (`status === "graduated"
 *  && migrated`) calls this LIVE: GRADUATED routes every swap panel to a DEX
 *  pool that does not exist yet. */
function soldOutUnmigratedMarket() {
  const b = Buffer.alloc(8 + 206);
  Buffer.from(MARKET_ACCOUNT_DISCRIMINATOR).copy(b, 0);
  b[161] = 1; // status = graduated
  b[162] = 1; // finalized
  // b[163] = 0 — not migrated
  return { data: b };
}
/** Right size, wrong discriminator — exists but does not decode. */
function garbageAccount() {
  return { data: Buffer.alloc(8 + 206) };
}

/** A row as the janitor's own WHERE clause sees it. */
interface FakeRow {
  id: string;
  mint: string;
  status: string;
  chain: string;
  updatedAt: Date;
  // ⚠️ THE TIMESTAMPS THE JANITOR ACTUALLY WRITES. The double used to apply only
  // `data.status`, so a row could never gain these and the type never needed
  // them — which is precisely why `graduatedAt` was asserted nowhere and §4e
  // fell back to grepping source for `liveAt`. Now that the double applies the
  // whole `data` object, the fixture row has to model what Prisma would hold.
  liveAt?: Date;
  graduatedAt?: Date;
}

/**
 * A test double that actually RUNS the query.
 *
 * ⚠️ THIS WAS `findMany: async () => rows` — it ignored its argument entirely.
 * So the janitor's whole selection (`status: "PENDING"`, `updatedAt: { lt:
 * cutoff }`, `chain: "solana"`) could be DELETED and every check here stayed
 * green: the gate seeded exactly the rows it wanted back and got them back
 * regardless. It tested the chain-reading half of flipStalePending and asserted
 * nothing about which rows reach it — while `chain: "solana"` is the only thing
 * stopping a Robinhood row (whose 0x mint has no Market PDA) from being derived
 * as a PublicKey and reaped.
 *
 * `updateMany` had the same shape: it recorded `where.id.in` and the status, and
 * ignored every other predicate — so the compare-and-set on `status: "PENDING"`
 * that stops a stale decision overwriting a fresher one was invisible too.
 *
 * This applies both clauses to a seeded table, so the gate exercises the real
 * judgment. It is deliberately tiny and supports only the operators the janitor
 * uses; an unknown operator THROWS rather than silently matching, because a
 * double that quietly ignores a predicate is the defect it replaces.
 */
function matchesWhere(row: FakeRow, where: Record<string, unknown>): boolean {
  for (const [field, cond] of Object.entries(where)) {
    const v = (row as unknown as Record<string, unknown>)[field];
    if (cond !== null && typeof cond === "object") {
      const ops = cond as Record<string, unknown>;
      for (const [op, arg] of Object.entries(ops)) {
        if (op === "lt") {
          if (!((v as Date).getTime() < (arg as Date).getTime())) return false;
        } else if (op === "in") {
          if (!(arg as unknown[]).includes(v)) return false;
        } else {
          throw new Error(
            `fakePrisma: unsupported operator "${op}" on "${field}". ` +
              `A double that ignores a predicate is the bug this replaces — teach it the operator.`
          );
        }
      }
    } else if (v !== cond) {
      return false;
    }
  }
  return true;
}

function fakePrisma(rows: FakeRow[]) {
  const writes: {
    ids: string[];
    status: string;
    data: Record<string, unknown>;
    matched: string[];
  }[] = [];
  const selected: string[][] = [];
  const wheres: Record<string, unknown>[] = [];
  const table = rows.map((r) => ({ ...r }));
  return {
    writes,
    selected,
    wheres,
    table,
    client: {
      tokenLaunch: {
        findMany: async ({ where, take }: { where: Record<string, unknown>; take?: number }) => {
          wheres.push(where ?? {});
          const hit = table.filter((r) => matchesWhere(r, where ?? {}));
          const out = (take ? hit.slice(0, take) : hit).map((r) => ({ id: r.id, mint: r.mint }));
          selected.push(out.map((r) => r.id));
          return out;
        },
        // ⚠️ THE DOUBLE RECORDED ONLY `status` AND DROPPED EVERY OTHER FIELD.
        // It was typed `data: { status: string }` and applied exactly that one
        // key, so a write of `{ status, graduatedAt }` had the timestamp
        // silently discarded — by the TEST DOUBLE, not by the janitor. The
        // consequence is that `graduatedAt` was asserted nowhere in this file,
        // and §4e had to fall back to a source-text regex for `liveAt` instead
        // of observing the write it had just driven. A double that quietly
        // narrows what the code under test wrote is not modelling Prisma; it is
        // hiding half the write.
        updateMany: async ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const hit = table.filter((r) => matchesWhere(r, where ?? {}));
          for (const r of hit) Object.assign(r, data);
          const w = where as { id?: { in: string[] } };
          writes.push({
            ids: w.id?.in ?? [],
            status: data.status as string,
            data: { ...data },
            matched: hit.map((r) => r.id),
          });
          return { count: hit.length };
        },
      },
    } as never,
  };
}

/** A Solana PENDING row old enough to be a candidate. */
const stale = (id: string, mint: string): FakeRow => ({
  id,
  mint,
  status: "PENDING",
  chain: "solana",
  updatedAt: new Date(Date.now() - 86_400_000),
});

async function main() {
  console.log("\n── 1. A live Market on chain is PROMOTED, never reaped ──");
  {
    const rows = MINTS.slice(0, 1).map((m, i) => stale(`r${i}`, m));
    const p = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [goodMarket()] } as never;
    const failed = await flipStalePending(p.client, conn);
    check(failed === 0, "nothing is flipped to FAILED", `got ${failed}`);
    check(
      p.writes.some((w) => w.status === "LIVE" && w.ids.includes("r0")),
      "and the row is healed to LIVE — the chain is right, the row was wrong",
      JSON.stringify(p.writes)
    );
  }

  console.log("\n── 2. No Market account at all IS the definitive signal ──");
  {
    const rows = MINTS.slice(0, 1).map((m, i) => stale(`r${i}`, m));
    const p = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [null] } as never;
    const failed = await flipStalePending(p.client, conn);
    // ⚠️ THIS MESSAGE CLAIMED A ROW OBSERVATION AND CHECKED THE RETURN VALUE.
    // `failed === 1` is what the janitor REPORTED — and until this stretch it
    // reported the count it had DECIDED on, not what the write applied. So a
    // FAILED compare-and-set keyed to the wrong chain matched nothing, flipped
    // no row, still returned 1, and this printed "the row is flipped to
    // FAILED". Proven on the original janitor and the original gate: exit 0.
    check(failed === 1, "the janitor REPORTS one row flipped to FAILED", `got ${failed}`);
    check(p.table[0].status === "FAILED", "and the ROW itself is now FAILED", `ended as ${p.table[0].status}`);
    check(
      p.writes.some((w) => w.status === "FAILED" && w.ids.includes("r0")),
      "because the create demonstrably never landed"
    );
  }

  console.log("\n── 3. An account that exists but does not decode is left alone ──");
  {
    const rows = MINTS.slice(0, 1).map((m, i) => stale(`r${i}`, m));
    const p = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [garbageAccount()] } as never;
    const failed = await flipStalePending(p.client, conn);
    check(failed === 0, "not reaped");
    check(p.writes.length === 0, "and not promoted — ambiguity is not a licence to act");
  }

  console.log("\n── 4. Mixed batch: each row judged on its own signal ──");
  {
    const rows = MINTS.map((m, i) => stale(`r${i}`, m));
    const p = fakePrisma(rows);
    const conn = {
      getMultipleAccountsInfo: async () => [goodMarket(), null, garbageAccount()],
    } as never;
    const failed = await flipStalePending(p.client, conn);
    check(failed === 1, "exactly one FAILED", `got ${failed}`);
    const live = p.writes.find((w) => w.status === "LIVE");
    const dead = p.writes.find((w) => w.status === "FAILED");
    check(live?.ids.join() === "r0", "the live one promoted", JSON.stringify(live));
    check(dead?.ids.join() === "r1", "the absent one failed", JSON.stringify(dead));
    // ⚠️ AND THE ROW, NOT ONLY THE WRITE'S ARGUMENTS. FAILED is the only
    // unrecoverable transition, and it was asserted solely from what the
    // janitor ASKED for — `where.id.in` and its own return value. Adding
    // `chain: "ethereum"` to that WHERE (or `status: "FAILED"`) made it match
    // nothing, so no row was ever flipped, and every check here stayed green.
    const rowState = (id: string) => p.table.find((r) => r.id === id)?.status;
    check(rowState("r1") === "FAILED", "and the absent one's ROW actually ends FAILED", `ended as ${rowState("r1")}`);
    check(rowState("r0") === "LIVE", "and the live one's row ends LIVE", `ended as ${rowState("r0")}`);
    check(rowState("r2") === "PENDING", "and the ambiguous one's row is still PENDING", `ended as ${rowState("r2")}`);
    check(
      !p.writes.some((w) => w.ids.includes("r2")),
      "the ambiguous one untouched — one bad row does not sweep its neighbours"
    );
  }

  console.log("\n── 4d. A market already GRADUATED on chain is NOT promoted to LIVE ──");
  {
    // ⚠️ THE SNAPSHOT WAS DECODED AND THROWN AWAY. `else if
    // (decodeMarketAccount(info.data))` used the result for truthiness only, so
    // a market that had already graduated was healed to LIVE — the decode
    // proves the account EXISTS, not what state it is in. aggregateSweep asks
    // the same question correctly two files away.
    const rows: FakeRow[] = [stale("grad", MINTS[0])];
    const p2 = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [graduatedMarket()] } as never;
    const failed = await flipStalePending(p2.client, conn);
    check(failed === 0, "a graduated market is not reaped", `got ${failed}`);
    check(
      p2.table[0].status === "GRADUATED",
      "and is corrected to GRADUATED, not promoted to LIVE",
      `ended as ${p2.table[0].status}`
    );
    check(
      !p2.writes.some((w) => w.status === "LIVE" && w.matched.includes("grad")),
      "with no LIVE write for it at all"
    );
    // ⚠️ AND THE TIMESTAMP, WHICH NOTHING IN THIS FILE USED TO SEE. The double
    // recorded only `status` and dropped every other key, so `graduatedAt` was
    // asserted NOWHERE — it could be removed from the janitor's write with this
    // section fully green. Now the double records the whole `data` object, so
    // the write can be observed rather than grepped.
    const gradWrite = p2.writes.find((w) => w.status === "GRADUATED");
    check(!!gradWrite, "a GRADUATED write was issued");
    check(
      gradWrite?.data.graduatedAt instanceof Date,
      "and it stamps graduatedAt in the same statement",
      JSON.stringify(gradWrite?.data ?? null)
    );
  }

  console.log("\n── 4d'. A sold-out curve NOT yet migrated is LIVE, not GRADUATED ──");
  {
    const rows: FakeRow[] = [stale("soldout", MINTS[0])];
    const p2 = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [soldOutUnmigratedMarket()] } as never;
    const failed = await flipStalePending(p2.client, conn);
    check(failed === 0, "a sold-out, unmigrated market is not reaped", `got ${failed}`);
    check(
      p2.table[0].status === "LIVE",
      "and is healed to LIVE — no DEX pool exists for GRADUATED to route to",
      `ended as ${p2.table[0].status}`
    );
    check(
      !p2.writes.some((w) => w.status === "GRADUATED" && w.matched.includes("soldout")),
      "with no GRADUATED write for it"
    );
  }

  console.log("\n── 4e. A promotion stamps liveAt ──");
  {
    // PENDING -> LIVE is the ONLY transition that would ever stamp liveAt, and
    // the janitor wrote status alone — so a row healed here stayed permanently
    // without one, and every "how long has this been trading" read has nothing
    // to work from.
    // ⚠️ OBSERVED, NOT GREPPED. This was a regex over janitor.ts's source —
    // the fallback the narrow double forced, because the double discarded every
    // key but `status` and there was no way to see the timestamp it wrote. A
    // source regex also pins the exact spelling: reordering the object or
    // hoisting `new Date()` into a variable failed it on correct code. Now the
    // section drives a real promotion and reads what the janitor actually wrote.
    const liveRows: FakeRow[] = [stale("promote", MINTS[0])];
    const p3 = fakePrisma(liveRows);
    // goodMarket() is the plain on-chain market: it decodes, and is neither
    // graduated nor finalized — the state a PENDING row should be healed to LIVE from.
    const liveConn = { getMultipleAccountsInfo: async () => [goodMarket()] } as never;
    await flipStalePending(p3.client, liveConn);
    const liveWrite = p3.writes.find((w) => w.status === "LIVE");
    check(!!liveWrite, "a LIVE write was issued for a market that is on chain");
    check(
      liveWrite?.data.liveAt instanceof Date,
      "and it stamps liveAt in the same statement as the status",
      JSON.stringify(liveWrite?.data ?? null)
    );
    check(
      p3.table[0].status === "LIVE" && p3.table[0].liveAt instanceof Date,
      "and the row ends LIVE with the timestamp actually set",
      `status ${p3.table[0].status}, liveAt ${String(p3.table[0].liveAt)}`
    );
  }

  console.log("\n── 4f. Protocol-owned PDAs are not counted as holders ──");
  {
    // The holder set is keyed on the token account's OWNER, and two of those
    // owners are PDAs this protocol controls: the curve vault authority (which
    // holds nearly the whole supply during bonding) and, after migration, the
    // DEX pool. holderCount was inflated by 1 on every bonding launch and by 2
    // after graduation — on a launch with three real holders, a 33-66%
    // overstatement of a number cue cards print.
    const janitorSrc = stripComments(
      fs.readFileSync(path.join(ROOT, "src/lib/launchpad/janitor.ts"), "utf8"),
      "janitor.ts"
    );
    check(
      /owners\.delete\(pda\.toBuffer\(\)\.toString\("hex"\)\)/.test(janitorSrc),
      "the count excludes them"
    );
    // ⚠️ ONLY OWNERS THAT CAN APPEAR IN THE SET. This required
    // `deriveSigmaVault` too — but that PDA is the vault TOKEN ACCOUNT itself.
    // programs/sigma-launchpad/src/lib.rs initialises it at seeds
    // [VAULT_SEED, mint] with `token::authority = vault`, and `vault` is the
    // [VAULT_SEED, mint, b"auth"] PDA — so the OWNER field of that account is
    // the authority, and the account's own address is never an owner. Requiring
    // its exclusion pinned dead code: removing that no-op line from the janitor
    // is behaviour-identical and failed this gate. The two owners that DO appear
    // are required; the dead one is not.
    for (const d of ["deriveSigmaVaultAuthority", "deriveDexPool"]) {
      check(
        new RegExp(`${d}\\(mintPubkey\\)`).test(janitorSrc),
        `  and ${d} is DERIVED from the mint, not a hardcoded address`
      );
    }
    // ⚠️ AND THE ORDER, WHICH PRESENCE DOES NOT GIVE YOU.
    // Everything above greps for lines. countHolders is never called by this
    // gate, so the deletions could be hoisted ABOVE the loop that fills the set
    // — deleting from an empty Set, then adding the PDAs right back — and every
    // regex here still matches while holderCount is inflated again. The set is
    // built by `owners.add(...)` and pruned by `owners.delete(...)`; the prune
    // has to come after the fill, and the return after both.
    const fn = janitorSrc.slice(janitorSrc.indexOf("async function countHolders"));
    // ⚠️ AND THE SAME KEY ENCODING ON BOTH SIDES. The prune was pinned to
    // `.toString("hex")`; the FILL was pinned to nothing. Changing the add to
    // `new PublicKey(data.subarray(32, 64)).toBase58()` made every member
    // base58, so every hex delete removed nothing — the inflation back, with all
    // of this section green. A Set prune only works if both sides spell the key
    // identically.
    const addKey = /owners\.add\(([^;]*?)\);/.exec(fn)?.[1] ?? "";
    const delKey = /owners\.delete\(([^;]*?)\);/.exec(fn)?.[1] ?? "";
    check(
      /\.toString\("hex"\)$/.test(addKey.trim()) && /\.toString\("hex"\)$/.test(delKey.trim()),
      "the set is filled and pruned with the SAME key encoding (hex on both sides)",
      `add: ${addKey.trim()} | delete: ${delKey.trim()}`
    );
    const iAdd = fn.indexOf("owners.add(");
    const iDel = fn.indexOf("owners.delete(");
    const iRet = fn.indexOf("return owners.size;");
    check(iAdd >= 0 && iDel >= 0 && iRet >= 0, "the fill, the prune and the return were all located");
    check(
      iAdd < iDel,
      "the PDA prune runs AFTER the set is filled — hoisting it deletes from nothing",
      `add@${iAdd} delete@${iDel}`
    );
    check(
      iDel < iRet,
      "and before the count is returned",
      `delete@${iDel} return@${iRet}`
    );
  }

  console.log("\n── 4b. The SELECTION itself — which rows ever reach the chain read ──");
  {
    // ⚠️ NONE OF THIS WAS TESTABLE BEFORE. The double returned its seed rows
    // regardless of the query, so `status: "PENDING"`, `updatedAt: { lt: cutoff }`
    // and `chain: "solana"` could all be deleted with every check green. The
    // chain filter is the only thing stopping a Robinhood row — whose mint is a
    // 0x address with no Market PDA — from reaching `new PublicKey(mint)`.
    const rows: FakeRow[] = [
      stale("keep", MINTS[0]),
      { ...stale("live", MINTS[1]), status: "LIVE" },
      { ...stale("fresh", MINTS[2]), updatedAt: new Date() },
      { ...stale("evm", MINTS[0]), chain: "robinhood", mint: "0x" + "ab".repeat(20) },
      { ...stale("failed", MINTS[1]), status: "FAILED" },
    ];
    const p = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [goodMarket()] } as never;
    // The return value, pinned. ⚠️ THIS COMMENT USED TO CLAIM this was "precisely
    // the case where the intended count and the applied count can differ". It
    // is not: the one candidate decodes fine, so the janitor decides to fail
    // nothing and applies nothing — both are provably zero. The case where they
    // DO differ is §4c, which is now where that assertion lives.
    const failedHere = await flipStalePending(p.client, conn);
    check(failedHere === 0, "and reports zero — nothing was actually flipped", `got ${failedHere}`);
    const picked = p.selected[0] ?? [];
    check(picked.length === 1 && picked[0] === "keep", `exactly the stale Solana PENDING row is selected`, JSON.stringify(picked));
    check(!picked.includes("live"), "a LIVE row is not a candidate");
    check(!picked.includes("failed"), "nor a FAILED one");
    check(!picked.includes("fresh"), "nor a PENDING row inside the window");
    check(
      !picked.includes("evm"),
      "and NOT a Robinhood row — its 0x mint has no Market PDA to derive"
    );
  }

  console.log("\n── 4c. The write is a COMPARE-AND-SET, not a blind write by id ──");
  {
    // Candidates are chosen at T0; the chain read is a multi-hundred-ms round
    // trip. A write keyed on `id` alone applies a decision made BEFORE that trip
    // to a row another writer may have moved during it — and FAILED is
    // unrecoverable. The double now applies the full WHERE, so a row whose
    // status moved is genuinely skipped rather than merely recorded.
    const rows: FakeRow[] = [stale("moved", MINTS[0])];
    const p = fakePrisma(rows);
    const conn = {
      getMultipleAccountsInfo: async () => {
        // The indexer wins the race while we were on the network.
        p.table[0].status = "LIVE";
        return [null]; // no Market account -> our stale decision says FAILED
      },
    } as never;
    // ⚠️ AND WHAT IT REPORTS. This is the ONE section where the janitor's
    // intended count (1: it decided to fail the row) and its applied count (0:
    // the compare-and-set matched nothing) differ — and it discarded the return.
    const reported = await flipStalePending(p.client, conn);
    check(
      reported === 0,
      "and REPORTS zero — nothing was flipped, whatever it had decided",
      `got ${reported}`
    );
    check(
      p.table[0].status === "LIVE",
      "a row another writer moved to LIVE is NOT overwritten with FAILED",
      `ended as ${p.table[0].status}`
    );
    const failWrite = p.writes.find((w) => w.status === "FAILED");
    check(
      !!failWrite && failWrite.ids.includes("moved") && failWrite.matched.length === 0,
      "the write was ATTEMPTED for that id and matched nothing — the guard is in the WHERE",
      JSON.stringify(failWrite)
    );
  }

  console.log("\n── 5. The window cannot be misconfigured into reaping early ──");
  // ⚠️ AND THE CONSUMER, NOT ONLY THE EXPORTED FUNCTION. Every case below calls
  // `resolveStalePendingMs` directly. The janitor's single consumer is a
  // module-level `const STALE_PENDING_MS = resolveStalePendingMs(process.env
  // .STALE_PENDING_MS)`, and nothing bound it — replace that line with
  // `Number(process.env.STALE_PENDING_MS ?? …)` and every case here still
  // passes while the floor, the NaN guard and the empty-string guard are all
  // gone from the code that actually runs. The table below proves the function;
  // this proves the janitor uses it.
  {
    const janitorSrc = stripComments(
      fs.readFileSync(path.join(ROOT, "src/lib/launchpad/janitor.ts"), "utf8"),
      "janitor.ts"
    );
    check(
      /const STALE_PENDING_MS = resolveStalePendingMs\(process\.env\.STALE_PENDING_MS\);/.test(
        janitorSrc
      ),
      "the janitor derives its window THROUGH resolveStalePendingMs, not from the raw env"
    );
    check(
      !/Number\(process\.env\.STALE_PENDING_MS/.test(janitorSrc),
      "and never parses that variable itself"
    );
    // ⚠️ AND THE CUTOFF IS ACTUALLY BUILT FROM IT. The two checks above prove a
    // declaration exists and one alternative spelling is absent; neither proves
    // the SELECTION uses the resolved window. `const cutoff = new Date(Date.now()
    // - 1000)` passed both while reaping every PENDING row a second old.
    // Observed on the query the janitor issues.
    const pw = fakePrisma([stale("window", MINTS[0])]);
    const t0 = Date.now();
    await flipStalePending(pw.client, { getMultipleAccountsInfo: async () => [goodMarket()] } as never);
    const t1 = Date.now();
    const lt = (pw.wheres[0]?.updatedAt as { lt?: unknown } | undefined)?.lt;
    const windowMs = resolveStalePendingMs(process.env.STALE_PENDING_MS);
    check(lt instanceof Date, "the selection's updatedAt cutoff was observed", JSON.stringify(pw.wheres[0] ?? null));
    check(
      lt instanceof Date && lt.getTime() >= t0 - windowMs - 5 && lt.getTime() <= t1 - windowMs + 5,
      `and it is NOW minus the resolved window (${windowMs} ms), not some other figure`,
      lt instanceof Date ? `cutoff ${lt.getTime()} vs [${t0 - windowMs}, ${t1 - windowMs}]` : ""
    );
  }
  for (const [raw, want, why] of [
    [undefined, STALE_PENDING_DEFAULT_MS, "unset"],
    ["", STALE_PENDING_DEFAULT_MS, 'dotenv turns a bare `STALE_PENDING_MS=` into "" — Number("") is 0'],
    ["   ", STALE_PENDING_DEFAULT_MS, "whitespace"],
    ["5m", STALE_PENDING_DEFAULT_MS, "NaN would make an Invalid Date and throw"],
    ["0", STALE_PENDING_DEFAULT_MS, "zero reaps every PENDING row instantly"],
    ["1000", STALE_PENDING_DEFAULT_MS, "under the floor"],
    ["600000", 600_000, "a real value is honoured"],
  ] as const) {
    check(
      resolveStalePendingMs(raw) === want,
      `${JSON.stringify(raw)} -> ${want}  (${why})`,
      `got ${resolveStalePendingMs(raw)}`
    );
  }
  check(STALE_PENDING_FLOOR_MS >= 60_000, "and the floor is at least a minute");

  console.log(
    failures === 0
      ? "\nThe janitor reaps only what the chain says never existed.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
