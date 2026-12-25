// THE POST-TRADE PROMPT: after a trade succeeds, one toast in the top-right
// corner offers "Add thesis" and "Add market" about what was just traded. The
// same words and the same behaviour on every trade type (perps, spot, NFT).
//
// Every success path calls promptAfterTrade() with one small description of
// the trade (PostTrade). Nothing here decides whether a trade succeeded: a
// caller calls this only on its own success path, never on a failure, a
// refusal or a sample fill.
//
//   • One trade, one prompt: a trade's id is remembered, and the same id never
//     prompts twice (a retried confirm, a late fill reported again).
//   • Never a stack: a new prompt takes the place of the one on screen.
//   • "Add thesis" opens the existing Create Thesis: from a perps fill, the
//     fill door (the perp picked, the fill's entry and size in the bubble);
//     otherwise with the traded asset already picked.
//   • "Add market" opens the existing thesis-market composer on the asset's
//     token page, with a question and a side filled in. Only an asset that
//     HAS such a page (a Sigma launch) gets the action: a perp, a stock and an
//     NFT collection have no market-creation surface today, and a button that
//     leads nowhere is not offered.
//
//   • A surface with its own after-trade screen holds the toast off while it
//     is up (holdPostTradePrompt): the phone token page shows the same two
//     actions on that screen, so the toast would say them twice. A trade
//     that lands while held is remembered like any other, and never prompts
//     later.
//
// The shell registers the host (registerPostTradeHost: the toast and the two
// doors) from ThesisComposeProvider. With no host (a preview route outside
// the shell), nothing is shown. This module imports nothing, so it can be
// called from hooks and plain modules alike, and tested alone.

export type PostTradeKind = "perp" | "spot" | "nft";

// The thesis shapes the prompt carries (ThesisAsset, ThesisFill and
// ThesisStance in ./types), spelled out here so this module imports nothing.
// ThesisComposeProvider hands them to Create Thesis's doors, so the compiler
// checks there that each still fits its counterpart.
export type PromptStance = "LONG" | "SHORT";
export type PromptChain = "solana" | "base" | "bnb" | "robinhood" | "ethereum" | "hyperevm";

export interface PromptAsset {
  assetClass: "MEME" | "STOCK" | "PERP" | "NFT";
  key: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: PromptChain | null;
}

export interface PromptFill {
  venue: "hl-testnet";
  oid: number;
  coin: string;
  side: PromptStance;
  entryUsd: number;
  sizeUsd: number;
  /** What the trade was set up with: its leverage, and the take profit the
   *  venue took with the order, which is where its thesis gets out. Null, or
   *  left out, where there is none. */
  leverage?: number | null;
  takeProfitUsd?: number | null;
}

/** What every success path hands the prompt. */
export interface PostTrade {
  kind: PostTradeKind;
  /** The trade's own id: the venue's order id, the transaction signature or
   *  hash, the order intent's id. One id, one prompt. */
  id: string;
  /** The asset as Create Thesis draws it. */
  asset: PromptAsset;
  /** The trade's direction: a buy or a mint is LONG. */
  side: PromptStance;
  /** A perps fill: "Add thesis" opens Create Thesis from it. */
  fill?: PromptFill | null;
}

/** What "Add market" fills the token page's thesis-market composer with. */
export interface MarketPrefill {
  /** The token page's mint (TradeViewV2 ?v2=). */
  mint: string;
  question: string;
  side: "YES" | "NO";
}

export interface PromptAction {
  label: string;
  onClick: () => void;
}

/** What the shell provides. `show` puts the toast up and returns a function
 *  that takes it down (calling it twice does nothing more). */
export interface PostTradeHost {
  show: (text: string, actions: PromptAction[]) => () => void;
  addThesis: (trade: PostTrade) => void;
  addMarket: (market: MarketPrefill) => void;
}

export const ADD_THESIS = "Add thesis";
export const ADD_MARKET = "Add market";

/** How many trade ids are remembered: plenty for one session. */
const SEEN_MAX = 200;

let host: PostTradeHost | null = null;
let dismissCurrent: (() => void) | null = null;
const seen = new Set<string>();
let pendingMarket: MarketPrefill | null = null;
let holds = 0;

