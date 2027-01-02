// The models' wallets and what was done with them: AgentWallet, AgentAction
// (prisma/schema.prisma; SQL prisma/sql/2027-01-01-max-agents.sql, NOT YET APPLIED).
//
// ── ONE WAITS, ONE WORKS ──
// At most one action a person waits for a yes, and at most one a wallet is under way.
// Two partial unique indexes hold that in the database, so a second one is refused there
// (P2002) whatever two requests do at the same time. Every move from one state to the
// next names the state it comes from: of two that try, one moves it and the other is
// told that it has moved.

import "server-only";
import { Prisma, type AgentAction, type AgentWallet } from "@prisma/client";
import { USDC_MINT } from "@/lib/execution/solana/venues";
import { prisma } from "@/lib/prisma";
import { pgTableExistsStrict } from "@/lib/pgProbe";
import type { Refusal } from "@/lib/execution/solana/trigger";
import type { Order } from "./orderWords";
import type { PerpPlan } from "./perps/types";
import type { Fill } from "./rules";
import type { ActionCard, ActionKind, AssetKind, ModelId, Rules } from "./types";
import { ASSET_KINDS } from "./types";

export type { AgentAction, AgentWallet };

let there = false;
/** Whether the tables exist. Throws when the database cannot be asked: that is never
 *  "no wallet". Once there, they stay. */
export async function tablesThere(): Promise<boolean> {
  if (!there) there = (await pgTableExistsStrict("AgentWallet")) && (await pgTableExistsStrict("AgentAction"));
  return there;
}

const twice = (e: unknown): boolean => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/* ── wallets ────────────────────────────────────────────────────────────── */

export async function walletsOf(userId: string): Promise<AgentWallet[]> {
  return (await tablesThere()) ? prisma.agentWallet.findMany({ where: { userId } }) : [];
}
export async function walletOf(userId: string, model: ModelId): Promise<AgentWallet | null> {
  return (await tablesThere()) ? prisma.agentWallet.findUnique({ where: { userId_model: { userId, model } } }) : null;
}

/** Of these addresses, the ones that already belong to somebody: a person, or one of
 *  their models. */
export async function takenOf(addresses: string[]): Promise<Set<string>> {
  const [theirs, models] = [
    await prisma.wallet.findMany({ where: { address: { in: addresses } }, select: { address: true } }),
    await prisma.agentWallet.findMany({ where: { solana: { in: addresses } }, select: { solana: true } }),
  ];
  return new Set([...theirs.map((w) => w.address), ...models.map((w) => w.solana)]);
}

/** Null: another request was faster, for this model or for this address. */
export async function giveWallet(userId: string, model: ModelId, wallet: { address: string; id: string | null }): Promise<AgentWallet | null> {
  try {
    return await prisma.agentWallet.create({ data: { userId, model, solana: wallet.address, privyWalletId: wallet.id, can: [] } });
  } catch (e) {
    if (twice(e)) return null;
    throw e;
  }
}

/** What the person set, or null before they ever did. */
export function rulesOf(w: Pick<AgentWallet, "positionUsd" | "dayLossUsd" | "can">): Rules | null {
  const can = ASSET_KINDS.filter((k) => w.can.includes(k));
  return w.positionUsd === null || w.dayLossUsd === null || can.length === 0 ? null : { positionUsd: w.positionUsd, dayLossUsd: w.dayLossUsd, can };
}

/** What of them is there: a limit that was not spoken of stays as it is by then. */
const rulesAs = ({ positionUsd, dayLossUsd, can }: Partial<Rules>) => ({ positionUsd, dayLossUsd, can: can as AssetKind[] | undefined });
const pausedAs = (paused: boolean) => ({ pausedAt: paused ? new Date() : null });

export const saveRules = (userId: string, model: ModelId, rules: Rules): Promise<AgentWallet> =>
  prisma.agentWallet.update({ where: { userId_model: { userId, model } }, data: rulesAs(rules) });

