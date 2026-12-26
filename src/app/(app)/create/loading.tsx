// Instant fallback for /create. Mirrors CreateConsole's silhouette — header,
// three-pill tab strip, chain picker, then the form card — so a sidebar click
// commits immediately instead of freezing the previous screen, and nothing
// shifts when the real console swaps in.
//
// ⚠️ HAND-MIRRORED. Nothing ties this to CreateConsole: if the tab strip gains
// a fourth pill or the column width changes, this file has to change WITH it
// or every load visibly re-lays itself out.
//
// Pure presentational JSX, no client JS — ships in the initial chunk.
export default function CreateLoading() {
  return (
    // The SAME lg+ chain as CreateConsole's root: /create is a fixed pane
    // (dock/constants.ts), so <main> is lg:overflow-hidden and a fallback
    // without lg:min-h-0 / flex-1 / overflow-y-auto is clipped at the fold
    // (the trap src/app/(app)/diamonds/loading.tsx documents).
    //
    // On a phone the page's own black, over the app's bars as the page is
    // (PhoneCreate): none of the desktop's cards are on it.
    <div className="-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4 max-lg:fixed max-lg:inset-0 max-lg:z-[110] max-lg:mx-0 max-lg:bg-black lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
      <div className="mx-auto max-w-[920px] animate-pulse max-lg:hidden">
        {/* Header */}
        <div className="mb-4">
          <div className="h-6 w-28 rounded-lg bg-[#1e221e]" />
          <div className="mt-2 h-3 w-72 rounded-full bg-[#1e221e]" />
        </div>

        {/* Tabs — three pills, widths tracking Coins / NFTs / Hybrids (404). */}
        <div className="mb-4 inline-flex items-center gap-1 rounded-2xl border border-[#232723] bg-[#151815] p-1">
          <div className="h-9 w-[92px] rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-[84px] rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-[128px] rounded-xl bg-[#1e221e]" />
        </div>

        {/* Chain picker */}
        <div className="mb-4 rounded-2xl border border-[#232723] bg-[#151815] p-3.5">
          <div className="mb-2.5 h-2.5 w-16 rounded-full bg-[#1e221e]" />
          <div className="flex flex-wrap gap-2">
            <div className="h-10 w-[108px] rounded-xl bg-[#1e221e]" />
            <div className="h-10 w-[126px] rounded-xl bg-[#1e221e]" />
            <div className="h-10 w-[118px] rounded-xl bg-[#1e221e]" />
          </div>
        </div>

        {/* Form card — rendered at the console's locked opacity so the
            fallback and the first real frame look the same. */}
        <div className="rounded-2xl border border-[#232723] bg-[#151815] p-3.5 opacity-45">
          <div className="grid gap-3.5 sm:grid-cols-2">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i}>
                <div className="mb-1.5 h-2.5 w-14 rounded-full bg-[#1e221e]" />
                <div className="h-[42px] rounded-xl bg-[#1e221e]" />
              </div>
            ))}
          </div>
          <div className="mt-3.5 h-2.5 w-24 rounded-full bg-[#1e221e]" />
          <div className="mt-1.5 h-[120px] rounded-xl bg-[#1e221e]" />
          <div className="mt-3.5 h-2.5 w-20 rounded-full bg-[#1e221e]" />
          <div className="mt-1.5 h-[86px] rounded-xl bg-[#1e221e]" />
          <div className="mt-4 h-[104px] rounded-xl bg-[#131613]" />
          <div className="mt-4 h-11 w-[150px] rounded-xl bg-[#1e221e]" />
        </div>
      </div>

      <span role="status" className="sr-only">
        Loading the create console…
      </span>
    </div>
  );
}
