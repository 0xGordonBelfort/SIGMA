"use client";

// The phone homepage's third tab: the thesis markets, on every token.
//
// Founder, 2026-12-25: "the first eyeline will go filter button, Tokens, perps,
// Thesis. Second line will now be a star and then continue on with trending
// etc". The look is the one the founder keeps pointing at: "We like the morphs
// predictions markets look and the new fomo look we have established".
//
// ONE MARKET, ONE BLOCK
//   the token's picture and the question, whose words say what it is decided
//   on ("Users have to see the target market cap so they understand when the
//   market concludes"); one written without it has its target under it, in the
//   place of the author's name
//   who posted the thesis, a perp's leverage, what has traded, by how many, and
//   the time left
//   Yes and No, each with a line as long as its percent and what a dollar on it
//   comes back as, the fee paid
// A tap opens the market's own page (token/phone/MarketPage); back is this list.
//
// The lists are GET /api/theses/markets, and the star is the reader's own, set
// on a market's page. With the Demo switch on, samples stand in while no market
// is open.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartColumn, Clock3, Loader2, RotateCw, Star, Users } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { useThesisCompose } from "@/components/thesis/ThesisComposeContext";
import { foundLaunch, foundThesis, marketToken, tokenId } from "@/components/token/phone/linkable";
import { SIDE_COLOUR } from "@/components/token/phone/OddsWheel";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { useSampleStars } from "@/components/token/phone/sampleStars";
import { countShort, payout, saysFigure, sidePct, timeLeft, yesPrice } from "@/components/token/phone/tabMath";
import { targetCapText, targetUsdText } from "@/components/token/phone/targetPick";
import x from "@/components/token/phone/tokenTabs.module.css";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { usePerpUniverse } from "@/features/perps/hooks";
import { usePerpPage } from "@/features/perps/phone/usePerpPage";
import { lastBoard } from "@/lib/terminal/useTerminalColumns";
import type { MarketList } from "@/lib/thesis/market";
import { thesisFigures, type TokenThesesAnswer, type TokenThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { PanelEmpty } from "../creators/panels/PanelShared";
import { useWorkspaceTokens, type BoardToken } from "../creators/useWorkspaceTokens";
import s from "./home.module.css";
import { HomeRow, rowLabelId, useHomeRow } from "./HomeRow";
import { boardTokenFor } from "./LaunchRows";
import b from "./thesisBoard.module.css";

/** "Call it Top Gainers instead of highest volume" (the founder, the same day):
 *  the list is the one by volume. */
const LISTS = [
  ["trending", "Trending"],
  ["newest", "Newest"],
  ["volume", "Top Gainers"],
  ["following", "Following"],
  ["ending", "Ending Soon"],
] as const satisfies readonly (readonly [MarketList, string])[];
/** Read again this often while the list is open. */
const EVERY_MS = 30_000;

type Compare = (a: TokenThesis, z: TokenThesis) => number;
const byVolume: Compare = (a, z) => (z.market?.volumeUsd ?? 0) - (a.market?.volumeUsd ?? 0);
const byDate: Compare = (a, z) => z.at - a.at;
/** Each list's own order, as near as the rows can tell it: what the server goes
 *  by is in lib/thesis/openMarkets. */
const ORDER: Record<MarketList, Compare> = {
  trending: byVolume,
  newest: byDate,
  volume: byVolume,
  following: byDate,
  ending: (a, z) => (a.market?.closesAt ?? 0) - (z.market?.closesAt ?? 0),
  saved: byVolume,
};

/** These markets as another list has them. */
const listed = (all: readonly TokenThesis[], list: MarketList): TokenThesis[] =>
  (list === "following" ? all.filter((t) => t.followed) : [...all]).sort(ORDER[list]);

/** What a market is decided on, where its question does not say. A meme's is a
 *  market cap: today's two figures, or the two it was posted at, say how a
 *  price becomes one. */
function unsaidTarget(t: TokenThesis, row: BoardToken | undefined): string | null {
  const known = (row?.priceUsd ?? 0) > 0 && (row?.marketCapUsd ?? 0) > 0;
  const { target, unit } = thesisFigures(t, known ? (row?.priceUsd ?? null) : t.entryUsd, known ? (row?.marketCapUsd ?? null) : t.entryCapUsd);
  if (target === null || saysFigure(t.market?.question ?? "", target)) return null;
  const text = unit === "cap" ? targetCapText(target) : targetUsdText(target);
  return t.market?.question.includes(text) ? null : text;
}

function MarketBlock({ t, target, now, onOpen }: { t: TokenThesis; target: string | null; now: number; onOpen: (t: TokenThesis) => void }) {
  const m = t.market;
  if (!m) return null;
  const yes = yesPrice(m) ?? 0.5;
  return (
    <button type="button" className={b.market} onClick={() => onOpen(t)}>
      <span className={b.head}>
        <ThesisAssetArt name={t.name} ticker={t.ticker} imageUrl={t.imageUrl} chain={t.chain} assetClass={t.assetClass} size={42.5} plate={17} radius={12} />
        <span className={b.words}>
          <span className={b.ask}>{m.question}</span>
          <span className={cn(b.meta, "tabular-nums")}>
            <span className={b.who}>
              <Avatar src={t.author.avatarUrl} alt={t.author.handle} size={16} />
              <span>{target ? `Target ${target}` : `@${t.author.handle}`}</span>
            </span>
            {t.assetClass === "PERP" && t.leverage ? (
              <span className={b.lev} style={{ color: t.stance === "SHORT" ? "#fb7185" : "#4ade80" }}>
                x{t.leverage} {t.stance}
              </span>
            ) : null}
            <span>
              <ChartColumn strokeWidth={2.2} aria-label="Volume" />
              {usdCompact(m.volumeUsd, 1)}
            </span>
            <span>
              <Users strokeWidth={2.2} aria-label="Traders" />
              {countShort(m.traders)}
            </span>
            <span>
              <Clock3 strokeWidth={2.2} aria-label="Time left" />
              {timeLeft(m.closesAt, now)}
            </span>
          </span>
        </span>
      </span>
      <span className={b.sides}>
        {(["Yes", "No"] as const).map((side) => {
          const pct = sidePct(m, side) ?? 50;
          return (
            <span key={side} className={b.side}>
              <span className={b.sideName}>
                {side}
                <span className={b.track} aria-hidden="true">
                  <i style={{ width: `${pct}%`, background: SIDE_COLOUR[side] }} />
                </span>
              </span>
              <span className={cn(b.times, "tabular-nums")}>{(payout(1, side === "Yes" ? yes : 1 - yes) ?? 0).toFixed(2)}x</span>
              <span className={cn(b.pill, "tabular-nums", side === "Yes" ? x.chipYes : x.chipNo)}>{pct}%</span>
            </span>
          );
        })}
      </span>
    </button>
  );
}

/** The market a shared link names (/launchpad?tab=thesis&market=…), taken once:
 *  a reload then opens on the list. */
function takeLinkedMarket(): string | null {
  const url = new URL(window.location.href);
  const ref = url.searchParams.get("market");
  if (ref === null) return null;
  url.searchParams.delete("market");
  // null, never history.state: the router adds its own state to it.
  window.history.replaceState(null, "", url);
  return ref;
}

/** `linked`: on the page shared links lead to, which open on a market's page. */
export function ThesisBoard({ listId = "thesis-list", linked = false }: { listId?: string; linked?: boolean }) {
  const row = useHomeRow("sigma:home:thesis", LISTS);
  const list: MarketList = row.starred ? "saved" : row.pill;
  const demo = useDemoMode();
  const compose = useThesisCompose();
  const feed = useWorkspaceTokens();
  const { every: board } = feed;
  const settled = feed.loaded || feed.failed;
  const { markets: perps, state: perpsState } = usePerpUniverse();
  const read = useRead<TokenThesesAnswer>(`/api/theses/markets?list=${list}`, EVERY_MS);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // The pills are one set of markets in several orders, so one just tapped shows
  // what is here already, in its own order, until its answer is in. Which are
  // starred the rows do not say, and a list that comes to nothing waits.
  const answer = read.data?.theses;
  const [last, setLast] = useState<readonly TokenThesis[]>();
  useEffect(() => {
    if (answer && list !== "saved" && list !== "following") setLast(answer);
  }, [answer, list]);
  const real = useMemo(() => {
    if (answer || !last?.length) return answer ?? last;
    const rows = list === "saved" ? [] : listed(last, list);
    return rows.length > 0 ? rows : undefined;
  }, [answer, last, list]);
  const wanting = demo && real?.length === 0 && board.length > 0 && (perps.length > 0 || perpsState === "error");
  const [samples, setSamples] = useState<readonly TokenThesis[] | null>(null);
  useEffect(() => {
    if (!wanting || samples) return;
    let live = true;
    void import("./thesisSamples").then((m) => live && setSamples(m.sampleMarkets(board, perps)));
    return () => void (live = false);
  }, [wanting, samples, board, perps]);
  const stars = useSampleStars();
  const rows = useMemo(() => {
    if (!demo || real === undefined || real.length > 0) return real;
    if (samples === null) return board.length > 0 || !settled ? undefined : real;
    // They are made in Trending's order.
    return list === "trending" ? samples : listed(list === "saved" ? [...stars.values()] : samples, list);
  }, [demo, real, samples, stars, list, board.length, settled]);

  const tokens = useMemo(() => new Map(board.map((r) => [tokenId({ chain: r.chain, address: r.tokenAddress }), r])), [board]);
  const rowOf = (t: TokenThesis) => {
    const on = marketToken(t);
    return on ? tokens.get(tokenId(on)) : undefined;
  };

  const { openTokenSemi, portal: tokenPage } = useOpenTokenSemi();
  const { openPerp, portal: perpPage } = usePerpPage(perps);
  const open = useCallback(
    (t: TokenThesis) => {
      if (t.assetClass === "PERP") {
        openPerp((t.marketMint ?? "").replace(/^perp:/, ""), { kind: "page", thesis: t });
        return;
      }
      const columns = lastBoard("trending", demo);
      const launches = columns ? [...columns.graduated, ...columns.mid, ...columns.new].map((e) => foundLaunch(boardTokenFor(e), e.launch)) : [];
      const found = foundThesis(t, launches, board);
      if (!found) return;
      const { launch, opts } = found.open();
      openTokenSemi(launch, { ...opts, open: { kind: "page", thesis: t } });
    },
    [board, demo, openPerp, openTokenSemi]
  );
  // Back from a market: it may have been bought in, or starred.
  const away = tokenPage !== null || perpPage !== null;
  const wasAway = useRef(false);
  const { reload } = read;
  useEffect(() => {
    if (wasAway.current && !away) reload();
    wasAway.current = away;
  }, [away, reload]);

  // A shared link's market, once the tokens it may be on are here.
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => {
    const ref = linked ? takeLinkedMarket() : null;
    if (ref) setAsked(ref);
  }, [linked]);
  useEffect(() => {
    if (asked === null || !settled) return;
    setAsked(null);
    void fetch(`/api/theses/markets?market=${encodeURIComponent(asked)}`)
      .then((r) => (r.ok ? (r.json() as Promise<TokenThesesAnswer>) : null))
      .catch(() => null)
      .then((answer) => {
        const t = answer?.theses[0];
        if (t) open(t);
        else toast(answer ? "This market has closed." : "Couldn't open the market. Try again.");
      });
  }, [asked, settled, open]);

  return (
    <>
      <HomeRow label="Thesis market lists" listId={listId} pills={LISTS} row={row} />
      <div id={listId} role="tabpanel" aria-labelledby={rowLabelId(listId, row)} className={s.list}>
        {rows === undefined ? (
          read.failed ? (
            <PanelEmpty
              title="Couldn't load the markets"
              body="The connection dropped before they arrived."
              action={{ label: "Retry", icon: <RotateCw size={12} />, onClick: reload }}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-ink-400">
              <Loader2 size={16} className="animate-spin" />
            </div>
          )
        ) : rows.length > 0 ? (
          <div>
            {rows.map((t) => (
              <MarketBlock key={t.id} t={t} target={unsaidTarget(t, rowOf(t))} now={now} onOpen={open} />
            ))}
          </div>
        ) : row.starred ? (
          <PanelEmpty icon={<Star size={18} />} title="Nothing on your watchlist" body="Star a market to keep an eye on it here." />
        ) : list === "following" ? (
          <PanelEmpty title="No one you follow has a market open" />
        ) : (
          <PanelEmpty title="No thesis markets yet" action={compose ? { label: "Post Thesis", onClick: compose.openThesis } : undefined} />
        )}
      </div>
      {tokenPage}
      {perpPage}
    </>
  );
}
