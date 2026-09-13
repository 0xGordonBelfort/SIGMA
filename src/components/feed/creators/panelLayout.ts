// panelLayout — the state model for the CENTER-COLUMN docking station.
//
// Founder 2026-08-27: this is a SECONDARY dock that lives only in the
// feed's center column, between the left nav and the right-side Docking
// Station. It does not touch, extend or replace <DockStation/>; the
// right-hand column is untouched by every line in this directory.
//
// The model is deliberately the same shape the reference app persists
// (`columns: Panel[][]`) rather than a recursive tree: the workspace is
// capped at 2 columns x 2 rows, so a tree buys nothing but recursion.
//
//   columns[c][r]  — column c, row r
//   split right    — push a new column      (cap MAX_COLS)
//   split bottom   — push into that column  (cap MAX_ROWS)
//
// Pure TS, no JSX, no React: server- and client-safe, so the default
// state can be rendered during SSR and the stored state swapped in after
// mount (see CreatorsWorkspace — the hydration gate is load-bearing).

export const MAX_COLS = 2;
export const MAX_ROWS = 2;

/** localStorage key. Versioned so a model change can't crash on old data. */
export const WORKSPACE_STORAGE_KEY = "sigma:creators-workspace:v1";

export type PanelTab = "tokens" | "alerts" | "leaderboard" | "feed";

export const PANEL_TABS: ReadonlyArray<readonly [PanelTab, string]> = [
  ["tokens", "Tokens"],
  ["alerts", "Alerts"],
  ["leaderboard", "Leaderboard"],
  ["feed", "Feed"],
] as const;

/** The chip rail under each panel's tab row. The chip set is per-TAB, and
 *  a panel remembers one chip per tab so switching Tokens -> Feed -> Tokens
 *  lands back on the list you were reading. */
export const PANEL_CHIPS: Record<
  PanelTab,
  ReadonlyArray<readonly [string, string]>
> = {
  // FOMO's exact rail, in FOMO's order (founder 2026-08-28: "match those
  // screenshots"). No chain filters — the chain is deliberately invisible
  // on this board now, so filtering by it would contradict the row.
  //
  // ⚠️ THREE OF THESE HAVE NO DATA SOURCE for external tokens, and that is
  // stated here rather than discovered later:
  //   watchlist  REAL — the local favourites store
  //   trending   REAL — 24h volume, descending
  //   crypto     NO SOURCE — MarketToken has no category/sector field
  //   mostheld   NO SOURCE — DexScreener does not report holder counts
  //   graduated  NO SOURCE — "graduated" is a SIGMA bonding-curve lifecycle
  //              state; a token already trading on Raydium never had one
  //   sigmadex   NO SOURCE YET — see below. Founder-requested 2026-08-28.
  // The four unbacked chips render an empty state naming what is missing
  // instead of silently showing nothing or inventing rows.
  //
  // ── WHY "Sigma DEX" SHIPS UNBACKED RATHER THAN FILTERING ──
  // Founder 2026-08-28: "The Live Tokens board must have a Sigma DEX filter
  // or chip so users can see only tokens native to our own DEX and liquidity
  // pools." The chip is here. The filter cannot be, yet, and the reason is
  // arithmetic rather than opinion:
  //
  //   • This board reads MarketToken and ONLY MarketToken (/api/market-tokens
  //     says so in its own header). That table is written exclusively by the
  //     DexScreener sweep, so every row in it is by construction a token
  //     trading on an EXTERNAL venue.
  //   • sigma-dex is not deployed to mainnet — a live getAccountInfo for
  //     3bEepHPc…aMg on mainnet-beta returns null. It IS deployed on devnet
  //     (redeployed 2026-09-13 at slot 497855189 under a new id — see
  //     docs/KEY-MIGRATION.md), but with NO pools: the single pool it used to
  //     have belongs to the stranded old id and did not migrate.
  //     TokenLaunch has 0 rows.
  //   • So the set "tokens native to our own DEX" is presently empty, and the
  //     intersection of that set with this board is empty twice over.
  //
  // ⚠️ DO NOT ADD A `case "sigmadex"` TO TokensPanel.view() TO "FIX" THIS.
  // view() has no case for the unbacked chips; their honesty depends entirely
  // on the UNBACKED gate returning FIRST. A sigmadex case that falls through
  // to `default` renders the volume-sorted Trending list — i.e. it would
  // present ~91 external DexScreener tokens to users as Sigma-native. The
  // chip becomes real when a Sigma pool exists AND the board can see it, not
  // before. See TokensPanel's UNBACKED entry for the user-facing wording.
  tokens: [
    ["watchlist", "Watchlist"],
    ["crypto", "Crypto"],
    ["trending", "Trending"],
    ["mostheld", "Most held"],
    ["graduated", "Graduated"],
    ["sigmadex", "Sigma DEX"],
  ],
  // METRICS, not time ranges. The reference app's leaderboard rail is
  // 24H / 7D / 30D / ALL, and we cannot honour that: nothing in this
  // schema stores token history (PredictionPriceSnapshot is the only
  // time-series table and it belongs to markets). Shipping 7D and 30D
  // chips over a `change24h` column would put three dead controls on a
  // panel and quietly relabel one day's move as a month's. Ranking by
  // metric is the same gesture over data that actually exists.
  leaderboard: [
    ["mcap", "Market Cap"],
    ["volume", "24h Volume"],
    ["gainers", "Gainers"],
    ["liquidity", "Liquidity"],
  ],
  feed: [
    ["trending", "Trending"],
    ["foryou", "For You"],
    ["following", "Following"],
  ],
  alerts: [
    ["all", "All"],
    ["armed", "Armed"],
    ["triggered", "Triggered"],
  ],
};

