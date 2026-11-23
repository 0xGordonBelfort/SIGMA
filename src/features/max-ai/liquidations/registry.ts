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
import { HEATMAP_PREVIEW_ENABLED, heatmapPreviewSource } from "./heatmapPreview";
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

const PREVIEW = HEATMAP_PREVIEW_ENABLED ? heatmapPreviewSource() : null;

/** What the route sends. Never throws. `opts.preview` (development only —
 *  ignored in a production build): the heat map is the documented-shape
 *  fixture (heatmapPreview.ts), everything else as configured. */
export function getLiquidationsResponse(q: SourceQuery, opts?: { preview?: boolean }): Promise<LiquidationsResponse> {
  // Read per call, so a key added to the environment takes effect without a
  // code change.
  const sources = liquidationSources();
  if (HEATMAP_PREVIEW_ENABLED && opts?.preview === true && PREVIEW !== null) {
    return resolveLiquidations(q, [PREVIEW, ...sources], { noSourceReason: REASON_NOT_CONNECTED });
  }
  return resolveLiquidations(q, sources, { noSourceReason: REASON_NOT_CONNECTED });
}
