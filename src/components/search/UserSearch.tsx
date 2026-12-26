"use client";

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search as SearchIcon, MessageCircle, Loader2 } from "lucide-react";
import { ArtImg } from "@/components/ui/ArtImg";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { EmptyMark } from "@/components/ui/EmptyList";
import {
  demoSearchPeople,
  demoSearchSuggestions,
  demoSearchTokens,
  formatSearchCount,
  formatSearchPrice,
  formatSearchUsd,
  type DemoSearchToken,
} from "@/lib/search/demoSearch";

interface SearchUser {
  id: string;
  username: string;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
  /** Demo-switch fixture row (a canonical persona, not an account). These
   *  have no User row, so the row must not link to /profile and must not
   *  offer "Message" — both would dead-end. Never set with the switch off. */
  demo?: boolean;
  followers?: number;
}

export function UserSearch({
  autoFocus = true,
  initialQuery = "",
}: {
  autoFocus?: boolean;
  initialQuery?: string;
}) {
  // Seeded from ?q= by the /search page so a query typed into the footer or
  // top bar survives the navigation. The debounce effect below picks it up on
  // mount like any other keystroke — no separate fetch path for the URL case.
  const [q, setQ] = useState(initialQuery);
  const [apiResults, setApiResults] = useState<SearchUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingDm, setStartingDm] = useState<string | null>(null);
  // DM-start failure (blocked, signed out, network) — surfaced inline with
  // the NewMessageModal.openDM error grammar instead of a silent dead end.
  const [dmError, setDmError] = useState<string | null>(null);
  // Search-fetch failure. Without it a dead network renders as
  // "Nothing matches" — an outage that reads as a genuine answer.
  const [searchError, setSearchError] = useState(false);
  const router = useRouter();
  const demo = useDemoMode();

  // Debounce 200ms
  useEffect(() => {
    if (!q.trim()) {
      setApiResults([]);
      setSearchError(false);
      // Clearing the input can race a pending debounce timer whose
      // effect already flipped loading on — reset it here so the
      // spinner can't animate forever over an empty box.
      setLoading(false);
      return;
    }
    // `stale` guards the async gap: once q changes (cleanup runs),
    // this effect's in-flight response must neither overwrite the
    // newer query's results nor clobber its loading state.
    let stale = false;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`);
        // The route only ever answers 200 { users } — anything else is an
        // outage, and its body is a Next error page, not our shape.
        if (!res.ok) throw new Error(`search ${res.status}`);
        const data = await res.json();
        if (!stale) {
          setApiResults(data.users ?? []);
          setSearchError(false);
        }
      } catch {
        // Drop the stale rows but keep the demo persona/token layers
        // rendering — only the account rows are lost.
        if (!stale) {
          setApiResults([]);
          setSearchError(true);
        }
      } finally {
        if (!stale) setLoading(false);
      }
    }, 200);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q]);

  /* ── Demo-switch fixture layer ───────────────────────────────────────
   * The database is the only source of accounts, and the canonical demo
   * cast (@tobimakes, @kirawave, …) is data rather than accounts — so on a
   * demo build every one of them returned "No accounts match". Merge the
   * personas in AFTER the real rows (real always wins a handle collision,
   * same rule mergeDemoLeaderboardRows applies), and add a Tokens section
   * from the same FAKE_SIGMA_LAUNCHES rows the Terminal renders.
   *
   * demoSearchPeople / demoSearchTokens both return [] with the viewer's
   * switch off, so then `results` is exactly `apiResults` and the tokens
   * section never renders. */
  const typing = q.trim().length > 0;

  /** Pre-typing shelf — both arrays are empty with the switch off, and empty
   *  the moment the viewer types (the query results take over). */
  const suggestions = useMemo(() => demoSearchSuggestions(demo), [demo]);

  const results: SearchUser[] = useMemo(() => {
    if (!typing) return suggestions.people;
    const realHandles = new Set(apiResults.map((u) => u.username.toLowerCase()));
    const personas = demoSearchPeople(q, demo).filter(
      (p) => !realHandles.has(p.username.toLowerCase())
    );
    return [...apiResults, ...personas];
  }, [apiResults, q, typing, suggestions.people, demo]);

  const tokens: DemoSearchToken[] = useMemo(
    () => (typing ? demoSearchTokens(q, demo) : suggestions.tokens),
    [q, typing, suggestions.tokens, demo]
  );

  // Mirrors NewMessageModal.openDM: check res.ok + the conversation id,
  // and fall through to a shared inline error on refusal (403 BLOCKED,
  // 404, 401) or a network rejection — never a silent spinner-stop.
  async function startDm(u: SearchUser) {
    setStartingDm(u.id);
    setDmError(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: u.id }),
      });
      const data = await res.json().catch(() => null);
      const id: string | undefined = data?.conversation?.id;
      if (res.ok && id) {
        router.push(`/messages/${id}`);
        return;
      }
    } catch {
      /* fall through to the shared error state */
    }
    setDmError(`Couldn't start a conversation with @${u.username}. Try again.`);
    setStartingDm(null);
  }

  return (
    <div>
      <div className="relative">
        <SearchIcon
          size={18}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
        />
        <input
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={
            // With the switch off this component only ever searches accounts,
            // so the original copy stands. With it on the box also answers
            // tickers, and a placeholder that says "users" would be a lie.
            demo
              ? "Search people and tokens — @handle, name, or $TICKER"
              : "Search users by @ or name"
          }
          className="h-11 w-full rounded-full bg-ink-800 border border-ink-600 pl-10 pr-4 text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition"
        />
      </div>

      {/* DM-start failure — the NewMessageModal inline-error recipe. */}
      {dmError && (
        <p role="alert" className="mt-3 text-[12.5px] text-red-400">
          {dmError}
        </p>
      )}

      <div className="mt-4 -mx-4">
        {loading && (
          <div className="flex justify-center py-6">
            <Loader2 size={18} className="animate-spin text-ink-400" />
          </div>
        )}

        {/* Search outage — shown instead of (never alongside) the empty
            state, so a failed lookup can't pass for "no such account". */}
        {!loading && searchError && (
          <p role="alert" className="px-4 pb-4 text-[12.5px] text-red-400">
            Couldn't reach search. Check your connection and try again.
          </p>
        )}

        {!loading &&
          !searchError &&
          q.trim() &&
          results.length === 0 &&
          tokens.length === 0 && (
            <div className="text-center text-ink-400 py-8 text-sm">
              <EmptyMark className="mb-6 lg:hidden" />
              Nothing matches "{q}".
            </div>
          )}

        {/* ── Tokens ─────────────────────────────────────────────────
            Demo switch only (demoSearchTokens / demoSearchSuggestions both
            return [] with it off), so this whole block disappears when the
            switch is off. */}
        {tokens.length > 0 && (
          <div className="mb-2">
            <h2 className="px-4 pb-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
              {typing ? "Tokens" : "Trending tokens"}
            </h2>
            {tokens.filter((t) => PRESALES_SURFACED || t.phase !== "presale").map((t) => (
              <Link
                key={t.mint}
                href={t.href}
                className="flex items-center gap-3 px-4 py-3 hover:bg-ink-800 transition border-b border-ink-600"
              >
                <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-ink-800 text-[22px] ring-1 ring-inset ring-white/5">
                  {t.imageUrl ? (
                    <ArtImg
                      src={t.imageUrl}
                      aria-hidden
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span aria-hidden>{t.emoji}</span>
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-bold">${t.ticker}</span>
                    <span className="truncate text-sm text-ink-400">{t.name}</span>
                    {t.isLive && (
                      <span className="shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-red-300 ring-1 ring-inset ring-red-400/40">
                        Live
                      </span>
                    )}
                    {PRESALES_SURFACED && t.phase === "presale" && (
                      <span className="shrink-0 rounded bg-green-500/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-green-300 ring-1 ring-inset ring-green-400/40">
                        Presale
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 line-clamp-1 text-sm text-ink-400">
                    @{t.creator} · {t.tagline}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-mono text-[13px] font-extrabold tabular-nums text-white">
                    {formatSearchPrice(t.priceUsd)}
                  </div>
                  <div
                    className={
                      "font-mono text-[11px] font-bold tabular-nums " +
                      (t.change24h >= 0 ? "text-green-400" : "text-red-400")
                    }
                  >
                    {t.change24h >= 0 ? "+" : ""}
                    {t.change24h.toFixed(1)}% · {formatSearchUsd(t.marketCapUsd)}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}

        {results.length > 0 && tokens.length > 0 && (
          <h2 className="px-4 pb-1.5 pt-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
            {typing ? "People" : "People to follow"}
          </h2>
        )}

        {results.map((u) => {
          // A fixture persona DOES have a profile — /profile/[username] falls
          // through to demoPersonaProfile() for the canonical cohort under
          // DEMO_MODE — so the row links like any other. What it does NOT have
          // is a User row, so "Message" is hidden: POST /api/conversations
          // would 404 on that id and dead-end the viewer.
          return (
            <div
              key={u.id}
              className="flex items-center gap-3 px-4 py-3 hover:bg-ink-800 transition border-b border-ink-600"
            >
              <Link href={`/profile/${u.username}`} className="shrink-0">
                <Avatar src={u.avatarUrl} alt={u.username} size={44} />
              </Link>
              <div className="flex-1 min-w-0">
                <Link
                  href={`/profile/${u.username}`}
                  className="block hover:underline"
                >
                  <div className="font-bold truncate flex items-center gap-1">
                    <span>{u.displayName ?? u.username}</span>
                    {u.badges && u.badges.length > 0 && (
                      <BadgeRow badges={u.badges} size={14} />
                    )}
                  </div>
                  <div className="text-sm text-ink-400 truncate">
                    @{u.username}
                    {u.demo && u.followers != null
                      ? ` · ${formatSearchCount(u.followers)} followers`
                      : ""}
                  </div>
                </Link>
                {u.bio && (
                  <p className="text-sm text-ink-300 mt-0.5 line-clamp-1">
                    {u.bio}
                  </p>
                )}
              </div>
              {!u.demo && (
                <button
                  onClick={() => startDm(u)}
                  disabled={startingDm === u.id}
                  className="h-9 w-9 rounded-full border border-ink-600 text-white hover:bg-ink-700 transition flex items-center justify-center"
                  aria-label={`Message @${u.username}`}
                >
                  {startingDm === u.id ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <MessageCircle size={16} />
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
