"use client";

// What Max's drawer asks for, and how the app's own server is asked (lib/max/agent/types has every
// request and answer, and agent/hands what only the device can do). A practice run asks a pretend
// one that gives the same answers (practice.ts).

import type { PostCardData } from "@/components/post/PostCard";
import type { Hands } from "@/lib/max/agent/hands";
import type { ActionAnswer, Activity, CardChange, JobDone, MaxRefusal, MaxState, ModelCard, ModelId, OrderNews, OrdersAsk, TurnAbout, TurnAnswer } from "@/lib/max/agent/types";
import { askForm, type Ask, type JobHands } from "./turn";
import { hush, say } from "./voice";

/** An answer, with what the server's clock said when it gave it. */
type At<T> = T & { at: number | null };
/** What a slide on a model's card does: dollars out of its wallet, all it has of a coin made into them,
 *  a perp closed ("perp:BTC"), or an order that waits called off. */
export type Out = { usd: number } | { all: true } | { sell: string } | { close: string } | { cancel: string };

export interface Wire extends Hands, JobHands {
  state(): Promise<MaxState>;
  turn(ask: Ask, about: TurnAbout): Promise<At<TurnAnswer>>;
  done(action: string, what: JobDone): Promise<At<ActionAnswer>>;
  activity(model: ModelId): Promise<Activity>;
  /** A practice run has to be told. The real one knows. */
  linked?(model: ModelId): void;
  /** Null: saved, and the card has to be read again. */
  change(model: ModelId, change: CardChange): Promise<ModelCard | null>;
  out(model: ModelId, what: Out): Promise<At<ActionAnswer>>;
  /** What has become of the orders that wait in its wallet. `heard`: what of it was shown here, which
   *  then doesn't come again. */
  orders(model: ModelId, heard: OrdersAsk["heard"]): Promise<At<OrderNews>>;
  /** Max says it aloud, after what he is saying now. */
  say(text: string, onTalking: (talking: boolean) => void): void;
  hush(): void;
}

/** A no, in words fit to be shown. `lost`: no answer came at all, so it can be asked again. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly lost: boolean
  ) {
    super(message);
  }
}

const READ_MS = 20_000;
/** A model thinks, and a trade lands, in less than this. */
const WORK_MS = 90_000;
/** What a job came to has to arrive: asked again after these, where no answer came. Handing the
 *  same thing in twice changes nothing. */
const AGAIN_MS = [1_500, 4_000];

const isRefusal = (v: unknown): v is MaxRefusal => typeof v === "object" && v !== null && typeof (v as { message?: unknown }).message === "string";
const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function call<T>(path: string, init: RequestInit, ms: number): Promise<At<T>> {
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store", signal: stop.signal });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok || body === null) throw new Refused(isRefusal(body) ? body.message : "Can't reach Maxx right now.", res.status >= 502);
    const at = Date.parse(res.headers.get("date") ?? "");
    return { ...(body as T), at: Number.isFinite(at) ? at : null };
  } catch (e) {
    throw e instanceof Refused ? e : new Refused("Couldn't reach Maxx. Check your connection.", true);
  } finally {
    clearTimeout(late);
  }
}

const json = (method: "POST" | "PATCH", body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A plain post of the person's own, as the app's composer sends one (post/CreatePostModal). The
 *  server makes one for each action, however often it is asked. */
async function post(body: string, maxAction: string): Promise<string> {
  const res = await fetch("/api/posts", json("POST", { body, media: [], quotedPostId: null, quotedLaunchMint: null, audience: "EVERYONE", contentAudience: "PUBLIC", maxAction }));
  const made = res.ok ? ((await res.json().catch(() => null)) as { post?: PostCardData } | null)?.post : null;
  if (!made) throw new Error("Couldn't post it. Try again.");
  // The answer is the bare row: a timeline that is up takes it with nothing on it yet.
  const detail: PostCardData = {
    ...made,
    media: made.media ?? [],
    counts: made.counts ?? { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
    viewer: made.viewer ?? { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
    reactions: made.reactions ?? [],
  };
  window.dispatchEvent(new CustomEvent<PostCardData>("sigma:post-created", { detail }));
  return made.id;
}

export function realWire(hands: Hands): Wire {
  return {
    ...hands,
    post,
    say,
    hush,
    state: () => call<MaxState>("/api/max/agents", {}, READ_MS),
    activity: (model) => call<Activity>(`/api/max/actions?model=${model}`, {}, READ_MS),
    turn: (ask, about) => call<TurnAnswer>("/api/max/turn", { method: "POST", body: askForm(ask, about) }, WORK_MS),
    change: async (model, change) => (await call<{ card?: ModelCard }>(`/api/max/agents/${model}`, json("PATCH", change), READ_MS)).card ?? null,
    out: (model, what) => call<ActionAnswer>(`/api/max/agents/${model}/slide`, json("POST", what), WORK_MS),
    orders: (model, heard) => call<OrderNews>(`/api/max/agents/${model}/orders`, json("POST", { heard } satisfies OrdersAsk), WORK_MS),
    done: async (action, what) => {
      for (let n = 0; ; n++) {
        try {
          return await call<ActionAnswer>(`/api/max/actions/${encodeURIComponent(action)}`, json("POST", what), WORK_MS);
        } catch (e) {
          if (!(e instanceof Refused) || !e.lost || n >= AGAIN_MS.length) throw e;
          await nap(AGAIN_MS[n]);
        }
      }
    },
  };
}
