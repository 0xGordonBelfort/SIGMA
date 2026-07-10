// Bag Work — per-bounty heart + diamond sample counts, deterministic from the
// bounty id (mirrors the launch/prediction card idiom) so the metric chips read
// naturally on the board before real engagement is wired. Swap the fallbacks
// for real counts when a bounty-likes endpoint ships.

function hash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

const HEARTS = [8, 21, 46, 88, 134, 207, 318, 512] as const;
const DIAMONDS = [25, 50, 75, 100, 150, 200, 300] as const;

export function heartCount(id: string, override?: number | null): number {
  if (override != null && override > 0) return override;
  return HEARTS[hash(id) % HEARTS.length];
}

export function diamondReward(id: string, override?: number | null): number {
  if (override != null && override > 0) return override;
  return DIAMONDS[hash(`${id}d`) % DIAMONDS.length];
}
