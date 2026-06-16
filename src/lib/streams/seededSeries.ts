// Deterministic pseudo-random price walk seeded off a string (a token mint).
// DEMO/preview ONLY — used by the hero + card token charts as a stable,
// non-flickering placeholder line when a token has no real indexed series.
// Never used in prod (callers gate it behind DEMO_MODE) so we never draw a
// fabricated price chart next to a real ticker + market cap.
export function seededSeries(seed: string, n = 48): number[] {
  // FNV-1a hash → 32-bit seed.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
  const out: number[] = [];
  let v = 50 + rand() * 20;
  const drift = (rand() - 0.4) * 0.9;
  for (let i = 0; i < n; i++) {
    v += drift + (rand() - 0.5) * 6;
    if (v < 5) v = 5;
    out.push(v);
  }
  return out;
}
