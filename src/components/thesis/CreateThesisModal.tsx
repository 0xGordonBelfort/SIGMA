"use client";

// Create Thesis — the accepted design 3 ("Cashtag-search", 2026-12-07 review):
// docs/thesis-design-2026-11-30/clean/canvas/Cashtag-search.dc.html, and the
// builder that drew every state of the modal (tools/kit-build/modal7.py).
//
// Top to bottom: the header (56 px) → the thesis text box (the trader's own
// words; no placeholder; N/280 under it) → ONE search bar across perps,
// stocks, memes and NFTs (44 px; its list floats 6 px under it) → once an
// asset is picked, its bubble (136 px) → Long / Short (44 px; neither is
// picked until the trader picks one, ever) → Target (44 px; greyed until an
// asset is picked) → the footer: the chart square, Post Thesis, the market
// square (44 px each; Post Thesis takes the rest of the row).
//
// BUILT NOW: what design 3 accepts. DEFERRED (the founder's "refine" list,
// docs/thesis-redesign-followups-2026-12-07.md): attaching a market (the
// market square stays inert), the market icon's states and tooltips, leverage
// of any kind, Exit, the words/stance mismatch warning, a stance locked by a
// fill, the post-trade prompt, the chart's hover card and the phone layout.
// The chart square is an indicator in this pass (white, then green once an
// asset is picked), never a button that does nothing.
//
// No caption, helper or hint text under or beside any control (founder rule):
// errors go to a toast. Every colour is a literal hex: TwoToneTheme repaints
// the ink scale on (app) routes. Radii are the board's own pixels — this
// app's `rounded-lg` is 5 px (the 2026-10-08 corner scale), not 8.
//
// SEARCH: one combobox, 200 ms debounce, four real sources merged by
// rankResults (math.ts): the perps universe (main-venue coins), the stock
// registries (in memory), Sigma's launches (/api/frats/tokens) and NFT
// collections (/api/marketplace/collections). A source that fails adds no
// rows and says so, in a toast and in the live region, so a failed search is
// never read as "no results". Arrow keys move the active row, Enter picks
// it, the first Escape closes the list and a second closes the modal; a press
// outside the list closes it. Picked, the bar shows the ticker and a green
// check; clicking the bar (or typing in it) clears the pick and searches
// again.
//
// OPENED FROM A FILL (PerpsTicket → useThesisCompose().openFromFill): the
// fill's perp is already picked and the bar is read-only; the bubble shows
// the fill's notional as Position and $0.00 as Profit; the stance still
// starts unpicked. For 800 ms it ignores pointer input, so the click that
// placed the trade (or a second one right behind it) can't land on it; only
// X or Escape close it, never the backdrop. Closing it posts nothing.
//
// OPENED WITH AN ASSET (the post-trade prompt's "Add thesis" after a spot buy
// or an NFT buy or mint → useThesisCompose().openWithAsset): that asset is
// already picked, exactly as if the trader had picked it from the list; the
// bar still clears it on a click. The stance starts unpicked, as always.
//
// POST: POST /api/theses (CreateThesisBody). On success, in this order: the
// Post Thesis button is measured, the modal closes (unmounts), and on the
// next frame the diamond reward bursts from where that button was (when the
// post earned any), the feed is handed the post ("sigma:post-created", the
// event CreatePostModal sends and FeedTabs prepends) and "Posted" is toasted.

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { ArrowDown, ArrowUp, ChartLine, Check, Loader2, Search, X } from "lucide-react";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { PostCardData } from "@/components/post/PostCard";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { FitWidth, ThesisAssetArt, ThesisAssetBubble } from "@/components/thesis/ThesisBubble";
import { usePerpUniverse } from "@/features/perps/hooks";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { describeCoin, tickerOf, venueIconUrl } from "@/features/perps/marketNames";
import { formatCompactUsd } from "@/lib/portfolio/format";
import { allSpotEquities, EVM_STOCK_TOKENS } from "@/lib/stocks/spotEquities";
import { CLASS_TAG, MAX_TARGET_USD, MINUS, fmtUsd, parseUsdInput, rankResults } from "@/lib/thesis/math";
import type { CreateThesisBody, ThesisAsset, ThesisFill, ThesisStance } from "@/lib/thesis/types";
import { apiErrorMessage, toast, type ApiErrorBody } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";

const GREEN = "#4ade80";
const ROSE = "#fb7185";
const MUTED = "#8b938b";

const MAX_TEXT = 280;
const RESULT_LIMIT = 8;
const DEBOUNCE_MS = 200;
/** The modal body's column: 640 − 2 × 1 border − 2 × 20 padding. The picked
 *  bubble is drawn at this width, flush with the search bar and the controls,
 *  and scales as one block when the dialog narrows. */
