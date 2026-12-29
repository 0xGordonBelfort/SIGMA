"use client";

// What stands under the token page's tab row: the open tab, what each is set to
// show, and everything a tab opens over the page. The page keeps the row
// itself, which tab is open, and the place its sheets go.
//
// (A perps market's page brings its own Holders, Activity and About: `bodies`.)
//   Holders    HoldersTab: who holds it, who has sold out of it, of everybody
//              or of the people the reader follows
//   Thesis     ThesisTab: what has been said about it (useTokenTheses)
//   Activity   ActivityTab: its buys and sells
//   About      AboutTab: what it is, and its figures
//
// WHAT THEY OPEN
//   the open tab, tapped again   how its list is ordered, or what it shows
//                                (Thesis and Activity: the mark beside them)
//   a thesis's market            the market's page (MarketPage), and from it the
//                                app's own buy screen with Yes and No on it
//   the dark money sign          the drawer that posts a market (SeedMarket),
//                                its seed screen, and the screen after
//   the grey one, in the page's top row
//                                the same drawer, for a market on the token
//                                itself; its thesis is then first in the list
//   the search in that drawer    another token's page, or a perp's, with the
//                                drawer up on it (LinkToken; usePhonePages opens
//                                it)
//   the "+", once this token has been linked in it
//                                Create Thesis (CreateThesisSheet), up as the page
//                                opens; the thesis is then first in the list
//   a thesis's "..."             its post, a market on it, a link to it
//   Concentration                how much of the token its holders have
//   Apply for a verified team    the app's own badges window
//
// ESCAPE steps back one of these at a time: each listens before the page does
// and keeps the key to itself.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useBadgesLauncher } from "@/components/dock/BadgesDockView";
import { DEX_CHAIN_META, type DexChain } from "@/components/launchpad/dexScreenerData";
import { useTv2Launch } from "@/components/launchpad/tradeViewV2/tokenContext";
import type { TapeKey } from "@/lib/marketTokens/tokenFeed";
import type { QuickBuyState } from "@/lib/quickbuy";
import type { LiveThesisMarket, MarketSide } from "@/lib/thesis/market";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { AboutTab } from "./AboutTab";
import { ActivityTab } from "./ActivityTab";
import { CreateThesisSheet } from "./CreateThesisSheet";
import type { HolderSubject } from "./HolderDrawer";
import type { HolderBook } from "./HoldersParts";
import { HoldersTab } from "./HoldersTab";
import { MarketPage } from "./MarketPage";
import type { LinkTo } from "./linkable";
import { SeedMarketSheet, seedOnAsset, type LinkedToken, type MarketStart, type SeedMade, type SeedOn, type SeedPad } from "./SeedMarket";
import { shareLink } from "./shareLink";
import type { ThesisOrder, TradeFilter } from "./tabMath";
import { ownThesis, sampleSeed, type SampleToken } from "./tabSamples";
import { PickSheet, SplitSheet, ThesisSheet } from "./TabSheets";
import { THESIS_ORDERS, TRADE_FILTERS, thesesUrl, type TabToken } from "./tabToken";
import { ThesisTab, type ThesisActions } from "./ThesisTab";
import type { TargetPad } from "./TargetField";
import type { ThesisMade, ThesisStart } from "./ThesisDrawer";
import type { Seeded } from "./TradeDone";
import { useMarketBook } from "./useMarketBook";
import { isSample, useTokenTheses, type TokenFace, type TokenTheses } from "./useTokenTheses";

export type TokenTab = "holders" | "thesis" | "activity" | "about";

/** What the page opens with, already up: the drawer its token was linked in, as
 *  it stood there, or a market's own page. A thesis linked to a perp or an NFT
 *  collection stays where the "+" was tapped: `onAsset` then has it. */
export type PageOpen =
  | ({ kind: "market" } & MarketStart)
  /** Tapped in a list of markets: that market alone is drawn, and back is the
   *  list. */
  | { kind: "page"; thesis: TokenThesis }
  /** A thesis's dark money sign, tapped in the timeline: the drawer that posts
   *  a market on it alone, over the timeline, which is there again once it is
   *  done or closed. */
  | { kind: "seed"; thesis: TokenThesis }
  | ({ kind: "thesis"; onAsset: (asset: PromptAsset, start: ThesisStart) => void } & ThesisStart);

