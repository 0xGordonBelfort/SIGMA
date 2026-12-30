// Spot orders: the moves an order can make, and what each one writes. Pure.
// machine.check.ts runs the table.
//
// THERE IS ONE DEFINITION OF EVERY MOVE, AND IT IS THIS FILE. Both stores
// (the database one in server/prismaStore.ts and the in-memory one the checks
// run against) apply `movePatch` and guard on `MOVES[move].from`, so the two
// cannot drift, and no route writes a status of its own (scripts/
// verify-orders.ts pins that). A move is always a compare-and-set: it happens
// only if the order is still in a status the move starts from, so when two
// things race (a cancel and a slide, two runs of the watcher, two taps) one
// of them wins and the other is told the order moved.

import type { CloseReason, ExecutorId, OrderAttention, OrderRecord, OrderStatus } from "./types";

export type MoveName = "trigger" | "rearm" | "hand-back" | "claim" | "recover" | "release" | "fill" | "fail" | "cancel" | "expire";

export const MOVES: Record<MoveName, { from: readonly OrderStatus[]; to: OrderStatus }> = {
  /** The level was reached and confirmed. */
  trigger: { from: ["open"], to: "triggered" },
  /** A ready order's price went back before its owner acted. */
  rearm: { from: ["triggered"], to: "open" },
  /** An order that was to fill by itself is ready, and its owner is told so
   *  after all: it is theirs to slide, or is going on trying (`executor`). */
  "hand-back": { from: ["triggered"], to: "triggered" },
  /** The owner slid, or Sigma's own trade is being made: one fill is now in
   *  flight. */
  claim: { from: ["triggered"], to: "filling" },
  /** A slide that was let go is taken back, because its trade has turned up
   *  after all (a report that came late, or the search before the next
   *  slide). The server's own move and never a new slide: it keeps the time
   *  the slide really began. From `open` too: the price may have gone back
   *  since, and a trade that happened still happened. */
  recover: { from: ["open", "triggered"], to: "filling" },
  /** The fill in flight ended with no trade (nothing was sent, or the trade
   *  failed or could not be found): the order is ready again. */
  release: { from: ["filling"], to: "triggered" },
  /** Proof of the trade was found. (Of an order that has ENDED: `LATE_FILL_FROM`.) */
  fill: { from: ["filling"], to: "filled" },
  /** A reported trade could not be proved either way in time. */
  fail: { from: ["filling"], to: "failed" },
  /** By the owner, by a replacement, or because its partner filled. A fill
   *  in flight is NOT cancellable: the trade may already be on its way. */
  cancel: { from: ["open", "triggered"], to: "cancelled" },
  expire: { from: ["open", "triggered"], to: "expired" },
};

/** Where a fill may start that comes LATE: its order had ended, with its last
 *  slide's trade never found, and the trade has turned up after all. A trade
 *  that happened still happened, so the order says that it filled, whatever it
 *  said before. Only a fill that says it is one (`late`) starts here. */
export const LATE_FILL_FROM: readonly OrderStatus[] = ["failed", "cancelled", "expired"];

/** The statuses a move starts from. */
export const startsFrom = (move: MoveName, late = false): readonly OrderStatus[] =>
  late && move === "fill" ? LATE_FILL_FROM : MOVES[move].from;

