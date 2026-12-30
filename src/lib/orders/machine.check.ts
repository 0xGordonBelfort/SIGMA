// Self-check for the moves an order can make (machine.ts).
// Run:
//   npx tsx src/lib/orders/machine.check.ts
// Pure: fetches nothing, stores nothing.
import { isDeepStrictEqual } from "node:util";
import { MOVES, MOVE_EVENT, OWN_CLAIM, canMove, isOwnClaim, movePatch, moveRings, type MoveInput, type MoveName, type OrderEventType } from "./machine";
import { LIVE_STATUSES, ORDER_STATUSES, isLive, type OrderRecord, type OrderStatus } from "./types";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

/** A record as text, for a failure's detail (JSON has no word for a bigint). */
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));

function throws(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// ── The table, written out a second time on purpose ──
// Every arrow an order may follow is here again, by hand. If machine.ts moves
// one, adds one or drops one, this file fails and the change has to be made
// in both places, knowingly.
const TABLE: Record<MoveName, { from: OrderStatus[]; to: OrderStatus }> = {
  trigger: { from: ["open"], to: "triggered" },
  rearm: { from: ["triggered"], to: "open" },
  "hand-back": { from: ["triggered"], to: "triggered" },
  claim: { from: ["triggered"], to: "filling" },
  recover: { from: ["open", "triggered"], to: "filling" },
  release: { from: ["filling"], to: "triggered" },
  fill: { from: ["filling"], to: "filled" },
  fail: { from: ["filling"], to: "failed" },
  cancel: { from: ["open", "triggered"], to: "cancelled" },
  expire: { from: ["open", "triggered"], to: "expired" },
};
const MOVE_NAMES = Object.keys(TABLE) as MoveName[];
const STATUSES: OrderStatus[] = ["open", "triggered", "filling", "filled", "failed", "cancelled", "expired"];

check("there are seven statuses and they are these", isDeepStrictEqual([...ORDER_STATUSES], STATUSES), show(ORDER_STATUSES));
check("there are ten moves and they are these", isDeepStrictEqual(Object.keys(MOVES).sort(), [...MOVE_NAMES].sort()), show(Object.keys(MOVES)));

for (const move of MOVE_NAMES) {
  check(`${move} ends in ${TABLE[move].to}`, MOVES[move]?.to === TABLE[move].to, show(MOVES[move]));
  check(
    `${move} starts from ${TABLE[move].from.join(" or ")} and nowhere else`,
    isDeepStrictEqual([...(MOVES[move]?.from ?? [])].sort(), [...TABLE[move].from].sort()),
    show(MOVES[move])
  );
  // Every (status, move) pair, legal or not: all seventy.
  for (const status of STATUSES) {
    const legal = TABLE[move].from.includes(status);
    check(`${status} ${legal ? "can" : "cannot"} ${move}`, canMove(status, move) === legal);
  }
  // (An order that is handed back to its owner stays ready: only who fills it changes.)
  check(`${move} ${move === "hand-back" ? "leaves an order where it is" : "never ends where it started"}`, TABLE[move].from.includes(MOVES[move].to) === (move === "hand-back"));
}

// ── What the table means, said as the rules the rest of the system leans on ──
{
  const leaving = (status: OrderStatus) => MOVE_NAMES.filter((m) => canMove(status, m)).sort();
  const reaching = (status: OrderStatus) => MOVE_NAMES.filter((m) => MOVES[m].to === status).sort();

  check("a fill in flight ends only by release, fill or fail", isDeepStrictEqual(leaving("filling"), ["fail", "fill", "release"]), show(leaving("filling")));
  for (const status of ["filling", "filled", "failed", "cancelled", "expired"] as const) {
    check(`an order that is ${status} cannot be cancelled`, !canMove(status, "cancel"));
  }
  check("a fill in flight cannot expire under the owner", !canMove("filling", "expire"));
  for (const status of ["filled", "failed", "cancelled", "expired"] as const) {
    check(`nothing leaves ${status}: it is the end`, leaving(status).length === 0, show(leaving(status)));
  }
  check("only proof fills, and only a fill in flight", isDeepStrictEqual(reaching("filled"), ["fill"]) && isDeepStrictEqual([...MOVES.fill.from], ["filling"]));
  check(
    "a fill starts with a slide on a ready order, or with the server taking back a slide that was let go",
    isDeepStrictEqual(reaching("filling"), ["claim", "recover"]) &&
      isDeepStrictEqual([...MOVES.claim.from], ["triggered"]) &&
      isDeepStrictEqual([...MOVES.recover.from], ["open", "triggered"])
  );
  check(
    "an order becomes ready by its level, or by a fill that ended with no trade, and stays so when it is handed back",
    isDeepStrictEqual(reaching("triggered"), ["hand-back", "release", "trigger"]),
    show(reaching("triggered"))
  );
  check("an order waits again only from ready", isDeepStrictEqual(reaching("open"), ["rearm"]) && isDeepStrictEqual([...MOVES.rearm.from], ["triggered"]));
  check("a waiting order can become ready, be cancelled, expire, or have an old slide taken back", isDeepStrictEqual(leaving("open"), ["cancel", "expire", "recover", "trigger"]), show(leaving("open")));
  check("a ready order can go back, be handed back, be slid, be cancelled, expire, or have an old slide taken back", isDeepStrictEqual(leaving("triggered"), ["cancel", "claim", "expire", "hand-back", "rearm", "recover"]), show(leaving("triggered")));

  // Every status is somewhere an order can actually get to from `open`.
  const seen = new Set<OrderStatus>(["open"]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const m of MOVE_NAMES) {
      if (MOVES[m].from.some((s) => seen.has(s)) && !seen.has(MOVES[m].to)) {
        seen.add(MOVES[m].to);
        grew = true;
      }
    }
  }
  check("every status can be reached from open", STATUSES.every((s) => seen.has(s)), show([...seen]));

  // "Live" is exactly "has a move left".
  for (const status of STATUSES) {
    const live = status === "open" || status === "triggered" || status === "filling";
    check(`${status} is ${live ? "" : "not "}live`, isLive(status) === live && LIVE_STATUSES.includes(status) === live);
    check(`${status}: live exactly when a move is left`, isLive(status) === leaving(status).length > 0);
  }
}

