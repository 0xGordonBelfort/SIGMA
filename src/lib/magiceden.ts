// Magic Eden NFT collection data — surfaced inside the live-room
// Ticker tab so a host / co-host / speaker can search a collection
// (e.g. "degod", "okay bears", "mad lads") and pin it / overlay it
// the same way they would a Pump.fun token.
//
// Data flows in from `/api/magiceden/collections?q=…`, which proxies
// Magic Eden's public API on the server (avoids CORS + lets us
// shape the response).

export interface MagicEdenCollection {
  /** Magic Eden symbol — lowercase, underscored. Acts as the
   *  primary key and as the slug for ME deep links. */
  symbol: string;
  /** Human-readable display name. */
  name: string;
  /** Square-ish thumbnail. May be null if ME doesn't have one. */
  image: string | null;
  /** Floor price in SOL. ME returns lamports; the API route
   *  converts to SOL for display. 0 when unknown. */
  floorPriceSol: number;
  /** Lifetime trading volume in SOL. ME's basic stats endpoint
   *  doesn't expose a 24h breakdown, so we surface lifetime volume
   *  for now and label it accordingly in the UI. 0 when unknown. */
  volumeAllSol: number;
  /** Number of currently-listed items. 0 when unknown. */
  listedCount: number;
}

/** Search Magic Eden for a collection matching `query`. Returns at
 *  most one collection (the direct symbol-lookup match). Returns an
 *  empty array if the query is too short, the network call fails, or
 *  the collection isn't on Magic Eden — by design we don't fall
 *  back to other marketplaces. */
export async function searchMagicEdenCollections(
  query: string
): Promise<MagicEdenCollection[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  try {
    const res = await fetch(
      `/api/magiceden/collections?q=${encodeURIComponent(trimmed)}`,
      { cache: "no-store" }
    );
    if (!res.ok) return [];
    const data: { collections?: MagicEdenCollection[] } = await res.json();
    return Array.isArray(data.collections) ? data.collections : [];
  } catch {
    return [];
  }
}
