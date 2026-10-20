// Room-key grammar for the rooms API (src/app/api/rooms/[roomKey]/...), and
// the canonical ROOM each key names. Pure — no database, no request — so the
// moderation gate (scripts/verify-room-moderation.ts) can execute it.
//
// Moved here from the messages route unchanged, so the bans route and the
// community join route resolve a room exactly the way the messages route
// does. A route file cannot export helpers (Next refuses non-handler exports
// from route.ts), so the shared grammar lives in lib.

export type RoomRef =
  | { kind: "community"; mint: string }
  | { kind: "presale"; mint: string }
  | { kind: "frat"; fratId: string }
  | { kind: "market"; marketId: string }
  | { kind: "collection"; collectionId: string };

export function parseRoomKey(roomKey: string): RoomRef | null {
  if (roomKey.length > 128) return null;
  // ⚠️ ORDER MATTERS: "col-" must be tested BEFORE "c-", because "col-abc"
  // also startsWith("c-") and would otherwise be parsed as the community room
  // for a mint literally named "ol-abc".
  if (roomKey.startsWith("col-")) {
    return { kind: "collection", collectionId: roomKey.slice(4) };
  }
  if (roomKey.startsWith("c-")) {
    return { kind: "community", mint: roomKey.slice(2) };
  }
  // ── PRE-SALE COMMENTS ARE THEIR OWN ROOM, AND HAVE TO BE ──
  // The pre-sale comment box used to mount c-<mint>, the launch's COMMUNITY
  // room, on the stated grounds that "comments are open". They were not: every
  // launch auto-created a token-gated community, and a pre-sale buyer holds
  // nothing (purchases are escrowed until graduation), so reading returned 403
  // GATE_NOT_MET for every participant except the launch creator. ChatRoom
  // treats a 403 exactly like "no backend" and silently falls back to
  // device-local storage, so each viewer typed into their own localStorage,
  // nobody saw anyone else, and the UI reported nothing wrong.
  //
  // Opening the community room instead was not an option — at the time no
  // community could be ungated (see the history note in resolveAccess). So
  // the open door gets its own key, on the same rule the founder approved for
  // market comments. It stays its own key now that a creator CAN launch an
  // ungated community: a gated launch's pre-sale buyers still hold nothing,
  // and a launch with its chat turned off still has pre-sale comments.
  if (roomKey.startsWith("p-")) {
    return { kind: "presale", mint: roomKey.slice(2) };
  }
  // Rebrand plumbing: frat rooms are sq-<id>; former syndicates kept
  // their s-<id> chat keys, and FratRoom double-prefixes demo-era ids
  // (sq-sq-nightshift) — the server entity id is the key minus ONE prefix.
  if (roomKey.startsWith("sq-")) {
    return { kind: "frat", fratId: roomKey.slice(3) };
  }
  if (roomKey.startsWith("s-")) {
    return { kind: "frat", fratId: roomKey.slice(2) };
  }
  if (roomKey.startsWith("m-")) {
    return { kind: "market", marketId: roomKey.slice(2) };
  }
  return null;
}

// ── THE BAN SCOPE IS THE ROOM, NEVER THE KEY ──
// Two keys can name one room: sq-<id> and s-<id> are both frat <id>
// (parseRoomKey above). A ban stored under the raw key would be dodged by
// reading through the other one, so a RoomBan row's `scope` is the canonical
// room (prisma/sql/2026-10-19-room-ban.sql):
//   community:<mint> | frat:<fratId> | collection:<collectionId>
// Market (m-) and pre-sale (p-) comments have no owner, so no moderation and
// no scope — null, and nothing is ever banned there.
export type BanScope =
  | `community:${string}`
  | `frat:${string}`
  | `collection:${string}`;

export function banScope(ref: RoomRef): BanScope | null {
  switch (ref.kind) {
    case "community":
      return `community:${ref.mint}`;
    case "frat":
      return `frat:${ref.fratId}`;
    case "collection":
      return `collection:${ref.collectionId}`;
    case "market":
    case "presale":
      return null;
  }
}

/** The community room's scope, for the join route (which is keyed by mint,
 *  not by room key) — the same string banScope gives c-<mint>. */
export function communityBanScope(mint: string): BanScope {
  return `community:${mint}`;
}

/** The frat room's scope, for the members PATCH (which is keyed by frat id,
 *  not by room key) — the same string banScope gives sq-<id> and s-<id>. */
export function fratBanScope(fratId: string): BanScope {
  return `frat:${fratId}`;
}