// ── What each move writes ──
// An order with EVERY field set, most of them to things no real order holds
// at once. That is the point: a move that clears a field, or leaves one it
// should clear, shows.
const NOW = 10_000;
function orderIn(status: OrderStatus): OrderRecord {
  return {
    id: "o1",
    userId: "u1",
    assetKind: "launch",
    chain: "solana",
    evmChainId: null,
    cluster: "devnet",
    address: "Mint1111",
    label: "TICK",
    kind: "take-profit",
    levelUsd: 150,
    sizeUsd: null,
    sizePct: 100,
    sizeTokens: 12.5,
    tpPct: 25,
    slPct: -25,
    parentId: "parent-1",
    slippageBps: 2000,
    wallet: "placed-for",
    payMostRaw: 7n,
    swappedRaw: 5n,
    placedPriceUsd: 100,
    sharesPerToken: null,
    status,
    executor: "notify",
    linkId: "link-1",
    expiresAt: 99_000_000,
    pendingSince: 1_000,
    pendingPriceUsd: 150.5,
    lastCheckedAt: 2_000,
    lastPriceUsd: 151,
    lastPriceAt: 1_990,
    triggeredAt: 3_000,
    triggeredPriceUsd: 150.7,
    triggerCount: 4,
    lastNotifiedAt: 2_500,
    fillClaimId: "claim-1",
    fillWallet: "slid-from",
    fillTokens: 3.5,
    fillStartedAt: 4_000,
    fillEndedAt: 4_400,
    fillAttempts: 2,
    fillReportedAt: 4_500,
    fillReportedRef: "sig:named-by-the-browser",
    fillSearchedAt: 4_600,
    fillRef: "sig:older",
    attention: "unconfirmed-attempt",
    filledAt: 5_000,
    filledPriceUsd: 149,
    filledTokensRaw: 1n,
    filledTokens: 1.25,
    filledUsd: 187.5,
    filledWallet: "old-wallet",
    soldAll: true,
    filledAway: true,
    putAwayAt: 777,
    bookedAt: 888,
    filledQuoteRaw: 2n,
    closedAt: 6_000,
    closeReason: "user",
    askedAt: 450,
    createdAt: 500,
    updatedAt: 700,
  };
}

/** One move's patch against what it must be: each field by name, and then
 *  that it writes no field beyond those. */