export type MoveInput =
  | { type: "trigger"; priceUsd: number; notify: boolean }
  /** `executor`: who fills it from now on, where that changes. */
  | { type: "rearm"; executor?: ExecutorId }
  /** `executor`: who fills it from now on. `notify`: false where its owner has
   *  been told already that it is ready. `why`: for its history. */
  | { type: "hand-back"; executor: ExecutorId; notify: boolean; why: string }
  /** `attention`: what is still not settled about the slide before this one.
   *  It stays on the order through this slide, so that one which sends nothing
   *  does not wipe the warning about one that may have traded.
   *  `startedAt`: when the slide began by the clock its trade will be dated by,
   *  where that one runs behind; left out: now.
   *  `wallet`: the one it trades with; left out, it named none.
   *  `tokens`: how many it is to sell, where the server counted them out. */
  | { type: "claim"; claimId: string; attention: OrderAttention | null; startedAt?: number; wallet?: string | null; tokens?: number | null }
  /** `ref`: the trade the late report named, or null when the server found it. */
  | { type: "recover"; claimId: string; ref: string | null }
  /** `notify`: the owner is told. For a slide the SERVER let go of: its owner
   *  slid, may have closed the app, and may believe the order filled. Not for
   *  one the owner's own browser reported as over. */
  | {
      type: "release";
      attention: OrderAttention | null;
      /** When the slide was over, as far as anybody knows. For one its own
       *  browser reports as over, now; for one the server lets go of, the last
       *  moment its browser can have been at it (service.ts). */
      endedAt: number;
      notify?: boolean;
    }
  | {
      type: "fill";
      ref: string;
      /** When the trade happened, from its proof. */
      at: number;
      /** What the server saw the asset trade at when the proof was found. */
      priceUsd: number | null;
      tokensRaw: bigint | null;
      quoteRaw: bigint | null;
      /** Whole tokens traded, where the proof says ... */
      tokens: number | null;
      /** ... and the dollars they were traded for. */
      usd: number | null;
      /** The owner's wallet that traded, where the proof names one. */
      wallet: string | null;
      /** A sell that left nothing of the asset (exits.ts `sellsAll`): the buys
       *  still held there are over. */
      soldAll?: true;
      /** Sigma's own trade (types.ts `filledAway`). */
      away?: true;
      /** The order had ended without this trade (`LATE_FILL_FROM`). */
      late?: true;
    }
  /** `endedAt`: as a release's. */
  | { type: "fail"; reason: Extract<CloseReason, "unconfirmed">; endedAt: number }
  /** `askedAt`: of an owner's cancel, when they asked for it; left out: now. */
  | { type: "cancel"; reason: Extract<CloseReason, "user" | "replaced" | "partner-filled">; askedAt?: number }
  | { type: "expire" };

/** How the claim of Sigma's own trade begins. No browser's can: it may spell
 *  none with a colon in it (service.ts `CLAIM_TOKEN`). */
export const OWN_CLAIM = "auto:";
/** Is the fill in flight Sigma's own trade, made while the owner is away? */
export const isOwnClaim = (order: Pick<OrderRecord, "fillClaimId">): boolean => order.fillClaimId?.startsWith(OWN_CLAIM) === true;

export function canMove(status: OrderStatus, move: MoveName, late = false): boolean {
  return startsFrom(move, late).includes(status);
}

/** Does this input say that it is a late fill? */
export const isLate = (input: MoveInput): boolean => input.type === "fill" && input.late === true;

/**
 * A slide that is let go leaves its order READY, but for two that have nothing
 * left to do: one whose linked partner filled while it was in flight, or that
 * another sale left nothing (the position is sold), and a limit buy's own exit
 * whose buy is over, which gave it an end date (ports.ts `putAway`). Those END,
 * in the write that lets them go (both stores), so that no moment and no failed
 * read can leave a stop armed beside the take profit that sold everything.
 *
 * `partnerFilled`: a sale that left it nothing (exits.ts `overMeanwhile`), or a
 * partner that filled since this order was PLACED, by a slide that was not over
 * by then (`placedAfterSlide`). A link outlives a fill: a new take profit placed
 * after an older one filled shares the link of the stop that is still live, and
 * that older fill is no reason to close the new one. (Not "since this slide
 * began": a fill is dated from before its proof was looked for, which takes
 * seconds, and a slide made in those seconds would look as if it came after.)
 */
