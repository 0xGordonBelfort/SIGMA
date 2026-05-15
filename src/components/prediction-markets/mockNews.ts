// Small helper module — keeps the news-source vocabulary + the
// per-source visual treatment co-located. Used by
// PredictionNewsFeed to color the source-letter chip on each card.
// When a real news pipeline lands (RSS or admin-curated), this
// module's keys become the source-id namespace and the color map
// stays useful.

export type MockNewsSource =
  | "NYT"
  | "CNN"
  | "Reuters"
  | "CoinDesk"
  | "The Block"
  | "Decrypt"
  | "ESPN"
  | "The Athletic"
  | "Variety"
  | "Deadline"
  | "TechCrunch";

const SOURCE_CHIP_CLASSES: Record<MockNewsSource, string> = {
  NYT: "bg-white text-black",
  CNN: "bg-red-600 text-white",
  Reuters: "bg-orange-500 text-white",
  CoinDesk: "bg-amber-400 text-black",
  "The Block": "bg-blue-500 text-white",
  Decrypt: "bg-cyan-400 text-black",
  ESPN: "bg-red-700 text-white",
  "The Athletic": "bg-black text-red-400 border border-red-400/40",
  Variety: "bg-yellow-400 text-black",
  Deadline: "bg-rose-500 text-white",
  TechCrunch: "bg-emerald-500 text-black",
};

export function newspaperIconForSource(source: MockNewsSource): string {
  return SOURCE_CHIP_CLASSES[source] ?? "bg-ink-700 text-white";
}