function patchIs(name: string, from: OrderStatus, input: MoveInput, expected: Partial<OrderRecord>, as: Partial<OrderRecord> = {}) {
  const before = Object.freeze({ ...orderIn(from), ...as });
  let patch: Partial<OrderRecord> = {};
  const threw = throws(() => {
    patch = movePatch(before, input, NOW);
  });
  check(`${name}: allowed from ${from}`, threw === null, threw ?? "");
  if (threw !== null) return;
  for (const key of Object.keys(expected) as (keyof OrderRecord)[]) {
    check(
      `${name} from ${from}: writes ${key} = ${show(expected[key])}`,
      key in patch && Object.is(patch[key], expected[key]),
      `got ${key in patch ? show(patch[key]) : "nothing"}`
    );
  }
  const extra = Object.keys(patch).filter((k) => !(k in expected));
  check(`${name} from ${from}: writes nothing else`, extra.length === 0, `also writes ${extra.join(", ")}`);
  // The order it was given is the order as it stands; the patch is the only
  // thing a move hands back (the frozen one above would have thrown too).
  check(`${name} from ${from}: leaves the order it was given alone`, isDeepStrictEqual(before, { ...orderIn(from), ...as }));
}

// trigger
patchIs("trigger, telling the owner", "open", { type: "trigger", priceUsd: 151.5, notify: true }, {
  status: "triggered",
  updatedAt: NOW,
  triggeredAt: NOW,
  triggeredPriceUsd: 151.5,
  triggerCount: 5,
  pendingSince: null,
  pendingPriceUsd: null,
  lastNotifiedAt: NOW,
});
// Inside the quiet period nothing is said, and when the owner was last told
// must stay what it was: a patch that wrote it (even as null) would restart
// or erase the quiet period.
patchIs("trigger, saying nothing", "open", { type: "trigger", priceUsd: 151.5, notify: false }, {
  status: "triggered",
  updatedAt: NOW,
  triggeredAt: NOW,
  triggeredPriceUsd: 151.5,
  triggerCount: 5,
  pendingSince: null,
  pendingPriceUsd: null,
});

// rearm: the count starts again from nothing, and what the owner was told,
// and how often it has been ready, are kept.
patchIs("rearm", "triggered", { type: "rearm" }, {
  status: "open",
  updatedAt: NOW,
  triggeredAt: null,
  triggeredPriceUsd: null,
  pendingSince: null,
  pendingPriceUsd: null,
});
patchIs("rearm, of one that was its owner's to slide this once", "triggered", { type: "rearm", executor: "signer" }, {
  status: "open",
  updatedAt: NOW,
  triggeredAt: null,
  triggeredPriceUsd: null,
  pendingSince: null,
  pendingPriceUsd: null,
  executor: "signer",
});

// hand-back: it stays ready, since when it was, and whoever is named fills it.
// Its owner is told now, or was told before.
patchIs("hand-back, with its owner told", "triggered", { type: "hand-back", executor: "handed", notify: true, why: "w" }, { status: "triggered", updatedAt: NOW, executor: "handed", lastNotifiedAt: NOW });
patchIs("hand-back, of one its owner was told of", "triggered", { type: "hand-back", executor: "notify", notify: false, why: "w" }, { status: "triggered", updatedAt: NOW, executor: "notify" });

// claim: a new slide. What the last one left behind (what the browser said of
// it, the name it gave, the warning about it) is this slide's to write
// afresh. The warning goes because a slide is only let begin after one more
// look for the earlier try's trade; where that look could not settle it, it is
// handed over with the slide and stands.
// So does the wallet it was made from (none said is none known), how many
// tokens it was told to sell, and when its trade was last looked for.
for (const [name, attention, wallet, tokens] of [
  ["claim", null, "slid-from-another", 8.25],
  ["claim, with the last slide still unsettled", "unconfirmed-attempt", undefined, undefined],
] as const) {
  patchIs(name, "triggered", { type: "claim", claimId: "claim-2", attention, ...(wallet ? { wallet } : {}), ...(tokens ? { tokens } : {}) }, {
    status: "filling",
    updatedAt: NOW,
    fillClaimId: "claim-2",
    fillWallet: wallet ?? null,
    fillTokens: tokens ?? null,
    fillStartedAt: NOW,
    fillEndedAt: null,
    fillAttempts: 3,
    fillReportedAt: null,
    fillReportedRef: null,
    fillSearchedAt: null,
    attention,
  });
}

