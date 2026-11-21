// Server-only reader for the "Index and tech prices" block: Chainlink data
// feeds for SPY, QQQ and three large-cap tech shares, read with plain
// eth_call requests to a keyless public Ethereum RPC.
//
// THIS IS THE ONLY MAINNET CALL IN THE MACRO MODULE. It is a read of public
// market data over a public RPC, asked for by the founder for this panel
// ("Pyth or an EVM-chain feed"). There is no wallet, no transaction, no
// signature and no key anywhere in this file, and there must never be: it
// may only ever send eth_call (a read) to the feed addresses in FEEDS.
//
// It must never throw out of readChainlinkQuotes, never take an address or
// an RPC URL from input, never report a price the chain did not return, and
// never report 0% for a day change it could not work out (the feed is left
// out and named in `errors` instead).
//
// Source for every address, selector and number below: the oracle research
// of 2026-11-20/21 (research-pyth.md §3 "EVM alternatives, keyless —
// Chainlink", re-confirmed in verify-pyth.md "confirmed").
//
// PYTH, NOT BUILT. Pyth's Hermes price API has required a key since
// 2026-08-26 (keyless calls return 401) and Pyth's on-chain equity prices
// are months stale (research §1b, §1c). If a key is ever added, the reader
// belongs in a sibling server module that reads it as process.env only and
// sends `Authorization: Bearer`; the feed ids the research verified (§1a):
//   Equity.US.SPY/USD   19e09bb805456ada3979a7d1cbb4b6d63babc3a0f8e8a9509f68afa5c4c11cd5
//   Equity.US.QQQ/USD   9695e2b96ea7b3859da9ed25b7a46a920a776e2fdae19a7bcfdf2b219230452d
//   Equity.US.XLK/USD   343e151bf5a9055e075f84ec102186c5902ec4fd11db83cd4d8d8de5af756343
//   Equity.US.NVDA/USD  b1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593
//   Equity.Index.US500/USD  e266cf0bf9a358bb19c4269f59b3d2e6258ecda5b0707e758f00c087f4baa3e9
//   Equity.Index.US100/USD  09a53e8f54215c0ad456ffbef1ed893f824eb65e15168b64151e52e53389be00
// Weekend behaviour and a day-change route were NOT testable without a key.
import "server-only";
import type { IndexQuote } from "../core/analysisTypes";

export interface ChainlinkFeed {
  /** Used as IndexQuote.symbol; unique. */
  symbol: string;
  /** Printed as is. An ETF or a share price in dollars, never "the index". */
  label: string;
  address: `0x${string}`;
  decimals: number;
  chain: "ethereum";
}

// Research §3, table "Ethereum mainnet", marketHours us_equities_24/5,
// heartbeat 86,400 s, deviation 0.5%, decimals 8. These five are the whole
// verified equity set on this chain (AAPL / MSFT / AMZN / META were verified
// on Optimism only), so one RPC serves all of them. Constants, never input.
export const FEEDS: readonly ChainlinkFeed[] = [
  { symbol: "chainlink:SPY", label: "SPY · S&P 500 ETF", address: "0x25efbA0d9b115D233cfA849F16BA743E8FFba2a1", decimals: 8, chain: "ethereum" },
  { symbol: "chainlink:QQQ", label: "QQQ · Nasdaq-100 ETF", address: "0xA1D955b4E582C784583df7071B8a3Fb6d4bcaC42", decimals: 8, chain: "ethereum" },
  { symbol: "chainlink:NVDA", label: "NVDA · Nvidia", address: "0x2c47b8CD75C818969b398911b70C633e280552d4", decimals: 8, chain: "ethereum" },
  { symbol: "chainlink:GOOGL", label: "GOOGL · Alphabet", address: "0x4720bcC6f940d709D7e2F510936e611Db07C240E", decimals: 8, chain: "ethereum" },
  { symbol: "chainlink:TSLA", label: "TSLA · Tesla", address: "0xB204328559E17F84eE7A285036AA0d47124F85D5", decimals: 8, chain: "ethereum" },
];

