// Which liquidation sources are active, in order of preference, decided from
// configuration — the ONE place a source is chosen. Call sites ask the chain
// and never name a source.
//
// It must never read a key's value into anything but a "set / not set" test
// (the CoinGlass client reads its own key), and never list a source whose
// reply shape has not been seen live.
import "server-only";
import { resolveLiquidations } from "./chain";
import { REASON_NOT_CONNECTED } from "./coinglass";
import { coinglassSource } from "./coinglassSource";
import { heatmapSampleSource } from "./heatmapSample";
import type { LiquidationSource, LiquidationsResponse, SourceQuery } from "./source";

type Env = Record<string, string | undefined>;

/** Built once: a source is stateless apart from its client's own cache. */
const COINGLASS = coinglassSource();

/** Order of preference.
 *
 *   1. CoinGlass — when COINGLASS_API_KEY is set.
 *
 *   2. (EMPTY SLOT) a keyless free totals source. The one proposed on
 *      2026-11-21 was checked live and NOT wired: every data route answers
 *      401 without an account key, its free key excludes dashboards and
 *      continuous polling, and no keyed reply was seen, so there are no
 *      observed field names to parse. When a source IS verified, add its
 *      module beside coinglassSource.ts and one line here; its base URL comes
 *      from LIQUIDATION_FREE_API_URL (see .env.example), never from a
 *      constant that only the module knows.
 *
 *   3. Nothing — the chain then names Sigma's estimate and sends no number.
 *
 *  The venue behind Sigma Perps is not in the list: its public API has no
 *  market-wide liquidation feed and no position-level data (every candidate
 *  request type was refused on 2026-11-21), so there is nothing to ask. */
export function liquidationSources(env: Env = process.env): LiquidationSource[] {
  const sources: LiquidationSource[] = [];
  if (env.COINGLASS_API_KEY?.trim()) sources.push(COINGLASS);
  return sources;
}

const SAMPLE = heatmapSampleSource();

/** The chain for one request: the configured sources, with the SAMPLE heat
 *  map first only when the request asked for it. A real request never has
 *  the sample in its list, so it cannot be answered from it (the chain's
 *  cache keys also start with the source id). Pure, for the self-check. */
export function sourcesForRequest(
  configured: readonly LiquidationSource[],
  opts: { sample?: boolean } | undefined,
  sample: LiquidationSource = SAMPLE
): LiquidationSource[] {
  return opts?.sample === true ? [sample, ...configured] : [...configured];
}

/** What the route sends. Never throws. `opts.sample`: the heat map is the
 *  sample (heatmapSample.ts); the totals and the extras stay the configured
 *  sources'. */
export function getLiquidationsResponse(q: SourceQuery, opts?: { sample?: boolean }): Promise<LiquidationsResponse> {
  // Read per call, so a key added to the environment takes effect without a
  // code change.
  return resolveLiquidations(q, sourcesForRequest(liquidationSources(), opts), { noSourceReason: REASON_NOT_CONNECTED });
}
