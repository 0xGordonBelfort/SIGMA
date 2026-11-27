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

/** localStorage key. Versioned so a model change can't crash on old data.
 *
 *  ⚠️ v1 → v2 ON PURPOSE (founder 2026-10-09, the Memes/Stocks/NFTs pass).
 *  The tab union below was `tokens | alerts | leaderboard | feed` and is now
 *  `memes | stocks | nfts` — NOT ONE OF THE OLD KEYS SURVIVES. readStored()
 *  does validate tabs and would have dropped the unknown ones, but that path
 *  leaves a stored workspace as a column of zero valid panels, which it then
 *  reports as `null`-but-only-sometimes depending on how the user had split.
 *  Bumping the key sheds every v1 layout cleanly in one step instead of
 *  relying on the validator to unpick it panel by panel. The old value is
 *  left in localStorage rather than removed: it costs a few hundred bytes and
 *  a user who downgrades gets their layout back.
 *
 *  ⚠️ AND IT IS CURRENTLY INERT, WHICH IS A SEPARATE BUG — FOUND, NOT FIXED.
 *  Nothing calls readStored() or writeStored(). CreatorsWorkspace imports
 *  both and declares the `hydrated` flag its own header describes, and then
 *  never uses any of the three, so no workspace layout has ever been
 *  persisted and there are no v1 payloads in the wild for this bump to shed.
 *  The bump is still right — it is the correct migration for the key the
 *  moment persistence is wired — but do not read "versioned" below as
 *  evidence that saving works. Wiring it is out of this pass's scope
 *  (founder 2026-10-09: "still design only on anything not in this list").
 *
 *  This is NOT the same hazard as a dock module id — see the note on
 *  PANEL_TABS. */
export const WORKSPACE_STORAGE_KEY = "sigma:creators-workspace:v2";

/** The centre column's TOP-LEVEL choices (founder 2026-10-09):
 *  "Memes, Stocks, NFTs top-level choices with their sub-filters."
 *
 *  Each one carries its own chip rail below (PANEL_CHIPS), and a panel
 *  remembers one chip per tab, so Memes → Stocks → Memes lands back on the
 *  list you were reading.
 *
 *  ⚠️ THESE ARE NOT DOCK MODULE IDS, and the rule that governs those does not
 *  govern these. A DockModuleId is re-filtered through isDockModuleId() by
 *  GET /api/me/dock, so renaming one silently deletes it from every saved
 *  UserDockConfig — which is why the right-hand dock RETITLES and never
 *  re-ids. These keys are local-only (one localStorage blob, this file's
 *  WORKSPACE_STORAGE_KEY) and nothing server-side stores them, so renaming
 *  them costs exactly one storage-key bump, which is the line above. */
export type PanelTab = "memes" | "stocks" | "nfts";

export const PANEL_TABS: ReadonlyArray<readonly [PanelTab, string]> = [
  ["memes", "Memes"],
  ["stocks", "Stocks"],
  ["nfts", "NFTs"],
] as const;

/** The chip rail under each panel's tab row. The chip set is per-TAB, and
 *  a panel remembers one chip per tab so switching Memes -> NFTs -> Memes
 *  lands back on the list you were reading.
 *
 *  Chip keys are namespaced BY TAB, not globally — `trending` under Memes and
 *  `trending` under Stocks are different stored values and mean different
 *  sorts over different boards. */
export const PANEL_CHIPS: Record<
  PanelTab,
  ReadonlyArray<readonly [string, string]>