/** A market being bought on the app's buy screen, and what its slide does with
 *  the side picked there and the dollars. */
export interface MarketBuy {
  market: LiveThesisMarket;
  confirm: (side: MarketSide, usd: number) => Promise<boolean>;
}

/** The most one buy of a market may be (the order book's own ceiling, and the
 *  ledger's). */
export const MARKET_MAX_USD = 10_000;
/** The theses, and so the odds under them, are read again this often while the
 *  list or a market is open. */
const THESES_MS = 30_000;

/** What a page that draws three of the tabs itself is handed to draw them with. */
export interface TabBodies {
  now: number;
  /** When the page opened. */
  opened: number;
  /** The viewer's Demo switch. */
  demo: boolean;
  following: boolean;
  onFollowing: (on: boolean) => void;
  book: HolderBook;
  onBook: (book: HolderBook) => void;
  trades: TradeFilter;
  theses: TokenTheses;
  on: ThesisActions;
  /** The page's alarm clock, beside Open / Closed. */
  clock: ReactNode;
  /** A thesis market on the token itself. */
  onMarket: () => void;
}

export interface TokenTabsView {
  /** The open tab. */
  body: ReactNode;
  /** Whether a tab is showing less than everything; undefined where there is
   *  nothing to set. */
  filterOn: (tab: TokenTab) => boolean | undefined;
  openFilter: (tab: TokenTab) => void;
  /** Opens the drawer that posts a market on the token itself: the money sign in
   *  the page's top row. */
  openMarket: () => void;
  /** What is open over the page. */
  sheets: ReactNode;
}

type Small =
  | { kind: "order" }
  | { kind: "trades" }
  | { kind: "thesis"; thesis: TokenThesis }
  | { kind: "split"; split: readonly { label: string; pct: number }[] };