export const savePause = (userId: string, model: ModelId, paused: boolean): Promise<AgentWallet> =>
  prisma.agentWallet.update({ where: { userId_model: { userId, model } }, data: pausedAs(paused) });

/* ── actions ────────────────────────────────────────────────────────────── */

/** What a coin is called on a card, and where it is. */
export type CoinOn = NonNullable<ActionCard["coin"]>;
/** AgentAction.card */
export interface CardOf {
  lines: ActionCard["lines"];
  coin: CoinOn | null;
  /** The sentence it was read back with. */
  said?: string;
}
/** AgentAction.plan: what carries it out. No figure in it is the model's: it asked, and
 *  this is what the server made of it. */
export type Plan =
  /** `total`: what goes into the coin, Sigma's fee with it. `fuel`: what is turned into
   *  the network's own coin before it (fuel.ts). Both in millionths of a dollar. `least`:
   *  no trade that would bring less than this goes through. */
  | { do: "buy"; coin: string; name: string; kind: AssetKind; usd: number; total: string; fuel: string; units: string; least: string; decimals: number; perToken: number }
  | { do: "sell"; coin: string; name: string; kind: AssetKind; units: string; all: boolean; usdMicro: string; least: string; decimals: number; perToken: number }
  /** `usdMicro` is zero where there are no dollars, and only the last of the network's own coin goes. */
  | { do: "withdraw"; usdMicro: string; fuel: string; all: boolean }
  /** Those that were read out. */
  | { do: "rules"; rules: Partial<Rules> }
  | { do: "pause"; paused: boolean }
  | PerpPlan
  | OrderPlan
  | CancelPlan
  | { do: "post"; body: string };
/** One that waits for its price, with its money in a vault (orders.ts). */
export interface OrderPlan {
  do: "order";
  coin: string;
  name: string;
  kind: AssetKind;
  decimals: number;
  perToken: number;
  /** What goes into the vault: the dollars of a purchase, in millionths, or so much of the coin, in its
   *  smallest units. */
  raw: string;
  /** What that was worth when it was read back. */
  usd: number;
  fuel: string;
  /** What was read back, the prices in it for one share of a stock. */
  order: Order;
  /** When it runs out (ms). */
  until: number;
}
/** And one of those called off. `order`: the action it was set with. `itself`: nobody asked for it just
 *  now, he brings back what lies there (resting.ts). What comes of that, the order tells. */
export interface CancelPlan {
  do: "cancel";
  order: string;
  coin: string;
  name: string;
  itself?: true;
}
/** Worked out, and ready to be read back. */
export interface Ready<P extends Plan = Plan> {
  said: string;
  title: string;
  card: CardOf;
  plan: P;
}
/** AgentAction.built: the present transaction of an action. */
export interface Built {
  /** "fuel": a little of its dollars into what the network is paid with, before the
   *  first trade of a wallet that has none. Nobody is told. */
  what: "fuel" | "main";
  /** base64, unsigned as it was built. */
  transaction: string;
  /** The last block it can be in. */
  till: number;
  /** When it was built (ms). */
  at: number;
  /** Jupiter's number for one that Jupiter pays the network for, and lands. */
  request: string | null;
  /** base64, once it was handed in signed. */
  signed?: string;
  /** Whose balance it goes back to: the address it was built for. */
  to?: string;
  /** What was in the wallet when it was built, as the chain counts it. Where nobody has a record of
   *  the transaction, what is there then says whether it went through. */
  had?: { cash: string; coin: string; sol: string };
  /** Of a deposit for an order, and of what brings one back: both are handed in at the desk. */
  desk?: {
    /** Its number for this one. */
    request: string;
    /** A deposit: into which vault, and how much of what. */
    vault?: string;
    token?: string;
    raw?: string;
    /** The order's own number. Of a deposit it is known once they have said it. */
    order?: string;
    /** They read it and turned it away. Its end is the chain's word all the same. */
    no?: Refusal;
    /** It was handed in a second time, because they knew of no order for it. */
    again?: true;
    /** What brings one back: so much arrives by it at least. */
    back?: { token: string; raw: string }[];
    /** Its other coin comes by the next one. */
    more?: true;
  };
}
/** AgentAction.placed: an order that waits, as it was when somebody last asked after it. */
export interface PlacedAt {
  /** Its number at the desk. Null: the money is there, and they know of no order for it yet. */
  order: string | null;
  /** The deposit's id on chain, where anybody knows it. */
  deposit: string | null;
  vault: string;
  /** What lies in the vault for it. */
  holds: { token: string; raw: string }[];
  /** What was traded so far: one purchase and one sale at the most, each all of it until then. */
  fills: { side: Fill["side"]; units: string; usdMicro: string; at: number }[];
  /** When they were last asked after it (ms). */
  asked: number;
  /** Its money is there, and it waits for no price any more. "maybe": somebody wanted it called off, and
   *  nobody has asked since then whether it is. */
  stopped?: "maybe" | "yes";
  /** When somebody last began to bring that back (ms). */
  tried?: number;
  /** Its owner wanted it called off. */
  off?: true;
  /** What has come back of it so far, and by which of their numbers. */
  back?: { token: string; raw: string; by: string }[];
  /** They know of no order for its deposit, which was last handed in once more then (ms). */
  handed?: number;
  /** What was said of it already: that it was bought, or that it is over. */
  told?: "bought" | "over";
  /** What there is to say of it. It is told until a phone has it (`isHeard`). */
  news?: string;
}

