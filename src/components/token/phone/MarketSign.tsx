"use client";

// THE MONEY SIGN, at the right end of the row under a card.
//
// Dark, with a low blue glow, until somebody seeds a market; green from then on.
// Founder, 2026-12-26: "I really like the new inactive darker market symbol with
// faint blue glow that we used on the chart page below the holders, theis and
// activity line a lot better as a permanent "in active" market symbol over the
// blue glow outline we had", and of where it stands: "at the right end, bottom.
// Like we have elsewhere but with the new icon design". One look for every place
// on the phone that has it (tokenTabs.module.css .signIdle): the cards, the
// chart page's own in its top row (OpenMarket) and the thesis drawer.
//
// Dark, it is a button: the way to seed one. Green, the row it stands in is the
// button, and it is a mark.
//
// THE CHART PAGE'S OWN opens a thesis market on the token from its chart (founder,
// 2026-12-24: "the thesis market button that pulls up the drawer while looking at
// the chart page"), and the look is from that day too: "a thesis symbol greyed out
// ... Square rounded corner boarder with the money symbol inside. With a very low
// blue glow under the greyed out icon." It stood left of Open / Closed until
// 2026-12-29, when it changed places with the alarm clock (OrderMenu has the
// founder's words). ROUND since 2026-12-30: "make the boarder round instead of
// square rounded. I think it will look more unison", as the back arrow beside it
// is; the cards' keep their corners. A market's own page has none.

import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import { MARKET_SIGN } from "@/components/thesis/ThesisBubble";
import { cn } from "@/lib/utils";
import x from "./tokenTabs.module.css";

/** A market on the token itself, from the top row, right of the back arrow. */
export function OpenMarket({ onOpen, small = false }: { onOpen: () => void; /** Beside a ticker: a chart linked to a live room. */ small?: boolean }) {
  return (
    <button type="button" className={cn(x.marketSign, small && x.marketSignSmall)} aria-haspopup="dialog" aria-label="Post a thesis market" onClick={onOpen}>
      <HollowDollarIcon size={small ? 20 : 24} />
    </button>
  );
}

/** The room its glow needs past the card's edge (FitWidth `bleed`). */
export const SIGN_GLOW = 10;

export function MarketSign({ live = false, label, onOpen }: { live?: boolean; label?: string; onOpen?: () => void }) {
  const look = live ? { className: x.sign, style: MARKET_SIGN.live } : { className: cn(x.sign, x.signIdle) };
  const icon = <HollowDollarIcon size={34} />;
  return onOpen ? (
    <button type="button" {...look} aria-haspopup="dialog" aria-label={label} onClick={onOpen}>
      {icon}
    </button>
  ) : (
    <span {...look} aria-hidden="true">
      {icon}
    </span>
  );
}
