// Self-check for the Chainlink reader. Run:
//   npx tsx src/features/max-ai/macro/chainlink.check.ts
// Prints one line per case and exits non-zero on any failure.
// It runs OFFLINE: every request goes to the fake RPC below, and it must
// never reach the network. Apart from the two recorded responses, its
// numbers are synthetic and must never reach the UI.
import { createRequire } from "node:module";
import type { Probe } from "./chainlink";

// chainlink.ts imports "server-only", which throws when loaded outside
// Next's server build. The guard is about bundling, not about this script,
// so it is answered with an empty module here; that is why the reader is
// loaded with require after this line and not with an import above it.
// (`--conditions=react-server` does the same and still works.)
const load = createRequire(__filename);
const guard = load.resolve("server-only");
load.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {} } as unknown as NodeJS.Module;
const {
  FEEDS,
  FUTURE_TOLERANCE_S,
  MAX_BACK,
  NARROW_REQUESTS,
  NOT_CONNECTED_NOTE,
  PROBES,
  RPC_REST_MS,
  RPC_URLS,
  betweenBacks,
  buildNote,
  changePct,
  decodeRound,
  earlierRoundId,
  easternStamp,
  firstBacks,
  forgetRpcFailures,
  narrow,
  readChainlinkQuotes: readRaw,
  settled,
  splitRoundId,
  toPrice,
  usSession,
} = load("./chainlink") as typeof import("./chainlink");

/** Every case starts with no RPC marked as failed, unless it says otherwise. */
const readChainlinkQuotes: typeof readRaw = (deps) => {
  forgetRpcFailures();
  return readRaw(deps);
};

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── Recorded responses ──────────────────────────────────────────────────
// Real latestRoundData() results, fetched 2026-11-21 03:19 UTC from
// https://ethereum-rpc.publicnode.com (and byte-identical from the second
// RPC), in one batched POST.
// SPY-USD (24/5) 0x25efbA0d9b115D233cfA849F16BA743E8FFba2a1
const REC_SPY =
  "0x0000000000000000000000000000000000000000000000010000000000000261000000000000000000000000000000000000000000000000000000103061ea00000000000000000000000000000000000000000000000000000000006b00cbd1000000000000000000000000000000000000000000000000000000006b00cbdf0000000000000000000000000000000000000000000000010000000000000261";
// QQQ-USD (24/5) 0xA1D955b4E582C784583df7071B8a3Fb6d4bcaC42
const REC_QQQ =
  "0x00000000000000000000000000000000000000000000000100000000000004be0000000000000000000000000000000000000000000000000000000e5de91ae0000000000000000000000000000000000000000000000000000000006b00cd43000000000000000000000000000000000000000000000000000000006b00cd5300000000000000000000000000000000000000000000000100000000000004be";

{
  const spy = decodeRound(REC_SPY);
  const qqq = decodeRound(REC_QQQ);
  check(
    "decode: recorded SPY round",
    !!spy && spy.answer === BigInt("69531200000") && spy.updatedAt === 1795214303 && toPrice(spy.answer, 8) === 695.312,
    `${spy && toPrice(spy.answer, 8)} at ${spy && new Date(spy.updatedAt * 1000).toISOString()}`
  );
  check(
    "decode: recorded QQQ round",
    !!qqq && toPrice(qqq.answer, 8) === 617.051 && qqq.updatedAt === 1795214675,
    `${qqq && toPrice(qqq.answer, 8)} at ${qqq && new Date(qqq.updatedAt * 1000).toISOString()}`
  );
  const s = spy ? splitRoundId(spy.roundId) : null;
  check("phase id: recorded SPY round id is phase 1, aggregator round 609", !!s && s.phase === BigInt(1) && s.agg === BigInt(609), `${s?.phase} / ${s?.agg}`);
  check("stamp: recorded SPY time in New York", easternStamp(1795214303000) === "Fri 5:38 p.m. ET", easternStamp(1795214303000));
}

// ── Decoder edges ───────────────────────────────────────────────────────
const word = (n: bigint) => (n < BigInt(0) ? n + (BigInt(1) << BigInt(256)) : n).toString(16).padStart(64, "0");
const enc = (roundId: bigint, answer: bigint, updatedAt: number) =>
  `0x${word(roundId)}${word(answer)}${word(BigInt(updatedAt))}${word(BigInt(updatedAt))}${word(roundId)}`;