export const cardOf = (a: AgentAction) => a.card as unknown as CardOf;
export const planOf = (a: AgentAction) => a.plan as unknown as Plan;
export const builtOf = (a: AgentAction) => a.built as unknown as Built | null;
export const placedOf = (a: AgentAction) => a.placed as unknown as PlacedAt | null;
/** What is left of an order that waits: once it has bought, that is the sale. */
export function orderLeft({ order }: OrderPlan, placed: PlacedAt | null): Order {
  const turns = order.then === "buy" && !!order.profit && !!order.loss;
  const bought = turns && !!placed?.fills.some((f) => f.side === "buy") && !placed.holds.some((h) => h.token === USDC_MINT);
  return bought ? { ...order, then: "sell", part: "all of it" } : order;
}
const json = (v: object) => v as unknown as Prisma.InputJsonObject;

/** As its card in the chat shows it. An order that waits is done as far as that goes: it was set. */
export const shown = (a: AgentAction): ActionCard => ({
  id: a.id,
  model: a.model as ModelId,
  kind: a.kind as ActionKind,
  state: a.state === "resting" ? "done" : (a.state as ActionCard["state"]),
  title: a.title,
  lines: cardOf(a).lines,
  coin: cardOf(a).coin,
  until: a.until.toISOString(),
  outcome: a.outcome,
});

export const actionOf = async (userId: string, id: string): Promise<AgentAction | null> =>
  (await tablesThere()) ? prisma.agentAction.findFirst({ where: { id, userId } }) : null;
export const waitingOf = async (userId: string): Promise<AgentAction | null> =>
  (await tablesThere()) ? prisma.agentAction.findFirst({ where: { userId, state: "waiting" }, orderBy: { createdAt: "desc" } }) : null;
export const workingOf = async (userId: string, model: ModelId): Promise<AgentAction | null> =>
  (await tablesThere()) ? prisma.agentAction.findFirst({ where: { userId, model, state: "working" }, orderBy: { createdAt: "desc" } }) : null;

/** The orders of a wallet that wait for their price, the newest first. */
export const restingOf = async (userId: string, model: string): Promise<AgentAction[]> =>
  (await tablesThere()) ? prisma.agentAction.findMany({ where: { userId, model, state: "resting" }, orderBy: { createdAt: "desc" } }) : [];

/** Everything of a person's that is under way, in any of the wallets. */
export const underWay = async (userId: string): Promise<AgentAction[]> =>
  (await tablesThere()) ? prisma.agentAction.findMany({ where: { userId, state: "working" }, orderBy: { createdAt: "asc" } }) : [];

