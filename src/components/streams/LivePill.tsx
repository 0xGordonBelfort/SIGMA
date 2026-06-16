// LivePill — the streams page's LIVE indicator. It's the shared glowing-green
// LiveBadge (hollow border, glowing text + blinking dot) squared off (rounded-md)
// per design, so the hero, the cards, and the thumbnail strip all read as the
// SAME pill. Single source of truth for that "squared LiveBadge" treatment —
// restyle here and every LIVE pill on the page follows.
//
// Reuses the exact shared LiveBadge (no re-implementation); the only override is
// the corner radius. `size` passes straight through ("sm" for cards/strip, "md"
// for the hero header).
import { LiveBadge } from "@/components/ui/LiveBadge";
import { cn } from "@/lib/utils";

export function LivePill({
  size = "sm",
  className,
}: {
  size?: "sm" | "md";
  className?: string;
}) {
  // bg-black/25 keeps the LIVE text legible over bright thumbnails (the outlined
  // pill is otherwise transparent). Over the hero's dark scrim it's ~invisible,
  // so every pill on the page stays identical.
  return (
    <LiveBadge size={size} className={cn("rounded-md bg-black/25", className)} />
  );
}