export function endsWithSlide(
  order: Pick<OrderRecord, "parentId" | "expiresAt">,
  partnerFilled: boolean,
  now: number
): Extract<MoveInput, { type: "cancel" | "expire" }> | null {
  if (partnerFilled) return { type: "cancel", reason: "partner-filled" };
  if (order.parentId !== null && order.expiresAt !== null && now >= order.expiresAt) return { type: "expire" };
  return null;
}

/** Was this order placed after the slide that filled its partner was over? Then
 *  it is about what its owner has held SINCE, and that fill, which came to be
 *  known only later, does not end it: not as it is written, and not when this
 *  order's own slide is let go. */
export const placedAfterSlide = (order: Pick<OrderRecord, "createdAt">, filled: Pick<OrderRecord, "fillEndedAt">): boolean =>
  filled.fillEndedAt !== null && order.createdAt > filled.fillEndedAt;

/** Does this move write a bell row? One rule for both stores: an order that
 *  became ready (when its executor asks for it), a slide the server let go of
 *  by itself, and, always, an order that ended with its fill unconfirmed or
 *  because its end date passed: an owner who believes that an order is
 *  standing is told when it is not. (A limit buy's own exit has an end date
 *  only once that buy is over, which is its owner's doing.) And a fill by a
 *  trade that turned up after its slide was over: the last its owner heard is
 *  that the order had not traded. And a fill that nobody slid for: that bell is
 *  how its owner learns of it. Any other fill has its owner looking at it. */
export function moveRings(input: MoveInput, order: Pick<OrderRecord, "parentId" | "fillEndedAt" | "fillClaimId">): boolean {
  if (input.type === "fail") return true;
  if (input.type === "expire") return order.parentId === null;
  if (input.type === "fill") return isLate(input) || order.fillEndedAt !== null || isOwnClaim(order);
  return (input.type === "trigger" || input.type === "release" || input.type === "hand-back") && input.notify === true;
}

/** The fields a move writes, given the order as it stands. Throws on a move
 *  the order's status does not allow: a store checks first and treats that
 *  as "someone else moved it", never as this. */