/** The last thing he read back, whatever became of it. */
export const lastOf = async (userId: string, model: ModelId): Promise<AgentAction | null> =>
  (await tablesThere()) ? prisma.agentAction.findFirst({ where: { userId, model }, orderBy: { createdAt: "desc" } }) : null;

interface Proposal {
  userId: string;
  model: ModelId;
  title: string;
  card: CardOf;
  plan: Plan;
  until: Date;
}

/** Put an action up to wait for its yes. What waited before it no longer does: it is
 *  always the last one read back that a "confirm" is about. */
export async function propose(p: Proposal): Promise<AgentAction> {
  const data = { userId: p.userId, model: p.model, kind: p.plan.do, state: "waiting", title: p.title, card: json(p.card), plan: json(p.plan), until: p.until };
  for (let turn = 0; ; turn++) {
    await prisma.agentAction.updateMany({ where: { userId: p.userId, state: "waiting" }, data: { state: "cancelled", endedAt: new Date() } });
    try {
      return await prisma.agentAction.create({ data });
    } catch (e) {
      if (!twice(e) || turn >= 4) throw e;
    }
  }
}

/** One that needs no yes any more, because a slide was one: under way from the start.
 *  Null: another one of this wallet still is. */
export async function begin(p: Proposal): Promise<AgentAction | null> {
  const data = { userId: p.userId, model: p.model, kind: p.plan.do, state: "working", yesAt: new Date(), title: p.title, card: json(p.card), plan: json(p.plan), until: p.until };
  try {
    return await prisma.agentAction.create({ data });
  } catch (e) {
    if (twice(e)) return null;
    throw e;
  }
}

/** A yes takes the action: from here on it is carried out, once.
 *  "gone": it waited no longer. "busy": another one of this wallet is under way. */
export async function claim(a: AgentAction, now = new Date()): Promise<"claimed" | "gone" | "busy"> {
  try {
    const { count } = await prisma.agentAction.updateMany({
      where: { id: a.id, state: "waiting", until: { gt: now } },
      data: { state: "working", yesAt: now },
    });
    return count === 1 ? "claimed" : "gone";
  } catch (e) {
    if (twice(e)) return "busy";
    throw e;
  }
}

/** A yes to what is only ours to change: his limits, or whether he trades. Taken and done
 *  in one, whatever his wallet is busy with: a pause never waits for a trade. False: it
 *  waited no longer. */
export const settle = (a: AgentAction, plan: Extract<Plan, { do: "rules" | "pause" }>, outcome: string, now: Date): Promise<boolean> =>
  prisma.$transaction(
    async (tx) => {
      const { count } = await tx.agentAction.updateMany({
        where: { id: a.id, state: "waiting", until: { gt: now } },
        data: { state: "done", yesAt: now, endedAt: new Date(), outcome },
      });
      if (count !== 1) return false;
      await tx.agentWallet.update({ where: { userId_model: { userId: a.userId, model: a.model } }, data: plan.do === "rules" ? rulesAs(plan.rules) : pausedAs(plan.paused) });
      return true;
    },
    { maxWait: 10_000, timeout: 15_000 }
  );

/** It is read out once more, and has its whole time again from then. Null: it waits no longer. */
export const renew = async (a: AgentAction, until: Date): Promise<AgentAction | null> =>
  (await prisma.agentAction.updateMany({ where: { id: a.id, state: "waiting" }, data: { until } })).count === 1 ? { ...a, until } : null;

/** It no longer waits. False: it had moved on by then. */
export const letGo = async (a: AgentAction, state: "cancelled" | "expired"): Promise<boolean> =>
  (await prisma.agentAction.updateMany({ where: { id: a.id, state: "waiting" }, data: { state, endedAt: new Date() } })).count === 1;

