// Instant fallback for /drafts. The page is force-dynamic (owner-scoped
// PostDraft query), so without this the nav click leaves the previous screen
// frozen until Prisma resolves — the same reason /bookmarks has one.
//
// Header is copied 1:1 from the page; the rows mirror DraftsList's card
// geometry (rounded-2xl bordered row, title line + timestamp line, trailing
// delete affordance) so nothing reflows when the real list swaps in.

function DraftRowSkeleton() {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 p-3">
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3.5 w-2/3 rounded-full bg-ink-800" />
        <div className="h-2.5 w-24 rounded-full bg-ink-800" />
      </div>
      <div className="h-8 w-8 shrink-0 rounded-lg bg-ink-800" />
    </div>
  );
}

export default function DraftsLoading() {
  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Drafts</h1>
      <div className="flex animate-pulse flex-col gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <DraftRowSkeleton key={i} />
        ))}
      </div>
      <span className="sr-only">Loading drafts…</span>
    </div>
  );
}