{
  const neg = decodeRound(enc(BigInt(5), BigInt(-42), 1_700_000_000));
  check("decode: a negative int256 answer stays negative and is not a price", !!neg && neg.answer === BigInt(-42) && toPrice(neg.answer, 8) === null, `${neg?.answer}`);
  const bad = [REC_SPY.slice(0, -2), "0x", "", `${REC_SPY}00`, REC_SPY.replace("0x", ""), `0x${"zz".repeat(160)}`, null, 12, undefined];
  check("decode: malformed input is null, never a throw", bad.every((b) => decodeRound(b) === null), `${bad.length} shapes`);
  check("price: zero is not a price", toPrice(BigInt(0), 8) === null, "null");
}

// ── Day-change maths ────────────────────────────────────────────────────
check("change: 695.312 against 714.61", near(changePct(695.312, 714.61), -2.7004939757350166), `${changePct(695.312, 714.61)}`);
check("change: up move has a positive sign", changePct(110, 100) === 10, `${changePct(110, 100)}`);

// ── Phase ids ───────────────────────────────────────────────────────────
{
  const id = (phase: number, agg: number) => (BigInt(phase) << BigInt(64)) | BigInt(agg);
  check("phase id: one round back stays in the phase", earlierRoundId(id(3, 10), 1) === id(3, 9), "3/9");
  check("phase id: back to aggregator round 1 is allowed", earlierRoundId(id(3, 10), 9) === id(3, 1), "3/1");
  check("phase id: past round 1 is refused, not wrapped into phase 2", earlierRoundId(id(3, 10), 10) === null && earlierRoundId(id(3, 1), 1) === null, "null");
  check("probes: first offsets double and clamp to round 1", firstBacks(id(1, 11)).join() === "1,2,4,8,10", firstBacks(id(1, 11)).join());
  check("probes: a one-round phase has nowhere to look", firstBacks(id(2, 1)).length === 0, "[]");
  const deep = firstBacks(id(1, 1_000_000));
  check("probes: depth is capped", deep[deep.length - 1] === MAX_BACK && deep.length === 13, `${deep.length} probes, deepest ${deep[deep.length - 1]}`);
  check("probes: a small gap is asked for whole", betweenBacks(4, 8).join() === "5,6,7" && betweenBacks(4, 5).length === 0, betweenBacks(4, 8).join());
  const wide = betweenBacks(2048, 4096);
  check(
    "probes: a wide gap is sampled, inside the gap, in order",
    wide.length <= PROBES && wide.every((b, i) => b > 2048 && b < 4096 && (i === 0 || b > wide[i - 1])),
    `${wide.length} probes ${wide[0]}…${wide[wide.length - 1]}`
  );
  // The widest gap the first probe can leave must close within the
  // narrowing requests allowed.
  let lo = MAX_BACK / 2;
  let hi = MAX_BACK;
  let requests = 0;
  while (hi - lo > 1) {
    const backs = betweenBacks(lo, hi);
    // Worst case: the answer sits in the widest sub-gap.
    const edges = [lo, ...backs, hi];
    let w = 0;
    for (let i = 1; i < edges.length; i += 1) if (edges[i] - edges[i - 1] > edges[w + 1] - edges[w]) w = i - 1;
    lo = edges[w];
    hi = edges[w + 1];
    requests += 1;
  }
  check("probes: the widest gap closes within the allowed requests", requests <= NARROW_REQUESTS, `${requests} of ${NARROW_REQUESTS}`);
}

