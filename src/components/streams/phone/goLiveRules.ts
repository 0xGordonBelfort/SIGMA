// What the phone's Go Live page goes by: what is still missing and where it is put right, what
// its rows say, and what is sent. Pure: goLiveRules.check.ts runs it.

import { keptOf } from "@/components/liveroom/phone/real/room";
import type { Linked } from "@/components/liveroom/phone/roomDesk";
import type { KeptChart } from "@/lib/streams/chart";
import { defaultScheduleLocal, formatSlot, goLiveBody, isTaggableMint, type Privacy, type WalletChoice } from "../goLive";
import { fromKeys } from "../ScheduleWheel";

/** As much as the server takes of each (api/streams). */
export const MOST = { title: 120, about: 500, knows: 1_000, ticker: 20 } as const;

/** What the host links: what the room's Chart tab shows, and whose coin it is. */
export interface Coin extends Linked {
  name: string;
  /** The wallet that made it, where that is known. */
  maker: string | null;
}

/** All there is on the page and in its drawers. */
export interface Setup {
  title: string;
  about: string;
  /** Where the graphic is kept, once it is. */
  picture: string | null;
  coin: Coin | null;
  /** Off, it starts with the slide. */
  later: boolean;
  slot: { date: string; time: string };
  record: boolean;
  who: Privacy;
  gate: "SOLANA_NFT" | "SOLANA_SPL";
  gateMint: string;
  gateLeast: string;
  superChats: boolean;
  paidTo: WalletChoice;
  charity: string;
  pilot: boolean;
  knows: string;
  openOnChart: boolean;
  share: boolean;
}

/** As the desktop's form opens. */
export const opening = (): Setup => ({
  title: "",
  about: "",
  picture: null,
  coin: null,
  later: false,
  slot: defaultScheduleLocal(),
  record: false,
  who: "PUBLIC",
  gate: "SOLANA_NFT",
  gateMint: "",
  gateLeast: "",
  superChats: true,
  paidTo: "MINE",
  charity: "",
  pilot: false,
  knows: "",
  openOnChart: false,
  share: true,
});

/** Who a room lets in. The last is offered to an account that takes subscribers. */
export const WHO: readonly { key: Privacy; name: string }[] = [
  { key: "PUBLIC", name: "Everybody" },
  { key: "REQUEST_ACCESS", name: "On request" },
  { key: "TOKEN_GATE", name: "Token holders" },
  { key: "SUBSCRIBERS", name: "Subscribers" },
];

const startOf = ({ slot }: Setup): Date | null => fromKeys(slot.date, slot.time);

/** What the slide waits for, and where that is: on the page, or in one of its drawers. */
export interface Want {
  words: string;
  at: "title" | "starts" | "more" | null;
}

export function wants(s: Setup, sending: boolean, now: number): Want | null {
  if (!s.title.trim()) return { words: "Add a title", at: "title" };
  if (s.later && !((startOf(s)?.getTime() ?? 0) > now)) return { words: "Pick a later time", at: "starts" };
  if (s.who === "TOKEN_GATE") {
    const what = s.gate === "SOLANA_NFT" ? "the NFT's address" : "the token's address";
    if (!s.gateMint.trim()) return { words: `Add ${what}`, at: "more" };
    if (!isSolana(s.gateMint)) return { words: `Check ${what}`, at: "more" };
    if (s.gate === "SOLANA_SPL" && !(Number(s.gateLeast) > 0)) return { words: "Set how many they must hold", at: "more" };
  }
  // The desktop says beside its box that an empty one pays the host. Here the page asks for it.
  if (s.superChats && s.paidTo === "CHARITY" && !isSolana(s.charity)) return { words: `${s.charity.trim() ? "Check" : "Add"} the charity's address`, at: "more" };
  if (sending) return { words: "Your graphic is still on its way", at: null };
  return null;
}

/** "Sat, Jan 2, 9:00 AM". */
export const slotWords = ({ slot }: Setup): string => formatSlot(slot.date, slot.time).replace(/[\u2009\u202f\u00a0]/g, " ");

/** The line under "Advanced options": what is on. */
export const moreWords = (s: Setup): string => [WHO.find((w) => w.key === s.who)?.name, s.superChats ? "Super Chats" : null, s.pilot ? "MAXX AI" : null].filter(Boolean).join(" · ");

/** An address of Solana's. */
export const isSolana = isTaggableMint;

/** "$SIGMA", and a perp as it is called: "BTC-PERP". */
export const calledOf = (coin: Coin): string => (coin.token ? `$${coin.ticker}` : coin.ticker);

/** The coin as the create call takes one: a mint on Solana. */
export const tagOf = (coin: Coin | null): { mint: string; ticker: string } | null =>
  coin?.token?.chain === "solana" && isSolana(coin.token.address) ? { mint: coin.token.address, ticker: coin.ticker.slice(0, MOST.ticker) } : null;

/** Any other, a coin on another network or a perp: the room is told of it once it is there, as
 *  its own "Link chart" tells it (PUT /api/streams/[id]/pinned-state). */
export const pinOf = (coin: Coin | null): { tradeToken: KeptChart & { athUsd: null } } | null => (coin && !tagOf(coin) ? { tradeToken: { ...keptOf(coin), athUsd: null } } : null);

/** One of the host's own wallets made it. */
export const madeBy = (coin: Coin | null, wallets: readonly (string | null | undefined)[]): boolean => {
  const maker = coin?.maker?.toLowerCase();
  return maker !== undefined && wallets.some((w) => w?.toLowerCase() === maker);
};

/** What is sent, by the desktop's own builder. */
export const bodyOf = (s: Setup, mine: boolean) =>
  goLiveBody({
    title: s.title,
    description: s.about,
    backgroundUrl: s.picture ?? undefined,
    recordOption: s.record ? "LIVE_AND_RECORD" : "LIVE_ONLY",
    // A room that goes live is posted by the server, whatever this says. A planned one is posted
    // with this call: nothing is asked after the slide.
    shareToTimeline: s.later && s.share,
    superChatsEnabled: s.superChats,
    walletChoice: s.paidTo,
    charityWallet: s.charity,
    privacy: s.who,
    tokenGateChain: s.gate,
    tokenGateMint: s.gateMint,
    tokenGateMinAmount: s.gateLeast,
    coPilotEnabled: s.pilot,
    coPilotContext: s.knows,
    scheduledFor: s.later ? startOf(s)?.toISOString() : undefined,
    taggedToken: tagOf(s.coin),
    spaceType: mine ? "CREATOR" : "COMMUNITY",
    showTradingViewDefault: s.openOnChart,
  });

/** Why it didn't go through. */
export function refusal(code: string | null, later: boolean): string {
  switch (code) {
    case "UNAUTHORIZED":
      return "Sign in again, then slide";
    case "INVALID_BODY":
      return "Something in it can't be used. Check it and slide again";
    case "CREATOR_SUBS_NOT_ENABLED":
      return "Turn on subscriptions to let only subscribers in";
    case "RATE_LIMITED":
      return "That was too quick. Try again in a moment";
    default:
      return later ? "Can't schedule it right now. Try again" : "Can't go live right now. Try again";
  }
}
