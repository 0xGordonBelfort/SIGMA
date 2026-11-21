// Server-only reader for the "Prediction markets" strip: odds on macro
// questions (Fed decisions, US inflation prints, elections, crypto-wide
// questions) read from Polymarket's public, keyless, read-only endpoints.
//
// It must never throw out of readPredictionMarkets, never send a key, a
// cookie, a wallet or any user data, never take a host, a path or an id from
// input (the URLs are the constants below plus ids taken from the venue's
// own replies and pattern-checked first), never invent a probability, a
// change or a history point (a missing one is null / []), and never assign a
// direction (`lean`) without one of the two stated rules in leanFor.
//
// ── What was verified, with curl, on 2026-11-21 (04:30 UTC) ──────────────
// HOSTS, both keyless:
//   https://gamma-api.polymarket.com   events, markets, tags
//   https://clob.polymarket.com        price history (gamma has no such
//                                      route: /prices-history there is 404)
// LISTING. GET /events/keyset?closed=false&tag_slug=<slug>&order=volume24hr
//   &ascending=false&limit=<n>&liquidity_min=<usd>
//   → { events: [...], next_cursor }. The older GET /events and /markets
//   still answer but carry `deprecation: true`, a `sunset` date already
//   passed (2026-05-01) and `warning: use /events/keyset`, so they are not
//   used. `offset` is rejected on the keyset routes (422).
//   Narrowing to macro topics that really works: `tag_slug`. Checked slugs
//   (GET /tags/slug/<slug> → 200): fed (id 159), fed-rates (100196),
//   inflation (702), cpi (101701), elections (144), crypto (21), economy
//   (100328). Each event carries its own `tags: [{ id, slug, label }]`.
// EVENT FIELDS USED: id, slug, title, description, endDate (ISO), liquidity
//   (number), volume24hr (number), negRisk (true = the event's markets are
//   mutually exclusive outcomes of one question), tags[].slug, markets[].
// MARKET FIELDS USED: id, question, groupItemTitle (the outcome's name inside
//   an event, e.g. "25 bps increase"), outcomes and outcomePrices and
//   clobTokenIds (each a JSON-ENCODED STRING inside the JSON, e.g.
//   "[\"Yes\", \"No\"]" / "[\"0.885\", \"0.115\"]"), volume24hr (number,
//   often absent), oneDayPriceChange (a FRACTION, −0.04 = −4 points, often
//   absent), endDate, active, closed. An open event routinely contains
//   closed markets and inactive placeholders with no prices at all.
// HISTORY. GET https://clob.polymarket.com/prices-history?market=<token id>
//   &interval=1d&fidelity=30 → { history: [{ t: <unix seconds>, p: <0..1> }] },
//   about 45 points for the last 24 hours. An unknown token is 200 with
//   { history: [] }. The series' first-to-last move matched the market's
//   oneDayPriceChange on the market checked (−4.0 points).
// RATE LIMITS (docs.polymarket.com/api-reference/rate-limits, IP-based,
//   throttled rather than rejected): gamma /events 500 requests / 10 s,
//   clob /prices-history 1,000 / 10 s. One refresh here is at most 5 + 12
//   requests, at most once a minute. Upstream replies are themselves cached
//   (cache-control max-age 300 on events, 90 on history).
// TERMS (polymarket.com/tos, read the same day): no attribution wording was
//   found; the strip says "via Polymarket" and links every row to its
//   market. The terms DO restrict use of the data, "directly or through an
//   API", by non-retail professional capital-markets entities and by market
//   data distributors unless agreed in writing. Whether Sigma falls under
//   that is a founder / legal call and is NOT settled by this file.
// CORS: not relevant, every request is made from the server.
import "server-only";
import type { PredictionFeed, PredictionMarket } from "../core/analysisTypes";

export type PredictionTopic = PredictionMarket["topic"];

const GAMMA_EVENTS_URL = "https://gamma-api.polymarket.com/events/keyset";
const CLOB_HISTORY_URL = "https://clob.polymarket.com/prices-history";
const MARKET_PAGE_URL = "https://polymarket.com/event/";

/** One listing request per row. `limit` is small for elections: one such
 *  event can carry more than a hundred candidate markets. */
export const TOPIC_QUERIES: readonly { tag: string; limit: number }[] = [
  { tag: "fed", limit: 10 },
  { tag: "inflation", limit: 10 },
  { tag: "elections", limit: 4 },
  { tag: "crypto", limit: 10 },
  { tag: "economy", limit: 6 },
];

