// Max with a connected model behind it: what the phone's drawer and the routes
// under /api/max say to each other. No "use client" and nothing server-only, so
// both sides read this one.
//
// Founder, 2026-12-30: a person connects a premier model (Claude, ChatGPT, Grok)
// with their own key, and "each connected model gets its own isolated wallet that
// the user funds. The model never touches the user's primary wallet." They talk
// to Max, he reads every action back, and it happens when they say "confirm":
// "No confirmation taps. Confirmation is by voice." What he may propose at all is
// held inside rules they set once.
//
// Who does what:
//   the model   answers, and may ask for an action through a tool
//   the server  works the action out (price, size, rules), writes the sentence
//               that is read back, keeps it for a minute, and builds the bytes
//   the device  signs those bytes with that model's own wallet, without a word

import type { ConnectedAppId } from "@/lib/connected-apps/providers";
import type { ChartWindow } from "@/lib/marketTokens/candleSizes";
import type { PerpDone, PerpJob, Side } from "./perps/types";

export type ModelId = Exclude<ConnectedAppId, "x">;
/** In the order the cards stand in. */
export const MODEL_IDS: readonly ModelId[] = ["claude", "chatgpt", "grok"];
export const isModelId = (v: unknown): v is ModelId => MODEL_IDS.includes(v as ModelId);

