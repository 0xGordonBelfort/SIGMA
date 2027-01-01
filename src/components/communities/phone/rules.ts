// A coin's community on the phone, in words and small rules: what it takes to read its chat, what
// became of joining it or of pinning it to a profile, why something was not done in it, and what
// its own page says of the coin. Who is let in is the server's to say (app/api/rooms,
// app/api/communities): nothing here decides it. Pure: rules.check.ts.

import type { ComponentProps } from "react";
import { LOST_WORDS } from "@/components/frats/phone/frat";
import type { LinkedToken } from "@/components/frats/useLinkedToken";
import { countCompact, pctAbs, usdCompact } from "@/components/token/phone/phoneTokenMath";
import type { ServerRoomMessage } from "@/lib/chat/serverSync";
import { communityTokenDecimals, formatTokenAmount } from "@/lib/communities/format";
import type { GrindClaimVM } from "@/lib/grind/types";
import { isEvmMintParam } from "@/lib/launchpad/mintParam";
import { pinCapWord } from "@/lib/profile/pinCap";
import type { CommunityPage } from "../CommunityPage";
import type { CommunityProfileData } from "../CommunityProfile";
import type { TokenProfileTab } from "../TokenProfileTabs";

/** The reader, as the server knows them. */
export interface Me {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/** Of everything a page has of whoever reads it, what a phone is sent. */
export const meOf = (user: Me | null): Me | null => user && { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: user.avatarUrl };

/** A coin's community as its page has it, the desktop's own figures (../CommunityPage). */
export interface CommunityOf {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  gateMint: string;
  minHoldRaw: string;
  /** Who reads and joins has to hold the coin. */
  gated?: boolean;
  /** Its creator launched it with a chat. */
  chatEnabled?: boolean;
  /** Null for a coin from elsewhere: whoever is signed in is in its room, and nobody joins it. */
  memberCount: number | null;
  joined: boolean;
  /** `handle`: a short wallet where nobody on Sigma is known to be behind it, or empty. */
  creator: { handle: string; avatarUrl: string | null; isReal: boolean };
  /** The creator is live: in this room, or with the Demo switch on in a made-up one. */
  creatorLive?: boolean;
  creatorStreamId?: string | null;
  creatorStreamTitle?: string | null;
  creatorStreamHost?: { id: string; username: string; displayName: string | null; avatarUrl: string | null } | null;
  /** One of the Demo switch's own: the server has never heard of it. */
  demo?: boolean;
}

/** The airdrop a coin runs before its launch, while its window is open. */
export interface AirdropOf {
  tag: string;
  closesAt: string;
  /** The coin trades already. One of the Demo switch's own does not. */
  trades: boolean;
}

/** An airdrop the reader may have a part in. `curated`: its creator chose who has one. */
export type ClaimOf = GrindClaimVM & { curated: boolean };

/** What the phone's room is drawn from. */
export interface RoomOf extends CommunityOf {
  airdrop?: AirdropOf;
  claim?: ClaimOf;
  /** Its row is with the server. One from before there were communities has none until somebody
   *  opens it: then it is made once the room is on the screen (app/(app)/c/[mint]/open). */
  there: boolean;
  /** Development only: one of a practice run's own (samples.ts), which has its pages at /c/practice. */
  sample?: string;
}

/** The desktop page's own props, less what the phone has no use for: a board can be hundreds of
 *  rows long, and it has a page of its own here. */
export function roomOf(p: ComponentProps<typeof CommunityPage>, there: boolean): RoomOf {
  const { mint, name, ticker, imageUrl, gateMint, minHoldRaw, gated, chatEnabled, memberCount, joined, creator, creatorLive, creatorStreamId, creatorStreamTitle, creatorStreamHost, demo, preLaunch, allocationClaim } = p;
  const claim = preLaunch?.claim ? { ...preLaunch.claim, curated: false } : allocationClaim;
  const airdrop = preLaunch && { tag: preLaunch.tag, closesAt: preLaunch.closesAt, trades: preLaunch.trades === true };
  return { mint, name, ticker, imageUrl, gateMint, minHoldRaw, gated, chatEnabled, memberCount, joined, creator, creatorLive, creatorStreamId, creatorStreamTitle, creatorStreamHost, demo, airdrop, claim, there };
}

/* ── the room ── */

/** Where it is, and where its own page is. A coin from elsewhere has only the room, and so has one
 *  that does not trade yet. */
export const roomAt = (of: Pick<RoomOf, "mint" | "sample">): string => (of.sample === undefined ? `/c/${encodeURIComponent(of.mint)}` : "/c/practice");
export const profileAt = (of: Pick<RoomOf, "mint" | "sample" | "memberCount" | "airdrop">): string | null => (of.memberCount === null || of.airdrop?.trades === false ? null : `${roomAt(of)}/profile`);

/** As the chat's own keys have it (lib/rooms/roomKey). */
export const roomKeyOf = (mint: string): string => `c-${mint}`;

/** Its chart. A coin from elsewhere is kept under "chain:address", and is found by its address. */
export const chartOf = (mint: string): string => `/trade-view-v2/${encodeURIComponent(mint.slice(mint.indexOf(":") + 1))}`;

/** What has to be held: the same amount, and the same chain's decimals, as the server asks for. */
export function holdWords({ gateMint, minHoldRaw, ticker }: Pick<CommunityOf, "gateMint" | "minHoldRaw" | "ticker">): string {
  if (minHoldRaw === "0") return `Hold any $${ticker}`;
  const decimals = communityTokenDecimals(isEvmMintParam(gateMint) ? "robinhood" : "solana");
  return `Hold ${formatTokenAmount(minHoldRaw, decimals)} $${ticker} or more`;
}

/** Another one put the reader out of it while it was open: a notice that came after everything
 *  that had been read (`since`, as the server writes times). An older one is a thing of the past. */
export const putOut = (said: readonly ServerRoomMessage[], me: string, since: string): boolean =>
  said.some((m) => (m.kind === "kick" || m.kind === "ban") && m.target?.id === me && m.createdAt > since);

/* ── what the server refused ── */

/** Nothing came back, or it says what any route says. */
function anyRefusal(status: number | null): string | null {
  if (status === null) return LOST_WORDS;
  if (status === 401) return "You're signed out. Sign in first.";
  return status === 429 ? "Slow down a moment, then try again." : null;
}

/** Joining, and leaving. */
export function joinWords(status: number | null, error: unknown, ticker: string, joining: boolean): string {
  const any = anyRefusal(status);
  if (any) return any;
  if (error === "BANNED") return "You've been banned from this chat.";
  if (error === "GATE_NOT_MET") return `You don't hold enough $${ticker} to join.`;
  return joining ? "Couldn't join. Try again." : "Couldn't leave. Try again.";
}

/** What its creator wanted done with a message, or with whoever wrote it. */
export function doneWords(status: number | null, error: string, handle: string): string {
  const any = anyRefusal(error === "NO_ANSWER" ? null : status);
  if (any) return any;
  switch (error) {
    case "CANNOT_MODERATE_OWNER":
    case "CANNOT_MODERATE_SELF":
      return "That can't be done to the creator.";
    case "NOT_ADMIN":
      return "Only the creator can do that.";
    case "NOT_A_MEMBER":
      return `@${handle} isn't in this community any more.`;
    case "NOT_FOUND":
      return "That message isn't here any more.";
    default:
      return "That didn't work. Try again.";
  }
}

/* ── on the reader's profile ── */

/** What the one writer of it answered (app/api/me/communities). */
export interface PinAnswer {
  status: number | null;
  error?: unknown;
  /** The communities that are on it now. */
  pinned?: readonly string[];
  max?: number;
}

/** What to say of it, and whether it stands there now. Undefined: that is not known any better. */
export function pinSaid(said: PinAnswer, mint: string, ticker: string, wanted: boolean): { words: string; on?: boolean } {
  const on = said.pinned?.includes(mint);
  const any = anyRefusal(said.status);
  if (any) return { words: any, on };
  if (said.error === "CAP_REACHED") return { words: `You can pin up to ${pinCapWord(said.max ?? 0)} communities. Unpin one from your profile first.`, on };
  if (said.error === "NOT_A_MEMBER") return { words: "Join the community first.", on };
  if (said.status === 200 && on === wanted) return { words: on ? `$${ticker} pinned to your profile` : `$${ticker} removed from your profile`, on };
  return { words: "Couldn't change your profile. Try again.", on };
}

/* ── its own page ── */

/** What it is drawn from: the desktop's own figures (../CommunityProfile). */
export interface CoinOf extends CommunityProfileData {
  /** The server has no such launch: one of the Demo switch's own, or a practice run's. */
  made?: "demo" | "practice";
}

/** The founder's five, in their order (../TokenProfileTabs). */
export const COIN_TABS: readonly { id: TokenProfileTab; label: string }[] = [
  { id: "posts", label: "Posts" },
  { id: "holders", label: "Holders" },
  { id: "thesis", label: "Thesis" },
  { id: "devwallet", label: "Dev wallet" },
  { id: "swaps", label: "Swaps" },
];

/** The one a link asks for. */
export const coinTab = (asked: string | null): TokenProfileTab => COIN_TABS.find((t) => t.id === asked)?.id ?? "posts";

/** What it stands at: as it is read while the page is open, and until then as the page came. A
 *  coin nobody has traded has no market cap, and no move either. */
export function standsAt(coin: Pick<CoinOf, "marketCapUsd" | "change24hPct">, live: LinkedToken | null): { capUsd: number | null; priceUsd: number | null; movePct: number | null } {
  const capUsd = live ? live.marketCapUsd : coin.marketCapUsd || null;
  return { capUsd, priceUsd: live?.launch.priceUsd || null, movePct: capUsd === null ? null : live ? live.launch.change24h : coin.change24hPct };
}

export interface CoinCount {
  name: string;
  value: string;
  /** A move: it is drawn with its triangle. */
  move?: number;
}

/** The figures under its name. One that nobody has is not among them; no holders at all is what
 *  a launch says whose holders are counted nowhere. */
export function countsOf(at: { capUsd: number | null; movePct: number | null }, members: number | null, holders: number | null): CoinCount[] {
  const counts: CoinCount[] = [];
  if (at.capUsd !== null) counts.push({ name: "MC", value: usdCompact(at.capUsd) });
  if (at.movePct !== null) counts.push({ name: "24h", value: pctAbs(at.movePct), move: at.movePct });
  if (members !== null) counts.push({ name: members === 1 ? "Member" : "Members", value: countCompact(members) });
  if (holders) counts.push({ name: holders === 1 ? "Holder" : "Holders", value: countCompact(holders) });
  return counts;
}

/** Who made it: an account, a name without one, a wallet, or nobody that is known. */
export function creatorWords({ handle, isReal }: CoinOf["creator"]): string {
  if (!handle) return "Creator unknown";
  return isReal || !handle.includes("…") ? `@${handle}` : handle;
}

/** Where a link of it leads. Its creator wrote it: what is no web address is no link. */
export function webLink(raw: string | undefined): string | null {
  const to = raw?.trim() ?? "";
  return /^https?:\/\/\S+$/i.test(to) ? to : null;
}

/** A wallet, as far as its row has room for it. */
export const shortWallet = (address: string): string => (address.length <= 13 ? address : `${address.slice(0, 6)}…${address.slice(-6)}`);