const MODAL_COLUMN = 598;
/** NFT collections fetched per search. The route matches anywhere in a name,
 *  newest first; the list keeps word-start matches only, so it asks for more
 *  than it shows. */
const NFT_TAKE = 12;
/** How long a modal opened from a fill ignores pointer input. */
const FILL_GUARD_MS = 800;
/** The list floats this far under the search bar (the board's 6 px)… */
const LIST_GAP = 6;
/** …and keeps this much of the window free under it. */
const LIST_BOTTOM_ROOM = 12;
/** Never shorter than two rows (52 px each) and the panel's padding. */
const LIST_MIN = 2 * 52 + 10;
/** DECIMAL(20,12) keeps twelve decimals. */
const MAX_TARGET_DECIMALS = 12;

/** The routes' codes that come without a sentence of their own. */
const ERROR_COPY: Record<string, string> = {
  UNAUTHORIZED: "Sign in to post a thesis.",
  RATE_LIMITED: "You're posting quickly. Try again in a moment.",
};
const POST_FAILED = "The thesis was not posted. Try again.";

/** M4: the two fetched sources, and whether each failed for the current query. */
const NO_SEARCH_FAILURE: { meme: boolean; nft: boolean } = { meme: false, nft: false };
/** M4: the last search that failed: what was searched, and the sentence said
 *  for it. Empty when none is standing. */
const NOTHING_TOLD: { query: string; text: string } = { query: "", text: "" };
/** What is said when a fetched source did not answer. Perps and stocks are
 *  searched in memory and still list. */
function searchFailureText(meme: boolean, nft: boolean): string {
  if (meme && nft) return "Meme and NFT search are unavailable right now.";
  if (meme) return "Meme search is unavailable right now.";
  if (nft) return "NFT search is unavailable right now.";
  return "";
}

/** A keyboard focus ring for the modal's buttons (none of the board's states
 *  is focused, so it adds nothing to them). */
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4ade80]";
/** The search bar's typing look (the board's), on any field with focus. */
const FIELD_FOCUS = "focus-within:border-[#2c322c] focus-within:shadow-[0_0_0_2px_#358f55]";

/** One row of the search list: the asset, and its right-hand figures. */
interface SearchRow extends ThesisAsset {
  /** "$241.36", "$412K", or "—". */
  figure: string;
  /** "+3.2%", "MC", "Floor"; null draws the figure alone. */
  under: string | null;
  underColor: string;
}

const rowKey = (r: { assetClass: string; key: string }) => `${r.assetClass}:${r.key}`;

const toAsset = ({ assetClass, key, name, ticker, imageUrl, chain }: SearchRow): ThesisAsset => ({
  assetClass,
  key,
  name,
  ticker,
  imageUrl,
  chain,
});

/** A main-venue perp as Create Thesis draws it. `cryptoName` is the universe
 *  row's name when it has one. */
function perpAsset(coin: string, cryptoName: string | null): ThesisAsset {
  return {
    assetClass: "PERP",
    key: coin,
    name: describeCoin(coin, cryptoName).name ?? tickerOf(coin),
    ticker: `${tickerOf(coin)}-PERP`,
    imageUrl: venueIconUrl(coin),
    chain: "hyperevm",
  };
}

/** Main-venue coins only (a builder venue's "xyz:NVDA" is skipped), busiest
 *  first: the mark over the 24h change, each only when the venue gave it. */
function perpRows(markets: readonly UniverseMarket[]): SearchRow[] {
  return markets
    .filter((m) => !m.coin.includes(":"))
    .sort((a, b) => (b.volume24h || 0) - (a.volume24h || 0))
    .map((m) => {
      const change =
        m.change24h != null && Number.isFinite(m.change24h) ? Math.round(m.change24h * 10) / 10 : null;
      return {
        ...perpAsset(m.coin, m.name),
        figure: Number.isFinite(m.markPx) && m.markPx > 0 ? fmtUsd(m.markPx) : "—",
        under: change == null ? null : `${change < 0 ? MINUS : "+"}${Math.abs(change).toFixed(1)}%`,
        underColor: change != null && change < 0 ? ROSE : GREEN,
      };
    });
}

/** The stock registries, in memory: no client price route exists, so no figure. */
function stockRows(): SearchRow[] {
  const rows: SearchRow[] = [];
  for (const s of allSpotEquities()) {
    rows.push({
      assetClass: "STOCK",
      key: `solana:${s.mint}`,
      name: s.name,
      ticker: s.symbol,
      imageUrl: null,
      chain: "solana",
      figure: "—",
      under: null,
      underColor: MUTED,
    });
  }
  for (const t of EVM_STOCK_TOKENS) {
    rows.push({
      assetClass: "STOCK",
      key: `${t.chain}:${t.address}`,
      name: t.name,
      ticker: t.symbol,
      imageUrl: null,
      chain: t.chain,
      figure: "—",
      under: null,
      underColor: MUTED,
    });
  }
  return rows;
}

