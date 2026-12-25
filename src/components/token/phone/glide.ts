// One movement in place of a jump: what is on the screen goes from where it
// stood to where a change puts it (the after-trade screen, TradeDone). Founder,
// 2026-12-24: "The transition needs to be seamless."
//
// The parts that move carry `data-part`, a name that is the same before and
// after. One drawn at two sizes carries its size as well (`data-size`), and
// grows or shrinks on the way. One that was not there before (the drawer) comes
// up from the foot of the screen.

import { flushSync } from "react-dom";
import { reducedNow } from "@/components/rewards/SignupAward";

const GLIDE = { id: "glide", duration: 500, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

/** Where each part stands: by its middle, or by its top edge where it only
 *  moves (the drawer is not the same height before and after). */
function partsOf(root: HTMLElement) {
  return new Map(
    [...root.querySelectorAll<HTMLElement>("[data-part]")].map((node) => {
      const box = node.getBoundingClientRect();
      const size = Number(node.dataset.size ?? 0);
      return [node.dataset.part, { node, x: box.x + box.width / 2, y: box.y + (size ? box.height / 2 : 0), size: size || 1 }] as const;
    })
  );
}

/** Makes `change` to what `root` shows, as one movement. */
export function glide(root: HTMLElement | null, change: () => void) {
  const from = root && !reducedNow() ? partsOf(root) : null;
  // The change has to be on the page to be measured, with what it settles by
  // itself settled (the token's card fits itself to its column).
  flushSync(change);
  if (!root || !from) return;
  for (const { node } of from.values()) for (const a of node.getAnimations()) if (a.id === GLIDE.id) a.cancel();
  const foot = root.getBoundingClientRect().bottom;
  for (const [part, { node, x, y, size }] of partsOf(root)) {
    const was = from.get(part) ?? { x, y: foot, size };
    node.animate([{ transform: `translate(${was.x - x}px, ${was.y - y}px) scale(${was.size / size})` }, { transform: "none" }], GLIDE);
  }
}