// ── narrow / settled ────────────────────────────────────────────────────
{
  const T = 1_800_000_000;
  const r = (back: number, hoursAgo: number, answer = 100): Probe => ({
    back,
    round: { roundId: BigInt(1000 - back), answer: BigInt(answer), updatedAt: T - hoursAgo * 3600 },
  });
  const a = narrow([r(1, 2), r(2, 10), r(4, 23), r(8, 30), r(16, 70)], T, 0, null);
  check("narrow: brackets the 24 h mark", a.ok && a.lo === 4 && a.hi?.back === 8, a.ok ? `lo ${a.lo} hi ${a.hi?.back}` : a.why);
  const b = a.ok ? narrow([r(5, 23.5), r(6, 24), r(7, 26)], T, a.lo, a.hi) : a;
  const done = b.ok ? settled(b, T) : null;
  check(
    "narrow: settles on the round in force exactly 24 h earlier",
    b.ok && b.lo === 5 && b.hi?.back === 6 && !!done && "round" in done && done.round.updatedAt === T - 24 * 3600,
    b.ok ? `lo ${b.lo} hi ${b.hi?.back}` : b.why
  );
  check("narrow: still open while the bracket is wider than one round", a.ok && settled(a, T) === null, "null");
  const hole = narrow([r(1, 2), { back: 2, round: null }, r(4, 30)], T, 0, null);
  check("narrow: an unreadable round fails the search", !hole.ok, hole.ok ? "ok" : hole.why);
  const zero = narrow([r(1, 2), { back: 2, round: { roundId: BigInt(1), answer: BigInt(0), updatedAt: 0 } }], T, 0, null);
  check("narrow: an all-zero round fails the search", !zero.ok, zero.ok ? "ok" : zero.why);
  const order = narrow([r(1, 10), r(2, 5)], T, 0, null);
  check("narrow: rounds out of time order fail the search", !order.ok, order.ok ? "ok" : order.why);
  const young = narrow([r(1, 2), r(2, 5)], T, 0, null);
  check("narrow: no round old enough leaves hi empty", young.ok && young.hi === null, young.ok ? `hi ${young.hi}` : young.why);
  const deepHole = narrow([r(1, 2), r(2, 30), { back: 4, round: null }], T, 0, null);
  check("narrow: an unreadable round deeper than the answer does not matter", deepHole.ok && deepHole.hi?.back === 2, deepHole.ok ? `hi ${deepHole.hi?.back}` : deepHole.why);
  const old = settled({ lo: 0, hi: r(1, 24 + 6 * 24) }, T);
  check("settled: a comparison price six days past the mark is refused", !!old && "why" in old, old && "why" in old ? old.why : "accepted");
  const weekend = settled({ lo: 0, hi: r(1, 24 + 2 * 24) }, T);
  check("settled: a weekend-old comparison price is accepted", !!weekend && "round" in weekend, weekend && "round" in weekend ? "accepted" : "refused");
}

// ── Session rule ────────────────────────────────────────────────────────
{
  const at = (iso: string) => Date.parse(iso);
  const s = (iso: string) => usSession(at(iso));
  const show = (iso: string) => `${s(iso).open ? "open" : "closed"}, next ${s(iso).nextOpenDay}`;
  // US clocks go forward on Sunday 2027-03-14: 9:30 a.m. ET is 14:30 UTC
  // on the Friday before and 13:30 UTC on the Monday after.
  check("session: Fri before DST starts, 14:15 UTC is 9:15 a.m. — closed", !s("2027-03-12T14:15:00Z").open && s("2027-03-12T14:15:00Z").nextOpenDay === "Fri", show("2027-03-12T14:15:00Z"));
  check("session: Fri before DST starts, 14:45 UTC is 9:45 a.m. — open", s("2027-03-12T14:45:00Z").open, show("2027-03-12T14:45:00Z"));
  check("session: Fri before DST starts, 20:30 UTC is 3:30 p.m. — open", s("2027-03-12T20:30:00Z").open, show("2027-03-12T20:30:00Z"));
  check("session: Mon after DST starts, 13:15 UTC is 9:15 a.m. — closed", !s("2027-03-15T13:15:00Z").open, show("2027-03-15T13:15:00Z"));
  check("session: Mon after DST starts, 13:45 UTC is 9:45 a.m. — open", s("2027-03-15T13:45:00Z").open, show("2027-03-15T13:45:00Z"));
  check("session: Mon after DST starts, 20:30 UTC is 4:30 p.m. — closed, next Tue", !s("2027-03-15T20:30:00Z").open && s("2027-03-15T20:30:00Z").nextOpenDay === "Tue", show("2027-03-15T20:30:00Z"));
  // Clocks go back on Sunday 2026-11-01.
  check("session: Fri before DST ends, 13:45 UTC is 9:45 a.m. — open", s("2026-10-30T13:45:00Z").open, show("2026-10-30T13:45:00Z"));
  check("session: Mon after DST ends, 13:45 UTC is 8:45 a.m. — closed, next Mon", !s("2026-11-02T13:45:00Z").open && s("2026-11-02T13:45:00Z").nextOpenDay === "Mon", show("2026-11-02T13:45:00Z"));
  check("session: Mon after DST ends, 14:45 UTC is 9:45 a.m. — open", s("2026-11-02T14:45:00Z").open, show("2026-11-02T14:45:00Z"));
  check("session: the 4:00 p.m. bell itself is closed", !s("2026-11-18T21:00:00Z").open && s("2026-11-18T20:59:00Z").open, show("2026-11-18T21:00:00Z"));
  check("session: Saturday midday — closed, next Mon", !s("2026-11-21T17:00:00Z").open && s("2026-11-21T17:00:00Z").nextOpenDay === "Mon", show("2026-11-21T17:00:00Z"));
  // 03:20 UTC Saturday is still Friday evening in New York.
  check("session: Friday evening ET — closed, next Mon", !s("2026-11-21T03:20:00Z").open && s("2026-11-21T03:20:00Z").nextOpenDay === "Mon", show("2026-11-21T03:20:00Z"));
  check("session: Sunday — closed, next Mon", !s("2026-11-22T17:00:00Z").open && s("2026-11-22T17:00:00Z").nextOpenDay === "Mon", show("2026-11-22T17:00:00Z"));

  const closed = buildNote(1795214303000, at("2026-11-21T17:00:00Z"));
  check(
    "note: closed wording names the last update and the next regular session",
    closed.includes("Latest feed update Fri 5:38 p.m. ET (each feed writes at its own time") && !/\bLast update\b/.test(closed) && closed.includes("outside US regular hours") && closed.includes("opens Mon 9:30 a.m. ET") && closed.includes("via Chainlink on Ethereum"),
    closed
  );
  const open = buildNote(at("2026-11-18T15:00:00Z"), at("2026-11-18T15:01:00Z"));
  check("note: open wording says regular hours and that holidays are not checked", open.includes("inside US regular hours") && open.includes("holidays not checked") && open.includes("Wed 10:00 a.m. ET"), open);
  check("note: descriptive only", ![closed, open].some((n) => /\b(buy|sell|should|will)\b/i.test(n)), "no buy / sell / should / will");
}

