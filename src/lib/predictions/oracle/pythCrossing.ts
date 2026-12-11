// The Pyth crossing print for an anchor — the only Pyth evidence an on-chain
// market settles on (THESIS-RESOLUTION-SPEC, "Valid evidence"; keeper and app
// change 9). Shared by the thesis price layer and the escrow keeper.
//
// The crossing print for anchor A is the one update with
// prev_publish_time < A <= publish_time; exactly one print per feed passes.
// Hermes's timestamp endpoint returns each feed's first update at or after a
// second, with its prev_publish_time, so asking for A and checking the pair is
// enough. A print that passes but has conf/price above MAX_CONF_BPS, or a price
// at or below zero, is UNUSABLE: it does not void the market, it moves the
// anchor to the next rung after its publish_time (decision 15, accepted).
//
// THE KEY (founder 2026-12-11: "Pyth's paid plan is deferred — majors stay
// display-only until that subscription is active, no code changes needed when
// it flips on"): with no PYTH_API_KEY nothing here touches the network.

/** cc3545f8:programs/prediction-escrow/src/constants.rs — conf/price cap, in bps. */
export const MAX_CONF_BPS = 50;

export type CrossingPrint = {
  priceUsd: number;
  confUsd: number;
  publishTimeS: number;
  prevPublishTimeS: number;
  /** The signed payload (hex), to post and to store for re-delivery. */
  binaryHex: string | null;
};

export type CrossingRead =
  | { ok: true; print: CrossingPrint }
  | { ok: false; code: "UNUSABLE_PRINT"; detail: string; publishTimeS: number }
  | { ok: false; code: string; detail: string };

const num = (v: unknown): number => (typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN);

/** Strict parse of Hermes's parsed update for one feed, checked against the anchor. */
export function parseCrossing(body: unknown, feedId: string, anchorS: number): CrossingRead {
  const want = feedId.replace(/^0x/, "").toLowerCase();
  const parsed = typeof body === "object" && body !== null ? (body as { parsed?: unknown }).parsed : undefined;
  if (!Array.isArray(parsed)) return { ok: false, code: "SOURCE_UNPARSEABLE", detail: "No parsed array." };
  const entry = parsed.find(
    (p) => typeof p === "object" && p !== null && String((p as { id?: unknown }).id ?? "").replace(/^0x/, "").toLowerCase() === want
  ) as { price?: Record<string, unknown>; metadata?: Record<string, unknown> } | undefined;
  if (!entry || typeof entry.price !== "object" || entry.price === null) {
    return { ok: false, code: "SOURCE_UNPARSEABLE", detail: "The feed is not in the response." };
  }
  const raw = num(entry.price.price);
  const conf = num(entry.price.conf);
  const expo = num(entry.price.expo);
  const publishTimeS = num(entry.price.publish_time);
  const prevPublishTimeS = num(entry.metadata?.prev_publish_time);
  if (![raw, conf, expo, publishTimeS, prevPublishTimeS].every(Number.isFinite) || expo < -18 || expo > 0) {
    return { ok: false, code: "SOURCE_UNPARSEABLE", detail: "A field is missing or not a number." };
  }
  if (!(prevPublishTimeS < anchorS && anchorS <= publishTimeS)) {
    return {
      ok: false,
      code: "NOT_CROSSING",
      detail: `prev_publish_time ${prevPublishTimeS} < anchor ${anchorS} <= publish_time ${publishTimeS} does not hold.`,
    };
  }
  const scale = 10 ** expo;
  const priceUsd = raw * scale;
  const confUsd = conf * scale;
  if (!(priceUsd > 0) || (confUsd / priceUsd) * 10_000 > MAX_CONF_BPS) {
    return {
      ok: false,
      code: "UNUSABLE_PRINT",
      detail: `price ${priceUsd}, conf ${confUsd}: over ${MAX_CONF_BPS} bps or not positive.`,
      publishTimeS,
    };
  }
  const data = (body as { binary?: { data?: unknown } }).binary?.data;
  const binaryHex = Array.isArray(data) && typeof data[0] === "string" ? data[0] : null;
  return { ok: true, print: { priceUsd, confUsd, publishTimeS, prevPublishTimeS, binaryHex } };
}

type Env = Record<string, string | undefined>;

/** Both settings present: the Hermes host and the paid key. */
export function pythConfigured(env: Env = process.env): boolean {
  return Boolean(env.PYTH_HERMES_URL?.trim() && env.PYTH_API_KEY?.trim());
}

/** Fetch the crossing print for `anchorS`. No key → no request at all. */
export async function fetchCrossing(
  feedId: string,
  anchorS: number,
  deps: { env?: Env; fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<CrossingRead> {
  const env = deps.env ?? process.env;
  if (!pythConfigured(env)) {
    return { ok: false, code: "PYTH_NOT_SUBSCRIBED", detail: "PYTH_API_KEY or PYTH_HERMES_URL is not set; majors are display-only." };
  }
  const base = env.PYTH_HERMES_URL!.trim().replace(/\/$/, "");
  const id = feedId.replace(/^0x/, "").toLowerCase();
  const url = `${base}/v2/updates/price/${anchorS}?ids%5B%5D=${id}&parsed=true&encoding=hex`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), deps.timeoutMs ?? 8_000);
  try {
    const res = await (deps.fetchImpl ?? fetch)(url, {
      headers: { Authorization: `Bearer ${env.PYTH_API_KEY!.trim()}` },
      signal: ac.signal,
      cache: "no-store",
    });
    // 404: the second is too recent to be served yet, or nothing within
    // Hermes's search window — price unavailable, the ladder retries.
    if (res.status === 404) return { ok: false, code: "NOT_YET_SERVED", detail: "Hermes has no update at or after the anchor yet." };
    // 401/403: a key or plan problem — a logic failure that alerts at once.
    if (res.status === 401 || res.status === 403) return { ok: false, code: "KEY_REFUSED", detail: `Hermes answered ${res.status}.` };
    if (!res.ok) return { ok: false, code: "SOURCE_HTTP", detail: `Hermes answered ${res.status}.` };
    return parseCrossing(await res.json(), feedId, anchorS);
  } catch (e) {
    return { ok: false, code: "SOURCE_UNREACHABLE", detail: e instanceof Error ? e.message : "fetch failed" };
  } finally {
    clearTimeout(timer);
  }
}
