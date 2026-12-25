"use client";

// The small parts every phone Perps screen shares: a market's picture, the
// chip with its highest leverage, and the chip that says which way a trade is.
// Drawn and approved with the eight Perps screens (founder, 2026-12-24: "Looks
// good but make sure all token graphics are square with rounded corners.").

import { useState } from "react";
import { ArtImg } from "@/components/ui/ArtImg";
import { perpLogoUrl, tickerOf } from "../marketNames";

/** The addresses that turned out to have no picture: the next tile of the
 *  same market starts with its letter. */
const none = new Set<string>();

/** A market's picture, filling the tile it is put in (the tile clips), or the
 *  first letter of its ticker. */
export function PerpLogo({ coin, logo, lazy, blank }: { coin: string; logo?: string | null; lazy?: boolean; blank: string }) {
  const src = perpLogoUrl(coin, logo);
  const [lost, setLost] = useState<string | null>(null);
  if (!src || lost === src || none.has(src)) {
    return (
      <span aria-hidden className={blank}>
        {tickerOf(coin).slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <ArtImg
      src={src}
      aria-hidden
      loading={lazy ? "lazy" : undefined}
      className="block h-full w-full object-cover"
      onError={() => {
        none.add(src);
        setLost(src);
      }}
    />
  );
}

/** "x40": the most leverage a market allows, beside its ticker. */
export function MaxLeverageChip({ max, small }: { max: number | null | undefined; small?: boolean }) {
  if (!max || max <= 0) return null;
  return (
    <span
      className="inline-flex flex-none items-center rounded-[5px] bg-[#1b1f1b] font-bold leading-none tabular-nums text-[#9899a3]"
      style={small ? { height: 15, padding: "0 4.5px", fontSize: 10 } : { height: 18, padding: "0 6px", fontSize: 12 }}
    >
      x{max}
    </span>
  );
}

/** "x10 LONG": how much and which way. A closed trade's leverage is on record
 *  nowhere: it says which way alone. */
export function SideChip({ side, leverage }: { side: "long" | "short"; leverage?: number }) {
  return (
    <span
      className="inline-block flex-none whitespace-nowrap rounded-[5px] px-1.5 align-middle text-[11.5px] font-bold leading-[18px] tracking-[0.01em]"
      style={side === "long" ? { background: "rgba(74,222,128,.14)", color: "#4ade80" } : { background: "rgba(251,113,133,.15)", color: "#fb7185" }}
    >
      {leverage !== undefined ? `x${leverage} ` : ""}
      {side === "long" ? "LONG" : "SHORT"}
    </span>
  );
}