/** GET /api/frats/tokens → Sigma's live launches; the cap is the row's own
 *  (null when withheld, drawn "—"). */
function memeRowsFrom(body: unknown): SearchRow[] {
  const list = (body as { tokens?: unknown } | null)?.tokens;
  if (!Array.isArray(list)) return [];
  const out: SearchRow[] = [];
  for (const t of list as Record<string, unknown>[]) {
    if (!t || typeof t.mint !== "string" || typeof t.ticker !== "string" || typeof t.name !== "string") continue;
    const cap = typeof t.marketCapUsd === "number" && Number.isFinite(t.marketCapUsd) ? t.marketCapUsd : null;
    out.push({
      assetClass: "MEME",
      key: t.mint,
      name: t.name,
      ticker: `$${t.ticker}`,
      imageUrl: typeof t.imageUrl === "string" && t.imageUrl ? t.imageUrl : null,
      chain: t.chain === "robinhood" ? "robinhood" : "solana",
      figure: cap != null ? formatCompactUsd(cap) : "—",
      under: "MC",
      underColor: MUTED,
    });
  }
  return out;
}

const NFT_CHAIN: Record<string, DexChain> = { Solana: "solana", Ethereum: "ethereum", Robinhood: "robinhood" };

/** GET /api/marketplace/collections → collections. No floor is shown: the
 *  route's floorUsd is synthesized for a viewer with the demo switch on. */
function nftRowsFrom(body: unknown): SearchRow[] {
  const list = (body as { collections?: unknown } | null)?.collections;
  if (!Array.isArray(list)) return [];
  const out: SearchRow[] = [];
  for (const c of list as Record<string, unknown>[]) {
    if (!c || typeof c.id !== "string" || typeof c.name !== "string") continue;
    const symbol = typeof c.symbol === "string" ? c.symbol.trim() : "";
    out.push({
      assetClass: "NFT",
      key: c.id,
      name: c.name,
      // The server's own rule for the row (src/lib/thesis/assets.ts).
      ticker: (symbol || c.name).toUpperCase(),
      imageUrl: typeof c.avatarUrl === "string" && c.avatarUrl ? c.avatarUrl : null,
      chain: typeof c.chain === "string" ? (NFT_CHAIN[c.chain] ?? null) : null,
      figure: "—",
      under: "Floor",
      underColor: MUTED,
    });
  }
  return out;
}

/** What the two server searches are sent: "$SO" and "SOL-PERP" search "SO"
 *  and "SOL". */
function serverQuery(q: string): string {
  return q.trim().replace(/^\$/, "").replace(/-perp$/i, "").trim();
}

/** The created post as the feed's "sigma:post-created" listener takes it
 *  (PostCardData), with the list fields defaulted the way CreatePostModal
 *  defaults them. */
function toFeedPost(raw: PostCardData): PostCardData {
  return {
    ...raw,
    media: raw.media ?? [],
    counts: raw.counts ?? { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
    viewer: raw.viewer ?? { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
    reactions: raw.reactions ?? [],
  };
}

const TABBABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Tab and Shift+Tab stay inside the dialog. */
function keepTabInside(e: KeyboardEvent, root: HTMLElement | null) {
  if (!root) return;
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (n) => n.tabIndex >= 0 && n.getClientRects().length > 0
  );
  if (nodes.length === 0) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const active = document.activeElement;
  if (!active || !root.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  } else if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  }
}