export function useTokenTabs({
  tab,
  token,
  asset,
  open,
  onLink,
  priceNow,
  capNow,
  priceAtOpen,
  capAtOpen,
  art,
  copied,
  onCopy,
  onShareToken,
  practice,
  quick,
  cash,
  clock,
  marketOrders,
  onHolder,
  onTheses,
  onClose,
  renderBuy,
  seedPad,
  targetPad,
  renderSeeded,
  bodies,
}: {
  tab: TokenTab;
  token: TabToken;
  /** What a thesis on the token is about, by the key it is posted under. */
  asset: PromptAsset;
  /** The drawer the page opened with. */
  open?: PageOpen;
  /** Opens another token's page, or a perp's, in this one's place, with a
   *  drawer up. */
  onLink?: (to: LinkTo, open: PageOpen) => void;
  priceNow: number | null;
  capNow: number | null;
  priceAtOpen: number | null;
  capAtOpen: number | null;
  /** The token's picture, as the page's own screens draw it. */
  art: ReactNode;
  copied: boolean;
  onCopy: () => void;
  onShareToken: () => void;
  /** Nothing is sent on a practice run. */
  practice: boolean;
  /** Quick Buy, and the dollars there are to spend: the page's own. */
  quick: QuickBuyState;
  cash: number | null;
  /** The page's OrderClock, where the chart takes orders. */
  clock: ReactNode;
  /** Show the market page's two order buttons, which open nothing yet. */
  marketOrders: boolean;
  /** A holder's row was tapped. */
  onHolder: (who: HolderSubject) => void;
  /** Opens the Thesis tab. */
  onTheses: () => void;
  /** Leaves the token page. */
  onClose: () => void;
  /** The app's buy screen, for a market. */
  renderBuy: (buy: MarketBuy, close: () => void) => ReactNode;
  /** The same, for a market's seed. */
  seedPad: SeedPad;
  /** The chart a target is set on, for a market on a thesis that has none. */
  targetPad: TargetPad;
  /** The screen after a seed. */
  renderSeeded: (seeded: Seeded, close: () => void) => ReactNode;
  /** The page's own Holders, Activity and About, in place of a token's. The
   *  Thesis tab is the same for everything. */
  bodies?: (tools: TabBodies) => Record<Exclude<TokenTab, "thesis">, ReactNode>;
}): TokenTabsView {
  const launch = useTv2Launch();
  const router = useRouter();
  const demo = useDemoMode();
  const badges = useBadgesLauncher();
  const [opened] = useState(() => Date.now());
  const [now, setNow] = useState(opened);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // What each tab is set to show.
  const [following, setFollowing] = useState(false);
  const [book, setBook] = useState<HolderBook>("open");
  const [order, setOrder] = useState<ThesisOrder>("newest");
  const [trades, setTrades] = useState<TradeFilter>("all");
  const [span, setSpan] = useState<TapeKey>("1h");
  // What is open over the page.
  const [small, setSmall] = useState<Small | null>(null);
  const [tapped, setTapped] = useState<TokenThesis | null>(open?.kind === "page" ? open.thesis : null);
  const [buying, setBuying] = useState(false);
  const [seeding, setSeeding] = useState<SeedOn | null>(() =>
    open?.kind === "market" ? seedOnAsset(asset, { side: open.side, days: open.days }) : open?.kind === "seed" ? open.thesis : null
  );
  const [writing, setWriting] = useState(open?.kind === "thesis" ? open : null);
  const [seeded, setSeeded] = useState<Seeded | null>(null);
  // With nothing of the page under it, a drawer that closes closes the page.
  const alone = open?.kind === "seed";
  const closeSeeding = () => (alone ? onClose() : setSeeding(null));
  const closeSeeded = () => (alone ? onClose() : setSeeded(null));

  const chain = launch.chain in DEX_CHAIN_META ? (launch.chain as DexChain) : null;
  const nft = asset.assetClass === "NFT";
  // Nothing is sent about a sample token, or on a practice run: what is made
  // there is here, and nowhere else.
  const pretends = practice || token.kind === "demo";
  const sample = useMemo<SampleToken | null>(
    () =>
      // A perp's figures are prices, and a collection's its floor's: they need
      // no market cap.
      priceAtOpen !== null && (capAtOpen !== null || token.kind === "perp" || nft)
        ? {
            mint: token.address,
            name: launch.name,
            ticker: launch.ticker.replace(/^\$/, ""),
            imageUrl: launch.imageUrl ?? null,
            chain,
            priceUsd: priceAtOpen,
            capUsd: capAtOpen ?? priceAtOpen,
            stock: token.kind === "stock",
            perpMax: token.kind === "perp" ? (token.maxLeverage ?? 10) : undefined,
            nft,
          }
        : null,
    [token.address, token.kind, token.maxLeverage, launch.name, launch.ticker, launch.imageUrl, chain, priceAtOpen, capAtOpen, nft]
  );
  const face = useMemo<TokenFace>(
    () => ({ name: launch.name, ticker: launch.ticker.replace(/^\$/, ""), imageUrl: launch.imageUrl ?? null, chain }),
    [launch.name, launch.ticker, launch.imageUrl, chain]
  );
  const theses = useTokenTheses({ token, face, demo, sample, opened, every: tab === "thesis" || tapped !== null ? THESES_MS : 0 });

  // The market whose page is open: the thesis as it was tapped until the list
  // has it newer, and its market still when it has closed and left the list.
  const thesis = tapped === null ? null : (theses.theses.find((t) => t.id === tapped.id) ?? tapped);
  const market = useMarketBook({
    market: thesis?.market ?? tapped?.market ?? null,
    thesis,
    practice: pretends,
    opened,
    onTraded: theses.reload,
  });

  const { heart, repost } = theses;
  const openPost = useCallback(
    (t: TokenThesis) => {
      if (t.postId === null) return;
      onClose();
      router.push(`/posts/${encodeURIComponent(t.postId)}`);
    },
    [onClose, router]
  );
  const shareThesis = useCallback(
    (t: TokenThesis) => {
      // A call without a post, and a sample, have no page of their own.
      if (t.postId === null) onShareToken();
      else void shareLink(`@${t.author.handle.replace(/^@/, "")} on ${t.ticker || t.name}`, `/posts/${encodeURIComponent(t.postId)}`);
    },
    [onShareToken]
  );
  const on = useMemo<ThesisActions>(
    () => ({
      onHeart: heart,
      onRepost: repost,
      onReply: openPost,
      onShare: shareThesis,
      onMore: (t) => setSmall({ kind: "thesis", thesis: t }),
      onMarket: setTapped,
      onSeed: setSeeding,
    }),
    [heart, repost, openPost, shareThesis]
  );

  // The two full screens this opens over the page, the later over the earlier.
  const back = seeded !== null ? "seeded" : buying ? "buying" : null;
  useEffect(() => {
    if (back === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (back === "buying") setBuying(false);
      else if (alone) onClose();
      else setSeeded(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [back, alone, onClose]);

  const openMarket = () => setSeeding(seedOnAsset(asset));
  const own = tab === "thesis" ? undefined : bodies?.({
    now,
    opened,
    demo,
    following,
    onFollowing: setFollowing,
    book,
    onBook: setBook,
    trades,
    theses,
    on,
    clock,
    onMarket: openMarket,
  })[tab];
  const body =
    own !== undefined ? (
      own
    ) : tab === "holders" ? (
      <HoldersTab
        token={token}
        priceUsd={priceNow}
        capUsd={capNow}
        capAtOpen={capAtOpen}
        priceAtOpen={priceAtOpen}
        demo={demo}
        opened={opened}
        now={now}
        following={following}
        onFollowing={setFollowing}
        book={book}
        onBook={setBook}
        theses={theses}
        on={on}
        onOpen={onHolder}
        clock={clock}
      />
    ) : tab === "thesis" ? (
      <ThesisTab theses={theses} order={order} now={now} priceUsd={priceNow} capUsd={capNow} on={on} />
    ) : tab === "activity" ? (
      <ActivityTab token={token} priceUsd={priceNow} capUsd={capNow} capAtOpen={capAtOpen} demo={demo} opened={opened} now={now} filter={trades} />
    ) : (
      <AboutTab
        token={token}
        capUsd={capNow}
        capAtOpen={capAtOpen}
        priceAtOpen={priceAtOpen}
        now={now}
        span={span}
        onSpan={setSpan}
        copied={copied}
        onCopy={onCopy}
        onTeam={badges.open}
        onSplit={(split) => setSmall({ kind: "split", split })}
      />
    );

  const closeSmall = () => setSmall(null);
  const about = small?.kind === "thesis" ? small.thesis : null;
  const linked = useMemo<LinkedToken | undefined>(
    () =>
      onLink && {
        chain: token.chain,
        address: token.address,
        ticker: face.ticker,
        imageUrl: face.imageUrl,
        onLink: (to, start) => onLink(to, { kind: "market", ...start }),
      },
    [onLink, token.chain, token.address, face]
  );
  // Nor is a market on a sample thesis sent.
  const pretendsSeed = pretends || (seeding !== null && seeding.id !== null && isSample({ id: seeding.id }));
  const standing = (m: SeedMade) => sampleSeed({ ...m, side: m.side === "YES" ? "Yes" : "No" }, Date.now());
  /** The reader has posted a thesis from here, with a market on it where `seed`
   *  is one. The list it is now first in is what they come back to. */
  const posted = (made: ThesisMade, seed: SeedMade | null = null) => {
    if (pretends) {
      const { assetClass, marketMint } = seedOnAsset(asset);
      const market = seed && standing(seed);
      const { text, stance, targetUsd } = made;
      theses.add(ownThesis({ ...face, assetClass, marketMint: marketMint ?? token.address, market, text, stance, targetUsd, entryUsd: priceNow, entryCapUsd: capNow }, Date.now()));
    } else theses.reload();
    onTheses();
  };

  return {
    body,
    filterOn: (which) => (which === "thesis" ? order !== "newest" : which === "activity" ? trades !== "all" : undefined),
    openFilter: (which) => setSmall(which === "thesis" ? { kind: "order" } : which === "activity" ? { kind: "trades" } : null),
    openMarket,
    sheets: (
      <>
        {thesis && market ? (
          <MarketPage
            // A fresh page for each market.
            key={market.market.id}
            view={market}
            thesis={thesis}
            theses={theses.theses}
            art={art}
            priceUsd={priceNow}
            capUsd={capNow}
            on={on}
            quick={quick}
            cash={cash}
            maxUsd={MARKET_MAX_USD}
            orders={marketOrders}
            covered={buying || small !== null || seeding !== null || writing !== null || seeded !== null || badges.modalOpen}
            onBuy={() => setBuying(true)}
            onShare={() => {
              // A sample market is nowhere to be linked to.
              if (market.sample) onShareToken();
              else void shareLink(market.market.question, `/prediction-markets?market=${encodeURIComponent(market.market.slug)}`);
            }}
            onClose={open?.kind === "page" ? onClose : () => setTapped(null)}
          />
        ) : null}
        {buying && market ? renderBuy({ market: market.market, confirm: market.buy }, () => setBuying(false)) : null}
        {seeding ? (
          <SeedMarketSheet
            key={seeding.id ?? "token"}
            // An NFT collection has no address to file a market under: a sample
            // one is filed under the page's own.
            thesis={pretends ? { ...seeding, marketMint: seeding.marketMint ?? token.address } : seeding}
            priceUsd={priceNow}
            capUsd={capNow}
            pretends={pretendsSeed}
            thesesFrom={thesesUrl(token)}
            linked={linked}
            seedPad={seedPad}
            targetPad={targetPad}
            onSeeded={(made) => {
              // One opened from the token stands on a thesis of its own, whose
              // words are its question.
              if (seeding.id === null) posted({ ...made, text: made.question }, made);
              else if (pretendsSeed) theses.stand({ id: seeding.id }, standing(made));
              else theses.reload();
              setSeeding(null);
              // What was not sent is shown as a real-money seed reads; a real
              // one goes to the paper ledger today, and shows no diamonds.
              setSeeded({ usd: made.usd, side: made.side, paper: !pretendsSeed });
            }}
            onPosted={theses.reload}
            onTaken={() => {
              closeSeeding();
              theses.reload();
            }}
            onClose={closeSeeding}
          />
        ) : null}
        {writing ? (
          <CreateThesisSheet
            asset={asset}
            linked={{ chain: token.chain, address: token.address, ticker: face.ticker, imageUrl: face.imageUrl }}
            start={writing}
            still
            priceNow={priceNow}
            capNow={capNow}
            practice={pretends}
            thesesFrom={thesesUrl(token)}
            seedPad={seedPad}
            targetPad={targetPad}
            onToken={(found, start) => onLink?.(found, { ...writing, ...start })}
            onAsset={writing.onAsset}
            onPosted={(made) => {
              setWriting(null);
              posted(made);
            }}
            onAlone={theses.reload}
            onSeeded={(made) => {
              setWriting(null);
              posted(made, made);
              setSeeded(made);
            }}
            onClose={() => setWriting(null)}
          />
        ) : null}
        {seeded ? renderSeeded(seeded, closeSeeded) : null}
        {small?.kind === "order" ? <PickSheet title="Sort theses" options={THESIS_ORDERS} value={order} onPick={setOrder} onClose={closeSmall} /> : null}
        {small?.kind === "trades" ? <PickSheet title="Show" options={TRADE_FILTERS} value={trades} onPick={setTrades} onClose={closeSmall} /> : null}
        {small?.kind === "split" ? <SplitSheet split={small.split} onClose={closeSmall} /> : null}
        {about ? (
          <ThesisSheet
            thesis={about}
            onPost={about.postId !== null ? () => openPost(about) : undefined}
            onSeed={about.market === null && about.marketMint !== null ? () => setSeeding(about) : undefined}
            onShare={() => shareThesis(about)}
            onClose={closeSmall}
          />
        ) : null}
        {badges.modal}
      </>
    ),
  };
}
