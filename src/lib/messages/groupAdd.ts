// The rules for adding people to a group DM, as a pure function so the route
// (POST /api/conversations/[id]/participants) and the gate
// (scripts/verify-dms.ts) share one definition. No I/O here: the route reads
// the thread and the users, then asks this what the add means.
//
// Founder 2026-10-23 (beta item 1): any current participant can add; a 1:1
// never grows in place (its pairKey dedupe would break). Founder correction
// 2026-10-23: NO SIZE CAP — "no twenty, no thousand"; a group grows as far
// as its members take it. The route still refuses a non-member (403) and a
// blocked pairing (403), and that is the whole rule.

export type GroupAddRefusal =
  | { ok: false; error: "FORBIDDEN"; status: 403 }
  | { ok: false; error: "NOT_A_GROUP"; status: 400 }
  | { ok: false; error: "NO_NEW_MEMBERS"; status: 400 };

export type GroupAddPlan = { ok: true; add: string[] } | GroupAddRefusal;

export function planGroupAdd(input: {
  viewerId: string;
  /** Everyone currently in the thread (the viewer included when they are). */
  memberIds: Iterable<string>;
  isGroup: boolean;
  requestedIds: Iterable<string>;
}): GroupAddPlan {
  const members = new Set(input.memberIds);
  if (!members.has(input.viewerId)) return { ok: false, error: "FORBIDDEN", status: 403 };
  if (!input.isGroup) return { ok: false, error: "NOT_A_GROUP", status: 400 };
  // Dedupe, drop the viewer and anyone already inside — order preserved.
  const add = [...new Set(input.requestedIds)].filter(
    (id) => id !== input.viewerId && !members.has(id)
  );
  if (add.length === 0) return { ok: false, error: "NO_NEW_MEMBERS", status: 400 };
  return { ok: true, add };
}

/** Every (existing, new) pair in both directions — the block query's OR. */
export function blockPairs(existing: Iterable<string>, added: Iterable<string>) {
  const ex = [...existing];
  return [...added].flatMap((n) =>
    ex.flatMap((e) => [
      { blockerId: e, blockedId: n },
      { blockerId: n, blockedId: e },
    ])
  );
}