export function CreateThesisModal({
  fill,
  asset: openedWith = null,
  onClose,
}: {
  fill: ThesisFill | null;
  /** An asset already picked when the modal opens (ignored with a fill). */
  asset?: ThesisAsset | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const listId = useId();
  const optId = (i: number) => `${listId}-opt-${i}`;
  const fromFill = fill != null;
  const rewards = useDiamondRewards();
  const universe = usePerpUniverse();

  const [text, setText] = useState("");
  // What is typed in the search bar, and the same text once it has rested
  // for DEBOUNCE_MS: the list is ranked and fetched on the second.
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [listOpen, setListOpen] = useState(false);
  // The active row, by asset rather than position, so results that arrive
  // late do not move it under a keyboard user. Null: the first row.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [picked, setPicked] = useState<ThesisAsset | null>(fill ? null : openedWith);
  const [stance, setStance] = useState<ThesisStance | null>(null);
  const [target, setTarget] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // From a fill, pointer input is ignored until this flips.
  const [armed, setArmed] = useState(!fromFill);
  const [memeRows, setMemeRows] = useState<SearchRow[]>([]);
  const [nftRows, setNftRows] = useState<SearchRow[]>([]);
  // M4: which fetched source failed for the current query (read by the live
  // region), and the failed search already toasted, so typing on from it does
  // not repeat it.
  const [searchFailed, setSearchFailed] = useState(NO_SEARCH_FAILURE);
  const toldFailure = useRef(NOTHING_TOLD);
  const [listMax, setListMax] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const postRef = useRef<HTMLButtonElement>(null);
  const stanceRefs = useRef<Record<ThesisStance, HTMLButtonElement | null>>({ LONG: null, SHORT: null });
  // One press, one post: state updates too late to stop a double click.
  const submitLock = useRef(false);
  // Where the last press on the overlay started, for the backdrop's close.
  const downRef = useRef<{ outside: boolean; listWasOpen: boolean } | null>(null);

  // ── The search ──
  useEffect(() => {
    const q = query.trim();
    if (q === debounced) return;
    const t = window.setTimeout(() => {
      setDebounced(q);
      setActiveKey(null);
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [query, debounced]);

  useEffect(() => {
    if (fromFill) return;
    const q = serverQuery(debounced);
    if (!q) {
      setMemeRows([]);
      setNftRows([]);
      setSearchFailed(NO_SEARCH_FAILURE);
      // The box is empty: whatever is typed next is a new search, and says
      // its own failure.
      toldFailure.current = NOTHING_TOLD;
      return;
    }
    const ctl = new AbortController();
    const get = async (url: string): Promise<unknown> => {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const body: unknown = await res.json();
      // The collections route degrades inside a 200: `error` beside empty
      // data is a read that failed, not a search that matched nothing.
      if (typeof (body as { error?: unknown } | null)?.error === "string") {
        throw new Error("READ_FAILED");
      }
      return body;
    };
    const qs = encodeURIComponent(q);
    setSearchFailed(NO_SEARCH_FAILURE);
    // Each source settles on its own; a newer search (or the close) aborts
    // this one, and an aborted search writes nothing. A source that fails
    // adds no rows and is marked failed. Once both have settled the failure
    // is toasted, once for a search: typing on from a search that was told,
    // with the same source still down, is that search continued and says
    // nothing new. Any other search that fails says so again.
    const failed = { meme: false, nft: false };
    let waiting = 2;
    const settled = () => {
      waiting -= 1;
      if (waiting > 0 || ctl.signal.aborted) return;
      const text = searchFailureText(failed.meme, failed.nft);
      if (!text) {
        toldFailure.current = NOTHING_TOLD;
        return;
      }
      const told = toldFailure.current;
      const searched = q.toLowerCase();
      const typingOn = told.text === text && searched.startsWith(told.query);
      toldFailure.current = { query: searched, text };
      if (!typingOn) toast(text);
    };
    get(`/api/frats/tokens?q=${qs}`)
      .then(
        (body) => {
          if (!ctl.signal.aborted) setMemeRows(memeRowsFrom(body));
        },
        () => {
          if (ctl.signal.aborted) return;
          setMemeRows([]);
          failed.meme = true;
          setSearchFailed((f) => ({ ...f, meme: true }));
        }
      )
      .finally(settled);
    get(`/api/marketplace/collections?q=${qs}&take=${NFT_TAKE}`)
      .then(
        (body) => {
          if (!ctl.signal.aborted) setNftRows(nftRowsFrom(body));
        },
        () => {
          if (ctl.signal.aborted) return;
          setNftRows([]);
          failed.nft = true;
          setSearchFailed((f) => ({ ...f, nft: true }));
        }
      )
      .finally(settled);
    return () => ctl.abort();
  }, [debounced, fromFill]);

  const perps = useMemo(() => perpRows(universe.markets), [universe.markets]);
  const stocks = useMemo(() => stockRows(), []);
  const rows = useMemo(() => {
    if (fromFill || !debounced) return [];
    const seen = new Set<string>();
    const all: SearchRow[] = [];
    for (const r of [...perps, ...stocks, ...memeRows, ...nftRows]) {
      const k = rowKey(r);
      if (seen.has(k)) continue;
      seen.add(k);
      all.push(r);
    }
    return rankResults(debounced, all, RESULT_LIMIT);
  }, [fromFill, debounced, perps, stocks, memeRows, nftRows]);
  const activeIdx = rows.length === 0 ? -1 : Math.max(0, rows.findIndex((r) => rowKey(r) === activeKey));
  const listShown = !fromFill && picked == null && listOpen && query.trim() !== "" && rows.length > 0;

  // ── The asset ──
  const fillAsset = useMemo(
    () => (fill ? perpAsset(fill.coin, universe.markets.find((m) => m.coin === fill.coin)?.name ?? null) : null),
    [fill, universe.markets]
  );
  const asset = fill ? fillAsset : picked;
  const thesisText = text.trim();
  const ready = thesisText.length > 0 && thesisText.length <= MAX_TEXT && asset != null && stance != null;
  const postLive = ready && !submitting;

  // ── Window-level behaviour: scroll lock, Escape, Tab, the fill guard ──
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const live = useRef({ listShown, submitting, onClose });
  useLayoutEffect(() => {
    live.current = { listShown, submitting, onClose };
  });
  useEffect(() => {
    // Capture phase: Escape belongs to the topmost layer, so nothing under
    // the modal (the dock, a room, the page) also reacts to it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        const s = live.current;
        if (s.listShown) setListOpen(false);
        else if (!s.submitting) s.onClose();
        return;
      }
      if (e.key === "Tab") keepTabInside(e, dialogRef.current);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (armed) return;
    const t = window.setTimeout(() => setArmed(true), FILL_GUARD_MS);
    return () => window.clearTimeout(t);
  }, [armed]);
  const swallow = (e: SyntheticEvent) => {
    if (armed) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ── Layout: the list never runs off the window; the text box grows ──
  useLayoutEffect(() => {
    if (!listShown) return;
    const measure = () => {
      const bar = barRef.current;
      if (!bar) return;
      const room = window.innerHeight - bar.getBoundingClientRect().bottom - LIST_GAP - LIST_BOTTOM_ROOM;
      setListMax(Math.max(LIST_MIN, Math.floor(room)));
    };
    measure();
    const scroller = scrollRef.current;
    window.addEventListener("resize", measure);
    scroller?.addEventListener("scroll", measure, { passive: true });
    return () => {
      window.removeEventListener("resize", measure);
      scroller?.removeEventListener("scroll", measure);
    };
  }, [listShown]);

  useEffect(() => {
    if (!listShown || activeIdx < 0) return;
    document.getElementById(`${listId}-opt-${activeIdx}`)?.scrollIntoView({ block: "nearest" });
  }, [listShown, activeIdx, listId]);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(102, el.scrollHeight)}px`;
  }, [text]);

  // ── Search handlers ──
  const pick = (row: SearchRow) => {
    setPicked(toAsset(row));
    setListOpen(false);
    setActiveKey(null);
  };

  /** Clear the pick and search for `next` (what the bar holds now). */
  const unpick = (next: string) => {
    setPicked(null);
    setTarget("");
    setQuery(next);
    setDebounced(next.trim());
    setActiveKey(null);
    setListOpen(true);
  };

  const onSearchChange = (value: string) => {
    if (fromFill) return;
    if (picked) {
      unpick(value);
      return;
    }
    setQuery(value);
    setListOpen(true);
  };

  const onBarClick = () => {
    if (fromFill) return;
    if (picked) unpick(picked.ticker);
    else if (query.trim()) setListOpen(true);
    inputRef.current?.focus();
  };

  const move = (delta: number) => {
    if (rows.length === 0) return;
    const from = activeIdx < 0 ? 0 : activeIdx;
    setActiveKey(rowKey(rows[(from + delta + rows.length) % rows.length]));
  };

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (fromFill || e.nativeEvent.isComposing) return;
    // The list still shows the rows of an older query (the debounce has not
    // run yet): rank for what is typed now and ignore this press, so Enter or
    // an arrow never acts on a row the trader did not search for.
    if ((e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") && !picked && query.trim() !== debounced) {
      e.preventDefault();
      setDebounced(query.trim());
      setActiveKey(null);
      if (query.trim()) setListOpen(true);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (picked) return;
      e.preventDefault();
      if (!listShown) {
        if (query.trim()) setListOpen(true);
        return;
      }
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      if (listShown && activeIdx >= 0) {
        e.preventDefault();
        pick(rows[activeIdx]);
      }
    } else if (e.key === "Tab") {
      setListOpen(false);
    }
  };

  // ── Stance: a radio pair, arrows move between the two ──
  const onStanceKey = (e: ReactKeyboardEvent<HTMLButtonElement>, s: ThesisStance) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next: ThesisStance = s === "LONG" ? "SHORT" : "LONG";
    setStance(next);
    stanceRefs.current[next]?.focus();
  };

  // ── Target: a positive price, at most MAX_TARGET_USD and twelve decimals;
  // a keystroke that would break that is not taken ──
  const onTarget = (raw: string) => {
    if (!/^[\d.,$\s]*$/.test(raw)) return;
    const bare = raw.replace(/[$,\s]/g, "");
    const parts = bare.split(".");
    if (parts.length > 2 || (parts[1]?.length ?? 0) > MAX_TARGET_DECIMALS) return;
    const n = parseUsdInput(raw);
    if (n != null && n > MAX_TARGET_USD) return;
    setTarget(raw);
  };

  // ── Post ──
  const submit = async () => {
    if (!asset || !stance || !ready || submitLock.current) return;
    const targetText = target.trim();
    const targetPriceUsd = targetText === "" ? null : parseUsdInput(targetText);
    if (targetText !== "" && targetPriceUsd == null) {
      toast("Target must be a price above $0.");
      return;
    }
    const payload: CreateThesisBody = {
      text: thesisText,
      asset: { assetClass: asset.assetClass, key: asset.key },
      stance,
      targetPriceUsd,
      fill: fill ? { venue: fill.venue, oid: fill.oid } : null,
    };
    submitLock.current = true;
    setSubmitting(true);
    const release = () => {
      submitLock.current = false;
      setSubmitting(false);
    };
    let res: Response;
    try {
      res = await fetch("/api/theses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch {
      // No answer either way: saying "not posted" would be a guess.
      toast("No reply from Sigma, so it is not known whether the thesis was posted.");
      release();
      return;
    }
    const data = (await res.json().catch(() => null)) as
      | (ApiErrorBody & { post?: PostCardData | null; diamonds?: unknown })
      | null;
    if (!res.ok) {
      toast(apiErrorMessage(data, ERROR_COPY, POST_FAILED));
      release();
      return;
    }
    const post = data?.post?.id ? toFeedPost(data.post) : null;
    const diamonds = typeof data?.diamonds === "number" && Number.isFinite(data.diamonds) ? data.diamonds : 0;
    // Measured before the close: the burst starts where Post Thesis was.
    const from = postRef.current?.getBoundingClientRect() ?? null;
    // Unmounted NOW, so the burst (whose layer sits under every modal) never
    // plays behind this one.
    flushSync(() => onClose());
    window.requestAnimationFrame(() => {
      if (from && diamonds > 0) rewards?.rewardFromHeart({ heartRect: from, amount: diamonds, glyph: "none" });
      if (post) window.dispatchEvent(new CustomEvent<PostCardData>("sigma:post-created", { detail: post }));
      toast("Posted");
    });
  };

  // ── The overlay's presses: a press outside the list closes it; a click on
  // the backdrop closes the modal (never from a fill, never mid-post, and not
  // with the press that only closed the list) ──
  const onOverlayPointerDown = (e: ReactPointerEvent) => {
    const t = e.target as Node;
    downRef.current = { outside: !dialogRef.current?.contains(t), listWasOpen: listShown };
    if (listShown && !panelRef.current?.contains(t) && !barRef.current?.contains(t)) setListOpen(false);
  };
  const onOverlayClick = (e: ReactMouseEvent) => {
    const down = downRef.current;
    downRef.current = null;
    if (!down?.outside || down.listWasOpen) return;
    if (dialogRef.current?.contains(e.target as Node)) return;
    if (fromFill || submitting) return;
    onClose();
  };

  // The live region's count, and after it the source that is missing from it.
  const searchFailure = searchFailureText(searchFailed.meme, searchFailed.nft);
  const liveText =
    !fromFill && picked == null && debounced
      ? `${rows.length} ${rows.length === 1 ? "result" : "results"} for ${debounced}${
          searchFailure ? `. ${searchFailure}` : ""
        }`
      : "";

  return createPortal(
    <div
      className="fixed inset-0 z-[310] font-sans text-white antialiased"
      onPointerDownCapture={swallow}
      onPointerUpCapture={swallow}
      onMouseDownCapture={swallow}
      onMouseUpCapture={swallow}
      onClickCapture={swallow}
      onDoubleClickCapture={swallow}
      onContextMenuCapture={swallow}
      onPointerDown={onOverlayPointerDown}
      onClick={onOverlayClick}
    >
      <div aria-hidden className="absolute inset-0 bg-black/65 backdrop-blur-md" />
      <div ref={scrollRef} className="absolute inset-0 overflow-y-auto overscroll-contain">
        <div className="flex min-h-full items-center justify-center p-4">
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="relative box-border flex w-[640px] max-w-[calc(100vw-32px)] flex-col rounded-[16px] border border-[#232723] bg-[#151815] shadow-[0_24px_80px_rgba(0,0,0,.55)]"
          >
            {/* The header */}
            <div className="box-border flex h-14 flex-none items-center justify-between gap-3 px-5">
              <h2 id={titleId} className="m-0 text-[15px] font-extrabold leading-5 tracking-[-0.025em] text-white">
                Create Thesis
              </h2>
              <button
                type="button"
                aria-label="Close"
                aria-disabled={submitting || undefined}
                onClick={() => {
                  if (!submitting) onClose();
                }}
                className={cn(
                  "box-border inline-flex h-8 w-8 flex-none items-center justify-center rounded-[5px] border-0 bg-[#161916] p-0 text-[#c9d1c9] transition-colors hover:text-white",
                  FOCUS
                )}
              >
                <X size={16} strokeWidth={2} aria-hidden />
              </button>
            </div>

            <div className="box-border flex min-h-0 flex-1 flex-col gap-4 px-5 pt-1">
              {/* The thesis text box: the trader's own words, nothing else. */}
              <div className="flex flex-col gap-1">
                <textarea
                  ref={textRef}
                  aria-label="Thesis"
                  autoFocus
                  rows={4}
                  maxLength={MAX_TEXT}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  className="box-border block min-h-[102px] w-full resize-none overflow-hidden break-words border-0 bg-transparent p-0 text-[17px] font-medium leading-[25.5px] text-white outline-none"
                />
                <div className="flex justify-end">
                  <span className="text-[11px] font-semibold leading-4 tabular-nums text-[#8b938b]">
                    {text.length}/{MAX_TEXT}
                  </span>
                </div>
              </div>

              {/* The search bar, and its list floating under it. */}
              <div className="relative flex-none">
                <div
                  ref={barRef}
                  onClick={onBarClick}
                  className={cn(
                    "box-border flex h-11 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3",
                    FIELD_FOCUS,
                    !fromFill && "cursor-text"
                  )}
                >
                  <Search size={16} strokeWidth={2} aria-hidden className="flex-none text-[#8b938b]" />
                  <input
                    ref={inputRef}
                    type="text"
                    role="combobox"
                    aria-label="Search assets"
                    aria-autocomplete="list"
                    aria-expanded={listShown}
                    aria-controls={listShown ? listId : undefined}
                    aria-activedescendant={listShown && activeIdx >= 0 ? optId(activeIdx) : undefined}
                    aria-readonly={fromFill || undefined}
                    readOnly={fromFill}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Search memes, stocks, NFTs and perps"
                    value={asset ? asset.ticker : query}
                    onChange={(e) => onSearchChange(e.target.value)}
                    onKeyDown={onSearchKey}
                    onFocus={(e) => {
                      // Tabbed onto a pick: typing replaces it.
                      if (picked) e.currentTarget.select();
                    }}
                    className={cn(
                      "h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[15px] leading-5 text-white outline-none placeholder:font-medium placeholder:text-[#8b938b]",
                      asset ? "font-semibold" : "font-medium",
                      fromFill && "cursor-default"
                    )}
                  />
                  {asset && (
                    <span role="img" aria-label="Asset picked" className="inline-flex flex-none text-[#4ade80]">
                      <Check size={16} strokeWidth={2} aria-hidden />
                    </span>
                  )}
                </div>

                {listShown && (
                  <div
                    ref={panelRef}
                    // A press on the list keeps the caret in the bar.
                    onMouseDown={(e) => e.preventDefault()}
                    className="absolute inset-x-0 z-20 box-border overflow-y-auto overscroll-contain rounded-[10px] border border-[#2c322c] bg-[#151815] p-1 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)]"
                    style={{ top: `calc(100% + ${LIST_GAP}px)`, maxHeight: listMax ?? undefined }}
                  >
                    <div id={listId} role="listbox" aria-label={`Assets matching ${debounced}`} className="flex flex-col">
                      {rows.map((r, i) => {
                        const active = i === activeIdx;
                        return (
                          <div
                            key={rowKey(r)}
                            id={optId(i)}
                            role="option"
                            aria-selected={active}
                            onMouseEnter={() => {
                              if (!active) setActiveKey(rowKey(r));
                            }}
                            onClick={() => pick(r)}
                            className="box-border flex h-[52px] flex-none cursor-pointer items-center gap-3 rounded-[6px] px-[10px] py-2"
                            style={{ background: active ? "#1e221e" : "transparent" }}
                          >
                            <ThesisAssetArt
                              name={r.name}
                              ticker={r.ticker}
                              imageUrl={r.imageUrl}
                              chain={r.chain}
                              size={36}
                              plate={0}
                              radius={6}
                            />
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="flex min-w-0 items-center gap-2">
                                <span className="truncate text-[14px] font-extrabold leading-[18px] text-white">
                                  {r.ticker}
                                </span>
                                <span className="box-border inline-flex h-4 flex-none items-center rounded-[4px] border border-[#2c322c] px-[5px] text-[9.5px] font-extrabold uppercase leading-none tracking-[0.06em] text-[#8b938b]">
                                  {CLASS_TAG[r.assetClass]}
                                </span>
                              </span>
                              <span className="truncate text-[12.5px] font-medium leading-4 text-[#8b938b]">{r.name}</span>
                            </span>
                            <span className="flex flex-none flex-col items-end">
                              <span className="text-[14px] font-bold leading-[18px] tabular-nums text-white">{r.figure}</span>
                              {r.under != null && (
                                <span
                                  className="text-[12px] font-semibold leading-4 tabular-nums"
                                  style={{ color: r.underColor }}
                                >
                                  {r.under}
                                </span>
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <div role="status" aria-live="polite" className="sr-only">
                {liveText}
              </div>

              {/* The picked asset's bubble. */}
              {asset && (
                <FitWidth base={MODAL_COLUMN}>
                  <ThesisAssetBubble
                    name={asset.name}
                    ticker={asset.ticker}
                    imageUrl={asset.imageUrl}
                    chain={asset.chain}
                    positionUsd={fill ? fill.sizeUsd : null}
                    profitUsd={fill ? 0 : null}
                  />
                </FitWidth>
              )}

              {/* Long / Short: neither is picked until the trader picks one. */}
              <div role="radiogroup" aria-label="Stance" aria-required="true" className="grid grid-cols-2 gap-3">
                {(["LONG", "SHORT"] as const).map((s) => {
                  const on = stance === s;
                  const Icon = s === "LONG" ? ArrowUp : ArrowDown;
                  return (
                    <button
                      key={s}
                      ref={(el) => {
                        stanceRefs.current[s] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={stance ? (on ? 0 : -1) : s === "LONG" ? 0 : -1}
                      onClick={() => setStance(s)}
                      onKeyDown={(e) => onStanceKey(e, s)}
                      className={cn(
                        "box-border inline-flex h-11 items-center justify-center gap-1.5 rounded-[8px] px-3 text-[13px] font-extrabold uppercase leading-4 tracking-[0.025em] transition-colors",
                        FOCUS,
                        on
                          ? s === "LONG"
                            ? "border-0 bg-[#4ade80] text-[#052e16]"
                            : "border-0 bg-[#fb7185] text-[#4c0519]"
                          : "border border-[#232723] bg-[#1e221e] text-[#8b938b] hover:text-[#c9d1c9]"
                      )}
                    >
                      <Icon size={13} strokeWidth={2} aria-hidden />
                      {s === "LONG" ? "Long" : "Short"}
                    </button>
                  );
                })}
              </div>

              {/* Target: greyed until an asset is picked. */}
              <div className="flex items-center gap-3">
                <label
                  className={cn(
                    "box-border flex h-11 min-w-0 flex-1 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3",
                    asset ? FIELD_FOCUS : "cursor-not-allowed"
                  )}
                >
                  <span
                    className="flex-none text-[13px] font-semibold leading-[18px]"
                    style={{ color: asset ? MUTED : "#646c64" }}
                  >
                    Target
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label="Target"
                    autoComplete="off"
                    disabled={!asset}
                    value={target}
                    onChange={(e) => onTarget(e.target.value)}
                    className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[15px] font-bold leading-5 tabular-nums text-white outline-none disabled:cursor-not-allowed"
                  />
                  {asset && (
                    <span className="flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]">USD</span>
                  )}
                </label>
              </div>
            </div>

            {/* The footer: the chart square, Post Thesis, the market square. */}
            <div className="box-border flex flex-none items-center gap-3 px-5 pb-5 pt-4">
              <span
                role="img"
                aria-label="Chart"
                className={cn(
                  "box-border inline-flex h-11 w-11 flex-none items-center justify-center rounded-[8px] border",
                  asset ? "border-[#328550] bg-[#1a2c20] text-[#4ade80]" : "border-[#232723] bg-[#161916] text-white"
                )}
              >
                <ChartLine size={20} strokeWidth={2} aria-hidden />
              </span>
              <button
                ref={postRef}
                type="button"
                aria-disabled={!postLive || undefined}
                aria-busy={submitting || undefined}
                onClick={() => void submit()}
                className={cn(
                  "box-border inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-[8px] border-0 px-4 text-[15px] font-extrabold leading-5 tracking-[-0.025em]",
                  FOCUS,
                  ready ? "bg-[#22c55e] text-black" : "bg-[#232723] text-[#8b938b]",
                  postLive ? "cursor-pointer hover:brightness-110" : submitting ? "cursor-progress" : "cursor-not-allowed"
                )}
              >
                {submitting && <Loader2 size={16} strokeWidth={2.5} aria-hidden className="animate-spin" />}
                Post Thesis
              </button>
              {/* Attaching a market is the follow-up pass: inert here. */}
              <button
                type="button"
                aria-label="Add a market"
                aria-disabled="true"
                className={cn(
                  "box-border inline-flex h-11 w-11 flex-none cursor-not-allowed items-center justify-center rounded-[8px] border border-[#232723] bg-transparent p-0 text-[#646c64]",
                  FOCUS
                )}
              >
                <HollowDollarIcon size={30} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