/** Hold the toast off for as long as a surface shows its own after-trade
 *  screen. Returns the release (calling it twice does nothing more). */
export function holdPostTradePrompt(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
  };
}

/** The shell's host. Returns the unregister function. */
export function registerPostTradeHost(h: PostTradeHost): () => void {
  host = h;
  return () => {
    if (host !== h) return;
    host = null;
    dismissCurrent?.();
    dismissCurrent = null;
  };
}

const STANCES: readonly string[] = ["LONG", "SHORT"];
const KINDS: readonly string[] = ["perp", "spot", "nft"];

/** The market an asset's token page can hold, or null when it has no page
 *  with a thesis-market composer (everything but a Sigma launch). */
export function marketFor(trade: PostTrade): MarketPrefill | null {
  if (trade.asset.assetClass !== "MEME" || !trade.asset.key) return null;
  const ticker = trade.asset.ticker.trim() || trade.asset.name.trim();
  return {
    mint: trade.asset.key,
    // The token page's composer opens a market for three days unless told
    // otherwise (POST /api/launchpad/[mint]/thesis-markets).
    question: `Will ${ticker} trade ${trade.side === "SHORT" ? "lower" : "higher"} in 3 days?`,
    side: "YES",
  };
}

/** Show the prompt for a trade that succeeded. Returns whether it was shown:
 *  false with no host, for a malformed trade, or for a trade already
 *  prompted. Never throws: a trade's own success path calls it. */
export function promptAfterTrade(trade: PostTrade): boolean {
  try {
    const h = host;
    if (!h || !trade || !KINDS.includes(trade.kind) || !STANCES.includes(trade.side)) return false;
    if (typeof trade.id !== "string" || trade.id.trim() === "") return false;
    if (!trade.asset || typeof trade.asset.key !== "string" || trade.asset.key.trim() === "") return false;
    if (trade.kind === "perp" && !trade.fill) return false;
    const key = `${trade.kind}:${trade.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value as string);
    // Held: the surface that holds it is showing this trade's actions itself.
    if (holds > 0) return false;

    dismissCurrent?.();
    dismissCurrent = null;
    let dismiss: () => void = () => {};
    const act = (fn: () => void) => () => {
      dismiss();
      try {
        fn();
      } catch {
        // A door that fails says so itself (Create Thesis toasts its own
        // failure); the prompt is gone either way.
      }
    };
    const actions: PromptAction[] = [{ label: ADD_THESIS, onClick: act(() => h.addThesis(trade)) }];
    const market = marketFor(trade);
    if (market) actions.push({ label: ADD_MARKET, onClick: act(() => h.addMarket(market)) });
    const ticker = trade.asset.ticker.trim() || trade.asset.name.trim() || trade.asset.key;
    const down = h.show(ticker, actions);
    dismiss = () => {
      down();
      if (dismissCurrent === dismiss) dismissCurrent = null;
    };
    dismissCurrent = dismiss;
    return true;
  } catch {
    return false;
  }
}

/** Said on window when a prefill is set, for a token page already open. */
export const PENDING_MARKET_EVENT = "sigma:thesis-market-prefill";

/** Hand the token page's composer its prefill (set by "Add market" just
 *  before it opens the page). A page already showing that token hears it by
 *  PENDING_MARKET_EVENT; a page that mounts next takes it on mount. */
export function setPendingMarket(m: MarketPrefill): void {
  pendingMarket = m;
  const w = (globalThis as { window?: EventTarget }).window;
  if (w) w.dispatchEvent(new Event(PENDING_MARKET_EVENT));
}

/** The prefill waiting for this mint's token page, taken once. */
export function takePendingMarket(mint: string): MarketPrefill | null {
  const m = pendingMarket;
  if (!m || m.mint !== mint) return null;
  pendingMarket = null;
  return m;
}

/** Tests only: forget every remembered trade, the host and the prefill. */
export function resetPostTradePromptForTests(): void {
  host = null;
  dismissCurrent = null;
  seen.clear();
  pendingMarket = null;
  holds = 0;
}