> = {
  // ── MEMES ── the board this directory was built for: REAL multi-chain
  // market data from /api/market-tokens (the MarketToken table the
  // DexScreener sweep materialises). Founder order, 2026-10-09: "Trending,
  // Watchlist, Most Held, New Pairs with the Sigma-versus-global dropdown,
  // and Alerts."
  //
  // No chain filters. The chain is deliberately invisible on this board
  // (founder 2026-08-28 — see the standing decision at TokenRow.tsx:42), so
  // filtering by it would contradict the row.
  //
  // ⚠️ WHAT IS REAL AND WHAT IS NOT, chip by chip:
  //   trending   REAL — 24h volume, descending.
  //   watchlist  REAL — the local favourites store (sigma:dex-favorites),
  //              read by the row's own `chain:address` key.
  //   mostheld   NO SOURCE — DexScreener does not report holder counts, and
  //              nothing else on this board knows them. Renders an empty
  //              state that says so. Kept from the v1 rail unchanged.
  //   newpairs   REAL — MarketToken.pairCreatedAt, which /api/market-tokens
  //              has always served and this column used to throw away in its
  //              mapper. Threaded through in useWorkspaceTokens now.
  //   alerts     REAL — the SAME store the bells write, rendered by the
  //              existing AlertsPanel. It is a chip rather than a top-level
  //              tab now: alerts are about tokens, so they belong under the
  //              token board rather than beside it.
  //
  // ── THE NEW PAIRS DROPDOWN: SIGMA vs GLOBAL ──
  // Founder 2026-10-09 asked for both, world icon for global and the Sigma
  // symbol for Sigma-only. The control is real; the SIGMA SIDE OF IT HAS NO
  // SOURCE ON THIS FEED, for the same arithmetic reason the v1 "Sigma DEX"
  // chip had none:
  //
  //   • This board reads MarketToken and ONLY MarketToken
  //     (/api/market-tokens says so in its own header). That table is written
  //     exclusively by the DexScreener sweep, so every row in it is by
  //     construction a token trading on an EXTERNAL venue — which is also why
  //     marketTokenToDexRow hardcodes `isSigma: false`.
  //   • sigma-dex is not deployed to mainnet; it IS on devnet (redeployed
  //     2026-09-13, see docs/KEY-MIGRATION.md) with NO pools, and TokenLaunch
  //     has 0 rows.
  //   • So "new Sigma pairs" is an empty set, and its intersection with this
  //     feed is empty twice over.
  //
  // ⚠️ DO NOT "FIX" THE SIGMA OPTION BY LETTING IT FALL THROUGH to the global
  // list. That would present external DexScreener pairs to users as newly
  // launched SIGMA pairs — the single most expensive lie this board could
  // tell. It renders an empty state naming the missing source instead, and it
  // becomes real when a Sigma pool exists AND this feed can see it.
  memes: [
    ["trending", "Trending"],
    ["watchlist", "Watchlist"],
    ["mostheld", "Most held"],
    ["newpairs", "New pairs"],
    ["alerts", "Alerts"],
  ],

  // ── STOCKS ── CHROME OVER A FIXTURE, by explicit founder instruction
  // (2026-10-09): "Stocks ships as chrome with mock data — a fixture set of
  // equity tickers — until the Pyth API is piped in."
  //
  // The tickers, names, issuers and mints are REAL (the 65 `class: "equity"`
  // rows of PUMP_PAIRS); the price and the move are SAMPLE and the board says
  // so in a banner derived from the rows it drew. See
  // src/lib/stocks/equityFixture.ts, whose header states exactly what has to
  // happen for the figures to become real.
  //
  //   all        REAL ordering (alphabetical by ticker) over sample figures.
  //   trending   SAMPLE ordering — biggest absolute mover first. It is a real
  //              sort of a fake column, which is why the banner matters.
  //   watchlist  REAL — the docking station ticket's ★ writes `solana:<mint>`
  //              (a Stocks row's own key, handed to the ticket as its
  //              favoriteKey — the row itself carries no star, as no Memes
  //              row does) into the same sigma:dex-favorites store the DEX
  //              board reads, so this one chip survives the fixture entirely.
  stocks: [
    ["all", "All"],
    ["trending", "Trending"],
    ["watchlist", "Watchlist"],
  ],

  // ── NFTS ── REAL Collection rows via GET /api/marketplace/collections
  // (the same useCollections() the dock's Collections module reads — reused,
  // not re-implemented).
  //
  // ⚠️ FOUR OF THESE SEVEN HAVE NO SOURCE, and each says which:
  //   all        REAL — every collection we can see. Today that is the Sigma
  //              set, because `global` has no indexer (below); the panel says
  //              so above the rows rather than implying the mix is complete.
  //   sigma      REAL — the Collection table IS Sigma's own registry. Every
  //              row in it was created here.
  //   global     NO SOURCE — nothing indexes external marketplaces (Magic
  //              Eden, Tensor, OpenSea). There is no table, no sweep and no
  //              adapter; this is not a filter that happens to match nothing.
  //   trending   NO SOURCE — ranking needs volume or a floor history, and the
  //              route returns `vol24hUsd: null` and `change24hPct: null` BY
  //              CONSTRUCTION ("a 24h change needs a price history that does
  //              not exist, and 0% would read as 'flat', which is a claim").
  //   watchlist  REAL — stars write `collection:<slug>` into
  //              sigma:dex-favorites, so the chip genuinely filters.
  //   alerts     NO SOURCE — AlertRow.subjectKind is `"TOKEN" | "MARKET"`
  //              (src/components/alerts/useAlerts.ts:20). There is no
  //              collection subject and no floor to watch, so showing the
  //              token alert list here would answer a question nobody asked.
  //   404s       NO SOURCE — see below.
  //
  // ── WHY 404s IS A LABEL WITHOUT A LIST ──
  // A 404 collection is one PEGGED to a token, and THE PEG DOES NOT EXIST IN
  // THE SCHEMA: nothing links a Collection row to a token. The collections
  // route proves it in its own code — it passes `pegged: false` to
  // classifyCollection and explains that the peg resolver is "deliberately NOT
  // consulted here", recording the narrowing rather than hiding it.
  //
  // ⚠️ THE ROUTE WILL HAPPILY ANSWER `?category=404`, and that is the trap.
  // It classifies by HEURISTIC over supply, trait-layer names and the
  // collection's name — so passing 404 returns rows that merely look like
  // 404s, under a label that asserts a peg they do not have. The subcategory
  // therefore names the missing peg instead of querying for it.
  nfts: [
    ["all", "All"],
    ["sigma", "Sigma"],
    ["global", "Global"],
    ["trending", "Trending"],
    ["watchlist", "Watchlist"],
    ["alerts", "Alerts"],
    ["404s", "404s"],
  ],
};

/** The chip a panel opens on.
 *
 *  Every rail now LEADS with the chip it should open on (Memes → Trending,
 *  Stocks → All, NFTs → All), so this table is empty and defaultChip() falls
 *  through to the first chip in the rail. It is kept rather than deleted
 *  because the two are genuinely different decisions: the v1 rail opened on
 *  Trending while READING "Watchlist · Crypto · Trending", since an empty
 *  watchlist is a poor first impression of a discovery board. The moment an
 *  order and a landing chip disagree again, this is where that is said. */
const DEFAULT_CHIP: Partial<Record<PanelTab, string>> = {};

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
  columns: [[{ id: "panel-root", tab: "memes", chips: {} }]],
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
    PANEL_TABS.find(([k]) => k !== after.tab)?.[0] ?? "memes";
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
