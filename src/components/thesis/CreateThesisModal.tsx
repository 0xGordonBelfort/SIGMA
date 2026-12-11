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
// BUILT NOW: what design 3 accepts, the market section with its exit price
// and the author's seed (follow-up items 1 and 6, applied by the founder
// 2026-12-11; below), a side locked by a perp trade, and the post-trade
// prompt. DEFERRED (the founder's "refine" list,
// docs/thesis-redesign-followups-2026-12-07.md): leverage as a control (a perp
// trade's leverage shows as text only), the words/stance mismatch warning, the
// chart's hover card and the phone layout. The chart square is an indicator
// in this pass (white, then green once an asset is picked), never a button
// that does nothing.
//
// THE MARKET (founder 2026-12-11: "Every thesis market needs a target price
// field — the asset, above or below, the exact level, and the deadline …
// No free-text questions for real-money markets"). The square right of the
// button is the market toggle: blue with an "Add market" tooltip while a
// market can be attached (no asset picked yet, or one with a price source),
// green once clicked, grey for an asset no oracle prices (an NFT, a perp with
// no Pyth feed, a stock no feed prices; a click toasts why). Green grows the
// same modal downward: under Target, the resolution section — the asset the
// market settles on (read-only: "BTC", "$GRAIN", "NVDA"; "Play money" beside
// it when the market cannot take real money, exitCondition.ts
// THESIS_MARKET_MONEY, as the server reports it), the Exit price (the
// resolution target), the deadline (24h, 7d, 30d or a custom date and time,
// inside the category's window, exitCondition.ts THESIS_MARKET_WINDOW), the
// author's Seed (at least $100, USD), the opening odds (YES 50% · NO 50%),
// and, once all of it is set, the market's headline, generated from the
// condition. There is no above / below choice: the author's side IS the
// direction (Bullish/Long above the exit price, Bearish/Short below), and the
// seed backs that side as YES. The button becomes "Create Market Thesis" and
// posts the thesis with `market` in one request; the card, the search, the
// side and Target stay where they are. The rules are exitCondition.ts's, the
// same file the server checks with.
//
// THE SIDE (founder 2026-12-11): "Plain thesis with no leverage uses bullish
// or bearish. Leveraged positions use long or short." Leverage only comes
// from a perp trade, so the two buttons read Bullish / Bearish unless the
// modal was opened from a perp trade. Picking is deliberate: no default, two
// separate buttons, arrows move focus without picking, and once an exit price
// or a seed is set, switching sides takes a second tap (the house two-tap,
// LiveTopBar's End: the first tap arms, an armed button falls back after 4 s,
// a second tap within 400 ms of arming is ignored).
//
// OPENED FROM A TRADE (src/lib/thesis/prefill.ts: the post-trade prompt, or a
// perps fill through ThesisComposeContext): the asset is the trade's and the
// search bar is read-only; Entry shows the trade's fill price, read-only; the
// bubble shows the trade's size as Position and $0.00 as Profit. A perp
// trade pre-selects Long / Short from the position side and locks it (the
// other side greys out), shows the leverage as text, and pre-fills the exit
// price from the take-profit, else the stop-loss. A spot or stock trade
// leaves Bullish / Bearish for the author. From the prompt, the market starts
// on when the asset can carry one.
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
// rows. Arrow keys move the active row, Enter picks it, the first Escape
// closes the list and a second closes the modal; a press outside the list
// closes it. Picked, the bar shows the ticker and a green check; clicking the
// bar (or typing in it) clears the pick and searches again.
//
// OPENED FROM A FILL (PerpsTicket → useThesisCompose().openFromFill), or from
// the post-trade prompt: the trade's asset is already picked and the bar is
// read-only (see OPENED FROM A TRADE above). For 800 ms it ignores pointer
// input, so the click that placed the trade (or a second one right behind
// it) can't land on it; only X or Escape close it, never the backdrop.
// Closing it posts nothing.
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
import {
  LEVEL_DECIMALS,
  MAX_LEVEL_USD,
  SEED_DECIMALS,
  THESIS_MARKET_OPENING_YES,
  THESIS_MARKET_WINDOW,
  THESIS_SEED_MAX_USD,
  THESIS_SEED_SUGGESTED_USD,
  deadlineFor,
  directionForStance,
  fmtLevelUsd,
  levelProblem,
  levelProblemCopy,
  moneyModeFor,
  normalizeLevel,
  presetsFor,
  seedProblem,
  seedProblemCopy,
  thesisMarketHeadline,
  thesisMarketSource,
  windowProblem,
  windowProblemCopy,
  type ThesisExpiry,
  type ThesisExpiryPreset,
  type ThesisMarketCategory,
  type ThesisMoneyMode,
} from "@/lib/thesis/exitCondition";
import { CLASS_TAG, MAX_TARGET_USD, MINUS, fmtUsd, leverageLabel, parseUsdInput, rankResults, stanceWord } from "@/lib/thesis/math";
import { exitFromPrefill, type ThesisTradePrefill } from "@/lib/thesis/prefill";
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