/** What a model may trade. */
export const ASSET_KINDS = ["tokens", "stocks", "perps", "nfts", "thesis"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_LABEL: Record<AssetKind, string> = { tokens: "Tokens", stocks: "Stocks", perps: "Perps", nfts: "NFTs", thesis: "Thesis" };

/** The person's rules for one model, set once, changed by hand or by voice. */
export interface Rules {
  /** The most it may have in one position, in whole dollars. */
  positionUsd: number;
  /** The most it may be down in one day, in whole dollars: what it sold at a
   *  loss and what it still holds at one. */
  dayLossUsd: number;
  can: AssetKind[];
}
/** What a new card starts with. Nothing is traded before they were saved once. */
export const FIRST_RULES: Rules = { positionUsd: 100, dayLossUsd: 50, can: ["tokens", "stocks"] };
export const MOST_RULE_USD = 100_000;

/** One thing a model's wallet holds. */
export interface Held {
  /** Null where nobody knows it: no chart to open. */
  symbol: string;
  name: string;
  imageUrl: string | null;
  chain: string;
  address: string;
  units: number;
  usd: number | null;
  /** Since it was bought, where this wallet bought it. */
  gainUsd: number | null;
  /** A perp: which way it goes, and how far. */
  perp?: { side: Side; leverage: number };
}

export interface ModelWallet {
  solana: string;
  evm: string | null;
  /** Everything in it. Null while it could not be read: never zero. */
  usd: number | null;
  /** Of that, dollars free to trade with. */
  cashUsd: number | null;
  /** How far it is down today, zero when it is up. */
  lostTodayUsd: number | null;
  held: Held[];
  /** What waits for its price, the newest first. */
  waits: Waits[];
  /** Its perps account, which is apart from the rest: all that is in it, and what of that is free.
   *  The figures are null while they could not be read. Null or left out: it has none yet. */
  perps?: { usd: number | null; freeUsd: number | null } | null;
}

/** An order that waits for its price, as it is listed. */
export interface Waits {
  /** The action it was placed with. */
  id: string;
  coin: { symbol: string; name: string; imageUrl: string | null; chain: string; address: string };
  /** "Buy $50" · "Sell all of it" · "10x long, $50" */
  what: string;
  /** "At $0.0000212" */
  when: string;
  /** Dollars that are set aside for it. Null where there are none: a sale. */
  usd: number | null;
}

/** One model, as its card shows it. */
export interface ModelCard {
  model: ModelId;
  /** Its key is saved, or its sign-in stands. */
  connected: boolean;
  /** The last four characters of that key. */
  hint: string | null;
  /** Null until it has been made. */
  wallet: ModelWallet | null;
  /** Null until they were saved once. */
  rules: Rules | null;
  paused: boolean;
}

/** GET /api/max/agents */
export interface MaxState {
  /** MAXX AI is this account's (connected-apps/access.ts). */
  unlocked: boolean;
  models: ModelCard[];
  /** What is on its way, whoever said yes to it and wherever: the device looks after it. */
  working: ActionCard[];
  /** What a model's wallet can trade here. A kind that is not in it is not
   *  offered. */
  kinds: AssetKind[];
  /** The server can make out a recording. Without it the phone's own ear is
   *  used, and the words are sent as text. */
  hears: boolean;
}

/** POST /api/max/agents { model, identityToken }: give this model its wallet. Or
 *  the account has none to give yet: the device makes one more, and asks again. */
export type SetUpAnswer = { card: ModelCard } | { make: true };

/** PATCH /api/max/agents/[model]: what a slide on its card saves. */
export type CardChange = { rules: Rules } | { paused: boolean };

/* ── Actions ─────────────────────────────────────────────────────────────── */

export type ActionKind = "buy" | "sell" | "withdraw" | "rules" | "pause" | "post" | "perp" | "order" | "cancel";
export type ActionState =
  /** Read back, and waiting for "confirm". */
  | "waiting"
  /** Confirmed, and on its way. */
  | "working"
  | "done"
  | "failed"
  | "cancelled"
  /** Nobody said confirm in time. */
  | "expired";

/** One action, as its card in the chat shows it. Every word and figure in it is
 *  the server's; none is the model's. */
export interface ActionCard {
  id: string;
  model: ModelId;
  kind: ActionKind;
  state: ActionState;
  /** "Buy $50 of BONK" */
  title: string;
  /** "You get" / "About 2.1M BONK" … two to four of them. */
  lines: { name: string; value: string }[];
  coin: { symbol: string; imageUrl: string | null; chain: string; address: string } | null;
  /** Until when it waits (ISO). */
  until: string;
  /** What became of it, in one sentence, once it is over. */
  outcome: string | null;
}

/** What the device has to do next, without asking anybody. */
export type Job =
  /** Sign these bytes (base64) with the model's own wallet, and hand them in. */
  | { do: "sign"; action: string; address: string; transaction: string }
  /** Publish this as the person's own post (POST /api/posts). */
  /** Trade on its perps account (perps/hand.ts). */
  | PerpJob
  | { do: "post"; action: string; body: string };

/* ── What he puts on the screen ─────────────────────────────────────────── */

/** One thing on the market, with its figures as they stood when he looked. Every word and figure
 *  in it is the server's; none is the model's. */
export interface Shown {
  symbol: string;
  name: string;
  imageUrl: string | null;
  /** As the charts know it: a coin's network and its address there, "perp" and its market's key,
   *  or "nft" and its collection's name in an address. */
  chain: string;
  address: string;
  /** It was launched on Sigma, so its chart is our own. */
  launch?: true;
  /** What one costs: of a collection, what one is minted at. */
  priceUsd: number | null;
  /** Over a day, in percent. */
  dayPct: number | null;
  capUsd: number | null;
  /** "24h volume" / "$84.1M" … */
  facts: { name: string; value: string }[];
}
/** As many as he puts on the screen at once. */
export const MOST_SHOWN = 6;

/** Beside his words: a chart with its figures, a few to choose from, what a wallet holds, or what
 *  waits for its price in it. Founder, 2027-01-01: "Maxx ai should be able to pull up metrics and
 *  charts if needed." */
export type Show =
  | { what: "chart"; of: Shown; window: ChartWindow }
  | { what: "list"; of: Shown[] }
  | { what: "wallet"; card: ModelCard }
  | { what: "orders"; of: Waits[] };

/* ── A turn ──────────────────────────────────────────────────────────────── */

export interface Said {
  who: "you" | "max";
  text: string;
}
/** The most of a conversation that is sent along. */
export const MOST_SAID = 24;
export const MOST_TEXT = 2000;
/** The longest a button is held, and the largest recording that is taken. */
export const MOST_TALK_MS = 45_000;
export const MOST_TALK_BYTES = 4_000_000;

/** What they are looking at. */
export interface Looking {
  /** On the screen behind the drawer. */
  coin?: { chain: string; address: string; symbol?: string } | null;
  /** What he showed them last. "Buy it" is about that. */
  shown?: { chain: string; address: string; symbol: string }[];
}

/** POST /api/max/turn: multipart with `audio` (what was held down) or `text`, and
 *  `about` = JSON of this. */
export interface TurnAbout {
  /** Who is asked. Null: Max himself, who knows the markets and holds nothing. */
  model: ModelId | null;
  /** The action that waits, while it is the last thing he read back here. A "confirm" is never
   *  about one that was read back on another device, or whose answer never arrived, or that
   *  something else was talked about after: that one is read back once more. */
  waiting: string | null;
  said: Said[];
  looking: Looking;
}

export interface TurnAnswer {
  /** What was understood, of a recording. Null when it could not be made out:
   *  `reply` then asks for it again. */
  heard: string | null;
  /** The server can't listen now: the next one goes through the phone's own ear. */
  deaf?: true;
  /** What Max says. Shown, and spoken. */
  reply: string;
  /** What he puts on the screen with it. */
  show?: Show | null;
  /** The action this turn made, moved or ended. */
  action: ActionCard | null;
  job: Job | null;
}

/** GET /api/max/actions?model=: what was said yes to, newest first. It only reads:
 *  an action that is on its way moves on by { look: true } below. */
export interface Activity {
  actions: (ActionCard & { at: string })[];
}

/** POST /api/max/agents/[model]/slide { usd } | { all: true }: money back to the
 *  person's own balance, by a slide on the card. It answers as an action does.
 *
 *  POST /api/max/actions/[id], the device's answer to a job. */
export type JobDone =
  | { signed: string }
  | { posted: string }
  | { perp: PerpDone }
  | { failed: true }
  /** Not wanted after all, while it still waits. */
  | { cancel: true }
  /** Nothing new from here: what became of it? It may name the job again, where the
   *  answer that first did was lost. */
  | { look: true };
export interface ActionAnswer {
  /** Null: nothing to be said (again). */
  reply: string | null;
  action: ActionCard;
  job: Job | null;
}

/** What has become of the orders that wait in a wallet, as far as there is anything to say of it or to
 *  sign. */
export interface OrderNews {
  news: ActionAnswer[];
}
/** POST /api/max/agents/[model]/orders: what of its news this phone has by now. The rest comes again. */
export interface OrdersAsk {
  heard: { action: string; reply: string }[];
}

/** Every refusal of these routes: `error`, and a sentence fit to be shown. */
export type MaxError =
  | "UNAUTHENTICATED"
  | "NOT_SUBSCRIBED"
  | "NOT_READY"
  | "BAD_REQUEST"
  | "RATE_LIMITED"
  | "NOT_FOUND"
  | "SERVER_ERROR";
export interface MaxRefusal {
  error: MaxError;
  message: string;
}
