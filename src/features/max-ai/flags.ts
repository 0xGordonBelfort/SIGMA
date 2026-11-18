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
