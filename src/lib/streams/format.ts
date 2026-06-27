// Shared compact formatters for the Live page surfaces (card + hero), so they
// never drift apart.

/** "$59.2K" / "$9.19K" / "$113K" / "$1.99M" / "$316M" — compact USD at 3
 *  significant figures (matches the Pump.fun reference), trailing zeros dropped. */
export function formatCompactUsd(n: number): string {
  const compact = (div: number, suffix: string) => {
    const x = n / div;
    // 3 sig figs: 0 decimals at ≥100, 1 at ≥10, 2 below.
    const decimals = x >= 100 ? 0 : x >= 10 ? 1 : 2;
    return `$${parseFloat(x.toFixed(decimals))}${suffix}`;
  };
  if (n >= 1e9) return compact(1e9, "B");
  if (n >= 1e6) return compact(1e6, "M");
  if (n >= 1e3) return compact(1e3, "K");
  return `$${Math.round(n)}`;
}

/** "77" / "1.2K" / "34K" — compact audience count. */
export function formatCount(n: number): string {
  if (n >= 1e3) {
    const k = n / 1e3;
    // ≥9.95 rounds to a clean integer "K" (avoids the "10.0K" boundary glitch).
    return k >= 9.95 ? `${Math.round(k)}K` : `${k.toFixed(1)}K`;
  }
  return String(n);
}

/** "0:42" / "12:34" / "1:02:03" — a recording's length (mm:ss, or h:mm:ss past
 *  an hour). Past 24h (almost always bad/never-ended test data) it collapses to a
 *  day count ("3d") rather than an absurd "412:00:00" badge. */
export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  if (s >= 86_400) return `${Math.floor(s / 86_400)}d`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Build a safe CSS `url("…")` value: quotes the URL and backslash-escapes any
 *  embedded quotes/backslashes so real URLs containing parens, spaces, or quotes
 *  don't break the declaration (and can't smuggle extra CSS). */
export function cssUrl(url: string): string {
  const escaped = url.replace(/["\\]/g, "\\$&").replace(/\n/g, "%0A");
  return `url("${escaped}")`;
}
