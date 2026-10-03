// ChainPill — the chain marker in the BOTTOM-RIGHT corner of a token graphic,
// on every surface (docs/TOKEN_CONTRACTS_SPEC.md §6.1): timeline + grid cue
// cards, the Terminal board row, the DEX screener row, the trading view header.
// Same placement PumpFun uses, so a trader's eye already knows where to look.
//
// ── WHY INLINE SVG ──
// public/chains/*.jpg are founder-uploaded PLATES for the DEX rows' far-left
// square. A corner pill is 16px and sits over arbitrary art; a JPEG there is a
// blurry square with a white halo, and it costs a network round-trip per card
// on a grid of forty. The marks here are vector, fixed-colour, and ship with
// the bundle — no external image, no layout shift.
//
// ── WHY ONLY TWO CHAINS ──
// Sigma launches live on Solana and Robinhood. Base/BNB/Ethereum strings can
// only arrive on an EXTERNAL DexScreener pair, and those rows already lead
// with the chain plate in their far-left square — so for any other chain this
// renders nothing rather than invent a third mark the spec does not define.
//
// SQUARE: rounded-md tile, never rounded-full (scripts/verify-square-branding).

import { cn } from "@/lib/utils";

/** The chains the pill has a mark for. Wider strings are accepted and
 *  render nothing (see the header). */
export type ChainPillChain = "solana" | "robinhood";

/** One size and one offset for every surface — the invariant the spec asks
 *  for, so the pill reads as the SAME object on a 32px avatar and a 480px
 *  thumb. Overlaps the corner by 4px like PumpFun's; the parent must be
 *  `relative` and must not clip (place it in the outer wrapper when the art
 *  itself is overflow-hidden). */
export const CHAIN_PILL_SIZE = 16;
export const CHAIN_PILL_CORNER_CLASS =
  "pointer-events-none absolute -bottom-1 -right-1 z-[9]";

/** The Solana mark — three slanted bars in the brand gradient. Every mount
 *  defines the SAME <linearGradient> under the same id; duplicate ids are
 *  harmless here because `url(#id)` resolves to the first one and they are
 *  byte-identical — forty cards paint the same gradient, none clobbers
 *  another. (A per-mount id would need useId, which this component avoids so
 *  it stays usable inside memo'd, server-first rows.) */
function SolanaMark({ size }: { size: number }) {
  const gid = "sigma-chain-pill-sol-grad";
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden
      className="block"
    >
      <defs>
        <linearGradient id={gid} x1="4" y1="20" x2="20" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#9945FF" />
          <stop offset="1" stopColor="#14F195" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="5" fill="#0a0a0a" />
      {/* top bar — slants down-left at its left end */}
      <path d="M8.1 6.4h11.3l-2.9 2.9H5.2z" fill={`url(#${gid})`} />
      {/* middle bar — slants the other way */}
      <path d="M5.2 10.55h11.3l2.9 2.9H8.1z" fill={`url(#${gid})`} />
      {/* bottom bar */}
      <path d="M8.1 14.7h11.3l-2.9 2.9H5.2z" fill={`url(#${gid})`} />
    </svg>
  );
}

/** The Robinhood "R" tile — a bold R on a dark square with the brand green
 *  ring. A letter, not a feather: at 16px the glyph has to be legible over
 *  bright art, and "R" is what the spec names. */
function RobinhoodMark({ size }: { size: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden
      className="block"
    >
      <rect width="24" height="24" rx="5" fill="#0a0a0a" />
      <rect x="0.75" y="0.75" width="22.5" height="22.5" rx="4.4" fill="none" stroke="#00C805" strokeWidth="1.5" />
      <text
        x="12"
        y="12.6"
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
        fontWeight="900"
        fontSize="14"
        fill="#00C805"
      >
        R
      </text>
    </svg>
  );
}

export function ChainPill({
  chain,
  size = CHAIN_PILL_SIZE,
  corner = true,
  className,
}: {
  /** The launch's chain. Anything but "solana" / "robinhood" renders null. */
  chain: string | null | undefined;
  size?: number;
  /** Default true: absolutely positioned in the art's bottom-right corner.
   *  false → inline, for a legend or a row that lays the pill out itself. */
  corner?: boolean;
  className?: string;
}) {
  if (chain !== "solana" && chain !== "robinhood") return null;
  const label = chain === "solana" ? "Solana" : "Robinhood Chain";
  return (
    <span
      data-testid="chain-pill"
      data-chain={chain}
      title={`On ${label}`}
      aria-label={`On ${label}`}
      className={cn(
        "inline-flex overflow-hidden rounded-md ring-1 ring-black/70 shadow-[0_1px_4px_rgba(0,0,0,0.6)]",
        corner && CHAIN_PILL_CORNER_CLASS,
        className
      )}
      style={{ width: size, height: size }}
    >
      {chain === "solana" ? (
        <SolanaMark size={size} />
      ) : (
        <RobinhoodMark size={size} />
      )}
    </span>
  );
}