// ── A fake RPC ──────────────────────────────────────────────────────────
interface FakeFeed {
  phase: number;
  /** Index 0 is aggregator round 1. */
  rounds: { answer: bigint; updatedAt: number }[];
  decimals?: number;
  /** Aggregator rounds that read back as zeros. */
  holes?: number[];
}
type Chain = Record<string, FakeFeed>;
interface Seen {
  urls: string[];
  methods: Set<string>;
  targets: Set<string>;
  /** Round ids asked for, per address. */
  asked: Record<string, bigint[]>;
  posts: number;
}
const newSeen = (): Seen => ({ urls: [], methods: new Set(), targets: new Set(), asked: {}, posts: 0 });

function fakeRpc(
  chain: Chain,
  seen: Seen,
  /** itemErrors: per URL, the addresses whose calls come back as an error item. */
  opts: { failUrls?: string[]; shuffle?: boolean; itemErrors?: Record<string, string[]> } = {}
) {
  return async (url: string, init: RequestInit): Promise<Response> => {
    seen.urls.push(url);
    seen.posts += 1;
    if (opts.failUrls?.includes(url)) return new Response("upstream down", { status: 500 });
    const batch = JSON.parse(String(init.body)) as { id: number; method: string; params: [{ to: string; data: string }, string] }[];
    const out = batch.map((req) => {
      seen.methods.add(req.method);
      const { to, data } = req.params[0];
      seen.targets.add(to);
      const f = chain[to.toLowerCase()];
      const revert = { jsonrpc: "2.0", id: req.id, error: { code: 3, message: "execution reverted", data: "0x" } };
      if (!f) return revert;
      if (opts.itemErrors?.[url]?.includes(to.toLowerCase())) return { jsonrpc: "2.0", id: req.id, error: { code: -32000, message: "limited" } };
      const idOf = (agg: number) => (BigInt(f.phase) << BigInt(64)) | BigInt(agg);
      if (data === "0x313ce567") return { jsonrpc: "2.0", id: req.id, result: `0x${word(BigInt(f.decimals ?? 8))}` };
      if (data === "0xfeaf968c") {
        const last = f.rounds[f.rounds.length - 1];
        return { jsonrpc: "2.0", id: req.id, result: enc(idOf(f.rounds.length), last.answer, last.updatedAt) };
      }
      if (data.startsWith("0x9a6fc8f5")) {
        const rid = BigInt(`0x${data.slice(10)}`);
        (seen.asked[to.toLowerCase()] ??= []).push(rid);
        const { phase, agg } = splitRoundId(rid);
        const n = Number(agg);
        // Like the real proxy: another phase or a round that does not exist reverts.
        if (phase !== BigInt(f.phase) || n < 1 || n > f.rounds.length) return revert;
        if (f.holes?.includes(n)) return { jsonrpc: "2.0", id: req.id, result: enc(rid, BigInt(0), 0) };
        return { jsonrpc: "2.0", id: req.id, result: enc(rid, f.rounds[n - 1].answer, f.rounds[n - 1].updatedAt) };
      }
      return revert;
    });
    // A batch reply may come back in any order.
    if (opts.shuffle) out.reverse();
    return new Response(JSON.stringify(out), { status: 200 });
  };
}

