/**
 * verify-marketing.ts — the marketing allocation + X engagement backend,
 * asserted mechanically. Pure functions only: no network, no database, no
 * RPC. Every IO seam (fetch, Prisma, chain) is stubbed at the interface the
 * production code already exposes for it.
 *
 * ── WHAT IT PROVES ──
 *   1. Ticker matching is whole-token and case-sensitive (CAT ≠ category).
 *   2. Tier weights 4/3/2/1 and the even split across tickers.
 *   3. The merkle convention (§2.5) — the TypeScript root for the shared
 *      3-leaf fixture equals the hex pinned in programs/sigma-marketing/src/
 *      merkle.rs, AND an independent inline SHA-256 of the same bytes. Proofs
 *      verify; a tampered node and a wrong-points leaf do not.
 *   4. The Eastern gate at both 2026 DST boundaries; the 7–11 PM poll-hour
 *      window on both DST faces of the 04:00Z slot; todaysPollStart across
 *      midnight UTC and both DST switches.
 *   5. X token envelopes round-trip under a fixed key and fail closed otherwise.
 *   6. Borsh lengths of the client builders (52 / 8+8+4+32n / 8 / 16), the
 *      v2 Allocation (182) and PaperHandsRow (105) layouts round-tripping
 *      through the decoders, the 11 / 9 / 12 account lists of claim / sweep /
 *      pay_paper_hands_tax, and every list against the rebuilt IDLs
 *      (sigma_marketing AND sigma_paperhands — a missing IDL is a hard fail).
 *   6b. The paper-hands worked vector (spec §2.1) through the TS mirror of the
 *      hook's arithmetic: free floor, +1 refused, excess/tax quote, grant →
 *      tax → sell sequence, 24 h reset, tax ceil, period end inclusive.
 *   6c. Id and constant parity across crates and the app: the paper-hands
 *      declare_id! == the DEX pin == .env.example's comment; the paper-hands
 *      MARKETING_PROGRAM_ID == the marketing declare_id!; TAX_PERIOD_SECONDS
 *      equal in both crates; every mirrored number in constants.ts equals its
 *      Rust source. Read as TEXT — no build needed, so it runs before one.
 *   7. OAuth: the RFC 7636 S256 vector, the signed cookie, the token exchange
 *      request shape.
 *   8. Timeline mapping (repost/reply dropped, quote tagged, note_tweet text),
 *      pagination bound, 401→refresh-once, 429→stop-and-record.
 *   9. Poll planning: registration gating, the post-time divisor (a CLOSED
 *      neighbour still halves, gets no row), wallet merge, snapshot decisions,
 *      the registration-match rule for an on-chain allocation.
 *  10. A full runMarketingPoll against a stub IO: one account fails for good
 *      (a 4xx — marked, the run still finishes and snapshots); a 5xx or a
 *      dropped connection instead HOLDS the account — still remaining, the
 *      snapshot step deferred, retried next hour (a transient failure is not
 *      a bypass of the partial-pie rule) — at the CONTINUATION hours; at the
 *      day's LAST hour (11 PM) the same failure, and a 429 with nothing
 *      fetched, MARK the account read-with-error (row and summary say so,
 *      `markedAtLastHour` counts it) so the day completes and the snapshot
 *      step runs — one poison account must not hold every campaign's
 *      snapshot — while an account the deadline never reached or cut
 *      mid-walk stays unread at 11 PM and still defers (the ceiling rule);
 *      force does not decide it, the hour does; a truncated walk records its hole and the next run
 *      backfills it; deleted-at-X posts are removed only from a walked window;
 *      a foreign allocation is not adopted; a landed-but-unrecorded publish is
 *      reconciled from the chain; one 429 skips the account (queue place kept),
 *      three in a row stop the run; the account deadline never starves the
 *      recount. Continuation runs (§11.5): 6 PM is NOT_7PM_ET with the IO
 *      untouched; a continuation hour with every account read since the day's
 *      7 PM start is POLL_COMPLETE after exactly one count; one unread account
 *      makes the hour run, loading only rows not read since the start;
 *      accountsRemaining is the database's recount (a 429'd account that kept
 *      its mark is still remaining); a partial day defers the snapshot step
 *      for every active campaign and publishes nothing; a continuation hour
 *      with unread accounts but no active campaign still reports the recount
 *      the gate admitted it on, never the initialiser's zero; vercel.json
 *      carries exactly the six UTC slots that are ever 7–11 PM in New York.
 *
 * ── RUNNING ──
 *   npx tsx scripts/verify-marketing.ts      # or: npm run verify:marketing
 * Several modules under test start with `import "server-only"`, which throws
 * under Node's default export condition. Rather than document "run it through
 * the suite" (scripts/verify-robinhood-nft.ts), this file detects the plain
 * invocation and re-executes itself under `--conditions=react-server`, so the
 * §10 command works as written. Exit 0 = all pass, 1 = any failure.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");

// ── Re-exec under the react-server condition when needed ──
function serverOnlyIsInert(): boolean {
  try {
    return require.resolve("server-only").endsWith("empty.js");
  } catch {
    return false;
  }
}
if (!serverOnlyIsInert()) {
  const nodeOptions = `${process.env.NODE_OPTIONS ?? ""} --conditions=react-server`.trim();
  const r = spawnSync(join(ROOT, "node_modules/.bin/tsx"), [__filename], {
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
  });
  process.exit(r.status ?? 1);
}

// Imports come AFTER the re-exec guard on purpose: under the default condition
// the first `import "server-only"` would throw before the guard ran. tsx
// hoists static imports, so these must be dynamic.
async function main(): Promise<void> {
  // The PDA module resolves the program ids from the environment at load. The
  // gate needs REAL ids so the hooked builders construct (an unconfigured id
  // makes them throw by design) and so the derived PDAs are stable across
  // runs; the spec's devnet ids are used when the environment has none.
  process.env.NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID ||= "Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ";
  process.env.NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID ||= "NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2";
  // The marketing bolt-on rides sigma_gold's composite hook since the fee-split
  // pivot (docs/fee-split-pivot-2026-10-11.md §6.2/§6.3): the claim and tax
  // builders CPI into it and refuse to construct without its id, so the gate
  // needs the deployed devnet id here too (the spec's own, like the two above).
  process.env.NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID ||= "9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz";
  // The allocation, its vault, the claim rows and the authority are LAUNCHPAD
  // PDAs (pivot §6.2) — every marketing builder derives under its id.
  process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID ||= "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma";
  // isSigmaConfigured() also wants the platform treasury (the launchpad's
  // trade builders name it); any valid key does for a gate that never sends.
  process.env.NEXT_PUBLIC_PLATFORM_TREASURY ||= "11111111111111111111111111111111";
  const { PublicKey, SystemProgram } = await import("@solana/web3.js");
  const { TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } = await import("@solana/spl-token");
  const tickerMatch = await import("../src/lib/marketing/tickerMatch");
  const scoring = await import("../src/lib/marketing/scoring");
  const merkle = await import("../src/lib/marketing/merkle");
  const eastern = await import("../src/lib/marketing/eastern");
  const encode = await import("../src/lib/marketing/onchain/encode");
  const pda = await import("../src/lib/marketing/pda");
  const ph = await import("../src/lib/marketing/onchain/paperHandsMath");
  const programs = await import("../src/lib/solana/programs");
  const tokenCrypto = await import("../src/lib/marketing/x/tokenCrypto");
  const oauth = await import("../src/lib/marketing/x/oauth");
  const api = await import("../src/lib/marketing/x/api");
  const poll = await import("../src/lib/marketing/poll");
  const constants = await import("../src/lib/marketing/constants");
  const { X_TIER_WEIGHTS, SCORE_SCALE, CLAIM_GRACE_SECS } = constants;

  let failures = 0;
  function check(ok: boolean, msg: string, detail?: string) {
    if (!ok) failures++;
    console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
  }
  // JSON.stringify refuses BigInt; the planners return them, so tag them.
  const ser = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
  function eq<T>(got: T, want: T, msg: string) {
    const ok = ser(got) === ser(want);
    check(ok, msg, ok ? undefined : `got ${ser(got)}, want ${ser(want)}`);
  }
  async function throws(fn: () => unknown | Promise<unknown>, msg: string, match?: RegExp) {
    try {
      await fn();
      check(false, msg, "did not throw");
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      check(!match || match.test(m), msg, match ? `threw "${m}", want /${match.source}/` : undefined);
    }
  }
  const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
  const pk = (fill: number) => new PublicKey(Buffer.alloc(32, fill)).toBase58();

  /* ── 1. Ticker matching ─────────────────────────────────────────────── */
  console.log("\n── 1. Ticker matching is whole-token and case-sensitive ──");
  const { findTickers, mentionsTicker } = tickerMatch;
  eq(findTickers("I love $CAT and category", ["CAT"]), ["CAT"], "'$CAT' matches, 'category' alone would not");
  eq(findTickers("category CATS SCAT CAT_1", ["CAT"]), [], "category / CATS / SCAT / CAT_1 are not CAT");
  eq(findTickers("cat is lowercase", ["CAT"]), [], "lowercase 'cat' in prose is not a mention");
  for (const t of ["CAT", "(CAT)", "CAT.", "#CAT", "$CAT!", "CAT🚀", "wow—CAT—wow", "「CAT」", "a,CAT,b"]) {
    check(mentionsTicker(t, "CAT"), `"${t}" mentions CAT`);
  }
  check(!mentionsTicker("$$CAT", "CAT"), "'$$CAT' is not a mention (double sigil)");
  check(!mentionsTicker("CATs", "CAT"), "'CATs' is not CAT (trailing letter)");
  check(!mentionsTicker("xCAT", "CAT"), "'xCAT' is not CAT (leading letter)");
  eq(findTickers("$DOG then $CAT then $DOG", ["CAT", "DOG"]), ["CAT", "DOG"], "deduped, registration order (not text order)");
  eq(findTickers("$C++ is here", ["C++"]), ["C++"], "regex metacharacters in a ticker are escaped");
  eq(findTickers("", ["CAT"]), [], "empty text → []");

  /* ── 2. Scoring ────────────────────────────────────────────────────── */
  console.log("\n── 2. Tier weights and even split ──");
  eq({ ...X_TIER_WEIGHTS }, { quote: 4, reply: 3, repost: 2, like: 1 }, "weights are 4/3/2/1 (quote/reply/repost/like)");
  eq(
    scoring.postPoints({ quoteCount: 1, replyCount: 1, repostCount: 1, likeCount: 1 }),
    10,
    "one of each = 10 points"
  );
  eq(
    scoring.postPoints({ quoteCount: 2, replyCount: 0, repostCount: 5, likeCount: 7 }),
    25,
    "2 quotes + 5 reposts + 7 likes = 8 + 10 + 7 = 25"
  );
  eq(scoring.splitAcross(10, 4), 2.5, "10 points across 4 tickers = 2.5 each (decimals kept)");
  eq(scoring.splitAcross(10, 0), 0, "zero tickers → 0, never Infinity");
  eq(scoring.splitAcross(10, 3), 10 / 3, "10 / 3 keeps its fraction");
  eq(SCORE_SCALE, 1000, "SCORE_SCALE is 1000 (millipoints)");
  eq(scoring.toMillipoints(2.5), 2500n, "2.5 points → 2500 millipoints");
  eq(scoring.toMillipoints(10 / 3), 3333n, "10/3 → 3333 (rounded)");
  eq(scoring.millipointsFromDecimalString("3.333333"), 3333n, "Decimal string '3.333333' → 3333");
  eq(scoring.millipointsFromDecimalString("0.0005"), 1n, "Decimal string '0.0005' rounds half-up to 1");
  eq(scoring.millipointsFromDecimalString("0.0004"), 0n, "Decimal string '0.0004' → 0 (excluded from snapshot)");
  eq(
    scoring.metricsFromPublicMetrics({ like_count: 3, reply_count: 2, retweet_count: 1, quote_count: 4 }),
    { likeCount: 3, replyCount: 2, repostCount: 1, quoteCount: 4 },
    "public_metrics → XPost columns (retweet_count → repostCount)"
  );

  /* ── 3. Merkle ─────────────────────────────────────────────────────── */
  console.log("\n── 3. Merkle convention — shared fixture, both sides ──");
  const FIXTURE_ROOT_HEX = "da7b734a4f72d188356c8db0ee3ab07671f48fd2e901fc4599be9c9572fddb6e";
  const fixture = [
    merkle.leafSolana(pk(1), 100n),
    merkle.leafSolana(pk(2), 200n),
    merkle.leafSolana(pk(3), 300n),
  ];
  const tree = merkle.buildTree(fixture);
  eq(hex(tree.root), FIXTURE_ROOT_HEX, "fixture root matches the pinned hex");

  // Independent recomputation with nothing from merkle.ts: the convention
  // spelled out byte by byte.
  const sha = (...parts: Buffer[]) => createHash("sha256").update(Buffer.concat(parts)).digest();
  const u64le = (v: bigint) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(v);
    return b;
  };
  const leaf = (fill: number, pts: bigint) => sha(Buffer.from([0x00]), Buffer.alloc(32, fill), u64le(pts));
  const node = (a: Buffer, b: Buffer) =>
    Buffer.compare(a, b) <= 0 ? sha(Buffer.from([0x01]), a, b) : sha(Buffer.from([0x01]), b, a);
  const l1 = leaf(1, 100n);
  const l2 = leaf(2, 200n);
  const l3 = leaf(3, 300n);
  const independentRoot = node(node(l1, l2), l3);
  eq(independentRoot.toString("hex"), FIXTURE_ROOT_HEX, "independent inline SHA-256 reproduces the same root");

  // Source assertion: the Rust test pins the same constant.
  const rustMerkle = readFileSync(join(ROOT, "programs/sigma-marketing/src/merkle.rs"), "utf8");
  check(
    rustMerkle.includes(`"${FIXTURE_ROOT_HEX}"`),
    "programs/sigma-marketing/src/merkle.rs pins the same fixture root hex"
  );

  check(hex(tree.leaves[0]!.hash) === l1.toString("hex"), "leaf(wallet [1;32], 100) hashes as SHA-256(0x00 ‖ pubkey ‖ u64 LE)");
  for (let i = 0; i < 3; i++) {
    check(merkle.verifyProof(tree.leaves[i]!.hash, tree.proofFor(i), tree.root), `proof for leaf ${i} verifies`);
  }
  eq(tree.proofFor(2).length, 1, "odd leaf is promoted: leaf 2 has a 1-entry proof (no self-pairing)");
  eq(tree.proofFor(0).length, 2, "leaf 0 has a 2-entry proof");
  {
    const bad = tree.proofFor(0).map((n) => Uint8Array.from(n));
    bad[0]![0] ^= 0xff;
    check(!merkle.verifyProof(tree.leaves[0]!.hash, bad, tree.root), "tampered proof node fails");
    const wrongPoints = merkle.leafSolana(pk(1), 101n);
    check(!merkle.verifyProof(wrongPoints.hash, tree.proofFor(0), tree.root), "wrong-points leaf fails");
  }
  {
    const shuffled = merkle.buildTree([fixture[2]!, fixture[0]!, fixture[1]!]);
    eq(hex(shuffled.root), FIXTURE_ROOT_HEX, "root is independent of input order (sorted by wallet bytes)");
  }
  {
    const one = merkle.buildTree([fixture[0]!]);
    check(hex(one.root) === hex(fixture[0]!.hash) && one.proofFor(0).length === 0, "1-leaf tree: root IS the leaf, empty proof");
  }
  await throws(() => merkle.buildTree([]), "empty leaf set throws", /at least one leaf/);
  await throws(() => merkle.buildTree([fixture[0]!, merkle.leafSolana(pk(1), 5n)]), "duplicate wallet throws", /duplicate wallet/);
  {
    const evmLeaf = merkle.leafEvm("0x" + "11".repeat(20), 100n);
    const be = Buffer.alloc(8);
    be.writeBigUInt64BE(100n);
    const want = sha(Buffer.from([0x00]), Buffer.alloc(20, 0x11), be).toString("hex");
    eq(hex(evmLeaf.hash), want, "EVM leaf = SHA-256(0x00 ‖ address[20] ‖ uint64 BE) — abi.encodePacked order");
  }

  /* ── 4. Eastern gate ───────────────────────────────────────────────── */
  console.log("\n── 4. Eastern gate at the DST boundaries ──");
  const H = (iso: string) => eastern.easternHour(new Date(iso));
  const at7 = (iso: string) => eastern.isSevenPmEastern(new Date(iso));
  // Spring forward: 2026-03-08 02:00 EST → 03:00 EDT.
  eq(H("2026-03-08T00:00:00Z"), 19, "2026-03-08 00:00Z is 7 PM EST (the night before the switch)");
  eq(H("2026-03-08T23:00:00Z"), 19, "2026-03-08 23:00Z is 7 PM EDT (evening after the switch)");
  check(!at7("2026-03-09T00:00:00Z"), "2026-03-09 00:00Z is 8 PM EDT — NOT 7 PM");
  eq(H("2026-03-09T00:00:00Z"), 20, "…and easternHour says 20");
  check(!at7("2026-03-07T23:00:00Z"), "2026-03-07 23:00Z is 6 PM EST — NOT 7 PM");
  eq(H("2026-03-07T23:00:00Z"), 18, "…and easternHour says 18");
  // Fall back: 2026-11-01 02:00 EDT → 01:00 EST.
  eq(H("2026-11-01T00:00:00Z"), 20, "2026-11-01 00:00Z is 8 PM EDT (still daylight time)");
  check(!at7("2026-11-01T00:00:00Z"), "…so 00:00Z that night is NOT 7 PM");
  eq(H("2026-11-01T23:00:00Z"), 18, "2026-11-01 23:00Z is 6 PM EST (after the switch)");
  check(!at7("2026-11-01T23:00:00Z"), "…so 23:00Z that evening is NOT 7 PM");
  eq(H("2026-11-02T00:00:00Z"), 19, "2026-11-02 00:00Z is 7 PM EST");
  eq(H("2026-10-31T23:00:00Z"), 19, "2026-10-31 23:00Z is 7 PM EDT");
  check(at7("2026-07-15T23:30:00Z"), "any minute of the 7 PM hour counts (23:30Z in July)");
  eq(H("2026-07-15T04:00:00Z"), 0, "midnight EDT is 0, not 24");
  {
    const next = eastern.nextSevenPmEastern(new Date("2026-03-07T23:30:00Z")); // 6:30 PM EST on the 7th
    eq(next.toISOString(), "2026-03-08T00:00:00.000Z", "next 7 PM from 6:30 PM EST Mar 7 is 00:00Z Mar 8");
    const across = eastern.nextSevenPmEastern(new Date("2026-03-08T00:30:00Z")); // 7:30 PM EST on the 7th
    eq(across.toISOString(), "2026-03-08T23:00:00.000Z", "next 7 PM after the spring-forward day is 23:00Z (EDT)");
    const fall = eastern.nextSevenPmEastern(new Date("2026-10-31T23:30:00Z")); // 7:30 PM EDT Oct 31
    eq(fall.toISOString(), "2026-11-02T00:00:00.000Z", "next 7 PM across the fall-back is 00:00Z Nov 2 (EST)");
    const ny = eastern.nextSevenPmEastern(new Date("2026-12-31T23:59:00Z")); // 6:59 PM EST Dec 31
    eq(ny.toISOString(), "2027-01-01T00:00:00.000Z", "year boundary: 6:59 PM EST Dec 31 → 00:00Z Jan 1");
  }
  {
    // The poll-hour window (7–11 PM) and the 04:00Z slot's two DST faces:
    // midnight EDT in summer (skip), 11 PM EST in winter (the last run).
    const pollHour = (iso: string) => eastern.isPollHourEastern(new Date(iso));
    eq(constants.POLL_LAST_HOUR_EASTERN, 23, "POLL_LAST_HOUR_EASTERN is 23 (the 11 PM hour is the last continuation)");
    check(!pollHour("2026-09-30T22:00:00Z"), "2026-09-30 22:00Z is 6 PM EDT — not a poll hour");
    check(pollHour("2026-09-30T23:00:00Z"), "23:00Z is 7 PM EDT — the start");
    check(pollHour("2026-10-01T00:30:00Z"), "00:30Z is 8:30 PM EDT — a continuation hour (still New York day Sep 30)");
    check(pollHour("2026-10-01T03:59:00Z"), "03:59Z is 11:59 PM EDT — the last minute of the last hour");
    check(!pollHour("2026-10-01T04:00:00Z"), "2026-10-01 04:00Z is midnight EDT — NOT a poll hour (summer face of the 04:00Z slot)");
    check(pollHour("2026-11-05T04:00:00Z"), "2026-11-05 04:00Z is 11 PM EST — a poll hour (winter face of the same slot)");
    check(!pollHour("2026-11-05T23:00:00Z"), "2026-11-05 23:00Z is 6 PM EST — not a poll hour (winter face of the 23:00Z slot)");
    check(!pollHour("2026-11-05T05:00:00Z"), "05:00Z in winter is midnight EST — not a poll hour");
  }
  {
    // todaysPollStart: 7 PM on the NEW YORK calendar day that contains the
    // instant. Midnight UTC never splits a day; the DST switch (02:00 local)
    // never moves the 7 PM instant on either side of it.
    const start = (iso: string) => eastern.todaysPollStart(new Date(iso)).toISOString();
    eq(start("2026-10-01T02:00:00Z"), "2026-09-30T23:00:00.000Z", "02:00Z Oct 1 is 10 PM EDT Sep 30 → the day's start is 23:00Z Sep 30");
    eq(start("2026-09-30T23:00:00Z"), "2026-09-30T23:00:00.000Z", "exactly 7 PM → itself");
    eq(start("2026-09-30T22:59:00Z"), "2026-09-30T23:00:00.000Z", "6:59 PM → today's 7 PM, still ahead (a forced run here predates the day's start)");
    eq(start("2026-11-05T04:00:00Z"), "2026-11-05T00:00:00.000Z", "04:00Z Nov 5 is 11 PM EST Nov 4 → 7 PM EST Nov 4 = 00:00Z Nov 5");
    // 01:00Z Mar 8 is 8 PM EST on Mar 7 (the switch is at 02:00 local, hours
    // later): the New York day is Mar 7, whose 7 PM EST is 00:00Z Mar 8.
    eq(start("2026-03-08T01:00:00Z"), "2026-03-08T00:00:00.000Z", "01:00Z Mar 8 is 8 PM EST Mar 7 → 7 PM EST Mar 7 = 00:00Z Mar 8 (eve of spring-forward)");
    eq(start("2026-03-09T01:00:00Z"), "2026-03-08T23:00:00.000Z", "01:00Z Mar 9 is 9 PM EDT Mar 8 (the switch day) → 7 PM EDT = 23:00Z Mar 8");
    eq(start("2026-11-02T01:00:00Z"), "2026-11-02T00:00:00.000Z", "01:00Z Nov 2 is 8 PM EST Nov 1 (the fall-back day) → 7 PM EST = 00:00Z Nov 2");
    eq(start("2026-11-01T23:30:00Z"), "2026-11-02T00:00:00.000Z", "23:30Z Nov 1 is 6:30 PM EST on the fall-back day → the same 00:00Z Nov 2, still ahead");
  }

  /* ── 5. Token crypto ───────────────────────────────────────────────── */
  console.log("\n── 5. X token envelope ──");
  const savedEnv = { X_TOKEN_KEY: process.env.X_TOKEN_KEY, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY };
  try {
    process.env.X_TOKEN_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const plain = "access-token-with-unicode-✓-and-length-" + "x".repeat(200);
    const sealed = tokenCrypto.encryptXToken(plain);
    check(sealed.startsWith("sgxenc.v1."), `envelope has the sgxenc.v1 prefix (${sealed.slice(0, 12)}…)`);
    eq(sealed.split(".").length, 5, "envelope has 5 dot-separated parts");
    eq(tokenCrypto.decryptXToken(sealed), plain, "round-trips under X_TOKEN_KEY");
    check(tokenCrypto.encryptXToken(plain) !== sealed, "fresh IV: encrypting twice yields different envelopes");
    {
      const parts = sealed.split(".");
      const ct = Buffer.from(parts[4]!, "base64url");
      ct[0] ^= 0x01;
      parts[4] = ct.toString("base64url");
      eq(tokenCrypto.decryptXToken(parts.join(".")), null, "tampered ciphertext → null (GCM tag)");
    }
    eq(tokenCrypto.decryptXToken(sealed.slice(0, -4)), null, "truncated envelope → null");
    eq(tokenCrypto.decryptXToken("plaintext-token"), null, "no prefix → null (no plaintext passthrough)");
    eq(tokenCrypto.decryptXToken(null), null, "null → null");
    process.env.X_TOKEN_KEY = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
    eq(tokenCrypto.decryptXToken(sealed), null, "wrong key → null");
    // d1 path.
    delete process.env.X_TOKEN_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-jwt-stand-in";
    const d1 = tokenCrypto.encryptXToken("t");
    check(d1.startsWith("sgxenc.d1."), "falls back to the derived d1 key when X_TOKEN_KEY is unset");
    eq(tokenCrypto.decryptXToken(d1), "t", "d1 round-trips");
    check(tokenCrypto.isXTokenCryptoConfigured(), "isXTokenCryptoConfigured() true with the service key alone");
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    check(!tokenCrypto.isXTokenCryptoConfigured(), "…false with neither key");
    eq(tokenCrypto.xTokenKeyProblem(), "missing", "xTokenKeyProblem() says 'missing' with neither key");
    await throws(() => tokenCrypto.encryptXToken("t"), "encrypt with no key THROWS (fails closed)", /refusing to store/i);
    eq(tokenCrypto.decryptXToken(d1), null, "decrypt with no key → null, no throw");
    // A MALFORMED explicit key (63 hex chars — one dropped in the paste) must
    // not quietly become d1 while the service key is present.
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-jwt-stand-in";
    process.env.X_TOKEN_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeef";
    check(!tokenCrypto.isXTokenCryptoConfigured(), "63-hex X_TOKEN_KEY → isXTokenCryptoConfigured() false (fails closed, no d1 fallback)");
    eq(tokenCrypto.xTokenKeyProblem(), "malformed", "…and xTokenKeyProblem() says 'malformed', not 'missing'");
    await throws(() => tokenCrypto.encryptXToken("t"), "encrypt under a malformed key THROWS", /not 32 bytes/);
    eq(tokenCrypto.decryptXToken(d1), "t", "…while a d1 row still decrypts (reads unaffected)");
    eq(tokenCrypto.decryptXToken(sealed), null, "…and a v1 row → null without throwing (TOKEN_UNREADABLE, not a crash)");
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  /* ── 6. Borsh + layouts + account lists ────────────────────────────── */
  console.log("\n── 6. Borsh encoding, account layouts, account lists ──");
  // ⚠️ WRAPPED, NOT TRUSTED TO STAY UP (fee-split pivot, 2026-10-11). The
  // marketing bolt-on moved from sigma_marketing / sigma_paperhands onto the
  // launchpad and sigma_gold's composite hook; the client encoders this
  // section exercises are being rewritten against the new layouts (Stream
  // C2), and a builder that no longer exists threw out of the whole gate —
  // taking §6c's constant parity and §11's founder-copy pins down with it. A
  // section that cannot run is a FAIL line, never a crash: the sections after
  // it still have to say what they know.
  try {
  for (const n of [0, 1, 3, 7]) {
    const proof = Array.from({ length: n }, (_, i) => new Uint8Array(32).fill(i + 1));
    eq(encode.encodeClaim({ points: 1n, proof }).length, 8 + 8 + 4 + 32 * n, `claim_marketing with ${n} proof nodes = ${8 + 8 + 4 + 32 * n} bytes`);
  }
  eq(encode.encodePublishSnapshot({ root: new Uint8Array(32).fill(1), totalPoints: 1n, participantCount: 1 }).length, 52, "publish_marketing_snapshot = 52 bytes");
  eq(encode.encodeSettle().length, 8, "settle_marketing = 8 bytes (the discriminator alone — permissionless, no argument)");
  eq(encode.encodeSetMarketingAuthority(new PublicKey(Buffer.alloc(32, 7))).length, 40, "set_marketing_authority = 8 + 32 = 40 bytes");
  {
    const b = encode.encodePayPaperHandsTax(50n);
    eq(b.length, 16, "pay_paper_hands_tax = 8 + 8 = 16 bytes");
    eq(b.readBigUInt64LE(8), 50n, "…excess sits at offset 8, little-endian u64");
    const disc = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8).toString("hex");
    eq(b.subarray(0, 8).toString("hex"), disc("pay_paper_hands_tax"), "…discriminator is sha256('global:pay_paper_hands_tax')[..8]");
    eq(encode.encodeSettle().toString("hex"), disc("settle_marketing"), "settle_marketing's discriminator is sha256('global:settle_marketing')[..8] — settle, not sweep");
    eq(encode.encodeClaim({ points: 1n, proof: [] }).subarray(0, 8).toString("hex"), disc("claim_marketing"), "claim_marketing's discriminator is sha256('global:claim_marketing')[..8] — the launchpad's name, not sigma_marketing's `claim`");
  }
  await throws(() => encode.encodePayPaperHandsTax(0n), "excess 0 refused client-side (program: MarketingNothingDue)", /NothingDue/);
  check(!("encodeSweep" in encode) && !("sweepKeys" in encode) && !("ixSweep" in encode), "no sweep builder survives — the allocation SETTLES (both paths burn; nobody is paid)");
  check(!("encodeCreateAllocation" in encode) && !("ixCreateAllocation" in encode) && !("ixInitializeConfig" in encode), "no create_allocation / initialize_config builder — the allocation is born inside create_launch_split, under the launchpad's existing config");

  // Layouts: offsets sum, and a synthetic account round-trips through the
  // decoder — the byte positions are the contract with the launchpad's
  // state.rs (MarketingAllocation / MarketingClaim / MarketingAuthority) and
  // sigma-gold's (PaperHandsRow, the composite hook's row).
  eq(encode.ALLOCATION_ACCOUNT_LEN, 178, "MarketingAllocation is 8 + 170 = 178 bytes (launchpad state.rs)");
  eq(encode.ALLOCATION_OFFSETS.bump + 1, encode.ALLOCATION_ACCOUNT_LEN, "…last field offset + 1 == account length (no gap, no overlap)");
  eq(
    Object.keys(encode.ALLOCATION_OFFSETS),
    ["mint", "founder", "allocationBps", "reserved", "launchAt", "claimEnd", "windowSeconds", "walletCapBps", "thresholdWallets", "thresholdMet", "snapshotRoot", "totalPoints", "participantCount", "snapshotVersion", "snapshotAt", "totalClaimed", "claimantCount", "settled", "vaultBump", "bump"],
    "…field order is state.rs's — window_seconds where tax_end was, settled where swept was (the tax period anchors on each WALLET's first claim now, in its ph row)"
  );
  eq(encode.CLAIM_ACCOUNT_LEN, 81, "MarketingClaim is 8 + 32 + 32 + 8 + 1 = 81 bytes");
  eq(encode.MARKETING_AUTHORITY_ACCOUNT_LEN, 41, "MarketingAuthority is 8 + 32 + 1 = 41 bytes");
  eq(encode.PAPERHANDS_ROW_ACCOUNT_LEN, 113, "PaperHandsRow (sigma-gold) is 8 + 105 = 113 bytes — first_claim_at joined the row");
  eq(encode.PAPERHANDS_ROW_OFFSETS.bump + 1, encode.PAPERHANDS_ROW_ACCOUNT_LEN, "PaperHandsRow: last field offset + 1 == account length");
  eq(Object.keys(encode.PAPERHANDS_ROW_OFFSETS), ["mint", "wallet", "claimed", "firstClaimAt", "lastOutflowAt", "windowOutflow", "prepaidExcess", "bump"], "PaperHandsRow field order is sigma-gold state.rs's");
  const accountDisc = (name: string) => createHash("sha256").update(`account:${name}`).digest().subarray(0, 8);
  {
    const o = encode.ALLOCATION_OFFSETS;
    const b = Buffer.alloc(encode.ALLOCATION_ACCOUNT_LEN);
    accountDisc("MarketingAllocation").copy(b, 0);
    Buffer.alloc(32, 0x11).copy(b, o.mint);
    Buffer.alloc(32, 0x22).copy(b, o.founder);
    b.writeUInt16LE(2000, o.allocationBps);
    b.writeBigUInt64LE(200_000_000_000_000n, o.reserved);
    b.writeBigInt64LE(1_800_000_000n, o.launchAt);
    b.writeBigInt64LE(1_800_604_800n, o.claimEnd);
    b.writeUInt32LE(604_800, o.windowSeconds);
    b.writeUInt16LE(500, o.walletCapBps);
    b.writeUInt16LE(100, o.thresholdWallets);
    b[o.thresholdMet] = 1;
    Buffer.alloc(32, 0xab).copy(b, o.snapshotRoot);
    b.writeBigUInt64LE(600n, o.totalPoints);
    b.writeUInt32LE(3, o.participantCount);
    b.writeUInt32LE(4, o.snapshotVersion);
    b.writeBigInt64LE(1_800_100_000n, o.snapshotAt);
    b.writeBigUInt64LE(12_345n, o.totalClaimed);
    b.writeUInt32LE(2, o.claimantCount);
    b[o.settled] = 0;
    b[o.vaultBump] = 254;
    b[o.bump] = 255;
    const a = encode.decodeAllocation(b);
    check(!!a, "synthetic MarketingAllocation decodes");
    if (a) {
      eq([a.mint, a.founder], [pk(0x11), pk(0x22)], "…mint/founder pubkeys at 8/40");
      eq([a.allocationBps, a.reserved, a.launchAt, a.claimEnd, a.windowSeconds], [2000, 200_000_000_000_000n, 1_800_000_000n, 1_800_604_800n, 604_800], "…bps 2000, reserved 2e14 (20% of 1e15), launch_at, claim_end, window_seconds 7 d");
      eq([a.walletCapBps, a.thresholdWallets, a.thresholdMet], [500, 100, true], "…cap 500, threshold 100 (20 % × five per percent), met");
      eq([a.snapshotRoot, a.totalPoints, a.participantCount, a.snapshotVersion, a.snapshotAt], ["ab".repeat(32), 600n, 3, 4, 1_800_100_000n], "…snapshot fields");
      eq([a.totalClaimed, a.claimantCount, a.settled, a.vaultBump, a.bump], [12_345n, 2, false, 254, 255], "…claim counters, settled, bumps");
      eq([a.swept, a.taxEnd], [a.settled, a.launchAt + BigInt(constants.TAX_PERIOD_SECS)], "…the v1 names the UI still reads are DERIVED: swept == settled, taxEnd == launch_at + 7 d (the binding per-wallet period lives in the ph row)");
    }
    eq(encode.decodeAllocation(b.subarray(0, 177)), null, "a 177-byte buffer decodes to null, never to shifted fields");
    eq(encode.decodeAllocation(Buffer.concat([b, Buffer.alloc(4)])), null, "a v1-length (182) buffer decodes to null too — the decoder holds the exact size");
    const wrongDisc = Buffer.from(b);
    wrongDisc[0] ^= 1;
    eq(encode.decodeAllocation(wrongDisc), null, "wrong discriminator → null");
  }
  {
    const o = encode.PAPERHANDS_ROW_OFFSETS;
    const b = Buffer.alloc(encode.PAPERHANDS_ROW_ACCOUNT_LEN);
    accountDisc("PaperHandsRow").copy(b, 0);
    Buffer.alloc(32, 0x11).copy(b, o.mint);
    Buffer.alloc(32, 0x33).copy(b, o.wallet);
    b.writeBigUInt64LE(1000n, o.claimed);
    b.writeBigInt64LE(1_799_999_000n, o.firstClaimAt);
    b.writeBigInt64LE(1_800_000_500n, o.lastOutflowAt);
    b.writeBigUInt64LE(150n, o.windowOutflow);
    b.writeBigUInt64LE(67n, o.prepaidExcess);
    b[o.bump] = 253;
    const r = encode.decodePaperHandsRow(b);
    check(!!r, "synthetic PaperHandsRow decodes");
    if (r) {
      eq([r.mint, r.wallet, r.claimed, r.firstClaimAt, r.lastOutflowAt, r.windowOutflow, r.prepaidExcess, r.bump], [pk(0x11), pk(0x33), 1000n, 1_799_999_000n, 1_800_000_500n, 150n, 67n, 253], "…every field at its state.rs offset, first_claim_at included");
    }
    eq(encode.decodePaperHandsRow(b.subarray(0, 105)), null, "a v1-length (105) row → null, never a row with the clock fields shifted");
  }

  // Account lists — the launchpad IDL's, slot by slot (named accounts only:
  // the composite hook's five extras travel as remaining accounts the client
  // appends at send time from the mint's validation list).
  const MINT = new PublicKey(Buffer.alloc(32, 2));
  const CLAIMANT = new PublicKey(Buffer.alloc(32, 3));
  const FOUNDER_PK = new PublicKey(Buffer.alloc(32, 5));
  const TEAM_PK = new PublicKey(Buffer.alloc(32, 6));
  const LAUNCHPAD_ID = programs.SIGMA_PROGRAM_ID;
  const GOLD_ID = pda.paperhandsProgramId();
  const market = programs.deriveSigmaMarket(MINT)[0];
  const allocation = pda.allocationPda(MINT);
  type AccountKey = import("../src/lib/marketing/onchain/encode").AccountKey;
  const roles = (keys: AccountKey[]) => keys.map((k) => `${k.isSigner ? "s" : "-"}${k.isWritable ? "w" : "-"}`).join(" ");
  {
    const keys = encode.ixClaim({ mint: MINT, claimant: CLAIMANT, points: 1n, proof: [] }).keys;
    eq(keys.length, 12, "claim_marketing = 12 named accounts — the hook's extras travel as remaining accounts");
    eq(roles(keys), "-w -- -w -- -w sw -w -w -- -- -- --", "claim slot roles: allocation w · market · claim w · mint · vault w · claimant sw · claimant_token w · row w · gold_program · token · ata · system");
    check(keys[0]!.pubkey.equals(allocation), "claim slot 0 is the ['allocation', mint] ledger under the LAUNCHPAD");
    check(keys[1]!.pubkey.equals(market), "claim slot 1 is the market PDA — it signs the vault → claimant transfer and the enroll_allocation CPI");
    check(keys[2]!.pubkey.equals(pda.claimPda(allocation, CLAIMANT)), "claim slot 2 is ['mclaim', allocation, claimant]");
    check(keys[4]!.pubkey.equals(pda.vaultPda(MINT)), "claim slot 4 is the ['marketing_vault', mint] vault");
    check(keys[6]!.pubkey.equals(getAssociatedTokenAddressSync(MINT, CLAIMANT, true, TOKEN_2022_PROGRAM_ID)), "claim slot 6 is the claimant's Token-2022 ATA");
    check(keys[7]!.pubkey.equals(pda.paperHandsRowPda(MINT, CLAIMANT)), "claim slot 7 is the CLAIMANT's ['ph', mint, claimant] row under sigma-GOLD");
    check(keys[8]!.pubkey.equals(GOLD_ID), "claim slot 8 is the Gold program (the composite hook — enroll_allocation is CPI'd into it)");
    check(keys[9]!.pubkey.equals(TOKEN_2022_PROGRAM_ID), "claim slot 9 defaults to Token-2022 (every split mint is hooked)");
    check(keys[10]!.pubkey.equals(ASSOCIATED_TOKEN_PROGRAM_ID) && keys[11]!.pubkey.equals(SystemProgram.programId), "claim slots 10/11 are the ATA and System programs");
  }
  {
    const keys = encode.ixSettle({ mint: MINT }).keys;
    eq(keys.length, 5, "settle_marketing = 5 accounts — permissionless, no payer, no remaining accounts (a burn is not a transfer, so the hook never runs)");
    eq(roles(keys), "-w -- -w -w --", "settle slot roles: allocation w · market · mint w · vault w · token_program");
    check(keys[0]!.pubkey.equals(allocation) && keys[1]!.pubkey.equals(market) && keys[2]!.pubkey.equals(MINT) && keys[3]!.pubkey.equals(pda.vaultPda(MINT)) && keys[4]!.pubkey.equals(TOKEN_2022_PROGRAM_ID), "settle slots: the ledger, the market (burn authority over the vault), the MINT (writable — supply falls), the vault, Token-2022");
  }
  {
    const keys = encode.ixPayPaperHandsTax({ mint: MINT, payer: CLAIMANT, founder: FOUNDER_PK, teamWallet: null, excess: 1n }).keys;
    eq(keys.length, 15, "pay_paper_hands_tax = 15 named accounts");
    eq(roles(keys), "-- -- -- -w -- sw -w -- -w -- -w -- -- -- --", "tax slot roles: allocation · market · split · mint w · claim · payer sw · payer_token w · founder · founder_token w · team_token (None) · row w · programs");
    check(keys[0]!.pubkey.equals(allocation) && !keys[0]!.isWritable, "tax slot 0 is the allocation, read-only (the founder is read off it)");
    check(keys[1]!.pubkey.equals(market), "tax slot 1 is the market PDA — it signs the grant_excess CPI");
    check(keys[2]!.pubkey.equals(programs.deriveLaunchSplit(MINT)[0]) && !keys[2]!.isWritable, "tax slot 2 is the ['split', mint] record — the tax follows the launch's split");
    check(keys[3]!.pubkey.equals(MINT) && keys[3]!.isWritable, "tax slot 3 is the MINT, writable — the holders' leg of the tax is BURNED");
    check(keys[4]!.pubkey.equals(pda.claimPda(allocation, CLAIMANT)), "tax slot 4 is the PAYER's claim (must exist → MarketingNotAClaimant)");
    check(keys[6]!.pubkey.equals(getAssociatedTokenAddressSync(MINT, CLAIMANT, true, TOKEN_2022_PROGRAM_ID)), "tax slot 6 defaults to the payer's ATA");
    const custom = new PublicKey(Buffer.alloc(32, 9));
    check(encode.ixPayPaperHandsTax({ mint: MINT, payer: CLAIMANT, founder: FOUNDER_PK, teamWallet: null, payerToken: custom, excess: 1n }).keys[6]!.pubkey.equals(custom), "…or the token account the caller names (the tax leaves the account the sell will move from)");
    check(keys[7]!.pubkey.equals(FOUNDER_PK) && keys[8]!.pubkey.equals(getAssociatedTokenAddressSync(MINT, FOUNDER_PK, true, TOKEN_2022_PROGRAM_ID)), "tax slots 7/8 are the founder and the founder's ATA (the dev leg)");
    check(keys[9]!.pubkey.equals(LAUNCHPAD_ID) && !keys[9]!.isWritable, "tax slot 9 is Anchor None (the program id) when the launch has no team share");
    const withTeam = encode.ixPayPaperHandsTax({ mint: MINT, payer: CLAIMANT, founder: FOUNDER_PK, teamWallet: TEAM_PK, excess: 1n }).keys;
    check(withTeam[9]!.pubkey.equals(getAssociatedTokenAddressSync(MINT, TEAM_PK, true, TOKEN_2022_PROGRAM_ID)) && withTeam[9]!.isWritable, "…and the team wallet's ATA, writable, when it has one (split.team_bps > 0)");
    check(keys[10]!.pubkey.equals(pda.paperHandsRowPda(MINT, CLAIMANT)) && keys[10]!.isWritable, "tax slot 10 is the PAYER's row (grant_excess writes it)");
    check(keys[11]!.pubkey.equals(GOLD_ID), "tax slot 11 is the Gold program");
  }
  {
    const keys = encode.ixPublishSnapshot({ authority: CLAIMANT, mint: MINT, root: new Uint8Array(32).fill(1), totalPoints: 1n, participantCount: 1 }).keys;
    eq(keys.length, 3, "publish_marketing_snapshot = 3 accounts");
    eq(roles(keys), "-- s- -w", "publish slot roles: marketing_authority · authority s · allocation w");
    check(keys[0]!.pubkey.equals(pda.marketingAuthorityPda()) && keys[2]!.pubkey.equals(allocation), "publish slots: the ['marketing_authority'] record, then the signer, then the ledger");
  }
  {
    const keys = encode.ixSetMarketingAuthority({ authority: CLAIMANT, newAuthority: FOUNDER_PK }).keys;
    eq(keys.length, 4, "set_marketing_authority = 4 accounts");
    eq(roles(keys), "-- sw -w --", "set_marketing_authority slot roles: config · authority sw · marketing_authority w · system");
    check(keys[0]!.pubkey.equals(programs.deriveSigmaConfig()[0]) && keys[2]!.pubkey.equals(pda.marketingAuthorityPda()), "…the launchpad's config gates it (its authority signs), and the record is init_if_needed");
  }
  {
    // PDA seeds — the allocation side under the LAUNCHPAD, the hook side under GOLD.
    const [wantAlloc] = PublicKey.findProgramAddressSync([Buffer.from("allocation"), MINT.toBuffer()], LAUNCHPAD_ID);
    check(allocation.equals(wantAlloc), "allocationPda = ['allocation', mint] under the launchpad id");
    const [wantVault] = PublicKey.findProgramAddressSync([Buffer.from("marketing_vault"), MINT.toBuffer()], LAUNCHPAD_ID);
    check(pda.vaultPda(MINT).equals(wantVault), "vaultPda = ['marketing_vault', mint] under the launchpad id");
    const [wantClaim] = PublicKey.findProgramAddressSync([Buffer.from("mclaim"), allocation.toBuffer(), CLAIMANT.toBuffer()], LAUNCHPAD_ID);
    check(pda.claimPda(allocation, CLAIMANT).equals(wantClaim), "claimPda = ['mclaim', allocation, claimant] under the launchpad id");
    const [wantMetas] = PublicKey.findProgramAddressSync([Buffer.from("extra-account-metas"), MINT.toBuffer()], GOLD_ID);
    check(pda.extraAccountMetasPda(MINT).equals(wantMetas), "extraAccountMetasPda = ['extra-account-metas', mint] under the GOLD id (the composite hook's validation list)");
    const [wantRow] = PublicKey.findProgramAddressSync([Buffer.from("ph"), MINT.toBuffer(), CLAIMANT.toBuffer()], GOLD_ID);
    check(pda.paperHandsRowPda(MINT, CLAIMANT).equals(wantRow), "paperHandsRowPda = ['ph', mint, wallet] under the GOLD id");
    check(!pda.paperHandsRowPda(MINT, CLAIMANT).equals(PublicKey.findProgramAddressSync([Buffer.from("ph"), MINT.toBuffer(), CLAIMANT.toBuffer()], LAUNCHPAD_ID)[0]), "…and NOT under the launchpad id");
    check(pda.isMarketingProgramConfigured() && pda.isPaperhandsProgramConfigured(), "both successor ids resolve in this run");
    check(pda.marketingProgramId().equals(LAUNCHPAD_ID), "marketingProgramId() IS the launchpad id");
    check(pda.paperhandsProgramId().equals(GOLD_ID) && !GOLD_ID.equals(LAUNCHPAD_ID), "paperhandsProgramId() IS the Gold id, a different program");
    check(!pda.RETIRED_SIGMA_MARKETING_PROGRAM_ID.equals(LAUNCHPAD_ID) && !pda.RETIRED_SIGMA_PAPERHANDS_PROGRAM_ID.equals(GOLD_ID), "the retired sigma_marketing / sigma_paperhands ids survive only under RETIRED_ names, and neither is a successor");
  }
  {
    // Every key list vs the built IDLs — count and per-slot signer/writable,
    // plus the account layouts against the IDL's type definitions. A missing
    // IDL is a HARD FAIL with the command that produces it: the gate's whole
    // point is the program-vs-client comparison, and "could not compare" must
    // not read as "compared fine".
    type Idl = {
      address: string;
      instructions: Array<{ name: string; accounts: Array<{ name: string; signer?: boolean; writable?: boolean; optional?: boolean }> }>;
      types?: Array<{ name: string; type: { kind: string; fields?: Array<{ name: string }> } }>;
    };
    const loadIdl = (file: string): Idl | null => {
      try {
        return JSON.parse(readFileSync(join(ROOT, "target/idl", file), "utf8")) as Idl;
      } catch {
        return null;
      }
    };
    const snake = (camel: string) => camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    const idlFields = (idl: Idl, type: string) => idl.types?.find((t) => t.name === type)?.type.fields?.map((f) => f.name) ?? null;

    const lpIdl = loadIdl("sigma_launchpad.json");
    check(!!lpIdl, "target/idl/sigma_launchpad.json is present", "MISSING — run `anchor build`; the client-vs-program comparison below cannot run without it");
    if (lpIdl) {
      const lpId = new PublicKey(lpIdl.address);
      const built: Record<string, AccountKey[]> = {
        claim_marketing: encode.ixClaim({ mint: MINT, claimant: CLAIMANT, points: 1n, proof: [] }).keys,
        settle_marketing: encode.ixSettle({ mint: MINT }).keys,
        pay_paper_hands_tax: encode.ixPayPaperHandsTax({ mint: MINT, payer: CLAIMANT, founder: FOUNDER_PK, teamWallet: null, excess: 1n }).keys,
        publish_marketing_snapshot: encode.ixPublishSnapshot({ authority: CLAIMANT, mint: MINT, root: new Uint8Array(32).fill(1), totalPoints: 1n, participantCount: 1 }).keys,
        set_marketing_authority: encode.ixSetMarketingAuthority({ authority: CLAIMANT, newAuthority: FOUNDER_PK }).keys,
      };
      for (const [name, keys] of Object.entries(built)) {
        const spec = lpIdl.instructions.find((i) => i.name === name);
        if (!spec) {
          check(false, `${name}: not in the launchpad IDL`, "the IDL on disk predates the bolt-on — rebuild");
          continue;
        }
        eq(keys.length, spec.accounts.length, `${name}: ${spec.accounts.length} accounts, as the IDL declares (${spec.accounts.map((a) => a.name).join(" · ")})`);
        if (keys.length === spec.accounts.length) {
          const bad = spec.accounts
            .map((a, i) => {
              const k = keys[i]!;
              // An omitted optional is Anchor None — the program id, never writable.
              const none = !!a.optional && k.pubkey.equals(lpId);
              const roleOk = !!a.signer === k.isSigner && (none ? !k.isWritable : !!a.writable === k.isWritable);
              return roleOk ? null : `${i}:${a.name}`;
            })
            .filter((x): x is string => !!x);
          check(bad.length === 0, `${name}: every slot's signer/writable role matches the IDL`, bad.join(", "));
        }
      }
      check(!lpIdl.instructions.some((i) => i.name === "create_allocation" || i.name === "init_allocation"), "the launchpad IDL has no create_allocation / init_allocation — the allocation is born inside create_launch_split");
      check(lpIdl.instructions.some((i) => i.name === "create_launch_marketing"), "…create_launch_marketing is still declared (the deployed slot; it refuses with MarketingRetiredUseSplit)");
      eq(idlFields(lpIdl, "MarketingAllocation"), Object.keys(encode.ALLOCATION_OFFSETS).map(snake), "IDL `MarketingAllocation` field order == ALLOCATION_OFFSETS (the decoder's byte positions)");
      eq(idlFields(lpIdl, "MarketingClaim"), ["allocation", "claimant", "claimed", "bump"], "IDL `MarketingClaim` field order == the decoder's");
      eq(idlFields(lpIdl, "MarketingAuthority"), ["authority", "bump"], "IDL `MarketingAuthority` field order == the decoder's");
      eq(lpIdl.address, LAUNCHPAD_ID.toBase58(), "launchpad IDL address == the id the client resolves (NEXT_PUBLIC_SIGMA_PROGRAM_ID)");
    }

    const goldIdl = loadIdl("sigma_gold.json");
    check(!!goldIdl, "target/idl/sigma_gold.json is present", "MISSING — run `anchor build`. The PaperHandsRow layout the sell path decodes cannot be checked against the composite hook without it.");
    if (goldIdl) {
      eq(idlFields(goldIdl, "PaperHandsRow"), Object.keys(encode.PAPERHANDS_ROW_OFFSETS).map(snake), "gold IDL `PaperHandsRow` field order == PAPERHANDS_ROW_OFFSETS");
      for (const name of ["enroll_allocation", "grant_excess", "execute"]) {
        check(goldIdl.instructions.some((i) => i.name === name), `gold IDL declares ${name}`);
      }
      eq(goldIdl.address, GOLD_ID.toBase58(), "gold IDL address == the id the client resolves (NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID)");
    }
  }

  } catch (e) {
    check(false, "§6 threw — the marketing encoders or their layouts moved out from under this section; re-pin it", String(e instanceof Error ? e.stack ?? e.message : e));
  }

  /* ── 6b. Paper-hands worked vector ─────────────────────────────────── */
  console.log("\n── 6b. Paper-hands arithmetic — the §2.1 worked check through the TS mirror ──");
  try {
  {
    const T0 = 1_800_000_000n;
    const firstClaimAt = T0 - 3600n; // an hour into THIS wallet's tax period
    const taxEnd = ph.taxEndFor(firstClaimAt);
    eq(taxEnd, firstClaimAt + BigInt(constants.TAX_PERIOD_SECS), "taxEndFor = first_claim_at + 7 days — the period is the WALLET's, from its first claim, not the launch's");
    eq(ph.freeAmount(1000n), 200n, "free(1000) = 200 (20%)");
    eq(ph.freeAmount(999n), 199n, "free(999) = 199 — floors, never rounds a base unit up");
    eq([ph.taxForExcess(1n), ph.taxForExcess(3n), ph.taxForExcess(100n), ph.taxForExcess(50n)], [1n, 1n, 33n, 17n], "tax ceil: 1 → 1, 3 → 1, 100 → 33, 50 → 17");
    eq(ph.taxForExcess(0n), 0n, "tax(0) = 0");
    let row: import("../src/lib/marketing/onchain/paperHandsMath").PaperHandsWindow = { claimed: 1000n, firstClaimAt, lastOutflowAt: 0n, windowOutflow: 0n, prepaidExcess: 0n };
    // Exactly 20% passes; +1 is refused.
    eq(ph.applyOutflow(row, 200n, T0).ok, true, "exactly the free 200 passes");
    eq(ph.applyOutflow(row, 201n, T0), { ok: false, error: "PaperHandsTaxDue", needed: 1n, prepaid: 0n }, "201 is refused: needed 1, prepaid 0");
    // The worked row.
    const r1 = ph.applyOutflow(row, 150n, T0);
    check(r1.ok, "sell 150 → passes (150 ≤ 200)");
    if (!r1.ok) return;
    row = r1.row;
    eq([row.windowOutflow, row.lastOutflowAt], [150n, T0], "…outflow 150, window anchored at T0");
    const refused = ph.applyOutflow(row, 100n, T0 + 60n);
    eq(refused, { ok: false, error: "PaperHandsTaxDue", needed: 50n, prepaid: 0n }, "sell 100 more → PaperHandsTaxDue (needed 50, prepaid 0)");
    const q = ph.quotePaperHandsTax({ row, amount: 100n, now: T0 + 60n });
    eq(q, { applies: true, excess: 50n, tax: 17n, free: 200n, windowOutflow: 150n, prepaid: 0n, taxEnd }, "client quote: excess 50, tax ceil(50 × 0.33) = 17, the period end read off the row");
    // The tax follows the launch's split (team 10 / dev 20 / holders 20 of
    // the 50-bps leg): the team's and the dev's legs are TRANSFERS and cross
    // the hook; the holders' leg is BURNED and never does.
    const legs = ph.splitTax(q.tax, { teamBps: 10, holdersBps: 20 });
    eq(legs, { team: 3n, holders: 6n, dev: 8n, measured: 11n }, "17 by the split: team 17×10/50 = 3, holders 17×20/50 = 6, dev the remainder 8 (dust to the dev); measured = team + dev = 11");
    row = ph.grantExcess(row, q.excess, legs.measured, T0 + 60n);
    eq(row.prepaidExcess, 61n, "grant_excess(50, measured 11) → prepaid 61: the excess the sell will move plus the two tax transfers that cross the hook");
    const taxMove = ph.applyOutflow(row, legs.measured, T0 + 60n);
    check(taxMove.ok, "the 11 tokens of tax transfers pass through the hook");
    if (!taxMove.ok) return;
    row = taxMove.row;
    eq(row.windowOutflow, 161n, "…outflow 161 (needed 0 — the tax transfers sit inside the allowance)");
    const sell = ph.applyOutflow(row, 100n, T0 + 61n);
    check(sell.ok, "the 100-token sell passes");
    if (!sell.ok) return;
    row = sell.row;
    eq(row.windowOutflow, 261n, "…outflow 261, needed 61 ≤ prepaid 61 — exactly covered, nothing spare");
    eq(ph.applyOutflow(row, 1n, T0 + 62n).ok, false, "…and one more base unit is refused (the allowance is spent)");
    eq(ph.quotePaperHandsTax({ row, amount: 30n, now: T0 + 62n }).excess, 30n, "a further 30 quotes excess 30 (prepaid already consumed)");
    // 24 h reset: not at 23 h 59 m, yes at 24 h.
    check(!ph.windowExpired(row.lastOutflowAt, row.lastOutflowAt + 86_399n), "window still live at 23 h 59 m 59 s");
    check(ph.windowExpired(row.lastOutflowAt, row.lastOutflowAt + 86_400n), "window expired at exactly 24 h");
    const fresh = ph.effectiveWindow(row, row.lastOutflowAt + 86_400n);
    eq([fresh.windowOutflow, fresh.prepaidExcess, fresh.claimed], [0n, 0n, 1000n], "after 24 quiet hours the window resets; claimed is kept");
    eq(ph.applyOutflow(row, 200n, row.lastOutflowAt + 86_400n).ok, true, "…so the full free 200 passes again");
    // No window yet.
    check(ph.windowExpired(0n, T0), "last_outflow_at 0 = no window yet = expired");
    // Period end is inclusive: now == tax_end is free; the client says so too.
    eq(ph.taxPeriodOver(taxEnd, taxEnd), true, "now == tax_end → period over");
    eq(ph.taxPeriodOver(taxEnd, taxEnd - 1n), false, "one second before → still measured");
    eq(ph.periodOver(firstClaimAt, taxEnd), true, "periodOver(first_claim_at, now) agrees — the row carries the anchor, not the allocation");
    eq(ph.quotePaperHandsTax({ row, amount: 10_000n, now: taxEnd }).applies, false, "quote at tax_end: applies false");
    eq(ph.quotePaperHandsTax({ row: null, amount: 10_000n, now: T0 }), { applies: false, excess: 0n, tax: 0n, free: 0n, windowOutflow: 0n, prepaid: 0n, taxEnd: 0n }, "no row (never claimed) → applies false, no period");
    // Claimed growth mid-window raises the free amount.
    const grown = { ...row, claimed: 2000n };
    eq(ph.freeAmount(grown.claimed), 400n, "a re-claim to 2000 raises free to 400 mid-window");
    eq(ph.applyOutflow(grown, 139n, T0 + 63n).ok, true, "…outflow 261 + 139 = 400 passes against the new free amount");
    eq(ph.applyOutflow(grown, 200n, T0 + 63n).ok, true, "…and 200 passes too: the prepaid 61 is an allowance ABOVE free, so free 400 + 61 covers 461");
    eq(ph.applyOutflow(grown, 201n, T0 + 63n), { ok: false, error: "PaperHandsTaxDue", needed: 62n, prepaid: 61n }, "…+1 is refused (needed 62 > prepaid 61)");
    // The grant re-anchors an expired window so the tax lands inside it.
    const stale = { claimed: 1000n, firstClaimAt, lastOutflowAt: T0 - 90_000n, windowOutflow: 500n, prepaidExcess: 300n };
    const g = ph.grantExcess(stale, 10n, 4n, T0);
    eq([g.windowOutflow, g.prepaidExcess, g.lastOutflowAt], [0n, 14n, T0], "grant on an expired window: reset first, then prepaid = excess + measured, clock = now");
    await throws(() => ph.grantExcess(stale, 0n, 0n, T0), "grant of 0 excess throws (BadAmount)", /BadAmount/);
  }
  } catch (e) {
    check(false, "§6b threw — the paper-hands TS mirror moved out from under this section; re-pin it", String(e instanceof Error ? e.stack ?? e.message : e));
  }

  /* ── 6c. Id + constant parity across crates and the app ────────────── */
  console.log("\n── 6c. Id and constant parity (source text, no build) ──");
  {
    const B58 = "[1-9A-HJ-NP-Za-km-z]{32,44}";
    const readOrNull = (rel: string): string | null => {
      try {
        return readFileSync(join(ROOT, rel), "utf8");
      } catch {
        return null;
      }
    };
    const grab = (src: string | null, re: RegExp) => (src ? re.exec(src)?.[1] ?? null : null);
    const phLib = readOrNull("programs/sigma-paperhands/src/lib.rs");
    const phConst = readOrNull("programs/sigma-paperhands/src/constants.rs");
    const mktLib = readOrNull("programs/sigma-marketing/src/lib.rs");
    const mktConst = readOrNull("programs/sigma-marketing/src/constants.rs");
    const dexConst = readOrNull("programs/sigma-dex/src/constants.rs");
    const envExample = readOrNull(".env.example");
    check(!!phLib && !!phConst, "programs/sigma-paperhands/src/{lib,constants}.rs exist", "the paper-hands crate is not in the tree yet (R1) — every parity check below depends on it");
    const phId = grab(phLib, new RegExp(`declare_id!\\("(${B58})"\\)`));
    const mktId = grab(mktLib, new RegExp(`declare_id!\\("(${B58})"\\)`));
    const dexPin = grab(dexConst, new RegExp(`pub const PAPERHANDS_PROGRAM_ID: Pubkey\\s*=\\s*pubkey!\\("(${B58})"\\)`));
    const phMktPin = grab(phConst, new RegExp(`pub const MARKETING_PROGRAM_ID: Pubkey\\s*=\\s*pubkey!\\("(${B58})"\\)`));
    check(!!phId, "paper-hands declare_id! is readable", `got ${phId}`);
    check(!!mktId, "marketing declare_id! is readable", `got ${mktId}`);
    check(!!dexPin, "sigma-dex PAPERHANDS_PROGRAM_ID pin is readable", "pattern did not match programs/sigma-dex/src/constants.rs — not yet appended (R3), or renamed");
    check(!!phMktPin, "paper-hands MARKETING_PROGRAM_ID pin is readable");
    if (phId && dexPin) check(phId === dexPin, "paper-hands declare_id == sigma-dex PAPERHANDS_PROGRAM_ID", `declares ${phId}, DEX pins ${dexPin} — the DEX admits the wrong hook`);
    if (phId && envExample) {
      // The comment on the NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID block names the devnet id.
      const block = envExample.slice(Math.max(0, envExample.indexOf("NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID") - 600), envExample.indexOf("NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID"));
      check(block.includes(phId), ".env.example's paper-hands comment names the declare_id", `expected ${phId} within the 600 chars before NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID`);
    }
    if (phId) eq(phId, "NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2", "paper-hands declare_id is the spec §2 id");
    if (mktId) eq(mktId, "Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ", "marketing declare_id is the spec §2 id");
    if (phMktPin && mktId) check(phMktPin === mktId, "paper-hands MARKETING_PROGRAM_ID == marketing declare_id", `pins ${phMktPin}, marketing declares ${mktId} — the hook would read the wrong program's Allocation`);

    // Rust integer constants, evaluated: `7 * 86_400` → 604800. Only digits,
    // underscores, whitespace and * + are admitted, so this is arithmetic on
    // literals, never code execution.
    const rustConst = (src: string | null, name: string): number | null => {
      const m = src ? new RegExp(`pub const ${name}: (?:u16|u32|u64|i64)\\s*=\\s*([0-9_\\s*+]+);`).exec(src) : null;
      if (!m) return null;
      const expr = m[1]!.replace(/_/g, "").replace(/\s+/g, "");
      if (!/^[0-9*+]+$/.test(expr)) return null;
      return expr.split("+").reduce((sum, term) => sum + term.split("*").reduce((p, f) => p * Number(f), 1), 0);
    };
    // ── The LIVE sources (fee-split pivot, 2026-10-11): the launchpad's
    // marketing bolt-on and sigma_gold's composite hook. sigma_marketing and
    // sigma_paperhands are deployed and RETIRED (the launchpad's
    // create_launch_marketing refuses with MarketingRetiredUseSplit); their
    // ids are still pinned above because the deployed DEX admits their hook
    // on legacy mints, but the NUMBERS the client mirrors are the launchpad's
    // (programs/sigma-launchpad/src/constants.rs) and sigma_gold's
    // (programs/sigma-gold/src/constants.rs) from here on. Each row names the
    // Rust constant and the client mirror(s) that may carry it — the first
    // defined one is compared; none defined is a hard fail, because an
    // unmirrored number is one the form cannot refuse before a signature.
    const lpConst = readOrNull("programs/sigma-launchpad/src/constants.rs");
    const goldConst = readOrNull("programs/sigma-gold/src/constants.rs");
    check(!!lpConst && !!goldConst, "programs/sigma-launchpad/src/constants.rs and programs/sigma-gold/src/constants.rs exist");
    const c = constants as Record<string, unknown>;
    const mirror = (names: string[]): [string, number] | null => {
      for (const n of names) if (typeof c[n] === "number") return [n, c[n] as number];
      return null;
    };
    const parity: Array<[string, string | null, string, string[]]> = [
      ["sigma-launchpad", lpConst, "MARKETING_MIN_BPS", ["MARKETING_MIN_BPS", "MIN_ALLOCATION_BPS"]],
      ["sigma-launchpad", lpConst, "MARKETING_MAX_BPS", ["MARKETING_MAX_BPS", "MAX_ALLOCATION_BPS"]],
      ["sigma-launchpad", lpConst, "MARKETING_WALLETS_PER_PERCENT", ["MARKETING_WALLETS_PER_PERCENT", "WALLETS_PER_PERCENT", "THRESHOLD_WALLETS_PER_PERCENT"]],
      ["sigma-launchpad", lpConst, "MARKETING_MIN_WINDOW_SECONDS", ["MARKETING_MIN_WINDOW_SECS", "MIN_CLAIM_WINDOW_SECS", "MIN_WINDOW_SECS"]],
      ["sigma-launchpad", lpConst, "MARKETING_MAX_WINDOW_SECONDS", ["MARKETING_MAX_WINDOW_SECS", "MAX_CLAIM_WINDOW_SECS", "MAX_WINDOW_SECS"]],
      ["sigma-launchpad", lpConst, "MARKETING_CLAIM_GRACE_SECONDS", ["MARKETING_CLAIM_GRACE_SECS", "CLAIM_GRACE_SECS"]],
      ["sigma-launchpad", lpConst, "MARKETING_WALLET_CAP_BPS", ["MARKETING_WALLET_CAP_BPS", "DEFAULT_WALLET_CAP_BPS", "WALLET_CAP_BPS"]],
      ["sigma-launchpad", lpConst, "PAPER_HANDS_TAX_BPS", ["PAPER_HANDS_TAX_BPS", "PAPERHANDS_TAX_BPS"]],
      ["sigma-gold", goldConst, "FREE_BPS", ["PAPERHANDS_FREE_BPS", "PAPER_HANDS_FREE_BPS"]],
      ["sigma-gold", goldConst, "TAX_BPS", ["PAPERHANDS_TAX_BPS", "PAPER_HANDS_TAX_BPS"]],
      ["sigma-gold", goldConst, "WINDOW_SECONDS", ["PAPERHANDS_WINDOW_SECS", "PAPER_HANDS_WINDOW_SECS"]],
      ["sigma-gold", goldConst, "TAX_PERIOD_SECONDS", ["TAX_PERIOD_SECS", "PAPERHANDS_TAX_PERIOD_SECS"]],
    ];
    for (const [crate, src, name, clientNames] of parity) {
      const rs = rustConst(src, name);
      const m = mirror(clientNames);
      check(rs !== null, `${crate} ${name} is readable`, src ? "pattern did not match — renamed, or not yet added" : "crate source missing");
      check(!!m, `constants.ts mirrors ${crate}::${name} under one of ${clientNames.join(" / ")}`, "no mirror exported — the client cannot refuse an out-of-range value before a signature (Stream C2 adds it)");
      if (rs !== null && m) check(rs === m[1], `${crate} ${name} (${rs}) == constants.ts ${m[0]} (${m[1]})`);
    }
    // The founder's pins, as numbers: 1–20 % in whole percents (100 ≤ bps ≤
    // 2000), five wallets per percent, a 24 h–21 d window defaulting to 7 d,
    // a 5 % per-wallet cap, the 33 % tax on the excess over the 20 % free
    // move in a rolling 24 h window, measured for 7 d from the first claim.
    const n = (name: string) => rustConst(lpConst, name);
    check(n("MARKETING_MIN_BPS") === 100 && n("MARKETING_MAX_BPS") === 2000, "the allocation slider is 1–20 % of supply in whole percents (MARKETING_MIN_BPS 100, MARKETING_MAX_BPS 2000)");
    check(n("MARKETING_WALLETS_PER_PERCENT") === 5, "the wallet threshold is five per percent (MARKETING_WALLETS_PER_PERCENT 5)");
    check(n("MARKETING_MIN_WINDOW_SECONDS") === 86_400 && n("MARKETING_MAX_WINDOW_SECONDS") === 21 * 86_400, "the window is 24 hours to 21 days (MARKETING_MIN/MAX_WINDOW_SECONDS)");
    check(n("MARKETING_CLAIM_GRACE_SECONDS") === 7 * 86_400 && n("MARKETING_WALLET_CAP_BPS") === 500, "claims stay open 7 days past the window; no wallet takes more than 5 % (MARKETING_CLAIM_GRACE_SECONDS, MARKETING_WALLET_CAP_BPS)");
    check(n("PAPER_HANDS_TAX_BPS") === 3300 && rustConst(goldConst, "TAX_BPS") === 3300 && rustConst(goldConst, "FREE_BPS") === 2000 && rustConst(goldConst, "WINDOW_SECONDS") === 86_400 && rustConst(goldConst, "TAX_PERIOD_SECONDS") === 7 * 86_400,
      "the paper-hands rule is 33 % of the excess over 20 % free per rolling 24 h, for 7 days — the same 3300 in the launchpad (the payer) and sigma_gold (the hook)");
    const windowDefault = mirror(["MARKETING_DEFAULT_WINDOW_SECS", "DEFAULT_CLAIM_WINDOW_SECS", "CLAIM_WINDOW_SECS"]);
    check(!!windowDefault && windowDefault[1] === 7 * 86_400, `the form's default window is 7 days (${windowDefault ? `${windowDefault[0]} = ${windowDefault[1]}` : "no default exported"}) — inside the 24 h–21 d bounds`);
    for (const [label, src] of [["sigma-paperhands", phLib], ["sigma-marketing", mktLib]] as const) {
      if (src) check(!/cashback/i.test(src), `${label} lib.rs (retired, still in the tree) never says "cashback" — verify-fee-invariants §4c scans every crate; this is the retired crates' own line`);
    }
  }

  /* ── 7. OAuth ──────────────────────────────────────────────────────── */
  console.log("\n── 7. OAuth 2.0 + PKCE ──");
  eq(
    oauth.pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    "S256 challenge matches RFC 7636 appendix B"
  );
  {
    const p = oauth.createPkce();
    check(p.verifier.length >= 43 && /^[A-Za-z0-9\-_]+$/.test(p.verifier), "verifier is ≥43 unreserved chars");
    eq(p.challenge, oauth.pkceChallenge(p.verifier), "createPkce challenge derives from its verifier");
  }
  {
    const url = new URL(oauth.buildAuthorizeUrl({ clientId: "cid", redirectUri: "https://sigma.test/api/x/callback", state: "st", challenge: "ch" }));
    check(url.origin + url.pathname === "https://x.com/i/oauth2/authorize", "authorize URL is x.com/i/oauth2/authorize");
    eq(url.searchParams.get("response_type"), "code", "response_type=code");
    eq(url.searchParams.get("scope"), "tweet.read users.read offline.access", "scope is the three read-only scopes");
    eq(url.searchParams.get("code_challenge_method"), "S256", "code_challenge_method=S256");
    eq(url.searchParams.get("redirect_uri"), "https://sigma.test/api/x/callback", "redirect_uri carried");
  }
  eq(oauth.xRedirectUri("https://sigma.test/", null), "https://sigma.test/api/x/callback", "redirect URI derives from origin when env is unset");
  eq(oauth.xRedirectUri("https://sigma.test", { clientId: "a", clientSecret: "b", redirectUrl: "https://prod/cb" }), "https://prod/cb", "X_OAUTH_REDIRECT_URL wins when set");
  {
    const secret = "client-secret";
    const now = new Date("2026-09-30T12:00:00Z");
    const payload = { state: "s1", verifier: "v1", next: "/communities", iat: now.getTime() };
    const cookie = oauth.sealOAuthCookie(payload, secret);
    eq(oauth.openOAuthCookie(cookie, secret, now), payload, "signed cookie round-trips");
    eq(oauth.openOAuthCookie(cookie, "other-secret", now), null, "wrong secret → null");
    eq(oauth.openOAuthCookie(cookie.slice(0, -1) + (cookie.endsWith("A") ? "B" : "A"), secret, now), null, "flipped MAC char → null");
    {
      const [body, mac] = cookie.split(".");
      const tampered = Buffer.from(JSON.stringify({ ...payload, state: "s2" })).toString("base64url");
      eq(oauth.openOAuthCookie(`${tampered}.${mac}`, secret, now), null, "edited body with the old MAC → null");
      check(body !== tampered, "…(the bodies did differ)");
    }
    eq(oauth.openOAuthCookie(cookie, secret, new Date(now.getTime() + 601_000)), null, "601 s later → expired → null");
    check(oauth.openOAuthCookie(cookie, secret, new Date(now.getTime() + 599_000)) !== null, "599 s later → still valid");
    eq(oauth.openOAuthCookie("", secret, now), null, "empty → null");
    eq(oauth.openOAuthCookie("no-dot-here", secret, now), null, "no separator → null");
    check(oauth.stateMatches("s1", "s1") && !oauth.stateMatches("s2", "s1") && !oauth.stateMatches(null, "s1"), "stateMatches: equal / different / missing");
    eq(oauth.oauthCookieAttributes("https://sigma.test").secure, true, "cookie is Secure on https");
    eq(oauth.oauthCookieAttributes("http://localhost:3000").secure, false, "…and not on plain-http localhost");
    eq(oauth.oauthCookieAttributes("https://x").sameSite, "lax", "SameSite=Lax (the callback is a top-level navigation from x.com)");
  }
  {
    const cfg = { clientId: "cid", clientSecret: "csec", redirectUrl: null };
    let captured: { url: string; init?: RequestInit } | null = null;
    const fetchImpl: typeof fetch = async (url, init) => {
      captured = { url: String(url), init };
      return new Response(JSON.stringify({ access_token: "AT", refresh_token: "RT", expires_in: 7200, scope: "tweet.read users.read offline.access" }), { status: 200 });
    };
    const now = new Date("2026-09-30T12:00:00Z");
    const set = await oauth.exchangeCodeForTokens({ code: "c0de", verifier: "ver", redirectUri: "https://s/cb", cfg, fetchImpl, now });
    eq(set.accessToken, "AT", "exchange returns the access token");
    eq(set.refreshToken, "RT", "…and the refresh token");
    eq(set.expiresAt?.toISOString(), "2026-09-30T14:00:00.000Z", "expires_in 7200 → +2h");
    eq(captured!.url, "https://api.x.com/2/oauth2/token", "POSTs the token endpoint");
    const headers = captured!.init!.headers as Record<string, string>;
    eq(headers.Authorization, "Basic " + Buffer.from("cid:csec").toString("base64"), "Basic auth is client_id:client_secret");
    const form = new URLSearchParams(String(captured!.init!.body));
    eq(
      [form.get("grant_type"), form.get("code"), form.get("redirect_uri"), form.get("code_verifier"), form.get("client_id")],
      ["authorization_code", "c0de", "https://s/cb", "ver", "cid"],
      "form body carries grant_type/code/redirect_uri/code_verifier/client_id"
    );
    const failing: typeof fetch = async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    try {
      await oauth.refreshAccessToken({ refreshToken: "RT", cfg, fetchImpl: failing });
      check(false, "refresh failure throws");
    } catch (e) {
      check(e instanceof oauth.XOAuthError && e.status === 400 && e.code === "invalid_grant", "refresh failure → XOAuthError(400, invalid_grant)");
      check(!(e as Error).message.includes("RT"), "…and the message does not echo the token");
    }
    const me: typeof fetch = async () => new Response(JSON.stringify({ data: { id: "123", username: "maxgains", name: "Max" } }), { status: 200 });
    eq(await oauth.fetchXMe({ accessToken: "AT", fetchImpl: me }), { id: "123", username: "maxgains", name: "Max" }, "/2/users/me maps id/username/name");
  }

  /* ── 8. Timeline API ───────────────────────────────────────────────── */
  console.log("\n── 8. Timeline mapping and the fetch loop ──");
  const item = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    text: `post ${id}`,
    created_at: "2026-09-29T10:00:00.000Z",
    public_metrics: { like_count: 1, reply_count: 0, retweet_count: 0, quote_count: 0 },
    ...extra,
  });
  eq(api.mapTimelineItem(item("1"))?.kind, "POST", "plain item → POST");
  eq(api.mapTimelineItem(item("2", { referenced_tweets: [{ type: "quoted", id: "9" }] }))?.kind, "QUOTE", "quoted reference → QUOTE");
  eq(api.mapTimelineItem(item("3", { referenced_tweets: [{ type: "retweeted", id: "9" }] })), null, "retweeted reference → dropped");
  eq(api.mapTimelineItem(item("4", { referenced_tweets: [{ type: "replied_to", id: "9" }] })), null, "replied_to reference → dropped (defensive)");
  eq(api.mapTimelineItem(item("5", { referenced_tweets: [{ type: "quoted", id: "9" }, { type: "retweeted", id: "8" }] })), null, "quote + retweet → dropped (repost wins)");
  eq(api.mapTimelineItem(item("6", { note_tweet: { text: "the long $CAT text" } }))?.text, "the long $CAT text", "note_tweet.text replaces the truncated text");
  eq(api.mapTimelineItem(item("7", { created_at: undefined })), null, "no created_at → dropped");
  eq(api.mapTimelineItem({ text: "no id" }), null, "no id → dropped");
  eq(api.mapTimelineItem(item("8"))?.postedAt.toISOString(), "2026-09-29T10:00:00.000Z", "created_at → postedAt");
  {
    const u = new URL(api.timelineUrl({ xUserId: "42", sinceId: "100", paginationToken: "tok" }));
    eq(u.pathname, "/2/users/42/tweets", "path is /2/users/:id/tweets");
    eq(u.searchParams.get("exclude"), "replies", "exclude=replies");
    eq(u.searchParams.get("max_results"), "100", "max_results=100");
    eq(u.searchParams.get("tweet.fields"), "public_metrics,created_at,referenced_tweets,note_tweet,entities", "tweet.fields as specified");
    eq(u.searchParams.get("since_id"), "100", "since_id carried");
    eq(u.searchParams.get("pagination_token"), "tok", "pagination_token carried");
    check(!u.searchParams.has("start_time"), "no start_time when none given");
    check(!u.searchParams.has("until_id"), "no until_id when none given");
    eq(new URL(api.timelineUrl({ xUserId: "42", untilId: "77" })).searchParams.get("until_id"), "77", "until_id carried (backfill of a hole)");
    const s = new URL(api.timelineUrl({ xUserId: "42", startTime: new Date("2026-09-01T00:00:00.123Z") }));
    eq(s.searchParams.get("start_time"), "2026-09-01T00:00:00Z", "start_time is whole-second RFC3339");
    const clamped = new URL(api.timelineUrl({ xUserId: "42", startTime: new Date("2000-01-01T00:00:00Z") }));
    eq(clamped.searchParams.get("start_time"), "2010-11-06T00:00:00Z", "start_time clamped to X's 2010-11-06 floor");
  }
  {
    // Two pages, then done.
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (url) => {
      const u = new URL(String(url));
      calls.push(u.toString());
      if (!u.searchParams.has("pagination_token")) {
        return new Response(JSON.stringify({ data: [item("10"), item("9", { referenced_tweets: [{ type: "retweeted" }] })], meta: { newest_id: "10", oldest_id: "9", next_token: "p2", result_count: 2 } }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [item("8"), item("10")], meta: { oldest_id: "8", result_count: 2 } }), { status: 200 });
    };
    const r = await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", sinceId: "5", maxPages: 10, fetchImpl });
    eq(r.posts.map((p) => p.id), ["10", "8"], "two pages: repost dropped, duplicate id deduped");
    eq(r.newestId, "10", "newestId from the first page's meta");
    eq(r.oldestId, "8", "oldestId from the LAST page's meta");
    eq(r.complete, true, "complete: the walk reached the end (no next_token)");
    eq(r.pages, 2, "stopped when next_token was absent");
    eq(r.rateLimitedUntil, null, "not rate limited");
    check(new URL(calls[1]!).searchParams.get("pagination_token") === "p2", "second call carried pagination_token=p2");
    check(new URL(calls[1]!).searchParams.get("since_id") === "5", "…and kept since_id");
  }
  {
    // Endless next_token: maxPages bounds it.
    let n = 0;
    const fetchImpl: typeof fetch = async () => {
      n++;
      return new Response(JSON.stringify({ data: [item(String(n))], meta: { next_token: "more", newest_id: "1" } }), { status: 200 });
    };
    const r = await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 3, fetchImpl });
    eq([n, r.pages, r.posts.length], [3, 3, 3], "maxPages=3 stops after three fetches");
    eq(r.complete, false, "…and reports complete=false: X still had a next_token");
  }
  {
    // 401 → refresh once → retry same page with the new token.
    const tokens: string[] = [];
    let refreshCalls = 0;
    const fetchImpl: typeof fetch = async (_url, init) => {
      const auth = (init!.headers as Record<string, string>).Authorization;
      tokens.push(auth);
      if (auth === "Bearer OLD") return new Response("", { status: 401 });
      return new Response(JSON.stringify({ data: [item("1")], meta: { newest_id: "1" } }), { status: 200 });
    };
    const r = await api.fetchUserPosts({
      accessToken: "OLD",
      xUserId: "42",
      maxPages: 5,
      fetchImpl,
      refresh: async () => {
        refreshCalls++;
        return "NEW";
      },
    });
    eq(tokens, ["Bearer OLD", "Bearer NEW"], "401 → refresh → same page retried with the new token");
    eq([refreshCalls, r.refreshed, r.posts.length], [1, true, 1], "refresh called once, result flagged refreshed");
  }
  {
    // 401 and the refresh cannot help → XApiError(401), refresh tried once only.
    let refreshCalls = 0;
    const fetchImpl: typeof fetch = async () => new Response("", { status: 401 });
    try {
      await api.fetchUserPosts({ accessToken: "OLD", xUserId: "42", maxPages: 5, fetchImpl, refresh: async () => (refreshCalls++, "STILL_BAD") });
      check(false, "persistent 401 throws");
    } catch (e) {
      check(e instanceof api.XApiError && e.status === 401, "persistent 401 → XApiError(401)");
    }
    eq(refreshCalls, 1, "refresh attempted exactly once");
    try {
      await api.fetchUserPosts({ accessToken: "OLD", xUserId: "42", maxPages: 5, fetchImpl, refresh: async () => null });
      check(false, "401 with refresh→null throws");
    } catch (e) {
      check(e instanceof api.XApiError && e.status === 401, "401 with refresh→null → XApiError(401)");
    }
  }
  {
    // 429 stops the loop, keeps the page already fetched, records the reset.
    let n = 0;
    const now = new Date("2026-09-30T23:00:00Z");
    const fetchImpl: typeof fetch = async () => {
      n++;
      if (n === 1) return new Response(JSON.stringify({ data: [item("1")], meta: { newest_id: "1", oldest_id: "1", next_token: "p2" } }), { status: 200 });
      return new Response("", { status: 429, headers: { "x-rate-limit-reset": String(Math.floor(now.getTime() / 1000) + 600) } });
    };
    const r = await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 10, fetchImpl, now });
    eq(r.posts.length, 1, "429 on page 2: page 1's posts are kept");
    eq(r.complete, false, "…complete=false: the range below page 1 was not walked");
    eq(r.oldestId, "1", "…oldestId is page 1's oldest — the top of the hole");
    eq(r.rateLimitedUntil?.toISOString(), "2026-09-30T23:10:00.000Z", "rateLimitedUntil read from x-rate-limit-reset");
    eq(n, 2, "no further fetches after the 429");
    const noHeader = api.rateLimitReset(new Headers(), now);
    eq(noHeader.toISOString(), "2026-09-30T23:15:00.000Z", "missing reset header → now + 15 min");
  }
  {
    const fetchImpl: typeof fetch = async () => new Response("", { status: 500 });
    try {
      await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 1, fetchImpl });
      check(false, "500 throws");
    } catch (e) {
      check(e instanceof api.XApiError && e.status === 500, "500 → XApiError(500)");
    }
  }
  {
    // The caller's deadline stops the walk BETWEEN pages and says so — the
    // poll's account phase must never run on inside an account.
    let n = 0;
    const deadline = new Date(Date.now() + 60_000);
    const fetchImpl: typeof fetch = async () => {
      n++;
      deadline.setTime(0); // the clock passes the deadline while this page is in flight
      return new Response(JSON.stringify({ data: [item(String(n))], meta: { newest_id: "1", oldest_id: String(n), next_token: "more" } }), { status: 200 });
    };
    const r = await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 10, fetchImpl, deadline });
    eq([n, r.pages, r.posts.map((p) => p.id)], [1, 1, ["1"]], "deadline passes during page 1 → page 1 kept, page 2 never started");
    eq([r.complete, r.stoppedAtDeadline, r.oldestId, r.rateLimitedUntil], [false, true, "1", null], "…reported as a cut walk (complete=false, stoppedAtDeadline=true, oldestId = top of the hole), not a 429");
    n = 0;
    const r0 = await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 10, fetchImpl, deadline: new Date(0) });
    eq([n, r0.pages, r0.stoppedAtDeadline], [0, 0, true], "deadline already passed → no page is started at all");
    n = 0;
    const endless: typeof fetch = async () => {
      n++;
      return new Response(JSON.stringify({ data: [], meta: { next_token: "more" } }), { status: 200 });
    };
    const r3 = await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 2, fetchImpl: endless, deadline: new Date(Date.now() + 60_000) });
    eq([n, r3.complete, r3.stoppedAtDeadline ?? false], [2, false, false], "a far deadline changes nothing: the page cap is still the page cap, with no stoppedAtDeadline");
  }
  {
    // Every request is bounded. A hung X call must not outlive the cron
    // function (constants.ts, X_REQUEST_TIMEOUT_MS): the request carries a
    // timeout signal, and a timeout is thrown as a plain Error the poll
    // holds — never an XApiError, which would read as X's verdict.
    let signal: AbortSignal | null | undefined;
    const fetchImpl: typeof fetch = async (_url, init) => {
      signal = init?.signal;
      return new Response(JSON.stringify({ data: [], meta: {} }), { status: 200 });
    };
    await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 1, fetchImpl });
    check(signal instanceof AbortSignal && !signal.aborted, "the timeline request carries an AbortSignal (unfired on a prompt answer)");
    eq(constants.X_REQUEST_TIMEOUT_MS, 15_000, "X_REQUEST_TIMEOUT_MS is 15 s — a request, not a function lifetime");
    const timingOut: typeof fetch = async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    try {
      await api.fetchUserPosts({ accessToken: "AT", xUserId: "42", maxPages: 1, fetchImpl: timingOut });
      check(false, "a TimeoutError rejection throws");
    } catch (e) {
      check(!(e instanceof api.XApiError) && e instanceof Error && /no answer within 15000 ms/.test(e.message), "…as a plain Error naming the bound, not an XApiError");
      eq(poll.isTransientPollFailure(e), true, "…which the poll holds for the next hour, like a dropped connection");
    }
    // The token refresh the poll awaits inside the same account is bounded too.
    let refreshSignal: AbortSignal | null | undefined;
    await oauth.refreshAccessToken({
      refreshToken: "RT",
      cfg: { clientId: "id", clientSecret: "sec", redirectUrl: null },
      fetchImpl: async (_url, init) => {
        refreshSignal = init?.signal;
        return new Response(JSON.stringify({ access_token: "AT2", refresh_token: "RT2", expires_in: 7200, scope: "tweet.read" }), { status: 200 });
      },
    });
    check(refreshSignal instanceof AbortSignal, "the token-endpoint request carries an AbortSignal as well");
  }

  /* ── 9. Poll planning + a stubbed run ──────────────────────────────── */
  console.log("\n── 9. Poll: pure planning ──");
  const T = (iso: string) => new Date(iso);
  const camp = (id: string, ticker: string, registeredAt: string, extra: Partial<import("../src/lib/marketing/poll").PollCampaign> = {}) => ({
    id,
    ticker,
    chain: "solana",
    mint: pk(0x77),
    status: "REGISTERED" as const,
    registeredAt: T(registeredAt),
    allocationBps: 500,
    createdById: "creator",
    onchainAddress: null,
    launchAt: null,
    claimEnd: null,
    taxEnd: null,
    lastSnapshotVersion: 0,
    ...extra,
  });
  const CAT = camp("c-cat", "CAT", "2026-09-01T00:00:00Z");
  const DOG = camp("c-dog", "DOG", "2026-09-20T00:00:00Z", { chain: "robinhood", mint: "0x" + "ab".repeat(20) });
  const now = T("2026-09-30T23:00:00Z");
  /** The creator's funding wallet on Solana, as the stub allocation reports it. */
  const FOUNDER = pk(5);
  {
    const first = poll.planAccountFetches({ pollSinceId: null }, [CAT, DOG], now);
    eq(first.primary, { sinceId: null, startTime: CAT.registeredAt, maxPages: poll.MAX_PAGES_NEW }, "first run: start_time = earliest registration, no refresh pass");
    eq(first.refresh, null, "…refresh is null on the first run");
    const later = poll.planAccountFetches({ pollSinceId: "500" }, [CAT, DOG], now);
    eq(later.primary, { sinceId: "500", startTime: null, maxPages: poll.MAX_PAGES_NEW }, "later run: since_id fetch");
    eq(later.refresh, { sinceId: null, startTime: T("2026-09-01T00:00:00Z"), maxPages: poll.MAX_PAGES_REFRESH }, "refresh window clamps to the earliest registration (Sep 1 > Aug 31)");
    const old = poll.planAccountFetches({ pollSinceId: "500" }, [camp("x", "X", "2025-01-01T00:00:00Z")], now);
    eq(old.refresh?.startTime, T("2026-08-31T23:00:00Z"), "…else the trailing 30 days");
    eq(first.backfill, null, "no hole recorded → no backfill plan");
    const holed = poll.planAccountFetches({ pollSinceId: "500", pollGapSinceId: "120", pollGapUntilId: "300" }, [CAT, DOG], now);
    eq(holed.backfill, { sinceId: "120", startTime: null, untilId: "300", maxPages: poll.MAX_PAGES_NEW }, "hole (120, 300) → backfill with since_id 120 + until_id 300");
    const floorHole = poll.planAccountFetches({ pollSinceId: "500", pollGapSinceId: null, pollGapUntilId: "300" }, [CAT, DOG], now);
    eq(floorHole.backfill, { sinceId: null, startTime: CAT.registeredAt, untilId: "300", maxPages: poll.MAX_PAGES_NEW }, "hole with no lower id → backfill from the earliest registration up to until_id");
  }
  {
    const fp = (id: string, text: string, postedAt: string, m: Partial<import("../src/lib/marketing/types").EngagementMetrics> = {}) => ({
      id,
      text,
      postedAt: T(postedAt),
      kind: "POST" as const,
      metrics: { likeCount: 0, replyCount: 0, repostCount: 0, quoteCount: 0, ...m },
    });
    const planned = poll.planPostScores(
      [
        fp("1", "buying $CAT", "2026-09-10T00:00:00Z", { likeCount: 10 }), // 10 pts → CAT
        fp("2", "$CAT and $DOG", "2026-09-25T00:00:00Z", { quoteCount: 1, likeCount: 2 }), // 6 pts split
        fp("3", "$CAT and $DOG", "2026-09-15T00:00:00Z", { likeCount: 4 }), // DOG not registered yet → all 4 to CAT
        fp("4", "$DOG only", "2026-09-15T00:00:00Z", { likeCount: 4 }), // before DOG registration → dropped
        fp("5", "no tickers here", "2026-09-25T00:00:00Z", { likeCount: 99 }), // dropped
        fp("6", "category catalog", "2026-09-25T00:00:00Z", { likeCount: 99 }), // dropped
      ],
      [CAT, DOG]
    );
    eq(planned.map((p) => p.id), ["1", "2", "3"], "only ticker-bearing posts from after registration are planned");
    eq(planned[0]!.scores, [{ campaignId: "c-cat", points: 10 }], "post 1: 10 likes → 10 points to CAT");
    eq(planned[1]!.scores, [{ campaignId: "c-cat", points: 3 }, { campaignId: "c-dog", points: 3 }], "post 2: 6 points split 3/3");
    eq(planned[1]!.tickers, ["CAT", "DOG"], "post 2 tickers in registration order");
    eq(planned[2]!.scores, [{ campaignId: "c-cat", points: 4 }], "post 3: DOG unregistered at post time → CAT gets all 4, no split");
    eq(planned[2]!.tickers, ["CAT"], "…and DOG is not recorded on the post");
    {
      // A CLOSED neighbour: in the divisor while the post fell inside its
      // window, never a row; outside its window, not even in the divisor.
      const CAT_CLOSED = camp("c-cat", "CAT", "2026-09-01T00:00:00Z", { status: "CLOSED", claimEnd: T("2026-09-27T00:00:00Z") });
      const withClosed = poll.planPostScores(
        [
          fp("a", "$CAT $DOG", "2026-09-25T00:00:00Z", { quoteCount: 1, likeCount: 2 }), // 6 pts, inside CAT's window
          fp("b", "$CAT $DOG", "2026-09-28T00:00:00Z", { quoteCount: 1, likeCount: 2 }), // 6 pts, after CAT's claim_end
          fp("c", "$CAT only", "2026-09-25T00:00:00Z", { likeCount: 9 }), // only a closed campaign → not persisted
        ],
        [CAT_CLOSED, DOG]
      );
      eq(withClosed.map((p) => p.id), ["a", "b"], "a post naming only a CLOSED campaign is not planned");
      eq(withClosed[0]!.scores, [{ campaignId: "c-dog", points: 3 }], "inside CAT's window: the closed neighbour still halves DOG's share, gets no row");
      eq(withClosed[0]!.tickers, ["CAT", "DOG"], "…and both tickers are recorded on the post");
      eq(withClosed[1]!.scores, [{ campaignId: "c-dog", points: 6 }], "after CAT's claim_end: DOG gets the whole 6");
      eq(withClosed[1]!.tickers, ["DOG"], "…and CAT is not in the divisor");
      const funded = camp("c-cat", "CAT", "2026-09-01T00:00:00Z", { status: "FUNDED", claimEnd: T("2026-09-27T00:00:00Z") });
      eq(poll.planPostScores([fp("d", "$CAT", "2026-09-28T00:00:00Z", { likeCount: 1 })], [funded]), [], "a post after a FUNDED campaign's claim_end is not credited (no snapshot can publish it)");
    }
    const merged = poll.mergeFetchedPosts([fp("1", "a", "2026-09-10T00:00:00Z")], [fp("1", "b", "2026-09-10T00:00:00Z"), fp("2", "c", "2026-09-10T00:00:00Z")]);
    eq(merged.map((p) => p.id + p.text), ["1b", "2c"], "mergeFetchedPosts: later batch wins on a duplicate id");
  }
  {
    const wallets = new Map([["u1", pk(1)], ["u2", pk(2)], ["u3", pk(1)]]);
    const r = poll.planSnapshotLeaves(
      [
        { userId: "u1", points: "1.5" },
        { userId: "u2", points: "0.0001" },
        { userId: "u3", points: "2" },
        { userId: "u4", points: "9" },
      ],
      wallets
    );
    eq(r.leaves.map((l) => [l.wallet === pk(1), l.points.toString(), l.userId]), [[true, "3500", null]], "u1+u3 share a wallet → one leaf of 1500+2000 with no single owner; u2 rounds to 0 → dropped");
    eq([r.skippedNoWallet, r.skippedZero], [1, 1], "u4 has no wallet, u2 is zero");
    // The board's live `participants` is this same planner's leaf count, so
    // the number shown against the threshold is the `participant_count` the
    // next publish_snapshot carries — four scored users here are ONE wallet.
    eq(
      poll.countPayableWallets(
        [
          { userId: "u1", points: "1.5" },
          { userId: "u2", points: "0.0001" },
          { userId: "u3", points: "2" },
          { userId: "u4", points: "9" },
        ],
        wallets
      ),
      1,
      "countPayableWallets (the leaderboard's live participants) == the snapshot's leaf count, not the 4 score rows"
    );
  }
  {
    const nowSecs = BigInt(Math.floor(now.getTime() / 1000));
    const alloc = (over: Partial<import("../src/lib/marketing/poll").AllocationView>) => ({
      address: "addr",
      allocation: {
        founder: FOUNDER,
        allocationBps: 500,
        launchAt: nowSecs - 3600n,
        claimEnd: nowSecs + 3600n,
        taxEnd: nowSecs + 3600n,
        thresholdMet: false,
        participantCount: 0,
        snapshotRoot: "0".repeat(64),
        snapshotVersion: 0,
        swept: false,
        ...over,
      },
    });
    eq(poll.decideSnapshot({ mint: null, chain: "solana" }, null, now), { kind: "skip", reason: "NO_MINT" }, "no mint → skip");
    eq(poll.decideSnapshot({ mint: "m", chain: "base" }, null, now), { kind: "skip", reason: "UNSUPPORTED_CHAIN" }, "base → unsupported");
    eq(poll.decideSnapshot({ mint: "0xab", chain: "robinhood" }, null, now), { kind: "skip", reason: "EVM_DEFERRED" }, "robinhood → EVM_DEFERRED (spec §3), never 'not funded'");
    eq(poll.decideSnapshot({ mint: "0xab", chain: "robinhood" }, alloc({ swept: true }), now), { kind: "skip", reason: "EVM_DEFERRED" }, "…even if a read were somehow handed in");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, null, now), { kind: "skip", reason: "NOT_FUNDED" }, "no allocation → NOT_FUNDED (the mint launched without one)");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({}), now), { kind: "snapshot" }, "allocation present, inside the claim window → snapshot");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({ thresholdMet: true, participantCount: 150 }), now), { kind: "snapshot" }, "…threshold already met → still snapshots (a later root can raise entitlements)");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({ swept: true }), now), { kind: "close", reason: "SWEPT" }, "swept → close");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({ claimEnd: nowSecs }), now), { kind: "skip", reason: "CLAIM_WINDOW_CLOSED" }, "at claim_end → skip (publish would be SnapshotClosed)");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({ claimEnd: nowSecs, thresholdMet: false }), now), { kind: "skip", reason: "CLAIM_WINDOW_CLOSED" }, "…threshold unmet at claim_end: still skip, not close — the sweep closes it when it runs");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({ claimEnd: nowSecs - BigInt(CLAIM_GRACE_SECS) + 1n }), now), { kind: "skip", reason: "CLAIM_WINDOW_CLOSED" }, "1 s before grace end → still just skip");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({ claimEnd: nowSecs - BigInt(CLAIM_GRACE_SECS) }), now), { kind: "close", reason: "GRACE_OVER" }, "at grace end → close");
    eq(poll.decideSnapshot({ mint: "m", chain: "solana" }, alloc({ swept: true }), now, true), { kind: "skip", reason: "FOREIGN_ALLOCATION" }, "foreign allocation → skip, even when swept (not ours to close)");
    // The adoption rule.
    const m = poll.allocationMatchesRegistration;
    eq(m({ allocationBps: 500 }, { founder: FOUNDER, allocationBps: 500 }, [pk(1), FOUNDER], "solana"), { ok: true }, "bps equal + founder among the creator's wallets → match");
    eq(m({ allocationBps: 500 }, { founder: FOUNDER, allocationBps: 1 }, [FOUNDER], "solana"), { ok: false, reason: "BPS_MISMATCH" }, "1 bps against a 500 bps registration → BPS_MISMATCH");
    eq(m({ allocationBps: 500 }, { founder: pk(6), allocationBps: 500 }, [FOUNDER], "solana"), { ok: false, reason: "FOUNDER_MISMATCH" }, "a stranger's wallet → FOUNDER_MISMATCH");
    eq(m({ allocationBps: 500 }, { founder: pk(6), allocationBps: 500 }, [], "solana"), { ok: false, reason: "FOUNDER_MISMATCH" }, "no candidate wallets (no creator, no authority) → FOUNDER_MISMATCH");
    eq(m({ allocationBps: 500 }, { founder: "0xABCDEF" + "00".repeat(17), allocationBps: 500 }, ["0xabcdef" + "00".repeat(17)], "robinhood"), { ok: true }, "EVM founder compares case-insensitively (checksummed vs stored lowercase)");
  }
  {
    const built = poll.buildSnapshot([{ wallet: pk(3), userId: "u3", points: 300n }, { wallet: pk(1), userId: "u1", points: 100n }, { wallet: pk(2), userId: "u2", points: 200n }], "solana");
    eq(built.rootHex, FIXTURE_ROOT_HEX, "buildSnapshot over the fixture wallets reproduces the fixture root");
    eq(built.leaves.map((l) => [l.index, l.userId]), [[0, "u1"], [1, "u2"], [2, "u3"]], "leaves come back in sorted tree order with their index");
    eq(built.totalPoints.toString(), "600", "totalPoints is the millipoint sum");
    eq(built.participantCount, 3, "participantCount 3");
  }

  console.log("\n── 10. Poll: a full run against a stub IO ──");
  {
    const log: string[] = [];
    const calls: Record<string, unknown[][]> = {};
    const rec = (k: string, ...a: unknown[]) => (calls[k] ??= []).push(a);
    const funded = camp("c-cat", "CAT", "2026-09-01T00:00:00Z", { onchainAddress: null });
    const unfunded = camp("c-dog", "DOG", "2026-09-20T00:00:00Z", { mint: pk(0x78) });
    const chainRoot = { value: "0".repeat(64) };
    const nowS = BigInt(Math.floor(now.getTime() / 1000));
    /** A v2 allocation an hour into its 7-day window, as the stub reads it. */
    const V2_ALLOC: import("../src/lib/marketing/poll").AllocationView = {
      founder: FOUNDER,
      allocationBps: 500,
      launchAt: nowS - 3600n,
      claimEnd: nowS + 3600n,
      taxEnd: nowS - 3600n + BigInt(constants.TAX_PERIOD_SECS),
      thresholdMet: false,
      participantCount: 0,
      snapshotRoot: "0".repeat(64),
      snapshotVersion: 0,
      swept: false,
    };
    const acct = (id: string, handle: string): import("../src/lib/marketing/poll").PollAccount => ({
      id,
      userId: `user-${id}`,
      xUserId: `x-${id}`,
      handle,
      accessToken: `enc:${id}`,
      refreshToken: null,
      pollSinceId: null,
      pollGapSinceId: null,
      pollGapUntilId: null,
      lastPolledAt: null,
    });
    type Fetched = import("../src/lib/marketing/x/api").FetchUserPostsResult;
    const fetched = (over: Partial<Fetched>): Fetched => ({
      posts: [],
      newestId: null,
      oldestId: null,
      pages: 1,
      complete: true,
      rateLimitedUntil: null,
      refreshed: false,
      ...over,
    });
    // The stub's xAccount table. loadAccounts honours notPolledSince (the
    // Prisma filter: lastPolledAt null or < since), markAccount writes
    // lastPolledAt back into the row, and countAccountsUnpolledSince reads
    // the same rows — so accountsRemaining below is the recount the real run
    // makes, not a number the stub hands it. `loadFrom(rows)` reseeds the
    // table on every load so each run starts from the same fixtures (the
    // stub has no "yesterday"); the continuation cases seed it themselves
    // with `loadFrom(null)` and read it in place, because their gate counts
    // BEFORE anything is loaded.
    type PollAccount = import("../src/lib/marketing/poll").PollAccount;
    let table: PollAccount[] = [];
    const unpolledSince = (since: Date) => table.filter((r) => r.lastPolledAt === null || r.lastPolledAt.getTime() < since.getTime());
    const loadFrom = (rows: (() => PollAccount[]) | null) => async (limit: number, notPolledSince: Date) => {
      if (rows) table = rows().map((r) => ({ ...r }));
      rec("loadAccounts", limit, notPolledSince.toISOString());
      return unpolledSince(notPolledSince).slice(0, limit);
    };
    const io: import("../src/lib/marketing/poll").PollIo = {
      async loadCampaigns() {
        return [funded, unfunded];
      },
      loadAccounts: loadFrom(() => [acct("a", "broken"), acct("b", "poster"), acct("c", "unreadable")]),
      async countAccounts() {
        return table.length;
      },
      async countAccountsUnpolledSince(since) {
        rec("countAccountsUnpolledSince", since.toISOString());
        return unpolledSince(since).length;
      },
      decryptToken: (s) => (s === "enc:c" ? null : s ? s.replace("enc:", "tok:") : null),
      async refreshTokens() {
        return null;
      },
      async fetchPosts(args) {
        rec("fetchPosts", args.xUserId, args.sinceId, args.startTime?.toISOString(), args.maxPages, args.untilId ?? null);
        // A failure no retry can fix: X refused the token and the one refresh
        // could not help. The transient case (5xx, dropped connection) has
        // its own block below — it must NOT behave like this one.
        if (args.xUserId === "x-a") throw new api.XApiError(401, "x timeline: unauthorized (token expired or revoked; re-link required)");
        return fetched({
          posts: [
            { id: "p1", text: "gm $CAT", postedAt: T("2026-09-10T00:00:00Z"), kind: "POST", metrics: { likeCount: 5, replyCount: 0, repostCount: 0, quoteCount: 0 } },
            { id: "p2", text: "no ticker", postedAt: T("2026-09-10T00:00:00Z"), kind: "POST", metrics: { likeCount: 5, replyCount: 0, repostCount: 0, quoteCount: 0 } },
          ],
          newestId: "p1",
          oldestId: "p2",
        });
      },
      async savePosts(account, posts, _now, activeIds) {
        rec("savePosts", account.id, posts.map((p) => p.id), activeIds);
      },
      async clearScores(postIds, activeIds) {
        rec("clearScores", postIds, activeIds);
      },
      async deleteMissingPosts(accountId, coveredFrom, keepIds) {
        rec("deleteMissingPosts", accountId, coveredFrom.toISOString(), keepIds);
        return 0;
      },
      async markAccount(id, patch) {
        rec("markAccount", id, patch.lastPollError, patch.pollSinceId, patch.lastPolledAt ? "polled" : "held", patch.pollGapSinceId, patch.pollGapUntilId);
        const row = table.find((r) => r.id === id);
        if (row && patch.lastPolledAt) row.lastPolledAt = patch.lastPolledAt;
      },
      async recomputeScores(ids) {
        rec("recomputeScores", ids);
      },
      async loadScores(campaignId) {
        return campaignId === "c-cat" ? [{ userId: "user-b", points: "5" }, { userId: "nobody", points: "7" }] : [];
      },
      async resolveWallets(userIds, chain) {
        rec("resolveWallets", userIds, chain);
        return new Map([["user-b", pk(9)]]);
      },
      async resolveAllWalletsForUser(userId, chain) {
        rec("resolveAllWalletsForUser", userId, chain);
        return userId === "creator" ? [pk(1), FOUNDER] : [];
      },
      authorityAddress: () => null,
      async readAllocation(c) {
        rec("readAllocation", c.ticker);
        if (c.id !== "c-cat") return null;
        return {
          address: "AllocPda",
          allocation: { ...V2_ALLOC, snapshotRoot: chainRoot.value, snapshotVersion: 2 },
        };
      },
      async updateCampaign(id, patch) {
        rec("updateCampaign", id, patch);
      },
      async writeSnapshot(campaignId, snapshot, version) {
        rec("writeSnapshot", campaignId, version, snapshot.rootHex, snapshot.totalPoints.toString(), snapshot.participantCount);
        return "snap-1";
      },
      async publish() {
        rec("publish");
        return null; // no authority key configured
      },
      async markSnapshotPublished(id, tx) {
        rec("markSnapshotPublished", id, tx);
      },
      async latestSnapshotForRoot(campaignId, rootHex) {
        rec("latestSnapshotForRoot", campaignId, rootHex);
        return null;
      },
      async findPublishTx() {
        rec("findPublishTx");
        return null;
      },
      log: (l) => log.push(l),
    };

    // Gate: not 7 PM and not forced → skipped, and the IO is never touched.
    const untouched = new Proxy(io, {
      get() {
        throw new Error("io touched during a skipped run");
      },
    });
    const skipped = await poll.runMarketingPoll({ now: T("2026-09-30T12:00:00Z"), io: untouched });
    eq(skipped, { ok: true, skipped: "NOT_7PM_ET", easternHour: 8 }, "noon UTC → skipped NOT_7PM_ET with easternHour 8, IO untouched");
    eq(await poll.runMarketingPoll({ now: T("2026-09-30T22:00:00Z"), io: untouched }), { ok: true, skipped: "NOT_7PM_ET", easternHour: 18 }, "22:00Z Sep 30 (6 PM EDT, the hour before the start) → NOT_7PM_ET, IO untouched");
    eq(await poll.runMarketingPoll({ now: T("2026-10-01T04:00:00Z"), io: untouched }), { ok: true, skipped: "NOT_7PM_ET", easternHour: 0 }, "04:00Z Oct 1 (midnight EDT — the summer face of the 04:00Z slot) → NOT_7PM_ET, IO untouched");
    const at7 = await poll.runMarketingPoll({ now: T("2026-09-30T23:30:00Z"), io });
    check(!("skipped" in at7), "23:30Z on Sep 30 (7:30 PM EDT) runs without force");
    eq(calls.countAccountsUnpolledSince?.length, 1, "…and counts once — the recount after the accounts; the POLL_COMPLETE gate is for continuation hours only");
    eq(calls.loadAccounts?.[0], [poll.MAX_ACCOUNTS_PER_RUN, "2026-09-30T23:00:00.000Z"], "…loading accounts not read since today's 7 PM start (23:00Z Sep 30)");

    // The real run.
    for (const k of Object.keys(calls)) delete calls[k];
    const s = await poll.runMarketingPoll({ now, force: true, io });
    check(!("skipped" in s), "forced run is not skipped");
    if ("skipped" in s) return;
    eq(s.accounts, 3, "all three accounts were visited");
    eq(s.campaigns, 2, "two campaigns");
    eq([s.postsSeen, s.postsScored], [2, 1], "account b: 2 posts seen, 1 scored (the no-ticker post is not persisted)");
    check(s.errors.some((e) => e.includes("@broken") && e.includes("re-link required") && !e.includes("keeps its place")), "account a's failure is in the summary, not as a held account");
    check(s.errors.some((e) => e.includes("@unreadable") && e.includes("TOKEN_UNREADABLE")), "account c's unreadable token is in the summary");
    eq(calls.markAccount?.find((a) => a[0] === "a")?.slice(1, 4), ["x timeline: unauthorized (token expired or revoked; re-link required)", undefined, "polled"], "account a: lastPollError recorded AND lastPolledAt set — a 401 after the refresh is the account's own problem, so the day does not wait for it");
    eq(calls.markAccount?.find((a) => a[0] === "b")?.slice(1, 4), [null, "p1", "polled"], "account b: error cleared, cursor advanced to p1, lastPolledAt set");
    eq(calls.markAccount?.find((a) => a[0] === "b")?.slice(4), [undefined, undefined], "account b: complete walk → no hole recorded (gap columns untouched)");
    eq(s.accountsEligible, 3, "accountsEligible from countAccounts");
    eq(s.accountsRemaining, 0, "nothing left unread");
    check(String(calls.markAccount?.find((a) => a[0] === "c")?.[1]).startsWith("TOKEN_UNREADABLE"), "account c: TOKEN_UNREADABLE recorded, no fetch attempted");
    eq(calls.fetchPosts?.length, 2, "fetch attempted for a and b only (c never had a token)");
    eq(calls.fetchPosts?.[1], ["x-b", null, "2026-09-01T00:00:00.000Z", poll.MAX_PAGES_NEW, null], "first-run fetch for b starts at the earliest registration, no until_id");
    eq(calls.savePosts, [["b", ["p1"], ["c-cat", "c-dog"]]], "savePosts called once, for b, with the scored post only and the active campaign ids");
    eq(calls.clearScores, [[["p2"], ["c-cat", "c-dog"]]], "the unscored post's active-campaign score rows are cleared (edited-out ticker path)");
    check(!calls.deleteMissingPosts, "first run (no refresh pass) deletes nothing — no window was walked");
    eq(calls.recomputeScores, [[["c-cat", "c-dog"]]], "scores recomputed for both campaigns");
    eq(calls.readAllocation, [["CAT"], ["DOG"]], "allocation read for both");
    check(
      calls.updateCampaign?.some((a) => a[0] === "c-cat" && (a[1] as { onchainAddress?: string }).onchainAddress === "AllocPda" && (a[1] as { status?: string }).status === "FUNDED"),
      "CAT's allocation discovered → onchainAddress + FUNDED recorded"
    );
    {
      const disc = calls.updateCampaign?.find((a) => a[0] === "c-cat" && (a[1] as { status?: string }).status === "FUNDED")?.[1] as
        | { launchAt?: Date; claimEnd?: Date; taxEnd?: Date }
        | undefined;
      eq(
        [disc?.launchAt?.toISOString(), disc?.claimEnd?.toISOString(), disc?.taxEnd?.toISOString()],
        [new Date(Number(V2_ALLOC.launchAt) * 1000).toISOString(), new Date(Number(V2_ALLOC.claimEnd) * 1000).toISOString(), new Date(Number(V2_ALLOC.taxEnd) * 1000).toISOString()],
        "…the discovery patch mirrors launch_at, claim_end AND tax_end from the chain (no vest_end)"
      );
    }
    check(!calls.updateCampaign?.some((a) => a[0] === "c-dog"), "DOG (unfunded) is left alone");
    eq(calls.resolveWallets, [[["user-b", "nobody"], "solana"]], "wallets resolved for CAT's scorers on solana");
    const expectedLeaf = merkle.leafSolana(pk(9), 5000n);
    eq(calls.writeSnapshot, [["c-cat", 3, hex(expectedLeaf.hash), "5000", 1]], "snapshot v3 (chain v2 + 1): one leaf (user-b, 5000 mp), root == leaf, 'nobody' had no wallet");
    check(calls.updateCampaign?.some((a) => a[0] === "c-cat" && (a[1] as { lastSnapshotVersion?: number }).lastSnapshotVersion === 3), "lastSnapshotVersion bumped to 3");
    eq(calls.publish?.length, 1, "publish attempted once");
    eq([s.snapshotsWritten, s.snapshotsPublished, s.publishSkipped], [1, 0, 1], "written 1, published 0, skipped 1 — no key, no pretending");
    check(!calls.markSnapshotPublished, "markSnapshotPublished never called without a tx");
    check(log.some((l) => l.includes("PUBLISH SKIPPED")), "the log says publishing was skipped");
    eq(s.rateLimited, false, "not rate limited");

    // Second run: the chain already holds this root → nothing written.
    chainRoot.value = hex(expectedLeaf.hash);
    for (const k of Object.keys(calls)) delete calls[k];
    const s2 = await poll.runMarketingPoll({ now, force: true, io });
    if ("skipped" in s2) return;
    eq([s2.snapshotsWritten, calls.writeSnapshot?.length ?? 0, calls.publish?.length ?? 0], [0, 0, 0], "unchanged root → no snapshot row, no publish");
    check(log.some((l) => l.includes("root unchanged")), "…and the log says why");

    // ── A 5xx from X or a dropped connection HOLDS the account ──
    // The partial-pie rule has no transient-failure bypass: the host failed,
    // not the row, so the account is still unread since the start, the
    // recount still owes it, the snapshot step defers, and the next
    // continuation hour reads it. At the 7 PM start and the continuation
    // hours only a 4xx — the account's own problem, the 401 in the main run
    // above — is marked read-with-error; the day's LAST hour is the block
    // after this one. Before this was pinned, an X 503 at 7 PM marked the
    // account read and the day published a pie without its posts, which no
    // later snapshot can shrink.
    {
      eq([503, 502, 500].map((st) => poll.isTransientPollFailure(new api.XApiError(st, "x"))), [true, true, true], "isTransientPollFailure: every 5xx is transient");
      eq(poll.isTransientPollFailure(new TypeError("fetch failed")), true, "…a dropped connection (undici's TypeError) is transient");
      eq(poll.isTransientPollFailure(new Error("connect ETIMEDOUT")), true, "…so is any error that is not X's verdict on the account");
      eq([401, 403, 404].map((st) => poll.isTransientPollFailure(new api.XApiError(st, "x"))), [false, false, false], "…a 4xx is not: X refused the account, a retry changes nothing");
    }
    {
      const failWith = { value: new Error("unset") as Error };
      const flaky: typeof io = {
        ...io,
        async fetchPosts(args) {
          if (args.xUserId === "x-a") throw failWith.value;
          return io.fetchPosts(args);
        },
      };
      for (const [label, err] of [
        ["XApiError 503", new api.XApiError(503, "x is down")],
        ["dropped connection", new TypeError("fetch failed")],
      ] as const) {
        for (const k of Object.keys(calls)) delete calls[k];
        failWith.value = err;
        const before = log.length;
        const t = await poll.runMarketingPoll({ now, force: true, io: flaky });
        if ("skipped" in t) return;
        eq(t.accounts, 3, `${label} on account a: the run still visits all three accounts`);
        eq(calls.markAccount?.find((a) => a[0] === "a")?.slice(1, 4), [err.message, undefined, "held"], `${label}: account a's lastPollError recorded, lastPolledAt HELD`);
        eq(table.find((r) => r.id === "a")?.lastPolledAt, null, `${label}: …so its row still reads as unread since the day's start`);
        check(t.errors.some((e) => e.includes("@broken") && e.includes(err.message) && e.includes("keeps its place in the queue")), `${label}: the summary names the failure and says the account keeps its place`);
        eq(calls.markAccount?.find((a) => a[0] === "b")?.[3], "polled", `${label}: the account that WAS read is marked as before`);
        eq(t.accountsRemaining, 1, `${label}: the recount says 1 — the held account is still owed`);
        eq(
          [t.snapshotsDeferred, t.publishSkipped, t.snapshotsWritten, calls.readAllocation?.length ?? 0, calls.writeSnapshot?.length ?? 0, calls.publish?.length ?? 0],
          [2, 2, 0, 0, 0, 0],
          `${label}: …so the snapshot step is deferred for both campaigns — no allocation read, nothing written, nothing published`
        );
        check(log.slice(before).some((l) => l.includes("1 account(s) unread") && l.includes("snapshot deferred for 2 campaign(s)")), `${label}: the log says the hour deferred and why`);
      }
      // The boundary from the other side: a 403 (suspended / protected) is
      // X's verdict on the account — marked, and the day completes without it.
      for (const k of Object.keys(calls)) delete calls[k];
      failWith.value = new api.XApiError(403, "x timeline answered 403");
      const t4 = await poll.runMarketingPoll({ now, force: true, io: flaky });
      if ("skipped" in t4) return;
      eq(calls.markAccount?.find((a) => a[0] === "a")?.slice(1, 4), ["x timeline answered 403", undefined, "polled"], "XApiError 403: lastPollError recorded AND lastPolledAt set — a retry cannot unsuspend an account");
      eq([t4.accountsRemaining, t4.snapshotsDeferred, calls.readAllocation?.length ?? 0], [0, 0, 2], "…so the recount reaches zero and the snapshot step runs for both campaigns");

      // ── The hold is for the CONTINUATION hours only: at the day's LAST hour the same failure MARKS ──
      // A hold is a bet on a later hour of the same day. At 8–10 PM the next
      // hour retries; at 11 PM there is none, and one account that fails
      // every hour would keep accountsRemaining above zero at every 11 PM —
      // no campaign would ever publish again. So the last hour marks it
      // read-with-error (row and summary say so), the day completes, the
      // snapshot step runs, and the account's day of posts is caught up
      // tomorrow from a since_id that did not move. Decided on the run's
      // clock, not on force. An account the deadline never reached, or cut
      // mid-walk, is the budget's doing and stays unread at 11 PM — that
      // shortfall is the worker signal. poll.ts: HOLDS ARE FOR THE
      // CONTINUATION HOURS ONLY.
      {
        eq(
          ["2026-10-01T01:30:00Z", "2026-10-01T02:59:59Z", "2026-10-01T03:00:00Z", "2026-10-01T03:30:00Z", "2026-10-01T03:59:59Z", "2026-10-01T04:00:00Z", "2026-11-05T04:00:00Z", "2026-11-05T03:30:00Z"].map((iso) => poll.isLastPollHour(T(iso))),
          [false, false, true, true, true, false, true, false],
          "isLastPollHour: the 11 PM hour is 03:00Z–03:59Z in summer and 04:xxZ in winter (Nov 5); 9:30 PM, 10:59 PM, midnight EDT and 10:30 PM EST are not"
        );
        const contHour = T("2026-10-01T01:30:00Z"); // 9:30 PM EDT — a continuation hour
        const lastHour = T("2026-10-01T03:30:00Z"); // 11:30 PM EDT — the day's last hour
        const fresh = () => [acct("a", "broken"), acct("b", "poster"), acct("c", "unreadable")];
        for (const [label, err] of [
          ["XApiError 503", new api.XApiError(503, "x is down")],
          ["dropped connection", new TypeError("fetch failed")],
        ] as const) {
          failWith.value = err;
          // (a) 9:30 PM, no force: the gate admits the hour on three unread rows, and the failure HOLDS.
          for (const k of Object.keys(calls)) delete calls[k];
          table = fresh();
          const bA = log.length;
          const ta = await poll.runMarketingPoll({ now: contHour, io: flaky });
          check(!("skipped" in ta), `${label} at 9:30 PM EDT: the continuation hour runs`);
          if ("skipped" in ta) return;
          eq(calls.markAccount?.find((a) => a[0] === "a")?.slice(1, 4), [err.message, undefined, "held"], `${label} at 9:30 PM: account a HELD — lastPollError recorded, lastPolledAt withheld`);
          eq(table.find((r) => r.id === "a")?.lastPolledAt, null, `${label} at 9:30 PM: …its row is still unread since the day's start`);
          check(ta.errors.some((e) => e.includes("@broken") && e.includes("keeps its place in the queue") && !e.includes("last hour")), `${label} at 9:30 PM: the summary says it keeps its place, nothing about the last hour`);
          eq([ta.accountsRemaining, ta.markedAtLastHour, ta.snapshotsDeferred, calls.readAllocation?.length ?? 0], [1, 0, 2, 0], `${label} at 9:30 PM: the recount owes it (1), markedAtLastHour 0, the snapshot step deferred for both campaigns`);
          check(log.slice(bA).some((l) => l.includes("1 account(s) unread") && l.includes("next continuation hour")), `${label} at 9:30 PM: the log defers to the next continuation hour`);

          // (b) 11:30 PM, no force: the same failure MARKS, and the day completes.
          for (const k of Object.keys(calls)) delete calls[k];
          table = fresh();
          const bB = log.length;
          const tb = await poll.runMarketingPoll({ now: lastHour, io: flaky });
          check(!("skipped" in tb), `${label} at 11:30 PM EDT: the last hour runs`);
          if ("skipped" in tb) return;
          const ma = calls.markAccount?.find((a) => a[0] === "a");
          eq(ma?.[3], "polled", `${label} at 11:30 PM: account a MARKED — lastPolledAt set`);
          eq(ma?.[2], undefined, `${label} at 11:30 PM: …its since_id cursor did not move (nothing was fetched, so nothing is lost — only delayed)`);
          check(String(ma?.[1]).startsWith("LAST_HOUR_MARK") && String(ma?.[1]).includes("marked at the day's last hour") && String(ma?.[1]).includes(err.message), `${label} at 11:30 PM: …its row says LAST_HOUR_MARK, that it was marked at the day's last hour, and names the failure`);
          eq(table.find((r) => r.id === "a")?.lastPolledAt?.toISOString(), lastHour.toISOString(), `${label} at 11:30 PM: …so the row now reads as read since the day's start`);
          check(tb.errors.some((e) => e.includes("@broken") && e.includes(err.message) && e.includes("marked at the day's last hour") && !e.includes("keeps its place")), `${label} at 11:30 PM: the summary names the failure and says it was marked at the last hour, not that it keeps its place`);
          eq([tb.accounts, tb.accountsRemaining, tb.markedAtLastHour, tb.recountFailed], [3, 0, 1, false], `${label} at 11:30 PM: three visited, the recount reaches 0, markedAtLastHour 1`);
          eq([tb.snapshotsDeferred, calls.readAllocation?.length ?? 0], [0, 2], `${label} at 11:30 PM: …so the snapshot step RUNS for both campaigns — nothing deferred`);
          check(!log.slice(bB).some((l) => l.includes("snapshot deferred")), `${label} at 11:30 PM: …and no deferral line is logged`);

          // (b') force does not decide it: a forced run at 11:30 PM marks the same.
          for (const k of Object.keys(calls)) delete calls[k];
          const tf = await poll.runMarketingPoll({ now: lastHour, force: true, io: flaky });
          if ("skipped" in tf) return;
          eq([calls.markAccount?.find((a) => a[0] === "a")?.[3], tf.accountsRemaining, tf.markedAtLastHour, tf.snapshotsDeferred], ["polled", 0, 1, 0], `${label} at 11:30 PM, forced: the same mark — the hour decides, not force`);
        }

        // (c) The 429-with-nothing-fetched arm gives the same two answers.
        {
          const rl: typeof io = {
            ...io,
            loadAccounts: loadFrom(() => [acct("b", "poster"), acct("d", "later")]),
            async fetchPosts(args) {
              rec("fetchPosts", args.xUserId);
              if (args.xUserId === "x-b") return fetched({ pages: 0, complete: false, rateLimitedUntil: T("2026-10-01T04:00:00Z") });
              return fetched({ posts: [], newestId: null });
            },
          };
          for (const k of Object.keys(calls)) delete calls[k];
          table = [acct("b", "poster"), acct("d", "later")];
          const tc = await poll.runMarketingPoll({ now: contHour, io: rl });
          if ("skipped" in tc) return;
          const mbC = calls.markAccount?.find((a) => a[0] === "b");
          eq(mbC?.[3], "held", "429 with nothing fetched at 9:30 PM: the row is HELD");
          check(String(mbC?.[1]).startsWith("RATE_LIMITED") && !String(mbC?.[1]).includes("last hour"), "…its row says RATE_LIMITED and nothing about the last hour");
          check(tc.errors.some((e) => e.includes("@poster") && e.includes("nothing fetched, keeps its place in the queue")), "…the summary says nothing fetched, keeps its place");
          eq([tc.rateLimited, tc.accountsRemaining, tc.markedAtLastHour, tc.snapshotsDeferred, calls.readAllocation?.length ?? 0], [true, 1, 0, 2, 0], "…rate limited, the recount owes it (1), markedAtLastHour 0, the snapshot step deferred");

          for (const k of Object.keys(calls)) delete calls[k];
          table = [acct("b", "poster"), acct("d", "later")];
          const td = await poll.runMarketingPoll({ now: lastHour, io: rl });
          if ("skipped" in td) return;
          const mbD = calls.markAccount?.find((a) => a[0] === "b");
          eq(mbD?.[3], "polled", "429 with nothing fetched at 11:30 PM: the row is MARKED");
          eq(mbD?.[2], undefined, "…its since_id cursor did not move (no page came)");
          check(
            String(mbD?.[1]).startsWith("RATE_LIMITED until 2026-10-01T04:00:00.000Z") && String(mbD?.[1]).includes("nothing fetched") && String(mbD?.[1]).includes("marked at the day's last hour"),
            "…its row says RATE_LIMITED until when, nothing fetched, marked at the day's last hour"
          );
          check(
            td.errors.some((e) => e.includes("@poster") && e.includes("rate limited") && e.includes("nothing fetched") && e.includes("marked at the day's last hour") && !e.includes("keeps its place")),
            "…the summary says rate-limited, nothing fetched, marked at the last hour — not that it keeps its place"
          );
          eq(table.find((r) => r.id === "b")?.lastPolledAt?.toISOString(), lastHour.toISOString(), "…its row now reads as read since the day's start");
          eq(
            [td.rateLimited, td.rateLimitedUntil, td.accountsRemaining, td.markedAtLastHour, td.snapshotsDeferred, calls.readAllocation?.length ?? 0],
            [true, "2026-10-01T04:00:00.000Z", 0, 1, 0, 2],
            "…still reported rate limited (with the reset), the recount reaches 0, markedAtLastHour 1, the snapshot step RUNS"
          );
        }

        // (c') Three zero-page 429s in a row still stop the run at 11:30 PM
        // (the app bucket): the three are marked, the fourth was never
        // started — the ceiling rule — so the recount owes exactly it and
        // the snapshot is still deferred, with the shortfall named.
        {
          const rl4: typeof io = {
            ...io,
            loadAccounts: loadFrom(() => [acct("b", "b"), acct("d", "d"), acct("e", "e"), acct("f", "f")]),
            async fetchPosts(args) {
              rec("fetchPosts", args.xUserId);
              return fetched({ pages: 0, complete: false, rateLimitedUntil: T("2026-10-01T04:00:00Z") });
            },
          };
          for (const k of Object.keys(calls)) delete calls[k];
          table = [acct("b", "b"), acct("d", "d"), acct("e", "e"), acct("f", "f")];
          const bE = log.length;
          const te = await poll.runMarketingPoll({ now: lastHour, io: rl4 });
          if ("skipped" in te) return;
          eq([te.accounts, te.markedAtLastHour], [poll.MAX_CONSECUTIVE_RATE_LIMITS, 3], "11:30 PM, the app bucket: three visited then stopped, all three marked at the last hour");
          eq(calls.markAccount?.map((a) => [a[0], a[3]]), [["b", "polled"], ["d", "polled"], ["e", "polled"]], "…each of the three rows marked, in order");
          eq([te.accountsRemaining, te.snapshotsDeferred, calls.readAllocation?.length ?? 0], [1, 2, 0], "…the fourth was never started, so the recount owes exactly 1 and the snapshot step is deferred — the ceiling rule, unchanged");
          check(log.slice(bE).some((l) => l.includes("1 account(s) unread") && l.includes("last continuation hour") && l.includes("shortfall") && l.includes("never reached")), "…and the 11 PM deferral line calls it the day's shortfall, from accounts never reached");
        }

        // (d) The ceiling rule is untouched at the last hour: an account the
        // deadline never reached, and one it cut mid-walk, stay unread at
        // 11:30 PM and the snapshot is still deferred.
        {
          for (const k of Object.keys(calls)) delete calls[k];
          table = fresh();
          const bF = log.length;
          const tg = await poll.runMarketingPoll({ now: lastHour, io, deadline: new Date(0) });
          if ("skipped" in tg) return;
          eq([tg.accounts, tg.accountsRemaining, tg.markedAtLastHour, tg.snapshotsDeferred, calls.readAllocation?.length ?? 0], [0, 3, 0, 2, 0], "11:30 PM, deadline already spent: none visited, all three still unread, markedAtLastHour 0, the snapshot step deferred");
          check(!calls.markAccount, "…no row was marked — never reached is the budget's doing, not a failure a retry could fix");
          check(log.slice(bF).some((l) => l.includes("3 account(s) unread") && l.includes("last continuation hour") && l.includes("shortfall")), "…and the deferral line calls the count the day's shortfall");

          const cutLate: typeof io = {
            ...io,
            loadAccounts: loadFrom(() => [acct("b", "poster"), acct("d", "later")]),
            async fetchPosts(args) {
              rec("fetchPosts", args.xUserId);
              if (args.xUserId === "x-b") return fetched({ posts: [], newestId: "p9", oldestId: "p8", complete: false, stoppedAtDeadline: true });
              return fetched({ posts: [], newestId: null });
            },
          };
          for (const k of Object.keys(calls)) delete calls[k];
          table = [acct("b", "poster"), acct("d", "later")];
          const th = await poll.runMarketingPoll({ now: lastHour, io: cutLate, deadline: new Date(Date.now() + 60_000) });
          if ("skipped" in th) return;
          const mbH = calls.markAccount?.find((a) => a[0] === "b");
          eq(mbH?.[3], "held", "11:30 PM, cut mid-walk: the row is still HELD — TIME_BUDGET is the budget's verdict, not a failure a retry could fix");
          check(String(mbH?.[1]).startsWith("TIME_BUDGET"), "…its row says TIME_BUDGET");
          eq([th.accountsRemaining, th.markedAtLastHour, th.snapshotsDeferred, calls.readAllocation?.length ?? 0], [1, 0, 2, 0], "…the recount owes it, markedAtLastHour 0, the snapshot step deferred");
        }
      }
    }

    // ── F32: one 429 skips the account and keeps its queue place; three in a row stop the run ──
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const limited = new Set(["x-b"]);
      const rl: typeof io = {
        ...io,
        loadAccounts: loadFrom(() => [acct("b", "poster"), acct("d", "later")]),
        async fetchPosts(args) {
          rec("fetchPosts", args.xUserId);
          if (limited.has(args.xUserId)) return fetched({ pages: 0, complete: false, rateLimitedUntil: T("2026-09-30T23:15:00Z") });
          return fetched({ posts: [], newestId: null });
        },
      };
      const s3 = await poll.runMarketingPoll({ now, force: true, io: rl });
      if ("skipped" in s3) return;
      eq([s3.accounts, s3.rateLimited, s3.rateLimitedUntil], [2, true, "2026-09-30T23:15:00.000Z"], "429 on the first account → the run CONTINUES to the second, reset recorded");
      eq(calls.fetchPosts?.map((a) => a[0]), ["x-b", "x-d"], "the second account was fetched");
      eq(calls.markAccount?.find((a) => a[0] === "b")?.[3], "held", "the 429'd account (nothing fetched) keeps its lastPolledAt — first in tomorrow's queue");
      check(String(calls.markAccount?.find((a) => a[0] === "b")?.[1]).startsWith("RATE_LIMITED"), "…and its row says RATE_LIMITED");
      eq(calls.markAccount?.find((a) => a[0] === "d")?.[3], "polled", "the account that was read gets lastPolledAt");
      eq(s3.accountsRemaining, 1, "the recount says 1: the 429'd account kept its mark, so it is still unread since the start");
      eq([s3.snapshotsDeferred, calls.readAllocation?.length ?? 0], [2, 0], "…so this hour's snapshot step is deferred for both campaigns (a 429 can never shrink the pie)");
    }
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const rl: typeof io = {
        ...io,
        loadAccounts: loadFrom(() => [acct("b", "b"), acct("d", "d"), acct("e", "e"), acct("f", "f")]),
        async fetchPosts(args) {
          rec("fetchPosts", args.xUserId);
          return fetched({ pages: 0, complete: false, rateLimitedUntil: T("2026-09-30T23:15:00Z") });
        },
      };
      const s4 = await poll.runMarketingPoll({ now, force: true, io: rl });
      if ("skipped" in s4) return;
      eq(s4.accounts, poll.MAX_CONSECUTIVE_RATE_LIMITS, `${poll.MAX_CONSECUTIVE_RATE_LIMITS} consecutive zero-page 429s → run stops (the app bucket)`);
      check(!calls.fetchPosts?.some((a) => a[0] === "x-f"), "the fourth account was not touched");
      // Was `1` (eligible − visited) before the recount: the three 429'd
      // accounts kept their lastPolledAt, so the database still owes them.
      eq(s4.accountsRemaining, 4, "…and the recount says 4 remaining: three held by the 429 plus the one never started");
      eq(calls.countAccountsUnpolledSince?.at(-1), ["2026-09-30T23:00:00.000Z"], "…counted against today's 7 PM start");
      eq([s4.snapshotsDeferred, s4.publishSkipped], [2, 2], "the run still reaches the snapshot step after the stop — and defers it for both campaigns");
      check(log.some((l) => l.includes("4 account(s) unread since 2026-09-30T23:00:00.000Z") && l.includes("snapshot deferred for 2 campaign(s)")), "…and the log says why");
    }
    // Deadline already passed → no account is started; the run still reaches
    // its recount and the snapshot step, which DEFERS: a partial day never
    // publishes a partial pie (poll.ts says why).
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const before = log.length;
      const s5 = await poll.runMarketingPoll({ now, force: true, io, deadline: new Date(0) });
      if ("skipped" in s5) return;
      eq([s5.accounts, s5.accountsRemaining], [0, 3], "expired deadline → zero accounts visited, all three reported remaining (recounted from the rows)");
      check(!calls.fetchPosts, "…no timeline fetched");
      eq(calls.recomputeScores, [[["c-cat", "c-dog"]]], "…scores still recomputed (the board stays current on a partial hour)");
      check(!calls.readAllocation && !calls.writeSnapshot && !calls.publish && !calls.updateCampaign, "…but NO allocation read, snapshot written, publish or campaign write: the whole snapshot step waits for the completing hour");
      eq([s5.snapshotsDeferred, s5.publishSkipped, s5.snapshotsWritten], [2, 2, 0], "snapshotsDeferred == the active campaign count (2), publishSkipped bumped for each, nothing written");
      check(log.slice(before).some((l) => l.includes("3 account(s) unread") && l.includes("deferred") && l.includes("next continuation hour")), "the log has the deferral line naming the next continuation hour");
      // At the 11 PM hour there is no next hour: the line says so.
      for (const k of Object.keys(calls)) delete calls[k];
      const b2 = log.length;
      const s5b = await poll.runMarketingPoll({ now: T("2026-10-01T03:30:00Z"), force: true, io, deadline: new Date(0) });
      if ("skipped" in s5b) return;
      eq(s5b.accountsRemaining, 3, "11:30 PM EDT, expired deadline → still 3 remaining");
      check(log.slice(b2).some((l) => l.includes("deferred") && l.includes("last continuation hour") && l.includes("shortfall")), "…and the 11 PM deferral line calls the count the day's shortfall");
      eq([s5b.markedAtLastHour, s5b.snapshotsDeferred, calls.readAllocation?.length ?? 0], [0, 2, 0], "…nothing marked at the last hour (never reached is the budget, not a failure a retry could fix) and the snapshot step still deferred");
    }
    // Deadline passes WHILE an account is being read: fetchUserPosts stops
    // between pages and flags it (§8). Here the stub plays that part for the
    // first account, and the run must save the page that arrived, record the
    // hole, HOLD the row (mark withheld — the day has not read it), carry on
    // with the next account, and defer the snapshot step.
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const far = new Date(Date.now() + 60_000);
      const cut: typeof io = {
        ...io,
        loadAccounts: loadFrom(() => [acct("b", "poster"), acct("d", "later")]),
        async fetchPosts(args) {
          rec("fetchPosts", args.xUserId, args.deadline?.getTime() ?? null);
          if (args.xUserId === "x-b") {
            return fetched({
              posts: [{ id: "p1", text: "gm $CAT", postedAt: T("2026-09-10T00:00:00Z"), kind: "POST", metrics: { likeCount: 5, replyCount: 0, repostCount: 0, quoteCount: 0 } }],
              newestId: "p9",
              oldestId: "p8",
              complete: false,
              stoppedAtDeadline: true,
            });
          }
          return fetched({ posts: [], newestId: null });
        },
      };
      const before = log.length;
      const s6 = await poll.runMarketingPoll({ now, force: true, io: cut, deadline: far });
      if ("skipped" in s6) return;
      eq(calls.fetchPosts?.[0], ["x-b", far.getTime()], "the run's deadline is handed to fetchPosts");
      eq(calls.fetchPosts?.map((a) => a[0]), ["x-b", "x-d"], "after the cut primary, b's later passes are not started; the loop goes on to d (the deadline itself is still ahead)");
      const mb = calls.markAccount?.find((a) => a[0] === "b");
      eq(mb?.slice(2), ["p9", "held", null, "p8"], "the cut account: cursor → p9, hole = (start_time floor, p8), lastPolledAt HELD");
      check(String(mb?.[1]).startsWith("TIME_BUDGET") && String(mb?.[1]).includes("1 page(s) kept"), "…its row says TIME_BUDGET and how many pages were kept");
      eq(calls.savePosts?.find((a) => a[0] === "b")?.[1], ["p1"], "…and the page that arrived was saved");
      eq(table.find((r) => r.id === "b")?.lastPolledAt, null, "…so its row still reads as unread since the day's start");
      eq(calls.markAccount?.find((a) => a[0] === "d")?.[3], "polled", "the account read after it is marked as usual");
      check(s6.errors.some((e) => e.includes("@poster") && e.includes("mid-read") && e.includes("1 page(s) kept") && e.includes("keeps its place in the queue")), "the summary names the cut account and says it keeps its place");
      eq([s6.accounts, s6.accountsRemaining, s6.rateLimited], [2, 1, false], "two visited, the recount says 1 (the cut account is still owed), not a rate limit");
      eq([s6.snapshotsDeferred, calls.readAllocation?.length ?? 0, calls.writeSnapshot?.length ?? 0], [2, 0, 0], "…so the snapshot step is deferred for both campaigns — a cut walk can never shrink the pie");
      check(log.slice(before).some((l) => l.includes("1 account(s) unread") && l.includes("snapshot deferred")), "…and the log says so");
    }

    // ── F10: a truncated walk records its hole; the next run backfills it with until_id ──
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const truncated: typeof io = {
        ...io,
        loadAccounts: loadFrom(() => [acct("b", "poster")]),
        async fetchPosts(args) {
          rec("fetchPosts", args.xUserId, args.sinceId, args.untilId ?? null);
          return fetched({ posts: [], newestId: "p9", oldestId: "p5", pages: poll.MAX_PAGES_NEW, complete: false });
        },
      };
      const s6 = await poll.runMarketingPoll({ now, force: true, io: truncated });
      if ("skipped" in s6) return;
      const patch = calls.markAccount?.find((a) => a[0] === "b");
      eq(patch?.slice(2), ["p9", "polled", null, "p5"], "page-cap exit on a first run: cursor → p9, hole = (start_time floor, p5)");
      eq(s6.rateLimited, false, "…not a rate limit");
    }
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const holed = { ...acct("b", "poster"), pollSinceId: "p9", pollGapSinceId: null as string | null, pollGapUntilId: "p5" as string | null };
      const backfilling: typeof io = {
        ...io,
        loadAccounts: loadFrom(() => [holed]),
        async fetchPosts(args) {
          rec("fetchPosts", args.xUserId, args.sinceId, args.startTime?.toISOString() ?? null, args.untilId ?? null);
          if (args.untilId) return fetched({ posts: [], oldestId: "p1", complete: true });
          return fetched({ posts: [], newestId: args.sinceId ? "p12" : null, complete: true });
        },
      };
      const s7 = await poll.runMarketingPoll({ now, force: true, io: backfilling });
      if ("skipped" in s7) return;
      eq(calls.fetchPosts?.[1], ["x-b", null, "2026-09-01T00:00:00.000Z", "p5"], "second run: the backfill fetch carries until_id p5 and starts at the earliest registration (no lower id)");
      eq(calls.fetchPosts?.length, 3, "primary + backfill + refresh");
      eq(calls.markAccount?.find((a) => a[0] === "b")?.slice(2), ["p12", "polled", null, null], "backfill complete → both gap columns cleared, cursor moved on");
      // Backfill cut short part-way: resume lower tomorrow, lower bound kept.
      for (const k of Object.keys(calls)) delete calls[k];
      const partial: typeof io = {
        ...backfilling,
        loadAccounts: loadFrom(() => [{ ...holed, pollGapSinceId: "p2" }]),
        async fetchPosts(args) {
          if (args.untilId) return fetched({ posts: [], oldestId: "p3", complete: false, rateLimitedUntil: T("2026-09-30T23:15:00Z") });
          return fetched({ posts: [], newestId: "p12", complete: true });
        },
      };
      const s8 = await poll.runMarketingPoll({ now, force: true, io: partial });
      if ("skipped" in s8) return;
      eq(calls.markAccount?.find((a) => a[0] === "b")?.slice(2), ["p12", "polled", undefined, "p3"], "backfill 429'd at p3 → hole upper bound lowered to p3, lower bound untouched, cursor still moves");
    }

    // ── F12: deleted-at-X posts are removed only from a window the refresh pass walked ──
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const P = (id: string, at: string) => ({ id, text: "gm $CAT", postedAt: T(at), kind: "POST" as const, metrics: { likeCount: 1, replyCount: 0, repostCount: 0, quoteCount: 0 } });
      const mk = (refresh: (args: import("../src/lib/marketing/x/api").FetchUserPostsArgs) => Fetched): typeof io => ({
        ...io,
        loadAccounts: loadFrom(() => [{ ...acct("b", "poster"), pollSinceId: "p2" }]),
        async fetchPosts(args) {
          if (args.sinceId) return fetched({ posts: [], newestId: null, complete: true }); // nothing new
          return refresh(args);
        },
      });
      const s9 = await poll.runMarketingPoll({ now, force: true, io: mk(() => fetched({ posts: [P("p2", "2026-09-10T00:00:00Z")], pages: 1, complete: true })) });
      if ("skipped" in s9) return;
      eq(calls.deleteMissingPosts, [["b", "2026-09-01T00:00:00.000Z", ["p2"]]], "fully walked refresh → deleteMissingPosts(account, refresh start_time, every fetched id)");
      for (const k of Object.keys(calls)) delete calls[k];
      const s10 = await poll.runMarketingPoll({ now, force: true, io: mk(() => fetched({ posts: [P("p2", "2026-09-10T00:00:00Z")], pages: 1, complete: false, rateLimitedUntil: T("2026-09-30T23:15:00Z") })) });
      if ("skipped" in s10) return;
      check(!calls.deleteMissingPosts, "refresh 429'd → nothing deleted (a short read proves no absence)");
      for (const k of Object.keys(calls)) delete calls[k];
      const s11 = await poll.runMarketingPoll({
        now,
        force: true,
        io: mk(() => fetched({ posts: [P("p2", "2026-09-10T00:00:00Z"), P("p3", "2026-09-05T12:00:00Z")], pages: poll.MAX_PAGES_REFRESH, complete: false })),
      });
      if ("skipped" in s11) return;
      eq(calls.deleteMissingPosts, [["b", "2026-09-05T12:00:00.000Z", ["p2", "p3"]]], "page-capped refresh → coveredFrom is the OLDEST refetched postedAt (boundary post itself kept)");
    }

    // ── F13: a CLOSED campaign is loaded for the divisor but never fetched-for, recomputed, or snapshotted ──
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const closed = camp("c-old", "OLD", "2026-08-01T00:00:00Z", { status: "CLOSED", mint: pk(0x79), onchainAddress: "OldPda", claimEnd: T("2026-09-15T00:00:00Z") });
      const withClosed: typeof io = { ...io, async loadCampaigns() { return [funded, unfunded, closed]; } };
      const s12 = await poll.runMarketingPoll({ now, force: true, io: withClosed });
      if ("skipped" in s12) return;
      eq(s12.campaigns, 2, "summary.campaigns counts ACTIVE campaigns only");
      eq(calls.recomputeScores, [[["c-cat", "c-dog"]]], "recomputeScores never names the CLOSED id");
      check(!calls.readAllocation?.some((a) => a[0] === "OLD"), "no allocation read for the CLOSED campaign");
      check(!calls.resolveWallets?.some((a) => (a[0] as string[]).length && a[1] === "OLD"), "no wallet resolution for it either");
      eq(calls.savePosts?.[0]?.[2], ["c-cat", "c-dog"], "savePosts receives the active ids only, so closed rows are frozen");
      eq(calls.fetchPosts?.[1]?.[2], "2026-09-01T00:00:00.000Z", "the fetch floor is the earliest ACTIVE registration (Sep 1), not the closed campaign's Aug 1");
    }

    // ── F28: an allocation that is not the registered one is NOT adopted ──
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const stranger: typeof io = {
        ...io,
        async readAllocation(c) {
          if (c.id !== "c-cat") return null;
          return { address: "AllocPda", allocation: { ...V2_ALLOC, founder: pk(6) } };
        },
      };
      const s13 = await poll.runMarketingPoll({ now, force: true, io: stranger });
      if ("skipped" in s13) return;
      check(!calls.updateCampaign?.some((a) => a[0] === "c-cat"), "stranger-founded allocation → no FUNDED discovery write");
      check(!calls.writeSnapshot && !calls.publish, "…no snapshot, no publish");
      check(s13.errors.some((e) => e.includes("CAT") && e.includes("not adopted") && e.includes("not one of the creator's wallets")), "…and the summary names the foreign allocation");
      for (const k of Object.keys(calls)) delete calls[k];
      const wrongBps: typeof io = {
        ...io,
        async readAllocation(c) {
          if (c.id !== "c-cat") return null;
          return { address: "AllocPda", allocation: { ...V2_ALLOC, allocationBps: 1 } };
        },
      };
      const s14 = await poll.runMarketingPoll({ now, force: true, io: wrongBps });
      if ("skipped" in s14) return;
      check(!calls.updateCampaign?.some((a) => a[0] === "c-cat") && !calls.writeSnapshot, "creator-founded at 1 bps against a 500 bps registration → not adopted");
      check(s14.errors.some((e) => e.includes("at 1 bps, registered 500 bps")), "…error states both figures");
      // No creator on record → only the publish authority may have funded it.
      for (const k of Object.keys(calls)) delete calls[k];
      const sigmaOwn: typeof io = {
        ...io,
        async loadCampaigns() { return [{ ...funded, createdById: null }, unfunded]; },
        authorityAddress: () => FOUNDER,
      };
      const s15 = await poll.runMarketingPoll({ now, force: true, io: sigmaOwn });
      if ("skipped" in s15) return;
      check(calls.updateCampaign?.some((a) => a[0] === "c-cat" && (a[1] as { status?: string }).status === "FUNDED"), "createdById null + founder == publish authority → adopted");
      check(!calls.resolveAllWalletsForUser, "…without a wallet lookup (no creator to look up)");
    }

    // ── F11: a landed-but-unrecorded publish is reconciled from the chain, never invented ──
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const landedRoot = hex(expectedLeaf.hash);
      const desynced = (sig: string | null): typeof io => ({
        ...io,
        async readAllocation(c) {
          if (c.id !== "c-cat") return null;
          return { address: "AllocPda", allocation: { ...V2_ALLOC, snapshotRoot: landedRoot, snapshotVersion: 3 } };
        },
        async latestSnapshotForRoot(campaignId, rootHex) {
          rec("latestSnapshotForRoot", campaignId, rootHex);
          return rootHex === landedRoot ? { id: "snap-1", version: 3, publishedTx: null } : null;
        },
        async findPublishTx() {
          rec("findPublishTx");
          return sig;
        },
      });
      const s16 = await poll.runMarketingPoll({ now, force: true, io: desynced("SIG1") });
      if ("skipped" in s16) return;
      eq(calls.latestSnapshotForRoot, [["c-cat", landedRoot]], "the row for the on-chain root is looked up");
      eq(calls.markSnapshotPublished, [["snap-1", "SIG1"]], "unpublished row + chain holds its root → marked published with the REAL signature from chain history");
      eq([calls.writeSnapshot?.length ?? 0, calls.publish?.length ?? 0], [0, 0], "…and the unchanged root still writes and publishes nothing");
      eq([s16.snapshotsPublished, s16.snapshotsReconciled], [1, 1], "summary counts the reconciliation");
      // The DB numbers rows ahead of every publish it could not send (no
      // authority key, a failed send), so the row version legitimately LEADS
      // the chain's. Root equality is the test; a version guard here once
      // skipped this repair forever once the two had diverged.
      for (const k of Object.keys(calls)) delete calls[k];
      const versionLeads: typeof io = {
        ...desynced("SIG3"),
        async readAllocation(c) {
          if (c.id !== "c-cat") return null;
          return { address: "AllocPda", allocation: { ...V2_ALLOC, snapshotRoot: landedRoot, snapshotVersion: 1 } };
        },
      };
      const s16b = await poll.runMarketingPoll({ now, force: true, io: versionLeads });
      if ("skipped" in s16b) return;
      check(!!calls.findPublishTx, "DB version leads the chain (earlier publishes skipped/failed) → the chain's history is still searched");
      eq(calls.markSnapshotPublished, [["snap-1", "SIG3"]], "…and the row for the on-chain root is still reconciled (row v3, chain v1)");
      eq(s16b.snapshotsReconciled, 1, "…counted as a reconciliation");
      for (const k of Object.keys(calls)) delete calls[k];
      const s17 = await poll.runMarketingPoll({ now, force: true, io: desynced(null) });
      if ("skipped" in s17) return;
      check(!calls.markSnapshotPublished, "no publish tx found in chain history → the row stays unpublished (nothing invented)");
      check(log.some((l) => l.includes("no publish tx was found")), "…and the log says so");
      eq(s17.snapshotsReconciled, 0, "…nothing counted as reconciled");
      // During the grace window (claim window closed) the repair still runs.
      for (const k of Object.keys(calls)) delete calls[k];
      const grace: typeof io = {
        ...desynced("SIG2"),
        async readAllocation(c) {
          if (c.id !== "c-cat") return null;
          return { address: "AllocPda", allocation: { ...V2_ALLOC, claimEnd: nowS - 60n, snapshotRoot: landedRoot, snapshotVersion: 3, thresholdMet: true, participantCount: 1 } };
        },
      };
      const s18 = await poll.runMarketingPoll({ now, force: true, io: grace });
      if ("skipped" in s18) return;
      eq(calls.markSnapshotPublished, [["snap-1", "SIG2"]], "CLAIM_WINDOW_CLOSED (grace window) → the reconcile still runs, so claims can be served against the right root");
      check(!calls.writeSnapshot, "…and no new snapshot is built after claim_end");
    }

    // ── §11.5: continuation runs — the day starts at 7 PM and continues hourly to 11 PM ──
    for (const k of Object.keys(calls)) delete calls[k];
    {
      // 8:30 PM EDT on New York day Sep 30 (00:30Z Oct 1): a continuation hour.
      const eightThirty = T("2026-10-01T00:30:00Z");
      const START = "2026-09-30T23:00:00.000Z";
      /** An allocation with the window still open at 8:30 PM and no root on
       *  chain yet, so the completing hour has a snapshot to write. */
      const contAlloc = { ...V2_ALLOC, claimEnd: nowS + 2n * 86_400n, snapshotRoot: "0".repeat(64), snapshotVersion: 0 };
      const cont: typeof io = {
        ...io,
        loadAccounts: loadFrom(null), // read the seeded table in place
        async readAllocation(c) {
          rec("readAllocation", c.ticker);
          return c.id === "c-cat" ? { address: "AllocPda", allocation: contAlloc } : null;
        },
      };
      const touched = new Set<string>();
      const spy = new Proxy(cont, {
        get(target, prop) {
          touched.add(String(prop));
          return Reflect.get(target, prop);
        },
      });

      // (2) Every account read since the start → POLL_COMPLETE after ONE count.
      table = [
        { ...acct("a", "broken"), lastPolledAt: T("2026-09-30T23:10:00Z") },
        { ...acct("b", "poster"), lastPolledAt: T("2026-09-30T23:00:00Z") }, // exactly at the start counts as read
        { ...acct("c", "unreadable"), lastPolledAt: T("2026-09-30T23:40:00Z") },
      ];
      const done = await poll.runMarketingPoll({ now: eightThirty, io: spy });
      eq(done, { ok: true, skipped: "POLL_COMPLETE", easternHour: 20 }, "8:30 PM EDT with every account read since 7 PM → POLL_COMPLETE, easternHour 20");
      eq([...touched], ["countAccountsUnpolledSince"], "…and the IO saw exactly one call: countAccountsUnpolledSince (no campaigns, no accounts, no log)");
      eq(calls.countAccountsUnpolledSince, [[START]], "…counted against today's 7 PM start, 23:00Z Sep 30");

      // (3) One account not yet read → the hour runs, over that account only.
      for (const k of Object.keys(calls)) delete calls[k];
      touched.clear();
      table = [
        { ...acct("a", "broken"), lastPolledAt: T("2026-09-30T23:10:00Z") },
        acct("b", "poster"), // lastPolledAt null — never read
        { ...acct("c", "unreadable"), lastPolledAt: T("2026-09-30T23:05:00Z") },
      ];
      const r3 = await poll.runMarketingPoll({ now: eightThirty, io: spy });
      check(!("skipped" in r3), "8:30 PM EDT with one unread account → the continuation hour runs");
      if ("skipped" in r3) return;
      eq(calls.loadAccounts, [[poll.MAX_ACCOUNTS_PER_RUN, START]], "loadAccounts received notPolledSince == 2026-09-30T23:00:00.000Z (today's start), limit 200");
      eq(r3.accounts, 1, "only the unread account was visited");
      eq(calls.fetchPosts?.map((a) => a[0]), ["x-b"], "…its timeline was the only one fetched (a and c were read at 7 PM)");
      eq(calls.markAccount?.map((a) => a[0]), ["b"], "…and the only row marked");
      eq(calls.countAccountsUnpolledSince, [[START], [START]], "two counts: the gate, then the recount — both against the start");
      eq(r3.accountsRemaining, 0, "accountsRemaining is the recount: b's new mark (00:30Z) is after the start, so nothing is left");
      eq(r3.accountsEligible, 3, "accountsEligible still counts every linked account");
      eq([r3.snapshotsDeferred, r3.snapshotsWritten, calls.writeSnapshot?.length ?? 0], [0, 1, 1], "the completing hour runs the snapshot step: nothing deferred, one snapshot written");
      eq(calls.readAllocation, [["CAT"], ["DOG"]], "…every active campaign's allocation read at the completing hour");

      // (3b) …and the NEXT hour finds the day complete: the hand-off is the row marks.
      for (const k of Object.keys(calls)) delete calls[k];
      const r3b = await poll.runMarketingPoll({ now: T("2026-10-01T01:30:00Z"), io: spy });
      eq(r3b, { ok: true, skipped: "POLL_COMPLETE", easternHour: 21 }, "9:30 PM EDT after that → POLL_COMPLETE (the 8:30 run's mark is what the 9:30 gate reads)");

      // (4) The winter face of the 04:00Z slot is 11 PM EST — a poll hour, whose
      // start is 7 PM EST that day = 00:00Z.
      for (const k of Object.keys(calls)) delete calls[k];
      table = [acct("b", "poster")];
      const r4 = await poll.runMarketingPoll({ now: T("2026-11-05T04:00:00Z"), io: spy });
      check(!("skipped" in r4), "04:00Z Nov 5 (11 PM EST) runs without force — the same slot that is midnight EDT in summer");
      eq(calls.loadAccounts?.[0], [poll.MAX_ACCOUNTS_PER_RUN, "2026-11-05T00:00:00.000Z"], "…against the EST day's start, 00:00Z Nov 5");

      // (5) A forced run BEFORE the day's start reads accounts but cannot
      // publish: its marks predate todaysPollStart, so the recount reports
      // them all and the snapshot step defers to the real day. The
      // partial-pie rule has no bypass, and this pins that `force` is not one.
      for (const k of Object.keys(calls)) delete calls[k];
      table = [acct("a", "broken"), acct("b", "poster"), acct("c", "unreadable")];
      const r5 = await poll.runMarketingPoll({ now: T("2026-09-30T20:00:00Z"), force: true, io: spy }); // 4 PM EDT
      if ("skipped" in r5) return;
      eq([r5.accounts, r5.accountsRemaining, r5.snapshotsDeferred], [3, 3, 2], "forced 4 PM run: 3 read, 3 still 'remaining' (marked before the 7 PM start), snapshot deferred for both campaigns");
      eq(calls.loadAccounts?.[0]?.[1], START, "…its start is still today's 7 PM (23:00Z), ahead of it");
      check(!calls.writeSnapshot && !calls.publish, "…and nothing was written or published");

      // (6) A forced run AT or AFTER 7 PM ignores POLL_COMPLETE and re-reads.
      for (const k of Object.keys(calls)) delete calls[k];
      table = table.map((r) => ({ ...r, lastPolledAt: T("2026-09-30T23:10:00Z") }));
      const r6 = await poll.runMarketingPoll({ now: eightThirty, force: true, io: spy });
      check(!("skipped" in r6), "force at 8:30 PM with the day complete → runs anyway (no POLL_COMPLETE)");
      if ("skipped" in r6) return;
      eq(r6.accounts, 0, "…but loadAccounts still filters on the start, so there is nothing to re-read");
      eq([r6.accountsRemaining, r6.snapshotsDeferred], [0, 0], "…and the snapshot step runs (nothing deferred)");

      // (7) A continuation hour with unread accounts and NO active campaign.
      // The gate admitted the hour on a non-zero count, so the summary must
      // carry that count, not its initialiser: an operator sizing the backlog
      // from the 11 PM summary reads accountsRemaining, and a zero here would
      // call a day complete on which no account was read. Nothing is fetched
      // (there is no campaign to score for), yet both counts are the rows'.
      for (const k of Object.keys(calls)) delete calls[k];
      const b7 = log.length;
      table = [
        acct("a", "broken"), // never read
        acct("b", "poster"), // never read
        { ...acct("c", "unreadable"), lastPolledAt: T("2026-09-30T23:05:00Z") }, // read at 7 PM
      ];
      const closedOnly: typeof cont = {
        ...cont,
        async loadCampaigns() {
          return [camp("c-old", "OLD", "2026-08-01T00:00:00Z", { status: "CLOSED", mint: pk(0x79), onchainAddress: "OldPda", claimEnd: T("2026-09-15T00:00:00Z") })];
        },
      };
      const r7 = await poll.runMarketingPoll({ now: eightThirty, io: closedOnly });
      check(!("skipped" in r7), "8:30 PM EDT, two unread accounts, only a CLOSED campaign → the hour runs (the gate counts accounts, not campaigns)");
      if ("skipped" in r7) return;
      eq([r7.campaigns, r7.accounts], [0, 0], "no active campaign, so no account is visited");
      check(!calls.loadAccounts && !calls.fetchPosts && !calls.markAccount, "…no rows loaded, no timeline fetched, no mark written");
      eq(calls.countAccountsUnpolledSince, [[START], [START]], "two counts all the same: the gate, then the recount — both against the start");
      eq([r7.accountsEligible, r7.accountsRemaining], [3, 2], "accountsEligible 3, accountsRemaining 2 — the rows' numbers, not the zeros the gate's own count just contradicted");
      eq(r7.recountFailed, false, "…and it is the recount, not an estimate");
      eq(calls.recomputeScores, [[[]]], "scores are still recomputed, over no campaign");
      eq([r7.snapshotsDeferred, r7.publishSkipped, calls.writeSnapshot?.length ?? 0], [0, 0, 0], "nothing to defer or publish: there is no active campaign");
      check(log.slice(b7).some((l) => l.includes("no active campaigns")), "the log says no timeline was fetched");
      check(log.slice(b7).some((l) => l.includes(`2 eligible account(s) still unread since ${START}`)), "…and still names the two unread accounts");
    }

    // Database unreachable → THROWS out (the route answers 500) — from
    // loadCampaigns at the start hour, and from the gate's count at a
    // continuation hour.
    const dead: typeof io = {
      ...io,
      async loadCampaigns() {
        throw new Error("connect ECONNREFUSED");
      },
      async countAccountsUnpolledSince() {
        throw new Error("connect ECONNREFUSED (count)");
      },
    };
    await throws(() => poll.runMarketingPoll({ now, force: true, io: dead }), "unreachable database throws out of runMarketingPoll", /ECONNREFUSED/);
    await throws(() => poll.runMarketingPoll({ now: T("2026-10-01T00:30:00Z"), io: dead }), "…and the continuation gate's count throws out too — never a 200 { skipped: POLL_COMPLETE } from a dead database", /ECONNREFUSED \(count\)/);
    {
      // The RECOUNT failing mid-run is not fatal — but it is not a zero
      // either. The summary reports eligible − visited as an estimate, names
      // the failure, and the snapshot step DEFERS: the rows were never asked.
      // Before this was pinned, the estimate decided the gate, and the two
      // cases below published a pie without an account the day never read.
      for (const k of Object.keys(calls)) delete calls[k];
      const recountThrows = async () => {
        throw new Error("count timed out");
      };
      const recountDead: typeof io = { ...io, countAccountsUnpolledSince: recountThrows };
      const b7 = log.length;
      const r7 = await poll.runMarketingPoll({ now, force: true, io: recountDead });
      if ("skipped" in r7) return;
      eq([r7.accounts, r7.accountsRemaining, r7.recountFailed], [3, 0, true], "recount throws → accountsRemaining is the estimate eligible − visited (3 − 3 = 0), flagged recountFailed");
      check(r7.errors.some((e) => e.includes("countAccountsUnpolledSince") && e.includes("count timed out") && e.includes("estimate")), "…the summary records the failed count and calls the number an estimate");
      eq(table.filter((r) => r.lastPolledAt === null).length, 0, "(here every row really was marked, so the estimate happens to be right…)");
      eq([r7.snapshotsDeferred, r7.publishSkipped, r7.snapshotsWritten, calls.readAllocation?.length ?? 0, calls.writeSnapshot?.length ?? 0, calls.publish?.length ?? 0], [2, 2, 0, 0, 0, 0], "…and the snapshot step still DEFERS for both campaigns: a count that did not happen is not a zero");
      check(log.slice(b7).some((l) => l.includes("recount failed") && l.includes("unknown") && l.includes("snapshot deferred for 2 campaign(s)")), "…and the log says the recount failed and the unread count is unknown");

      // F32 shape + failing recount: b held by a zero-page 429 (mark
      // withheld), d read. eligible − visited is 2 − 2 = 0 while the table
      // still holds one unread row — the estimate is WRONG, and the flag is
      // what keeps the pie uncut.
      for (const k of Object.keys(calls)) delete calls[k];
      const heldDead: typeof io = {
        ...recountDead,
        loadAccounts: loadFrom(() => [acct("b", "poster"), acct("d", "later")]),
        async fetchPosts(args) {
          rec("fetchPosts", args.xUserId);
          if (args.xUserId === "x-b") return fetched({ pages: 0, complete: false, rateLimitedUntil: T("2026-09-30T23:15:00Z") });
          return fetched({ posts: [], newestId: null });
        },
      };
      const r8 = await poll.runMarketingPoll({ now, force: true, io: heldDead });
      if ("skipped" in r8) return;
      eq([r8.accounts, r8.accountsEligible, r8.accountsRemaining, r8.recountFailed], [2, 2, 0, true], "429-held b + read d, recount throws → estimate 0 (2 − 2), recountFailed");
      eq(calls.markAccount?.find((a) => a[0] === "b")?.[3], "held", "…b's lastPolledAt was withheld (nothing fetched)");
      eq(unpolledSince(now).length, 1, "…so the table still holds ONE unread row (counted against the start — `now` IS the 7 PM start here) — the estimate under-counts by exactly the held account");
      eq([r8.snapshotsDeferred, r8.publishSkipped, r8.snapshotsWritten, r8.snapshotsPublished], [2, 2, 0, 0], "…and the snapshot step defers for both campaigns: nothing written, nothing published");
      check(!calls.readAllocation && !calls.writeSnapshot && !calls.publish && !calls.updateCampaign, "…no allocation read, no snapshot row, no publish, no campaign write — the whole step waits for a real count");

      // The other under-count: a's 401 is marked read-with-error, but the
      // mark WRITE fails, so the row stays unread; d read; recount throws.
      for (const k of Object.keys(calls)) delete calls[k];
      const markDead: typeof io = {
        ...recountDead,
        loadAccounts: loadFrom(() => [acct("a", "broken"), acct("d", "later")]),
        async markAccount(id, patch) {
          if (id === "a") throw new Error("mark write failed");
          return io.markAccount(id, patch);
        },
      };
      const r9 = await poll.runMarketingPoll({ now, force: true, io: markDead });
      if ("skipped" in r9) return;
      eq([r9.accounts, r9.accountsRemaining, r9.recountFailed], [2, 0, true], "a's error mark fails to write + read d, recount throws → estimate 0, recountFailed");
      check(r9.errors.some((e) => e.includes("@broken") && e.includes("could not record error") && e.includes("mark write failed")), "…the failed mark is in the summary");
      eq(table.find((r) => r.id === "a")?.lastPolledAt, null, "…and a's row is still unread (the mark never landed)");
      eq([r9.snapshotsDeferred, calls.readAllocation?.length ?? 0, calls.publish?.length ?? 0], [2, 0, 0], "…so the snapshot step defers: no allocation read, no publish");

      // Control: the same held fixture with a WORKING recount is F32 above
      // (accountsRemaining 1, deferred). A working recount that reaches zero
      // is r3 above (nothing deferred). The flag is only ever set by a throw.
      for (const k of Object.keys(calls)) delete calls[k];
      const r10 = await poll.runMarketingPoll({ now, force: true, io });
      if ("skipped" in r10) return;
      eq([r10.recountFailed, r10.accountsRemaining, r10.snapshotsDeferred], [false, 0, 0], "working recount → recountFailed false, and a zero from the rows still runs the snapshot step");
    }
  }

  /* ── 10b. vercel.json: the six UTC slots ─────────────────────────────── */
  console.log("\n── 10b. vercel.json carries exactly the UTC hours that are ever 7–11 PM in New York ──");
  {
    const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    eq(Object.keys(vercel), ["crons"], "vercel.json has only the `crons` key");
    const pollSlots = vercel.crons.filter((c) => c.path === "/api/marketing/cron/poll").map((c) => c.schedule);
    eq(pollSlots, ["0 23 * * *", "0 0 * * *", "0 1 * * *", "0 2 * * *", "0 3 * * *", "0 4 * * *"], "six /api/marketing/cron/poll entries: 23Z and 0Z–4Z, on the hour, in that order");
    check(!vercel.crons.some((c) => c.path.startsWith("/api/marketing/") && c.path !== "/api/marketing/cron/poll"), "no other marketing cron is scheduled");
    // Derive the slots instead of trusting the list: every UTC hour that is a
    // poll hour on a July day (EDT) or a January day (EST), and no other.
    const utcHours = (day: string) => Array.from({ length: 24 }, (_, h) => h).filter((h) => eastern.isPollHourEastern(new Date(`${day}T${String(h).padStart(2, "0")}:00:00Z`)));
    const summer = utcHours("2026-07-15");
    const winter = utcHours("2026-01-15");
    eq(summer, [0, 1, 2, 3, 23], "EDT: 7–11 PM is 23Z, 0Z, 1Z, 2Z, 3Z");
    eq(winter, [0, 1, 2, 3, 4], "EST: 7–11 PM is 0Z, 1Z, 2Z, 3Z, 4Z");
    const wanted = [...new Set([...summer, ...winter])].sort((a, b) => a - b);
    const scheduled = pollSlots.map((s) => Number(/^0 (\d+) \* \* \*$/.exec(s)?.[1])).sort((a, b) => a - b);
    eq(scheduled, wanted, "the scheduled UTC hours == the union of both DST faces (0,1,2,3,4,23) — nothing missing, nothing extra");
  }

  /* ── 11. Hygiene ───────────────────────────────────────────────────── */
  console.log("\n── 11. Hygiene ──");
  {
    const files = [
      "src/lib/marketing/x/tokenCrypto.ts",
      "src/lib/marketing/x/oauth.ts",
      "src/lib/marketing/x/api.ts",
      "src/lib/marketing/campaigns.ts",
      "src/lib/marketing/poll.ts",
      "src/lib/marketing/leaderboard.ts",
      "src/lib/marketing/onchain/solana.ts",
      "src/lib/marketing/onchain/evm.ts",
      "src/lib/marketing/merkle.ts",
    ];
    for (const f of files) {
      const src = readFileSync(join(ROOT, f), "utf8");
      check(/^import "server-only";$/m.test(src), `${f} imports "server-only"`);
    }
    for (const f of ["src/lib/marketing/x/tokenCrypto.ts", "src/lib/marketing/x/oauth.ts", "src/lib/marketing/x/api.ts"]) {
      const src = readFileSync(join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
      check(!/console\.(log|warn|error)\([^)]*[Tt]oken/.test(src), `${f} never logs a token`);
    }
    // The isomorphic modules the client bundles must stay free of server
    // imports; the tax mirror in particular must be pure (bigint only).
    for (const f of ["src/lib/marketing/constants.ts", "src/lib/marketing/types.ts", "src/lib/marketing/pda.ts", "src/lib/marketing/onchain/encode.ts", "src/lib/marketing/onchain/paperHandsMath.ts"]) {
      const src = readFileSync(join(ROOT, f), "utf8");
      check(!/import "server-only"|from "@\/lib\/prisma"|from "node:/.test(src), `${f} is isomorphic (no server-only, Prisma or node: imports)`);
    }
    check(!/from "|require\(/.test(readFileSync(join(ROOT, "src/lib/marketing/onchain/paperHandsMath.ts"), "utf8").replace(/from "@\/lib\/marketing\/constants"/, "")), "paperHandsMath.ts imports nothing but the constants");
    // Registration is retryable (F17): the function finds its own row by
    // launchId, and the metadata route re-calls it on BOTH resave paths — a
    // first save that lost its create to a transient DB error is otherwise
    // an allocation on chain with no campaign row, forever.
    {
      const campaigns = readFileSync(join(ROOT, "src/lib/marketing/campaigns.ts"), "utf8");
      const route = readFileSync(join(ROOT, "src/app/api/launchpad/metadata/route.ts"), "utf8");
      check((campaigns.match(/marketingCampaign\.findUnique\(\{ where: \{ launchId \} \}\)/g) ?? []).length >= 2, "registerMarketingCampaign re-reads its own row by launchId (before the create and on P2002)");
      check(!/PENDING_RETRY"/.test(route), "the metadata route no longer short-circuits a PENDING resave with PENDING_RETRY");
      const already = route.slice(route.indexOf("alreadyRecorded: true"), route.indexOf("alreadyRecorded: true") + 1800);
      check(/registerMarketingCampaign\(\{\s*launchId: existing\.id/.test(route) && already.includes("alreadyRecorded: true, marketing"), "the alreadyRecorded retry re-attempts registration and returns the `marketing` verdict");
      check((route.match(/registerMarketingCampaign\(\{/g) ?? []).length === 2, "exactly two registration call sites: the alreadyRecorded retry and the insert/PENDING path");
    }
    // The production graduation keeper admits a hooked mint (F28/F33): token
    // program from the mint's owner, pool ATA under it, hook accounts on
    // migrate, legacy mints byte-identical. The keeper opens Prisma so it
    // cannot run in the localnet suite; the shape is asserted instead.
    {
      const keeper = readFileSync(join(ROOT, "scripts/graduation-keeper.ts"), "utf8");
      check(!/tokenProgram: TOKEN_PROGRAM_ID/.test(keeper), "keeper: no hardcoded legacy token program on init_pool / migrate");
      check(!/\bTOKEN_PROGRAM_ID\b/.test(keeper), "keeper: the legacy program id is not referenced at all (the mint's owner decides)");
      check(/mintTransferInfoFromAccount\(mint, mintAcct\)/.test(keeper), "keeper: the token program and hook are read from the mint account");
      check(/getAssociatedTokenAddressSync\(mint, pool, true, tokenProgram\)/.test(keeper), "keeper: pool_token is derived under the mint's token program");
      check(!/getAssociatedTokenAddressSync\(mint, pool, true\)/.test(keeper), "keeper: the legacy-only pool_token derivation is gone");
      const migrate = keeper.slice(keeper.indexOf(".migrate()"));
      check(/\.instruction\(\)/.test(migrate.slice(0, 1600)) && !/\.migrate\(\)[\s\S]{0,1600}\.rpc\(\)/.test(keeper), "keeper: migrate is built as an instruction, not sent with .rpc()");
      check(/addExtraAccountMetasForExecute\(\s*connection,\s*migrateIx,\s*hookProgram,\s*vaultToken,\s*mint,\s*poolToken,\s*vaultAuth,/.test(keeper), "keeper: hook accounts appended to migrate for vault_token → pool_token by the vault authority");
      check(keeper.indexOf("mintTransferInfoFromAccount(mint, mintAcct)") < keeper.indexOf(".graduate()"), "keeper: the mint is read BEFORE graduate, so an unmigratable coin is never left Graduated");
      check(/foreign transfer hook/.test(keeper) && /hookProgram\.equals\(paperhandsProgramId\(\)\)/.test(keeper), "keeper: a mint hooked by another program is refused when the paper-hands id is configured");
    }
    // ── §0.4 FLIPPED (founder, docs/marketing-pivot-2026-10-11.md §4.1 P12):
    // "airdrop" IS user-visible copy from here on, and the founder's exact
    // creation-flow strings are PINNED rather than banned. This used to grep
    // the word out of src/lib/marketing and src/app/api/marketing; the pivot
    // reverses the rule deliberately. Stream C2 writes the strings into the
    // create form and the marketing components; a string not there yet is a
    // red line here — which is the point. JSX entities and line wraps are
    // normalised before matching so a wrapped sentence still counts.
    {
      const founderCopy: Array<[string, string]> = [
        ["P2 allocation slider", "Airdrop allocation: 1–20% of supply."],
        ["P3 threshold line", "Wallet threshold scales with allocation — five wallets per percent."],
        ["P4 window picker", "Airdrop window: 24 hours to 21 days."],
        ["P5 burn notice", "If the threshold isn't met by the deadline, the allocation burns instantly. No refund, no extension."],
        ["P6 toggle copy", "Add a marketing allocation. A token vault unlocks as you hit your wallet threshold — if you don't reach it in your chosen window, the allocation burns automatically."],
        ["P6 threshold warning", "Wallet threshold scales with your allocation — five wallets per percent. Each wallet must be a real account — no disposable addresses."],
        ["P7 tax disclosure", "Selling more than 20% of your airdrop allocation in any 24-hour window triggers a 33% tax on the excess, paid back to the creator."],
      ];
      const normalise = (s: string) =>
        s
          .replace(/&apos;|&rsquo;|&#39;|’/g, "'")
          .replace(/&mdash;/g, "—")
          .replace(/&ndash;/g, "–")
          .replace(/\{"\s*"\}/g, " ")
          .replace(/\{`([^`]*)`\}/g, "$1")
          .replace(/\s+/g, " ");
      const { readdirSync } = await import("node:fs");
      const copyFiles = [
        "src/components/launchpad/LaunchCreateInline.tsx",
        ...readdirSync(join(ROOT, "src/components/marketing")).filter((f) => /\.tsx?$/.test(f)).map((f) => `src/components/marketing/${f}`),
      ];
      const corpus = normalise(copyFiles.map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n"));
      for (const [label, text] of founderCopy) {
        check(corpus.includes(normalise(text)), `${label} is the founder's exact string: “${text.slice(0, 60)}${text.length > 60 ? "…" : ""}”`, "not found in LaunchCreateInline.tsx or src/components/marketing/** (Stream C2 writes it)");
      }
      // And the retired framing is gone from the same files: nothing "reverts
      // to the founder" (both paths BURN now), and the 100-wallet / 7-day
      // constants of the retired program are not typed into copy.
      check(!/reverts? to the founder|return the vault to your wallet|nothing is burned/i.test(corpus), "and no marketing copy still says the allocation reverts to the founder — both paths burn (O11)");
    }
  }

  console.log(`\n${failures === 0 ? "✓ verify-marketing: all checks passed" : `✗ verify-marketing: ${failures} check(s) failed`}\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("verify-marketing crashed:", e);
  process.exit(1);
});