/** Its present transaction is ready to be signed. False: somebody else's is, or it is over. */
export const keepBuilt = async (a: AgentAction, built: Built, builtHash: string): Promise<boolean> =>
  (await prisma.agentAction.updateMany({ where: { id: a.id, state: "working", step: a.step, builtHash: null }, data: { built: json(built), builtHash } })).count === 1;

/** The signed bytes are ours, which is written down before anything is sent. False: they
 *  were already, or it is over. */
export const keepSigned = async (a: AgentAction, built: Built, txId: string | null): Promise<boolean> =>
  (
    await prisma.agentAction.updateMany({
      where: { id: a.id, state: "working", step: a.step, builtHash: a.builtHash, sentAt: null },
      data: { built: json(built), sentAt: new Date(), txId },
    })
  ).count === 1;

/** The id a transaction got from whoever paid the network for it. */
export const keepId = (a: AgentAction, txId: string) =>
  prisma.agentAction.updateMany({ where: { id: a.id, state: "working", step: a.step, builtHash: a.builtHash, txId: null }, data: { txId } });

/** Its present transaction is through, and another one follows. */
export const nextStep = async (a: AgentAction): Promise<boolean> =>
  (
    await prisma.agentAction.updateMany({
      where: { id: a.id, state: "working", step: a.step, builtHash: a.builtHash },
      data: { step: a.step + 1, built: Prisma.DbNull, builtHash: null, sentAt: null, txId: null },
    })
  ).count === 1;

/** What a trade came to, once it was on chain. */
export interface Came {
  coin: string;
  units: bigint;
  usdMicro: bigint;
}

/** It is over. False: it was already, or its transaction has changed since `a` was read, or
 *  was sent since: one device can't sign it, and at that moment another one has. */
export const finish = async (a: AgentAction, state: "done" | "failed", outcome: string, came?: Came): Promise<boolean> =>
  (
    await prisma.agentAction.updateMany({
      where: { id: a.id, state: "working", step: a.step, builtHash: a.builtHash, sentAt: a.sentAt ? { not: null } : null },
      data: { state, outcome, endedAt: new Date(), ...(came ? { coin: came.coin, units: came.units.toString(), usdMicro: came.usdMicro } : {}) },
    })
  ).count === 1;

/* ── an order that waits ────────────────────────────────────────────────── */

const count = async (work: Promise<{ count: number }>): Promise<boolean> => (await work).count === 1;
const present = (a: AgentAction) => ({ id: a.id, state: "working", step: a.step, builtHash: a.builtHash });

/** What the desk said to its present transaction, and the id that got on chain. */
export const keepTold = (a: AgentAction, built: Built, txId: string | null): Promise<boolean> =>
  count(prisma.agentAction.updateMany({ where: present(a), data: { built: json(built), ...(txId ? { txId } : {}) } }));

/** It is about to be handed in once more, by this one and nobody else. */
export const handsAgain = (a: AgentAction, built: Built): Promise<boolean> =>
  count(prisma.agentAction.updateMany({ where: { ...present(a), sentAt: a.sentAt }, data: { built: json(built), sentAt: new Date() } }));

/** It was set, and waits for its price from here on. Another one of this wallet can be under way. */
export const rest = (a: AgentAction, placed: PlacedAt, outcome: string): Promise<boolean> =>
  count(prisma.agentAction.updateMany({ where: present(a), data: { state: "resting", placed: json(placed), outcome, endedAt: new Date() } }));

/** What is known of one that waits. False: somebody else has written since `a` was read, and has said
 *  what there was to be said. */
export const keepPlaced = (a: AgentAction, placed: PlacedAt, outcome?: string): Promise<boolean> =>
  count(prisma.agentAction.updateMany({ where: { id: a.id, state: "resting", updatedAt: a.updatedAt }, data: { placed: json(placed), outcome } }));