// recover: not a new slide. The time the slide BEGAN is written as it was, the
// time it ended is left alone, and so is the count of slides; what is new is
// that a trade is known to have gone out, and the name it was given, if any.
// The owner's warning is left standing: it is the release or the fill that
// settles it.
patchIs("recover, by a late report's name", "triggered", { type: "recover", claimId: "server-1", ref: "sig:late" }, {
  status: "filling",
  updatedAt: NOW,
  fillClaimId: "server-1",
  fillStartedAt: orderIn("triggered").fillStartedAt,
  fillReportedAt: NOW,
  fillReportedRef: "sig:late",
  pendingSince: null,
  pendingPriceUsd: null,
});
patchIs("recover, by the server's own search, from waiting", "open", { type: "recover", claimId: "server-2", ref: null }, {
  status: "filling",
  updatedAt: NOW,
  fillClaimId: "server-2",
  fillStartedAt: orderIn("open").fillStartedAt,
  fillReportedAt: NOW,
  fillReportedRef: null,
  pendingSince: null,
  pendingPriceUsd: null,
});

// release: the slide is over with no trade proved. What the browser said of
// it is let go. When the slide BEGAN is kept (the patch does not write it): a
// trade that turns up later is held against that time, and against the time it
// ended. This one had ended once before (it was taken back since): that stands.
patchIs("release, with a warning", "filling", { type: "release", attention: "unconfirmed-attempt", endedAt: 4_700 }, {
  status: "triggered",
  updatedAt: NOW,
  fillClaimId: null,
  fillEndedAt: 4_400,
  fillReportedAt: null,
  fillReportedRef: null,
  fillSearchedAt: NOW,
  attention: "unconfirmed-attempt",
});
patchIs("release by the server, which tells the owner", "filling", { type: "release", attention: "unconfirmed-attempt", endedAt: 4_700, notify: true }, {
  status: "triggered",
  updatedAt: NOW,
  fillClaimId: null,
  fillEndedAt: 4_400,
  fillReportedAt: null,
  fillReportedRef: null,
  fillSearchedAt: NOW,
  attention: "unconfirmed-attempt",
  // Not `lastNotifiedAt`: this ring must not silence the next real one.
});
patchIs("release, with none", "filling", { type: "release", attention: null, endedAt: 4_700 }, {
  status: "triggered",
  updatedAt: NOW,
  fillClaimId: null,
  fillEndedAt: 4_400,
  fillReportedAt: null,
  fillReportedRef: null,
  fillSearchedAt: NOW,
  attention: null,
});
check(
  "release, of a slide that had not ended before: over when it was over, not when it is let go",
  movePatch({ ...orderIn("filling"), fillEndedAt: null }, { type: "release", attention: null, endedAt: 4_700 }, NOW).fillEndedAt === 4_700
);

// fill: the proof is what is kept, in every field it has.
patchIs("fill", "filling", { type: "fill", ref: "sig:proof", at: 9_000, priceUsd: 152, tokensRaw: 5n, quoteRaw: 7n, tokens: 0.5, usd: 76, wallet: "w1", soldAll: true, away: true }, {
  status: "filled",
  updatedAt: NOW,
  fillRef: "sig:proof",
  fillClaimId: null,
  filledAt: 9_000,
  filledPriceUsd: 152,
  filledTokensRaw: 5n,
  filledQuoteRaw: 7n,
  filledTokens: 0.5,
  filledUsd: 76,
  filledWallet: "w1",
  soldAll: true,
  filledAway: true,
  attention: null,
  closedAt: NOW,
  closeReason: null,
});
patchIs(
  "fill, where the proof gives no amounts and no price was read",
  "filling",
  { type: "fill", ref: "intent:abcdefgh", at: 9_001, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null },
  {
    status: "filled",
    updatedAt: NOW,
    fillRef: "intent:abcdefgh",
    fillClaimId: null,
    filledAt: 9_001,
    filledUsd: null,
    filledPriceUsd: null,
    filledTokensRaw: null,
    filledQuoteRaw: null,
    filledTokens: null,
    // Not said is not known, and never a sale of everything, nor Sigma's own.
    filledWallet: null,
    soldAll: false,
    filledAway: false,
    attention: null,
    closedAt: NOW,
    closeReason: null,
  }
);

