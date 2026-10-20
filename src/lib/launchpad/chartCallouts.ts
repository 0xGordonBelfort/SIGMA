// Chart callouts — the PFP "callout" bubbles scattered across a token's
// price chart (Pump.fun style). Each callout is one user's call on the token
// at a point in time. The bubble's on-chart POSITION (x = time, y = price)
// and the market-cap-at-call are resolved inside the chart engine from the
// candle the bubble is anchored to (see TradingViewCandles); this module owns
// the rest of the callout's data (who called, whether they hold a position,
// and their P&L) and is fully deterministic per token mint so the same token
// always shows the same callouts.

export interface ChartCallout {
  id: string;
  /** Caller display name. */
  name: string;
  /** Caller @handle (without the @). */
  handle: string;
  /** True only when the caller is a REAL Sigma user (a row from the
   *  Callout table). The procedural chart bubbles invent handles with no
   *  User behind them, so their avatar/name must NOT link to a profile —
   *  it would land on the 404 page. */
  isReal?: boolean;
  /** Square-rounded avatar URL. */
  avatarUrl: string;
  /** Position along the visible series, 0 (oldest) → 1 (newest). Drives the
   *  bubble's x; the chart resolves the exact candle + its time + market cap. */
  at: number;
  /** Whether the caller currently holds an open position in the token. */
  hasPosition: boolean;
  /** Current USD value of that position (0 when none). */
  positionUsd: number;
  /** Unrealized P&L on the position, USD (signed; 0 when none). */
  pnlUsd: number;
  /** Unrealized P&L as a percentage (signed; 0 when none). */
  pnlPct: number;
  /** Caller's diamond (reward points) balance. Null when unknown — the real
   *  callouts feed deliberately does not expose the private greenDiamonds
   *  balance, so readers must hide the chip rather than print 0. */
  diamonds: number | null;
  /** REAL call timestamp (ISO), when the callout came from the Callout table.
   *  Absent on the procedural fixture — readers must not invent one from `at`. */
  calledAtIso?: string;
  /** REAL market cap recorded at call time (USD). */
  calledAtMcUsd?: number | null;
  /** False when the caller's position is genuinely UNKNOWN (no position store).
   *  Readers must then say nothing rather than assert "not holding anymore". */
  positionKnown?: boolean;
}

const NAMES: { name: string; handle: string }[] = [
  { name: "Alpha Hunter", handle: "alphahunter" },
  { name: "Degen Mike", handle: "degenmike" },
  { name: "Moon Farmer", handle: "moonfarmer" },
  { name: "Chart Wizard", handle: "chartwizard" },
  { name: "Giga Brain", handle: "gigabrain" },
  { name: "Early Bird", handle: "earlybird" },
  { name: "Sol Sniper", handle: "solsniper" },
  { name: "Frog Father", handle: "frogfather" },
  { name: "Vibes Only", handle: "vibesonly" },
  { name: "Pump Detector", handle: "pumpdetector" },
  { name: "Wagmi Queen", handle: "wagmiqueen" },
  { name: "Tape Reader", handle: "tapereader" },
];

/** FNV-style deterministic hash → unsigned 32-bit int. */
function hash(s: string, salt: number): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic [0,1) value for a (mint, salt) pair. */
function unit(mint: string, salt: number): number {
  return hash(mint, salt) / 0xffffffff;
}

/** Deterministic square-rounded avatar URL for a handle. */
export function calloutAvatar(handle: string, size = 64): string {
  const n = (hash(handle, 0x51ed) % 70) + 1;
  return `https://i.pravatar.cc/${Math.round(size)}?img=${n}`;
}

/** Build the deterministic set of chart callouts for a token. Spread evenly
 *  across the series (with a little per-token jitter) so the bubbles scatter
 *  along the price action rather than clumping. EMPTY unless `demo` — the
 *  viewer's switch (useDemoMode() at the calling component). */
export function generateChartCallouts(
  mint: string,
  demo: boolean,
  count = 9
): ChartCallout[] {
  // GATED AT THE GENERATOR, not at each call site. These are invented
  // callers with invented position sizes and P&L, drawn from a hardcoded
  // name table — and TokenTradingView calls this unconditionally for EVERY
  // real token, which put @alphahunter / @degenmike / @moonfarmer on the
  // chart directly above a callouts table naming an entirely different set
  // of real callers. Two casts for one token on one screen.
  //
  // Gating here rather than at the caller means no future call site can
  // reintroduce it by forgetting the check — `demo` is REQUIRED, so a caller
  // that does not pass the viewer's switch does not compile.
  if (!demo) return [];
  if (!mint) return [];
  const n = Math.max(0, count);
  // A CLUSTER of callers all called on the same candle — they share one `at`
  // so the chart stacks their bubbles vertically (the demo for "several
  // stacked bubbles on one candle"). The rest spread along the series.
  const CLUSTER_SIZE = Math.min(4, n);
  const CLUSTER_AT = 0.58;
  const out: ChartCallout[] = [];
  for (let i = 0; i < n; i++) {
    const who = NAMES[hash(mint, 100 + i) % NAMES.length];
    let at: number;
    if (i < CLUSTER_SIZE) {
      at = CLUSTER_AT; // exact same candle → stacked
    } else {
      const rest = n - CLUSTER_SIZE;
      const k = i - CLUSTER_SIZE;
      const slot = (k + 0.5) / rest;
      const jitter = (unit(mint, 200 + i) - 0.5) * (0.7 / rest);
      at = Math.min(0.95, Math.max(0.06, slot + jitter));
    }

    const hasPosition = unit(mint, 300 + i) > 0.4; // ~60% hold a position
    const positionUsd = hasPosition
      ? Math.round(200 + unit(mint, 400 + i) * 24_800)
      : 0;
    // P&L skews positive (early callers) but can be red: -65% … +420%.
    const pnlPct = hasPosition
      ? Math.round((-65 + unit(mint, 500 + i) * 485) * 10) / 10
      : 0;
    const pnlUsd = hasPosition
      ? Math.round((positionUsd * pnlPct) / (100 + pnlPct))
      : 0;
    const diamonds = 200 + (hash(who.handle, 600 + i) % 9_800);

    out.push({
      id: `co_${mint}_${i}`,
      name: who.name,
      handle: who.handle,
      avatarUrl: calloutAvatar(who.handle, 64),
      at,
      hasPosition,
      positionUsd,
      pnlUsd,
      pnlPct,
      diamonds,
    });
  }
  return out;
}
