// Max AI feature flags. Both default OFF, so Sigma renders exactly as it does
// today until a flag is set. Same build-time env convention as
// `DEMO_MODE` (src/lib/demoMode.ts) and `DIAMONDS_ONCHAIN`.

/** The Sigma nav shortcut opens the full chart view (/max-ai) instead of the
 *  Max modal / dock view, and /max-ai is reachable outside development. */
export const MAX_AI_CHART_VIEW =
  process.env.NEXT_PUBLIC_MAX_AI_CHART_VIEW === "1";

/** The Max AI widget mounts on Sigma's existing charts (the expanded trading
 *  view first). */
export const MAX_AI_EMBED = process.env.NEXT_PUBLIC_MAX_AI_EMBED === "1";

/** The analysis box that works out entry, stop and target levels for the side
 *  the user chose, to accept or ignore. It moves beyond "Detection, not
 *  advice", so it has its own switch and stays OFF until it has been reviewed. */
export const MAX_AI_SUGGESTED_LEVELS = process.env.NEXT_PUBLIC_MAX_AI_SUGGESTED_LEVELS === "1";
