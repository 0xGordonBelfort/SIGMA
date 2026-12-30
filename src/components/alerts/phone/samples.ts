// A trader's alerts with the viewer's Demo switch on: coins that really moved today, and what the
// sample people really have on their own profiles (leaderboard/phone/samples). Orders, trades and
// thesis markets do not reach the bell by themselves yet.
//
// Loaded only when it is needed (AlertList).

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { signedUsd } from "@/components/profile/phone/worthMath";
import { isPerp, type Held } from "@/components/profile/phone/book";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import type { PositionRow } from "@/components/leaderboard/phone/board";
import type { BoardSamples } from "@/components/leaderboard/phone/samples";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { AlertRow } from "./alerts";

const MIN = 60_000;

const heldOf = (t: BoardToken): Held => ({ assetClass: "MEME", name: t.name, ticker: t.symbol, imageUrl: t.imageUrl, chain: t.chain as DexChain, marketMint: t.tokenAddress });

/** The two that rose the most today and the one that fell the most, of those with a real market. */
function movers(board: readonly BoardToken[]): BoardToken[] {
  const real = board.filter((t) => !t.sample && t.imageUrl && (t.marketCapUsd ?? 0) >= 2_000_000 && (t.volume24hUsd ?? 0) >= 100_000 && t.change24hPct !== null && Math.abs(t.change24hPct) >= 3 && Math.abs(t.change24hPct) < 400);
  const seen = new Set<string>();
  const once = real.filter((t) => !seen.has(t.symbol) && seen.add(t.symbol));
  const sorted = [...once].sort((a, b) => (b.change24hPct as number) - (a.change24hPct as number));
  const up = sorted.filter((t) => (t.change24hPct as number) > 0).slice(0, 2);
  const down = sorted.filter((t) => (t.change24hPct as number) < 0).slice(-1);
  return [...up, ...down];
}

const base = { mark: null, says: "", under: null, figure: null, who: null, on: null } as const;
const face = (p: PositionRow) => ({ id: p.who.id, username: p.who.username, name: p.who.displayName?.trim() || `@${p.who.username}`, avatarUrl: p.who.avatarUrl });
const sideOf = (p: PositionRow) => (p.position.perp ? `${p.position.perp.leverage ? `${p.position.perp.leverage}x ` : ""}${p.position.perp.side}` : "");

export function alertSamples(me: string, made: BoardSamples, board: readonly BoardToken[], now: number): AlertRow[] {
  const rows: AlertRow[] = [];
  const put = (min: number, row: Omit<AlertRow, "id" | "at" | "unread">) => rows.push({ ...row, id: `trader:${rows.length}`, at: now - min * MIN, unread: min < 90 });

  movers(board).forEach((t, i) => {
    const pct = t.change24hPct as number;
    const on = heldOf(t);
    put([1, 33, 170][i] ?? 300, {
      ...base,
      kind: "prices",
      lead: t.symbol,
      says: `is ${pct > 0 ? "up" : "down"} ${Math.abs(pct).toFixed(2)}% today`,
      under: `${usdCompact(t.marketCapUsd as number)} MC`,
      on,
      way: { to: "chart", on },
    });
  });

  // The reader's own: one that filled, and how two of them ended.
  const mine = made.positions.filter((p) => p.who.username === me);
  const filled = mine.find((p) => p.open && !isPerp(p.position) && p.entry && p.spentUsd);
  if (filled)
    put(2, {
      ...base,
      kind: "orders",
      lead: "Limit order filled",
      under: `${usdCompact(filled.spentUsd as number)} of ${filled.position.on.ticker} at ${filled.entry}`,
      on: filled.position.on,
      way: { to: "position", username: me, position: filled.position, open: true },
    });
  const ended = mine.filter((p) => !p.open && p.position.gainUsd !== null);
  const won = ended.find((p) => (p.position.gainUsd as number) > 1);
  const lost = ended.find((p) => (p.position.gainUsd as number) < -1);
  for (const [p, lead, min] of [
    [won, "Take profit hit", 12],
    [lost, "Stop loss hit", 260],
  ] as const) {
    if (!p) continue;
    const gain = p.position.gainUsd as number;
    put(min, {
      ...base,
      kind: "orders",
      lead,
      under: `Closed ${p.position.on.ticker}${isPerp(p.position) ? ` ${sideOf(p)}` : ""}`,
      figure: { words: signedUsd(gain), tone: gain > 0 ? "up" : "down" },
      on: p.position.on,
      way: { to: "position", username: me, position: p.position, open: false },
    });
  }

  // Three people, each with their largest.
  const theirs = made.positions.filter((p) => p.who.username !== me && p.open && (p.position.valueUsd ?? 0) > 0);
  const largest: PositionRow[] = [];
  for (const p of [...theirs].sort((a, b) => (b.position.valueUsd ?? 0) - (a.position.valueUsd ?? 0))) {
    if (largest.length === 4) break;
    if (!largest.some((q) => q.who.username === p.who.username || q.position.on.ticker === p.position.on.ticker)) largest.push(p);
  }
  largest.forEach((p, i) => {
    const worth = usdCompact(p.spentUsd ?? (p.position.valueUsd as number));
    put([5, 47, 200, 420][i], {
      ...base,
      kind: "tokens",
      who: face(p),
      mark: "coin",
      lead: face(p).name,
      says: isPerp(p.position) ? `opened a ${worth} ${p.position.on.ticker} ${p.position.perp?.side ?? ""}`.trim() : `bought ${worth} of ${p.position.on.ticker}`,
      under: p.entry ? `at ${p.entry}` : null,
      way: { to: "position", username: p.who.username, position: p.position, open: true },
    });
  });

  // What they did with the reader's theses.
  const about = mine.filter((p) => p.open && !isPerp(p.position))[1]?.position.on ?? filled?.position.on ?? null;
  const [one, two] = largest.slice(2).concat(largest);
  if (about && one && two) {
    put(8, { ...base, kind: "thesis", who: face(one), mark: "thesis", lead: face(one).name, says: `opened a market on your ${about.ticker} thesis`, under: "Seeded with $250", way: { to: "chart", on: about } });
    put(64, { ...base, kind: "thesis", who: face(two), mark: "thesis", lead: face(two).name, says: `took Yes on your ${about.ticker} market`, figure: { words: "$120", tone: "up" }, way: { to: "chart", on: about } });
  }
  return rows;
}
