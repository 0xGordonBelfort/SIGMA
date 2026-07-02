// Instant fallback for /search. The page itself does no server fetching
// (UserSearch queries client-side), but rendering this keeps route
// transitions committing instantly under the shared (app) shell — same
// rationale as the other loading.tsx sweeps — and mirrors the page's
// silhouette 1:1: "Search" heading + UserSearch's h-11 rounded-full input.
//
// The real initial page renders NO result rows — UserSearch only lists
// accounts once the viewer types a query (results start empty, the list
// area is a bare `mt-4 -mx-4` container). So this fallback shows just the
// chrome the page actually paints at rest; inventing skeleton rows here
// would flash phantom results that never exist on first load.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Search as SearchIcon } from "lucide-react";

export default function SearchLoading() {
  return (
    <div>
      {/* Header + input chrome — copied 1:1 from the page / UserSearch so
          nothing shifts when the interactive input hydrates in. */}
      <h1 className="text-2xl font-bold mb-4">Search</h1>
      <div className="relative">
        <SearchIcon
          size={18}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
        />
        <input
          readOnly
          tabIndex={-1}
          aria-hidden
          placeholder="Search users by @ or name"
          className="h-11 w-full rounded-full bg-ink-800 border border-ink-600 pl-10 pr-4 text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition"
        />
      </div>

      {/* Empty results container — matches UserSearch's `mt-4 -mx-4` slot,
          which stays empty until the viewer types. No skeleton rows. */}
      <div className="mt-4 -mx-4" />

      <span className="sr-only">Loading search…</span>
    </div>
  );
}