/** Fri 2026-11-20 10:20 p.m. ET. */
const NOW = Date.parse("2026-11-21T03:20:00Z");
const NOW_S = NOW / 1000;
const E8 = 100_000_000;

/** `count` rounds ending `lastAgo` seconds before NOW, `gap` seconds apart,
 *  the price stepping by `step` dollars per round up to `lastPrice`. */
function series(count: number, lastAgo: number, gap: number, lastPrice: number, step: number) {
  return Array.from({ length: count }, (_, i) => {
    const fromEnd = count - 1 - i;
    return { answer: BigInt(Math.round((lastPrice - fromEnd * step) * E8)), updatedAt: NOW_S - lastAgo - fromEnd * gap };
  });
}
/** What the reader should find, by walking every round the slow way. */
function expected(f: FakeFeed): number {
  const last = f.rounds[f.rounds.length - 1];
  for (let i = f.rounds.length - 2; i >= 0; i -= 1) {
    if (f.rounds[i].updatedAt <= last.updatedAt - 86_400) return changePct(Number(last.answer) / E8, Number(f.rounds[i].answer) / E8);
  }
  return Number.NaN;
}

const addr = (ticker: string) => FEEDS.find((f) => f.symbol === `chainlink:${ticker}`)!.address.toLowerCase();
const healthy = (): Chain => ({
  // 17 rounds a day, like SPY on 2026-11-20.
  [addr("SPY")]: { phase: 1, rounds: series(609, 4 * 3600, 5000, 695.312, -0.9) },
  [addr("QQQ")]: { phase: 1, rounds: series(1214, 4 * 3600, 3000, 617.051, -0.8) },
  // Dense: about 290 rounds in 24 h, far past the first probe's reach.
  [addr("NVDA")]: { phase: 1, rounds: series(3699, 2 * 3600, 300, 129.715, -0.01) },
  // Sparse: the heartbeat only, one round a day.
  [addr("GOOGL")]: { phase: 1, rounds: series(400, 5 * 3600, 86_400, 269.614, 0.5) },
  // Exactly on the mark: a round written precisely 24 h before the last.
  [addr("TSLA")]: { phase: 4, rounds: series(4032, 3 * 3600, 21_600, 351.08, 0.05) },
});

