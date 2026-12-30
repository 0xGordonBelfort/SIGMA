// npx tsx --tsconfig tsconfig.json src/components/alerts/phone/alerts.check.ts

import type { NotificationRowData } from "@/lib/demoNotifications";
import { ago, alertOf, bellTabOf, byDay, underPill, type AlertRow } from "./alerts";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said ?? "");
  }
};

const NOW = Date.parse("2026-12-30T12:00:00Z");
const ME = "me";
const note = (over: Partial<NotificationRowData>): NotificationRowData => ({
  id: "n1",
  type: "LIKE",
  read: false,
  createdAt: new Date(NOW - 180_000).toISOString(),
  actor: { id: "a", username: "kira", displayName: "Kira", avatarUrl: null },
  post: null,
  stream: null,
  callout: null,
  ...over,
});
const of = (over: Partial<NotificationRowData>) => alertOf(note(over), ME) as AlertRow;
const post = { id: "p1", body: "one\n two", parentPostId: null };
const words = (r: AlertRow) => `${r.lead} ${r.says}`.trim();

// ── posts ──
for (const [type, says] of [
  ["LIKE", "Kira liked your post"],
  ["REPLY", "Kira replied to you"],
  ["REPOST", "Kira reposted you"],
  ["QUOTE", "Kira quoted your post"],
  ["MENTION", "Kira mentioned you"],
  ["REMINDER_POST", "Kira just posted"],
]) {
  const r = of({ type, post });
  check(`${type}: words, pill, way`, words(r) === says && r.kind === "posts" && r.way.to === "page" && r.way.href === "/posts/p1" && r.under === "\u201cone two\u201d", r);
}
check("a post nobody may read has no words of it", of({ post: { ...post, body: null } }).under === null);
check("a sample's post leads to the timeline", (of({ post, hrefOverride: "/feed" }).way as { href: string }).href === "/feed?tab=foryou");

// ── people ──
check("a follower can be followed back, and leads to them", of({ type: "NEW_FOLLOWER" }).newcomer === true && (of({ type: "NEW_FOLLOWER" }).way as { href: string }).href === "/profile/kira" && of({ type: "NEW_FOLLOWER" }).kind === "followers");
check("a request says what it is", words(of({ type: "FOLLOW_REQUEST" })) === "Kira asked to follow you");
check("no name: the handle", of({ actor: { id: "a", username: "kira", displayName: " ", avatarUrl: null } }).lead === "@kira");
check("a room leads to the room", (of({ type: "FOLLOW_LIVE", stream: { id: "s1", title: "Late", status: "LIVE", scheduledFor: null } }).way as { href: string }).href === "/streams/s1");

// ── prices ──
const alert = { subjectId: "MINT", subjectLabel: "GOAT", metric: "MARKET_CAP", direction: "ABOVE", threshold: "700000000", triggeredValue: "740000000" };
const priced = (over: Partial<typeof alert> | { triggeredValue: null }) => of({ type: "PRICE_ALERT", actor: { id: ME, username: "max", displayName: null, avatarUrl: null }, alert: { ...alert, ...over } });
check("a cap crossed", words(priced({})) === "GOAT went above $700M MC" && priced({}).under === "Now $740M MC", priced({}));
check("a price crossed downwards", words(priced({ metric: "PRICE", direction: "BELOW", threshold: "0.5", triggeredValue: "0.49" })) === "GOAT went below $0.5", priced({ metric: "PRICE", direction: "BELOW", threshold: "0.5" }));
check("a day's move", words(priced({ metric: "CHANGE_24H", threshold: "-10", direction: "BELOW" })) === "GOAT is under \u221210.00% in 24 hours", priced({ metric: "CHANGE_24H", threshold: "-10", direction: "BELOW" }));
check("nothing measured, nothing said", priced({ triggeredValue: null }).under === null && priced({ threshold: "x" }).says === "moved past the price you set");
check("a price has the coin's picture, nobody's face", priced({}).who === null && priced({}).on?.marketMint === "MINT" && priced({}).kind === "prices");
check("an alert that is gone has no row", alertOf(note({ type: "PRICE_ALERT", alert: null }), ME) === null);

// ── money, markets, plans ──
check("their purchase of the reader's coin leads to the coin", (of({ type: "TOKEN_BUY", meta: { tokenTicker: "FWOG", tokenAmount: "1.2M", tokenMint: "M/1" } }).way as { href: string }).href === "/trade-view-v2/M%2F1");
check("a market that said No", of({ type: "MARKET_RESOLVED", meta: { outcome: "NO" } }).figure?.words === "No" && of({ type: "MARKET_RESOLVED", meta: { outcome: "NO" } }).figure?.tone === "down");
check("the reader's own badge", words(of({ type: "SUBSCRIPTION_RENEWAL_DUE", actor: { id: ME, username: "max", displayName: "Max", avatarUrl: null } })) === "Your badge renews tomorrow");
check("somebody else's subscription", words(of({ type: "SUBSCRIPTION_RENEWAL_DUE" })) === "Your subscription to Kira renews tomorrow");
check("a message stands under Direct Messages", alertOf(note({ type: "MESSAGE" }), ME) === null);
check("a kind without words is left out", alertOf(note({ type: "SOMETHING_NEW" }), ME) === null);

// ── the list ──
const at = (id: string, min: number, kind: AlertRow["kind"]) => ({ ...of({}), id, at: NOW - min * 60_000, kind });
const list = [at("a", 60 * 30, "posts"), at("b", 1, "prices"), at("c", 60 * 24 * 9, null)];
check("newest first", underPill(list, "all").map((r) => r.id).join("") === "bac");
check("one pill, its own", underPill(list, "prices").map((r) => r.id).join("") === "b");
check("by day, none empty", byDay(underPill(list, "all"), NOW).map((g) => `${g.day}:${g.rows.length}`).join() === "Today:1,This week:1,Earlier:1" && byDay([list[1]], NOW).length === 1);
check("ages", [ago(NOW + 5000, NOW), ago(NOW - 59_000, NOW), ago(NOW - 180_000, NOW), ago(NOW - 5 * 3_600_000, NOW), ago(NOW - 49 * 3_600_000, NOW)].join() === "now,now,3m,5h,2d", ago(NOW - 49 * 3_600_000, NOW));
check("the tab in the address", bellTabOf("frats") === "frats" && bellTabOf("messages") === "messages" && bellTabOf("x") === "alerts" && bellTabOf(null) === "alerts");

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
