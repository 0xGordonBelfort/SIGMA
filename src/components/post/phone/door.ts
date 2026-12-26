// The door to a chart (ThesisDoor.tsx), and the pages behind it, brought in
// ahead of the tap: once a card is about to be seen, so the chart opens on the
// tap and not after it.

import { warmableLazy } from "@/components/dock/warmableLazy";
import { warmPerpMarkets } from "@/features/perps/hooks";

const load = () => import("./ThesisDoor");

export const Door = warmableLazy(load, (m) => m.ThesisDoor);

let tokens = false;
let perps = false;

export function warmDoor(perp: boolean): void {
  void Door.warm();
  if (perp ? perps : tokens) return;
  if (perp) {
    perps = true;
    void warmPerpMarkets();
    void import("@/features/perps/phone/PhonePerpPage").catch(() => void (perps = false));
  } else {
    tokens = true;
    void Promise.all([
      import("@/components/token/phone/PhoneTokenPage"),
      import("@/components/launchpad/entryToTv2Token"),
      import("@/components/launchpad/terminalData"),
    ]).catch(() => void (tokens = false));
  }
}
