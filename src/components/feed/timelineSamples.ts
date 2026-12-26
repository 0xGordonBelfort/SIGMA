// What the four sample posts at the top of the timeline stand for on a phone,
// with the viewer's Demo switch on (phase2DemoQCards has their words): one
// thesis of each kind the approved card has, on real tokens at real prices, by
// post id.
//
//   demo-qcard-token-quote     held, with a target, and a market Yes leads
//   demo-qcard-token-repost    a token somebody shared and holds: no side
//   demo-qcard-token-quote-2   a perp, "x10 LONG", and no market yet
//   demo-qcard-market-quote    held, with a target, and a market No leads
//
// Loaded only when it is needed (FeedTabs).

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { sampleTokens } from "@/components/feed/home/thesisSamples";
import { sampleTheses } from "@/components/token/phone/tabSamples";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import type { PostThesis } from "@/lib/thesis/tokenTheses";

export type TimelineSamples = ReadonlyMap<string, PostThesis>;

let made: TimelineSamples | null = null;

export function timelineSamples(board: readonly BoardToken[], perps: readonly UniverseMarket[]): TimelineSamples {
  if (made) return made;
  const now = Date.now();
  const { spot, pairs } = sampleTokens(board, perps);
  const out = new Map<string, PostThesis>();
  const left = [...spot];
  // One of its samples (tabSamples sampleTheses), on the next token whose holder
  // got in under the target.
  const put = (post: string, kind: string, over: Partial<PostThesis> = {}) => {
    const offered = left.flatMap((token) => {
      const thesis = sampleTheses(token, now).find((t) => t.id.endsWith(`-${kind}`));
      return thesis ? [{ token, thesis }] : [];
    });
    const pick = offered.find(({ thesis: t }) => !t.targetUsd || !t.entryUsd || t.entryUsd < t.targetUsd) ?? offered[0];
    if (!pick) return;
    left.splice(left.indexOf(pick.token), 1);
    out.set(post, { thesis: pick.thesis, priceUsd: pick.token.priceUsd, capUsd: pick.token.capUsd, ...over });
  };
  put("demo-qcard-token-quote", "a");
  put("demo-qcard-token-repost", "d", { shared: true });
  put("demo-qcard-market-quote", "b");
  const perp = pairs[0];
  const long = perp && sampleTheses(perp, now).find((t) => t.id.endsWith("-c"));
  if (perp && long) {
    out.set("demo-qcard-token-quote-2", { thesis: { ...long, marketMint: `perp:${perp.mint}` }, priceUsd: perp.priceUsd, capUsd: null });
  }
  made = out;
  return out;
}