// fail: ended unproved. What the browser reported stays on the order as its
// record (nothing here writes it), and holds nothing: only a fill writes the
// name that no other order may hold. When its slide was over is written, as a
// release writes it: a trade that turns up later still fills this order, and
// takes down only what its owner had placed by THEN.
patchIs("fail", "filling", { type: "fail", reason: "unconfirmed", endedAt: 4_700 }, {
  status: "failed",
  updatedAt: NOW,
  fillClaimId: null,
  fillEndedAt: 4_400,
  closedAt: NOW,
  closeReason: "unconfirmed",
});
patchIs(
  "fail, of a slide that had not been over before",
  "filling",
  { type: "fail", reason: "unconfirmed", endedAt: 4_700 },
  { status: "failed", updatedAt: NOW, fillClaimId: null, fillEndedAt: 4_700, closedAt: NOW, closeReason: "unconfirmed" },
  { fillEndedAt: null }
);

// cancel, for each reason and from both places it may start.
for (const reason of ["user", "replaced", "partner-filled"] as const) {
  for (const from of ["open", "triggered"] as const) {
    patchIs(`cancel (${reason})`, from, { type: "cancel", reason }, {
      status: "cancelled",
      updatedAt: NOW,
      pendingSince: null,
      pendingPriceUsd: null,
      closedAt: NOW,
      closeReason: reason,
      // The last thing its owner has asked for of it. Nobody else has.
      ...(reason === "user" ? { askedAt: NOW } : {}),
    });
    // ... which was when they tapped, and not when that arrived; and never
    // before they had asked for the order itself.
    for (const [said, kept] of [[NOW - 40, NOW - 40], [450, 450], [449, 450], [0, 450]] as const) {
      patchIs(`cancel (${reason}), asked for at ${said}`, from, { type: "cancel", reason, askedAt: said }, {
        status: "cancelled",
        updatedAt: NOW,
        pendingSince: null,
        pendingPriceUsd: null,
        closedAt: NOW,
        closeReason: reason,
        ...(reason === "user" ? { askedAt: kept } : {}),
      });
    }
  }
}

// expire: its own end date. A limit buy's exit has one only once that buy is
// over, and closes with the words for that: its owner set it no date.
for (const from of ["open", "triggered"] as const) {
  for (const [name, parentId, closeReason] of [
    ["expire", null, "expired"],
    ["expire, of an exit whose buy is over", "parent-1", "partner-filled"],
  ] as const) {
    patchIs(name, from, { type: "expire" }, { status: "expired", updatedAt: NOW, pendingSince: null, pendingPriceUsd: null, closedAt: NOW, closeReason }, { parentId });
  }
}

// ── A move the status does not allow throws, every one of them ──
{
  const INPUT: Record<MoveName, MoveInput> = {
    trigger: { type: "trigger", priceUsd: 151.5, notify: true },
    rearm: { type: "rearm" },
    "hand-back": { type: "hand-back", executor: "handed", notify: true, why: "the wallet holds too little" },
    claim: { type: "claim", claimId: "claim-2", attention: null },
    recover: { type: "recover", claimId: "server-1", ref: "sig:late" },
    release: { type: "release", attention: null, endedAt: 4_700 },
    fill: { type: "fill", ref: "sig:proof", at: 9_000, priceUsd: 152, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null },
    fail: { type: "fail", reason: "unconfirmed", endedAt: 4_700 },
    cancel: { type: "cancel", reason: "user" },
    expire: { type: "expire" },
  };
  for (const move of MOVE_NAMES) {
    for (const status of STATUSES) {
      const legal = TABLE[move].from.includes(status);
      const threw = throws(() => movePatch(orderIn(status), INPUT[move], NOW));
      if (legal) {
        check(`movePatch lets ${status} ${move}`, threw === null, threw ?? "");
        // Whatever a legal move writes, the status it writes is the table's.
        if (threw === null) {
          const patch = movePatch(orderIn(status), INPUT[move], NOW);
          check(`${move} from ${status} writes the table's status`, patch.status === TABLE[move].to, String(patch.status));
          // The trade that PROVES an order is written by its fill and by
          // nothing else: a claim, a report, a release or a failure never
          // writes, clears or changes it.
          check(`${move} from ${status} ${move === "fill" ? "writes" : "does not touch"} the trade that proves the order`, "fillRef" in patch === (move === "fill"));
        }
      } else {
        check(`movePatch throws when ${status} is asked to ${move}`, threw !== null);
        check(
          `... and says which order, which move and from where (${status}, ${move})`,
          threw !== null && threw.includes("o1") && threw.includes(move) && threw.includes(status),
          threw ?? ""
        );
      }
    }
  }
}