// The first is the RPC the research read every value from. The second
// answered the same batched calls with the same values on 2026-11-21 (120
// calls in one POST); other keyless endpoints tried that day rate-limited or
// refused batches. Both are keyless; only eth_call is ever sent to either.
export const RPC_URLS: readonly string[] = ["https://ethereum-rpc.publicnode.com", "https://rpc.mevblocker.io"];

/** latestRoundData() */
const SEL_LATEST = "0xfeaf968c";
/** decimals() */
const SEL_DECIMALS = "0x313ce567";
/** getRoundData(uint80) */
const SEL_ROUND = "0x9a6fc8f5";

const TIMEOUT_MS = 8_000;
/** A hop to another RPC after the first choice failed gets less time: the
 *  caller has already waited once. */
const LATER_HOP_TIMEOUT_MS = 5_000;
/** An RPC whose whole request failed is passed over for this long, so a
 *  dead first choice costs one timeout, not one on every 60 s refresh. */
export const RPC_REST_MS = 3 * 60_000;
/** The whole read gives up starting new requests after this long. */
const BUDGET_MS = 16_000;
/** The search for the earlier price first probes 1, 2, 4 … rounds back, up
 *  to this many. NVDA wrote 88 rounds in the 24 h to 2026-11-20 and SPY 17,
 *  so a fixed-length walk is either too short or far too many calls. */
export const MAX_BACK = 4096;
/** Probes per feed in one narrowing request. */
export const PROBES = 64;
/** Narrowing requests after the first probe. 65 × 65 > MAX_BACK / 2, the
 *  widest gap the first probe can leave, so two always finish it: a whole
 *  read is at most four POSTs. */
export const NARROW_REQUESTS = 2;
const DAY_S = 86_400;
/** A feed not written for this long is not shown. Feeds pause from Friday
 *  evening to Sunday evening ET and on holidays; four days covers a long
 *  weekend and nothing more. */
export const STALE_S = 4 * DAY_S;
/** A last update dated further ahead of this server's clock than this is
 *  not believed (a wrong RPC answer, or a clock that is behind): the "last
 *  update" time printed from it would be in the future. */
export const FUTURE_TOLERANCE_S = 10 * 60;
/** The comparison price must itself date from within this long before the
 *  24-hours-earlier mark, or "day change" would be the wrong name for it. */
const REFERENCE_MAX_GAP_S = 5 * DAY_S;

const PHASE_SHIFT = BigInt(64);
const AGG_MASK = (BigInt(1) << PHASE_SHIFT) - BigInt(1);
const INT256_SIGN = BigInt(1) << BigInt(255);
const TWO_256 = BigInt(1) << BigInt(256);

export interface Round {
  roundId: bigint;
  /** Signed, in the feed's own integer units. */
  answer: bigint;
  /** Seconds. */
  updatedAt: number;
}

/** Decodes latestRoundData() / getRoundData(): five 32-byte words —
 *  roundId, answer (int256), startedAt, updatedAt, answeredInRound.
 *  Returns null for anything that is not exactly that. */
export function decodeRound(hex: unknown): Round | null {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]{320}$/.test(hex)) return null;
  const word = (i: number) => BigInt(`0x${hex.slice(2 + i * 64, 66 + i * 64)}`);
  const raw = word(1);
  const answer = raw >= INT256_SIGN ? raw - TWO_256 : raw;
  const updatedAt = word(3);
  // Guards Number() below; a real timestamp is nowhere near this.
  if (updatedAt > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { roundId: word(0), answer, updatedAt: Number(updatedAt) };
}

/** A proxy round id is (phaseId << 64) | aggregatorRoundId. */
export function splitRoundId(roundId: bigint): { phase: bigint; agg: bigint } {
  return { phase: roundId >> PHASE_SHIFT, agg: roundId & AGG_MASK };
}

/** The id `back` rounds earlier IN THE SAME PHASE, or null when that would
 *  cross the phase boundary. Plain `roundId - n` past aggregator round 1
 *  lands in another aggregator's numbering, which is a different contract. */
export function earlierRoundId(roundId: bigint, back: number): bigint | null {
  const { phase, agg } = splitRoundId(roundId);
  const target = agg - BigInt(back);
  if (back < 1 || target < BigInt(1)) return null;
  return (phase << PHASE_SHIFT) | target;
}

