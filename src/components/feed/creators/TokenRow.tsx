"use client";

// TokenRow — the dense list row for the center dock's token panels.
//
// Geometry is the reference app's (58.5px row, 42.5px art — raised from
// 36px on 2026-10-11 to match DockListRow's DOCK_ROW_ART, identity left over
// two lines, figures right-aligned and tabular so decimal points stack
// down the column). Palette and radii are ours.
//
// USD-FIRST (founder law): every figure here is a dollar figure and it
// FAILS CLOSED — a missing or non-finite value prints an em dash, never
// $0 and never a fabricated number.

import { ArtImg, useArtBack } from "@/components/ui/ArtImg";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { chainSign } from "@/lib/marketTokens/chainSign";
import { cn } from "@/lib/utils";
import type { BoardToken } from "./useWorkspaceTokens";

/** Compact USD. "—" for anything not finite and positive, so a token the
 *  vendor has no market cap for can never read as worthless. */
export function usdCompact(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000_000) return `$${(n / 1_000_000_000_000).toFixed(2)}T`;
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

/** Prices need more significant figures than caps — sub-cent tokens are
 *  the norm here and "$0.00" would be a lie about a live price. */
export function usdPrice(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toPrecision(3)}`;
}

export function pct(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  // FOMO's grammar: a direction TRIANGLE rather than a +/- sign. The glyph
  // carries the sign, so the number never repeats it.
  return `${n >= 0 ? "▲" : "▼"}${Math.abs(n).toFixed(2)}%`;
}

// ── THE CHAIN GRAPHIC: ON THE PHONE, ON THE PICTURE'S CORNER (2026-12-24) ──
// Founder, of the phone's token pictures: "The other smaller square graphics
// are to represent what chain the token is being traded on", overlapping the
// bottom right corner; a network's own coin wears none, a stock wears
// Robinhood's, a perp Hyperliquid's (lib/marketTokens/chainSign). So below `lg`
// the picture carries it. The desktop's boards keep the decision under this one
// until the founder says the same of them.
//
// ── NO CHAIN BADGE ON THE DESKTOP, BY FOUNDER DECISION (2026-08-28) ──
// There was a per-chain pill here (word + colour tint). It is gone, and not
// replaced by an icon: "the whole point is FOMO-style trading where you
// don't care what chain the token is on. No full words, no icons."
//
// The chain is still ingested and still on BoardToken — it keys identity
// (chain + tokenAddress) and the ordering logic reads it. It is simply not
// something the reader is asked to think about.
//
// ── ⚠️ UNRESOLVED CONFLICT, FLAGGED NOT OVERRIDDEN (2026-10-09) ──
// The 2026-10-09 design pass asks the Docking Station's LIVE TOKENS module to
// adopt this row's card style, and the card style the founder pointed at
// CARRIES A CHAIN BADGE. Those two instructions cannot both hold on the same
// row: the decision above says no badge and no icon, and the requested style
// says badge.
//
// NOTHING WAS CHANGED ON THE DESKTOP. The founder's own instruction for this
// collision was to flag it rather than silently override a standing decision,
// so:
//   • this row, and every board in this directory that uses it, stays
//     badge-free there;
//   • if the dock's Live Tokens module ships the badge, the two surfaces will
//     disagree about whether the chain is worth showing — that is the thing
//     to decide, and it needs the founder, not a patch here;
//   • the DEX chain-graphic fix in the same pass is a DIFFERENT component
//     (DexScreener, which already has chain tiles and was showing the wrong
//     ones). Fixing wrong tiles is not the same act as adding tiles, and it
//     is not evidence this decision was reversed.
// Do not resolve this by editing this file. Resolve it with the founder.

/** Token art. External tokens carry a vendor image URL; when it is absent
 *  or fails we show the symbol's first characters rather than a broken
 *  image or someone else's logo. */
function TokenArt({ token }: { token: BoardToken }) {
  const art = useArtBack(token.imageUrl || null);
  // Whatever the picture is, it fills the tile's rounded square: never a
  // circle inside one (ui/ArtImg; the tile clips). On the phone no line is
  // drawn round it: "there shouldn't be a border around any tokens".
  return (
    <span className="relative shrink-0">
      {token.imageUrl && art.shown ? (
        <span className="block h-[42.5px] w-[42.5px] shrink-0 overflow-hidden rounded-xl bg-[#1b1e1b] ring-inset ring-ink-700 lg:ring-1">
          <ArtImg
            src={token.imageUrl}
            aria-hidden
            loading="lazy"
            width={36}
            height={36}
            className="h-full w-full object-cover"
            onError={art.onError}
          />
        </span>
      ) : (
        <span
          aria-hidden
          className="grid h-[42.5px] w-[42.5px] shrink-0 place-items-center rounded-xl bg-ink-800 text-[12px] font-extrabold text-ink-300 ring-inset ring-ink-700 lg:ring-1"
        >
          {token.symbol.slice(0, 3).toUpperCase()}
        </span>
      )}
      <ChainCorner
        chain={chainSign({ chain: token.chain, ticker: token.symbol, address: token.tokenAddress })}
        size={17}
        className="lg:hidden"
      />
    </span>
  );
}

export function TokenRow({
  token,
  selected,
  onOpen,
  figure = "marketCap",
  move,
}: {
  token: BoardToken;
  selected: boolean;
  onOpen: (token: BoardToken) => void;
  /** The move to print in place of the token's 24h one — the phone homepage
   *  passes the move over the window its Filters sheet sorts by, so a list
   *  ranked by the last hour does not show a day's change beside each row.
   *  The token itself is untouched (it is what the click hands the docking
   *  station). Absent everywhere else: the row prints the 24h move as before.
   *  Null prints the em dash, as an unknown 24h move does. */
  move?: number | null;
  /** The headline figure. "marketCap" (the default, so every Memes row
   *  renders exactly as before) is the market cap with its muted "MC";
   *  "price" (the Stocks board) is the price, bare. See the note at the
   *  figures below. Null draws no figures at all: an NFT collection in the
   *  phone's search, whose floor is not on record. */
  figure?: "marketCap" | "price" | null;
}) {
  const change = move !== undefined ? move : token.change24hPct;
  const hasChange = typeof change === "number" && Number.isFinite(change);

  return (
    <button
      type="button"
      onClick={() => onOpen(token)}
      aria-pressed={selected}
      className={cn(
        "group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
        selected
          ? "bg-white/[0.06] ring-1 ring-green-400/40"
          : "hover:bg-white/[0.05]"
      )}
    >
      <TokenArt token={token} />

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] font-bold leading-none text-white">
          {token.symbol}
        </span>
        <span className="truncate text-[11px] leading-none text-ink-400">
          {token.name}
        </span>
      </span>

      {/* The figures carry the row. FOMO sets them heavier than the
          identity beside them — the headline figure in extrabold, the move
          directly under it in the same weight — so the eye lands on the
          number first when scanning a long list.

          ONE CARD, TWO HEADLINES. On a Memes row (`figure`'s default) the
          headline is the market cap with a muted "MC" suffix. A Stocks row
          passes figure="price" (founder 2026-11-25: "same card layout, same
          styling, just its own tab"): an equity is read by its price and the
          registry has no market cap for it, so the SAME span prints usdPrice()
          — the formatter the Stocks board's own row used before it moved onto
          this one — with NO suffix, because the figure is not a market cap.
          Same span, same classes, same move line under it; both fail closed
          to the em dash. */}
      {figure === null ? null : (
      <span className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
        <span className="text-[13.5px] font-extrabold leading-none text-white">
          {figure === "price" ? (
            usdPrice(token.priceUsd)
          ) : (
            <>
              {usdCompact(token.marketCapUsd)}
              <span className="ml-1 text-[10.5px] font-bold text-ink-500">MC</span>
            </>
          )}
        </span>
        <span
          className={cn(
            "text-[12px] font-extrabold leading-none",
            !hasChange
              ? "text-ink-400"
              : change >= 0
                ? "text-green-400"
                : "text-rose-400"
          )}
        >
          {pct(change)}
        </span>
      </span>
      )}
    </button>
  );
}
