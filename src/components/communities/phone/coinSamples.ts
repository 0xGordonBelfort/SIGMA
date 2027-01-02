// A practice run's own coin (development only: /c/practice/profile?practice=1, and with &as=… what
// it has and has not), and what is posted about a coin there is no launch of. Loaded only for one.

import type { PostCardData } from "@/components/post/PostCard";
import { sampleTheses } from "@/components/token/phone/tabSamples";
import { demoExtrasFor } from "@/lib/communities/demo";
import { PERSONAS } from "@/lib/mock-content";
import type { PostThesis, TokenThesis } from "@/lib/thesis/tokenTheses";
import type { CoinOf } from "./rules";
import { practiceCommunity } from "./samples";

/** How many tokens a launch here has: what a market cap is a price of. */
const SUPPLY = 1e9;

/** `as`: "long" has the longest of everything, "bare" has next to nothing. */
export function practiceCoin(as = ""): CoinOf {
  const { mint, name, ticker, imageUrl, creator } = practiceCommunity(null, as);
  const long = as === "long";
  const { motif, hue } = demoExtrasFor(ticker);
  const coin: CoinOf = {
    mint,
    name,
    ticker,
    imageUrl,
    bannerUrl: "https://picsum.photos/seed/sigma-chill/1200/400",
    bannerMediaType: "image",
    description: "A guy who stays chill, whatever the chart does.\n\nNo roadmap, no promises. The art is free to use, the live room is on every evening, and the dev is in it.",
    creator,
    badges: PERSONAS[0].badges,
    marketCapUsd: long ? 128_400_000 : 418_000_000,
    change24hPct: long ? -12.34 : 3.42,
    holderCount: long ? 128_400 : 3_412,
    memberCount: long ? 128_400 : 1_247,
    socials: { website: "https://example.com", twitter: "https://x.com/example", telegram: "https://t.me/example" },
    motif,
    hue,
    chatEnabled: true,
    creatorAddress: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    made: "practice",
  };
  if (as !== "bare") return coin;
  return { ...coin, imageUrl: null, bannerUrl: null, description: null, creator: { handle: "", avatarUrl: null, isReal: false }, badges: [], marketCapUsd: null, change24hPct: null, holderCount: 0, memberCount: null, socials: {}, chatEnabled: false, creatorAddress: null };
}

export interface MadeLists {
  posts: readonly { post: PostCardData; sample: PostThesis }[];
  /** What its dev has called it at. */
  calls: readonly TokenThesis[];
}

export function madeLists(coin: CoinOf, now: number): MadeLists {
  const capUsd = coin.marketCapUsd;
  if (capUsd === null) return { posts: [], calls: [] };
  const priceUsd = capUsd / SUPPLY;
  const said = sampleTheses({ mint: coin.mint, name: coin.name, ticker: coin.ticker, imageUrl: coin.imageUrl, chain: "solana", priceUsd, capUsd }, now);
  const posts = said.map((of, i) => {
    const { id: by, username, displayName, avatarUrl, badges } = PERSONAS[(i + 1) % PERSONAS.length];
    const id = `demo-coin-${i}`;
    const thesis: TokenThesis = { ...of, postId: id, repostedBy: null, author: { id: by, handle: username, name: displayName, avatarUrl, x: null } };
    return {
      post: {
        id,
        body: of.text,
        type: "TEXT" as const,
        createdAt: new Date(of.at).toISOString(),
        author: { id: by, username, displayName, avatarUrl, badges },
        media: [],
        counts: { likes: of.hearts, comments: of.comments ?? 0, reposts: of.reposts ?? 0, bookmarks: 0 },
        viewer: { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
      },
      sample: { thesis, priceUsd, capUsd },
    };
  });
  // One of them, as if the dev had said it.
  return { posts, calls: coin.creator.isReal ? said.slice(1, 2) : [] };
}