/** The explicit topic table: the venue's own tag slugs, first match wins in
 *  this order. An event matching none is "other". */
export const TOPIC_TAGS: readonly { topic: PredictionTopic; tags: readonly string[] }[] = [
  { topic: "fed", tags: ["fed", "fed-rates", "fomc"] },
  { topic: "inflation", tags: ["inflation", "cpi", "us-cpi"] },
  { topic: "election", tags: ["elections", "us-presidential-election", "global-elections", "world-elections", "midterms", "primaries"] },
  { topic: "crypto", tags: ["crypto", "crypto-prices", "bitcoin", "ethereum"] },
];
/** Short-lived strike ladders ("Bitcoin above … today") are not macro
 *  questions; the venue marks them with these tags. */
const SKIP_TAGS: readonly string[] = ["hide-from-new", "daily", "weekly", "today"];

const TOPIC_RANK: Record<PredictionTopic, number> = { fed: 0, inflation: 1, election: 2, crypto: 3, other: 4 };
/** So twelve rows are not twelve Fed markets. Spare room is handed back to
 *  whatever ranks next. */
export const TOPIC_CAP: Record<PredictionTopic, number> = { fed: 4, inflation: 3, election: 2, crypto: 2, other: 1 };
export const MAX_MARKETS = 12;
/** THE FLOOR: an event is kept only with at least this much resting
 *  liquidity and this much traded in the last 24 hours, both in USD as the
 *  venue reports them. Below it a "price" is one stale quote. */
export const MIN_LIQUIDITY_USD = 10_000;
export const MIN_VOLUME_24H_USD = 1_000;
export const MAX_HISTORY_POINTS = 48;

const TIMEOUT_MS = 8_000;
const TTL_MS = 60_000;
const FAIL_TTL_MS = 30_000;
const DAY_MS = 86_400_000;
/** History points older than this are not "the last 24 hours". */
const HISTORY_WINDOW_MS = DAY_MS + 2 * 3_600_000;
/** A listing reply larger than this is refused rather than parsed. The
 *  largest seen was 2.4 MB (eight election events). */
const MAX_BODY_CHARS = 8_000_000;

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,199}$/;
const TOKEN_RE = /^[0-9]{1,90}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const RULE_CUT = "Rising odds of a rate cut have historically leaned up for risk assets.";
export const RULE_HIKE = "Rising odds of a rate hike have historically leaned down for risk assets.";
export const RULE_INFLATION_HIGH = "Rising odds of a higher inflation print have historically leaned down for risk assets.";
export const RULE_INFLATION_LOW = "Rising odds of a lower inflation print have historically leaned up for risk assets.";

// A plain agent with no project or contact details in it.
const HEADERS = { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; odds-reader)" };

// ── Parsing ──────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** A finite number from a number or a numeric string; anything else is null. */
export function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** The venue sends several arrays as JSON text inside the JSON. Accepts
 *  either form; anything else is null. */