/** answer / 10^decimals as a number, or null when it is not a usable price. */
export function toPrice(answer: bigint, decimals: number): number | null {
  if (answer <= BigInt(0) || answer > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const p = Number(answer) / 10 ** decimals;
  return Number.isFinite(p) && p > 0 ? p : null;
}

export function changePct(price: number, reference: number): number {
  return ((price - reference) / reference) * 100;
}

export interface Probe {
  /** Rounds before the latest one. */
  back: number;
  round: Round | null;
}

/** Where to look first: 1, 2, 4 … rounds back, never past aggregator round
 *  1 of the current phase (the last entry is clamped to it). */
export function firstBacks(latestRoundId: bigint): number[] {
  const { agg } = splitRoundId(latestRoundId);
  const deepest = Number(agg - BigInt(1) > BigInt(MAX_BACK) ? BigInt(MAX_BACK) : agg - BigInt(1));
  const out: number[] = [];
  for (let b = 1; b <= deepest; b *= 2) out.push(b);
  if (deepest >= 1 && out[out.length - 1] !== deepest) out.push(deepest);
  return out;
}

/** The offsets strictly between `lo` and `hi`: all of them when they fit in
 *  one request, otherwise PROBES evenly spaced ones. */
export function betweenBacks(lo: number, hi: number): number[] {
  const gap = hi - lo - 1;
  if (gap <= 0) return [];
  if (gap <= PROBES) return Array.from({ length: gap }, (_, i) => lo + 1 + i);
  const out = new Set<number>();
  for (let i = 1; i <= PROBES; i += 1) out.add(lo + Math.round((i * (gap + 1)) / (PROBES + 1)));
  return [...out].filter((b) => b > lo && b < hi).sort((x, y) => x - y);
}

export type Bracket =
  | { ok: true; lo: number; hi: Probe | null }
  | { ok: false; why: string };

/** Narrows the search for the price in force 24 h before the latest round.
 *  `lo` is the deepest offset known to be NEWER than that mark (0 = the
 *  latest round itself); `hi` is the shallowest known to be at or before it.
 *  `probes` are in ascending `back` order, i.e. newest first. Round times
 *  only ever go backwards as `back` grows, which is what makes this safe. */
export function narrow(probes: readonly Probe[], latestUpdatedAt: number, lo: number, hi: Probe | null): Bracket {
  const mark = latestUpdatedAt - DAY_S;
  let prev = latestUpdatedAt;
  for (const p of probes) {
    const r = p.round;
    // A missing round reads back as zeros or a revert. Stepping over it
    // would compare against a price from an unknown time.
    if (!r || r.updatedAt <= 0 || r.answer <= BigInt(0)) return { ok: false, why: "an earlier round could not be read" };
    if (r.updatedAt > prev) return { ok: false, why: "earlier rounds are out of time order" };
    prev = r.updatedAt;
    if (r.updatedAt > mark) {
      lo = Math.max(lo, p.back);
      continue;
    }
    if (!hi || p.back < hi.back) hi = p;
    // Anything deeper is older still and cannot change the answer, so a
    // months-old round that fails to read must not sink the search.
    break;
  }
  return { ok: true, lo, hi };
}

/** The reference round once the bracket has closed (hi is the round right
 *  after lo), or the reason it cannot be used, or null while still open. */
export function settled(b: { lo: number; hi: Probe | null }, latestUpdatedAt: number): { round: Round } | { why: string } | null {
  if (!b.hi || !b.hi.round || b.hi.back - b.lo !== 1) return null;
  // A feed that sat silent for most of a week has no "day" change to give.
  if (latestUpdatedAt - DAY_S - b.hi.round.updatedAt > REFERENCE_MAX_GAP_S) return { why: "the earlier price is too old to compare against" };
  return { round: b.hi.round };
}

// ── US regular-hours rule ───────────────────────────────────────────────

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;

// Intl with the zone name, never a fixed UTC offset: the offset changes
// twice a year and the zone database knows when.
const NY_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function nyClock(ms: number): { day: number; minutes: number } {
  const parts = NY_PARTS.formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: WEEKDAYS.indexOf(get("weekday") as (typeof WEEKDAYS)[number]),
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

/** Mon–Fri 9:30–16:00 in New York. Holidays and half days are NOT checked,
 *  which is why every sentence built from this says "regular hours". */
export function usSession(nowMs: number): { open: boolean; nextOpenDay: string } {
  const { day, minutes } = nyClock(nowMs);
  const weekday = day >= 1 && day <= 5;
  if (weekday && minutes >= OPEN_MIN && minutes < CLOSE_MIN) return { open: true, nextOpenDay: WEEKDAYS[day] };
  if (weekday && minutes < OPEN_MIN) return { open: false, nextOpenDay: WEEKDAYS[day] };
  // After Friday's close and on Saturday the next weekday is Monday.
  const next = day === 5 || day === 6 ? 1 : day + 1;
  return { open: false, nextOpenDay: WEEKDAYS[next] };
}

/** "Fri 5:38 p.m. ET" */
export function easternStamp(ms: number): string {
  const { day, minutes } = nyClock(ms);
  const h24 = Math.floor(minutes / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(minutes % 60).padStart(2, "0");
  return `${WEEKDAYS[day]} ${h12}:${mm} ${h24 < 12 ? "a.m." : "p.m."} ET`;
}

/** The one sentence group the panel prints under the prices, verbatim.
 *  The open / closed clause is true only at `nowMs`, so a caller serving a
 *  cached read rebuilds the note from the read's asOf on every request. */
export function buildNote(asOfMs: number, nowMs: number): string {
  const s = usSession(nowMs);
  const session = s.open
    ? "inside US regular hours (weekdays 9:30 a.m. to 4:00 p.m. ET, holidays not checked)"
    : `outside US regular hours, next regular session opens ${s.nextOpenDay} 9:30 a.m. ET (holidays not checked)`;
  return (
    // "Latest", and the clause after it: asOf is the newest of the feeds'
    // times and each row can be hours older, so a bare "Last update" would
    // overstate how fresh the other rows are.
    `ETF and share prices via Chainlink on Ethereum, read on-chain. Latest feed update ${easternStamp(asOfMs)} (each feed writes at its own time, so other rows can be older); ${session}. ` +
    "Feeds update on 0.5% moves, so a price can sit up to 0.5% from the last trade and is not an official close. " +
    "Day change is approximate: against the on-chain price 24 hours before each feed's last update."
  );
}

// ── JSON-RPC transport ──────────────────────────────────────────────────

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
interface Call {
  to: string;
  data: string;
}
/** One entry per call, index-aligned: the result hex, or null when that
 *  call failed (a revert, a missing entry). */
type BatchResult = (string | null)[];

const hostOf = (url: string) => url.replace(/^https:\/\//, "").replace(/\/.*$/, "");
const message = (err: unknown) => (err instanceof Error ? err.name === "TimeoutError" || err.name === "AbortError" ? "timed out" : err.message : "unknown error");

async function postBatch(url: string, calls: readonly Call[], fetchImpl: FetchLike, timeoutMs: number): Promise<BatchResult> {
  const res = await fetchImpl(url, {
    method: "POST",
    // A plain agent with no project or contact details in it.
    headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (compatible; feed-reader)" },
    body: JSON.stringify(
      calls.map((c, id) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to: c.to, data: c.data }, "latest"] }))
    ),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch {
    // The parser's own message quotes the body, and `errors` reaches the
    // panel: a gateway's HTML has no business there.
    throw new Error("the reply was not JSON");
  }
  // A whole-request refusal (rate limit, bad batch) is a single error object.
  if (!Array.isArray(body)) {
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    throw new Error(typeof code === "number" ? `RPC error ${code}` : "unexpected response shape");
  }
  const out: BatchResult = calls.map(() => null);
  let good = 0;
  // Matched by id: a batch reply may come back in any order.
  for (const item of body) {
    const it = item as { id?: unknown; result?: unknown } | null;
    if (!it || typeof it.id !== "number" || !Number.isInteger(it.id) || it.id < 0 || it.id >= calls.length) continue;
    if (typeof it.result === "string") {
      out[it.id] = it.result;
      good += 1;
    }
  }
  if (good === 0) throw new Error("every call in the batch failed");
  return out;
}

// Which RPCs failed lately. On globalThis, like the feed cache, so a dev
// hot reload does not forget it. Holds host URLs and times, nothing else.
const gl = globalThis as typeof globalThis & { __maxAiChainlinkRpcRest?: Record<string, number> };
const restUntil: Record<string, number> = (gl.__maxAiChainlinkRpcRest ??= {});

/** For the self-check only: start from "no RPC has failed". */
export function forgetRpcFailures(): void {
  for (const k of Object.keys(restUntil)) delete restUntil[k];
}

// ── The read ────────────────────────────────────────────────────────────

export interface ChainlinkRead {
  quotes: IndexQuote[];
  /** Newest updatedAt among the quotes shown, epoch ms; null when none. */
  asOf: number | null;
  /** Printed verbatim by the panel. */
  note: string;
  errors: string[];
}

/** Test seams only. Production callers pass nothing. */
export interface ReadDeps {
  fetchImpl?: FetchLike;
  now?: () => number;
  timeoutMs?: number;
}

export const NOT_CONNECTED_NOTE = "Not connected: the on-chain price feeds could not be read.";

const ticker = (f: ChainlinkFeed) => f.symbol.replace(/^chainlink:/, "");

export async function readChainlinkQuotes(deps: ReadDeps = {}): Promise<ChainlinkRead> {
  const errors: string[] = [];
  try {
    const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
    const now = deps.now ?? Date.now;
    const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
    const startedAt = now();

    // RPCs that failed in the last few minutes are passed over; when every
    // one of them has, all are tried again rather than giving up unasked.
    const rested = RPC_URLS.filter((u) => (restUntil[u] ?? 0) <= startedAt);
    const order = rested.length > 0 ? rested : RPC_URLS;
    // Once an RPC fails the rest of this read stays on the next one:
    // retrying a dead host for every request would double the wait.
    let rpc = 0;
    let hops = 0;
    const send = async (calls: readonly Call[]): Promise<BatchResult | null> => {
      for (; rpc < order.length; rpc += 1) {
        const hopTimeout = hops === 0 ? timeoutMs : Math.min(timeoutMs, LATER_HOP_TIMEOUT_MS);
        try {
          const out = await postBatch(order[rpc], calls, fetchImpl, hopTimeout);
          // Some calls came back without a result (per-call rate limiting,
          // a node missing state). Ask one other RPC for just those, once,
          // before the feeds they belong to are left out.
          const missing = out.flatMap((r, i) => (r === null ? [i] : []));
          const other = RPC_URLS.find((u) => u !== order[rpc]);
          if (missing.length > 0 && other && now() - startedAt <= BUDGET_MS) {
            try {
              const again = await postBatch(other, missing.map((i) => calls[i]), fetchImpl, Math.min(timeoutMs, LATER_HOP_TIMEOUT_MS));
              missing.forEach((i, k) => {
                out[i] = again[k];
              });
            } catch {
              // The calls stay missing; each feed that needed one is left
              // out below and named there. The other RPC's own health is
              // not judged from a retry of calls that already failed once.
            }
          }
          return out;
        } catch (err) {
          hops += 1;
          restUntil[order[rpc]] = now() + RPC_REST_MS;
          errors.push(`${hostOf(order[rpc])} did not answer (${message(err)}).`);
        }
      }
      return null;
    };

    // 1. One POST: the latest round and decimals() of every feed.
    const first = await send(FEEDS.flatMap((f) => [{ to: f.address, data: SEL_LATEST }, { to: f.address, data: SEL_DECIMALS }]));
    if (!first) return { quotes: [], asOf: null, note: NOT_CONNECTED_NOTE, errors };

    interface Live {
      feed: ChainlinkFeed;
      latest: Round;
      price: number;
      lo: number;
      hi: Probe | null;
      reference: Round | null;
      failed: string | null;
    }
    const live: Live[] = [];
    FEEDS.forEach((feed, i) => {
      const latest = decodeRound(first[i * 2]);
      const decHex = first[i * 2 + 1];
      const price = latest ? toPrice(latest.answer, feed.decimals) : null;
      if (!latest || price === null) {
        errors.push(`${ticker(feed)} left out: its latest on-chain value could not be read.`);
      } else if (typeof decHex !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(decHex) || BigInt(decHex) !== BigInt(feed.decimals)) {
        // The scale is a constant here; if the contract disagrees, the price
        // would be off by a power of ten, so it is not shown at all.
        errors.push(`${ticker(feed)} left out: the feed's decimals could not be confirmed.`);
      } else if (latest.updatedAt - startedAt / 1000 > FUTURE_TOLERANCE_S) {
        errors.push(`${ticker(feed)} left out: its last on-chain update is dated in the future.`);
      } else if (startedAt / 1000 - latest.updatedAt > STALE_S) {
        errors.push(`${ticker(feed)} left out: its last on-chain update is more than 4 days old.`);
      } else {
        live.push({ feed, latest, price, lo: 0, hi: null, reference: null, failed: null });
      }
    });

    // 2. Find the price in force 24 h earlier: probe 1, 2, 4 … rounds back,
    //    then close the gap. Every feed shares each POST.
    for (let request = 0; request <= NARROW_REQUESTS; request += 1) {
      const pending = live.filter((l) => !l.reference && !l.failed);
      if (pending.length === 0) break;
      if (now() - startedAt > BUDGET_MS) {
        for (const l of pending) l.failed = "the read ran out of time";
        break;
      }
      const plan: { l: Live; from: number; backs: number[] }[] = [];
      const calls: Call[] = [];
      for (const l of pending) {
        const backs = request === 0 ? firstBacks(l.latest.roundId) : l.hi ? betweenBacks(l.lo, l.hi.back) : [];
        const from = calls.length;
        for (const back of backs) {
          // Null only past aggregator round 1; firstBacks never asks for that.
          const id = earlierRoundId(l.latest.roundId, back);
          if (id !== null) calls.push({ to: l.feed.address, data: SEL_ROUND + id.toString(16).padStart(64, "0") });
        }
        // Nothing earlier in this phase: the aggregator was swapped and the
        // new one has one round. The old phase is another contract's
        // numbering, so the search stops here rather than guess across it.
        if (calls.length === from) l.failed = "the feed's history starts too recently";
        else plan.push({ l, from, backs });
      }
      if (calls.length === 0) break;
      const res = await send(calls);
      if (!res) {
        for (const p of plan) p.l.failed = "earlier rounds could not be read";
        break;
      }
      for (const { l, from, backs } of plan) {
        const probes = backs.map((back, k) => ({ back, round: decodeRound(res[from + k]) }));
        const next = narrow(probes, l.latest.updatedAt, l.lo, l.hi);
        if (!next.ok) {
          l.failed = next.why;
          continue;
        }
        l.lo = next.lo;
        l.hi = next.hi;
        // Every probe was newer than the 24 h mark, down to the start of the
        // phase or the depth limit.
        if (!l.hi) {
          l.failed = "the feed's history does not reach back 24 hours";
          continue;
        }
        const done = settled(l, l.latest.updatedAt);
        if (done && "round" in done) l.reference = done.round;
        else if (done) l.failed = done.why;
      }
    }

    const quotes: IndexQuote[] = [];
    let newest = 0;
    for (const l of live) {
      const ref = l.reference ? toPrice(l.reference.answer, l.feed.decimals) : null;
      if (ref === null) {
        // Dropped, not shown with 0%: a flat reading would be an invention.
        errors.push(`${ticker(l.feed)} left out: its day change could not be worked out (${l.failed ?? "the search did not finish"}).`);
        continue;
      }
      quotes.push({ symbol: l.feed.symbol, label: l.feed.label, price: l.price, changePct: changePct(l.price, ref) });
      newest = Math.max(newest, l.latest.updatedAt);
    }
    if (quotes.length === 0) return { quotes: [], asOf: null, note: NOT_CONNECTED_NOTE, errors };
    const asOf = newest * 1000;
    return { quotes, asOf, note: buildNote(asOf, now()), errors };
  } catch (err) {
    // Nothing above is expected to throw; this keeps the promise that a
    // caller never has to catch.
    errors.push(`On-chain price read failed (${message(err)}).`);
    return { quotes: [], asOf: null, note: NOT_CONNECTED_NOTE, errors };
  }
}
