"use client";
// THE PAIR in the perps tab's header strip (the perps mockup's Round 7, item
// 8; built 2026-12-06 — the lead read "BTC-PERP" in type before): the
// market's tile, its ticker with the market's top leverage beside it, and
// its name under them. It shows the market on the chart and follows it.
// It opens nothing (the market is picked in the list, in the right-hand
// column). ITS ONE CONTROL IS THE STAR beside the leverage (founder,
// 2026-12-07: the list picker's star is "the user's personal watchlist",
// "your saved perps pairs"): a press saves the pair on the chart to the
// reader's watchlist, and a second press takes it off (perpsWatchlist.ts).
// In outline and grey while the pair is not saved, the picker's own grey
// and green under the pointer; filled, in the app's saved-star yellow, once
// it is. Not in the mockup, which has no way to save a pair.
// THE TILE (founder, 2026-12-06: market logos instead of letter tiles).
//   • Bitcoin has its drawn mark, white on the coin's orange, as the mockup
//     draws it.
//   • Any other market shows ITS OWN LOGO where there is a real one, from
//     two places in turn. First the image the market-cap source gives for
//     the coin, in the same row its market cap and name come from and
//     matched the same way, by symbol and by price (hl/universe.ts `logo`):
//     the main venue's crypto markets the source lists. Then THE VENUE'S OWN
//     ICON for the market, by the market's own name there (marketNames.ts
//     `venueIconUrl`; polish pass, 2026-12-06): that is where a builder
//     venue's stocks, indexes and commodities get theirs, and a crypto
//     market the first source does not list.
//   • A market neither has a picture for keeps the dark tile with the first
//     letter of its ticker, and so does one whose pictures fail to load (the
//     venue answers a name it has no icon for with a page, not a picture).
//     No logo is guessed from a ticker.
// The tile grows to a little over twice its size under the pointer, to show
// the whole mark; it is laid over what is beside it then and moves nothing.
// THE TOP LEVERAGE is the market's own maximum (the venue's), the same
// figure the ticket's leverage control ends at. The name is the list's own
// (the universe's); a market without one shows its ticker alone.
import { useState } from "react";
import { Star } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { tickerOf, venueIconUrl } from "./marketNames";
import { setPerpsWatched, usePerpsWatchlist } from "./perpsWatchlist";
import { FOCUS_RING } from "./SidebarSection";

/** The Bitcoin mark, as the mockup draws it (a 32-unit square). */
const BTC_MARK =
  "M23.189 14.02c.314-2.096-1.283-3.223-3.465-3.975l.708-2.84-1.728-.43-.69 2.765c-.454-.114-.92-.22-1.385-.326l.695-2.783L15.596 6l-.708 2.839c-.376-.086-.746-.17-1.104-.26l.002-.009-2.384-.595-.46 1.846s1.283.294 1.256.312c.7.175.826.638.805 1.006l-.806 3.235c.048.012.11.03.18.057l-.183-.045-1.13 4.532c-.086.212-.303.531-.793.41.018.025-1.256-.313-1.256-.313l-.858 1.978 2.25.561c.418.105.828.215 1.231.318l-.715 2.872 1.727.43.708-2.84c.472.127.93.245 1.378.357l-.706 2.828 1.728.43.715-2.866c2.948.558 5.164.333 6.097-2.333.752-2.146-.037-3.385-1.588-4.192 1.13-.26 1.98-1.003 2.207-2.538zm-3.95 5.538c-.533 2.147-4.148.986-5.32.695l.95-3.805c1.172.293 4.929.872 4.37 3.11zm.535-5.569c-.487 1.953-3.495.96-4.47.717l.86-3.45c.975.243 4.118.696 3.61 2.733z";

export function PairLead({
  coin,
  name,
  logo = null,
  maxLeverage,
  className,
}: {
  /** The market on the chart; null before one is picked. */
  coin: string | null;
  /** The market's name ("Bitcoin"), when the list carries one. */
  name: string | null;
  /** The market's logo (an https address), when the list carries one. */
  logo?: string | null;
  /** The market's own top leverage; null while the market is not known. */
  maxLeverage: number | null;
  className?: string;
}) {
  const ticker = coin ? tickerOf(coin) : "Perps";
  const btc = coin === "BTC";
  const watched = usePerpsWatchlist().includes(coin ?? "");
  // The addresses that failed to load: the market's next picture is tried,
  // and with none left it keeps its letter. Kept by address (the last few),
  // so another market's pictures are tried afresh.
  const [failed, setFailed] = useState<readonly string[]>([]);
  const candidates = btc || !coin ? [] : [logo, venueIconUrl(coin)].filter((a): a is string => !!a);
  const image = candidates.find((a) => !failed.includes(a)) ?? null;
  return (
    <span data-perps-pair={coin ?? ""} className={cn("flex items-center gap-2.5 whitespace-nowrap", className)}>
      <span
        role="img"
        aria-label={name ?? ticker}
        className={cn(
          "relative z-[3] block h-8 w-8 shrink-0 origin-left rounded-xl transition-transform duration-100 ease-out hover:scale-[2.2] motion-reduce:transition-none",
          btc ? "bg-[#f7931a]" : "border border-[#232723] bg-[#1e221e]"
        )}
      >
        {btc ? (
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden className="block h-full w-full">
            <path fill="#ffffff" d={BTC_MARK} />
          </svg>
        ) : image ? (
          // A plain <img>: the address is the source's own and is not on the
          // image optimizer's list of hosts. Nothing about the page goes
          // with the request.
          // eslint-disable-next-line @next/next/no-img-element -- a remote logo, drawn as it comes
          <img
            key={image}
            src={image}
            alt=""
            data-pair-logo
            referrerPolicy="no-referrer"
            decoding="async"
            draggable={false}
            onError={() => setFailed((f) => (f.includes(image) ? f : [...f.slice(-7), image]))}
            className="block h-full w-full rounded-[7px] object-cover"
          />
        ) : (
          <span aria-hidden className="absolute inset-0 flex items-center justify-center text-[14px] font-extrabold leading-none text-white">
            {ticker.slice(0, 1).toUpperCase()}
          </span>
        )}
      </span>
      <span className="flex flex-col">
        <span className="flex items-center gap-1.5">
          <span className="text-[15px] font-bold leading-[18px] text-white">{ticker}</span>
          {maxLeverage != null && maxLeverage > 0 && (
            <span className="box-border flex h-4 items-center rounded border border-[#232723] bg-[#1e221e] px-[5px] text-[10px] font-bold leading-[14px] tabular-nums text-[#c9d1c9]">
              {maxLeverage}×
            </span>
          )}
          {coin && (
            <button
              type="button"
              data-pair-watch={watched ? "on" : "off"}
              aria-pressed={watched}
              aria-label={watched ? `Take ${ticker} off your watchlist` : `Save ${ticker} to your watchlist`}
              title={watched ? "On your watchlist" : "Save to your watchlist"}
              onClick={() => setPerpsWatched(coin, !watched)}
              className={cn(
                "flex h-4 w-4 items-center justify-center rounded transition-colors duration-150",
                watched ? "text-yellow-300 hover:text-yellow-200" : "text-[#8b938b] hover:text-[#86efac]",
                FOCUS_RING
              )}
            >
              <Star size={13} aria-hidden fill={watched ? "currentColor" : "none"} strokeWidth={1.8} />
            </button>
          )}
        </span>
        {name && <span className="text-[11px] font-medium leading-[14px] text-[#8b938b]">{name}</span>}
      </span>
    </span>
  );
}
