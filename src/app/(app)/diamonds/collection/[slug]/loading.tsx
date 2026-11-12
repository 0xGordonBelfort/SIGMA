// Without this, /diamonds/loading.tsx (the board's card-grid skeleton) would
// be this route's navigation fallback too, flashing the marketplace board on
// the way into a collection. The collection page draws its own loading
// states per block, so the fallback is just the page ground.
export default function CollectionMarketLoading() {
  return <div className="min-h-[50vh] w-full" aria-busy="true" />;
}