/** So long there is still something to say of one that is over. */
const NEWS_MS = 7 * 24 * 3_600_000;
/** The orders of a wallet that there is something to say of, in the order it happened. */
export const untold = async (userId: string, model: string): Promise<AgentAction[]> =>
  (await tablesThere())
    ? (
        await prisma.agentAction.findMany({
          where: { userId, model, kind: "order", OR: [{ state: "resting" }, { state: { in: ["done", "cancelled", "expired"] }, endedAt: { gt: new Date(Date.now() - NEWS_MS) } }] },
          orderBy: { updatedAt: "asc" },
        })
      ).filter((a) => !!placedOf(a)?.news)
    : [];
/** A phone has that. Nothing else is taken for told: there can be other news by now. */
export async function isHeard(userId: string, id: string, said: string): Promise<void> {
  const a = await actionOf(userId, id);
  if (!a || placedOf(a)?.news !== said) return;
  const placed = { ...(placedOf(a) as PlacedAt) };
  delete placed.news;
  await prisma.agentAction.updateMany({ where: { id, updatedAt: a.updatedAt }, data: { placed: json(placed) } });
}

/** It waits no longer. */
export const endResting = (a: AgentAction, state: "done" | "cancelled" | "expired", placed: PlacedAt, outcome: string): Promise<boolean> =>
  count(prisma.agentAction.updateMany({ where: { id: a.id, state: "resting" }, data: { state, placed: json(placed), outcome, endedAt: new Date() } }));

/* ── what it has done ───────────────────────────────────────────────────── */

/** The post of this action is about to be made. False: it was already, or it is wanted no more. */
export const postsNow = async (userId: string, id: string): Promise<boolean> =>
  (await tablesThere()) && (await prisma.agentAction.updateMany({ where: { id, userId, kind: "post", state: "working", sentAt: null }, data: { sentAt: new Date() } })).count === 1;

/** Another action of this wallet was over after that, so what was read then can be another wallet now. */
export const endedSince = async (a: AgentAction, at: Date): Promise<boolean> =>
  (await prisma.agentAction.findFirst({ where: { userId: a.userId, model: a.model, id: { not: a.id }, yesAt: { not: null }, endedAt: { gt: at } }, select: { id: true } })) !== null;

/** He began it himself, and nothing came of it: the next time does. */
const vain = (a: AgentAction): boolean => a.kind === "cancel" && a.state === "failed" && (planOf(a) as CancelPlan).itself === true;
/** What a wallet was told to do, newest first, without what nobody said yes to. */
export const pastOf = async (userId: string, model: ModelId, take: number): Promise<AgentAction[]> =>
  (await tablesThere())
    ? (await prisma.agentAction.findMany({ where: { userId, model, yesAt: { not: null } }, orderBy: { createdAt: "desc" }, take: take * 2 })).filter((a) => !vain(a)).slice(0, take)
    : [];

/** Whatever moves a coin or dollars of a wallet and was said yes to, oldest first. What failed moved
 *  nothing. */
export const movesOf = (userId: string, model: string): Promise<AgentAction[]> =>
  prisma.agentAction.findMany({
    where: { userId, model, kind: { in: ["buy", "sell", "order", "cancel"] }, yesAt: { not: null }, state: { not: "failed" } },
    orderBy: { yesAt: "asc" },
  });

/** Every trade among them that went through, oldest first, and what it came to. */
export function tradesIn(moves: readonly AgentAction[]): { action: AgentAction; fill: Fill }[] {
  return moves
    .flatMap((action) => {
      if (action.kind === "order") {
        const { coin } = planOf(action) as OrderPlan;
        return (placedOf(action)?.fills ?? []).map(({ side, units, usdMicro, at }) => ({ action, fill: { coin, side, units: BigInt(units), usd: Number(usdMicro) / 1e6, at } }));
      }
      const { coin, units, usdMicro, endedAt, state, kind } = action;
      return state === "done" && coin && units && usdMicro !== null && endedAt ? [{ action, fill: { coin, side: kind as Fill["side"], units: BigInt(units), usd: Number(usdMicro) / 1e6, at: endedAt.getTime() } }] : [];
    })
    .sort((a, b) => a.fill.at - b.fill.at);
}