// ── One whole life, patch on patch ──
{
  const step = (o: OrderRecord, input: MoveInput, at: number): OrderRecord => ({ ...o, ...movePatch(o, input, at) });
  let o: OrderRecord = {
    ...orderIn("open"),
    pendingSince: null,
    pendingPriceUsd: null,
    triggeredAt: null,
    triggeredPriceUsd: null,
    triggerCount: 0,
    lastNotifiedAt: null,
    fillClaimId: null,
    fillStartedAt: null,
    fillEndedAt: null,
    fillAttempts: 0,
    fillReportedAt: null,
    fillReportedRef: null,
    fillRef: null,
    attention: null,
    filledAt: null,
    filledPriceUsd: null,
    filledTokensRaw: null,
    filledQuoteRaw: null,
    filledTokens: null,
    putAwayAt: null,
    closedAt: null,
    closeReason: null,
  };
  o = step(o, { type: "trigger", priceUsd: 150, notify: true }, 100);
  o = step(o, { type: "rearm" }, 200);
  check(
    "back to waiting: nothing of the trigger is left but its count and the telling",
    o.status === "open" && o.triggeredAt === null && o.triggeredPriceUsd === null && o.triggerCount === 1 && o.lastNotifiedAt === 100
  );
  o = step(o, { type: "trigger", priceUsd: 151, notify: false }, 300);
  check("ready a second time, quietly: counted, and the last telling is still the first", o.triggerCount === 2 && o.lastNotifiedAt === 100 && o.triggeredAt === 300);
  o = step(o, { type: "claim", claimId: "c1", attention: null }, 400);
  // The browser says a trade went out, and names it (the store keeps that;
  // it is not a move).
  o = { ...o, fillReportedAt: 450, fillReportedRef: "sig:named" };
  o = step(o, { type: "release", attention: "unconfirmed-attempt", endedAt: 480 }, 500);
  check(
    "a slide that proved nothing: ready again, warned, holding no claim, and what the browser said of it let go",
    o.status === "triggered" && o.fillClaimId === null && o.fillReportedAt === null && o.fillReportedRef === null && o.attention === "unconfirmed-attempt" && o.fillAttempts === 1
  );
  check("... when that slide began and ended is kept, for a trade that turns up late; and no trade proves the order", o.fillStartedAt === 400 && o.fillEndedAt === 480 && o.fillRef === null);
  check("... and it is still the trigger it was", o.triggeredAt === 300 && o.triggeredPriceUsd === 151 && o.triggerCount === 2);
  // Taken back on a late word, and let go once more: it is the same slide, and
  // was over when it was over.
  const back = step(o, { type: "recover", claimId: "server", ref: "sig:late" }, 540);
  const again = step(back, { type: "release", attention: "unconfirmed-attempt", endedAt: 580 }, 590);
  check(
    "a slide taken back and let go again keeps its first end, its start and its count",
    back.status === "filling" && back.fillEndedAt === 480 && again.fillEndedAt === 480 && again.fillStartedAt === 400 && again.fillAttempts === 1
  );
  o = step(o, { type: "claim", claimId: "c2", attention: null }, 600);
  check(
    "a second slide is a second attempt with its own claim and its own start, and begins with nothing said and nothing to warn of",
    o.status === "filling" && o.fillClaimId === "c2" && o.fillStartedAt === 600 && o.fillEndedAt === null && o.fillAttempts === 2 && o.attention === null && o.fillReportedAt === null && o.fillReportedRef === null
  );
  o = { ...o, fillReportedAt: 620, fillReportedRef: "sig:the-trade" };
  o = step(o, { type: "fill", ref: "sig:the-trade", at: 650, priceUsd: 151.2, tokensRaw: 10n, quoteRaw: 20n, tokens: null, usd: null, wallet: "w1" }, 700);
  check(
    "filled: the proof, no claim, no warning, closed with no reason needed",
    o.status === "filled" && o.fillRef === "sig:the-trade" && o.fillClaimId === null && o.attention === null && o.filledAt === 650 && o.closedAt === 700 && o.closeReason === null
  );
  check("... and when the slide started, and what the browser said of it, are kept beside the proof", o.fillStartedAt === 600 && o.fillReportedAt === 620 && o.fillReportedRef === "sig:the-trade");
  // A fill that could not be proved in time: what was reported stays as its record.
  const unproved = step({ ...orderIn("filling"), fillRef: null }, { type: "fail", reason: "unconfirmed", endedAt: 890 }, 900);
  check("a failed order keeps what the browser reported, and is proved by no trade", unproved.status === "failed" && unproved.fillReportedRef === "sig:named-by-the-browser" && unproved.fillReportedAt === 4_500 && unproved.fillRef === null && unproved.fillClaimId === null);
  const filled = o;
  check("a filled order has no move left", MOVE_NAMES.every((m) => !canMove(filled.status, m)) && throws(() => movePatch(filled, { type: "expire" }, 800)) !== null);
}

