"use client";

// alertDrawerInput — turns the Terminal Alerts drawer's two text fields
// (ticker, condition) into the alert engine's subject + metric + direction +
// threshold (D10, founder 2026-12-11).
//
// The drawer kept its own localStorage list ("sigma:price-alerts") that
// nothing evaluated, while showing every row as "Armed". It now arms through
// POST /api/alerts — the app's ONE way to arm an alert (src/lib/alerts.ts) —
// so its alerts are swept, fire PRICE_ALERT notifications and appear in
// every Alerts panel. The drawer's look is locked, so its free-text
// "Condition (e.g. ≥ $3.50)" field stays and is read here, strictly: anything
// it cannot read is refused with a reason, never guessed into a different
// alert.

export type ParsedCondition = {
  metric: "PRICE" | "MARKET_CAP" | "CHANGE_24H";
  /** null = no ≥ / ≤ (or above / below) was given. */
  direction: "ABOVE" | "BELOW" | null;
  threshold: number;
};

const MULT: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

/** "≥ $3.50" → PRICE ABOVE 3.5 · "mc < 2M" → MARKET_CAP BELOW 2,000,000 ·
 *  "-20%" → CHANGE_24H BELOW -20. null when the text holds no number. */
export function parseAlertCondition(raw: string): ParsedCondition | null {
  const t = raw.trim().toLowerCase().replace(/,/g, "");
  if (!t) return null;
  const num = /(-|\+)?\s*\$?\s*(\d+(?:\.\d+)?)\s*([kmb])?(?![a-z])/.exec(t);
  if (!num) return null;
  const sign = num[1] === "-" ? -1 : 1;
  const base = Number(num[2]);
  if (!Number.isFinite(base)) return null;
  const value = sign * base * (num[3] ? MULT[num[3]] : 1);

  const metric: ParsedCondition["metric"] = t.includes("%")
    ? "CHANGE_24H"
    : /\b(mc|mcap|market\s*cap|marketcap|cap)\b/.test(t)
      ? "MARKET_CAP"
      : "PRICE";

  let direction: ParsedCondition["direction"] = null;
  if (/≥|>=|>|\babove\b|\bover\b/.test(t)) direction = "ABOVE";
  else if (/≤|<=|<|\bbelow\b|\bunder\b/.test(t)) direction = "BELOW";
  else if (metric === "CHANGE_24H" && num[1]) direction = sign < 0 ? "BELOW" : "ABOVE";

  return { metric, direction, threshold: value };
}

export type AlertSubject = {
  /** The mint (Sigma launch) or `${chain}:${address}` (an indexed external
   *  token) — what POST /api/alerts prices. */
  subjectId: string;
  label: string;
  /** The subject's current figures, when the resolving read carried them —
   *  used to pick a direction for a condition written without one. */
  priceUsd: number | null;
  marketCapUsd: number | null;
  change24hPct: number | null;
};

export type ResolveResult =
  | { ok: true; subject: AlertSubject }
  | { ok: false; message: string };

const SOLANA_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** A ticker ($WIF / WIF) or a contract address → the alert's subject.
 *  Sigma launches first (the board feed), then the indexed external tokens
 *  (the screener feed). A ticker two tokens share is refused rather than
 *  pinned to whichever came first — paste the address instead. */
export async function resolveAlertSubject(input: string): Promise<ResolveResult> {
  const raw = input.trim().replace(/^\$/, "");
  if (!raw) return { ok: false, message: "Enter a ticker or a contract address." };

  // An address is its own subject; the route checks it can be priced.
  if (SOLANA_ADDR.test(raw) || EVM_ADDR.test(raw)) {
    let label = `${raw.slice(0, 4)}…${raw.slice(-4)}`;
    let figures = { priceUsd: null as number | null, marketCapUsd: null as number | null, change24hPct: null as number | null };
    try {
      const res = await fetch(`/api/launchpad/${encodeURIComponent(raw)}`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { launch?: Record<string, unknown> } & Record<string, unknown>;
        const l = (data.launch ?? data) as Record<string, unknown>;
        if (typeof l.ticker === "string" && l.ticker) label = `$${l.ticker.replace(/^\$/, "")}`;
        // serializeForCard sends 0 for an unpriced field; a 0 is no
        // reference for picking a direction.
        figures = {
          priceUsd: num(l.priceUsd) || null,
          marketCapUsd: num(l.marketCapUsd) || null,
          change24hPct: num(l.change24h),
        };
      }
    } catch {
      /* label stays the short address */
    }
    return { ok: true, subject: { subjectId: raw, label, ...figures } };
  }

  const ticker = raw.toUpperCase();
  try {
    const res = await fetch("/api/terminal/board?tab=multidex", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        tokens?: {
          mintAddress?: unknown;
          symbol?: unknown;
          priceUsd?: unknown;
          marketCapUsd?: unknown;
          change24hPct?: unknown;
        }[];
      };
      const hits = (data.tokens ?? []).filter(
        (t) => typeof t.symbol === "string" && t.symbol.toUpperCase() === ticker
      );
      if (hits.length > 1) {
        return {
          ok: false,
          message: `More than one token uses $${ticker} — paste its contract address.`,
        };
      }
      if (hits.length === 1 && typeof hits[0].mintAddress === "string") {
        const h = hits[0];
        return {
          ok: true,
          subject: {
            subjectId: h.mintAddress as string,
            label: `$${ticker}`,
            // The board sends 0 for a field the indexer has not priced;
            // a 0 is no reference for picking a direction.
            priceUsd: num(h.priceUsd) || null,
            marketCapUsd: num(h.marketCapUsd) || null,
            change24hPct: num(h.change24hPct),
          },
        };
      }
    }
  } catch {
    /* fall through to the external index */
  }

  try {
    const res = await fetch("/api/market-tokens", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        tokens?: {
          chain?: unknown;
          tokenAddress?: unknown;
          symbol?: unknown;
          priceUsd?: unknown;
          marketCapUsd?: unknown;
          change24hPct?: unknown;
        }[];
      };
      const hits = (data.tokens ?? []).filter(
        (t) => typeof t.symbol === "string" && t.symbol.toUpperCase() === ticker
      );
      if (hits.length > 1) {
        return {
          ok: false,
          message: `More than one token uses $${ticker} — paste its contract address.`,
        };
      }
      const h = hits[0];
      if (h && typeof h.chain === "string" && typeof h.tokenAddress === "string") {
        return {
          ok: true,
          subject: {
            subjectId: `${h.chain}:${h.tokenAddress}`,
            label: `$${ticker}`,
            priceUsd: num(h.priceUsd),
            marketCapUsd: num(h.marketCapUsd),
            change24hPct: num(h.change24hPct),
          },
        };
      }
    }
  } catch {
    /* nothing found */
  }
  return { ok: false, message: `No token found for $${ticker}.` };
}
