// What the phone's frat screens go by: who the reader is in a frat, what a change to its members
// leaves, and the words for what the server refuses. Pure.
//
// The server is the judge of all of it (app/api/frats): this only says beforehand what it would.

import { marksOf, wearing } from "@/components/liveroom/phone/marks";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { FRAT_MAX_MEMBERS, FRAT_MIN_MEMBERS, FRAT_POOL, PAYOUT_MIN_VERIFIED, type FratMemberVM, type FratVM } from "@/lib/frats/demo";

/** What the reader is in it. "named": somebody put their name on its list before they had an
 *  account, so its room does not know them, and they can take themselves off. */
export type Role = "founder" | "member" | "named";

/** By account: a name on the list is the one its owner had on the day they were added. */
export function roleIn(frat: Pick<FratVM, "creatorId" | "members">, me: { id: string; username: string } | null): Role | null {
  if (!me) return null;
  if (frat.creatorId === me.id) return "founder";
  if (frat.members.some((m) => m.userId === me.id)) return "member";
  const name = me.username.toLowerCase();
  return frat.members.some((m) => !m.founder && !m.userId && m.handle.toLowerCase() === name) ? "named" : null;
}

export const isFounder = (role: Role | null): boolean => role === "founder";
/** The room lets them in. */
export const mayEnter = (role: Role | null): boolean => role === "founder" || role === "member";
/** Nobody is held in a frat but whoever founded it: nothing else can look after it. */
export const mayLeave = (role: Role | null): boolean => role === "member" || role === "named";

/* ── who is Verified, and the payouts ── */

/** What stands beside somebody's name: the plans' own marks, as on the phone's other pages. */
export const marksOn = (m: { badges?: readonly UserBadge[] }): UserBadge[] => marksOf(m.badges ?? []);

/** Matrix and what is above it (lib/syndicates/demo isSyndicateEligible has the server's rule). */
export const isVerified = (m: FratMemberVM): boolean => marksOn(m).some((b) => b.kind === "MAXX_AI" || b.kind === "GREEN_MATRIX");

/** What every member wears is known. A seat with no account behind it wears nothing. */
export const wornKnown = (frat: Pick<FratVM, "members">): boolean => frat.members.every((m) => m.badges !== undefined || !m.userId);

/** How many of them are Verified. Undefined until what they wear has been read. */
export const verifiedIn = (frat: Pick<FratVM, "members">): number | undefined => (wornKnown(frat) ? frat.members.filter(isVerified).length : undefined);

/** One of the Demo switch's frats, whose members wear what those people wear on the phone's other
 *  pages. */
export const dressed = (frat: FratVM): FratVM => ({ ...frat, members: frat.members.map((m) => ({ ...m, badges: wearing(m.handle, FRAT_POOL.find((u) => u.handle === m.handle)?.badges ?? []) })) });

/** The frat as it was just read, with what was known of who wears what: most reads say nothing
 *  of it. */
export function keepingWorn(next: FratVM, was: FratVM | null): FratVM {
  const worn = new Map((was?.members ?? []).flatMap((m) => (m.userId && m.badges ? [[m.userId, m.badges] as const] : [])));
  return { ...next, members: next.members.map((m) => (m.badges === undefined && m.userId && worn.has(m.userId) ? { ...m, badges: worn.get(m.userId) } : m)) };
}

/** The payouts line, in the desktop's words (frats/MembersPanel, FratProfile). A frat made without
 *  payouts is not told that they are unlocked: nothing can switch them on later. */
export function payoutsLine(frat: Pick<FratVM, "creatorId" | "payoutsEnabled">, verified: number): { words: string; unlocked: boolean } {
  const real = frat.creatorId !== undefined;
  const many = `${verified}/${PAYOUT_MIN_VERIFIED} Verified members`;
  if (real && frat.payoutsEnabled) return { words: verified < PAYOUT_MIN_VERIFIED ? "Payouts on \u2014 team verified at registration" : `${many} \u2014 payouts unlocked`, unlocked: true };
  if (verified < PAYOUT_MIN_VERIFIED) return { words: `${many} \u2014 payouts locked`, unlocked: false };
  return real ? { words: many, unlocked: false } : { words: `${many} \u2014 payouts unlocked`, unlocked: true };
}

