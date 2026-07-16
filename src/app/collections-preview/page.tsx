// Collections preview (:3030) — no-auth design-review sandbox, same pattern
// as /terminal-preview. Renders the proposed Collections tab (board toolbar +
// CollectionCard grid) against demo rows, inside a real DiamondRewardsProvider
// with a stand-in PTS counter so the heart → diamond-burst → fly-to-counter
// sequence can be reviewed end to end. Nothing here ships to /diamonds.
import { CollectionsPreview } from "@/components/collections/CollectionsPreview";

export const dynamic = "force-static";

export default function CollectionsPreviewPage() {
  return <CollectionsPreview />;
}
