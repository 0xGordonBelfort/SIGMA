// The phone's alerts as data: which pill each one stands under, what it says and where it leads.
// Pure: no React, no fetch, and the clock is handed in. alerts.check.ts runs it.
//
// Founder, 2026-12-30: "it needs a Direct Messages and My Frats tab inside there. Notifications
// for traders. Tokens followers, price movements, limit orders, thesis/ thesis markets. Posts and
// comments Etc."

import type { Held, Position } from "@/components/profile/phone/book";
import { usdCompact, usdPrice } from "@/components/token/phone/phoneTokenMath";
import type { NotificationRowData } from "@/lib/demoNotifications";
import { orderNoticeAt, orderNoticeHref, orderNoticeParts } from "@/lib/orders/notice";
import { companyFor, stockTokenFor } from "@/lib/stocks/spotEquities";

/** The page's three tabs. */
export type BellTab = "alerts" | "messages" | "frats";
export const BELL_TABS: readonly (readonly [key: BellTab, label: string])[] = [
  ["alerts", "Alerts"],
  ["messages", "Direct Messages"],
  ["frats", "My Frats"],
];
/** What `?tab=` opens on. */
export const bellTabOf = (asked: string | null): BellTab => BELL_TABS.find(([key]) => key === asked)?.[0] ?? "alerts";

export type AlertKind = "tokens" | "prices" | "orders" | "thesis" | "followers" | "posts";
export const ALERT_PILLS: readonly [readonly [key: "all" | AlertKind, label: string], ...(readonly [key: "all" | AlertKind, label: string])[]] = [
  ["all", "All"],
  ["tokens", "Tokens"],
  ["prices", "Prices"],
  ["orders", "Orders"],
  ["thesis", "Thesis"],
  ["followers", "Followers"],
  ["posts", "Posts"],
];

/** The small mark at the corner of somebody's picture. */
export type AlertMark = "heart" | "reply" | "repost" | "quote" | "share" | "mention" | "post" | "live" | "follow" | "call" | "coin" | "gem" | "thesis" | "bell";

export type AlertWay =
  | { to: "page"; href: string }
  | { to: "chart"; on: Held }
  | { to: "position"; username: string; position: Position; open: boolean }
  /** The homepage's own lists: its tokens, its theses. */
  | { to: "home"; list: "dex" | "thesis" };

export interface AlertRow {
  id: string;
  /** Null: under All alone. */
  kind: AlertKind | null;
  at: number;
  unread: boolean;
  /** Whose picture it has. Null: what it is about has the place (`on`), or Sigma. */
  who: { id: string; username: string; name: string; avatarUrl: string | null } | null;
  on: Held | null;
  mark: AlertMark | null;
  /** The line: the first words stand out. */
  lead: string;
  says: string;
  under: string | null;
  figure: { words: string; tone: "up" | "down" | "flat" } | null;
  /** Somebody new, who can be followed back from the row. */
  newcomer?: boolean;
  way: AlertWay;
}

const page = (href: string): AlertWay => ({ to: "page", href });
const quoted = (words: string | null | undefined): string | null => (words ? `\u201c${words.replace(/\s+/g, " ").trim()}\u201d` : null);
const FOR_YOU = "/feed?tab=foryou";

/** "went above $700M MC", from an alert the reader set. */
function crossed(a: NonNullable<NotificationRowData["alert"]>): { says: string; under: string | null } {
  const over = a.direction === "ABOVE";
  const at = Number(a.threshold);
  const now = a.triggeredValue === null ? NaN : Number(a.triggeredValue);
  const say = (n: number) => (a.metric === "CHANGE_24H" ? `${n < 0 ? "\u2212" : "+"}${Math.abs(n).toFixed(2)}%` : a.metric === "PRICE" ? usdPrice(n) : `${usdCompact(n)} MC`);
  const line = Number.isFinite(at) ? say(at) : null;
  return {
    says: line === null ? "moved past the price you set" : a.metric === "CHANGE_24H" ? `is ${over ? "over" : "under"} ${line} in 24 hours` : `went ${over ? "above" : "below"} ${line}`,
    under: Number.isFinite(now) ? `Now ${say(now)}` : null,
  };
}