export function movePatch(order: OrderRecord, input: MoveInput, now: number): Partial<OrderRecord> {
  if (!canMove(order.status, input.type, isLate(input))) {
    throw new Error(`order ${order.id} cannot ${input.type} from ${order.status}`);
  }
  const to = MOVES[input.type].to;
  const base: Partial<OrderRecord> = { status: to, updatedAt: now };
  switch (input.type) {
    case "trigger":
      return {
        ...base,
        triggeredAt: now,
        triggeredPriceUsd: input.priceUsd,
        triggerCount: order.triggerCount + 1,
        pendingSince: null,
        pendingPriceUsd: null,
        ...(input.notify ? { lastNotifiedAt: now } : {}),
      };
    case "rearm":
      // The count starts again from nothing: the next crossing needs its own
      // two sightings.
      return {
        ...base,
        triggeredAt: null,
        triggeredPriceUsd: null,
        pendingSince: null,
        pendingPriceUsd: null,
        ...(input.executor ? { executor: input.executor } : {}),
      };
    case "hand-back":
      // (That it is told of now is what keeps it from being told again.)
      return { ...base, executor: input.executor, ...(input.notify ? { lastNotifiedAt: now } : {}) };
    case "claim":
      // A new slide. The name the last one was told is this slide's to write
      // afresh. The warning about the last one goes too, unless the service
      // says that it stands: a slide begins only after one more look for the
      // earlier try's trade (service.ts beginFill), and that look knows.
      return {
        ...base,
        fillClaimId: input.claimId,
        fillWallet: input.wallet ?? null,
        fillTokens: input.tokens ?? null,
        fillStartedAt: input.startedAt ?? now,
        fillEndedAt: null,
        fillAttempts: order.fillAttempts + 1,
        fillReportedAt: null,
        fillReportedRef: null,
        fillSearchedAt: null,
        attention: input.attention,
      };
    case "recover":
      // `fillStartedAt` stays, and so does `fillEndedAt`: a trade is held
      // against the times its slide began and ended, and neither moves because
      // the news came late. What is written now is that a trade is known to
      // have gone out, and its name.
      return {
        ...base,
        fillClaimId: input.claimId,
        fillStartedAt: order.fillStartedAt ?? now,
        fillReportedAt: now,
        fillReportedRef: input.ref,
        pendingSince: null,
        pendingPriceUsd: null,
      };
    case "release":
      // The slide is over with no trade proved. What the browser said of it
      // proved nothing and is let go. `fillStartedAt` is KEPT: it is the time
      // this slide began, and a trade that turns up later is held against it
      // and against the time it ended. A slide that was taken back and is let
      // go once more ended when it first did: a later time would let in what
      // the owner did by hand meanwhile.
      return {
        ...base,
        fillClaimId: null,
        fillEndedAt: order.fillEndedAt ?? input.endedAt,
        fillReportedAt: null,
        fillReportedRef: null,
        // Its trade was looked for just now; the next time is counted from here.
        fillSearchedAt: now,
        attention: input.attention,
        // `lastNotifiedAt` is left alone even when this move rings the bell.
        // It is the time of the last ring for a level REACHED, and the quiet
        // minute between two of those is counted from it (executor.ts). A
        // ring that says "your last try is over" must not silence the next
        // real fall.
      };
    case "fill":
      return {
        ...base,
        fillRef: input.ref,
        fillClaimId: null,
        filledAt: input.at,
        filledPriceUsd: input.priceUsd,
        filledTokensRaw: input.tokensRaw,
        filledQuoteRaw: input.quoteRaw,
        filledTokens: input.tokens,
        filledUsd: input.usd,
        filledWallet: input.wallet,
        soldAll: input.soldAll === true,
        filledAway: input.away === true,
        attention: null,
        closedAt: now,
        closeReason: null,
      };
    case "fail":
      // What was reported stays on the row as its record. It holds nothing:
      // only a FILL writes the name that no other order may hold. And when the
      // slide was over is kept as a release keeps it: a trade that turns up
      // later still fills this order, and ends only what stood there then
      // (`placedAfterSlide`).
      return {
        ...base,
        fillClaimId: null,
        fillEndedAt: order.fillEndedAt ?? input.endedAt,
        closedAt: now,
        closeReason: input.reason,
      };
    case "cancel":
      return {
        ...base,
        pendingSince: null,
        pendingPriceUsd: null,
        closedAt: now,
        closeReason: input.reason,
        // The last thing that its owner has asked for of it (rules.ts).
        ...(input.reason === "user" ? { askedAt: Math.max(order.askedAt, input.askedAt ?? now) } : {}),
      };
    case "expire":
      return {
        ...base,
        pendingSince: null,
        pendingPriceUsd: null,
        closedAt: now,
        // An exit has an end date only once its buy is over (ports.ts putAway).
        closeReason: order.parentId === null ? "expired" : "partner-filled",
      };
  }
}

/** What each move is called in an order's history. */
export type OrderEventType =
  | "placed"
  | "triggered"
  | "rearmed"
  | "handed-back"
  | "claimed"
  | "recovered"
  | "reported"
  | "released"
  | "filled"
  | "failed"
  | "cancelled"
  | "expired"
  /** Not a move of the order's: a filled buy that is no longer held. */
  | "put-away"
  /** Nor is this: from now on somebody else fills it (ports.ts `handTo`). */
  | "handed"
  /** Nor is this one: its stock split, and its figures are in the new shares. */
  | "split";

export const MOVE_EVENT: Record<MoveName, OrderEventType> = {
  trigger: "triggered",
  rearm: "rearmed",
  "hand-back": "handed-back",
  claim: "claimed",
  recover: "recovered",
  release: "released",
  fill: "filled",
  fail: "failed",
  cancel: "cancelled",
  expire: "expired",
};
