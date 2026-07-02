"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Lock, Search, Unlock, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCompact, formatUsdCompact } from "@/lib/communities/format";
import type { CommunityCardVM } from "@/lib/communities/discovery";

// Communities discovery (/communities) — the directory of every token
// community, reached from the left-nav. Mirrors the StreamsView / DiamondsView
// layout grammar: centered max-width, header with search + sort, a filter-pill
// row, and a responsive card grid. Pure presentational over the already-
// assembled view-models; all interaction state (search / filter / sort) is
// local. Each card deep-links to /c/[mint].

type GateFilter = "all" | "gated" | "open";
type Sort = "holders" | "members" | "mcap" | "new";

const GATE_FILTERS: { key: GateFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "gated", label: "Token-gated" },
  { key: "open", label: "Open" },
];

const SORTS: { key: Sort; label: string }[] = [
  { key: "holders", label: "Most holders" },
  { key: "members", label: "Most members" },
  { key: "mcap", label: "Market cap" },
  { key: "new", label: "Newest" },
];

export function CommunitiesView({
  communities,
}: {
  communities: CommunityCardVM[];
}) {
  const [q, setQ] = useState("");
  const [gate, setGate] = useState<GateFilter>("all");
  const [sort, setSort] = useState<Sort>("holders");

  const norm = q.trim().toLowerCase();

  const visible = useMemo(() => {
    const filtered = communities.filter((c) => {
      if (gate === "gated" && !c.gated) return false;
      if (gate === "open" && c.gated) return false;
      if (
        norm &&
        !c.name.toLowerCase().includes(norm) &&
        !c.ticker.toLowerCase().includes(norm)
      )
        return false;
      return true;
    });
    const cmp: Record<Sort, (a: CommunityCardVM, b: CommunityCardVM) => number> = {
      holders: (a, b) => b.holderCount - a.holderCount,
      members: (a, b) => b.memberCount - a.memberCount,
      mcap: (a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0),
      new: () => 0, // server already returns newest-first
    };
    return [...filtered].sort(cmp[sort]);
  }, [communities, gate, norm, sort]);

  const empty = communities.length === 0;
  const noMatch = !empty && visible.length === 0;

  return (
    <div className="mx-auto max-w-[1600px]">
      {/* Header: title + search + sort */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Communities</h1>
        <div className="flex shrink-0 items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search communities…"
              aria-label="Search communities"
              className="h-11 w-full rounded-xl border border-ink-600 bg-ink-800 pl-10 pr-4 text-sm text-white placeholder:text-ink-400 transition focus:border-white focus:outline-none"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort communities"
            className="h-11 shrink-0 rounded-xl border border-ink-600 bg-ink-800 px-3 text-sm font-semibold text-white transition focus:border-white focus:outline-none"
          >
            {SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Filter pills + count */}
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          {GATE_FILTERS.map((f) => {
            const active = f.key === gate;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setGate(f.key)}
                aria-pressed={active}
                className={cn(
                  "h-9 rounded-xl px-4 text-sm font-bold transition",
                  active
                    ? "bg-ink-700 text-white"
                    : "text-ink-400 hover:bg-ink-800 hover:text-white"
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        {!empty && (
          <span className="text-sm font-semibold text-ink-400">
            {visible.length}{" "}
            {visible.length === 1 ? "community" : "communities"}
          </span>
        )}
      </div>

      {/* Grid / empty states */}
      {empty ? (
        <EmptyState
          title="No communities yet"
          body="Every new token launch gets a token-gated community — they'll show up here as coins launch."
        />
      ) : noMatch ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center">
          <Users size={32} className="text-ink-400" />
          <p className="max-w-sm text-sm text-ink-400">
            No communities match your search or filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setQ("");
              setGate("all");
            }}
            className="rounded-xl bg-ink-800 px-4 py-2 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visible.map((c) => (
            <CommunityCard key={c.mint} c={c} />
          ))}
        </div>
      )}
    </div>
  );
}

function CommunityCard({ c }: { c: CommunityCardVM }) {
  return (
    <Link
      href={`/c/${c.mint}`}
      className="group overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:border-ink-600"
    >
      {/* Banner — blurred token art (gradient fallback) + gate pill */}
      <div className="relative h-16">
        {c.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={c.imageUrl}
            alt=""
            aria-hidden
            className="h-full w-full scale-110 object-cover blur-lg"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-green-500/25 via-emerald-700/12 to-ink-900" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-ink-800 to-transparent" />
        <span
          className={cn(
            "absolute right-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ring-inset",
            c.gated
              ? "bg-yellow-500/15 text-yellow-300 ring-yellow-400/20"
              : "bg-green-500/15 text-green-300 ring-green-400/20"
          )}
        >
          {c.gated ? <Lock size={10} /> : <Unlock size={10} />}
          {c.gated ? "Gated" : "Open"}
        </span>
      </div>

      {/* Body — overlapping avatar, identity, stats */}
      <div className="px-3 pb-3">
        <span className="-mt-6 inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-ink-900 text-ink-400 ring-2 ring-ink-800">
          {c.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={c.imageUrl}
              alt=""
              aria-hidden
              className="h-full w-full object-cover"
            />
          ) : (
            <Users size={20} />
          )}
        </span>

        <div className="mt-2 min-w-0">
          <div className="truncate font-bold text-white">{c.name}</div>
          <div className="truncate text-xs font-semibold text-ink-400">
            ${c.ticker}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-ink-400">
          <span className="inline-flex items-center gap-1.5">
            <Users size={13} className="text-green-300" />
            <span className="font-semibold text-white">
              {formatCompact(c.holderCount)}
            </span>{" "}
            holders
          </span>
          {c.marketCapUsd != null && (
            <span className="font-semibold text-ink-300">
              {formatUsdCompact(c.marketCapUsd)} MC
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center">
      <Users size={32} className="text-ink-400" />
      <h2 className="font-semibold text-white">{title}</h2>
      <p className="max-w-sm text-sm text-ink-400">{body}</p>
    </div>
  );
}