/** One of the bell's rows, as the phone says it. Null: it has no place here. A message stands
 *  under Direct Messages, and a kind nobody has words for is left out. */
export function alertOf(n: NotificationRowData, me: string): AlertRow | null {
  const { actor, post, stream, callout, alert, meta } = n;
  const own = actor.id === me;
  const row = (over: Partial<AlertRow> & Pick<AlertRow, "kind" | "mark" | "says" | "way">): AlertRow => ({
    id: n.id,
    at: Date.parse(n.createdAt),
    unread: !n.read,
    who: own || actor.id === "sigma-system" ? null : { id: actor.id, username: actor.username, name: actor.displayName?.trim() || `@${actor.username}`, avatarUrl: actor.avatarUrl },
    on: null,
    lead: actor.displayName?.trim() || `@${actor.username}`,
    under: null,
    figure: null,
    ...over,
  });
  // A sample's own way leads to a list: the phone's lists are the homepage's.
  const toPost = page(n.hrefOverride ? FOR_YOU : post ? `/posts/${post.id}` : FOR_YOU);
  const toRoom = page(n.hrefOverride || !stream ? "/feed?tab=live" : `/streams/${stream.id}`);
  switch (n.type) {
    case "LIKE":
      return row({ kind: "posts", mark: "heart", says: "liked your post", under: quoted(post?.body), way: toPost });
    case "REPLY":
      return row({ kind: "posts", mark: "reply", says: "replied to you", under: quoted(post?.body), way: toPost });
    case "REPOST":
      return row({ kind: "posts", mark: "repost", says: "reposted you", under: quoted(post?.body), way: toPost });
    case "QUOTE":
      return row({ kind: "posts", mark: "quote", says: "quoted your post", under: quoted(post?.body), way: toPost });
    case "SHARE":
      return row({ kind: "posts", mark: "share", says: "shared your post", under: quoted(post?.body), way: toPost });
    case "MENTION":
      return row({ kind: "posts", mark: "mention", says: "mentioned you", under: quoted(post?.body), way: toPost });
    case "REMINDER_POST":
      return row({ kind: "posts", mark: "post", says: "just posted", under: quoted(post?.body), way: toPost });
    case "NEW_FOLLOWER":
      return row({ kind: "followers", mark: "follow", says: "started following you", newcomer: true, way: page(`/profile/${actor.username}`) });
    case "FOLLOW_REQUEST":
      return row({ kind: "followers", mark: "follow", says: "asked to follow you", way: page(`/profile/${actor.username}`) });
    case "FOLLOW_LIVE":
      return row({ kind: null, mark: "live", says: "is live", under: stream?.title ?? null, way: toRoom });
    case "SUPER_CHAT":
      return row({ kind: null, mark: "gem", says: "sent you a super chat", under: stream?.title ?? null, figure: meta?.amountUsd ? { words: usdCompact(meta.amountUsd), tone: "up" } : null, way: toRoom });
    case "CALLOUT":
      return row({ kind: callout?.subjectKind === "MARKET" ? "thesis" : "tokens", mark: "call", says: callout?.subjectName ? `called ${callout.subjectName}` : "made a call", way: { to: "home", list: callout?.subjectKind === "MARKET" ? "thesis" : "dex" } });
    case "TOKEN_BUY":
      return row({
        kind: "tokens",
        mark: "coin",
        says: meta?.tokenTicker ? `bought your $${meta.tokenTicker}` : "bought your token",
        figure: meta?.tokenAmount ? { words: `+${meta.tokenAmount}`, tone: "up" } : null,
        way: meta?.tokenMint ? page(`/trade-view-v2/${encodeURIComponent(meta.tokenMint)}`) : { to: "home", list: "dex" },
      });
    case "MARKET_RESOLVED":
      return row({ kind: "thesis", mark: "thesis", lead: "Your market is settled", says: "", under: callout?.subjectName ?? null, figure: meta?.outcome ? { words: meta.outcome.toUpperCase() === "YES" ? "Yes" : meta.outcome.toUpperCase() === "NO" ? "No" : meta.outcome, tone: meta.outcome.toUpperCase() === "NO" ? "down" : "up" } : null, way: { to: "home", list: "thesis" } });
    case "POINTS_EARNED":
      return row({ kind: null, mark: "gem", lead: "You earned diamond pts", says: "", under: callout?.subjectName ?? null, figure: meta?.pointsAmount ? { words: `+${meta.pointsAmount.toLocaleString("en-US")}`, tone: "up" } : null, way: page("/leaderboard") });
    case "PRICE_ALERT": {
      if (!alert) return null;
      return row({
        kind: "prices",
        mark: null,
        lead: alert.subjectLabel,
        ...crossed(alert),
        on: { assetClass: "MEME", name: alert.subjectLabel, ticker: alert.subjectLabel, imageUrl: null, chain: null, marketMint: alert.subjectId },
        way: page(`/trade-view-v2/${encodeURIComponent(alert.subjectId)}`),
      });
    }
    // One of the reader's own orders (src/lib/orders): that it filled, or what became of it.
    case "SPOT_ORDER": {
      if (!n.order) return null;
      const { chain, address, label } = n.order;
      const stock = stockTokenFor(chain, address);
      const on: Held = stock
        ? { assetClass: "STOCK", name: stock.name, ticker: label, imageUrl: companyFor(chain, address)?.logo ?? null, chain: null, marketMint: `${chain}:${address}` }
        : { assetClass: "MEME", name: label, ticker: label, imageUrl: null, chain: null, marketMint: address };
      // (A stock has no page of its own: its chart opens.)
      return row({ kind: "orders", mark: null, at: orderNoticeAt(n.order, Date.parse(n.createdAt)), ...orderNoticeParts(n.order), on, way: stock ? { to: "chart", on } : page(orderNoticeHref(n.order)) });
    }
    // Whose plan it is follows from who it is from (NotificationRow.tsx): the reader's own is
    // Sigma's, anybody else's is that creator's.
    case "SUBSCRIPTION_RENEWAL_DUE":
      return own
        ? row({ kind: null, mark: "bell", lead: "Your badge renews tomorrow", says: "", way: page("/renew") })
        : row({ kind: null, mark: "bell", lead: `Your subscription to ${actor.displayName?.trim() || `@${actor.username}`}`, says: "renews tomorrow", way: page(`/profile/${actor.username}`) });
    case "SUBSCRIPTION_PAYMENT_FAILED":
      return row({ kind: null, mark: "bell", lead: "Your badge wasn\u2019t renewed", says: "", under: "Pay within 24 hours to keep it", way: page("/renew?kind=matrix") });
    case "ORG_SUBSCRIPTION_LAPSED":
      return row({ kind: null, mark: "bell", lead: "Your organization\u2019s plan has ended", says: "", way: page("/renew") });
    default:
      return null;
  }
}

/** Newest first, under one pill. */
export function underPill(rows: readonly AlertRow[], pill: "all" | AlertKind): AlertRow[] {
  return rows.filter((r) => pill === "all" || r.kind === pill).sort((a, b) => b.at - a.at);
}

const HOUR = 3_600_000;

export type AlertDay = "Today" | "This week" | "Earlier";

export function byDay(rows: readonly AlertRow[], now: number): { day: AlertDay; rows: AlertRow[] }[] {
  const dayOf = (at: number): AlertDay => (now - at < 24 * HOUR ? "Today" : now - at < 7 * 24 * HOUR ? "This week" : "Earlier");
  return (["Today", "This week", "Earlier"] as const).map((day) => ({ day, rows: rows.filter((r) => dayOf(r.at) === day) })).filter((g) => g.rows.length > 0);
}

/** "now", "3m", "5h", "2d", "Dec 4". */
export function ago(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
  if (min < 30 * 24 * 60) return `${Math.floor(min / (24 * 60))}d`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
