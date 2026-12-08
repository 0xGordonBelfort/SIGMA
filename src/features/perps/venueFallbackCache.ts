// A SHORT MEMORY IN FRONT OF A READ THE SERVER MAKES FOR A BROWSER THAT COULD
// NOT MAKE IT ITSELF (server/venueReads.ts; hl/readBudget.ts says why a
// browser sometimes cannot: the venue counts reads per network address, and
// some addresses are shared with strangers or refused outright).
//
// The server has an allowance of its own to keep, so:
//   • an answer is handed out again for a few seconds without a read (the
//     same candles serve every browser that asks);
//   • requests for the same thing that arrive together share one read;
//   • no more than a set number of reads START in any minute, whoever asks
//     for whatever. Past that, an answer that is a little old is handed out
//     if there is one, and otherwise the caller is told the server is busy;
//   • a read that fails hands out the same slightly old answer if there is
//     one, and otherwise fails as it failed;
//   • only so many answers are kept; the one made longest ago goes first.
//
// The clock is handed in. venueFallbackCache.check.ts runs this on one of
// its own.

/** Thrown when no read may start and there is nothing recent to hand out. */
export const FALLBACK_BUSY = "FALLBACK_BUSY";

export interface FallbackCacheOptions {
  /** An answer this fresh is handed out again without a read. */
  ttlMs: number;
  /** When a read cannot start, or fails, an answer up to this old is handed
   *  out instead. */
  staleMs: number;
  /** At most this many reads start in any 60 s. */
  perMinute: number;
  /** At most this many answers are kept. */
  maxKeys: number;
  now: () => number;
}

export interface FallbackCache<T> {
  get(key: string, read: () => Promise<T>): Promise<T>;
  /** How many answers are kept right now. */
  size(): number;
}

export function fallbackCache<T>(o: FallbackCacheOptions): FallbackCache<T> {
  const kept = new Map<string, { at: number; value: T }>();
  const out = new Map<string, Promise<T>>();
  let starts: number[] = [];
  const recent = (key: string, now: number) => {
    const have = kept.get(key);
    return have && now - have.at < o.staleMs ? have : null;
  };
  return {
    get(key, read) {
      const now = o.now();
      const have = kept.get(key);
      if (have && now - have.at < o.ttlMs) return Promise.resolve(have.value);
      const running = out.get(key);
      if (running) return running;
      starts = starts.filter((t) => now - t < 60_000);
      if (starts.length >= o.perMinute) {
        const old = recent(key, now);
        return old ? Promise.resolve(old.value) : Promise.reject(new Error(FALLBACK_BUSY));
      }
      starts.push(now);
      const run = (async () => {
        try {
          const value = await read();
          // Put back at the end: the map's order is the order answers were made in.
          kept.delete(key);
          kept.set(key, { at: o.now(), value });
          while (kept.size > o.maxKeys) {
            const oldest = kept.keys().next();
            if (oldest.done) break;
            kept.delete(oldest.value);
          }
          return value;
        } catch (err) {
          const old = recent(key, o.now());
          if (old) return old.value;
          throw err;
        } finally {
          out.delete(key);
        }
      })();
      out.set(key, run);
      return run;
    },
    size: () => kept.size,
  };
}