// ── Which moves write a bell row ──
const PLACED = { parentId: null, fillEndedAt: null, fillClaimId: "claim-1" };
const EXIT = { parentId: "parent-1", fillEndedAt: null, fillClaimId: "claim-1" };
const A_FILL: Extract<MoveInput, { type: "fill" }> = { type: "fill", ref: "sig:p", at: 1, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null };
for (const [whose, o] of [
  ["an order its owner placed", PLACED],
  ["a limit buy's own exit", EXIT],
] as const) {
  check(
    `${whose}: it rings when it became ready and its executor asks, and only then`,
    moveRings({ type: "trigger", priceUsd: 1, notify: true }, o) && !moveRings({ type: "trigger", priceUsd: 1, notify: false }, o)
  );
  check(
    `${whose}: a slide the server let go of rings; one the owner's own browser ended does not`,
    moveRings({ type: "release", attention: "unconfirmed-attempt", endedAt: 4_700, notify: true }, o) && !moveRings({ type: "release", attention: null, endedAt: 4_700 }, o)
  );
  check(`${whose}: ended unconfirmed, it always rings`, moveRings({ type: "fail", reason: "unconfirmed", endedAt: 4_700 }, o));
  check(`${whose}: filled while its slide is in flight, it does not: its owner is looking at it`, !moveRings(A_FILL, o));
  check(`${whose}: filled by Sigma's own trade, it does: nobody was there to see it`, moveRings(A_FILL, { ...o, fillClaimId: `${OWN_CLAIM}claim-1` }) && isOwnClaim({ fillClaimId: `${OWN_CLAIM}claim-1` }) && !isOwnClaim(o) && !isOwnClaim({ fillClaimId: null }));
  check(
    `${whose}: handed back to its owner it rings, unless they were told before`,
    moveRings({ type: "hand-back", executor: "handed", notify: true, why: "w" }, o) && !moveRings({ type: "hand-back", executor: "handed", notify: false, why: "w" }, o)
  );
  check(`${whose}: filled by a trade that turned up after its slide was over, it does: the last its owner heard is that it had not traded`, moveRings(A_FILL, { ...o, fillEndedAt: 4_700 }) && moveRings({ ...A_FILL, late: true }, o));
}
check("an order whose end date passed rings: its owner believes that it stands", moveRings({ type: "expire" }, PLACED));
check("... and an exit that ends because its buy is over does not: its owner ended that", !moveRings({ type: "expire" }, EXIT));
check(
  "nothing else does",
  ([
    { type: "rearm" },
    { type: "claim", claimId: "c", attention: "unconfirmed-attempt" },
    { type: "recover", claimId: "c", ref: null },
    A_FILL,
    { type: "cancel", reason: "user" },
  ] as MoveInput[]).every((m) => !moveRings(m, PLACED) && !moveRings(m, EXIT))
);

// ── What each move is called in the history ──
{
  const NAMES: Record<MoveName, OrderEventType> = {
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
  for (const move of MOVE_NAMES) check(`${move} is written as "${NAMES[move]}"`, MOVE_EVENT[move] === NAMES[move], String(MOVE_EVENT[move]));
  check(
    "every move has a name in the history and no name is shared",
    new Set(Object.values(MOVE_EVENT)).size === MOVE_NAMES.length && Object.keys(MOVE_EVENT).length === MOVE_NAMES.length
  );
}

console.log(`machine: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