/** The chip a panel opens on.
 *
 *  NOT simply the first in the rail: FOMO's rail reads Watchlist · Crypto ·
 *  Trending · Most held · Graduated but opens on TRENDING, because an empty
 *  watchlist is a poor first impression of a discovery board. The order is
 *  theirs; the landing chip is theirs too. */
const DEFAULT_CHIP: Partial<Record<PanelTab, string>> = {
  tokens: "trending",
};

export function defaultChip(tab: PanelTab): string {
  return DEFAULT_CHIP[tab] ?? PANEL_CHIPS[tab][0][0];
}

export type Panel = {
  id: string;
  tab: PanelTab;
  /** One remembered chip per tab. Partial: unvisited tabs fall back to
   *  defaultChip() rather than storing every key up front. */
  chips: Partial<Record<PanelTab, string>>;
};

export type WorkspaceState = {
  columns: Panel[][];
};

/** The SSR state. Its id is a constant, not a timestamp — a generated id
 *  here would differ between server and client and mismatch on hydrate. */
export const DEFAULT_STATE: WorkspaceState = {
  columns: [[{ id: "panel-root", tab: "tokens", chips: {} }]],
};

let seq = 0;
/** Ids are only ever minted from a user gesture (a split), which is always
 *  post-mount — so Date.now() here can never reach the SSR pass. */
function newId(): string {
  seq += 1;
  return `panel-${Date.now().toString(36)}-${seq}`;
}

export function panelCount(s: WorkspaceState): number {
  return s.columns.reduce((n, col) => n + col.length, 0);
}

export function canSplitRight(s: WorkspaceState): boolean {
  return s.columns.length < MAX_COLS;
}

export function canSplitBottom(s: WorkspaceState, colIdx: number): boolean {
  const col = s.columns[colIdx];
  return !!col && col.length < MAX_ROWS;
}

/** A split opens a FRESH panel rather than cloning the source. Cloning
 *  would put the same list on screen twice, which is never what the
 *  gesture means; the new panel opens on the first tab the source is not
 *  already showing so the split is immediately useful. */
function freshPanel(after: Panel): Panel {
  const next =
    PANEL_TABS.find(([k]) => k !== after.tab)?.[0] ?? "tokens";
  return { id: newId(), tab: next, chips: {} };
}

export function splitRight(s: WorkspaceState, colIdx: number): WorkspaceState {
  if (!canSplitRight(s)) return s;
  const source = s.columns[colIdx]?.[0];
  if (!source) return s;
  const columns = s.columns.map((c) => c.slice());
  columns.splice(colIdx + 1, 0, [freshPanel(source)]);
  return { columns };
}

export function splitBottom(
  s: WorkspaceState,
  colIdx: number,
  rowIdx: number
): WorkspaceState {
  if (!canSplitBottom(s, colIdx)) return s;
  const source = s.columns[colIdx]?.[rowIdx];
  if (!source) return s;
  const columns = s.columns.map((c) => c.slice());
  columns[colIdx].splice(rowIdx + 1, 0, freshPanel(source));
  return { columns };
}

/** Closing the last panel is refused, not silently allowed — an empty
 *  workspace has no affordance to get a panel back. */
export function closePanel(
  s: WorkspaceState,
  colIdx: number,
  rowIdx: number
): WorkspaceState {
  if (panelCount(s) <= 1) return s;
  const columns = s.columns.map((c) => c.slice());
  columns[colIdx]?.splice(rowIdx, 1);
  return { columns: columns.filter((c) => c.length > 0) };
}

function mapPanel(
  s: WorkspaceState,
  id: string,
  fn: (p: Panel) => Panel
): WorkspaceState {
  return {
    columns: s.columns.map((col) => col.map((p) => (p.id === id ? fn(p) : p))),
  };
}

export function setPanelTab(
  s: WorkspaceState,
  id: string,
  tab: PanelTab
): WorkspaceState {
  return mapPanel(s, id, (p) => ({ ...p, tab }));
}

export function setPanelChip(
  s: WorkspaceState,
  id: string,
  chip: string
): WorkspaceState {
  return mapPanel(s, id, (p) => ({
    ...p,
    chips: { ...p.chips, [p.tab]: chip },
  }));
}

export function chipFor(p: Panel): string {
  return p.chips[p.tab] ?? defaultChip(p.tab);
}

/* ── Persistence ──────────────────────────────────────────────────────
 * Read is TOTAL: any malformed, truncated or out-of-date payload returns
 * null and the caller keeps DEFAULT_STATE. A workspace layout is a
 * convenience, never worth throwing a render over. */

export function readStored(): WorkspaceState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const cols = (parsed as { columns?: unknown }).columns;
    if (!Array.isArray(cols) || cols.length === 0) return null;

    const validTabs = new Set(PANEL_TABS.map(([k]) => k));
    const columns: Panel[][] = [];
    for (const col of cols.slice(0, MAX_COLS)) {
      if (!Array.isArray(col)) continue;
      const out: Panel[] = [];
      for (const raw2 of col.slice(0, MAX_ROWS)) {
        if (!raw2 || typeof raw2 !== "object") continue;
        const p = raw2 as Partial<Panel>;
        if (typeof p.id !== "string" || !p.id) continue;
        if (typeof p.tab !== "string" || !validTabs.has(p.tab as PanelTab)) continue;
        out.push({
          id: p.id,
          tab: p.tab as PanelTab,
          chips:
            p.chips && typeof p.chips === "object"
              ? (p.chips as Partial<Record<PanelTab, string>>)
              : {},
        });
      }
      if (out.length) columns.push(out);
    }
    return columns.length ? { columns } : null;
  } catch {
    return null;
  }
}

export function writeStored(s: WorkspaceState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* quota / private mode — the layout just won't persist. */
  }
}