/* ── changing the members ── */

export interface Somebody {
  handle: string;
  name: string;
  avatarUrl: string | null;
  badges?: readonly UserBadge[];
}

/** What the founder has changed and not saved: who goes, by handle, and who comes. */
export interface Edit {
  off: ReadonlySet<string>;
  added: readonly Somebody[];
}
export const NO_EDIT: Edit = { off: new Set(), added: [] };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** One tap on somebody: in it, they go; out of it, they come; and once more takes that back. */
export function toggled(members: readonly FratMemberVM[], edit: Edit, who: Somebody): Edit {
  const member = members.find((m) => same(m.handle, who.handle));
  if (!member) return { off: edit.off, added: edit.added.some((a) => same(a.handle, who.handle)) ? edit.added.filter((a) => !same(a.handle, who.handle)) : [...edit.added, who] };
  if (member.founder) return edit;
  const off = new Set(edit.off);
  if (!off.delete(member.handle)) off.add(member.handle);
  return { off, added: edit.added };
}

/** The members it would leave. Somebody who came in meanwhile is not there twice. */
export function edited(members: readonly FratMemberVM[], edit: Edit): FratMemberVM[] {
  return [
    ...members.filter((m) => m.founder || !edit.off.has(m.handle)),
    ...edit.added.filter((a) => !members.some((m) => same(m.handle, a.handle))).map((a) => ({ handle: a.handle, displayName: a.name, avatarUrl: a.avatarUrl, username: a.handle, badges: [...(a.badges ?? [])] })),
  ];
}

/** The change as it stands against the members as they are now: whoever it takes off is still in
 *  it, and whoever it adds is not. */
export function settled(members: readonly FratMemberVM[], edit: Edit): Edit {
  return {
    off: new Set([...edit.off].filter((h) => members.some((m) => m.handle === h && !m.founder))),
    added: edit.added.filter((a) => !members.some((m) => same(m.handle, a.handle))),
  };
}

/** What stands in the way of saving it: nothing has changed, it takes somebody off and leaves too
 *  few (lib/frats/roster has the rule), or there are too many. */
export function heldBack(members: readonly FratMemberVM[], edit: Edit): "same" | "few" | "full" | null {
  const { off, added } = settled(members, edit);
  if (off.size === 0 && added.length === 0) return "same";
  const many = members.length - off.size + added.length;
  if (many > FRAT_MAX_MEMBERS) return "full";
  return off.size > 0 && many < FRAT_MIN_MEMBERS ? "few" : null;
}

export const FEW_WORDS = `A frat keeps at least ${FRAT_MIN_MEMBERS} people, you included.`;
export const FULL_WORDS = `A frat holds ${FRAT_MAX_MEMBERS} at most.`;
export const LOST_WORDS = "Couldn't reach Sigma. Check your connection and try again.";

/** What the frat routes answer when they refuse. */
export interface Refusal {
  error?: unknown;
  handle?: unknown;
  handles?: unknown;
}

const named = (handles: readonly string[]): string => {
  const at = handles.map((h) => `@${h}`);
  return at.length < 2 ? (at[0] ?? "Somebody") : `${at.slice(0, -1).join(", ")} and ${at[at.length - 1]}`;
};