async function main() {
  // Healthy read.
  {
    const chain = healthy();
    const seen = newSeen();
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(chain, seen, { shuffle: true }), now: () => NOW });
    const byTicker = Object.fromEntries(r.quotes.map((q) => [q.symbol.replace("chainlink:", ""), q]));
    check("read: all five feeds quoted, no errors", r.quotes.length === 5 && r.errors.length === 0, `${r.quotes.length} quotes, errors ${JSON.stringify(r.errors)}`);
    for (const t of ["SPY", "QQQ", "NVDA", "GOOGL", "TSLA"]) {
      const want = expected(chain[addr(t)]);
      const got = byTicker[t]?.changePct;
      check(`read: ${t} day change equals the slow full walk`, got !== undefined && near(got, want, 1e-9), `${got?.toFixed(4)}% (want ${want.toFixed(4)}%)`);
    }
    check("read: prices are answer / 1e8", byTicker.SPY?.price === 695.312 && byTicker.NVDA?.price === 129.715, `${byTicker.SPY?.price}, ${byTicker.NVDA?.price}`);
    check("read: labels name the ETF, not the index", byTicker.SPY?.label === "SPY · S&P 500 ETF" && byTicker.QQQ?.label === "QQQ · Nasdaq-100 ETF", `${byTicker.SPY?.label} | ${byTicker.QQQ?.label}`);
    check("read: asOf is the newest updatedAt in ms", r.asOf === (NOW_S - 2 * 3600) * 1000, `${r.asOf && new Date(r.asOf).toISOString()}`);
    check("read: note carries that time and the closed session", r.note.includes("Latest feed update Fri 8:20 p.m. ET") && r.note.includes("opens Mon 9:30 a.m. ET"), r.note);
    check("read: at most four POSTs", seen.posts <= 2 + NARROW_REQUESTS, `${seen.posts}`);
    check("read: only eth_call was sent", seen.methods.size === 1 && seen.methods.has("eth_call"), [...seen.methods].join());
    check("read: only the feed addresses were called", [...seen.targets].every((t) => FEEDS.some((f) => f.address === t)), `${seen.targets.size} addresses`);
    check("read: only the first RPC was used", seen.urls.every((u) => u === RPC_URLS[0]), `${new Set(seen.urls).size} host`);
    const tsla = seen.asked[addr("TSLA")] ?? [];
    check("phase id: every earlier round asked for is in the latest round's phase", tsla.length > 0 && tsla.every((id) => splitRoundId(id).phase === BigInt(4) && splitRoundId(id).agg >= BigInt(1)), `${tsla.length} ids, all phase 4`);
  }

  // Phase boundary: the aggregator was swapped three rounds ago.
  {
    const chain = healthy();
    chain[addr("QQQ")] = { phase: 2, rounds: series(3, 4 * 3600, 3000, 617.051, -0.8) };
    const seen = newSeen();
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(chain, seen), now: () => NOW });
    const asked = seen.asked[addr("QQQ")] ?? [];
    check(
      "phase id: a feed whose phase is younger than 24 h is left out, not given 0%",
      r.quotes.length === 4 && !r.quotes.some((q) => q.symbol === "chainlink:QQQ") && r.errors.some((e) => e.startsWith("QQQ left out")),
      JSON.stringify(r.errors)
    );
    check("phase id: the search never asked for a round in the old phase", asked.every((id) => splitRoundId(id).phase === BigInt(2) && splitRoundId(id).agg >= BigInt(1)), asked.map((id) => `${splitRoundId(id).phase}/${splitRoundId(id).agg}`).join(" "));
    check("phase id: no quote anywhere reports exactly 0%", r.quotes.every((q) => q.changePct !== 0), r.quotes.map((q) => q.changePct.toFixed(2)).join(" "));
  }

  // A one-round phase.
  {
    const chain = healthy();
    chain[addr("SPY")] = { phase: 7, rounds: series(1, 3600, 1, 695.312, 0) };
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(chain, newSeen()), now: () => NOW });
    check("phase id: a one-round phase is left out", r.quotes.length === 4 && r.errors.some((e) => e.startsWith("SPY left out") && e.includes("too recently")), JSON.stringify(r.errors));
  }

  // Staleness.
  {
    const chain = healthy();
    chain[addr("GOOGL")] = { phase: 1, rounds: series(400, 5 * 86_400, 86_400, 269.614, 0.5) };
    chain[addr("TSLA")] = { phase: 4, rounds: series(4032, 4 * 86_400 - 60, 21_600, 351.08, 0.05) };
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(chain, newSeen()), now: () => NOW });
    check(
      "stale: a feed last written five days ago is left out and named",
      !r.quotes.some((q) => q.symbol === "chainlink:GOOGL") && r.errors.some((e) => e.startsWith("GOOGL left out") && e.includes("4 days")),
      JSON.stringify(r.errors)
    );
    check("stale: a feed just inside four days stays", r.quotes.some((q) => q.symbol === "chainlink:TSLA"), `${r.quotes.length} quotes`);
    check("stale: asOf comes only from the feeds shown", r.asOf === (NOW_S - 2 * 3600) * 1000, `${r.asOf && new Date(r.asOf).toISOString()}`);
  }

  // A hole in the history, wrong decimals, a negative answer.
  {
    const chain = healthy();
    chain[addr("SPY")].holes = [608, 607, 605, 601, 593, 577, 545, 481, 353, 97];
    chain[addr("QQQ")].decimals = 18;
    chain[addr("NVDA")].rounds[3698].answer = BigInt(-5);
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(chain, newSeen()), now: () => NOW });
    check("drop: an unreadable earlier round leaves the feed out", r.errors.some((e) => e.startsWith("SPY left out") && e.includes("day change")), JSON.stringify(r.errors.filter((e) => e.startsWith("SPY"))));
    check("drop: decimals that differ from the table leave the feed out", r.errors.some((e) => e.startsWith("QQQ left out") && e.includes("decimals")), JSON.stringify(r.errors.filter((e) => e.startsWith("QQQ"))));
    check("drop: a negative answer leaves the feed out", r.errors.some((e) => e.startsWith("NVDA left out") && e.includes("latest")), JSON.stringify(r.errors.filter((e) => e.startsWith("NVDA"))));
    check("drop: the other feeds are still quoted", r.quotes.map((q) => q.symbol).join() === "chainlink:GOOGL,chainlink:TSLA", r.quotes.map((q) => q.symbol).join());
  }

  // Fallback RPC.
  {
    const seen = newSeen();
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(healthy(), seen, { failUrls: [RPC_URLS[0]] }), now: () => NOW });
    check(
      "fallback: the second RPC serves the read when the first returns HTTP 500",
      r.quotes.length === 5 && r.errors.length === 1 && r.errors[0].includes("HTTP 500") && seen.urls.filter((u) => u === RPC_URLS[0]).length === 1,
      `${r.quotes.length} quotes; ${JSON.stringify(r.errors)}; first RPC tried ${seen.urls.filter((u) => u === RPC_URLS[0]).length}×`
    );
  }

  // A dead first RPC is remembered between reads, then tried again.
  {
    forgetRpcFailures();
    const seen = newSeen();
    const fetchImpl = fakeRpc(healthy(), seen, { failUrls: [RPC_URLS[0]] });
    await readRaw({ fetchImpl, now: () => NOW });
    const afterFirst = seen.urls.length;
    const second = await readRaw({ fetchImpl, now: () => NOW + 60_000 });
    const secondUrls = seen.urls.slice(afterFirst);
    check(
      "fallback: a failed RPC is not asked again on the next refresh",
      second.quotes.length === 5 && second.errors.length === 0 && secondUrls.length > 0 && secondUrls.every((u) => u === RPC_URLS[1]),
      `${second.quotes.length} quotes; hosts ${[...new Set(secondUrls)].map((u) => new URL(u).host).join()}`
    );
    const afterSecond = seen.urls.length;
    const healed = newSeen();
    const third = await readRaw({ fetchImpl: fakeRpc(healthy(), healed), now: () => NOW + RPC_REST_MS + 1 });
    check(
      "fallback: it is asked again once its rest is over",
      third.quotes.length === 5 && healed.urls.every((u) => u === RPC_URLS[0]) && seen.urls.length === afterSecond,
      `hosts ${[...new Set(healed.urls)].map((u) => new URL(u).host).join()}`
    );
  }

  // Both RPCs marked as failed: both are still tried, never a silent give-up.
  {
    forgetRpcFailures();
    const down = newSeen();
    await readRaw({ fetchImpl: fakeRpc(healthy(), down, { failUrls: [...RPC_URLS] }), now: () => NOW });
    const seen = newSeen();
    const r = await readRaw({ fetchImpl: fakeRpc(healthy(), seen), now: () => NOW + 30_000 });
    check("fallback: with every RPC marked as failed the read still goes out", r.quotes.length === 5 && seen.posts > 0, `${r.quotes.length} quotes, ${seen.posts} POSTs`);
  }

  // A batch that half failed: only the missing calls go to the other RPC.
  {
    const seen = newSeen();
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(healthy(), seen, { itemErrors: { [RPC_URLS[0]]: [addr("QQQ")] } }), now: () => NOW });
    const other = seen.urls.filter((u) => u === RPC_URLS[1]).length;
    check(
      "partial batch: calls without a result are re-asked on the other RPC and the feed is kept",
      r.quotes.length === 5 && r.errors.length === 0 && other >= 1 && near(r.quotes.find((q) => q.symbol === "chainlink:QQQ")?.changePct ?? NaN, expected(healthy()[addr("QQQ")])),
      `${r.quotes.length} quotes; errors ${JSON.stringify(r.errors)}; ${other} POST(s) to the other RPC of ${seen.posts}`
    );
    const both = newSeen();
    const r2 = await readChainlinkQuotes({
      fetchImpl: fakeRpc(healthy(), both, { itemErrors: { [RPC_URLS[0]]: [addr("QQQ")], [RPC_URLS[1]]: [addr("QQQ")] } }),
      now: () => NOW,
    });
    check(
      "partial batch: still missing on the other RPC leaves the feed out, named, the rest quoted",
      r2.quotes.length === 4 && r2.errors.length === 1 && r2.errors[0].startsWith("QQQ left out") && r2.quotes.every((q) => q.changePct !== 0),
      JSON.stringify(r2.errors)
    );
  }

  // A last update dated ahead of the clock.
  {
    const chain = healthy();
    const spy = chain[addr("SPY")].rounds;
    spy[spy.length - 1].updatedAt = NOW_S + 10 * 86_400;
    const nvda = chain[addr("NVDA")].rounds;
    nvda[nvda.length - 1].updatedAt = NOW_S + FUTURE_TOLERANCE_S - 60;
    const r = await readChainlinkQuotes({ fetchImpl: fakeRpc(chain, newSeen()), now: () => NOW });
    check(
      "future: a last update dated ten days ahead is left out and named",
      !r.quotes.some((q) => q.symbol === "chainlink:SPY") && r.errors.some((e) => e.startsWith("SPY left out") && e.includes("future")),
      JSON.stringify(r.errors)
    );
    check(
      "future: a few minutes of clock difference is tolerated; asOf never runs past the tolerance",
      r.quotes.some((q) => q.symbol === "chainlink:NVDA") && r.asOf !== null && r.asOf <= NOW + FUTURE_TOLERANCE_S * 1000,
      `${r.quotes.length} quotes, asOf ${r.asOf && new Date(r.asOf).toISOString()}`
    );
  }

  // Failure paths: empty quotes + errors, never a throw.
  const fails: [string, (url: string, init: RequestInit) => Promise<Response>, number | undefined][] = [
    ["RPC error object", async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "rate limited" } }), { status: 200 }), undefined],
    ["HTTP 500", async () => new Response("oops", { status: 500 }), undefined],
    [
      "timeout",
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          // Never answers; rejects only when the reader's own timer aborts.
          // That timer does not hold the process open (a real socket would),
          // so this one does until the abort arrives.
          const hold = setInterval(() => {}, 1_000);
          init.signal?.addEventListener("abort", () => {
            clearInterval(hold);
            reject(init.signal?.reason);
          });
        }),
      25,
    ],
    [
      "malformed hex",
      async (_url, init) => {
        const batch = JSON.parse(String(init.body)) as { id: number }[];
        return new Response(JSON.stringify(batch.map((b) => ({ jsonrpc: "2.0", id: b.id, result: "0x1234zz" }))), { status: 200 });
      },
      undefined,
    ],
    [
      "every call reverts",
      async (_url, init) => {
        const batch = JSON.parse(String(init.body)) as { id: number }[];
        return new Response(JSON.stringify(batch.map((b) => ({ jsonrpc: "2.0", id: b.id, error: { code: -32603, message: "Internal error" } }))), { status: 200 });
      },
      undefined,
    ],
    ["body is not JSON", async () => new Response("<html>gateway</html>", { status: 200 }), undefined],
    [
      "fetch itself rejects",
      async () => {
        throw new TypeError("fetch failed");
      },
      undefined,
    ],
    ["fetch returns nothing usable", async () => undefined as unknown as Response, undefined],
  ];
  for (const [name, fetchImpl, timeoutMs] of fails) {
    let threw = false;
    let r: Awaited<ReturnType<typeof readChainlinkQuotes>> | null = null;
    try {
      r = await readChainlinkQuotes({ fetchImpl, now: () => NOW, timeoutMs });
    } catch {
      threw = true;
    }
    check(
      `failure: ${name}`,
      !threw && !!r && r.quotes.length === 0 && r.asOf === null && r.errors.length > 0 && r.note === NOT_CONNECTED_NOTE,
      threw ? "THREW" : JSON.stringify(r?.errors)
    );
  }

  console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