/** Why a market cannot be attached to the picked asset (the toggle's toast). */
const NO_PRICE_SOURCE = (ticker: string) =>
  `${ticker} can't carry a market: no price feed settles it. Markets cover BTC, SOL, tokens launched on Sigma and stocks an oracle feed prices.`;

/** The market toggle's three looks: blue (a market can be added), green (it
 *  is on), grey (the picked asset has no price source). Blue is the thesis
 *  row's market icon; green, the boards' pressed "Market attached". */
const MARKET_LOOK = {
  add: "border-[#3e6693] bg-[#1c262c] text-[#60a5fa] hover:brightness-110",
  on: "border-[#328550] bg-[#20402a] text-[#4ade80] hover:brightness-110",
  none: "cursor-not-allowed border-[#232723] bg-transparent text-[#646c64]",
} as const;

/** A radio button's look in this modal: the stance pair's, unpicked. */
const CHOICE_OFF = "border border-[#232723] bg-[#1e221e] text-[#8b938b] hover:text-[#c9d1c9]";
/** A picked choice with no direction of its own (an expiry): the chart
 *  square's green. */
const CHOICE_ON = "border border-[#328550] bg-[#1a2c20] text-[#4ade80]";
const CHOICE =
  "box-border inline-flex h-11 items-center justify-center gap-1.5 rounded-[8px] px-3 text-[13px] font-extrabold uppercase leading-4 tracking-[0.025em] transition-colors";

/** How often the market section re-reads the clock: the presets' deadlines in
 *  the headline, and the custom picker's range, move with it. */
const CLOCK_TICK_MS = 15_000;

type MoneyModes = Record<ThesisMarketCategory, ThesisMoneyMode>;

/** Which markets take real money (GET /api/theses/market-modes), asked once
 *  per page and kept across opens. Until the server answers, a market reads
 *  as the config's mode with no Pyth plan (moneyModeFor(category, false)), so
 *  the label never promises real money the server would not take. */
let moneyModesCache: MoneyModes | null = null;

function moneyModesFrom(body: unknown): MoneyModes | null {
  const m = (body as { modes?: Record<string, unknown> } | null)?.modes;
  if (!m) return null;
  const ok = (v: unknown): v is ThesisMoneyMode => v === "REAL" || v === "PLAY";
  return ok(m.MAJOR) && ok(m.SIGMA) && ok(m.STOCK) ? { MAJOR: m.MAJOR, SIGMA: m.SIGMA, STOCK: m.STOCK } : null;
}

/** The house two-tap (LiveTopBar's END_ARM_MS / END_GRACE_MS): an armed side
 *  falls back after this long… */
const SIDE_ARM_MS = 4_000;
/** …and a second tap this soon after arming is a double-tap's tail, never a
 *  decision made after seeing the warning. */
const SIDE_GRACE_MS = 400;

/** A side armed for switching: its own colour as an outline and a glow, the
 *  End button's warning. The colour change IS the warning. */
const SIDE_ARMED = {
  LONG: "border border-[#4ade80] bg-[#1e221e] text-[#4ade80] shadow-[0_0_10px_rgba(74,222,128,0.45)]",
  SHORT: "border border-[#fb7185] bg-[#1e221e] text-[#fb7185] shadow-[0_0_10px_rgba(251,113,133,0.45)]",
} as const;

/** A perps fill (ThesisComposeContext) as a trade prefill: no leverage, no
 *  take-profit or stop-loss (the fill does not carry them). */
function fillPrefill(fill: ThesisFill): ThesisTradePrefill {
  return {
    source: "perp",
    asset: { assetClass: "PERP", key: fill.coin },
    entryUsd: fill.entryUsd,
    sizeUsd: fill.sizeUsd,
    side: fill.side,
    leverage: null,
    takeProfitUsd: null,
    stopLossUsd: null,
    trade: { venue: fill.venue, oid: fill.oid },
  };
}

/** A price as a plain decimal string for a field: "105000.5", never "1e-7". */
function plainDecimal(n: number, decimals: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  const fixed = n.toFixed(decimals);
  return fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
}

/** Can this prefill's asset carry a market (the prompt opens with it on)? */
function prefillPriced(p: ThesisTradePrefill | null): boolean {
  if (!p) return false;
  return thesisMarketSource({
    assetClass: p.asset.assetClass,
    key: p.asset.key,
    chain: p.asset.chain ?? null,
    ticker: p.asset.ticker ?? "",
  }).ok;
}

