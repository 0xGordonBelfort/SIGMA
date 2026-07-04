"use client";

// Search box on the Diamond Leaderboard — find a user's rank + points
// by @handle (debounced hit against /api/points/search).
import { useEffect, useState } from "react";
import Link from "next/link";
import { Search, Loader2 } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { formatPoints } from "@/lib/points";

interface SearchResult {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  rank: number | null;
  points: number;
}

export function RankSearch() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  // Distinguishes "the search itself broke" from "you're not on the
  // board" — an empty-results message on a failed request would assert
  // a data-truth claim we never established.
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!q.trim()) {
      setResults([]);
      setFailed(false);
      return;
    }
    setLoading(true);
    setFailed(false);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/points/search?q=${encodeURIComponent(q)}`
        );
        if (!res.ok) throw new Error(`search failed (${res.status})`);
        const data = await res.json();
        setResults(data.results ?? []);
      } catch {
        // Network blip / non-JSON 500 — show the error state instead
        // of a misleading "No matches".
        setResults([]);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div>
      <div className="relative">
        <Search
          size={16}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
        />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find a user's rank — search @handle or name"
          className="h-11 w-full rounded-full bg-ink-800 border border-ink-600 pl-10 pr-4 text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition"
        />
      </div>

      {loading && (
        <div className="flex justify-center py-6">
          <Loader2 size={18} className="animate-spin text-ink-400" />
        </div>
      )}

      {!loading && failed && (
        <div className="text-center text-red-400 py-6 text-sm">
          Search failed — try again.
        </div>
      )}

      {!loading && !failed && q.trim() && results.length === 0 && (
        <div className="text-center text-ink-400 py-6 text-sm">
          No matches for "{q}".
        </div>
      )}

      {results.length > 0 && (
        <div className="mt-3 space-y-1">
          {results.map((r) => (
            <Link key={r.id} href={`/profile/${r.username}`}>
              <div className="flex items-center gap-3 px-3 py-2 rounded-2xl border border-ink-600 bg-ink-900/40 hover:bg-ink-800/60 transition">
                <span className="w-10 text-center font-bold text-ink-300">
                  {r.rank ? `#${r.rank}` : "—"}
                </span>
                <Avatar
                  src={r.avatarUrl}
                  alt={r.username}
                  size={36}
                  className="!rounded-xl"
                />
                <div className="flex-1 min-w-0">
                  <div className="font-bold truncate">
                    {r.displayName ?? r.username}
                  </div>
                  <div className="text-xs text-ink-400 truncate">
                    @{r.username}
                  </div>
                </div>
                <div
                  className="font-bold text-green-400"
                  style={{
                    textShadow: "0 0 6px rgba(74, 222, 128, 0.7)",
                  }}
                >
                  {formatPoints(r.points)}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
