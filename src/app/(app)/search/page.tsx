import { UserSearch } from "@/components/search/UserSearch";

// Both search entry points — the footer bar (AccountSwitcherFooter
// handleSearchSubmit) and the SigmaTopBar's unwired-page fallback — navigate
// here as /search?q=<encoded>. Read the param server-side and hand it down as
// the input's seed value, otherwise the query the user typed is dropped on
// arrival and they land on a blank box.
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const sp = await searchParams;
  const initialQuery = sp?.q ?? "";

  return (
    <div>
      <h1 className="text-2xl font-bold mb-4">Search</h1>
      {/* key= on the query: initialQuery only feeds useState's *initial*
          value, so searching again from the footer/top bar while already on
          /search would otherwise leave the previous query in the input. */}
      <UserSearch key={initialQuery} initialQuery={initialQuery} />
    </div>
  );
}