/** "2026-12-18T14:00" in the viewer's own zone, what a datetime-local input
 *  holds. */
function localInputValue(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Arrow keys move a radio group's choice, as the stance pair's do. */
function radioKey<T>(e: ReactKeyboardEvent<HTMLButtonElement>, options: readonly T[], current: T, choose: (next: T) => void) {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (step === 0 || options.length === 0) return;
  e.preventDefault();
  const at = Math.max(0, options.indexOf(current));
  choose(options[(at + step + options.length) % options.length]);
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
  prefill = null,
  onClose,
}: {
  /** A perps fill, through ThesisComposeContext. */
  fill: ThesisFill | null;
  /** A trade, through the post-trade prompt (src/lib/thesis/prefill.ts). Its
   *  figures may arrive late (the server's read of a spot or stock trade). */
  prefill?: ThesisTradePrefill | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const listId = useId();
  const optId = (i: number) => `${listId}-opt-${i}`;
  const trade = useMemo(() => prefill ?? (fill ? fillPrefill(fill) : null), [prefill, fill]);
  const fromTrade = trade != null;
  // Leverage only comes from a perp trade: Long / Short there, Bullish /
  // Bearish everywhere else.
  const leveraged = trade?.source === "perp";
  const sideLocked = trade?.source === "perp" && trade.side != null;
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
  const [picked, setPicked] = useState<ThesisAsset | null>(null);
  // No default side, ever, except a perp trade's own: locked to it.
  const [stance, setStance] = useState<ThesisStance | null>(() =>
    trade?.source === "perp" ? (trade.side ?? null) : null
  );
  // A side armed for switching (the two-tap), and when it was armed.
  const [armedSide, setArmedSide] = useState<ThesisStance | null>(null);
  const [target, setTarget] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // From a fill, pointer input is ignored until this flips.
  const [armed, setArmed] = useState(!fromTrade);
  const [memeRows, setMemeRows] = useState<SearchRow[]>([]);
  const [nftRows, setNftRows] = useState<SearchRow[]>([]);
  const [listMax, setListMax] = useState<number | null>(null);
  // The market: off until the toggle is clicked (on from the prompt when the
  // asset can carry one); then the exit price as typed (a perp trade's
  // take-profit or stop-loss to start with), the expiry (a preset or
  // "custom"), the custom datetime-local value and the seed as typed.
  const [marketOn, setMarketOn] = useState(() => prefill != null && prefillPriced(prefill));
  const [level, setLevel] = useState(() => {
    const exit = trade ? exitFromPrefill(trade) : null;
    return exit != null ? plainDecimal(exit, LEVEL_DECIMALS.MAJOR) : "";
  });
  const [seed, setSeed] = useState("");
  const [expiry, setExpiry] = useState<ThesisExpiryPreset | "custom" | null>(null);
  const [customAt, setCustomAt] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  // The dialog's top, held once the market is first toggled, so the modal
  // grows (and shrinks) downward only: the card, the search, Long / Short and
  // Target stay exactly where they were. Null: centred, as it opens.
  const [pinTop, setPinTop] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const postRef = useRef<HTMLButtonElement>(null);
  const marketRef = useRef<HTMLDivElement>(null);
  const tipId = useId();
  const stanceRefs = useRef<Record<ThesisStance, HTMLButtonElement | null>>({ LONG: null, SHORT: null });
  const armedAt = useRef(0);
  const expiryRefs = useRef<Record<string, HTMLButtonElement | null>>({});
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
    if (fromTrade) return;
    const q = serverQuery(debounced);
    if (!q) {
      setMemeRows([]);
      setNftRows([]);
      return;
    }
    const ctl = new AbortController();
    const get = async (url: string): Promise<unknown> => {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      return res.json();
    };
    const qs = encodeURIComponent(q);
    // Each source settles on its own; a newer search (or the close) aborts
    // this one, and an aborted search writes nothing.
    get(`/api/frats/tokens?q=${qs}`).then(
      (body) => {
        if (!ctl.signal.aborted) setMemeRows(memeRowsFrom(body));
      },
      () => {
        if (!ctl.signal.aborted) setMemeRows([]);
      }
    );
    get(`/api/marketplace/collections?q=${qs}&take=${NFT_TAKE}`).then(
      (body) => {
        if (!ctl.signal.aborted) setNftRows(nftRowsFrom(body));
      },
      () => {
        if (!ctl.signal.aborted) setNftRows([]);
      }
    );
    return () => ctl.abort();
  }, [debounced, fromTrade]);

  const perps = useMemo(() => perpRows(universe.markets), [universe.markets]);
  const stocks = useMemo(() => stockRows(), []);
  const rows = useMemo(() => {
    if (fromTrade || !debounced) return [];
    const seen = new Set<string>();
    const all: SearchRow[] = [];
    for (const r of [...perps, ...stocks, ...memeRows, ...nftRows]) {
      const k = rowKey(r);
      if (seen.has(k)) continue;
      seen.add(k);
      all.push(r);
    }
    return rankResults(debounced, all, RESULT_LIMIT);
  }, [fromTrade, debounced, perps, stocks, memeRows, nftRows]);
  const activeIdx = rows.length === 0 ? -1 : Math.max(0, rows.findIndex((r) => rowKey(r) === activeKey));
  const listShown = !fromTrade && picked == null && listOpen && query.trim() !== "" && rows.length > 0;

  // ── The asset: the trade's, when it opened the modal ──
  const tradeAsset = useMemo<ThesisAsset | null>(() => {
    if (!trade) return null;
    const a = trade.asset;
    if (trade.source === "perp") return perpAsset(a.key, universe.markets.find((m) => m.coin === a.key)?.name ?? null);
    const short = a.key.length > 10 ? `${a.key.slice(a.key.indexOf(":") + 1, a.key.indexOf(":") + 5)}…` : a.key;
    const ticker = a.ticker ?? short;
    return { assetClass: a.assetClass, key: a.key, name: a.name ?? ticker, ticker, imageUrl: a.imageUrl ?? null, chain: a.chain ?? null };
  }, [trade, universe.markets]);
  const asset = trade ? tradeAsset : picked;
  const thesisText = text.trim();
  const thesisReady = thesisText.length > 0 && thesisText.length <= MAX_TEXT && asset != null && stance != null;

  // ── The market's exit condition (exitCondition.ts) ──
  const source = useMemo(() => (asset ? thesisMarketSource(asset) : null), [asset]);
  const priced = source?.ok ? source.source : null;
  // Real money or play money: the server's word, asked when the section opens.
  const [moneyModes, setMoneyModes] = useState<MoneyModes | null>(moneyModesCache);
  useEffect(() => {
    if (!marketOn || moneyModes) return;
    const ctl = new AbortController();
    fetch("/api/theses/market-modes", { signal: ctl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: unknown) => {
        const modes = moneyModesFrom(body);
        if (ctl.signal.aborted || !modes) return;
        moneyModesCache = modes;
        setMoneyModes(modes);
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [marketOn, moneyModes]);
  const moneyMode = priced ? (moneyModes?.[priced.category] ?? moneyModeFor(priced.category, false)) : null;
  // Blue while a market can be attached: nothing picked yet, or a priced asset.
  const marketable = asset == null || priced != null;
  const levelText = normalizeLevel(level);
  const levelIssue = priced && level.trim() !== "" ? levelProblem(levelText, priced.category) : null;
  const presets = priced ? presetsFor(priced.category) : presetsFor("MAJOR");
  const customMs = customAt ? new Date(customAt).getTime() : Number.NaN;
  const expiryValue: ThesisExpiry | null =
    expiry == null
      ? null
      : expiry === "custom"
        ? Number.isFinite(customMs)
          ? { at: new Date(customMs).toISOString() }
          : null
        : { preset: expiry };
  // A stock's presets land inside the US session (exitCondition.ts deadlineFor).
  const deadlineMs = expiryValue ? deadlineFor(expiryValue, clock, priced?.category) : null;
  const windowIssue = priced && deadlineMs != null ? windowProblem(deadlineMs, clock, priced.category) : null;
  const seedText = normalizeLevel(seed);
  const seedIssue = seed.trim() !== "" ? seedProblem(seedText) : null;
  // The side IS the direction (exitCondition.ts directionForStance).
  const direction = stance ? directionForStance(stance) : null;
  const marketReady =
    priced != null &&
    direction != null &&
    levelText != null &&
    level.trim() !== "" &&
    levelIssue == null &&
    deadlineMs != null &&
    windowIssue == null &&
    seedText != null &&
    seed.trim() !== "" &&
    seedIssue == null;
  const headline =
    marketOn && marketReady && priced && direction && levelText && deadlineMs != null
      ? thesisMarketHeadline({ label: priced.label, direction, level: levelText, deadlineMs })
      : null;
  const ready = thesisReady && (!marketOn || marketReady);
  const postLive = ready && !submitting;
  // The custom picker's range: the window, from now, to the minute.
  const marketWindow = THESIS_MARKET_WINDOW[priced?.category ?? "MAJOR"];
  const customMin = localInputValue(Math.ceil((clock + marketWindow.minSec * 1000) / 60_000) * 60_000);
  const customMax = localInputValue(Math.floor((clock + marketWindow.maxSec * 1000) / 60_000) * 60_000);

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

  // ── The market: its clock runs while the section is open; an asset no
  // oracle prices turns it off (with the reason); opening it brings the
  // section into view ──
  useEffect(() => {
    if (!marketOn) return;
    setClock(Date.now());
    const t = window.setInterval(() => setClock(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(t);
  }, [marketOn]);

  useEffect(() => {
    if (!marketOn || !asset || priced) return;
    setMarketOn(false);
    toast(NO_PRICE_SOURCE(asset.ticker));
  }, [marketOn, asset, priced]);

  // The section (or the custom row, or the headline) can push the button
  // under the window's edge: keep it in view. Nothing moves when it fits,
  // and nothing moves as the modal opens (opened from the prompt with the
  // market on, the text box the author types into first stays in view).
  const customShown = marketOn && expiry === "custom";
  const headlineShown = headline != null;
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    const key = `${marketOn}|${customShown}|${headlineShown}`;
    const before = shownKey.current;
    shownKey.current = key;
    if (before == null || before === key) return;
    if (marketOn) postRef.current?.scrollIntoView({ block: "nearest" });
  }, [marketOn, customShown, headlineShown]);

  useEffect(() => {
    if (pinTop == null) return;
    const recentre = () => setPinTop(null);
    window.addEventListener("resize", recentre);
    return () => window.removeEventListener("resize", recentre);
  }, [pinTop]);

  // An armed side falls back by itself (the house two-tap).
  useEffect(() => {
    if (!armedSide) return;
    const t = window.setTimeout(() => setArmedSide(null), SIDE_ARM_MS);
    return () => window.clearTimeout(t);
  }, [armedSide]);

  // ── Search handlers ──
  const pick = (row: SearchRow) => {
    setPicked(toAsset(row));
    setListOpen(false);
    setActiveKey(null);
  };

  /** Clear the pick and search for `next` (what the bar holds now). The
   *  Target and the market's Level were prices of the old asset: both go. */
  const unpick = (next: string) => {
    setPicked(null);
    setTarget("");
    setLevel("");
    setQuery(next);
    setDebounced(next.trim());
    setActiveKey(null);
    setListOpen(true);
  };

  const onSearchChange = (value: string) => {
    if (fromTrade) return;
    if (picked) {
      unpick(value);
      return;
    }
    setQuery(value);
    setListOpen(true);
  };

  const onBarClick = () => {
    if (fromTrade) return;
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
    if (fromTrade || e.nativeEvent.isComposing) return;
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

  // ── The side: two separate buttons, picked deliberately. Arrows move
  // focus only (Enter or Space picks); a held key's repeats are dropped, so
  // one press is one pick ──
  const onStanceKey = (e: ReactKeyboardEvent<HTMLButtonElement>, s: ThesisStance) => {
    if (e.repeat && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    stanceRefs.current[s === "LONG" ? "SHORT" : "LONG"]?.focus();
  };

  /** Once an exit price or a seed is set, the side is part of a market. */
  const sideCommitted = marketOn && (level.trim() !== "" || seed.trim() !== "");

  const onSidePress = (s: ThesisStance) => {
    if (sideLocked || stance === s) {
      setArmedSide(null);
      return;
    }
    if (stance == null || !sideCommitted) {
      setStance(s);
      setArmedSide(null);
      return;
    }
    // Switching a committed side: the first tap arms, the second switches.
    if (armedSide !== s) {
      armedAt.current = performance.now();
      setArmedSide(s);
      return;
    }
    if (performance.now() - armedAt.current < SIDE_GRACE_MS) return;
    setStance(s);
    setArmedSide(null);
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

  // ── Exit price (the level): the Target field's rules, with the category's
  // own decimals (exitCondition.ts LEVEL_DECIMALS) and cap; a keystroke that
  // would break them is not taken ──
  const onLevel = (raw: string) => {
    if (!priced || !/^[\d.,$\s]*$/.test(raw)) return;
    const bare = raw.replace(/[$,\s]/g, "");
    const parts = bare.split(".");
    if (parts.length > 2 || (parts[1]?.length ?? 0) > LEVEL_DECIMALS[priced.category]) return;
    const n = parseUsdInput(raw);
    if (n != null && n > MAX_LEVEL_USD) return;
    setLevel(raw);
  };

  // ── Seed: dollars and cents, at most THESIS_SEED_MAX_USD ──
  const onSeed = (raw: string) => {
    if (!/^[\d.,$\s]*$/.test(raw)) return;
    const bare = raw.replace(/[$,\s]/g, "");
    const parts = bare.split(".");
    if (parts.length > 2 || (parts[1]?.length ?? 0) > SEED_DECIMALS) return;
    const n = parseUsdInput(raw);
    if (n != null && n > THESIS_SEED_MAX_USD) return;
    setSeed(raw);
  };

  // ── The market toggle: blue → green (the section opens) → blue ──
  /** Hold the dialog's top where it is now (see pinTop). */
  const pinDialog = () => {
    const d = dialogRef.current;
    const sc = scrollRef.current;
    if (!d || !sc || pinTop != null) return;
    setPinTop(Math.max(0, d.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop));
  };

  const onMarketToggle = () => {
    if (submitting) return;
    pinDialog();
    if (marketOn) {
      setMarketOn(false);
      return;
    }
    if (asset && !priced) {
      toast(NO_PRICE_SOURCE(asset.ticker));
      return;
    }
    setMarketOn(true);
  };

  /** The first part of the market still missing or out of bounds, as a toast
   *  says it (no caption sits under any control). Null when it is ready. */
  const marketProblem = (): string | null => {
    if (!asset) return null;
    if (!priced) return NO_PRICE_SOURCE(asset.ticker);
    if (level.trim() === "") return "Set the market's exit price in USD.";
    if (levelIssue) return levelProblemCopy(levelIssue, priced.category);
    if (deadlineMs == null) return "Pick when the market ends.";
    if (windowIssue) return windowProblemCopy(windowIssue, priced.category);
    if (seed.trim() === "") return seedProblemCopy("SEED_TOO_SMALL");
    if (seedIssue) return seedProblemCopy(seedIssue);
    return null;
  };

  // ── Post ──
  const submit = async () => {
    if (!asset || !stance || !thesisReady || submitLock.current) return;
    if (marketOn && !marketReady) {
      toast(marketProblem() ?? POST_FAILED);
      return;
    }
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
      // The trade, by what names it: never its figures (the server re-reads it).
      fill: trade && "oid" in trade.trade ? { venue: trade.trade.venue, oid: trade.trade.oid } : null,
      trade:
        trade && "signature" in trade.trade
          ? { source: "spot", signature: trade.trade.signature }
          : trade && "intentId" in trade.trade
            ? { source: "stock", intentId: trade.trade.intentId }
            : null,
      market:
        marketOn && priced && levelText && seedText && expiryValue
          ? {
              exitUsd: levelText,
              expiry: expiryValue,
              seedUsd: seedText,
              source: { category: priced.category, ref: priced.ref },
            }
          : null,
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
    if (fromTrade || submitting) return;
    onClose();
  };

  const liveText =
    !fromTrade && picked == null && debounced
      ? `${rows.length} ${rows.length === 1 ? "result" : "results"} for ${debounced}`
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
        <div
          className={cn("flex min-h-full justify-center p-4", pinTop == null ? "items-center" : "items-start")}
          style={pinTop == null ? undefined : { paddingTop: pinTop }}
        >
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
                    !fromTrade && "cursor-text"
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
                    aria-readonly={fromTrade || undefined}
                    readOnly={fromTrade}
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
                      fromTrade && "cursor-default"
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
                    positionUsd={trade?.sizeUsd ?? null}
                    profitUsd={trade?.sizeUsd != null ? 0 : null}
                  />
                </FitWidth>
              )}

              {/* The side: Bullish / Bearish, or Long / Short from a perp
                  trade (locked to it). Neither is picked until the author
                  picks one; a committed side switches on a second tap. */}
              <div role="radiogroup" aria-label="Side" aria-required="true" className="grid grid-cols-2 gap-3">
                {(["LONG", "SHORT"] as const).map((s) => {
                  const on = stance === s;
                  const Icon = s === "LONG" ? ArrowUp : ArrowDown;
                  const word = stanceWord(s, leveraged);
                  const lockedOut = sideLocked && !on;
                  const isArmed = armedSide === s;
                  const lev = on && leveraged ? leverageLabel(trade?.leverage) : null;
                  return (
                    <button
                      key={s}
                      ref={(el) => {
                        stanceRefs.current[s] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-disabled={lockedOut || undefined}
                      aria-label={isArmed ? `${word}: tap again to switch` : undefined}
                      data-armed={isArmed ? "true" : undefined}
                      tabIndex={stance ? (on ? 0 : -1) : s === "LONG" ? 0 : -1}
                      onClick={() => onSidePress(s)}
                      onKeyDown={(e) => onStanceKey(e, s)}
                      className={cn(
                        "box-border inline-flex h-11 items-center justify-center gap-1.5 rounded-[8px] px-3 text-[13px] font-extrabold uppercase leading-4 tracking-[0.025em] transition-colors",
                        FOCUS,
                        on
                          ? s === "LONG"
                            ? "border-0 bg-[#4ade80] text-[#052e16]"
                            : "border-0 bg-[#fb7185] text-[#4c0519]"
                          : isArmed
                            ? SIDE_ARMED[s]
                            : lockedOut
                              ? "cursor-not-allowed border border-[#232723] bg-[#1e221e] text-[#646c64]"
                              : "border border-[#232723] bg-[#1e221e] text-[#8b938b] hover:text-[#c9d1c9]"
                      )}
                    >
                      <Icon size={13} strokeWidth={2} aria-hidden />
                      {word}
                      {lev && <span className="tabular-nums">{lev}</span>}
                    </button>
                  );
                })}
              </div>

              {/* Entry: the trade's own fill price, read-only. */}
              {trade && (
                <div className="box-border flex h-11 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3">
                  <span className="flex-none text-[13px] font-semibold leading-[18px]" style={{ color: MUTED }}>
                    Entry
                  </span>
                  <span className="min-w-0 flex-1 truncate text-right text-[15px] font-bold leading-5 tabular-nums text-white">
                    {fmtUsd(trade.entryUsd ?? null)}
                  </span>
                </div>
              )}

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

              {/* The market's resolution section: the exit condition the
                  oracle checks, under everything the thesis already has. */}
              {marketOn && (
                <div ref={marketRef} role="group" aria-label="Market" className="flex flex-col gap-4">
                  {/* The asset the market settles on: the thesis's own, read-only. */}
                  <div className="box-border flex h-11 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3">
                    <span
                      className="flex-none text-[13px] font-semibold leading-[18px]"
                      style={{ color: priced ? MUTED : "#646c64" }}
                    >
                      Asset
                    </span>
                    <span className="min-w-0 flex-1 truncate text-right text-[15px] font-bold leading-5 text-white">
                      {priced ? priced.label : ""}
                    </span>
                    {moneyMode === "PLAY" && (
                      <span className="flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]">Play money</span>
                    )}
                  </div>

                  {/* Exit: the price the oracle compares at the deadline, in
                      USD, the author's resolution target. */}
                  <label
                    className={cn(
                      "box-border flex h-11 min-w-0 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3",
                      priced ? FIELD_FOCUS : "cursor-not-allowed"
                    )}
                  >
                    <span
                      className="flex-none text-[13px] font-semibold leading-[18px]"
                      style={{ color: priced ? MUTED : "#646c64" }}
                    >
                      Exit
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Exit price"
                      aria-invalid={levelIssue != null || undefined}
                      autoComplete="off"
                      disabled={!priced}
                      value={level}
                      onChange={(e) => onLevel(e.target.value)}
                      className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[15px] font-bold leading-5 tabular-nums text-white outline-none disabled:cursor-not-allowed"
                    />
                    {priced && (
                      <span className="flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]">USD</span>
                    )}
                  </label>

                  {/* The deadline: a preset, or a custom date and time. */}
                  <div
                    role="radiogroup"
                    aria-label="Market ends"
                    aria-required="true"
                    className="grid gap-3"
                    style={{ gridTemplateColumns: `repeat(${presets.length + 1}, minmax(0, 1fr))` }}
                  >
                    {[...presets.map((p) => ({ key: p.key as ThesisExpiryPreset | "custom", label: p.label })), { key: "custom" as const, label: "Custom" }].map(
                      (opt, i, all) => {
                        const on = expiry === opt.key;
                        return (
                          <button
                            key={opt.key}
                            ref={(el) => {
                              expiryRefs.current[opt.key] = el;
                            }}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            tabIndex={expiry ? (on ? 0 : -1) : i === 0 ? 0 : -1}
                            onClick={() => setExpiry(opt.key)}
                            onKeyDown={(e) =>
                              radioKey(e, all.map((o) => o.key), expiry ?? all[0].key, (next) => {
                                setExpiry(next);
                                expiryRefs.current[next]?.focus();
                              })
                            }
                            className={cn(CHOICE, FOCUS, on ? CHOICE_ON : CHOICE_OFF)}
                          >
                            {opt.label}
                          </button>
                        );
                      }
                    )}
                  </div>
                  {expiry === "custom" && (
                    <label className={cn("box-border flex h-11 min-w-0 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3", FIELD_FOCUS)}>
                      <span className="flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]">Ends</span>
                      <input
                        type="datetime-local"
                        aria-label="Market ends at"
                        aria-invalid={windowIssue != null || undefined}
                        step={60}
                        min={customMin}
                        max={customMax}
                        value={customAt}
                        onChange={(e) => setCustomAt(e.target.value)}
                        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[15px] font-bold leading-5 tabular-nums text-white outline-none [color-scheme:dark]"
                      />
                    </label>
                  )}

                  {/* Seed: the author's opening YES liquidity, in USD. */}
                  <label
                    className={cn(
                      "box-border flex h-11 min-w-0 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3",
                      FIELD_FOCUS
                    )}
                  >
                    <span className="flex-none text-[13px] font-semibold leading-[18px]" style={{ color: MUTED }}>
                      Seed
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Seed"
                      aria-invalid={seedIssue != null || undefined}
                      autoComplete="off"
                      placeholder={THESIS_SEED_SUGGESTED_USD.toLocaleString("en-US")}
                      value={seed}
                      onChange={(e) => onSeed(e.target.value)}
                      className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[15px] font-bold leading-5 tabular-nums text-white outline-none placeholder:font-medium placeholder:text-[#8b938b]"
                    />
                    <span className="flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]">USD</span>
                  </label>

                  {/* The opening odds: fifty-fifty, the seed on YES. */}
                  <div className="box-border flex h-11 items-center gap-[10px] rounded-[8px] border border-[#232723] bg-[#151815] px-3">
                    <span className="flex-none text-[13px] font-semibold leading-[18px]" style={{ color: MUTED }}>
                      Opens
                    </span>
                    <span className="flex min-w-0 flex-1 items-center justify-end gap-4 text-[15px] font-bold leading-5 tabular-nums">
                      <span style={{ color: GREEN }}>
                        YES {Math.round(THESIS_MARKET_OPENING_YES * 100)}%
                        {seedText && !seedIssue && seed.trim() !== "" && ` · ${fmtLevelUsd(seedText)}`}
                      </span>
                      <span style={{ color: ROSE }}>NO {Math.round((1 - THESIS_MARKET_OPENING_YES) * 100)}%</span>
                    </span>
                  </div>

                  {/* The market's headline, generated from the condition once
                      it is whole: the one line the market is known by. */}
                  {headline && (
                    <div className="box-border flex min-h-11 items-center rounded-[10px] border border-[#232723] bg-[#151815] px-[23px] py-3 text-[14px] font-bold leading-5 tabular-nums text-white"
                    >
                      {headline}
                    </div>
                  )}
                </div>
              )}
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
                  // scroll-mb: kept in view with the footer's 20 px and the
                  // dialog's border under it (the market section's scroll).
                  "box-border inline-flex h-11 min-w-0 flex-1 scroll-mb-[21px] items-center justify-center gap-2 rounded-[8px] border-0 px-4 text-[15px] font-extrabold leading-5 tracking-[-0.025em]",
                  FOCUS,
                  ready ? "bg-[#22c55e] text-black" : "bg-[#232723] text-[#8b938b]",
                  postLive ? "cursor-pointer hover:brightness-110" : submitting ? "cursor-progress" : "cursor-not-allowed"
                )}
              >
                {submitting && <Loader2 size={16} strokeWidth={2.5} aria-hidden className="animate-spin" />}
                {marketOn ? "Create Market Thesis" : "Post Thesis"}
              </button>
              {/* The market toggle: blue (add), green (on), grey (this asset
                  has no price source). Its tooltip shows on hover and on
                  keyboard focus, above the square. */}
              <span className="group relative inline-flex flex-none">
                <button
                  type="button"
                  aria-label={marketOn ? "Remove the market" : "Add a market"}
                  aria-pressed={marketable ? marketOn : undefined}
                  aria-disabled={!marketable || submitting || undefined}
                  aria-describedby={!marketOn && marketable ? tipId : undefined}
                  onClick={onMarketToggle}
                  className={cn(
                    "box-border inline-flex h-11 w-11 flex-none items-center justify-center rounded-[8px] border p-0 transition",
                    FOCUS,
                    marketOn ? MARKET_LOOK.on : marketable ? MARKET_LOOK.add : MARKET_LOOK.none,
                    marketable && !submitting && "cursor-pointer"
                  )}
                >
                  <HollowDollarIcon size={30} />
                </button>
                {!marketOn && marketable && (
                  <span
                    id={tipId}
                    role="tooltip"
                    className="pointer-events-none absolute bottom-[calc(100%+8px)] right-0 z-20 hidden whitespace-nowrap rounded-[10px] border border-[#2c322c] bg-[#151815] px-[14px] py-[10px] text-[12px] font-semibold leading-4 text-white shadow-[0_12px_32px_rgba(0,0,0,0.6)] group-hover:block group-has-[:focus-visible]:block"
                  >
                    Add market
                  </span>
                )}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