/** In words. `otherwise`: what did not happen, where the server gave no reason a reader can use. */
export function refusalWords(status: number, body: Refusal | null, otherwise: string): string {
  if (status === 401) return "You're signed out. Sign in first.";
  if (status === 429) return "Slow down a moment, then try again.";
  switch (body?.error) {
    case "NOT_ADMIN":
      return "Only the founder can do that.";
    case "NOT_FOUND":
      return "This frat isn't here any more.";
    case "NEED_TWO_MEMBERS":
      return FEW_WORDS;
    case "TOO_MANY_MEMBERS":
      return FULL_WORDS;
    case "PAYOUTS_NEEDS_3_VERIFIED":
      return `Payouts are on, so ${PAYOUT_MIN_VERIFIED} Verified members have to stay.`;
    case "ROSTER_STALE": {
      const gone = Array.isArray(body.handles) ? body.handles.filter((h): h is string => typeof h === "string") : [];
      return `${named(gone)} ${gone.length > 1 ? "aren't" : "isn't"} in the frat any more, so nothing was saved. Look at the list and slide again.`;
    }
    case "ROSTER_CHANGED":
      return "Somebody just came or went, so nothing was saved. Look at the list and slide again.";
    case "MEMBER_BANNED":
      return `${typeof body.handle === "string" ? `@${body.handle}` : "Somebody on the list"} is banned from the chat. Unban them first.`;
    case "BAD_MEMBER":
    case "BAD_MEMBER_HANDLE":
      return "Somebody on the list can't be added. Take them off and try again.";
    case "FIXTURE_MINT":
    case "BAD_MINT":
      return "That token can't be linked. Pick another.";
    case "CREATOR_CANNOT_LEAVE":
      return "You founded this frat, so you can't leave it.";
    default:
      return otherwise;
  }
}

/** What the room answers when something is not to be done with a message, or with whoever wrote it. */
export function moderationWords(status: number | null, error: string, handle: string, otherwise: string): string {
  if (status === null || error === "NO_ANSWER") return LOST_WORDS;
  switch (error) {
    case "CANNOT_MODERATE_OWNER":
    case "CANNOT_MODERATE_SELF":
      return "That can't be done to the founder.";
    case "NOT_A_MEMBER":
      return `@${handle} isn't in the frat any more.`;
    case "NEED_TWO_MEMBERS":
      return `A frat keeps at least ${FRAT_MIN_MEMBERS} people, so @${handle} stays.`;
    case "PAYOUTS_NEEDS_3_VERIFIED":
      return `Payouts are on and need ${PAYOUT_MIN_VERIFIED} Verified members, so @${handle} stays.`;
    case "ROSTER_CHANGED":
      return "Somebody just came or went, so nothing was done. Try again.";
    case "NOT_FOUND":
      return "That message isn't here any more.";
    default:
      return refusalWords(status, { error }, otherwise);
  }
}

/** Why a message was not sent, after "Not sent." Empty: there is nothing to say about it. */
export function unsentWords(status: number, error: string): string {
  if (status === 429) return "Too many at once. Wait a moment.";
  if (status === 401) return "You're signed out.";
  return error === "TOO_LONG" ? "It's too long." : "";
}
/** The list on the screen is out of date, and is read again. */
export const isStale = (error: unknown): boolean => error === "ROSTER_STALE" || error === "ROSTER_CHANGED" || error === "MEMBER_BANNED";

/* ── small words ── */

export const membersWords = (many: number): string => `${many} ${many === 1 ? "member" : "members"}`;
export const ageWords = (days: number): string => (days === 0 ? "Created today" : `${days}d old`);
/** Somebody's name on a page: as it is today, and for nobody's account the one on the list. */
export const nameOn = (m: FratMemberVM): string => m.username ?? m.handle;
/** There is a page to open. A seat with no account behind it has none. */
export const hasPage = (frat: Pick<FratVM, "creatorId">, m: FratMemberVM): boolean => frat.creatorId === undefined || m.username != null;

/** The frat's room, as the chat's own keys have it (lib/rooms/roomKey): what used to be a syndicate
 *  kept the key it had. */
export const roomKeyOf = (id: string): string => (id.startsWith("syn-") ? `s-${id}` : `sq-${id}`);
