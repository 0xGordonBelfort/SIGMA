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
 *   6d. Pre-launch marketing (2026-10-17): the fixed snapshot vector through
 *      the browser's Web Crypto builder (snapshotTree.ts), the server's
 *      merkle.ts and the Rust pins; the founder-curated publish plan's
 *      refusals; and the 1,232-byte packet — claim_marketing_v2 at proof
 *      depth 11 with every account it carries, the member-write chunk
 *      (MEMBER_WRITES_PER_TX, the most that fit) and the curated create.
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
 *      2026-10-17 review fixes: every run records an adopted curated
 *      publish (review [6]); the grind pull's publish is the poll's own step
 *      (runTagSnapshot), and for every registration time across a day a
 *      window of 24 h or more holds its last-chance pull followed by that
 *      publish — except the one band a daily cadence cannot close, pinned
 *      so it never widens (review [2]). Its follow-up: last-chance tags are
 *      walked and published first and the rest round-robin (a 41-tag load
 *      model: no last-chance tag missed, no tag starved); every run reads the
 *      head, then the carried unread intervals, and a convergence model over
 *      posts-per-day bands shows a tag complete after every run up to the
 *      per-tag ceiling (GRIND_TAG_DAILY_CEILING, 1,920/day), honestly never
 *      above it, and never called complete with a post unread; and a
 *      registration that re-reads its own row returns the curated notice
 *      from the saved slices (executed against a stubbed Prisma).
 *      2026-10-18: the pull's own GET, executed against a stubbed Prisma
 *      and a stubbed X — a 400 (or a full-archive 403) on one tag skips
 *      that tag with its stamp and unread intervals unchanged, and every
 *      other tag is still walked, boarded, stamped and reaches its publish;
 *      401 / 402 / 429 still stop the run, and a database failure or a 5xx
 *      is still the 500.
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
    eq(encode.encodeClaim({ points: 1n, proof }).length, 8 + 8 + 4 + 32 * n, `claim_marketing_v2 with ${n} proof nodes = ${8 + 8 + 4 + 32 * n} bytes`);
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
    // The LIVE claim is v2 since 2026-10-17 (docs/pre-launch-marketing-2026-10-17.md
    // §3.4): v1 is refused on chain (MarketingClaimUseV2), so an encoder that
    // still emitted it would sign and pay for a guaranteed refusal.
    eq(encode.encodeClaim({ points: 1n, proof: [] }).subarray(0, 8).toString("hex"), disc("claim_marketing_v2"), "encodeClaim's discriminator is sha256('global:claim_marketing_v2')[..8] — the live claim moved to v2 (v1 is retired on chain)");
    eq(encode.encodeSetMarketingMode(7, "WHITELIST").length, 13, "set_marketing_mode = 8 + 4 + 1 = 13 bytes");
    eq([encode.encodeSetMarketingMode(7, "WHITELIST").readUInt32LE(8), encode.encodeSetMarketingMode(7, "WHITELIST")[12], encode.encodeSetMarketingMode(0, "OPEN")[12]], [7, 1, 0], "…expected_version u32 LE, then the mode byte (open 0, whitelist 1)");
    eq(encode.encodeSetMarketingMode(0, "OPEN").subarray(0, 8).toString("hex"), disc("set_marketing_mode"), "…discriminator sha256('global:set_marketing_mode')[..8]");
    {
      const w = new PublicKey(Buffer.alloc(32, 0x44));
      const m = encode.encodeSetMarketingMember(w, "REMOVED");
      eq(m.length, 41, "set_marketing_member = 8 + 32 + 1 = 41 bytes");
      eq([m.subarray(8, 40).toString("hex"), m[40]], [Buffer.alloc(32, 0x44).toString("hex"), 2], "…the wallet, then status (removed = 2)");
      eq([encode.encodeSetMarketingMember(w, "CLEARED")[40], encode.encodeSetMarketingMember(w, "APPROVED")[40]], [0, 1], "…cleared 0, approved 1");
      eq(m.subarray(0, 8).toString("hex"), disc("set_marketing_member"), "…discriminator sha256('global:set_marketing_member')[..8]");
    }
    // MOVED BY DESIGN (review fix, 2026-10-17): 44 → 52 bytes. The
    // instruction is not deployed, so its wire could still take the
    // compare-and-swap on total_claimed (MarketingCuratedClaimsMoved, 6102).
    {
      const c = encode.encodePublishCuratedSnapshot(new Uint8Array(32).fill(3), 4, 0x0102_0304_0506_0708n);
      eq(c.length, 52, "publish_curated_snapshot = 8 + 32 + 4 + 8 = 52 bytes — no total_points (the program fixes it at allocation_bps), then expected_total_claimed");
      eq([c.subarray(8, 40).toString("hex"), c.readUInt32LE(40), c.readBigUInt64LE(44)], [Buffer.alloc(32, 3).toString("hex"), 4, 0x0102_0304_0506_0708n], "…root, participant_count u32 LE, expected_total_claimed u64 LE — the compare-and-swap figure");
      eq(c.subarray(0, 8).toString("hex"), disc("publish_curated_snapshot"), "…discriminator sha256('global:publish_curated_snapshot')[..8]");
    }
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
    check(!!a && a.curated === false, "…a farmed allocation (threshold 100) decodes curated: false");
    {
      // Founder-curated (2026-10-17): the SAME 178 bytes, threshold 0 and cap
      // 10,000 — curated ⇔ threshold_wallets == 0, the program's own signal
      // (a farmed threshold is ≥ 5 on every legal bps; pinned in the Rust
      // host tests). No field was added: the layout is deployed wire.
      const cb = Buffer.from(b);
      cb.writeUInt16LE(constants.CURATED_WALLET_CAP_BPS, o.walletCapBps);
      cb.writeUInt16LE(0, o.thresholdWallets);
      const ca = encode.decodeAllocation(cb);
      check(!!ca && ca.curated === true && ca.thresholdWallets === 0 && ca.walletCapBps === 10_000, "a synthetic CURATED allocation (threshold 0, cap 10,000) decodes curated: true from the same 178 bytes");
      const progs = programs.decodeMarketingAllocationAccount(cb);
      check(!!progs && progs.curated === true, "…and programs.ts's decoder agrees (the one decodeAllocation wraps)");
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
  {
    // ── The founder's switch and list (2026-10-17): MarketingGate (58 B) and
    // MarketingMember (82 B), launchpad state.rs. Absent is the common case
    // (open; cleared) and the readers say so; PRESENT bytes that are not one
    // decode to null — never to "open", which over a drift would pay wallets
    // the chain refuses.
    eq([encode.GATE_ACCOUNT_LEN, encode.GATE_OFFSETS.bump + 1], [58, 58], "MarketingGate is 8 + 50 = 58 bytes, bump last");
    eq(Object.keys(encode.GATE_OFFSETS), ["allocation", "mode", "approvedCount", "version", "updatedAt", "bump"], "MarketingGate field order is state.rs's");
    eq([encode.MEMBER_ACCOUNT_LEN, encode.MEMBER_OFFSETS.bump + 1], [82, 82], "MarketingMember is 8 + 74 = 82 bytes, bump last — the getProgramAccounts dataSize the member reader filters on");
    eq(Object.keys(encode.MEMBER_OFFSETS), ["allocation", "wallet", "status", "updatedAt", "bump"], "MarketingMember field order is state.rs's");
    const g = Buffer.alloc(encode.GATE_ACCOUNT_LEN);
    accountDisc("MarketingGate").copy(g, 0);
    Buffer.alloc(32, 0x11).copy(g, encode.GATE_OFFSETS.allocation);
    g[encode.GATE_OFFSETS.mode] = 1;
    g.writeUInt32LE(7, encode.GATE_OFFSETS.approvedCount);
    g.writeUInt32LE(3, encode.GATE_OFFSETS.version);
    g.writeBigInt64LE(1_800_000_123n, encode.GATE_OFFSETS.updatedAt);
    g[encode.GATE_OFFSETS.bump] = 251;
    const gd = encode.decodeGate(g);
    eq(gd ? [gd.allocation, gd.mode, gd.approvedCount, gd.version, gd.updatedAt, gd.bump] : null, [pk(0x11), "WHITELIST", 7, 3, 1_800_000_123n, 251], "a synthetic MarketingGate decodes every field at its offset (whitelist, 7 approved, version 3)");
    const gBad = Buffer.from(g);
    gBad[encode.GATE_OFFSETS.mode] = 2;
    eq(encode.decodeGate(gBad), null, "a gate mode the program never writes (2) → null, never 'open'");
    eq(encode.decodeGate(g.subarray(0, 57)), null, "a 57-byte gate → null");
    const m = Buffer.alloc(encode.MEMBER_ACCOUNT_LEN);
    accountDisc("MarketingMember").copy(m, 0);
    Buffer.alloc(32, 0x11).copy(m, encode.MEMBER_OFFSETS.allocation);
    Buffer.alloc(32, 0x33).copy(m, encode.MEMBER_OFFSETS.wallet);
    m[encode.MEMBER_OFFSETS.status] = 2;
    m.writeBigInt64LE(1_800_000_456n, encode.MEMBER_OFFSETS.updatedAt);
    m[encode.MEMBER_OFFSETS.bump] = 250;
    const md = encode.decodeMember(m);
    eq(md ? [md.allocation, md.wallet, md.status, md.updatedAt, md.bump] : null, [pk(0x11), pk(0x33), "REMOVED", 1_800_000_456n, 250], "a synthetic MarketingMember decodes every field (removed)");
    const mBad = Buffer.from(m);
    mBad[encode.MEMBER_OFFSETS.status] = 3;
    eq(encode.decodeMember(mBad), null, "a member status the program never writes (3) → null");
    const wrong = Buffer.from(m);
    wrong[0] ^= 1;
    eq(encode.decodeMember(wrong), null, "a wrong member discriminator → null");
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
    eq(keys.length, 14, "claim_marketing_v2 = 14 named accounts (v1's twelve + the gate + the member) — the hook's extras travel as remaining accounts");
    eq(roles(keys), "-w -- -w -- -w sw -w -w -- -- -- -- -- --", "claim slot roles: allocation w · market · claim w · mint · vault w · claimant sw · claimant_token w · row w · gold_program · token · ata · system · gate · member");
    check(keys[12]!.pubkey.equals(pda.gatePda(MINT)) && keys[13]!.pubkey.equals(pda.memberPda(MINT, CLAIMANT)), "claim slots 12/13 are ['mgate', allocation] and ['mmember', allocation, claimant] — read-only (the claim never writes the founder's list)");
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
    const [wantGate] = PublicKey.findProgramAddressSync([Buffer.from("mgate"), allocation.toBuffer()], LAUNCHPAD_ID);
    check(pda.gatePda(MINT).equals(wantGate), "gatePda = ['mgate', allocation] under the launchpad id");
    const [wantMember] = PublicKey.findProgramAddressSync([Buffer.from("mmember"), allocation.toBuffer(), CLAIMANT.toBuffer()], LAUNCHPAD_ID);
    check(pda.memberPda(MINT, CLAIMANT).equals(wantMember), "memberPda = ['mmember', allocation, wallet] under the launchpad id");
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
        claim_marketing_v2: encode.ixClaim({ mint: MINT, claimant: CLAIMANT, points: 1n, proof: [] }).keys,
        claim_marketing: programs.buildClaimMarketingInstructionRetiredV1({ mint: MINT, claimant: CLAIMANT, points: 1n, proof: [] }).keys,
        set_marketing_mode: encode.ixSetMarketingMode({ founder: FOUNDER_PK, mint: MINT, expectedVersion: 0, mode: "WHITELIST" }).keys,
        set_marketing_member: encode.ixSetMarketingMember({ founder: FOUNDER_PK, mint: MINT, wallet: CLAIMANT, status: "APPROVED" }).keys,
        publish_curated_snapshot: encode.ixPublishCuratedSnapshot({ founder: FOUNDER_PK, mint: MINT, root: new Uint8Array(32).fill(1), participantCount: 1, expectedTotalClaimed: 0n }).keys,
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
      eq(idlFields(lpIdl, "MarketingGate"), Object.keys(encode.GATE_OFFSETS).map(snake), "IDL `MarketingGate` field order == GATE_OFFSETS");
      eq(idlFields(lpIdl, "MarketingMember"), Object.keys(encode.MEMBER_OFFSETS).map(snake), "IDL `MarketingMember` field order == MEMBER_OFFSETS");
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

  /* ── 6d. Pre-launch marketing (founder, 2026-10-17): the browser's tree, the
   *      curated plan, and the packet ─────────────────────────────────── */
  console.log("\n── 6d. Pre-launch marketing: the snapshot tree vector, the curated publish plan, the 1,232-byte packet ──");
  // Wrapped like §6: a section that cannot run is a FAIL line, never a crash.
  try {
    const st = await import("../src/lib/marketing/snapshotTree");
    const curated = await import("../src/lib/marketing/client/curated");
    const claimClient = await import("../src/lib/marketing/client/claim");
    const { ComputeBudgetProgram, Keypair, SystemProgram: SysProg, Transaction } = await import("@solana/web3.js");
    const spl = await import("@solana/spl-token");

    // ── THE FIXED VECTOR (§3.4): wallets [1;32], [2;32], [3;32], points
    // 100 / 200 / 300 → da7b734a… — pinned in the Rust host tests
    // (marketing/mod.rs `the_snapshot_tree_vector_is_pinned`, with each leaf),
    // reproduced here by the browser's Web Crypto builder AND the server's
    // node:crypto builder. Three implementations, one root.
    const RUST_LEAVES = [
      "3704030f95718ebf350aa5d54e466fa2134818d26c4267f65d70d1a7421cbcb7",
      "9e091d64e946a11b24ba07fc41cf12c8a66894a45598b74679c931f44cdf2478",
      "ca08e03b71dc8792c1a5848bb06ddc7f3b0d8775ba95af7e52267df4137074c3",
    ];
    const vec = [
      { wallet: pk(1), points: 100n },
      { wallet: pk(2), points: 200n },
      { wallet: pk(3), points: 300n },
    ];
    const t = await st.buildSnapshotTree(vec);
    eq(st.snapshotHex(t.root), FIXTURE_ROOT_HEX, "snapshotTree.ts (Web Crypto, the browser's curated publish) reproduces the fixed vector's root");
    eq(t.leaves.map((l) => st.snapshotHex(l.hash)), RUST_LEAVES, "…and each leaf byte-for-byte as the Rust host test pins it");
    eq(fixture.map((l) => hex(l.hash)), RUST_LEAVES, "…and the server's merkle.ts hashes the same three leaves");
    const lpMod = readFileSync(join(ROOT, "programs/sigma-launchpad/src/marketing/mod.rs"), "utf8");
    check(lpMod.includes(`"${FIXTURE_ROOT_HEX}"`) && RUST_LEAVES.every((h) => lpMod.includes(`"${h}"`)), "programs/sigma-launchpad/src/marketing/mod.rs pins the same root and the same three leaves");
    eq(t.depth, 2, "…three leaves: depth 2 (the odd leaf promoted)");
    for (const l of vec) {
      const proof = t.proofFor(l.wallet)!;
      check(await st.verifySnapshotProof(await st.snapshotLeaf(l.wallet, l.points), proof, t.root), `…the browser's proof for ${l.points} verifies`);
      eq(proof.map(hex), tree.proofFor(tree.indexOf(new PublicKey(l.wallet).toBytes())).map(hex), `…and equals merkle.ts's proof for the same leaf`);
    }
    eq(t.proofFor(pk(9)), null, "…a wallet not in the tree has no proof");
    eq(st.snapshotHex((await st.buildSnapshotTree([vec[2]!, vec[0]!, vec[1]!])).root), FIXTURE_ROOT_HEX, "…the root is independent of input order (sorted by wallet bytes, merkle.ts's rule)");
    await throws(() => st.buildSnapshotTree([]), "…an empty set throws (the zero root is the program's 'no snapshot')", /at least one leaf/);
    await throws(() => st.buildSnapshotTree([vec[0]!, { wallet: pk(1), points: 5n }]), "…a duplicate wallet throws", /duplicate wallet/);
    check(!("whitelistLeaf" in st), "snapshotTree.ts exports no `whitelistLeaf` — that name is the presale whitelist's untagged leaf (merkleWhitelist.ts)");
    {
      // A random 37-leaf set: the two builders agree on the root and every proof.
      const many = Array.from({ length: 37 }, (_, i) => ({ wallet: new PublicKey(createHash("sha256").update(`w${i}`).digest()).toBase58(), points: BigInt(1 + i * 7919) }));
      const a = await st.buildSnapshotTree(many);
      const b = merkle.buildTree(many.map((m) => merkle.leafSolana(m.wallet, m.points)));
      eq(st.snapshotHex(a.root), hex(b.root), "a 37-leaf set: snapshotTree.ts and merkle.ts build the same root");
      check(many.every((m) => a.proofFor(m.wallet)!.map(hex).join() === b.proofFor(b.indexOf(new PublicKey(m.wallet).toBytes())).map(hex).join()), "…and the same proof for every leaf");
    }
    {
      // THE DEPTH THE SERVER PUBLISHES: 2,048 leaves is depth 11; one more is 12.
      eq([constants.MAX_SNAPSHOT_PROOF_DEPTH, constants.MAX_SNAPSHOT_LEAVES], [11, 2048], "MAX_SNAPSHOT_PROOF_DEPTH 11 ⇔ MAX_SNAPSHOT_LEAVES 2,048 (§3.3 'Size')");
      const leaves = Array.from({ length: constants.MAX_SNAPSHOT_LEAVES + 1 }, (_, i) => ({ wallet: new PublicKey(createHash("sha256").update(`d${i}`).digest()).toBase58(), points: 1n }));
      eq((await st.buildSnapshotTree(leaves.slice(0, constants.MAX_SNAPSHOT_LEAVES))).depth, 11, "a 2,048-leaf tree has depth 11 — the deepest proof a claim carries");
      eq((await st.buildSnapshotTree(leaves)).depth, 12, "…2,049 leaves would be depth 12, which is why the server caps the snapshot at 2,048");
    }

    // ── THE CURATED PUBLISH PLAN (§3.3 'Curated encoding'): slices in bps of
    // SUPPLY; Σ ≤ allocation_bps; never below what a wallet already claimed;
    // Σ max(slice, claimed) ≤ allocation_bps (claims are sunk).
    const FOUNDER = pk(0x55);
    const view = { founder: FOUNDER, allocationBps: 1000, reserved: 100_000_000_000_000n, curated: true, settled: false, claimEnd: 4_000_000_000n, totalClaimed: 0n };
    const slices = [{ wallet: pk(1), points: 600 }, { wallet: pk(2), points: 250 }, { wallet: pk(3), points: 100 }];
    const okPlan = await curated.planCuratedPublish({ allocation: view, signer: FOUNDER, slices, claimed: new Map(), nowSec: 1_900_000_000 });
    check(okPlan.ok && hex(okPlan.root) === hex((await st.buildSnapshotTree(slices.map((x) => ({ wallet: x.wallet, points: BigInt(x.points) })))).root) && okPlan.participantCount === 3 && okPlan.totalBps === 950 && okPlan.expectedTotalClaimed === 0n,
      "planCuratedPublish: three slices (6% / 2.5% / 1% of supply) → the snapshotTree root, participant_count 3, 9.5% assigned (the rest burns at settle), expected_total_claimed 0");
    const refused = async (label: string, args: Partial<Parameters<typeof curated.planCuratedPublish>[0]>, code: string) => {
      const r = await curated.planCuratedPublish({ allocation: view, signer: FOUNDER, slices, claimed: new Map(), nowSec: 1_900_000_000, ...args });
      check(!r.ok && r.code === code, `planCuratedPublish refuses ${label} (${code}) before the prompt`, r.ok ? "planned" : `${r.code}: ${r.message}`);
    };
    await refused("a farmed allocation", { allocation: { ...view, curated: false } }, "NOT_CURATED");
    await refused("a signer that is not the founder", { signer: pk(0x56) }, "NOT_FOUNDER");
    await refused("a settled allocation", { allocation: { ...view, settled: true } }, "SETTLED");
    await refused("a closed window", { nowSec: 4_000_000_000 }, "WINDOW_CLOSED");
    await refused("no slice", { slices: [] }, "MARKETING_SLICES");
    await refused("a wallet twice", { slices: [...slices, { wallet: pk(1), points: 1 }] }, "MARKETING_SLICES");
    await refused("the founder's own wallet", { slices: [...slices, { wallet: FOUNDER, points: 10 }] }, "MARKETING_SLICES");
    await refused("Σ above the allocation", { slices: [...slices, { wallet: pk(4), points: 51 }] }, "MARKETING_SLICES");
    await refused("a zero or fractional slice", { slices: [{ wallet: pk(1), points: 0.5 }] }, "MARKETING_SLICES");
    // k2 claimed its 2.5% (2.5e13 base units): a cut to 2% strands it; giving
    // 1% to a new wallet while k2 keeps 2.5% overflows once 6% + 2.5% + 1% +
    // the new 1% exceeds 10%… and a removed claimant's share stays sunk.
    const claimed = new Map([[pk(2), 25_000_000_000_000n]]);
    const viewClaimed = { ...view, totalClaimed: 25_000_000_000_000n };
    await refused("a slice cut below what its wallet already claimed", { allocation: viewClaimed, slices: [slices[0]!, { wallet: pk(2), points: 200 }, slices[2]!], claimed }, "SLICE_BELOW_CLAIMED");
    await refused("removing a claimant and re-assigning its share", { allocation: viewClaimed, slices: [slices[0]!, slices[2]!, { wallet: pk(4), points: 300 }], claimed }, "SLICES_EXCEED");
    // THE COMPARE-AND-SWAP (review fix, 2026-10-17; publish_curated_snapshot's
    // expected_total_claimed, MarketingCuratedClaimsMoved 6102). The plan
    // carries the total_claimed it was checked against, and refuses to plan
    // when the claims it read do not add up to it — in either direction: a
    // claim seen in the scan but not the allocation read (it landed between
    // them), or one the allocation counts that a lagging scan missed (the CAS
    // would otherwise vouch for a plan built without it).
    {
      const p = await curated.planCuratedPublish({ allocation: viewClaimed, signer: FOUNDER, slices, claimed, nowSec: 1_900_000_000 });
      check(p.ok && p.expectedTotalClaimed === 25_000_000_000_000n, "planCuratedPublish carries the total_claimed it read (2.5e13) as expectedTotalClaimed — the figure the publish sends", p.ok ? String(p.expectedTotalClaimed) : `${p.code}: ${p.message}`);
    }
    await refused("claims that add up to more than the allocation read (a claim landed between the reads)", { allocation: view, claimed }, "CLAIMS_INCONSISTENT");
    await refused("an allocation read that counts a claim the scan missed (a lagging claims node)", { allocation: { ...view, totalClaimed: 25_000_000_000_001n }, claimed }, "CLAIMS_INCONSISTENT");
    eq(curated.sumClaimed(new Map([[pk(1), 3n], [pk(2), 4n]])), 7n, "sumClaimed adds every claim — what total_claimed must equal in one pass");
    eq(curated.CURATED_CLAIMS_MOVED_MESSAGE, "A claim landed while you were publishing — review the slices and publish again.", "the 6102 refusal's sentence (useSigma re-plans and raises CURATED_CLAIMS_MOVED with it)");
    {
      const dtx = readFileSync(join(ROOT, "src/lib/solana/describeTxError.ts"), "utf8");
      check(dtx.includes(`6102: ["MarketingCuratedClaimsMoved", "${curated.CURATED_CLAIMS_MOVED_MESSAGE}"]`), "describeTxError's 6102 row is MarketingCuratedClaimsMoved with the same sentence");
      const us = readFileSync(join(ROOT, "src/lib/solana/useSigma.ts"), "utf8");
      check(/expectedTotalClaimed:\s*plan\.expectedTotalClaimed/.test(us), "useSigma.publishCuratedSnapshot sends the PLAN's expectedTotalClaimed — never a figure fetched at send time (that would compare the chain with itself)");
      check(/pe\.code !== 6102/.test(us) && /code: "CURATED_CLAIMS_MOVED"/.test(us), "…and on 6102 it re-plans and raises CURATED_CLAIMS_MOVED for the founder to review");
    }
    // ── THE AFTER-CREATE PUBLISH RUNS ONLY OVER A SET THE SERVER SAVED WHOLE
    // (review fix, 2026-10-17). The composer's slices are signed only on
    // `registered: true` with NO reason; every other verdict skips the publish
    // (nothing signed) and sends the founder to the slices Sigma kept —
    // publishing the raw list over a pruned set would pay a creator's second
    // wallet on chain (the program refuses only allocation.founder) and leave
    // the kept slices without rows (CURATED_ROOT_MISMATCH → NO_SNAPSHOT).
    {
      const skip = curated.curatedPublishSkip;
      eq(skip({ registered: true }), null, "curatedPublishSkip: registered with no reason → the publish runs (every slice was saved)");
      const pruned = skip({ registered: true, reason: "FOUNDER_CANNOT_PARTICIPATE" });
      check(pruned?.code === "CURATED_SLICES_NOT_ALL_SAVED" && /publish the slices shown on your dashboard/.test(pruned.error), "…registered but a slice dropped (FOUNDER_CANNOT_PARTICIPATE) → skipped, sent to the dashboard's kept slices", JSON.stringify(pruned));
      for (const reason of ["TICKER_TAKEN", "NOT_MIGRATED", "WRITE_FAILED"]) {
        const r = skip({ registered: false, reason });
        check(r?.code === "CURATED_NOT_REGISTERED" && r.error.includes(reason), `…registration refused (${reason}) → skipped: no campaign, no rows to serve a proof from`, JSON.stringify(r));
      }
      const unknown = skip(null);
      check(unknown?.code === "CURATED_REGISTRATION_UNKNOWN" && /publish the slices shown on your dashboard/.test(unknown.error), "…no verdict (the metadata write never answered) → skipped, sent to the dashboard", JSON.stringify(unknown));
      const pipeSrc = readFileSync(join(ROOT, "src/lib/solana/launchPipeline.ts"), "utf8");
      const step5 = pipeSrc.slice(pipeSrc.indexOf("// ── Step 5: Founder-curated"));
      check(
        /const curatedSkip = marketing && marketing\.mode === "CURATED" \? curatedPublishSkip\(marketingRegistration\) : null;/.test(step5) &&
          step5.indexOf("curatedPublishSkip(marketingRegistration)") < step5.indexOf("sigma.publishCuratedSnapshot("),
        "the pipeline consults curatedPublishSkip with the metadata route's verdict BEFORE sigma.publishCuratedSnapshot — no curated publish without a whole save"
      );
      eq((step5.match(/sigma\.publishCuratedSnapshot\(/g) ?? []).length, 1, "…and that guarded call is the pipeline's only curated publish");
    }
    eq(curated.claimedSliceBps(25_000_000_000_000n, 1000, 100_000_000_000_000n), 250, "claimedSliceBps: 2.5e13 of a 10% bucket (1e14) is 250 bps of supply");
    eq(curated.claimedSliceBps(1n, 1000, 100_000_000_000_000n), 1, "…and rounds UP — one base unit claimed is a 1-bp floor");

    // ── THE PACKET (§3.3 'Size'). Every claim is a LEGACY transaction (no
    // lookup table) and must fit 1,232 bytes, at the deepest proof the server
    // publishes, with every account it carries — the fourteen named, the
    // composite hook's extras appended by the live path
    // (client/claim.ts buildClaimInstruction), and the two compute-budget
    // instructions the send adds. Serialised, not estimated.
    const PACKET = 1232;
    const sizeOf = (payer: InstanceType<typeof PublicKey>, ixs: InstanceType<typeof import("@solana/web3.js").TransactionInstruction>[]) => {
      // The wire size of the signed transaction: shortvec(signature count) +
      // 64 per signature + the message. Computed rather than `serialize()`d,
      // because web3.js refuses to serialise anything over the packet — and
      // the "one more would not fit" checks below need the over-size number.
      const tx = new Transaction({ feePayer: payer, recentBlockhash: Keypair.generate().publicKey.toBase58() });
      tx.add(...ixs);
      const message = tx.compileMessage();
      const sigs = message.header.numRequiredSignatures;
      return (sigs < 0x80 ? 1 : 2) + 64 * sigs + message.serialize().length;
    };
    const priceIx = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000_000 });
    {
      const mint = Keypair.generate().publicKey;
      const claimant = Keypair.generate().publicKey;
      const proof = Array.from({ length: constants.MAX_SNAPSHOT_PROOF_DEPTH }, (_, i) => new Uint8Array(32).fill(i + 1));
      const ix = claimClient.buildClaimInstruction({ mint, claimant, tokenProgram: TOKEN_2022_PROGRAM_ID, points: 1_000_000_000n, proof });
      const named = 14;
      eq(ix.keys.length - named, 6, "the live claim carries v2's 14 named accounts + the composite hook's 6 new metas (gold config, gold vault, two holder rows, the market's ph row, the validation list)");
      const bytes = sizeOf(claimant, [priceIx, ComputeBudgetProgram.setComputeUnitLimit({ units: constants.CLAIM_COMPUTE_UNITS }), ix]);
      check(bytes <= PACKET, `claim_marketing_v2 at proof depth ${constants.MAX_SNAPSHOT_PROOF_DEPTH} with all ${ix.keys.length} accounts and both compute-budget instructions serialises to ${bytes} bytes ≤ ${PACKET}`, `${bytes} > ${PACKET}: the deepest published leaf could not be claimed`);
      const deeper = claimClient.buildClaimInstruction({ mint, claimant, tokenProgram: TOKEN_2022_PROGRAM_ID, points: 1n, proof: [...proof, new Uint8Array(32).fill(99), new Uint8Array(32).fill(98)] });
      console.log(`        ····  (depth 13 would be ${sizeOf(claimant, [priceIx, ComputeBudgetProgram.setComputeUnitLimit({ units: constants.CLAIM_COMPUTE_UNITS }), deeper])} bytes — the margin the 2,048 cap keeps)`);
    }
    {
      // The founder's member writes: MEMBER_WRITES_PER_TX per transaction,
      // measured at the WORST case useSigma's send can produce — the priority
      // fee AND a sniper preset's tip transfer to a block-engine account.
      const mint = Keypair.generate().publicKey;
      const founder = Keypair.generate().publicKey;
      const tip = SysProg.transfer({ fromPubkey: founder, toPubkey: Keypair.generate().publicKey, lamports: 10_000 });
      const chunk = (n: number) => sizeOf(founder, [priceIx, tip, ...Array.from({ length: n }, () => programs.buildSetMarketingMemberInstruction({ founder, mint, wallet: Keypair.generate().publicKey, status: "APPROVED" }))]);
      const n = constants.MEMBER_WRITES_PER_TX;
      check(chunk(n) <= PACKET, `MEMBER_WRITES_PER_TX = ${n}: a chunk of ${n} set_marketing_member + the fee and tip instructions is ${chunk(n)} bytes ≤ ${PACKET}`);
      check(chunk(n + 1) > PACKET, `…and it is the MOST that fit: ${n + 1} would be ${chunk(n + 1)} bytes`, "raise MEMBER_WRITES_PER_TX — the founder signs more transactions than it must");
    }
    {
      // The curated create: create_launch_split_v2 is v1 + one byte, inside the
      // same hooked launch transaction (mint account, hook, mint init, create).
      const creator = Keypair.generate().publicKey;
      const mint = Keypair.generate().publicKey;
      const space = spl.getMintLen([spl.ExtensionType.TransferHook]);
      const create = programs.buildCreateLaunchSplitInstruction({ mint, creator, mode: 0, whitelistRoot: new Uint8Array(32), delaySeconds: 0, hourUtc: 9, teamWallet: Keypair.generate().publicKey, teamBps: 10, devBps: 20, holdersBps: 20, marketingBps: 2000, marketingWindowSeconds: 21 * 86_400, marketingMode: "CURATED" });
      const bytes = sizeOf(creator, [
        priceIx,
        ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
        SysProg.createAccount({ fromPubkey: creator, newAccountPubkey: mint, space, lamports: 1_000_000, programId: TOKEN_2022_PROGRAM_ID }),
        spl.createInitializeTransferHookInstruction(mint, PublicKey.default, pda.paperhandsProgramId(), TOKEN_2022_PROGRAM_ID),
        spl.createInitializeMint2Instruction(mint, 6, programs.deriveSigmaMarket(mint)[0], null, TOKEN_2022_PROGRAM_ID),
        create,
      ]);
      check(bytes <= PACKET, `the Founder-curated launch transaction (create_launch_split_v2 with a team wallet and a 20% allocation, both signers) is ${bytes} bytes ≤ ${PACKET}`);
    }
  } catch (e) {
    check(false, "§6d threw — the pre-launch builders, the tree or the plan moved out from under this section; re-pin it", String(e instanceof Error ? e.stack ?? e.message : e));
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
      // u8 admitted 2026-10-17: the pre-launch mode bytes and member statuses are u8.
      const m = src ? new RegExp(`pub const ${name}: (?:u8|u16|u32|u64|i64)\\s*=\\s*([0-9_\\s*+]+);`).exec(src) : null;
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
      // Pre-launch marketing's on-chain bytes (2026-10-17): the mode the create
      // takes, the curated cap, the gate's modes and the member statuses.
      ["sigma-launchpad", lpConst, "MARKETING_MODE_FARMED", ["MARKETING_MODE_FARMED"]],
      ["sigma-launchpad", lpConst, "MARKETING_MODE_CURATED", ["MARKETING_MODE_CURATED"]],
      ["sigma-launchpad", lpConst, "MARKETING_CURATED_WALLET_CAP_BPS", ["CURATED_WALLET_CAP_BPS", "MARKETING_CURATED_WALLET_CAP_BPS"]],
      ["sigma-launchpad", lpConst, "MARKETING_GATE_OPEN", ["GATE_MODE_OPEN"]],
      ["sigma-launchpad", lpConst, "MARKETING_GATE_WHITELIST", ["GATE_MODE_WHITELIST"]],
      ["sigma-launchpad", lpConst, "MARKETING_MEMBER_CLEARED", ["MEMBER_STATUS_CLEARED"]],
      ["sigma-launchpad", lpConst, "MARKETING_MEMBER_APPROVED", ["MEMBER_STATUS_APPROVED"]],
      ["sigma-launchpad", lpConst, "MARKETING_MEMBER_REMOVED", ["MEMBER_STATUS_REMOVED"]],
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
    check(n("MARKETING_CURATED_WALLET_CAP_BPS") === 10_000 && n("MARKETING_MODE_FARMED") === 0 && n("MARKETING_MODE_CURATED") === 1,
      "Founder-curated is marketing_mode 1 with the whole bucket as its cap (MARKETING_CURATED_WALLET_CAP_BPS 10,000) — a slice is paid in full; farmed is mode 0");
    check(n("MARKETING_GATE_OPEN") === 0 && n("MARKETING_GATE_WHITELIST") === 1 && n("MARKETING_MEMBER_CLEARED") === 0 && n("MARKETING_MEMBER_APPROVED") === 1 && n("MARKETING_MEMBER_REMOVED") === 2,
      "the gate is open 0 / whitelist 1 and a member cleared 0 / approved 1 / removed 2 — 0 is the ABSENT state in both, so a missing account and a zeroed one read alike");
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
    // A legacy ticker row (the pre-2026-10-17 shape): no hashtag, OPEN.
    hashtag: null as string | null,
    mode: "OPEN" as import("../src/lib/solana/launchSplit").MarketingMode,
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
        // The farmed shape at 500 bps (2026-10-17 fields): (5 × 5) wallets,
        // the 5 % cap, no publish yet.
        totalPoints: 0n,
        thresholdWallets: 25,
        walletCapBps: 500,
        curated: false,
        settled: false,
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

  // ── 9 (2026-10-17). Pre-launch marketing's planner, floor, cap and gates ──
  // docs/pre-launch-marketing-2026-10-17.md §3.5. planModeLeaves is what the
  // poll publishes AND what the board and the dashboard count, so its rules
  // are pinned here as data: the founder set out, REMOVED (by any of a user's
  // wallets) out in Open, only APPROVED paid in Whitelist (primary preferred),
  // then the 2,048-leaf cap; the publish floor never moves the root; intent
  // vs the chain's gate; the adoption rule's MODE_MISMATCH; the settle
  // keeper's clock; the grind pull's completeness.
  /** Distinct wallets past pk()'s 256 (a 4-byte index, then a fill). */
  const pkN = (n: number) => {
    const b = Buffer.alloc(32, 0x5a);
    b.writeUInt32BE(n, 0);
    return new PublicKey(b).toBase58();
  };
  {
    const A = pk(0x41), B = pk(0x42), C = pk(0x43), D = pk(0x44), P = pk(0x50), Q = pk(0x51), R = pk(0x52), S = pk(0x53);
    const scores = [
      { userId: "u1", points: "3" },
      { userId: "u2", points: "4" },
      { userId: "u3", points: "5" },
      { userId: "u4", points: "6" },
      { userId: "u5", points: "0.0001" },
      { userId: "u6", points: "2" },
    ];
    const wallets = new Map<string, string[]>([
      ["u1", [A]],
      ["u2", [B, C]], // primary B; C was REMOVED on chain
      ["u3", [D]], // D is one of the creator's wallets
      // u4: no wallet
      ["u5", [P]],
      ["u6", [Q, R]],
    ]);
    const open = poll.planModeLeaves({
      mode: "OPEN",
      scores,
      wallets,
      members: [
        { wallet: C, status: "REMOVED" },
        { wallet: Q, status: "CLEARED" },
      ],
      founderWallets: [D, FOUNDER],
      chain: "solana",
    });
    eq(
      open.leaves.map((l) => [l.wallet, l.points.toString()]).sort(),
      [[A, "3000"], [Q, "2000"]].sort(),
      "planModeLeaves OPEN: u1 at A and u6 at its primary Q (a CLEARED member is not removed); u2 is out though only its SECOND wallet is REMOVED — a changed primary cannot escape a prune"
    );
    eq(open.skipped, { noWallet: 1, zero: 1, removed: 1, notApproved: 0, founder: 1 }, "…u3 (a creator wallet) is the founder set's, u4 has no wallet, u5 rounds to 0");
    eq([open.eligible, open.cut], [2, 0], "…two payable wallets, nothing cut");

    const wl = poll.planModeLeaves({
      mode: "WHITELIST",
      scores: [
        { userId: "w1", points: "1" },
        { userId: "w2", points: "1" },
        { userId: "w3", points: "1" },
        { userId: "w4", points: "1" },
        { userId: "w5", points: "1" },
      ],
      wallets: new Map<string, string[]>([
        ["w1", [A, B]], // only the non-primary B is approved
        ["w2", [P, Q]], // both approved → the primary P
        ["w3", [R]], // not on the list
        ["w4", [S]], // REMOVED
        ["w5", [D, C]], // shares D with the founder set; C approved
      ]),
      members: [
        { wallet: B, status: "APPROVED" },
        { wallet: P, status: "APPROVED" },
        { wallet: Q, status: "APPROVED" },
        { wallet: S, status: "REMOVED" },
        { wallet: C, status: "APPROVED" },
      ],
      founderWallets: [D],
      chain: "solana",
    });
    eq(
      wl.leaves.map((l) => l.wallet).sort(),
      [B, P].sort(),
      "planModeLeaves WHITELIST: w1 paid at its APPROVED wallet B (not its unapproved primary), w2 at its primary P (both approved — primary preferred)"
    );
    eq(wl.skipped, { noWallet: 0, zero: 0, removed: 0, notApproved: 2, founder: 1 }, "…w3 (never listed) and w4 (REMOVED) are not approved; w5 shares a wallet with the founder set, so even its approved wallet is never paid");

    // The cap: the top MAX_SNAPSHOT_LEAVES by points, ties on the wallet string.
    eq(constants.MAX_SNAPSHOT_LEAVES, 2048, "MAX_SNAPSHOT_LEAVES is 2,048 (proof depth 11 — the deepest claim that fits 1,232 bytes, §6d)");
    const many = Array.from({ length: 2050 }, (_, i) => ({ userId: `c${i}`, points: i < 2 ? "1" : "9" }));
    const manyWallets = new Map(many.map((m, i) => [m.userId, [pkN(i)]] as const));
    const capped = poll.planModeLeaves({ mode: "OPEN", scores: many, wallets: manyWallets, members: [], founderWallets: [], chain: "solana" });
    eq([capped.leaves.length, capped.eligible, capped.cut], [2048, 2050, 2], "2,050 payable wallets → 2,048 published, 2 cut (the two lowest)");
    check(!capped.leaves.some((l) => l.wallet === pkN(0) || l.wallet === pkN(1)), "…the cut is the two 1-point wallets, not an arbitrary two");
    const tie = poll.capSnapshotLeaves(
      [
        { wallet: pk(3), userId: null, points: 5n },
        { wallet: pk(1), userId: null, points: 5n },
        { wallet: pk(2), userId: null, points: 5n },
      ],
      2
    );
    const tieOrder = [pk(1), pk(2), pk(3)].sort();
    eq([tie.leaves.map((l) => l.wallet), tie.cut], [tieOrder.slice(0, 2), 1], "capSnapshotLeaves: equal points break on the wallet string ascending — the same scores always cut the same wallet");

    // The floor: max(Σ leaves, on-chain total); the ROOT never moves.
    const fixture = [
      { wallet: pk(3), userId: "u3", points: 300n },
      { wallet: pk(1), userId: "u1", points: 100n },
      { wallet: pk(2), userId: "u2", points: 200n },
    ];
    const floored = poll.buildSnapshot(fixture, "solana", 900n);
    eq([floored.rootHex, floored.totalPoints.toString(), floored.leafPoints.toString()], [FIXTURE_ROOT_HEX, "900", "600"], "buildSnapshot floor 900 over Σ 600: total_points 900 (snapshot_monotonic), the fixture root unchanged");
    eq(poll.buildSnapshot(fixture, "solana", 100n).totalPoints.toString(), "600", "…a floor below Σ leaves is Σ");
    eq(poll.buildSnapshot(fixture, "solana").totalPoints.toString(), "600", "…and the default floor is 0n (every pre-floor caller unchanged)");

    // Intent vs enforced.
    eq(
      [poll.gateDrift("OPEN", null), poll.gateDrift("OPEN", { mode: "OPEN" }), poll.gateDrift("WHITELIST", { mode: "WHITELIST" })],
      [null, null, null],
      "gateDrift: Open with no gate (open, version 0) or an open gate, and Whitelist with a whitelist gate, agree"
    );
    eq(
      [poll.gateDrift("WHITELIST", null), poll.gateDrift("WHITELIST", { mode: "OPEN" }), poll.gateDrift("OPEN", { mode: "WHITELIST" }), poll.gateDrift("CURATED", { mode: "WHITELIST" })],
      ["GATE_NOT_ON_CHAIN", "GATE_NOT_ON_CHAIN", "GATE_MODE_DRIFT", null],
      "…intent Whitelist over an open chain is GATE_NOT_ON_CHAIN, intent Open over a whitelist gate GATE_MODE_DRIFT; curated has no gate"
    );

    // The adoption rule learns the mode.
    const m = poll.allocationMatchesRegistration;
    const farmed = { founder: FOUNDER, allocationBps: 500, thresholdWallets: 25, walletCapBps: 500 };
    const curatedShape = { founder: FOUNDER, allocationBps: 500, thresholdWallets: 0, walletCapBps: 10_000 };
    eq(m({ allocationBps: 500, mode: "OPEN" }, farmed, [FOUNDER], "solana"), { ok: true }, "OPEN registration over a farmed allocation (threshold (bps/100)×5, cap 500) → adopted");
    eq(m({ allocationBps: 500, mode: "WHITELIST" }, farmed, [FOUNDER], "solana"), { ok: true }, "…WHITELIST is the same farmed allocation");
    eq(m({ allocationBps: 500, mode: "CURATED" }, curatedShape, [FOUNDER], "solana"), { ok: true }, "CURATED registration over threshold 0, cap 10 000 → adopted");
    eq(m({ allocationBps: 500, mode: "CURATED" }, farmed, [FOUNDER], "solana"), { ok: false, reason: "MODE_MISMATCH" }, "CURATED registration over a farmed allocation → MODE_MISMATCH (not adopted)");
    eq(m({ allocationBps: 500, mode: "OPEN" }, curatedShape, [FOUNDER], "solana"), { ok: false, reason: "MODE_MISMATCH" }, "OPEN registration over a curated allocation → MODE_MISMATCH");

    // The settle keeper's clock (math.rs settle_allowed).
    const nowSecs = BigInt(Math.floor(now.getTime() / 1000));
    const al = (over: Partial<import("../src/lib/marketing/poll").AllocationView>) => ({
      claimEnd: nowSecs + 60n,
      thresholdMet: false,
      settled: false,
      swept: false,
      ...over,
    });
    eq(
      [
        poll.settleDue(al({}), now),
        poll.settleDue(al({ claimEnd: nowSecs }), now),
        poll.settleDue(al({ claimEnd: nowSecs, thresholdMet: true }), now),
        poll.settleDue(al({ claimEnd: nowSecs - BigInt(CLAIM_GRACE_SECS), thresholdMet: true }), now),
        poll.settleDue(al({ claimEnd: nowSecs - 1n, settled: true, swept: true }), now),
      ],
      [false, true, false, true, false],
      "settleDue: not before claim_end; at claim_end when the threshold was never met; with it met only once the grace is over; never twice"
    );

    // The grind pull's completeness gate.
    const pullAt = new Date(Date.UTC(2026, 8, 30, poll.GRIND_PULL_UTC_HOUR));
    eq(poll.latestGrindPullStart(now).toISOString(), pullAt.toISOString(), `latestGrindPullStart at 23:00Z is the same day's ${poll.GRIND_PULL_UTC_HOUR}:00Z`);
    eq(poll.latestGrindPullStart(T("2026-10-01T03:30:00Z")).toISOString(), pullAt.toISOString(), "…and at 03:30Z the next UTC day it is still the previous day's pull");
    eq(
      [
        poll.grindPullComplete({ lastPulledAt: new Date(pullAt.getTime() + 1000), lastCursor: null }, now),
        poll.grindPullComplete({ lastPulledAt: new Date(pullAt.getTime() - 1000), lastCursor: null }, now),
        poll.grindPullComplete({ lastPulledAt: new Date(pullAt.getTime() + 1000), lastCursor: "next" }, now),
        poll.grindPullComplete({ lastPulledAt: null, lastCursor: null }, now),
        poll.grindPullComplete(null, now),
      ],
      [true, false, false, false, false],
      "grindPullComplete: only a tag the latest pull walked to the end (lastPulledAt ≥ its start, lastCursor null) — a stale pull, a page-capped one, a never-pulled tag and a missing row all wait"
    );
    const pollWindow = [23, 0, 1, 2, 3, 4];
    check(!pollWindow.includes(poll.GRIND_PULL_UTC_HOUR), `GRIND_PULL_UTC_HOUR (${poll.GRIND_PULL_UTC_HOUR}) is outside the poll's 23:00–04:00 UTC window`);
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
      // 2026-10-17: the farmed shape the adoption rule now checks (MODE_MISMATCH
      // otherwise), and the floor the publish carries (0 before any publish).
      totalPoints: 0n,
      thresholdWallets: constants.thresholdWalletsForBps(500),
      walletCapBps: constants.DEFAULT_WALLET_CAP_BPS,
      curated: false,
      settled: false,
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
      async resolveWalletLists(userIds, chain) {
        rec("resolveWalletLists", userIds, chain);
        return new Map([["user-b", [pk(9)]]]);
      },
      // ── 2026-10-17 seams (pre-launch marketing): a legacy ticker campaign
      // never asks for grind scores; the gate is absent (Open, version 0) and
      // nobody is on the list unless a case says so; no key, no settle. ──
      async loadGrindScores(tag) {
        rec("loadGrindScores", tag);
        return [];
      },
      async syncGrindHashtag(c) {
        rec("syncGrindHashtag", c.hashtag);
        return null;
      },
      async readGate(c) {
        rec("readGate", c.ticker);
        return null;
      },
      async readMembers(c) {
        rec("readMembers", c.ticker);
        return [];
      },
      async settle(c) {
        rec("settle", c.ticker);
        return null;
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
        // The real one bumps lastSnapshotVersion in the same transaction
        // (review [3]); the stub records the version it was asked to write.
        rec("writeSnapshot", campaignId, version, snapshot.rootHex, snapshot.totalPoints.toString(), snapshot.participantCount);
        return "snap-1";
      },
      async reconcileCurated(c, a) {
        rec("reconcileCurated", c.ticker, a.snapshotVersion);
        return { ok: false as const, code: "NOT_PUBLISHED" };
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
    eq(calls.resolveWalletLists, [[["user-b", "nobody"], "solana"]], "wallets resolved for CAT's scorers on solana (every wallet, payout order)");
    const expectedLeaf = merkle.leafSolana(pk(9), 5000n);
    eq(calls.writeSnapshot, [["c-cat", 3, hex(expectedLeaf.hash), "5000", 1]], "snapshot v3 (chain v2 + 1): one leaf (user-b, 5000 mp), root == leaf, 'nobody' had no wallet");
    // Review [3]: the bump rides writeSnapshot's transaction (pinned in §11),
    // never a separate update that can fail after the row landed.
    check(!calls.updateCampaign?.some((a) => (a[1] as { lastSnapshotVersion?: number }).lastSnapshotVersion !== undefined), "lastSnapshotVersion is never a separate updateCampaign — writeSnapshot(v3) carries the bump in one transaction");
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
      check(!calls.resolveWalletLists?.some((a) => (a[0] as string[]).length && a[1] === "OLD"), "no wallet resolution for it either");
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

    // ── 2026-10-17: pre-launch marketing in the run (§3.5) ──
    // A HASHTAG campaign scores from GrindScore, waits on the grind pull (not
    // the account recount), publishes only when intent and gate agree, pays
    // through planModeLeaves with the floor and the cap; a CURATED one is
    // never published by the server; a mode the allocation's shape does not
    // match is not adopted; the settle keeper burns what the program lets
    // burn.
    for (const k of Object.keys(calls)) delete calls[k];
    {
      const pulled = { lastPulledAt: new Date(poll.latestGrindPullStart(now).getTime() + 60_000), lastCursor: null as string | null };
      const HASH = camp("c-hash", "HSH", "2026-09-01T00:00:00Z", { hashtag: "hashcoin", mode: "OPEN", mint: pk(0x7a) });
      const ALICE = pk(0x61), BOB = pk(0x62), CAROL = pk(0x63);
      const hashIo = (over: Partial<typeof io> = {}): typeof io => ({
        ...io,
        // Three unread accounts and no ticker campaign: the recount says 3,
        // and that must NOT defer a hashtag campaign.
        loadAccounts: loadFrom(() => [acct("a", "broken"), acct("b", "poster"), acct("c", "unreadable")]),
        async loadCampaigns() {
          return [HASH];
        },
        async readAllocation(c) {
          rec("readAllocation", c.ticker);
          return { address: "HashPda", allocation: { ...V2_ALLOC } };
        },
        async syncGrindHashtag(c, clock) {
          rec("syncGrindHashtag", c.hashtag, clock.activeUntil.toISOString());
          return pulled;
        },
        async loadGrindScores(tag) {
          rec("loadGrindScores", tag);
          return [
            { userId: "alice", points: "100.5" },
            { userId: "bob", points: "50" },
            { userId: "carol", points: "7" },
          ];
        },
        async loadScores(id) {
          rec("loadScores", id);
          return [];
        },
        async resolveWalletLists(userIds, chain) {
          rec("resolveWalletLists", userIds, chain);
          return new Map([
            ["alice", [ALICE]],
            ["bob", [BOB]],
            ["carol", [CAROL]],
          ]);
        },
        async readMembers(c) {
          rec("readMembers", c.ticker);
          return [{ wallet: BOB, status: "REMOVED" as const }];
        },
        ...over,
      });
      const before = log.length;
      table = [acct("a", "broken"), acct("b", "poster"), acct("c", "unreadable")]; // all unread since the start
      const h1 = await poll.runMarketingPoll({ now, force: true, io: hashIo(), deadline: new Date(0) });
      if ("skipped" in h1) return;
      check(!calls.fetchPosts, "hashtag-only day: no timeline is fetched (nothing is scored by ticker)");
      check(log.slice(before).some((l) => l.includes("no active campaigns scored by ticker")), "…and the log says no campaign is scored by ticker");
      eq([h1.accountsRemaining, h1.snapshotsDeferred], [3, 0], "three accounts unread, yet nothing deferred — the account recount binds ticker campaigns only");
      eq(calls.syncGrindHashtag, [["hashcoin", new Date(Number(V2_ALLOC.claimEnd) * 1000).toISOString()]], "the GrindHashtag is synced to the allocation's claim_end");
      eq(calls.loadGrindScores, [["hashcoin"]], "scores come from GrindScore for the tag…");
      check(!calls.loadScores, "…never from XEngagementScore");
      const alice = merkle.leafSolana(ALICE, 100_500n);
      const carol = merkle.leafSolana(CAROL, 7_000n);
      const hashRoot = hex(merkle.buildTree([alice, carol]).root);
      eq(calls.writeSnapshot, [["c-hash", 1, hashRoot, "107500", 2]], "the snapshot pays alice and carol; bob is REMOVED on chain and gets no leaf");

      // The floor: the chain already published a larger total.
      for (const k of Object.keys(calls)) delete calls[k];
      const h2 = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async readAllocation(c) {
            rec("readAllocation", c.ticker);
            return { address: "HashPda", allocation: { ...V2_ALLOC, snapshotVersion: 1, snapshotRoot: "11".repeat(32), totalPoints: 150_500n, thresholdMet: true, participantCount: 3 } };
          },
        }),
      });
      if ("skipped" in h2) return;
      eq(calls.writeSnapshot?.[0]?.slice(3), ["150500", 2], "after a prune the publish keeps the on-chain total_points (150 500 > Σ 107 500) — the pruned share burns, it is not redistributed");

      // The grind pull has not finished the tag → deferred, by name.
      for (const k of Object.keys(calls)) delete calls[k];
      const h3 = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async syncGrindHashtag(c) {
            rec("syncGrindHashtag", c.hashtag);
            return { lastPulledAt: pulled.lastPulledAt, lastCursor: "more" };
          },
        }),
      });
      if ("skipped" in h3) return;
      eq(h3.deferrals, [{ campaign: "#hashcoin ($HSH)", reason: "GRIND_PULL_INCOMPLETE" }], "a page-capped pull defers the hashtag snapshot as GRIND_PULL_INCOMPLETE, named in the summary");
      check(!calls.loadGrindScores && !calls.writeSnapshot, "…and no score is read, nothing written");

      // Intent vs enforced.
      for (const k of Object.keys(calls)) delete calls[k];
      const h4 = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({ async loadCampaigns() { return [{ ...HASH, mode: "WHITELIST" as const }]; } }),
      });
      if ("skipped" in h4) return;
      eq(h4.deferrals, [{ campaign: "#hashcoin ($HSH)", reason: "GATE_NOT_ON_CHAIN" }], "intent WHITELIST with no gate on chain → deferred GATE_NOT_ON_CHAIN (Open leaves would pay wallets the founder meant to exclude)");
      check(!calls.writeSnapshot && !calls.publish, "…nothing written or published");
      for (const k of Object.keys(calls)) delete calls[k];
      const h5 = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async readGate(c) {
            rec("readGate", c.ticker);
            return { mode: "WHITELIST" as const, version: 1, approvedCount: 1 };
          },
        }),
      });
      if ("skipped" in h5) return;
      eq(h5.deferrals, [{ campaign: "#hashcoin ($HSH)", reason: "GATE_MODE_DRIFT" }], "intent OPEN with a whitelist gate on chain → deferred GATE_MODE_DRIFT");
      // …and agreeing: Whitelist intent, whitelist gate, only approved wallets.
      for (const k of Object.keys(calls)) delete calls[k];
      await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async loadCampaigns() { return [{ ...HASH, mode: "WHITELIST" as const }]; },
          async readGate() { return { mode: "WHITELIST" as const, version: 1, approvedCount: 1 }; },
          async readMembers() { return [{ wallet: CAROL, status: "APPROVED" as const }]; },
        }),
      });
      eq(calls.writeSnapshot?.[0]?.slice(2), [hex(carol.hash), "7000", 1], "Whitelist agreed on chain: only carol (APPROVED) is a leaf");

      // The founder set never earns a leaf.
      for (const k of Object.keys(calls)) delete calls[k];
      await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async readMembers() { return []; },
          async resolveAllWalletsForUser(userId, chain) {
            rec("resolveAllWalletsForUser", userId, chain);
            return userId === "creator" ? [ALICE, FOUNDER] : [];
          },
        }),
      });
      check(
        calls.writeSnapshot?.[0]?.[2] === hex(merkle.buildTree([merkle.leafSolana(BOB, 50_000n), carol]).root),
        "a scorer whose wallet is one of the creator's (alice here) is the founder set's — no leaf, and not in participant_count"
      );

      // The 2,048-leaf cap, in the run: logged and counted.
      for (const k of Object.keys(calls)) delete calls[k];
      const big = Array.from({ length: 2050 }, (_, i) => ({ userId: `g${i}`, points: String(10_000 - i) }));
      const bLog = log.length;
      const h6 = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async loadGrindScores() { return big; },
          async resolveWalletLists(userIds) { return new Map(userIds.map((u) => [u, [pkN(Number(u.slice(1)))]] as const)); },
          async readMembers() { return []; },
        }),
      });
      if ("skipped" in h6) return;
      eq([calls.writeSnapshot?.[0]?.[4], h6.leavesCut], [2048, 2], "2,050 earners: the snapshot carries 2,048 leaves and the summary counts 2 cut");
      check(log.slice(bLog).some((l) => l.includes("2050 wallets earned a leaf") && l.includes("2 cut by the 2048-leaf limit")), "…and the log names the cut");

      // Founder-curated: never published by the server; a mode the shape
      // does not match is not adopted.
      const CUR = camp("c-cur", "CUR", "2026-09-01T00:00:00Z", { mode: "CURATED", mint: pk(0x7b) });
      const curatedAlloc = { ...V2_ALLOC, thresholdWallets: 0, walletCapBps: 10_000, curated: true };
      for (const k of Object.keys(calls)) delete calls[k];
      const cLog = log.length;
      await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async loadCampaigns() { return [CUR]; },
          async readAllocation() { return { address: "CurPda", allocation: curatedAlloc }; },
        }),
      });
      check(!calls.writeSnapshot && !calls.publish && !calls.readGate, "a founder-curated campaign is never built or published by the server (6100 refuses the authority)");
      check(log.slice(cLog).some((l) => l.includes("founder-curated — the founder publishes its slices")), "…and the log says the founder publishes");
      check(calls.updateCampaign?.some((a) => a[0] === "c-cur" && (a[1] as { status?: string }).status === "FUNDED"), "…but it is discovered (its clocks are what the dashboard's window reads)");
      // Review [6]: the founder's own publish is recorded by its browser's
      // request, which can lag the chain or never arrive — every run records
      // it from the chain (preLaunchServer's reconcileCurated, the GET's rule).
      eq(calls.reconcileCurated, [["CUR", 0]], "…and every run reconciles its curated record from the chain (nothing published yet here, so nothing written)");
      for (const k of Object.keys(calls)) delete calls[k];
      const publishedCur = { ...curatedAlloc, snapshotVersion: 1, snapshotRoot: "22".repeat(32), totalPoints: 500n, thresholdMet: true, participantCount: 2 };
      const cr = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async loadCampaigns() { return [CUR]; },
          async readAllocation() { return { address: "CurPda", allocation: publishedCur }; },
          async reconcileCurated(c, a) {
            rec("reconcileCurated", c.ticker, a.snapshotVersion);
            return { ok: true as const, recorded: true, version: a.snapshotVersion };
          },
        }),
      });
      if ("skipped" in cr) return;
      eq([calls.reconcileCurated, cr.curatedRecorded], [[["CUR", 1]], 1], "a curated publish whose record request never landed (the browser's RPC was ahead, the tab closed) is recorded by the next run — its recipients' proofs exist");
      eq(calls.latestSnapshotForRoot?.[0]?.[1], "22".repeat(32), "…then the publish reconcile looks the chain's root up, to fill a signature the record could not find");
      check(!calls.writeSnapshot && !calls.publish, "…and still nothing is built or published by the server");
      for (const k of Object.keys(calls)) delete calls[k];
      const cr2 = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async loadCampaigns() { return [CUR]; },
          async readAllocation() { return { address: "CurPda", allocation: publishedCur }; },
          async reconcileCurated() { throw new Error("pooler blip"); },
        }),
      });
      if ("skipped" in cr2) return;
      check(cr2.errors.some((e) => e.includes("curated record failed") && e.includes("pooler blip") && e.includes("retried next run")) && cr2.curatedRecorded === 0, "a failed curated record is this run's error, not a crash — the next run retries it");
      for (const k of Object.keys(calls)) delete calls[k];
      const mm = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async loadCampaigns() { return [CUR]; },
          async readAllocation() { return { address: "CurPda", allocation: { ...V2_ALLOC } }; },
        }),
      });
      if ("skipped" in mm) return;
      check(mm.errors.some((e) => e.includes("MODE_MISMATCH") && e.includes("not adopted")), "a CURATED registration over a farmed allocation → MODE_MISMATCH, not adopted");
      check(!calls.updateCampaign, "…no discovery write");

      // The settle keeper.
      const unmet = { ...V2_ALLOC, claimEnd: nowS - 10n, thresholdMet: false };
      for (const k of Object.keys(calls)) delete calls[k];
      const st = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({
          async readAllocation() { return { address: "HashPda", allocation: unmet }; },
          async settle(c) {
            rec("settle", c.ticker);
            return "SETTLESIG";
          },
        }),
      });
      if ("skipped" in st) return;
      eq([calls.settle, st.settlesSent], [[["HSH"]], 1], "threshold unmet at claim_end → the keeper sends settle_marketing (the allocation burns, supply back to one billion)");
      check(calls.updateCampaign?.some((a) => a[0] === "c-hash" && (a[1] as { status?: string }).status === "CLOSED"), "…and the campaign is closed after the confirmed settle");
      for (const k of Object.keys(calls)) delete calls[k];
      const sLog = log.length;
      const st2 = await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({ async readAllocation() { return { address: "HashPda", allocation: { ...V2_ALLOC, claimEnd: nowS - BigInt(CLAIM_GRACE_SECS), thresholdMet: true } }; } }),
      });
      if ("skipped" in st2) return;
      eq(calls.settle, [["HSH"]], "met threshold, grace over → the keeper settles too");
      check(!calls.updateCampaign?.some((a) => (a[1] as { status?: string }).status === "CLOSED"), "…no key configured (null) → NOT closed: the next run tries again — closing would leave a vault nobody burns");
      check(log.slice(sLog).some((l) => l.includes("settle due but not sent") && l.includes("left open")), "…and the log says so");
      for (const k of Object.keys(calls)) delete calls[k];
      await poll.runMarketingPoll({
        now,
        force: true,
        deadline: new Date(0),
        io: hashIo({ async readAllocation() { return { address: "HashPda", allocation: { ...V2_ALLOC, claimEnd: nowS - 10n, thresholdMet: true } }; } }),
      });
      check(!calls.settle, "met threshold inside the grace → no settle (claims are still being paid)");

      // ── THE PULL PUBLISHES (review [2], 2026-10-17) ──
      // The grind pull runs ONCE a day at GRIND_PULL_UTC_HOUR — the 24 h
      // cadence is a founder decision (X_AUTHORIZATION_SPEC §5.3) — and right
      // after a MARKETING tag's board lands it runs the poll's own snapshot
      // step for that one campaign (runTagSnapshot → snapshotCampaign).
      // First, the step is the same step: a campaign found by its tag, the
      // completeness gate, the planner, the publish.
      for (const k of Object.keys(calls)) delete calls[k];
      const ts = await poll.runTagSnapshot("hashcoin", HASH.mint, { now, io: hashIo(), campaigns: [HASH] });
      eq([ts.campaign, ts.summary.snapshotsWritten, calls.loadGrindScores], ["#hashcoin ($HSH)", 1, [["hashcoin"]]], "runTagSnapshot runs THE poll's snapshot step for the campaign that owns the tag (GrindScore, planModeLeaves — one implementation)");
      eq(calls.writeSnapshot?.[0]?.[2], hashRoot, "…and builds exactly the root the 7 PM run builds (bob REMOVED, alice and carol paid)");
      const none = await poll.runTagSnapshot("presaletag", null, { now, io: hashIo(), campaigns: [HASH] });
      eq([none.campaign, none.summary.campaigns], [null, 0], "a tag no active campaign holds (a presale's, a closed one's) runs nothing");
      for (const k of Object.keys(calls)) delete calls[k];
      const tsInc = await poll.runTagSnapshot("hashcoin", HASH.mint, {
        now,
        campaigns: [HASH],
        io: hashIo({ async syncGrindHashtag() { return { lastPulledAt: pulled.lastPulledAt, lastCursor: "more" }; } }),
      });
      eq([tsInc.summary.deferrals, calls.writeSnapshot], [[{ campaign: "#hashcoin ($HSH)", reason: "GRIND_PULL_INCOMPLETE" }], undefined], "…and its completeness gate is the same gate: a page-capped board is deferred, never published");

      // Then the arithmetic, for registration times across a whole UTC day.
      // A window that opens at T closes at T + W. Its LAST-CHANCE pull is the
      // last scheduled start strictly before the close (lastGrindPullBefore).
      // The model: that run reaches the tag, walks it, lands its board and
      // publishes within PROCESS_MS of its start — the last-chance-first order
      // puts the tag behind only last-chance tags that close no later than it
      // does, and publishes it inline as soon as its board lands.
      const PROCESS_MS = 90_000;
      const DAY_MS = 86_400_000;
      const dayStart = Date.UTC(2026, 9, 1, 0, 0, 0);
      const pullStart = (t: number) => poll.latestGrindPullStart(new Date(t)).getTime();
      const windows = [86_400, 2 * 86_400, 7 * 86_400, 21 * 86_400];
      let opensBefore = 0;
      let inside = 0;
      for (let t = dayStart; t < dayStart + DAY_MS; t += 60_000) {
        for (const w of windows) {
          const L = poll.lastGrindPullBefore(new Date(t + w * 1000)).getTime();
          if (L >= t) opensBefore++;
          if (L < t + w * 1000) inside++;
        }
      }
      eq([opensBefore, inside], [1440 * windows.length, 1440 * windows.length], "for every minute of a day and every legal window (24 h, 2 d, 7 d, 21 d), the window holds its last-chance pull start, at or after it opened — so the tag is in that run's due list");
      {
        // THE ORDER (review [2]'s follow-up, 2026-10-17). A run at `now` walks
        // its LAST-CHANCE tags first — their window closes at or before the
        // next scheduled pull, so this run is the last that can publish them —
        // closing soonest first (a tie: never-pulled, then pulled longest ago);
        // then EVERY OTHER tag round-robin (never-pulled, then pulled longest
        // ago; closing soonest only breaks a tie). Pure closing-soonest starved
        // later-closing tags whenever a run could not reach every tag.
        const at = (iso: string) => T(iso);
        const runAt = at("2026-10-01T20:00:30Z");
        const tags = [
          { tag: "later-recent", activeUntil: at("2026-10-03T00:00:00Z"), lastPulledAt: at("2026-09-30T20:00:20Z") },
          { tag: "soon-pulled", activeUntil: at("2026-10-02T19:00:00Z"), lastPulledAt: at("2026-09-30T20:00:10Z") },
          { tag: "later-old", activeUntil: at("2026-10-09T00:00:00Z"), lastPulledAt: at("2026-09-28T20:00:10Z") },
          { tag: "edge", activeUntil: at("2026-10-02T20:00:00Z"), lastPulledAt: at("2026-09-30T20:00:05Z") },
          { tag: "soon-new", activeUntil: at("2026-10-02T19:00:00Z"), lastPulledAt: null },
          { tag: "later-new", activeUntil: at("2026-10-20T00:00:00Z"), lastPulledAt: null },
          { tag: "just-after", activeUntil: new Date(at("2026-10-02T20:00:00Z").getTime() + 1), lastPulledAt: at("2026-09-30T20:00:15Z") },
          { tag: "soonest", activeUntil: at("2026-10-02T00:00:00Z"), lastPulledAt: at("2026-09-30T20:00:01Z") },
          { tag: "later-tie", activeUntil: at("2026-10-05T00:00:00Z"), lastPulledAt: at("2026-09-28T20:00:10Z") },
        ];
        if (typeof poll.grindPullOrder === "function" && poll.grindPullOrder.length === 1 && typeof poll.isLastChancePull === "function") {
          eq(
            [...tags].sort(poll.grindPullOrder(runAt)).map((x) => x.tag),
            ["soonest", "soon-new", "soon-pulled", "edge", "later-new", "later-tie", "later-old", "just-after", "later-recent"],
            "grindPullOrder(now): last-chance tags first (closing at or before the next pull start; soonest, then never-pulled, then pulled longest ago), then the rest ROUND-ROBIN (never-pulled, then pulled longest ago; closing soonest breaks a tie)"
          );
          // The route's two SQL reads split on activeUntil ≤ nextGrindPullStart(now);
          // the comparator's class is isLastChancePull. They must be one rule.
          let splitDrift = 0;
          for (let n = Date.UTC(2026, 9, 1, 0, 0, 7); n < Date.UTC(2026, 9, 2); n += 37 * 60_000) {
            const nowD = new Date(n);
            for (let au = n + 60_000; au < n + 3 * DAY_MS; au += 13 * 60_000 + 1) {
              if (poll.isLastChancePull(new Date(au), nowD) !== au <= poll.nextGrindPullStart(nowD).getTime()) splitDrift++;
            }
          }
          eq(splitDrift, 0, "isLastChancePull ⇔ activeUntil ≤ nextGrindPullStart(now) — the route's SQL split is the comparator's class, for every run time of a day");

          // Starvation, modelled: 30 long-window tags plus a 24 h tag opening
          // every day, and a run that can walk only 10 tags. Round-robin
          // reaches every due tag at least every ⌈30/10⌉ = 3 runs, and every
          // last-chance tag on its last-chance run; the closing-soonest order
          // it replaced (modelled beside it) leaves the latest-closing tags
          // unwalked for the whole span.
          type StarveTag = { tag: string; activeFrom: number; activeUntil: Date; lastPulledAt: Date | null; walks: number[] };
          const starve = (order: (now: Date) => (a: StarveTag, b: StarveTag) => number) => {
            const pool: StarveTag[] = Array.from({ length: 30 }, (_, k) => ({
              tag: `long-${k}`,
              activeFrom: Date.UTC(2026, 9, 1, 9),
              activeUntil: new Date(Date.UTC(2026, 9, 15 + k, 9)),
              lastPulledAt: null,
              walks: [],
            }));
            for (let d = 0; d < 12; d++) {
              pool.push({ tag: `day-${d}`, activeFrom: Date.UTC(2026, 9, 1 + d, 21), activeUntil: new Date(Date.UTC(2026, 9, 2 + d, 21)), lastPulledAt: null, walks: [] });
            }
            let missedLastChance = 0;
            let worstWait = 0;
            for (let d = 0; d < 12; d++) {
              const run = Date.UTC(2026, 9, 1 + d, 20);
              const nowD = new Date(run);
              const due = pool.filter((t) => t.activeFrom <= run && t.activeUntil.getTime() > run).sort(order(nowD));
              const walked = new Set(due.slice(0, 10).map((t) => t.tag));
              for (const t of due) {
                if (walked.has(t.tag)) {
                  t.lastPulledAt = new Date(run + 60_000);
                  t.walks.push(d);
                } else if (poll.isLastChancePull(t.activeUntil, nowD)) {
                  missedLastChance++;
                }
              }
            }
            for (const t of pool.filter((p) => p.tag.startsWith("long-"))) {
              const marks = [-1, ...t.walks, 12];
              for (let k = 1; k < marks.length; k++) worstWait = Math.max(worstWait, marks[k]! - marks[k - 1]! - 1);
            }
            return { missedLastChance, worstWait };
          };
          // One slot a run goes to the day's last-chance tag, so the 30 long
          // tags share 9: a full turn is ⌈30 / 9⌉ = 4 runs — at most 3 waited.
          const rr = starve(poll.grindPullOrder);
          eq(rr, { missedLastChance: 0, worstWait: Math.ceil(30 / 9) - 1 }, "under load (up to 31 due tags, 10 walked a run): every last-chance tag is walked on its last-chance run, and no long-window tag waits more than one round-robin turn (3 runs) between walks");
          const soonest = starve(() => (a, b) => a.activeUntil.getTime() - b.activeUntil.getTime());
          check(soonest.worstWait >= 10, `…where closing-soonest for every tag (the order this replaced) left a later-closing tag unwalked for ${soonest.worstWait} of 12 runs`);
        } else {
          check(false, "grindPullOrder(now) / isLastChancePull / nextGrindPullStart are exported by poll.ts (last-chance first, then round-robin)");
        }
      }
      // The publish, through the real step, at the last-chance run + PROCESS_MS.
      let published = 0;
      const residual: number[] = [];
      const wrong: string[] = [];
      for (let t = dayStart; t < dayStart + DAY_MS; t += 30_000) {
        const closes = t + DAY_MS;
        const L = poll.lastGrindPullBefore(new Date(closes)).getTime();
        const runNow = new Date(L + PROCESS_MS);
        const alloc = { ...V2_ALLOC, launchAt: BigInt(t / 1000), claimEnd: BigInt(closes / 1000) };
        let wrote = 0;
        let sent = 0;
        const r = await poll.runTagSnapshot("hashcoin", HASH.mint, {
          now: runNow,
          campaigns: [HASH],
          io: hashIo({
            async readAllocation() { return { address: "HashPda", allocation: alloc }; },
            async syncGrindHashtag() { return { lastPulledAt: new Date(L + PROCESS_MS / 2), lastCursor: null }; },
            async writeSnapshot() { wrote++; return "snap"; },
            async publish() { sent++; return "PUBSIG"; },
            async markSnapshotPublished() {},
            log: () => undefined,
          }),
        });
        const slack = closes - L;
        const shouldPublish = slack > PROCESS_MS;
        const did = r.summary.snapshotsPublished === 1 && wrote === 1 && sent === 1;
        if (did) published++;
        else residual.push((t - pullStart(t) + DAY_MS) % DAY_MS);
        if (did !== shouldPublish) wrong.push(new Date(t).toISOString());
      }
      eq(wrong, [], "the snapshot step publishes exactly when the last-chance run gets there before claim_end — the step's own claim_end gate, nothing else, decides");
      // THE ONE GAP A DAILY CADENCE CANNOT CLOSE: a 24 h window that opens
      // within PROCESS_MS after a pull STARTS closes within PROCESS_MS after
      // the next one starts — its only pull is at its very end. Pinned so it
      // can never silently widen; closing it needs the founder (a longer
      // minimum window for Open / Whitelist, or a second pull — §5.3).
      check(
        residual.length === PROCESS_MS / 30_000 && residual.every((off) => off > 0 && off <= PROCESS_MS),
        `every 24 h window gets a pull-then-publish (${published} of ${published + residual.length} half-minute registration times) except those opening in the first ${PROCESS_MS / 1000} s after the ${poll.GRIND_PULL_UTC_HOUR}:00 UTC pull starts (${residual.length} of them) — the residual the 24 h cadence leaves`,
        `residual offsets (ms after the pull start): ${residual.slice(0, 8).join(", ")}`
      );
      {
        // 48 h and longer: every registration time gets a pull-then-publish
        // with at least a day of slack (their first pull is never their last).
        let longOk = 0;
        for (let t = dayStart; t < dayStart + DAY_MS; t += 60_000) {
          const firstPull = pullStart(t) < t ? pullStart(t) + DAY_MS : pullStart(t);
          if (t + 2 * DAY_MS - firstPull >= DAY_MS) longOk++;
        }
        eq(longOk, 1440, "a window of 48 h or more always has a pull with ≥ 24 h of slack before it closes — the gap is a 24 h window's only");
      }
      // ── HEAD, THEN TAIL: what "complete" means for a tag, and when it is
      // reachable (review [10]'s follow-up, 2026-10-17) ──
      // The withheld-stamp rule (a run that only resumed an old next_token
      // read none of the posts made since, so it was not stamped complete)
      // was right about the hole and wrong about the cure: a tag whose fresh
      // 3-day walk always hit the page cap (~670+ posts a day) alternated
      // capped / resumed and NEVER completed, and burned. Now every run reads
      // the head (since the previous stamp, minus the 1 h overlap), then the
      // carried intervals; the board is complete when nothing is left.
      // Modelled against a fake recent search: posts evenly spread at V a
      // day, newest first, 100 a page, end_time exclusive, nothing younger
      // than 30 s returned (X's default end_time), one pull a day at
      // GRIND_PULL_UTC_HOUR, the stamp 60 s after the run starts.
      if (typeof poll.planGrindWalk === "function" && typeof poll.settleGrindWalk === "function") {
        const PAGE = poll.GRIND_RECENT_PAGE_POSTS;
        const CAP = poll.GRIND_MAX_PAGES_PER_TAG;
        const LAG = 30_000;
        const BOARD = 60_000;
        const firstRun = Date.UTC(2026, 9, 1, poll.GRIND_PULL_UTC_HOUR);
        type Sim = { complete: boolean[]; lies: number; maxGaps: number; maxPages: number };
        const simulate = (perDay: number, o: { activeFrom?: number; days?: number; spike?: { from: number; to: number; posts: number } } = {}): Sim => {
          const activeFrom = o.activeFrom ?? Date.UTC(2026, 9, 1, 9);
          const end = firstRun + (o.days ?? 21) * DAY_MS;
          const times: number[] = [];
          for (let k = 0; ; k++) {
            const t = Math.floor(activeFrom + (k * DAY_MS) / perDay);
            if (t >= end) break;
            times.push(t);
          }
          if (o.spike) for (let k = 0; k < o.spike.posts; k++) times.push(Math.floor(o.spike.from + (k * (o.spike.to - o.spike.from)) / o.spike.posts));
          times.sort((x, y) => x - y);
          const seen = new Uint8Array(times.length);
          // First index with times[i] >= t.
          const lower = (t: number) => {
            let lo = 0;
            let hi = times.length;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (times[mid]! < t) lo = mid + 1;
              else hi = mid;
            }
            return lo;
          };
          const row = { activeFrom: new Date(activeFrom), lastPulledAt: null as Date | null, lastCursor: null as string | null };
          const out: Sim = { complete: [], lies: 0, maxGaps: 0, maxPages: 0 };
          for (let run = firstRun; run < end; run += DAY_MS) {
            const plan = poll.planGrindWalk(row, new Date(run));
            let budget = CAP;
            const outcomes = plan.segments.map((seg) => {
              const r = { pages: 0, finished: false, oldestRead: null as Date | null };
              if (budget <= 0) return r;
              const lo = lower(seg.start.getTime());
              let i = lower(Math.min(seg.end ? seg.end.getTime() : Infinity, run - LAG)) - 1;
              do {
                const stop = Math.max(lo - 1, i - PAGE);
                for (; i > stop; i--) {
                  seen[i] = 1;
                  r.oldestRead = new Date(times[i]!);
                }
                r.pages++;
                budget--;
              } while (i >= lo && budget > 0);
              r.finished = i < lo;
              return r;
            });
            const s = poll.settleGrindWalk(plan, outcomes);
            row.lastPulledAt = new Date(run + BOARD);
            row.lastCursor = s.lastCursor;
            const complete = poll.grindPullComplete(row, new Date(run + 2 * BOARD));
            out.complete.push(complete);
            out.maxGaps = Math.max(out.maxGaps, s.gaps.length);
            out.maxPages = Math.max(out.maxPages, CAP - budget);
            if (complete) {
              const due = lower(run - LAG);
              for (let k = lower(activeFrom); k < due; k++) {
                if (!seen[k]) {
                  out.lies++;
                  break;
                }
              }
            }
          }
          return out;
        };
        const ceiling = poll.GRIND_TAG_DAILY_CEILING;
        eq(ceiling, Math.floor((CAP * PAGE * 24) / 25), `the per-tag daily ceiling is ⌊${CAP} pages × ${PAGE} posts × 24 h / 25 h⌋ = ${ceiling} posts a day (a run must read the 24 h since the last one plus the 1 h overlap)`);
        // Every band the cap can carry converges — complete after EVERY run,
        // from the first, never with a post unread.
        const carried = [50, 300, 666, 700, 1000, 1300, 1500, 1800, ceiling];
        const conv = carried.map((v) => [v, simulate(v)] as const);
        const notEvery = conv.filter(([, r]) => !r.complete.every(Boolean)).map(([v, r]) => `${v}/day: ${r.complete.filter(Boolean).length} of ${r.complete.length}`);
        eq(notEvery, [], `every volume up to the ceiling is complete after every daily run over a 21-day window (${carried.join(", ")} posts/day) — the 700–1,300/day band the withheld-stamp rule never completed included`);
        eq(conv.map(([, r]) => r.lies), carried.map(() => 0), "…and a run is never called complete with a post before it unread (the board's claim is true)");
        eq(conv.filter(([, r]) => r.maxPages > CAP).length, 0, `…within ${CAP} pages per tag per run, head and tail together`);
        // Above the ceiling NO order of head and tail completes once a full
        // day is due — the head alone is bigger than a run — and it says so.
        const over = [ceiling + 30, 2500, 5000].map((v) => [v, simulate(v)] as const);
        eq(over.map(([v, r]) => [v, r.complete.slice(1).some(Boolean), r.lies]), over.map(([v]) => [v, false, 0]), `above the ceiling (${over.map(([v]) => v).join(", ")} posts/day) no run after the first completes — honestly incomplete (GRIND_PULL_INCOMPLETE), never a short pie; lifting it is the founder's read-budget call (§8)`);
        check(over.every(([, r]) => r.maxGaps <= poll.GRIND_MAX_GAPS), `…and the unread intervals it keeps stay bounded (≤ ${poll.GRIND_MAX_GAPS})`);
        // A spike above the ceiling for one day: the run it lands on is not
        // complete; the runs after it read the head and then the carried
        // tail, and the tag is complete again within days — and stays so.
        const spikeDay = firstRun + 5 * DAY_MS;
        const sp = simulate(600, { spike: { from: spikeDay - 20 * 3_600_000, to: spikeDay - 3_600_000, posts: 6000 } });
        const firstMiss = sp.complete.indexOf(false);
        const back = sp.complete.indexOf(true, firstMiss);
        check(
          firstMiss === 5 && back > firstMiss && back - firstMiss <= 6 && sp.complete.slice(back).every(Boolean) && sp.lies === 0,
          `a one-day spike of 6,000 posts on a 600/day tag: incomplete on the run it lands on, complete again ${back - firstMiss} run(s) later and every run after (the tail is read behind the head, inside the page budget)`,
          JSON.stringify(sp.complete)
        );
        // Review [2]'s starved first pull: a tag first walked six days into
        // its window reads its history in one run at 300/day — and, were it
        // capped, would finish behind the next head rather than never.
        const late = simulate(300, { activeFrom: firstRun - 6 * DAY_MS, days: 3 });
        eq([late.complete, late.lies], [[true, true, true], 0], "a tag first walked six days into its window (300/day) is complete from its first run");
        const lateHeavy = simulate(1500, { activeFrom: firstRun - 2 * DAY_MS, days: 8 });
        check(!lateHeavy.complete[0] && lateHeavy.complete.indexOf(true) > 0 && lateHeavy.complete.slice(lateHeavy.complete.indexOf(true)).every(Boolean) && lateHeavy.lies === 0, `…and one whose first walk is capped (two days of 1,500/day) completes ${lateHeavy.complete.indexOf(true)} run(s) later, the backlog read behind each head`, JSON.stringify(lateHeavy.complete));

        // The pieces, executed.
        const af = T("2026-10-01T00:00:00Z");
        const g = (a: string, b: string) => ({ start: T(a), end: T(b) });
        const enc = poll.encodeGrindGaps([g("2026-10-02T00:00:00Z", "2026-10-02T06:00:00Z")]);
        eq(
          poll.decodeGrindGaps({ activeFrom: af, lastPulledAt: T("2026-10-03T20:01:00Z"), lastCursor: enc }, T("2026-10-04T20:00:00Z")),
          [g("2026-10-02T00:00:00Z", "2026-10-02T06:00:00Z")],
          "lastCursor round-trips the unread intervals (encodeGrindGaps / decodeGrindGaps); nothing unread ⇔ null"
        );
        eq(poll.encodeGrindGaps([]), null, "…an empty set encodes as null — the completeness test's 'lastCursor null'");
        eq(
          poll.decodeGrindGaps({ activeFrom: af, lastPulledAt: T("2026-10-03T20:01:00Z"), lastCursor: "b26v89c19zqg8o3fpdyt" }, T("2026-10-04T20:00:00Z")),
          [g("2026-10-01T00:00:00Z", "2026-10-03T20:01:00Z")],
          "a raw next_token from before the fix (or a damaged value) reads as 'everything up to the last stamp is unread' — re-reads, never a hole"
        );
        const head = poll.planGrindWalk({ activeFrom: af, lastPulledAt: T("2026-10-03T20:01:00Z"), lastCursor: enc }, T("2026-10-04T20:00:00Z"));
        eq(
          head.segments.map((s) => [s.kind, s.start.toISOString(), s.end?.toISOString() ?? null, s.coverFrom.toISOString()]),
          [
            ["head", "2026-10-03T19:01:00.000Z", null, "2026-10-03T19:01:00.000Z"],
            ["gap", "2026-10-02T00:00:00.000Z", "2026-10-02T06:00:00.000Z", "2026-10-02T00:00:00.000Z"],
          ],
          "with an interval carried: the head first (since the stamp minus the 1 h overlap, no refresh), then the interval as its own bounded search"
        );
        const fresh = poll.planGrindWalk({ activeFrom: af, lastPulledAt: T("2026-10-05T20:01:00Z"), lastCursor: null }, T("2026-10-06T20:00:00Z"));
        eq(
          fresh.segments.map((s) => [s.kind, s.start.toISOString(), s.coverFrom.toISOString()]),
          [["head", "2026-10-03T20:00:00.000Z", "2026-10-05T19:01:00.000Z"]],
          "with nothing carried: one head reaching on to the 3-day freeze window, of which only the span since the stamp (minus the overlap) must be read"
        );
        const capped = poll.settleGrindWalk(fresh, [{ pages: CAP, finished: false, oldestRead: T("2026-10-05T03:00:00Z") }]);
        eq([capped.complete, capped.refreshCut], [true, true], "…so a cap inside the refresh leaves nothing unread (complete; the refresh cut is reported)");
        const short = poll.settleGrindWalk(fresh, [{ pages: CAP, finished: false, oldestRead: T("2026-10-06T07:30:00.400Z") }]);
        eq(short.gaps, [g("2026-10-05T19:01:00Z", "2026-10-06T07:30:01Z")], "…and a cap above it leaves [coverFrom, the oldest post's second + 1 s) — end_time is exclusive, so a post sharing that second is read again, never skipped");
        const untouched = poll.settleGrindWalk(head, [{ pages: CAP, finished: true, oldestRead: null }, { pages: 0, finished: false, oldestRead: null }]);
        eq(untouched.gaps, [g("2026-10-02T00:00:00Z", "2026-10-02T06:00:00Z")], "an interval the page budget never reached stays whole");
        const many = Array.from({ length: poll.GRIND_MAX_GAPS + 4 }, (_, k) => ({ start: new Date(af.getTime() + k * 3_600_000), end: new Date(af.getTime() + k * 3_600_000 + 60_000 * (k + 1)) }));
        const merged = poll.mergeGrindGaps(many);
        check(
          merged.length === poll.GRIND_MAX_GAPS && many.every((m) => merged.some((x) => x.start <= m.start && x.end >= m.end)),
          `more than ${poll.GRIND_MAX_GAPS} intervals merge the closest pairs — a superset of every one (re-reads, never a missed post)`
        );
        const clipped = poll.planGrindWalk(
          { activeFrom: af, lastPulledAt: T("2026-10-03T20:01:00Z"), lastCursor: poll.encodeGrindGaps([g("2026-10-03T18:00:00Z", "2026-10-03T19:30:00Z")]) },
          T("2026-10-04T20:00:00Z")
        );
        eq(clipped.segments.map((s) => [s.kind, s.end?.toISOString() ?? null]), [["head", null], ["gap", "2026-10-03T19:01:00.000Z"]], "a carried interval the head already covers is clipped where the head's span begins (no double read)");
        const ragged = poll.planGrindWalk(
          { activeFrom: T("2026-10-01T00:00:00.250Z"), lastPulledAt: T("2026-10-03T20:01:07.640Z"), lastCursor: poll.encodeGrindGaps([g("2026-10-02T00:00:00.700Z", "2026-10-02T06:00:00.100Z")]) },
          T("2026-10-04T20:00:00.900Z")
        );
        eq(
          ragged.segments.map((s) => [s.start.toISOString(), s.end?.toISOString() ?? null, s.coverFrom.toISOString()]),
          [
            ["2026-10-03T19:01:07.000Z", null, "2026-10-03T19:01:07.000Z"],
            ["2026-10-02T00:00:00.000Z", "2026-10-02T06:00:01.000Z", "2026-10-02T00:00:00.000Z"],
          ],
          "every edge sent to X is a whole second moved OUTWARD (start down, end up) — rounding widens an interval, never drops a post"
        );
        check(poll.GRIND_RECENT_REACH_MS < 7 * DAY_MS && poll.planGrindWalk({ activeFrom: T("2026-09-27T21:00:00Z"), lastPulledAt: null, lastCursor: null }, T("2026-10-04T20:30:00Z")).segments[0]!.archive, "a start within an hour of recent search's 7-day line already goes to full-archive (never a refused start_time)");
      } else {
        check(false, "poll.ts exports planGrindWalk / settleGrindWalk — every run reads the head, then the carried intervals (review [10]'s follow-up)");
      }
    }

    // ── ONE TAG'S REFUSAL IS THAT TAG'S (2026-10-18) — the pull itself, EXECUTED ──
    // X refusing one tag's search — a 400 for a query it will not run, a 403
    // on full-archive search (pay-per-use, X_AUTHORIZATION_SPEC §1) — used to
    // be the whole run's 500, and the last-chance / round-robin order brings
    // the same tag up early again every day: one bad tag stalled the pull for
    // every campaign, and a campaign never walked never publishes and burns.
    // The route's own GET runs here against a stubbed Prisma and a stubbed X
    // (fetch): no database and no network — the URL below refuses on port 1,
    // so anything left unstubbed fails fast instead.
    {
      process.env.DATABASE_URL = "postgresql://gate:gate@127.0.0.1:1/none";
      const { Prisma } = await import("@prisma/client");
      const { prisma } = await import("../src/lib/prisma");
      const pullRoute = await import("../src/app/api/grind/cron/pull/route");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = prisma as any;
      const keys = ["$queryRawUnsafe", "$transaction", "marketingCampaign", "grindHashtag", "xPostObservation", "xAccountLink", "grindScore"] as const;
      const orig = Object.fromEntries(keys.map((k) => [k, db[k]]));
      const envKeys = ["CRON_SECRET", "X_BEARER_TOKEN"] as const;
      const origEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
      const realFetch = globalThis.fetch;
      const consoleWarn = console.warn;
      const consoleError = console.error;
      const HOUR = 3_600_000;
      const DAY = 86_400_000;
      const t0 = Date.now();
      const nextPull = poll.nextGrindPullStart(new Date(t0));
      type GateRow = {
        id: string;
        tag: string;
        mint: string;
        collectionId: null;
        kind: "MARKETING";
        activeFrom: Date;
        activeUntil: Date;
        lastPulledAt: Date | null;
        lastCursor: string | null;
        firstSeenAt: Date | null;
      };
      // A last-chance tag by default: its window closes at the next pull start.
      const row = (tag: string, o: Partial<GateRow> = {}): GateRow => ({
        id: `gh-${tag}`,
        tag,
        mint: pk(0x40 + tag.length),
        collectionId: null,
        kind: "MARKETING",
        activeFrom: new Date(t0 - 3 * DAY),
        activeUntil: nextPull,
        lastPulledAt: new Date(t0 - DAY),
        lastCursor: null,
        firstSeenAt: new Date(t0 - 3 * DAY),
        ...o,
      });
      const xRes = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      const page = (tag: string, also: string[] = []) =>
        xRes(200, {
          data: [
            {
              id: `${tag}-1`,
              author_id: `author-${tag}`,
              created_at: new Date(t0 - HOUR).toISOString(),
              entities: { hashtags: [tag, ...also].map((t) => ({ tag: t })) },
              public_metrics: { reply_count: 1, impression_count: 100, like_count: 2 },
            },
          ],
          meta: { result_count: 1 },
        });
      type Reply = (tag: string, archive: boolean) => Response;
      const refuse = (who: string, status: number): Reply => (tag) =>
        tag === who ? xRes(status, { title: "Invalid Request", detail: `gate ${status}` }) : page(tag);
      type PullTag = { tag: string; truncated: boolean; posts: number; rejected?: { status: number; detail: string } };
      type PullBody = {
        ok: boolean;
        error?: string;
        tags?: PullTag[];
        snapshots?: { tag: string }[];
        notReached?: string[];
        errors?: string[];
        totals?: { rejected: number };
      };
      type Obs = { xPostId: string; xAuthorId: string; tags: string[]; sigmaTagCount: number; replyCount: number; impressionCount: number; likeCount: number };
      /** One run of the route's GET: what it searched, which rows it stamped,
       *  which boards it recomputed (in order), the observations it wrote. */
      const runPull = async (rows: GateRow[], reply: Reply, dbDownAt?: string) => {
        const st = { searches: [] as string[], updates: [] as string[], boards: [] as string[], observations: new Map<string, Obs>(), warns: [] as string[] };
        db.$queryRawUnsafe = async () => [{ exists: true }];
        db.$transaction = async (ops: unknown[]) => ops;
        db.marketingCampaign = { findMany: async () => [] };
        db.grindHashtag = {
          findMany: async (a: { where: { activeUntil?: { gt: Date; lte?: Date } } }) => {
            const w = a.where.activeUntil;
            return w ? rows.filter((r) => r.activeUntil > w.gt && (!w.lte || r.activeUntil <= w.lte)) : [];
          },
          update: async (a: { where: { id: string } }) => {
            st.updates.push(rows.find((r) => r.id === a.where.id)?.tag ?? a.where.id);
            return {};
          },
        };
        db.xPostObservation = {
          upsert: async (a: { create: Obs }) => {
            if (dbDownAt && a.create.tags.includes(dbDownAt)) {
              throw new Prisma.PrismaClientKnownRequestError("Can't reach database server at `127.0.0.1:1`", { code: "P1001", clientVersion: Prisma.prismaVersion.client });
            }
            st.observations.set(a.create.xPostId, a.create);
            return {};
          },
          findMany: async (a: { where: { tags: { has: string } } }) => {
            st.boards.push(a.where.tags.has);
            return [...st.observations.values()].filter((o) => o.tags.includes(a.where.tags.has));
          },
          updateMany: async () => ({ count: 0 }),
        };
        db.xAccountLink = { findMany: async () => [] };
        db.grindScore = { upsert: (a: unknown) => a };
        globalThis.fetch = (async (input: string | URL) => {
          const u = new URL(String(input));
          if (u.pathname === "/2/usage/tweets") return xRes(200, { data: { project_cap: "3000000", project_usage: "1000", cap_reset_day: 19, project_id: "gate" } });
          const m = /^\/2\/tweets\/search\/(recent|all)$/.exec(u.pathname);
          if (!m) throw new Error(`unstubbed fetch ${u.pathname}`);
          const tag = (u.searchParams.get("query") ?? "").split(" ")[0]!.replace(/^#/, "");
          st.searches.push(`${tag}:${m[1]}`);
          return reply(tag, m[1] === "all");
        }) as unknown as typeof fetch;
        console.warn = (...a: unknown[]) => void st.warns.push(a.map(String).join(" "));
        console.error = (...a: unknown[]) => void st.warns.push(a.map(String).join(" "));
        process.env.CRON_SECRET = "gate-cron-secret";
        process.env.X_BEARER_TOKEN = "gate-bearer";
        try {
          const res = await pullRoute.GET(new Request("https://sigma.test/api/grind/cron/pull", { headers: { authorization: "Bearer gate-cron-secret" } }));
          return { status: res.status, body: (await res.json()) as PullBody, ...st };
        } finally {
          console.warn = consoleWarn;
          console.error = consoleError;
        }
      };
      const tagsOf = (b: PullBody) => (b.tags ?? []).map((t) => [t.tag, t.rejected?.status ?? null, t.truncated]);
      try {
        // Handed over shuffled: the route orders them. badtag and goodtag are
        // both last-chance; badtag was pulled longest ago, so it is walked
        // FIRST — the position the order gives a failing tag every day.
        const bad = row("badtag", {
          lastPulledAt: new Date(t0 - 2 * DAY),
          lastCursor: poll.encodeGrindGaps([{ start: new Date(t0 - 2.5 * DAY), end: new Date(t0 - 2.2 * DAY) }]),
        });
        const good = row("goodtag");
        const later = row("latertag", { activeUntil: new Date(nextPull.getTime() + 5 * DAY) });
        const three = [later, good, bad];

        const r400 = await runPull(three, refuse("badtag", 400));
        eq([r400.status, r400.body.ok, r400.body.errors], [200, true, []], "the pull, EXECUTED: a 400 on one tag (a query X will not run) is not the run's failure — 200, ok, no error");
        eq(r400.searches, ["badtag:recent", "goodtag:recent", "latertag:recent"], "…the refused tag, walked FIRST (where the order puts it every day), costs one request, and the walk goes on to the next tag");
        eq(tagsOf(r400.body), [["badtag", 400, true], ["goodtag", null, false], ["latertag", null, false]], "…every tag after it is walked to complete; the refused one is named in its result (rejected: 400) and is not complete");
        eq([r400.updates, r400.boards], [["goodtag", "latertag"], ["goodtag", "latertag"]], "…and it writes nothing — no board, no stamp: its stamp and unread intervals stay as they were, so the next run plans the same walk and nothing publishes from it");
        eq([r400.body.totals?.rejected, r400.body.notReached], [1, []], "…totals.rejected counts it, and no tag is left unwalked");
        check(
          r400.warns.some((w) => w.includes("#badtag: X refused the search (400)")) && r400.warns.some((w) => w.includes("#badtag closes before the next pull")),
          "…a warning line names it, and says so loudly when the run was its last chance to publish"
        );
        eq((r400.body.snapshots ?? []).map((s) => s.tag), ["goodtag", "latertag"], "…and the campaigns behind it still reach their publish step — the last-chance one inline, the other after the walk phase");

        // A 403 on full-archive search, for one tag's carried interval older
        // than recent search's 7 days, after its head read a post that also
        // names #goodtag — whose board had already landed.
        const arch = row("archtag", {
          activeFrom: new Date(t0 - 10 * DAY),
          activeUntil: later.activeUntil,
          lastPulledAt: new Date(t0 - 2 * DAY),
          lastCursor: poll.encodeGrindGaps([{ start: new Date(t0 - 9 * DAY), end: new Date(t0 - 8.5 * DAY) }]),
        });
        const r403 = await runPull([later, arch, good], (tag, archive) =>
          tag !== "archtag" ? page(tag) : archive ? xRes(403, { title: "Forbidden", detail: "gate 403" }) : page("archtag", ["goodtag"])
        );
        eq(
          [r403.status, r403.searches],
          [200, ["goodtag:recent", "archtag:recent", "archtag:all", "latertag:recent"]],
          "a 403 on full-archive search (pay-per-use, X_AUTHORIZATION_SPEC §1) for one tag's carried interval: the same — 200, and the next tag is walked"
        );
        eq(tagsOf(r403.body), [["goodtag", null, false], ["archtag", 403, true], ["latertag", null, false]], "…the refused tag is named (rejected: 403)");
        eq(
          [r403.updates, r403.boards, r403.observations.has("archtag-1")],
          [["goodtag", "latertag"], ["goodtag", "latertag", "goodtag"], true],
          "…what its head read before the refusal is kept as observations, and the OTHER board it touched (#goodtag, already landed) is recomputed at the end; its own board and stamp are not written"
        );

        // The global failures still stop the run; everything else still fails it.
        const r402 = await runPull(three, refuse("badtag", 402));
        eq([r402.status, r402.body.error, r402.body.notReached, r402.updates], [503, "CREDITS_DEPLETED", ["badtag", "goodtag", "latertag"], []], "a 402 (credits) still STOPS the run — 503, every tag named unwalked: it is every tag's failure, not one tag's");
        const r401 = await runPull(three, refuse("badtag", 401));
        eq([r401.status, r401.body.error, r401.updates], [503, "UNAUTHORIZED", []], "…so does a 401 (the bearer)");
        const r429 = await runPull(three, refuse("badtag", 429));
        eq([r429.status, r429.searches, r429.body.notReached, r429.updates], [200, ["badtag:recent"], ["goodtag", "latertag"], []], "…and a 429 is still the named stop: nothing after it is started");
        const rDb = await runPull(three, refuse("badtag", 400), "goodtag");
        eq([rDb.status, rDb.body.error, rDb.updates], [500, "PULL_FAILED", []], "a DATABASE failure still fails the run: an observation write that cannot reach the database, after a refused tag was skipped, is the 500 PULL_FAILED — never a skipped tag (verify-cron-db-honesty §4)");
        const r5xx = await runPull(three, refuse("badtag", 503));
        eq([r5xx.status, r5xx.body.error, r5xx.searches], [500, "PULL_FAILED", ["badtag:recent"]], "…and a 5xx is X's own failure, not the tag's: still the 500");
      } finally {
        for (const k of keys) db[k] = orig[k];
        for (const k of envKeys) {
          if (origEnv[k] === undefined) delete process.env[k];
          else process.env[k] = origEnv[k];
        }
        globalThis.fetch = realFetch;
      }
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
    // 2026-10-17 (§3.5): a hashtag campaign's snapshot reads GrindScore, which
    // the grind pull recomputes — so the pull may never run inside the poll's
    // window, or a snapshot could read a board mid-recompute. It used to run
    // at 03:00 UTC, the 11 PM EDT poll hour. Pinned to poll.ts's constant,
    // which the completeness gate (grindPullComplete) reads.
    const pullSlots = vercel.crons.filter((c) => c.path === "/api/grind/cron/pull").map((c) => c.schedule);
    eq(pullSlots, [`0 ${poll.GRIND_PULL_UTC_HOUR} * * *`], `one /api/grind/cron/pull entry, daily at ${poll.GRIND_PULL_UTC_HOUR}:00 UTC (GRIND_PULL_UTC_HOUR)`);
    check(!wanted.includes(poll.GRIND_PULL_UTC_HOUR), "…an hour that is never a poll hour on either DST face");
  }

  /* ── 11. Hygiene ───────────────────────────────────────────────────── */
  console.log("\n── 11. Hygiene ──");
  /** Source with comments removed — a pin on CODE must not be satisfied (or
   *  broken) by a comment that merely names the identifier. */
  const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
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
      // 2026-10-17: the pre-launch dashboard's server half (Prisma + RPC).
      "src/lib/marketing/preLaunchServer.ts",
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
    // hashtag.ts (2026-10-17): the one normaliser the composer, the check
    // route, registration and the pull's registry share — the browser imports it.
    for (const f of ["src/lib/marketing/constants.ts", "src/lib/marketing/types.ts", "src/lib/marketing/pda.ts", "src/lib/marketing/onchain/encode.ts", "src/lib/marketing/onchain/paperHandsMath.ts", "src/lib/marketing/hashtag.ts"]) {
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
      // 2026-10-17 (§3.5): BOTH sites carry the same pre-launch fields — the
      // window too (the retry used to register the 7-day default, audit §4),
      // the mode, the hashtag, the slices and whether the chain verified the
      // launch (only then is the GrindHashtag written).
      const sites = route.split(/registerMarketingCampaign\(\{/).slice(1).map((chunk) => chunk.slice(0, chunk.indexOf("});")));
      for (const [i, site] of sites.entries()) {
        const name = i === 0 ? "the alreadyRecorded retry" : "the insert/PENDING path";
        check(/windowSeconds: marketingWindowSeconds/.test(site), `${name} passes the creator's window`);
        check(/mode: marketingMode/.test(site) && /hashtag: marketingHashtag/.test(site) && /slices: marketingSlices/.test(site), `${name} passes the mode, the hashtag and the slices`);
        check(/chainVerified/.test(site) && /launchCreatedAt:/.test(site), `${name} passes chainVerified and the launch's clock (activeFrom = TokenLaunch.createdAt)`);
      }
      // Registration classifies a P2002 by the index only AFTER the per-launch
      // re-read, and names the hashtag apart from the ticker.
      const p2002 = campaigns.slice(campaigns.indexOf('e.code === "P2002"'));
      check(
        p2002.indexOf("findUnique({ where: { launchId } })") > -1 &&
          p2002.indexOf("findUnique({ where: { launchId } })") < p2002.indexOf("p2002Target(e)"),
        "on P2002 registration re-reads by launchId BEFORE classifying the index"
      );
      check(/"HASHTAG_TAKEN"/.test(p2002) && /"TICKER_TAKEN"/.test(p2002), "…then classifies HASHTAG_TAKEN apart from TICKER_TAKEN");
      check(/thresholdWallets: curated \? 0 : thresholdWalletsForBps\(bps\)/.test(campaigns) && /walletCapBps: curated \? CURATED_WALLET_CAP_BPS : DEFAULT_WALLET_CAP_BPS/.test(campaigns), "a CURATED registration writes threshold 0 and the 10 000 cap (the chain's shape)");
    }
    // ── A registration that finds its OWN row carries the curated notice
    // (review [11] / [16] follow-up, 2026-10-17) — EXECUTED ──
    // The pipeline publishes the composer's slices on chain only on a bare
    // `registered: true` (client/curated.ts curatedPublishSkip). Both
    // idempotent re-read branches — the per-launch lookup a retried metadata
    // POST takes, and the P2002 lost to our own concurrent insert — used to
    // answer that bare yes, so a retry after a lost 200 published the raw
    // list, the founder slice the first save dropped included. Run against a
    // stubbed Prisma: no database is contacted (the URL below refuses on
    // port 1, so anything left unstubbed fails fast instead).
    {
      process.env.DATABASE_URL = "postgresql://gate:gate@127.0.0.1:1/none";
      const { Prisma } = await import("@prisma/client");
      const { prisma } = await import("../src/lib/prisma");
      const reg = await import("../src/lib/marketing/campaigns");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = prisma as any;
      const keys = ["$queryRawUnsafe", "$transaction", "wallet", "user", "marketingCampaign", "marketingParticipant", "grindHashtag"] as const;
      const orig = Object.fromEntries(keys.map((k) => [k, db[k]]));
      const W2 = pk(0x31); // the creator's second linked wallet
      const F = pk(0x32);
      const mint = pk(0x33);
      const mine = { id: "camp-cur", launchId: "launch-cur", ticker: "CUR", mode: "CURATED", hashtag: null, mint, chain: "solana", claimWindowSecs: 21 * 86_400, registeredAt: new Date(), claimEnd: null };
      const st = { reads: [] as unknown[], lookups: 0, mineOnLookup: [] as Array<unknown>, saved: [] as Array<{ wallet: string; sliceBps: number | null }> | Error, txThrows: null as unknown };
      db.$queryRawUnsafe = async () => [{ exists: true }];
      db.wallet = { findMany: async (a: { where: { userId?: string } }) => (a.where.userId === "creator" ? [{ address: W2 }] : []) };
      db.user = { findUnique: async () => ({ embeddedWalletAddress: null }), findMany: async () => [] };
      db.marketingCampaign = {
        findUnique: async () => {
          const r = st.mineOnLookup[st.lookups] ?? null;
          st.lookups++;
          return r;
        },
        create: () => ({ campaign: "create" }),
      };
      db.marketingParticipant = {
        findMany: async (a: unknown) => {
          st.reads.push(a);
          if (st.saved instanceof Error) throw st.saved;
          return st.saved;
        },
      };
      db.grindHashtag = { findUnique: async () => ({ id: "gh", mint }), create: () => ({ catch: () => undefined }) };
      db.$transaction = async () => {
        if (st.txThrows) throw st.txThrows;
        return [mine];
      };
      const input = (slices: Array<{ wallet: string; points: number }>, mode: "CURATED" | "OPEN" = "CURATED") => ({
        launchId: "launch-cur",
        ticker: "CUR",
        chain: "solana",
        mint,
        allocationBps: 1000,
        windowSeconds: 21 * 86_400,
        createdById: "creator",
        mode,
        hashtag: mode === "OPEN" ? "curcoin" : null,
        slices,
        chainVerified: true,
        launchCreatedAt: new Date(),
        founderWallet: pk(0x34),
      });
      const run = async (o: { slices: Array<{ wallet: string; points: number }>; saved: typeof st.saved; lookups: unknown[]; tx?: unknown; mode?: "CURATED" | "OPEN" }) => {
        st.reads = [];
        st.lookups = 0;
        st.mineOnLookup = o.lookups;
        st.saved = o.saved;
        st.txThrows = o.tx ?? null;
        const r = (await reg.registerMarketingCampaign(input(o.slices, o.mode))) as { registered: boolean; notice?: string; reason?: string };
        return [r.registered, r.notice ?? r.reason ?? null];
      };
      try {
        const both = [{ wallet: W2, points: 200 }, { wallet: F, points: 600 }];
        eq(await run({ slices: both, saved: [{ wallet: F, sliceBps: 600 }], lookups: [mine] }), [true, "FOUNDER_CANNOT_PARTICIPATE"], "the per-launch re-read (a retried metadata POST after a lost 200): the first save dropped the creator's own wallet → registered WITH the notice, so the pipeline publishes nothing");
        eq(st.reads.length === 1 ? (st.reads[0] as { where: unknown }).where : null, { campaignId: "camp-cur", status: "APPROVED", wallet: { in: [W2, F] } }, "…the notice is recomputed from the campaign's SAVED APPROVED rows for the wallets sent — the truth, not the founder set again");
        eq(await run({ slices: [{ wallet: F, points: 600 }], saved: [{ wallet: F, sliceBps: 600 }], lookups: [mine] }), [true, null], "…every slice saved as sent → the bare yes, and the pipeline publishes");
        eq(await run({ slices: [{ wallet: F, points: 600 }], saved: [{ wallet: F, sliceBps: 500 }], lookups: [mine] }), [true, "FOUNDER_CANNOT_PARTICIPATE"], "…a slice saved at another figure is not saved as sent — the notice, never a publish of the composer's figure");
        const logged: string[] = [];
        const consoleError = console.error;
        console.error = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
        let failedRead: unknown;
        try {
          failedRead = await run({ slices: both, saved: new Error("pool timeout"), lookups: [mine] });
        } finally {
          console.error = consoleError;
        }
        eq([failedRead, logged.some((l) => /saved curated slices failed: pool timeout/.test(l))], [[true, "FOUNDER_CANNOT_PARTICIPATE"], true], "…a re-read that fails answers with the notice (and logs why): 'could not confirm' sends the founder to the dashboard, never to a blind publish");
        const p2002 = new Prisma.PrismaClientKnownRequestError("Unique constraint failed on the fields: (`launchId`)", {
          code: "P2002",
          clientVersion: Prisma.prismaVersion.client,
          meta: { target: ["launchId"] },
        });
        eq(await run({ slices: both, saved: [{ wallet: F, sliceBps: 600 }], lookups: [null, mine], tx: p2002 }), [true, "FOUNDER_CANNOT_PARTICIPATE"], "the P2002 re-read (our own concurrent insert won): the same notice from the saved rows");
        eq([await run({ slices: [], saved: [], lookups: [mine], mode: "OPEN" }), st.reads.length], [[true, null], 0], "an Open re-read answers the bare yes and reads no slices");
      } finally {
        for (const k of keys) db[k] = orig[k];
      }
      if (typeof reg.unsavedSlices === "function") {
        const sent = [{ wallet: "a", points: 100 }, { wallet: " b ", points: 200 }];
        eq(
          [reg.unsavedSlices(sent, [{ wallet: "a", sliceBps: 100 }, { wallet: "b", sliceBps: 200 }]), reg.unsavedSlices(sent, [{ wallet: "a", sliceBps: 100 }]), reg.unsavedSlices(sent, [{ wallet: "a", sliceBps: 100 }, { wallet: "b", sliceBps: null }])],
          [0, 1, 1],
          "unsavedSlices: a slice counts as saved only at its own wallet (trimmed) and figure"
        );
      } else {
        check(false, "campaigns.ts exports unsavedSlices (the re-read's notice rule)");
      }
    }
    // ── The pre-signature check runs in EVERY mode (2026-10-17, review:server
    // #3): a curated launch on a taken ticker would otherwise mint an
    // allocation no campaign can register. The ticker always rides; only the
    // tag is mode-dependent. And it runs before the first signature.
    {
      const pipe = readFileSync(join(ROOT, "src/lib/solana/launchPipeline.ts"), "utf8");
      check(
        /if \(marketing\) \{\s*onStep\?\.\("checking-marketing"\);\s*await checkMarketingAvailability\(input\.ticker, marketing\);/.test(pipe),
        "the pipeline calls the availability check whenever marketing is on — no mode condition"
      );
      const fn = pipe.slice(pipe.indexOf("async function checkMarketingAvailability"));
      check(/new URLSearchParams\(\{ ticker: ticker\.trim\(\) \}\)/.test(fn.slice(0, 400)), "…with ?ticker= always (only &tag= depends on the mode)");
      check(pipe.indexOf("await checkMarketingAvailability(") < pipe.indexOf("// ── Step 1: claim a grinded mint"), "…before the grinded mint is claimed and before any signature");
      check(/\/api\/marketing\/hashtag\/check\?/.test(fn), "…against GET /api/marketing/hashtag/check");
    }
    // ── The pre-launch routes' refusals (§3.5) — each one where it belongs ──
    {
      const r = (f: string) => readFileSync(join(ROOT, f), "utf8");
      const base = "src/app/api/launchpad/[mint]/pre-launch";
      const top = r(`${base}/route.ts`);
      const add = r(`${base}/participants/route.ts`);
      const one = r(`${base}/participants/[wallet]/route.ts`);
      const rec = r(`${base}/curated/record/route.ts`);
      const reg = r(`${base}/register/route.ts`);
      const lib = r("src/lib/marketing/preLaunchServer.ts");
      // Re-pinned 2026-12-25, BY DESIGN: this pin used to require the Open
      // refusal ("in public mode you can only remove wallets, never add",
      // 2026-10-17). The founder opened adding to both lists: "whitelist and
      // open should have a search bar to search for users to adds".
      const addCode = stripComments(add);
      check(!/OPEN_MODE_REMOVE_ONLY/.test(addCode) && !/campaign\.mode === "OPEN"/.test(addCode), "POST participants takes an add in Open as it does in Whitelist (founder, 2026-12-25)");
      check(
        /d\.status === "APPROVED" && on !== "APPROVED" && \(campaign\.mode === "WHITELIST" \|\| on === "REMOVED"\)/.test(stripComments(lib)),
        "…and in Open it waits for the founder's signature only over a wallet the chain holds REMOVED"
      );
      check(
        /const onlyAdded = facts\.staged\?\.status === "APPROVED" && \(facts\.onchain \?\? "CLEARED"\) === "CLEARED" && !facts\.scorer;/.test(stripComments(one)) &&
          /update: \{ status: onlyAdded \? "CLEARED" : "REMOVED" \}/.test(stripComments(one)),
        "…and taking off a wallet that is only there because the founder added it bans nobody (CLEARED, nothing to sign)"
      );
      check(/"FOUNDER_CANNOT_PARTICIPATE"/.test(add) && /founderWalletSet\(/.test(add), "…and the founder set (allocation.founder ∪ every creator wallet) in every mode");
      check(/"SLICE_REQUIRED"/.test(add) && /"NO_WALLET_ON_CHAIN"/.test(add), "…a curated add needs sliceBps; a user with no Solana wallet is NO_WALLET_ON_CHAIN");
      // Review [12] (2026-10-17), BY DESIGN: this pin used to require the
      // route's WHITELIST_EMPTY refusal. "Open and private are switchable
      // from the dashboard at any time" — an Open campaign nobody had earned
      // on yet could never go private (Open cannot add). The intent now flips
      // with an empty seed (seeded: 0, drift GATE_NOT_ON_CHAIN); the CHAIN
      // switch stays gated by approved_count > 0 (MarketingWhitelistEmpty,
      // 6099) and by the dashboard's approvedCount check.
      const topCode = stripComments(top);
      check(/"MODE_LOCKED"/.test(topCode) && !/"WHITELIST_EMPTY"/.test(topCode), "PATCH pre-launch: CURATED is MODE_LOCKED both ways; an empty whitelist seed is no longer refused (review [12])");
      check(/seeded: seeds\.length, changed: true, drift: gateDrift\(mode, chain\.gate\)/.test(topCode), "…the flip answers its seed count and the drift (GATE_NOT_ON_CHAIN until the founder saves a list and switches on chain)");
      check(/"SLICE_BELOW_CLAIMED"/.test(one) && /chain\.claims\.get\(wallet\)/.test(one), "DELETE a curated slice that has claimed → SLICE_BELOW_CLAIMED (read from the MarketingClaim PDAs)");
      check(/"SLICE_BELOW_CLAIMED"/.test(lib) && /"SLICES_EXCEED"/.test(lib) && /claimedSliceBps\(/.test(lib), "…and the slice rule floors every slice at its claimed bps and caps Σ max(slice, claimed) at the allocation");
      check(/body\.status !== "CLEARED"/.test(one) && /"BAD_STATUS"/.test(one), "PATCH a wallet's status accepts only CLEARED — an Open undo never becomes an APPROVED add");
      check(/"CURATED_ROOT_MISMATCH"/.test(lib) && /reconcileCurated\(/.test(rec) && /reconcileCurated\(/.test(top), "curated/record writes only when the chain's root is the APPROVED slices' tree, and the GET runs the same reconcile");
      check(/"WINDOW_CLOSED"/.test(lib) && [add, one, top, reg].every((f) => /windowClosed\(/.test(f)), "every pre-launch write is refused WINDOW_CLOSED from claim_end");
      check(/max: 60, windowMs: 60_000/.test(lib) && /"NOT_CREATOR"/.test(lib) && /"NO_CAMPAIGN"/.test(lib), "creator-only (NOT_CREATOR), NO_CAMPAIGN, writes rate-limited 60 / min / user");
      check(!/marketingParticipant\.(delete|deleteMany)\(/.test([top, add, one, rec, reg, lib].join("\n")), "no pre-launch route ever deletes a participant row");
    }
    // ── The settle keeper exists and is wired (§3.5) ──
    {
      const pollSrc = readFileSync(join(ROOT, "src/lib/marketing/poll.ts"), "utf8");
      check(/settleDue\(read\.allocation, now\)/.test(pollSrc) && /await io\.settle\(campaign\)/.test(pollSrc), "the poll sends settle_marketing for an adopted allocation the program lets burn");
      check(/encode\.ixSettle\(/.test(pollSrc) && /solana\.authorityKeypair\(\)/.test(pollSrc), "…built with the shared settle builder and paid by the publish authority's key");
    }
    // ── The review fixes of 2026-10-17 (Part B), pinned where they live ──
    {
      const r = (f: string) => stripComments(readFileSync(join(ROOT, f), "utf8"));
      const base = "src/app/api/launchpad/[mint]/pre-launch";
      const pollCode = r("src/lib/marketing/poll.ts");
      const lib = r("src/lib/marketing/preLaunchServer.ts");
      const top = r(`${base}/route.ts`);
      const add = r(`${base}/participants/route.ts`);
      const one = r(`${base}/participants/[wallet]/route.ts`);
      const pull = r("src/app/api/grind/cron/pull/route.ts");
      const check_ = r("src/app/api/marketing/hashtag/check/route.ts");
      const resolve = r("src/app/api/marketing/resolve/route.ts");
      // Raw, not comment-stripped: this route's comments carry "/*" inside
      // paths (src/app/api/…/*), which the block-comment strip would read as
      // an opener and eat code with. The patterns below are code-only.
      const meta = readFileSync(join(ROOT, "src/app/api/launchpad/metadata/route.ts"), "utf8");
      const proof = r("src/app/api/marketing/proof/route.ts");
      const fn = (src: string, head: string) => {
        const i = src.indexOf(head);
        if (i < 0) return "";
        const j = src.indexOf("\n    },\n", i);
        return src.slice(i, j < 0 ? undefined : j);
      };

      // [3] No new column is read back before the probe, and no orphan version row.
      const upd = fn(pollCode, "async updateCampaign(campaignId, patch)");
      check(/marketingCampaign\.update\(\{ where: \{ id: campaignId \}, data: patch, select: \{ id: true \} \}\)/.test(upd), "[3] the poll's updateCampaign selects { id } only — a row read back would name the 2026-10-17 columns and throw before the SQL is applied");
      const ws = fn(pollCode, "async writeSnapshot(campaignId, snapshot, version, now)");
      check(/\$transaction\(\[/.test(ws) && /marketingSnapshot\.create\(/.test(ws) && /marketingCampaign\.update\(\{[\s\S]*data: \{ lastSnapshotVersion: version \},\s*select: \{ id: true \}/.test(ws), "[3] writeSnapshot writes the version row AND the lastSnapshotVersion bump in ONE transaction");
      check(!/io\.updateCampaign\(campaign\.id, \{ lastSnapshotVersion/.test(pollCode), "[3] …and the snapshot step never bumps the version in a separate write");
      for (const [name, src] of [["poll.ts", pollCode], ["preLaunchServer.ts", lib], ["pre-launch/route.ts", top]] as const) {
        const updates = src.match(/marketingCampaign\.update\(\{[\s\S]*?\}\)/g) ?? [];
        check(updates.length > 0 && updates.every((u) => /select: \{ id: true \}/.test(u)), `[3] every marketingCampaign.update in ${name} selects { id } (${updates.length})`);
      }

      // [6] The poll records every adopted curated publish; the proof is the chain's root.
      check(/campaign\.mode === "CURATED" && read\.allocation\.curated[\s\S]{0,80}reconcileCuratedRecord\(/.test(pollCode) && /preLaunch\.reconcileCurated\(/.test(pollCode), "[6] every poll run reconciles an adopted curated allocation's record (preLaunchServer.reconcileCurated)");
      check(
        /campaign\.mode === "CURATED"/.test(proof) && /readAllocation\(campaign\.mint\)/.test(proof) && /where: \{ campaignId: campaign\.id, root: chainRoot \}/.test(proof) && /"CHAIN_UNREADABLE"/.test(proof),
        "[6] a curated proof is served from the snapshot whose root IS the chain's root (503 when the chain cannot be read, never a guess)"
      );

      // [7] Past PENDING is not "on chain".
      const retrySite = meta.slice(meta.indexOf("const launchFailed"), meta.indexOf("alreadyRecorded: true, marketing"));
      check(/const launchFailed = existing\.status === "FAILED"/.test(retrySite) && /reason: "LAUNCH_FAILED"/.test(retrySite) && retrySite.indexOf('"LAUNCH_FAILED"') < retrySite.indexOf("registerMarketingCampaign("), "[7] a FAILED launch's resave registers nothing (LAUNCH_FAILED)");
      check(
        /\(existing\.status === "LIVE" \|\| existing\.status === "GRADUATED"\) && !!existing\.createTxHash/.test(retrySite) && /chainVerified: existingVerified/.test(retrySite) && !/chainVerified: true/.test(meta),
        "[7] the resave is chain-verified only for a LIVE / GRADUATED row with its create signature — no call site passes chainVerified: true"
      );

      // [9] The dashboard routes are no wallet-clustering oracle.
      check(!/resolveAllWalletsForUser\(/.test(add) && /const paid = await resolveWalletForUser\(byUser, "solana"\)/.test(add), "[9] a Whitelist add by user approves the user's PAYOUT wallet only (planModeLeaves pays any approved wallet of theirs)");
      check(/const userId: string \| null = byUser;/.test(add) && /ownerOfWallet\(wallet\)/.test(add) && !/userId = await ownerOfWallet/.test(add), "[9] …a pasted wallet's owner is read only for the founder-set test — never stored on the row");
      check(!/ownerOfWallet|resolveAllWalletsForUser/.test(one), "[9] DELETE / PATCH a wallet never look up who owns it, nor that account's other wallets");
      check(/campaign\.mode === "OPEN" && !facts\.staged && !facts\.onchain && !facts\.scorer/.test(one) && /"NOT_A_PARTICIPANT"/.test(one), "[9] an Open removal needs a participant — the board's scorer wallet, a staged row or a member on chain — else 409 NOT_A_PARTICIPANT");
      check(/removed: 1 \}/.test(one) && /cleared: 1 \}/.test(one) && /written: 1 \}/.test(one) && /written: 1 \}/.test(add) && !/removed: wallets|cleared: targets|written: wallets/.test(one + add), "[9] write responses carry counts, never a wallet the caller did not send");
      const view = lib.slice(lib.indexOf("export async function buildPreLaunchView"), lib.indexOf("export async function ownerOfWallet"));
      check(view.length > 0 && !/wallet\.findMany|ownerOfWallet/.test(view) && /scorerWallets\(campaign\.mode, scores, lists, chain\.members\)/.test(view), "[9] the GET names a row only from its own userId or the board's scorer — never 'whoever owns the wallet'");
      check(/scorerWallets\(campaign\.mode, scores, lists, members\)/.test(lib) && /loadScorerWallets\(campaign, chain\.members\)/.test(one), "[9] …and the writes' 'is it on the board' test is the GET's own scorer rule");

      // [13]/[17] Not migrated is not available.
      const probeAt = check_.indexOf("preLaunchSchemaReady()");
      check(probeAt > 0 && probeAt < check_.indexOf("checkCampaignKeyAvailability({") && /error: "NOT_MIGRATED"[\s\S]{0,200}status: 503/.test(check_), "[13] the hashtag check answers 503 NOT_MIGRATED before any lookup while the 2026-10-17 SQL is missing — the pipeline stops before signing");

      // Resolve: a pasted wallet asks one question — is it mine?
      check(/walletResults = pasted\.map\(\(wallet\) => \(\{ wallet, self: myWallets\.has\(wallet\) \}\)\)/.test(resolve) && /rawHandles\.length \+ rawWallets\.length > MAX_HANDLES/.test(resolve), "resolve: `wallets` (≤ 20 with the handles) answers { wallet, self } and nothing else about a wallet");

      // [2]/[10] The pull: last-chance first, then round-robin; per tag the
      // head, then the carried intervals; a board then its stamp; the publish.
      // (Re-pinned 2026-10-17 by the follow-up to [2] and [10]: the
      // closing-soonest SQL order, the withheld `resumed` stamp and the
      // inline publish of every finished tag were the regressions; §10 models
      // the new behaviour, these pins hold the route to it.)
      check(
        /where: \{ activeUntil: \{ gt: now, lte: nextPull \} \},\s*orderBy: \[\{ activeUntil: "asc" \}, \{ lastPulledAt: \{ sort: "asc", nulls: "first" \} \}\]/.test(pull) &&
          /const nextPull = nextGrindPullStart\(now\)/.test(pull),
        "[2] the pull reads every LAST-CHANCE tag first (activeUntil ≤ the next scheduled pull start), closing soonest first"
      );
      check(
        /where: \{ activeUntil: \{ gt: nextPull \} \},\s*orderBy: \[\{ lastPulledAt: \{ sort: "asc", nulls: "first" \} \}, \{ activeUntil: "asc" \}\]/.test(pull) &&
          /\.sort\(grindPullOrder\(now\)\)/.test(pull),
        "[2] …then every other tag ROUND-ROBIN (never-pulled, then pulled longest ago), and the walk is grindPullOrder(now) — the order §10 models"
      );
      const loop = pull.slice(pull.indexOf("for (let i = 0; i < due.length; i++)"), pull.indexOf("for (const tag of dirty)"));
      const iBoard = loop.indexOf("await recomputeBoard(h.tag)");
      const iStamp = loop.indexOf("lastPulledAt: boardAt");
      const iPub = loop.indexOf("if (lastChance) snapshots.push(await publishFor(h.tag, h.mint))");
      check(iBoard > 0 && iStamp > iBoard && iPub > iStamp, "[10] per tag: its board lands, THEN its stamp, THEN (on its last-chance run) its publish — before the next tag is touched");
      check(
        /const plan = planGrindWalk\(h, now\)/.test(loop) && /for \(const seg of plan\.segments\)/.test(loop) && /const walk = settleGrindWalk\(plan, outcomes\)/.test(loop),
        "[10] each tag's walk is poll.ts's plan — the head, then the carried intervals, one page budget — settled by poll.ts"
      );
      check(
        /startTime: seg\.start,\s*endTime: seg\.end \?\? undefined,\s*cursor,\s*archive: seg\.archive/.test(loop) && /let cursor: string \| null = null;/.test(loop) && !/h\.lastCursor/.test(pull),
        "[10] every interval is its own bounded search (start_time / end_time) — X's next_token never outlives the run"
      );
      check(
        /lastCursor: walk\.lastCursor,/.test(loop) && /lastPulledAt: boardAt,/.test(loop) && !/resumed/.test(pull) && !/updateMany\(\{[^)]*lastPulledAt/.test(pull),
        "[10] every walked tag is stamped (its head mark) with its unread intervals — no withheld stamp, no end-of-run stamp"
      );
      check(
        /if \(at >= seg\.start\.getTime\(\) && \(out\.oldestRead === null \|\| at < out\.oldestRead\.getTime\(\)\)\)/.test(loop) &&
          loop.indexOf("out.oldestRead = p.postedAt") < loop.indexOf("if (tags.length === 0) continue;"),
        "[10] an interval's progress mark counts every post the search returned, before the unscored ones are skipped"
      );
      check(
        /if \(h\.kind === "MARKETING" && walk\.complete\) \{\s*if \(lastChance\) snapshots\.push\(await publishFor\(h\.tag, h\.mint\)\);\s*else publishLater\.push\(\{ tag: h\.tag, mint: h\.mint \}\);/.test(loop) &&
          /const lastChance = isLastChancePull\(h\.activeUntil, now\)/.test(loop) &&
          /runTagSnapshot\(tag, mint, \{ now: new Date\(\), io, campaigns \}\)/.test(pull),
        "[2] a finished MARKETING board is published inline (poll.ts runTagSnapshot) only on its LAST-CHANCE run; the others wait for the walk phase to end"
      );
      const tail = pull.slice(pull.indexOf("for (const tag of dirty)"), pull.indexOf("return NextResponse.json({\n    ok: true"));
      check(
        tail.indexOf("for (let i = 0; i < publishLater.length; i++)") > tail.indexOf("prisma.xPostObservation.updateMany(") &&
          /if \(Date\.now\(\) >= deadline\) \{\s*publishNotReached\.push\(/.test(tail) &&
          /console\.warn\([\s\S]{0,160}left to the 7 PM poll: \$\{nameTags\(publishNotReached\)\}/.test(tail) &&
          /publishNotReached,\s*errors,/.test(pull),
        "[2] the deferred publishes run after every walk, board and the freeze, inside the run's budget; what they do not reach is named (publishNotReached + a warning) — no silent cap"
      );
      check(
        /leaveUnwalked\(due\.slice\(i\), `tag budget spent/.test(loop) &&
          /leaveUnwalked\(due\.slice\(i \+ 1\), `rate-limited/.test(loop) &&
          /isLastChancePull\(t\.activeUntil, now\)[\s\S]{0,400}this run was their last chance to publish/.test(pull),
        "[2] tags left unwalked (the budget, a rate limit, a credits stop) are named, and a last-chance one loudly"
      );
      check(
        /if \(e instanceof XRequestRejectedError\) \{[\s\S]*?rejected: \{ status: e\.status, detail: e\.detail \}[\s\S]*?continue;\s*\}\s*throw e;/.test(loop) &&
          /rejected: results\.filter\(\(r\) => r\.rejected\)\.length/.test(pull),
        "[2026-10-18] X refusing ONE tag's search (XRequestRejectedError: a 4xx but 401 / 402 / 429) skips that tag — named in its result and totals.rejected — and the walk goes on; everything else still rethrows (§10 runs it)"
      );
      check(!/planModeLeaves\(|buildSnapshot\(|publishSnapshot\(|capSnapshotLeaves\(/.test(pull), "[2] …and the pull has no snapshot code of its own — one implementation");
      check(loop.indexOf("Date.now() >= deadline") > 0 && loop.indexOf("Date.now() >= deadline") < loop.indexOf("await searchHashtag("), "[2] no tag is started past TAG_PHASE_BUDGET_MS (the platform never kills a run between a board and its stamp)");
      check(pull.indexOf("repaired.push(await publishFor(") > 0 && pull.indexOf("repaired.push(await publishFor(") < pull.indexOf("const nextPull = nextGrindPullStart(now)"), "[2] a hashtag campaign missing its registry row is given one (the step's chain-backed sync) BEFORE the due list is read");
      {
        // The route's header says the ceiling plainly, in the constant's own figure.
        const rawPull = readFileSync(join(ROOT, "src/app/api/grind/cron/pull/route.ts"), "utf8");
        const fig = poll.GRIND_TAG_DAILY_CEILING.toLocaleString("en-US");
        check(
          rawPull.includes(`ABOVE ~${fig} POSTS A DAY, SUSTAINED, NO ORDER OF`) && rawPull.includes(`GRIND_TAG_DAILY_CEILING ≈ ${fig}`) && /founder's\s*\/\/\s*read-budget decision \(X_AUTHORIZATION_SPEC §8, §5\.3\)/.test(rawPull),
          `[10] the pull's header names the per-tag ceiling (${fig} posts/day, from the constant) and whose decision lifting it is`
        );
      }
      const tagStep = pollCode.slice(pollCode.indexOf("export async function runTagSnapshot"));
      check(/await snapshotCampaign\(campaign, now, io, summary\)/.test(tagStep.slice(0, tagStep.indexOf("\n}\n"))), "[2] runTagSnapshot is snapshotCampaign — the 7 PM run's step, not a copy");
    }
    // ── hashtag.ts ≡ resolveTags (the module says a gate proves it) ──
    {
      const hashtag = await import("../src/lib/marketing/hashtag");
      const grindScoring = await import("../src/lib/grind/scoring");
      const corpus = ["#MyCoin", "##Double", "mycoin", "MYCOIN", "#a_b_1", "#Ünïcode", "#İSTANBUL", "#ß", "#", "", "###", "#ＦＵＬＬ", "# space", "#2026", "#mixed_Case_99"];
      const drift: string[] = [];
      for (const raw of corpus) {
        const stored = hashtag.stripHashtag(raw);
        // resolveTags returns its own normal form only when the registry
        // holds it — so a registry of exactly stripHashtag's form proves the
        // two transforms agree on this input.
        const got = grindScoring.resolveTags([raw], new Set([stored]));
        if (stored !== "" && (got.length !== 1 || got[0] !== stored)) drift.push(raw);
        if (grindScoring.resolveTags([raw], new Set([`${stored}x`])).length !== 0) drift.push(`${raw} (false match)`);
      }
      eq(drift, [], `stripHashtag ≡ resolveTags' transform over ${corpus.length} inputs (leading #s, case, Unicode) — the registry key the composer checks is the key the pull scores`);
      for (const raw of corpus) {
        const v = hashtag.inspectHashtag(raw);
        if (v.ok && grindScoring.resolveTags([raw], new Set([v.tag])).join() !== v.tag) drift.push(raw);
      }
      eq(drift, [], "…and every hashtag inspectHashtag accepts is scored under exactly its stored form");
    }
    // ── The X callback's binding branches (§3.5), statically ──
    {
      const cb = stripComments(readFileSync(join(ROOT, "src/app/api/x/callback/route.ts"), "utf8"));
      const tx = cb.slice(cb.indexOf("outcome = await prisma.$transaction(async (tx) => {"), cb.indexOf('return "connected" as const;'));
      const firstWrite = Math.min(
        ...["tx.xAccount.delete(", "tx.xAccount.upsert(", "tx.xAccountLink.create(", "tx.xAccountLink.update(", "tx.grindScore.updateMany("].map((w) => {
          const i = tx.indexOf(w);
          return i < 0 ? Number.MAX_SAFE_INTEGER : i;
        })
      );
      const iBound = tx.indexOf('if (linkMine && linkMine.xUserId !== xme.id) return "bound_to_other_x" as const;');
      const iTheirs = tx.indexOf('if (linkX && linkX.userId !== me.id) return "already_linked" as const;');
      const iByX = tx.indexOf('if (byX && byX.userId !== me.id) return "already_linked" as const;');
      check(tx.length > 0 && iBound > 0 && iBound < firstWrite && firstWrite < Number.MAX_SAFE_INTEGER, "X callback: a live or unlinked link to a DIFFERENT X account is refused bound_to_other_x before any write");
      check(iTheirs > 0 && iTheirs < firstWrite && iByX > 0 && iByX < firstWrite, "X callback: another account's link, or another account's XAccount (revoked or not), for this X account is already_linked before any write — no revoked-move");
      const caught = cb.slice(cb.indexOf("} catch (e) {", cb.indexOf("outcome = await prisma.$transaction")));
      check(/e\.code === "P2002"[\s\S]*classifyBindingRace\(me\.id, xme\.id\)[\s\S]*if \(raced\) return finish\(raced\);/.test(caught) && caught.indexOf("classifyBindingRace(") < caught.indexOf('fail("storage")'), "X callback: a P2002 is classified from the binding before any storage answer");
      const race = cb.slice(cb.indexOf("async function classifyBindingRace"));
      check(/xAccountLink\.findUnique\(\{ where: \{ userId \}/.test(race) && /xAccountLink\.findUnique\(\{ where: \{ xUserId \}/.test(race) && /"bound_to_other_x"/.test(race) && /"already_linked"/.test(race) && /"connected"/.test(race), "X callback: …reading BOTH XAccountLink indexes, so a race on either maps to bound_to_other_x / already_linked / connected, never to storage");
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
      // Widened 2026-10-17 (the retitle's copy audit): every way the copy used
      // to say the unclaimed share goes back to the founder.
      check(
        !/reverts? to the founder|returned to the founder|returns? to (?:your|its) wallet|share returns to it|return the vault to your wallet|nothing is burned/i.test(corpus),
        "and no marketing copy still says the allocation reverts or returns to the founder — both paths burn (O11)"
      );
      // The directive's own sentence, built from the constants in the composer.
      const { THRESHOLD_BURN_SENTENCE } = await import("../src/components/marketing/MarketingAllocationConfig");
      eq(
        THRESHOLD_BURN_SENTENCE,
        "Every one percent carries a five-wallet minimum threshold that must be met, or that allocation burns and supply reverts to one billion.",
        "THRESHOLD_BURN_SENTENCE is the founder's directive sentence, exactly"
      );
    }
  }
  // ── 11 (2026-10-17, integration): the composer's curated story, the
  // dashboard's empty whitelist and its rows, the claim's NOT_RECORDED ──
  // docs/pre-launch-marketing-2026-10-17.md §3.4–§3.7, the build review's
  // [5] [12] [13], and what the integration's UI pass changed: a founder-
  // curated allocation that failed to register is registered from the
  // dashboard (founder §5.11), so the composer's after-mint copy now names
  // that recovery; the claim client has a NOT_RECORDED state; a row without a
  // username no longer claims "No Sigma account". Decisions are EXECUTED —
  // the composer's pure helpers are module-private in a client component
  // this gate cannot import, so they are lifted out of the source by the
  // compiler's parser and run; the dashboard helpers and the claim client are
  // imported. A sentence is pinned verbatim only where it IS the promise.
  {
    console.log("  ── 11 (integration): the curated after-mint story, the empty whitelist, the not-recorded claim ──");
    // The exact stripper (scripts/lib/strip-comments.mjs), not §11's local
    // regex — new pins should not inherit the failure that module documents.
    const { stripComments: exactStrip } = require("./lib/strip-comments.mjs") as { stripComments: (src: string, p?: string) => string };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tsc: any = require("typescript");
    const codeOf = (rel: string) => exactStrip(readFileSync(join(ROOT, rel), "utf8"), rel);
    /** Lift named top-level-or-nested declarations out of a source file and
     *  run them: `deps` are the free names they read (imports, `fetch`). */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lift = (rel: string, names: string[], deps: Record<string, unknown> = {}): Record<string, any> => {
      const abs = join(ROOT, rel);
      const sf = tsc.createSourceFile(abs, readFileSync(abs, "utf8"), tsc.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? tsc.ScriptKind.TSX : tsc.ScriptKind.TS);
      const found = new Map<string, string>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const visit = (n: any) => {
        if (tsc.isFunctionDeclaration(n) && n.name && names.includes(n.name.text) && !found.has(n.name.text)) found.set(n.name.text, n.getText(sf));
        else if (tsc.isVariableStatement(n)) {
          for (const d of n.declarationList.declarations) {
            if (tsc.isIdentifier(d.name) && names.includes(d.name.text) && !found.has(d.name.text)) found.set(d.name.text, n.getText(sf));
          }
        }
        tsc.forEachChild(n, visit);
      };
      visit(sf);
      const missing = names.filter((x) => !found.has(x));
      if (missing.length > 0) throw new Error(`${rel}: ${missing.join(", ")} not found`);
      const src = names.map((x) => (found.get(x) as string).replace(/^export\s+/, "")).join("\n");
      const js = tsc.transpileModule(src, { compilerOptions: { target: tsc.ScriptTarget.ES2020, module: tsc.ModuleKind.None, jsx: tsc.JsxEmit.React } }).outputText;
      return new Function(...Object.keys(deps), `${js}\nreturn { ${names.join(", ")} };`)(...Object.values(deps));
    };
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const LCI = "src/components/launchpad/LaunchCreateInline.tsx";
    const lci = codeOf(LCI);

    // [13] The composer's after-mint refusals: a curated campaign never has a
    // hashtag, so its copy never promises one, and every recoverable refusal
    // names the dashboard's registration — which the register route below
    // really performs.
    try {
      const { marketingRefusalCopy: copy, CURATED_NOT_REGISTERED_AFTER_MINT } = lift(LCI, ["CURATED_RECOVERY", "CURATED_NOT_REGISTERED_AFTER_MINT", "marketingRefusalCopy"]);
      eq(
        CURATED_NOT_REGISTERED_AFTER_MINT,
        "Your slices were not signed — register it from your dashboard, add the slices and publish before the window closes, or the allocation burns.",
        "[13] CURATED_NOT_REGISTERED_AFTER_MINT is the recovery as built (founder §5.11: register from the dashboard, add the slices, publish)"
      );
      const CODES = ["HASHTAG_TAKEN", "TICKER_TAKEN", "INVALID_HASHTAG", "HASHTAG_CHECK_FAILED", "INVALID_SLICES", "INVALID_MODE", "NOT_MIGRATED"];
      // A curated registration carries no hashtag (campaigns.ts
      // registerMarketingCampaign), so neither the hashtag's format nor its
      // index can refuse one: these are the after-mint codes it CAN answer.
      const CURATED_REACHABLE = ["TICKER_TAKEN", "HASHTAG_CHECK_FAILED", "INVALID_SLICES", "INVALID_MODE", "NOT_MIGRATED"];
      const after = (c: string, curated: boolean): string => copy(c, "after-mint", curated) ?? "";
      eq(CODES.filter((c) => after(c, true) === ""), [], "[13] every after-mint code has a curated sentence");
      eq(CODES.filter((c) => /different hashtag|another hashtag|pick another|under a hashtag/i.test(after(c, true))), [], "[13] no curated after-mint sentence promises a hashtag — a curated campaign never has one");
      eq(CURATED_REACHABLE.filter((c) => /hashtag/i.test(after(c, true))), [], "[13] …and the codes a curated registration can answer never mention a hashtag at all");
      eq(
        CURATED_REACHABLE.filter((c) => c !== "TICKER_TAKEN" && !/register it from your dashboard, add the slices and publish before the window closes, or the allocation burns/.test(after(c, true))),
        [],
        "[13] …each recoverable one names the dashboard's registration, the slices and the publish, before the window closes"
      );
      check(
        !/dashboard/i.test(after("TICKER_TAKEN", true)) && /burns when the window closes/.test(after("TICKER_TAKEN", true)),
        "[13] …TICKER_TAKEN alone offers no recovery: the register route checks the ticker in every mode, so it says the allocation burns",
        after("TICKER_TAKEN", true)
      );
      eq(
        CODES.filter((c) => c !== "TICKER_TAKEN" && !/dashboard/.test(after(c, false))),
        [],
        "[13] a farmed after-mint refusal (INVALID_MODE included) names the dashboard's registration — none says nothing can be done"
      );
      const before = (c: string, curated: boolean) => copy(c, "before-signing", curated);
      eq(
        CODES.map((c) => [c, before(c, false) === null ? "null" : /[Nn]othing was signed/.test(before(c, false) as string) ? "unsigned" : "?"]),
        [["HASHTAG_TAKEN", "unsigned"], ["TICKER_TAKEN", "unsigned"], ["INVALID_HASHTAG", "unsigned"], ["HASHTAG_CHECK_FAILED", "unsigned"], ["INVALID_SLICES", "null"], ["INVALID_MODE", "null"], ["NOT_MIGRATED", "null"]],
        "[13] before signing, the pipeline's four codes each say nothing was signed; the after-mint-only three are null"
      );
      check(copy("SOMETHING_ELSE", "after-mint", true) === null && copy(undefined, "before-signing", false) === null, "[13] an unknown code is null — the caller shows the route's own reason, never a guess");
    } catch (e) {
      check(false, "[13] the composer's marketingRefusalCopy lifts and runs", e instanceof Error ? e.message : String(e));
    }
    check(!/can only be registered when the coin is created/.test(lci), "[13] the retired 'can only be registered when the coin is created' is gone from the composer");
    check(/marketingRefusalCopy\(success\.marketing\.reason, "after-mint", success\.marketingCurated === true\)/.test(lci), "[13] the success pane words a curated launch's refusal with the curated story");
    {
      const reg = codeOf("src/app/api/launchpad/[mint]/pre-launch/register/route.ts");
      check(
        /const curated = allocation\.curated;/.test(reg) &&
          /if \(!curated\) \{[\s\S]{0,200}inspectHashtag\(/.test(reg) &&
          /mode: curated \? "CURATED" : "OPEN"/.test(reg) &&
          /hashtag,\s*slices: curated \? \[\] : null,/.test(reg),
        "[13] the register route takes the shape from the chain and registers a curated allocation CURATED, with no hashtag and no slices yet — the recovery the composer names is real"
      );
      const iFree = reg.indexOf("checkCampaignKeyAvailability({ ticker: auth.launch.ticker, tag: hashtag })");
      check(iFree > 0 && iFree < reg.indexOf("registerMarketingCampaign("), "[13] …and checks the ticker before it registers, in every mode — so a taken ticker has no recovery there, as TICKER_TAKEN says");
    }

    // [5] The composer refuses a pasted wallet of the creator's own BEFORE
    // signing: resolve's `walletResults` answer it, executed against a stub.
    try {
      const { normalizeHandle } = await import("../src/lib/launchpad/whitelist");
      const calls: { url: string; body: { handles?: string[]; wallets?: string[] } }[] = [];
      let respond: (body: { handles?: string[]; wallets?: string[] }) => Response = () => json(500, {});
      const stubFetch = async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        calls.push({ url, body });
        return respond(body);
      };
      const { resolveSliceRecipients } = lift(LCI, ["RESOLVE_BATCH", "resolveSliceRecipients"], { normalizeHandle, fetch: stubFetch });
      const MINE = pk(0x51), THEIRS = pk(0x52), SILENT = pk(0x53), ODD = pk(0x54);
      respond = (b) =>
        json(200, {
          results: (b.handles ?? []).map((handle) => ({ handle, wallet: pk(0x60), self: false })),
          walletResults: [{ wallet: MINE, self: true }, { wallet: THEIRS, self: false }, { wallet: ODD, self: "no" }],
        });
      const r = await resolveSliceRecipients(["alice"], [MINE, THEIRS, SILENT, ODD]);
      check(
        calls.length === 1 && calls[0].url === "/api/marketing/resolve" && ser(calls[0].body.wallets) === ser([MINE, THEIRS, SILENT, ODD]) && ser(calls[0].body.handles) === ser(["alice"]),
        "[5] pasted slice wallets go to POST /api/marketing/resolve as `wallets`, beside the handles"
      );
      eq(
        [r.wallets[MINE]?.status, r.wallets[THEIRS]?.status, r.wallets[SILENT]?.status, r.wallets[ODD]?.status, r.handles.alice?.status],
        ["self", "ok", "error", "error", "ok"],
        "[5] …read back from walletResults: one of mine → self (refused), not mine → ok, unanswered or malformed → UNCHECKED, never ok"
      );
      calls.length = 0;
      await resolveSliceRecipients(["bob"], []);
      check(calls.length === 1 && !("wallets" in calls[0].body), "[5] …no `wallets` key when nothing was pasted");
      respond = () => json(401, { error: "UNAUTHORIZED" });
      check((await resolveSliceRecipients([], [THEIRS])).wallets[THEIRS]?.status === "error", "[5] …a 401 leaves a pasted wallet unchecked");
      respond = () => {
        throw new Error("network down");
      };
      check((await resolveSliceRecipients([], [THEIRS])).wallets[THEIRS]?.status === "error", "[5] …and so does a transport failure");
      calls.length = 0;
      respond = (b) => json(200, { results: [], walletResults: (b.wallets ?? []).map((wallet) => ({ wallet, self: false })) });
      const many = Array.from({ length: 25 }, (_, i) => pk(0x80 + i));
      const m = await resolveSliceRecipients([], many);
      check(
        calls.length === 2 && calls.every((c) => (c.body.handles?.length ?? 0) + (c.body.wallets?.length ?? 0) <= 20) && many.every((w) => m.wallets[w]?.status === "ok"),
        "[5] …in batches the route accepts (≤ 20 handles + wallets a call), every wallet answered"
      );
    } catch (e) {
      check(false, "[5] the composer's resolveSliceRecipients lifts and runs", e instanceof Error ? e.message : String(e));
    }
    check(
      /if \(!issue && wallet && !handle\) \{\s*const chk = walletChecks\[wallet\];\s*if \(!chk \|\| chk\.status === "checking"\) resolving = true;\s*else if \(chk\.status === "self"\)/.test(lci) &&
        /const slicesValid =\s*sliceViews\.length > 0 &&\s*!slicesResolving &&/.test(lci),
      "[5] a pasted wallet's row is not valid until checked, is refused when it is the creator's, and Create waits for it"
    );
    {
      const iFresh = lci.indexOf("const fresh = await resolveSliceRecipients(handles, pasted);");
      const iOwn = lci.indexOf('const own = pasted.filter((w) => fresh.wallets[w]?.status === "self");');
      const iPipe = lci.indexOf("await runFairLaunchPipeline(");
      const stop = lci.slice(iOwn, iPipe);
      check(
        /const pasted = Array\.from\(\s*new Set\(curatedSlices\.flatMap\(\(sl\) => \(sl\.handle \? \[\] : \[sl\.wallet\]\)\)\)\s*\);/.test(lci) &&
          iFresh > 0 && iOwn > iFresh && iPipe > iOwn &&
          /const unchecked = pasted\.filter\(\(w\) => fresh\.wallets\[w\]\?\.status !== "ok" && fresh\.wallets\[w\]\?\.status !== "self"\);/.test(stop) &&
          /if \(moved\.length > 0 \|\| own\.length > 0 \|\| unchecked\.length > 0\) \{[\s\S]*?setSubmitting\(false\);\s*return;/.test(stop),
        "[5] submit asks again for every pasted wallet BEFORE the pipeline, and stops on an own or unchecked one — before any signature"
      );
      check((lci.match(/runFairLaunchPipeline\(/g) ?? []).length === 1, "[5] …and that is the composer's only pipeline call");
    }

    // [12] The dashboard: an empty Whitelist is a list to build, and the
    // burn line says what the chain counts.
    const SEC = "src/components/dashboard/PreLaunchCampaignSection.tsx";
    const sec = codeOf(SEC);
    check(
      /const emptyList = toWhitelist && approvable === 0;/.test(sec) && /const switchBlock = emptyList \? "Add at least one wallet, then save on chain\." : signBlock;/.test(sec),
      "[12] an empty Whitelist is a list to build: the drift banner's switch waits for an approved wallet and asks for one"
    );
    const client = await import("../src/lib/dashboard/preLaunchClient");
    const dash = await import("../src/lib/dashboard/preLaunch");
    type Detail = import("../src/lib/dashboard/types").PreLaunchDetailVM;
    type Row = import("../src/lib/dashboard/types").PreLaunchRowVM;
    const rowOf = (o: Partial<Row>): Row => ({ wallet: pk(0x70), userId: null, username: null, avatarUrl: null, points: null, desired: null, onchain: null, sliceBps: null, claimedRaw: null, source: null, ...o });
    const detailOf = (c: Partial<Detail["campaign"]> = {}, rows: Row[] = []): Detail => ({
      campaign: {
        id: "c1", mode: "OPEN", hashtag: "dogeszn", ticker: "DOGE", allocationBps: 500, thresholdWallets: 25, windowSeconds: 7 * 86_400,
        launchAt: null, claimEnd: null, status: "FUNDED", founderWallet: null, gate: null, drift: null, thresholdMet: false, settled: false,
        wouldBeLeaves: 0, wouldBeCut: 0, curated: null, ...c,
      },
      rows,
      pendingMemberWrites: [],
    });
    check(!/WHITELIST_EMPTY/.test(codeOf("src/lib/dashboard/preLaunchClient.ts")), "[12] the demo twin never refuses an empty whitelist");
    {
      const empty = client.demoPreLaunchApi(detailOf());
      const w = await empty.setIntent("WHITELIST");
      const l = await empty.load();
      check(
        w.ok && l.kind === "ok" && l.detail.campaign.mode === "WHITELIST" && l.detail.campaign.drift === "GATE_NOT_ON_CHAIN" && l.detail.rows.length === 0,
        "[12] EXECUTED: an Open campaign nobody earned on flips to Whitelist with an empty list, drift GATE_NOT_ON_CHAIN until a wallet is added and the switch signed"
      );
      const drift: string[] = [];
      for (const intent of ["OPEN", "WHITELIST"] as const) {
        for (const gate of [null, { mode: "OPEN" as const, approvedCount: 0, version: 1 }, { mode: "WHITELIST" as const, approvedCount: 2, version: 3 }]) {
          const api = client.demoPreLaunchApi(detailOf({ gate }));
          await api.setIntent(intent);
          const got = await api.load();
          const want = poll.gateDrift(intent, gate);
          if (got.kind !== "ok" || got.detail.campaign.drift !== want) drift.push(`${intent} vs ${gate?.mode ?? "absent"}: ${got.kind === "ok" ? got.detail.campaign.drift : got.kind}, want ${want}`);
        }
      }
      eq(drift, [], "[12] …the twin's drift is poll.ts gateDrift(intent, gate) for every intent and gate");
      const A = pk(0x71), B = pk(0x72), C = pk(0x73), D = pk(0x74), E = pk(0x75);
      const seeded = client.demoPreLaunchApi(
        detailOf({}, [
          rowOf({ wallet: A, points: 10 }),
          rowOf({ wallet: B, points: 5, desired: "REMOVED" }),
          rowOf({ wallet: C, points: 0 }),
          rowOf({ wallet: D, points: 3, desired: "CLEARED" }),
          rowOf({ wallet: E, points: 7, onchain: "REMOVED" }),
        ])
      );
      await seeded.setIntent("WHITELIST");
      const s = await seeded.load();
      eq(
        s.kind === "ok" ? s.detail.rows.map((x) => x.desired) : null,
        ["APPROVED", "REMOVED", null, "APPROVED", null],
        "[12] …and seeds like the route: earned rows with no staged status (or CLEARED) become APPROVED; a removal — staged or on chain — stays"
      );
      // An Open list is added to as well (founder, 2026-12-25), EXECUTED on the
      // twin with the page's own signing rule: an add there waits for nothing,
      // unless the chain holds the wallet removed; taken off again it is
      // nobody's row; and it is on the list if the list turns to Whitelist.
      {
        const open = client.demoPreLaunchApi(detailOf({}, [rowOf({ wallet: A, points: 10 }), rowOf({ wallet: E, points: 7, desired: "REMOVED", onchain: "REMOVED" })]));
        const now = async () => {
          const got = await open.load();
          if (got.kind !== "ok") throw new Error(got.kind);
          const { writes, withheld } = dash.memberWritesOnScreen(got.detail, got.detail.rows, { allowApprovals: got.detail.campaign.mode === "WHITELIST" });
          return { rows: got.detail.rows.map((x) => [x.wallet, x.desired]), writes, withheld: withheld.length };
        };
        const added = await open.add({ wallet: B });
        eq([added.ok, await now()], [true, { rows: [[A, null], [E, "REMOVED"], [B, "APPROVED"]], writes: [], withheld: 0 }], "Open, EXECUTED: a wallet can be added, and nothing waits to be signed for it");
        await open.add({ wallet: E });
        eq((await now()).writes, [{ wallet: E, status: "APPROVED" }], "…added over a removal the chain holds, the founder's own write lifts it");
        await open.remove(B);
        eq((await now()).rows.map((x) => x[0]), [A, E], "…taken off again, it is nobody's row and nobody is banned");
        await open.add({ wallet: B });
        await open.setIntent("WHITELIST");
        eq((await now()).writes.map((w) => [w.wallet, w.status]).sort(), [[A, "APPROVED"], [E, "APPROVED"], [B, "APPROVED"]].sort(), "…and it is approved with the rest when the list turns to Whitelist");
        // A server that names an approval in Open anyway is not signed for.
        const asked = detailOf({}, [rowOf({ wallet: B, desired: "APPROVED" })]);
        asked.pendingMemberWrites = [{ wallet: B, status: "APPROVED" }];
        const kept = dash.memberWritesOnScreen(asked, asked.rows, { allowApprovals: false });
        eq([kept.writes.length, kept.withheld.length], [0, 1], "…an approval the server lists in Open over nothing removed is withheld, never signed");
      }
      // Whitelist in one go, EXECUTED: the phone's slide (founder, 2026-12-25:
      // "no one accidentally saves changes they don't want"). Picking it writes
      // nothing; the slide signs for the wallets that were on screen and no
      // others; and one that stops part-way leaves the list Open, never between
      // the two, where the daily run publishes nothing.
      {
        const start = async (stop: "members" | "mode" | "answer" | null, late = false) => {
          const twin = client.demoPreLaunchApi(
            detailOf({}, [rowOf({ wallet: A, points: 10 }), rowOf({ wallet: B, points: 5, desired: "REMOVED" }), rowOf({ wallet: C, points: 0 })])
          );
          const drawn = await twin.load();
          if (drawn.kind !== "ok") throw new Error(drawn.kind);
          const before = JSON.stringify(drawn.detail);
          const shown = dash.asWhitelist(drawn.detail);
          if (late) await twin.add({ wallet: D });
          const signed: string[] = [];
          const signs: import("../src/lib/dashboard/preLaunchClient").PreLaunchSigns = {
            members: async (w) => {
              if (stop === "members") throw new Error("declined");
              signed.push(...w.map((x) => `${x.wallet} ${x.status}`));
              return twin.rehearsal!.members(w);
            },
            mode: async (m, v) => {
              if (stop === "mode") throw new Error("declined");
              signed.push(m);
              await twin.rehearsal!.mode(m, v);
              if (stop === "answer") throw new Error("no answer");
            },
            slices: async () => "",
          };
          const did = await client.turnOnWhitelist({ api: twin, signs, shown: shown.rows }).then(
            (r) => (r.ok ? "on" : r.code),
            (e: Error) => e.message
          );
          const after = await twin.load();
          if (after.kind !== "ok") throw new Error(after.kind);
          return { untouched: JSON.stringify(drawn.detail) === before, did, signed, intent: after.detail.campaign.mode, chain: dash.enforcedMode(after.detail) };
        };
        eq(
          await start(null),
          { untouched: true, did: "on", signed: [`${A} APPROVED`, `${B} REMOVED`, "WHITELIST"], intent: "WHITELIST", chain: "WHITELIST" },
          "Whitelist in one go, EXECUTED: who earned is approved, a removal stays one, then the switch"
        );
        eq((await start(null, true)).signed.some((x) => x.startsWith(D)), false, "…somebody added since the list was drawn is not signed for");
        for (const stop of ["members", "mode"] as const) {
          const r = await start(stop);
          eq([r.did, r.intent, r.chain], ["declined", "OPEN", "OPEN"], `…a declined ${stop} signature leaves it Open on both sides`);
        }
        const lost = await start("answer");
        eq([lost.did, lost.intent, lost.chain], ["on", "WHITELIST", "WHITELIST"], "…and one whose answer was lost stands, because the chain says it landed");
        const last = detailOf({ gate: { mode: "OPEN", approvedCount: 1, version: 1 } }, [rowOf({ wallet: A, desired: "REMOVED", onchain: "APPROVED" })]);
        eq(dash.approvedAfter(last, [{ wallet: A, status: "REMOVED" }]), 0, "…taking the last approved wallet off leaves none, and the switch is not offered");
      }
      const cur = client.demoPreLaunchApi(detailOf({ mode: "CURATED", hashtag: null, thresholdWallets: 0 }));
      const locked = await cur.setIntent("OPEN");
      check(!locked.ok && locked.code === "MODE_LOCKED", "[12] …a founder-curated allocation has no switch (MODE_LOCKED)");
    }
    {
      const now = Date.parse("2026-10-17T00:00:00Z");
      const end = "2026-10-20T00:00:00Z";
      const at = dash.formatWhen(end);
      const burn = (o: Partial<Parameters<typeof dash.burnStatus>[0]> = {}, t = now) =>
        dash.burnStatus({ settled: false, thresholdMet: false, claimEnd: end, thresholdWallets: 10, mode: "OPEN", ...o }, t);
      const unmet = { tone: "warn", text: `Burns at ${at} unless 10 wallets have earned by the last daily snapshot before then.` };
      eq([burn(), burn({ mode: "WHITELIST" })], [unmet, unmet], "[12] burnStatus, EXECUTED: an unmet Open / Whitelist threshold names the last daily snapshot as the deadline — the chain counts published snapshots, not points earned after them");
      eq(burn({ mode: "CURATED", thresholdWallets: 0 }), { tone: "warn", text: `Burns at ${at} unless your slices are published by then.` }, "[12] …an unpublished curated allocation burns unless the founder publishes");
      check(burn({}, Date.parse(end)).tone === "warn" && /burns/.test(burn({}, Date.parse(end)).text), "[12] …a window closed short says the whole allocation burns");
      eq(burn({ settled: true }), { tone: "done", text: "Burned — supply is back to 1,000,000,000." }, "[12] …a settled, unmet allocation: supply is back to one billion");
      check(burn({ settled: null }).tone === "info" && burn({ thresholdMet: null }).tone === "info", "[12] …and an unreadable allocation is 'unknown', never a guess");
    }

    // The integration's own: NOT_RECORDED, the curated registration, the rows.
    {
      const claimMod = await import("../src/lib/marketing/client/claim");
      eq(
        claimMod.NOT_RECORDED_CLAIM_COPY,
        "The founder's slices are published on chain — Sigma records them by the next nightly run; check back then.",
        "NOT_RECORDED_CLAIM_COPY is one sentence, verbatim, on every claim surface (true because [6] reconciles a curated record on every poll run)"
      );
      const realFetch = globalThis.fetch;
      try {
        const mapped: string[] = [];
        for (const error of ["NOT_RECORDED", "NO_SNAPSHOT", "NOT_IN_SNAPSHOT", "NOT_FOUND"]) {
          globalThis.fetch = (async () => json(404, { error })) as unknown as typeof fetch;
          // A throw is recorded, not propagated — a mapping that broke must
          // read as this check failing, not as the gate crashing.
          mapped.push(await claimMod.fetchClaimProof("DOGE", pk(1)).then((x) => x.kind, (e: unknown) => `threw ${e instanceof Error ? e.message : String(e)}`));
        }
        eq(mapped, ["not_recorded", "no_snapshot", "not_in_snapshot", "not_found"], "fetchClaimProof, EXECUTED: a 404 NOT_RECORDED is its own named state (published on chain, not yet recorded), beside the three it had");
        globalThis.fetch = (async () => json(404, { error: "SOMETHING_ELSE" })) as unknown as typeof fetch;
        await throws(() => claimMod.fetchClaimProof("DOGE", pk(1)), "…and an unnamed 404 still throws — never read as excluded");
      } finally {
        globalThis.fetch = realFetch;
      }
      const proofRoute = codeOf("src/app/api/marketing/proof/route.ts");
      const iRoot = proofRoute.indexOf("where: { campaignId: campaign.id, root: chainRoot }");
      const iNr = proofRoute.indexOf('if (!snapshot) return NextResponse.json({ error: "NOT_RECORDED" }, { status: 404 });');
      check(iRoot > 0 && iNr > iRoot && proofRoute.slice(iRoot, iNr).length < 300, "the proof route answers 404 NOT_RECORDED only for a curated root the chain holds that Sigma has not recorded");
    }
    {
      const rc = sec.slice(sec.indexOf("function RegisterCampaign("));
      const iCurated = rc.indexOf("if (curated) {");
      const iInput = rc.indexOf('aria-label="Campaign hashtag"');
      check(
        /const curated = summary\.curated === true;/.test(rc) && iCurated > 0 && iInput > iCurated &&
          /const hashtag = curated \? null : tag;/.test(rc) && /await api\.register\(hashtag\)/.test(rc),
        "the dashboard's registration has a founder-curated branch: it returns before the hashtag field and registers with null"
      );
      check(/const key = closed \? null : curated \? `\$\{ticker\}\|` : tag \? `\$\{ticker\}\|\$\{tag\}` : null;/.test(rc), "…its live availability check is ticker-only (the ticker index applies in every mode, §4)");
      check(
        /const a = decodeMarketingAllocationAccount\(info\.data\);[\s\S]{0,400}curated: a\.curated,/.test(codeOf("src/components/dashboard/ManagedListsSection.tsx")),
        "…and which branch shows is the allocation's shape read from the chain (threshold 0 ⇔ curated)"
      );
      const sent: { url: string; method?: string; body?: string }[] = [];
      const realFetch = globalThis.fetch;
      try {
        globalThis.fetch = (async (url: string, init: RequestInit) => {
          sent.push({ url, method: init.method, body: init.body as string | undefined });
          return json(200, { ok: true });
        }) as unknown as typeof fetch;
        const api = client.preLaunchApiFor(pk(7));
        await api.register(null);
        await api.register("dogeszn");
      } finally {
        globalThis.fetch = realFetch;
      }
      eq(
        sent.map((x) => [x.url, x.method, x.body]),
        [
          [`/api/launchpad/${pk(7)}/pre-launch/register`, "POST", "{}"],
          [`/api/launchpad/${pk(7)}/pre-launch/register`, "POST", '{"hashtag":"dogeszn"}'],
        ],
        "…EXECUTED: register(null) posts {} — the route reads the shape from the chain — and a farmed one posts its hashtag"
      );
    }
    try {
      const { rowName, rowDetail } = lift(SEC, ["rowName", "rowDetail"], { shortWallet: dash.shortWallet });
      const W = pk(9);
      const short = dash.shortWallet(W);
      eq(
        [rowName({ username: null, wallet: W }), rowDetail({ username: null, wallet: W }, "120 pts"), rowName({ username: "kira", wallet: W }), rowDetail({ username: "kira", wallet: W }, "80 pts", null, false)],
        [short, "120 pts", "@kira", `${short} · 80 pts`],
        "rows, EXECUTED: no username → the short wallet, not repeated underneath; a handle → @handle with the short wallet underneath"
      );
    } catch (e) {
      check(false, "the section's rowName / rowDetail lift and run", e instanceof Error ? e.message : String(e));
    }
    check(!/No Sigma account/i.test(sec), "…and the section never says \"No Sigma account\" — since review [9] it does not look the owner up, so it cannot know");
    eq(
      [dash.preLaunchRefusalCopy("NOT_A_PARTICIPANT", "CURATED"), dash.preLaunchRefusalCopy("NOT_A_PARTICIPANT", "OPEN"), dash.preLaunchRefusalCopy("NOT_REMOVED") !== null],
      [null, "That wallet isn't on this campaign's board or list.", true],
      "the refusal table: NOT_A_PARTICIPANT on a curated list is null (the route's 'holds no slice' shows); an Open or Whitelist list names the board and the list, and no longer says the hashtag is the only way in; NOT_REMOVED has its sentence"
    );

    // ── Client fix pass (2026-10-17): NOT_MIGRATED is its own refusal, and a
    // curated creator is never told about a hashtag ──
    // Until the founder applies prisma/sql/2026-10-17-pre-launch-marketing.sql
    // the check route answers 503 { error: "NOT_MIGRATED" } ([13] above pins
    // the route). The pipeline read every non-200 as HASHTAG_CHECK_FAILED and
    // the composer worded that as "try again in a moment" — false for as long
    // as the SQL is missing — and told a Founder-curated creator about a
    // hashtag they never entered. EXECUTED: the pipeline's
    // checkMarketingAvailability is lifted out of the source and run against a
    // stubbed fetch; the composer's marketingRefusalCopy is lifted and run.
    try {
      const { normalizeHashtag } = await import("../src/lib/marketing/hashtag");
      class PipelineError extends Error {
        step: string;
        code: string;
        constructor(o: { step: string; code: string; message: string }) {
          super(o.message);
          this.step = o.step;
          this.code = o.code;
        }
      }
      let answer: () => Response = () => json(200, { available: true });
      const urls: string[] = [];
      const stubFetch = async (url: string) => {
        urls.push(url);
        return answer();
      };
      const PIPE = "src/lib/solana/launchPipeline.ts";
      const { checkMarketingAvailability, MARKETING_NOT_READY_MESSAGE } = lift(PIPE, ["MARKETING_NOT_READY_MESSAGE", "checkMarketingAvailability"], {
        normalizeHashtag,
        PipelineError,
        fetch: stubFetch,
      });
      eq(
        MARKETING_NOT_READY_MESSAGE,
        "Pre-launch marketing isn't available on Sigma yet — launch with it off, or try again once it is. Nothing was signed.",
        "MARKETING_NOT_READY's sentence, verbatim: not available yet, launch without it, nothing was signed — never 'try again in a moment'"
      );
      const OPEN = { bps: 500, windowSeconds: 86_400, mode: "OPEN", hashtag: "dogeszn", slices: null };
      const CURATED = { bps: 500, windowSeconds: 86_400 * 21, mode: "CURATED", hashtag: null, slices: [{ wallet: pk(0x81), points: 100 }] };
      const outcome = async (respond: () => Response, m: unknown): Promise<[string, string]> => {
        answer = respond;
        try {
          await checkMarketingAvailability("DOGE", m);
          return ["available", ""];
        } catch (e) {
          return e instanceof PipelineError ? [e.code, e.message] : ["threw", e instanceof Error ? e.message : String(e)];
        }
      };
      const notMigrated = () => json(503, { error: "NOT_MIGRATED", message: "Pre-launch marketing isn't set up on this deployment yet." });
      const [nmOpen, nmCurated] = [await outcome(notMigrated, OPEN), await outcome(notMigrated, CURATED)];
      eq(
        [nmOpen, nmCurated],
        [["MARKETING_NOT_READY", MARKETING_NOT_READY_MESSAGE], ["MARKETING_NOT_READY", MARKETING_NOT_READY_MESSAGE]],
        "the pipeline maps the route's 503 NOT_MIGRATED to MARKETING_NOT_READY in every mode, before any signature"
      );
      const transient = [
        await outcome(() => json(503, { error: "CHECK_FAILED", message: "Couldn't check availability right now — try again in a moment." }), OPEN),
        await outcome(() => new Response("upstream down", { status: 503 }), OPEN),
        await outcome(() => json(200, { error: "NOT_MIGRATED" }), OPEN),
        await outcome(() => json(429, { error: "NOT_MIGRATED" }), OPEN),
      ].map(([code]) => code);
      eq(
        transient,
        ["HASHTAG_CHECK_FAILED", "HASHTAG_CHECK_FAILED", "HASHTAG_CHECK_FAILED", "HASHTAG_CHECK_FAILED"],
        "…only that exact answer: an unreachable database (503 CHECK_FAILED), an unreadable 503, a 200 that is no verdict and a 429 stay HASHTAG_CHECK_FAILED — 'could not check' is never 'free' and never 'not ready'"
      );
      eq(await outcome(() => json(200, { available: true }), OPEN), ["available", ""], "…and an available answer still passes");
      const [, farmedFailed] = await outcome(() => json(503, { error: "CHECK_FAILED" }), OPEN);
      const [curatedCode, curatedFailed] = await outcome(() => json(503, { error: "CHECK_FAILED" }), CURATED);
      check(
        curatedCode === "HASHTAG_CHECK_FAILED" && !/hashtag/i.test(curatedFailed) && /your ticker is free/.test(curatedFailed) && /your ticker and hashtag are free/.test(farmedFailed),
        "the pipeline's HASHTAG_CHECK_FAILED names the ticker alone for a curated launch, the ticker and hashtag for a farmed one",
        `${curatedFailed} | ${farmedFailed}`
      );
      check(urls.length > 0 && urls.every((u) => u.startsWith("/api/marketing/hashtag/check?")), "…every call went to the one availability route");
      const { marketingRefusalCopy: copy } = lift(LCI, ["CURATED_RECOVERY", "CURATED_NOT_REGISTERED_AFTER_MINT", "marketingRefusalCopy"], { MARKETING_NOT_READY_MESSAGE });
      eq(
        [copy("MARKETING_NOT_READY", "before-signing", false), copy("MARKETING_NOT_READY", "before-signing", true), copy("MARKETING_NOT_READY", "after-mint", false), copy("MARKETING_NOT_READY", "after-mint", true)],
        [MARKETING_NOT_READY_MESSAGE, MARKETING_NOT_READY_MESSAGE, null, null],
        "the composer shows the pipeline's own MARKETING_NOT_READY sentence before signing (null after a mint — the metadata route answers NOT_MIGRATED there)"
      );
      const cBefore = copy("HASHTAG_CHECK_FAILED", "before-signing", true) ?? "";
      const fBefore = copy("HASHTAG_CHECK_FAILED", "before-signing", false) ?? "";
      check(
        !/hashtag/i.test(cBefore) && /your ticker is free/.test(cBefore) && /[Nn]othing was signed/.test(cBefore) && /your ticker and hashtag are free/.test(fBefore),
        "the composer's before-signing HASHTAG_CHECK_FAILED is mode-aware: a curated creator reads 'couldn't check whether your ticker is free', never a hashtag",
        `${cBefore} | ${fBefore}`
      );
      check(
        /marketingRefusalCopy\(err\.code, "before-signing", marketing\?\.mode === "CURATED"\)/.test(lci),
        "…and the submit's catch passes the launch's own mode, so the curated sentence is the one a curated launch shows"
      );
    } catch (e) {
      check(false, "the pipeline's checkMarketingAvailability and the composer's marketingRefusalCopy lift and run", e instanceof Error ? e.message : String(e));
    }
  }

  console.log(`\n${failures === 0 ? "✓ verify-marketing: all checks passed" : `✗ verify-marketing: ${failures} check(s) failed`}\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("verify-marketing crashed:", e);
  process.exit(1);
});