export function parseList(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** A fraction of odds → percentage points, without float dust (−3.5, not
 *  −3.5000000000000004). */
const toPts = (fraction: number) => Math.round(fraction * 10_000) / 100;

const isoMs = (v: unknown): number | null => {
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

/** One open, priced market inside an event. */
interface Leg {
  id: string;
  question: string;
  /** The outcome's name inside its event, when the venue gives one. */
  label: string | null;
  /** The priced outcome names and their prices, same order. */
  outcomes: string[];
  prices: number[];
  tokens: string[];
  volume24h: number | null;
  change: number | null;
  endsAt: number | null;
}

/** null for anything that is not an open, fully priced market: closed,
 *  inactive, missing or malformed prices, mismatched lengths. */
function parseLeg(raw: unknown): Leg | null {
  if (!isObj(raw)) return null;
  if (raw.closed === true || raw.active === false || raw.acceptingOrders === false) return null;
  const id = str(raw.id);
  const question = str(raw.question);
  const outcomes = parseList(raw.outcomes);
  const prices = parseList(raw.outcomePrices);
  if (!id || !ID_RE.test(id) || !question || !outcomes || !prices) return null;
  if (outcomes.length < 2 || outcomes.length !== prices.length) return null;
  const names = outcomes.map(str);
  const values = prices.map(num);
  if (names.some((n) => n === null) || values.some((p) => p === null || p < 0 || p > 1)) return null;
  const tokens = (parseList(raw.clobTokenIds) ?? []).map((t) => (typeof t === "string" && TOKEN_RE.test(t) ? t : ""));
  return {
    id,
    question,
    label: str(raw.groupItemTitle),
    outcomes: names as string[],
    prices: values as number[],
    // Kept position-for-position with outcomes; "" where there is no usable id.
    tokens: outcomes.map((_, i) => tokens[i] ?? ""),
    volume24h: num(raw.volume24hr),
    change: num(raw.oneDayPriceChange),
    endsAt: isoMs(raw.endDate),
  };
}

export function classifyTopic(tagSlugs: readonly string[]): PredictionTopic {
  const have = new Set(tagSlugs.map((s) => s.toLowerCase()));
  for (const row of TOPIC_TAGS) if (row.tags.some((t) => have.has(t))) return row.topic;
  return "other";
}

// ── The direction rule ───────────────────────────────────────────────────
// Two rules only, and each is a WHITELIST of sentence shapes: a question gets
// a lean only when it is exactly one of the shapes below. A keyword found
// somewhere in a sentence is never enough — "Will the Fed skip a rate cut",
// "Will Powell say "hike"", "Will Bitcoin be above $100k after the CPI
// release" all contain the words and none of them is the rule. Everything
// else — elections, crypto questions, "no change", counts of cuts, rate
// levels, inflation buckets, parlays, emergency moves, conditionals — is
// null. Widening this means adding a shape here and a case to the check.

/** An exclusive Fed outcome is read only when it is exactly this shape. */
const FED_OUTCOME = /^(\d+)\+?\s*bps\s+(decrease|cut|increase|hike)$/i;
/** "Will the Fed cut rates …?": the Fed is the subject, the verb is the
 *  move, and "rate(s)" follows it directly. Group 1 is the verb. */
const FED_VERB_SHAPE =
  /^will the (?:fed|federal reserve|fomc) (cut|lower|decrease|reduce|raise|hike|increase) (?:(?:the|its) )?(?:(?:interest|policy|federal funds) )?rates?\b[^?]*\?$/i;
/** "Fed rate cut by March?", "Another Fed rate hike in 2026?". Group 1 is
 *  the move. An EMERGENCY cut is deliberately not this shape: it is a
 *  different event with no settled convention. */
const FED_NOUN_SHAPE = /^(?:another )?(?:fed|federal reserve) (?:interest )?rate (cut|hike) (?:in|by)\b[^?]*\?$/i;
/** Anything that turns the sentence round, makes it a count, a comparison
 *  or a condition, or brings in a second subject. With any of these present
 *  the side of the rule is not certain, so there is no lean. */
const UNSURE =
  /["“”'‘’]|\b(no|not|none|never|zero|without|fewer|less than|more than|at least|at most|pause|hold|unchanged|how many|times|or|and|if|unless|when|while|before the|against|end|stop|skip|delay|fail|refuse|reverse|avoid|emergency)\b/i;
/** A zero-sized move ("0 bps") is no move. */
const ZERO_SIZE = /(^|[^\d.,])0+(\.0+)?\+?\s*(bps?|basis|%|percent)/i;

const PCT = String.raw`\s*[-−]?\d+(?:\.\d+)?\s*%`;
/** Inflation itself must be the subject, right after "Will". */
const INFLATION_SUBJECT =
  /^will (?:the )?(?:(?:us|u\.s\.|annual|monthly|core|headline|yoy|year-over-year) )*(?:cpi|inflation)\b/i;
/** The comparator must sit directly on a percentage, a short way after the
 *  subject. A bare "over" ("year-over-year", "over the next …") or "under"
 *  with no number is not a comparator. */
const INFLATION_HIGH = new RegExp(String.raw`\b(?:cpi|inflation)\b[^?]{0,40}?(?:\b(?:more than|greater than|higher than|above|over|exceeds?|at least)|[≥>])` + PCT, "i");
const INFLATION_LOW = new RegExp(String.raw`\b(?:cpi|inflation)\b[^?]{0,40}?(?:\b(?:less than|lower than|below|under|at most)|[≤<])` + PCT, "i");
const INFLATION_UNSURE =
  /["“”'‘’]|\b(no|not|never|without|or|and|if|unless|when|while|after|before|falls?|fell|drops?|declines?|decreases?|slows?|avoids?|fails?|miss(?:es)?|stays?|remains?|expectations?|between)\b/i;

export function leanFor(input: {
  topic: PredictionTopic;
  /** The question the shown odds answer "yes" to. */
  question: string;
  /** The named outcome of an exclusive event, or null for a Yes/No market. */
  outcomeLabel: string | null;
  /** True only when the shown outcome is the "Yes" side of `question`. */
  isYes: boolean;
}): { lean: "up" | "down" | null; leanRule: string | null } {
  const none = { lean: null, leanRule: null };
  const cutRule = { lean: "up" as const, leanRule: RULE_CUT };
  const hikeRule = { lean: "down" as const, leanRule: RULE_HIKE };
  const q = input.question.trim().replace(/\s+/g, " ");
  if (input.topic === "fed") {
    if (input.outcomeLabel !== null) {
      const m = FED_OUTCOME.exec(input.outcomeLabel.trim());
      // "0 bps cut" is no cut.
      if (!m || Number(m[1]) === 0) return none;
      return /decrease|cut/i.test(m[2]) ? cutRule : hikeRule;
    }
    if (!input.isYes || UNSURE.test(q) || ZERO_SIZE.test(q)) return none;
    const m = FED_VERB_SHAPE.exec(q) ?? FED_NOUN_SHAPE.exec(q);
    if (!m) return none;
    return /^(cut|lower|decrease|reduce)$/i.test(m[1]) ? cutRule : hikeRule;
  }
  if (input.topic === "inflation") {
    // Only a threshold question has a side. "Will inflation be 3.7%" is a
    // bucket: rising odds of it say nothing about higher or lower.
    if (!input.isYes || input.outcomeLabel !== null) return none;
    if (!INFLATION_SUBJECT.test(q) || INFLATION_UNSURE.test(q)) return none;
    const high = INFLATION_HIGH.test(q);
    const low = INFLATION_LOW.test(q);
    if (high === low) return none;
    return high ? { lean: "down", leanRule: RULE_INFLATION_HIGH } : { lean: "up", leanRule: RULE_INFLATION_LOW };
  }
  return none;
}

// ── From an event to one row ─────────────────────────────────────────────

/** A row before its history is read. */
export interface Candidate extends Omit<PredictionMarket, "history"> {
  /** The shown outcome's token, for the history request; null when the venue
   *  gave none that passes the pattern check. */
  tokenId: string | null;
  /** The move worked out by the venue, in points; null when it sent none. */
  venueChangePts: number | null;
}

const US_TEXT = /\bU\.S\.|\bUS\b|United States|\bBLS\b|Bureau of Labor Statistics/;

/** One event → one row, or null when it is not shown: below the floor,
 *  already ended, a short-lived strike ladder, or with no open priced market. */
export function candidateFromEvent(raw: unknown, now: number): Candidate | null {
  if (!isObj(raw) || raw.closed === true || raw.active === false) return null;
  const slug = str(raw.slug);
  const title = str(raw.title);
  const id = str(raw.id);
  if (!slug || !SLUG_RE.test(slug) || !title || !id || !ID_RE.test(id)) return null;
  const liquidity = num(raw.liquidity);
  const volume = num(raw.volume24hr);
  if (liquidity === null || liquidity < MIN_LIQUIDITY_USD || volume === null || volume < MIN_VOLUME_24H_USD) return null;

  const tags = (Array.isArray(raw.tags) ? raw.tags : [])
    .map((t) => (isObj(t) ? str(t.slug) : null))
    .filter((s): s is string => s !== null);
  if (tags.some((t) => SKIP_TAGS.includes(t.toLowerCase()))) return null;
  let topic = classifyTopic(tags);
  // The inflation rule is about US prints. Another country's inflation
  // market stays in the list as "other", with no lean.
  if (topic === "inflation" && !tags.includes("us-cpi") && !US_TEXT.test(`${title} ${str(raw.description) ?? ""}`)) {
    topic = "other";
  }

  const legs = (Array.isArray(raw.markets) ? raw.markets : [])
    .map(parseLeg)
    .filter((l): l is Leg => l !== null && (l.endsAt === null || l.endsAt > now));
  if (legs.length === 0) return null;

  // Which leg speaks for the event. Exclusive outcomes of one question
  // (negRisk): the currently most likely one, named. Otherwise the event is
  // a set of separate Yes/No questions and the most traded one is shown
  // under its own wording.
  const exclusive = raw.negRisk === true && legs.length > 1;
  const yesPrice = (l: Leg) => {
    const i = l.outcomes.findIndex((o) => o.toLowerCase() === "yes");
    return i >= 0 ? l.prices[i] : -1;
  };
  const leg = exclusive
    ? [...legs].sort((a, b) => yesPrice(b) - yesPrice(a))[0]
    : [...legs].sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))[0];

  // Which outcome of that leg: "Yes" when there is one; for a two-sided
  // market with other names, the more likely side by its own name.
  let idx = leg.outcomes.findIndex((o) => o.toLowerCase() === "yes");
  const isYes = idx >= 0;
  if (!isYes) idx = leg.prices.indexOf(Math.max(...leg.prices));
  const named = exclusive && isYes && leg.label !== null;
  // The venue's one-day change is quoted for the first outcome. For another
  // outcome of a two-sided market it is the mirror; beyond that, unknown.
  const venueChange = leg.change === null ? null : idx === 0 ? leg.change : leg.outcomes.length === 2 ? -leg.change : null;
  // The event's title only fits a row that names its outcome. An unnamed
  // leg is shown under its own wording, so "… ? — Yes" always says what the
  // odds are for, and the lean below is read from the sentence the user sees.
  const question = named ? title : leg.question;
  const rule = leanFor({ topic, question: leg.question, outcomeLabel: named ? leg.label : null, isYes });

  return {
    id: `${id}:${leg.id}`,
    question,
    outcome: named ? (leg.label as string) : leg.outcomes[idx],
    probability: leg.prices[idx],
    changePts24h: venueChange === null ? null : toPts(venueChange),
    venueChangePts: venueChange === null ? null : toPts(venueChange),
    // An exclusive event is one question, so its whole volume is the figure;
    // a separate Yes/No question carries its own.
    volume24hUsd: exclusive || legs.length === 1 ? volume : leg.volume24h,
    endsAt: leg.endsAt ?? isoMs(raw.endDate),
    topic,
    lean: rule.lean,
    leanRule: rule.leanRule,
    url: `${MARKET_PAGE_URL}${slug}`,
    tokenId: leg.tokens[idx] !== "" ? leg.tokens[idx] : null,
  };
}

// The id is the last key so the order never depends on which listing
// request happened to answer first: the same replies give the same list.
const byRank = (a: Candidate, b: Candidate) =>
  TOPIC_RANK[a.topic] - TOPIC_RANK[b.topic] ||
  (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Events → the ranked list: topic priority (fed, inflation, election,
 *  crypto, other), then 24-hour volume, then id; at most TOPIC_CAP per topic, spare
 *  room refilled in rank order; never more than MAX_MARKETS. */
export function rankCandidates(events: readonly unknown[], now: number): Candidate[] {
  const seen = new Set<string>();
  const all: Candidate[] = [];
  for (const e of events) {
    const c = candidateFromEvent(e, now);
    // The same event comes back under several tags.
    if (!c || seen.has(c.url)) continue;
    seen.add(c.url);
    all.push(c);
  }
  all.sort(byRank);
  const taken: Record<PredictionTopic, number> = { fed: 0, inflation: 0, election: 0, crypto: 0, other: 0 };
  const kept: Candidate[] = [];
  const spare: Candidate[] = [];
  for (const c of all) {
    if (taken[c.topic] < TOPIC_CAP[c.topic]) {
      taken[c.topic] += 1;
      kept.push(c);
    } else spare.push(c);
  }
  return [...kept, ...spare.slice(0, Math.max(0, MAX_MARKETS - kept.length))].slice(0, MAX_MARKETS).sort(byRank);
}

/** The history reply → probabilities, oldest first, last 24 hours only, at
 *  most MAX_HISTORY_POINTS (the newest are kept). Anything malformed is [] —
 *  a point is never filled in. */
export function trimHistory(body: unknown, now: number): number[] {
  if (!isObj(body) || !Array.isArray(body.history)) return [];
  const points: { t: number; p: number }[] = [];
  for (const row of body.history) {
    if (!isObj(row)) continue;
    const t = num(row.t);
    const p = num(row.p);
    if (t === null || p === null || p < 0 || p > 1) continue;
    const ms = t * 1000;
    if (ms < now - HISTORY_WINDOW_MS || ms > now + 5 * 60_000) continue;
    points.push({ t, p });
  }
  points.sort((a, b) => a.t - b.t);
  return points.slice(-MAX_HISTORY_POINTS).map((x) => x.p);
}

/** "Odds from Polymarket, read 04:30 UTC." A fixed format so the server and
 *  the browser print the same string. `hasCharts` false (no market's history
 *  could be read) drops the mention of a chart that is not drawn. */
export function buildNote(asOf: number, hasCharts = true): string {
  const d = new Date(asOf);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `Odds from Polymarket, a public prediction market, read ${hh}:${mm} UTC. ${hasCharts ? "Change and chart cover" : "Change covers"} the last 24 hours.`;
}

// ── Network ──────────────────────────────────────────────────────────────

export interface PredictionDeps {
  fetch?: typeof fetch;
  now?: () => number;
}
export interface PredictionRead {
  feed: PredictionFeed | null;
  errors: string[];
}

const reason = (err: unknown) =>
  err instanceof Error ? (err.name === "TimeoutError" || err.name === "AbortError" ? "timed out" : err.message) : "unknown error";

async function getJson(doFetch: typeof fetch, url: string): Promise<unknown> {
  const res = await doFetch(url, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY_CHARS) throw new Error("reply too large");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("reply was not JSON");
  }
}

const listingUrl = (q: { tag: string; limit: number }) =>
  `${GAMMA_EVENTS_URL}?closed=false&tag_slug=${q.tag}&order=volume24hr&ascending=false&limit=${q.limit}&liquidity_min=${MIN_LIQUIDITY_USD}`;

async function readUncached(deps: PredictionDeps): Promise<PredictionRead> {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const errors: string[] = [];

  const listings = await Promise.all(
    TOPIC_QUERIES.map(async (q) => {
      try {
        const body = await getJson(doFetch, listingUrl(q));
        if (!isObj(body) || !Array.isArray(body.events)) throw new Error("unexpected reply shape");
        return body.events as unknown[];
      } catch (err) {
        errors.push(`Polymarket ${q.tag} markets could not be read (${reason(err)}).`);
        return null;
      }
    })
  );
  // Every listing failed: not connected. An empty list would read as "no
  // markets are active", which is a different statement.
  if (listings.every((l) => l === null)) return { feed: null, errors };

  const asOf = now();
  const ranked = rankCandidates(listings.flatMap((l) => l ?? []), asOf);

  let historyMisses = 0;
  const markets = await Promise.all(
    ranked.map(async ({ tokenId, venueChangePts, ...row }): Promise<PredictionMarket> => {
      let history: number[] = [];
      if (tokenId !== null) {
        try {
          history = trimHistory(await getJson(doFetch, `${CLOB_HISTORY_URL}?market=${tokenId}&interval=1d&fidelity=30`), asOf);
        } catch {
          historyMisses += 1;
        }
      }
      // The venue's own figure first. Without it, the move across the series
      // just read; without either, unknown — never 0.
      const changePts24h =
        venueChangePts ?? (history.length >= 2 ? toPts(history[history.length - 1] - history[0]) : null);
      return { ...row, changePts24h, history };
    })
  );
  if (historyMisses > 0) {
    errors.push(
      `Polymarket odds history could not be read for ${historyMisses} of ${ranked.length} markets; those are shown without a chart.`
    );
  }
  return { feed: { markets, note: buildNote(asOf, markets.some((m) => m.history.length >= 2)), asOf }, errors };
}

interface Slot {
  at: number;
  ttl: number;
  value: PredictionRead | null;
  inflight: Promise<PredictionRead> | null;
}
// On globalThis so a dev hot-reload keeps the cache instead of refetching.
const g = globalThis as typeof globalThis & { __maxAiPolymarketCache?: Slot };
const slot: Slot = (g.__maxAiPolymarketCache ??= { at: 0, ttl: 0, value: null, inflight: null });

/** Macro prediction markets, most relevant first. Never throws: a source
 *  that could not be read is `feed: null` plus a line in `errors`. Cached for
 *  60 s (30 s after a failure or a partly failed read); concurrent callers share one read. Passing
 *  `deps` (the self-check does) bypasses the cache. */
export async function readPredictionMarkets(deps?: PredictionDeps): Promise<PredictionRead> {
  const guarded = (d: PredictionDeps) =>
    readUncached(d).catch(
      (err: unknown): PredictionRead => ({ feed: null, errors: [`Polymarket could not be read (${reason(err)}).`] })
    );
  if (deps) return guarded(deps);
  if (slot.value && Date.now() - slot.at < slot.ttl) return slot.value;
  slot.inflight ??= guarded({}).then((read) => {
    slot.value = read;
    slot.at = Date.now();
    // A read with any failed part (one topic, some charts) is retried on
    // the short clock too, so a partial list is not kept for a full minute.
    slot.ttl = read.feed && read.errors.length === 0 ? TTL_MS : FAIL_TTL_MS;
    slot.inflight = null;
    return read;
  });
  return slot.inflight;
}
