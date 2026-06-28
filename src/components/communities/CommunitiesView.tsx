"use client";

import { Users } from "lucide-react";

// Communities discovery (/communities) — the directory of every token
// community. Base structure only: the header + empty state live here; the
// real grid ("list all communities", searchable/filterable, each card
// deep-linking to /c/[mint]) lands in a later step once the data loader
// exists. Mirrors the layout grammar of StreamsView / DiamondsView.
export function CommunitiesView() {
  return (
    <div className="mx-auto max-w-[1600px]">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Communities</h1>
      </div>

      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center">
        <Users size={32} className="text-ink-400" />
        <p className="max-w-sm text-sm text-ink-400">
          Token-gated, creator-owned communities — one for every coin. The
          directory of communities will live here.
        </p>
      </div>
    </div>
  );
}
