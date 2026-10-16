// ProfileHoldings — the body behind TWO tabs (founder 2026-10-06):
//
//   • POSITIONS — the live book, open rows only. The profile's default tab.
//   • HOLDINGS  — the archive: the same open rows PLUS the closed ones,
//                 each with what it realized.
//
// One component because it is one vocabulary; `closedRows` is what separates
// the two.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE HOLDINGS TAB IS THE PUBLIC HOLDINGS SURFACE (founder, 2026-10-09)
// ─────────────────────────────────────────────────────────────────────────────
// Radical transparency: everything on-chain is public, so a profile's Holdings
// tab shows that account's real book — token positions, NFT positions and
// diamond positions — to anyone looking. Privacy is an anonymous account, not
// a per-field gate. The Portfolio PAGE stays personal and is explicitly NOT
// opened up; this tab is what makes that split workable, so it has to be real.
//
// ⚠️ WHAT THIS REPLACED, because it was worse than "not wired yet". `rows` had
// a DEFAULT of DEMO_HOLDINGS, and page.tsx passed `undefined` whenever the
// demo flag was off — so the default fired and every profile on production
// rendered the SAME five invented positions (SOL / GOAT / FWOG / USDC /
// MOODENG) under a "Demo data" chip. A chip is not consent to show a stranger
// a book they do not have. `rows` is now undefined-means-fixture ONLY for the
// Positions tab, which still has no real feed, and the Holdings tab passes
// real rows from getMarketHoldings().
//
// ⚠️ THE NEW SECTIONS ARE ARCHIVE-ONLY, ON PURPOSE. NFTs and diamonds render
// on the HOLDINGS tab and not on Positions. Positions is documented as "the
// live book" — a trading view — and quietly turning it into a portfolio would
// change a tab nobody asked to change. `archive` already distinguishes them.
//
// Rows with an `href` are real links (audit 2026-08-10: every row was an
// inert div). The demo token rows therefore reference FIXTURE LAUNCHES —
// tokens /trade-view-v2 actually renders — never invented tickers whose
// deep link would 404. SOL/USDC stay unlinked: chain assets, no token page.

import Link from "next/link";
import { cn } from "@/lib/utils";

/** A position that is no longer open — the archive half. */
export interface ProfileClosedRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  /** Realized dollars. */
  pnlUsd: number;
  /** The same, as a percent of cost. */
  pnlPct: number;
  /** "6d ago". */
  closedAgo: string;
  href?: string | null;
}

/** One NFT position, grouped per collection. */
export interface ProfileNftRow {
  collectionId: string;
  collectionName: string;
  collectionSlug: string;
  /** How many pieces of this collection the account holds. */
  count: number;
  /** Composited art of one held piece, when a render exists. */
  imageUrl?: string | null;
  /** NULL and expected to stay null: valuing a bag needs a floor price, and
   *  there is no Listing model to derive one from. Never 0 — see fmtUsdish. */
  valueUsd?: number | null;
  /** How many of them are currently listed. */
  listed?: number;
  href?: string | null;
}

/** One diamond NFT position. */
export interface ProfileDiamondRow {
  id: string;
  title: string;
  imageUrl?: string | null;
  glyph?: string;
  valueUsd?: number | null;
}

export interface ProfileHoldingRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  /** Token art, when the launch has any. Falls back to `emoji`. */
  imageUrl?: string | null;
  /* NULLABLE because a REAL feed can know a position exists and not know what
     it is worth: the chain gives the balance, the price comes from a separate
     source that can be missing. Null renders an em dash, never $0.00 — a
     fabricated zero on a money surface is the one failure these rows must not
     have. */
  amount: number | null;
  valueUsd: number | null;
  change24h: number | null;
  /** Deep link for the row (the token's trading view). Omit/null → the
   *  row renders inert (SOL/USDC have no token page). */
  href?: string | null;
}

const DEMO_HOLDINGS: ProfileHoldingRow[] = [
  { mint: "demo-sol", ticker: "SOL", name: "Solana", emoji: "◎", amount: 12.4, valueUsd: 1884.8, change24h: 2.1 },
  { mint: "GoaT8Y3hHmnUYHpcA1aT5RnNZ7zhMHb1xJunkpAPsigma", ticker: "GOAT", name: "Goatseus Maximus", emoji: "🐐", amount: 128_000, valueUsd: 642.2, change24h: 18.4, href: "/trade-view-v2/GoaT8Y3hHmnUYHpcA1aT5RnNZ7zhMHb1xJunkpAPsigma" },
  { mint: "FwOg7Q8KGNFsT2PXjwMmKR5jL3VqHbpJaXkY1Apsigma", ticker: "FWOG", name: "Fwog", emoji: "🐸", amount: 54_200, valueUsd: 301.7, change24h: -6.2, href: "/trade-view-v2/FwOg7Q8KGNFsT2PXjwMmKR5jL3VqHbpJaXkY1Apsigma" },
  { mint: "demo-usdc", ticker: "USDC", name: "USD Coin", emoji: "$", amount: 250, valueUsd: 250, change24h: 0 },
  { mint: "MoO4DengR5jKvqLU7yQ6Vj1VgABHaXYwhfDqNqsigma", ticker: "MOODENG", name: "Moo Deng", emoji: "🦛", amount: 9_100, valueUsd: 96.4, change24h: 9.5, href: "/trade-view-v2/MoO4DengR5jKvqLU7yQ6Vj1VgABHaXYwhfDqNqsigma" },
];

/** The one string an unknown figure becomes. Never "$0.00". */
const DASH = "—";

function fmtUsd(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** fmtUsd for a figure that may genuinely be unknown. */
function fmtUsdish(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? DASH : fmtUsd(n);
}

function fmtAmount(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return DASH;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

/** Sum that stays honest about gaps: null when NOTHING in the list carries a
 *  value, so an all-unpriced book reads "—" rather than "$0.00". A partial sum
 *  is still returned (and is still a floor, not a total) when at least one row
 *  is priced — which is the same compromise the σ drawer makes. */
function sumUsd(values: (number | null | undefined)[]): number | null {
  const known = values.filter((v): v is number => v != null && Number.isFinite(v));
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

export function ProfileHoldings({
  rows,
  closedRows,
  nfts,
  diamonds,
  closedUnavailable = false,
  readFailed = false,
}: {
  /** UNDEFINED MEANS FIXTURE, and that is the whole demo-chip mechanism: a
   *  caller with a real feed passes an array (empty is a real answer), and a
   *  caller with none passes nothing and gets the sample list, labelled. The
   *  chip is therefore DERIVED from what is actually rendered rather than
   *  tracked beside it, so it cannot drift out of step. */
  rows?: ProfileHoldingRow[];
  /** Present ⇒ this is the ARCHIVE (the Holdings tab): the closed section
   *  renders under the open one. Absent ⇒ the live book (Positions). */
  closedRows?: ProfileClosedRow[];
  /** Archive only. Real NFT positions, grouped per collection. */
  nfts?: ProfileNftRow[];
  /** Archive only. Real diamond NFT positions. */
  diamonds?: ProfileDiamondRow[];
  /** True when the closed section is empty because no trade-history layer
   *  EXISTS — not because this account closed nothing. Two different facts,
   *  and the empty state says which. */
  closedUnavailable?: boolean;
  /** True when the holdings READ failed.
   *
   *  ⚠️ A FAILED READ IS NOT AN EMPTY BOOK, and it is not an excuse for the
   *  sample list either. Without this the caller's only options were to pass
   *  `undefined` — which falls through to DEMO_HOLDINGS and would put five
   *  invented positions on a stranger's profile during an RPC outage — or to
   *  pass `[]`, which asserts they hold nothing. Both are false statements
   *  about somebody's money. This renders neither. */
  readFailed?: boolean;
}) {
  /** See the `rows` prop: undefined is the only fixture signal. */
  const usingFixtureRows = rows === undefined;
  const tokenRows = rows ?? DEMO_HOLDINGS;
  const total = sumUsd(tokenRows.map((r) => r.valueUsd));
  const archive = closedRows != null;
  return (
    <div data-testid={archive ? "profile-holdings" : "profile-positions"}>
      <div className="flex items-center justify-between px-4 pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
          {archive ? "Open value" : "Total value"}{" "}
          <span className="ml-1 text-[13px] font-extrabold tabular-nums normal-case tracking-normal text-white">
            {fmtUsdish(total)}
          </span>
        </div>
        {/* Honesty chip, and it now has an OFF state. Shown only while this
            list is the built-in sample — i.e. the caller had no real feed to
            pass. The Holdings tab passes one, so the chip is gone there. */}
        {usingFixtureRows && (
          <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-amber-300 ring-1 ring-inset ring-amber-400/30">
            Demo data
          </span>
        )}
      </div>
      {/* No dividers (founder 2026-10-06): FOMO's list is rows of data with
          nothing drawn between them. The hover tint is the only separation. */}
      <div className="mt-2">
        {tokenRows.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-ink-400">
            {readFailed
              ? "Couldn't read this account's holdings just now."
              : "No token positions."}
          </div>
        ) : null}
        {tokenRows.map((r) => {
          const body = (
            <>
              {/* 44px square-rounded art — the prominence FOMO gives it. */}
              <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-ink-900 text-[22px] ring-1 ring-inset ring-white/10">
                {r.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
                ) : (
                  r.emoji
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-extrabold leading-tight text-white">
                  ${r.ticker}
                </div>
                {/* The size held, FOMO's "37.2M BONER". It used to ride on the
                    right next to the percentage; nothing sits there now. */}
                <div className="truncate text-[12px] leading-tight text-ink-400">
                  {fmtAmount(r.amount)} {r.ticker}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[15px] font-extrabold leading-tight tabular-nums text-white">
                  {fmtUsdish(r.valueUsd)}
                </div>
                <div
                  className={cn(
                    "text-[12.5px] font-bold leading-tight tabular-nums",
                    r.change24h == null
                      ? "text-ink-400"
                      : r.change24h > 0
                        ? "text-green-400"
                        : r.change24h < 0
                          ? "text-rose-400"
                          : "text-ink-400"
                  )}
                >
                  {r.change24h == null
                    ? DASH
                    : `${r.change24h > 0 ? "▲+" : r.change24h < 0 ? "▼" : ""}${r.change24h.toFixed(2)}%`}
                </div>
              </div>
            </>
          );
          const rowCls = "flex items-center gap-3 px-4 py-2.5";
          return r.href ? (
            <Link
              key={r.mint}
              href={r.href}
              className={cn(rowCls, "transition hover:bg-white/[0.04]")}
            >
              {body}
            </Link>
          ) : (
            <div key={r.mint} className={rowCls}>
              {body}
            </div>
          );
        })}
      </div>

      {/* ── NFT POSITIONS ──────────────────────────────────────────────
          Archive only (see the header). Grouped per COLLECTION rather than
          listed per piece: a 40-piece holder would otherwise push every other
          section off the screen, and the collection is the unit a reader
          actually recognises. Links go to /collections/<slug>, which is a
          shipped route — deliberately NOT the marketplace's own item page,
          which lives on the dev-only /preview mount and would 404 here. */}
      {archive && nfts != null && (
        <div data-testid="profile-holdings-nfts">
          <div className="flex items-center justify-between border-t border-ink-700/50 px-4 pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
              NFTs{" "}
              <span className="ml-1 text-[13px] font-extrabold tabular-nums normal-case tracking-normal text-white">
                {nfts.reduce((n, r) => n + r.count, 0)}
              </span>
            </div>
            {/* No total: valuing a bag needs a floor price and there is no
                Listing model to take one from. An "Est. value" here would be
                the most confident wrong number on the page. */}
            <span className="text-[10.5px] text-ink-500">No floor to value</span>
          </div>
          {nfts.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-ink-400">
              {readFailed ? "Couldn't read this account's NFTs." : "No NFTs held."}
            </div>
          ) : (
            <div className="mt-2">
              {nfts.map((r) => {
                const body = (
                  <>
                    <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-ink-900 text-[18px] ring-1 ring-inset ring-white/10">
                      {r.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={r.imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
                      ) : (
                        "◆"
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-extrabold leading-tight text-white">
                        {r.collectionName}
                      </div>
                      <div className="truncate text-[12px] leading-tight text-ink-400">
                        {r.count} {r.count === 1 ? "item" : "items"}
                        {r.listed ? ` · ${r.listed} listed` : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[15px] font-extrabold leading-tight tabular-nums text-white">
                        {fmtUsdish(r.valueUsd)}
                      </div>
                    </div>
                  </>
                );
                const rowCls = "flex items-center gap-3 px-4 py-2.5";
                return r.href ? (
                  <Link
                    key={r.collectionId}
                    href={r.href}
                    className={cn(rowCls, "transition hover:bg-white/[0.04]")}
                  >
                    {body}
                  </Link>
                ) : (
                  <div key={r.collectionId} className={rowCls}>
                    {body}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── DIAMOND POSITIONS ──────────────────────────────────────────
          Archive only. cNFT ownership is a public on-chain index (DAS), so
          this is the same class of fact as the token balances above. */}
      {archive && diamonds != null && (
        <div data-testid="profile-holdings-diamonds">
          <div className="flex items-center justify-between border-t border-ink-700/50 px-4 pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
              Diamonds{" "}
              <span className="ml-1 text-[13px] font-extrabold tabular-nums normal-case tracking-normal text-white">
                {diamonds.length}
              </span>
            </div>
            <span className="text-[10.5px] text-ink-500">
              {fmtUsdish(sumUsd(diamonds.map((d) => d.valueUsd)))}
            </span>
          </div>
          {diamonds.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-ink-400">
              {readFailed ? "Couldn't read this account's diamonds." : "No diamond NFTs held."}
            </div>
          ) : (
            <div className="mt-2">
              {diamonds.map((d) => (
                <div key={d.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-ink-900 text-[20px] ring-1 ring-inset ring-white/10">
                    {d.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={d.imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
                    ) : (
                      d.glyph || "◆"
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-extrabold leading-tight text-white">
                      {d.title}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-[15px] font-extrabold leading-tight tabular-nums text-white">
                    {fmtUsdish(d.valueUsd)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {archive && (
        <div data-testid="profile-holdings-closed">
          <div className="flex items-center justify-between border-t border-ink-700/50 px-4 pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
              Closed{" "}
              <span className="ml-1 text-[13px] font-extrabold tabular-nums normal-case tracking-normal text-white">
                {closedRows.length}
              </span>
            </div>
            <span className="text-[10.5px] text-ink-500">Realized</span>
          </div>
          {closedRows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-ink-400">
              {/* Two different facts, and saying the wrong one is a claim about
                  somebody's trading. "Nothing closed yet" asserts this account
                  has never closed a position; it is only true once something
                  could have recorded one. */}
              {closedUnavailable
                ? "Closed positions aren't recorded yet — Sigma has no trade-history layer, so this archive stays empty until one lands."
                : "Nothing closed yet."}
            </div>
          ) : (
            <div className="mt-2">
              {closedRows.map((r) => {
                const body = (
                  <>
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink-900 text-[22px] opacity-70 ring-1 ring-inset ring-white/10">
                      {r.emoji}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-extrabold leading-tight text-ink-200">
                        ${r.ticker}
                      </div>
                      <div className="truncate text-[12px] leading-tight text-ink-500">
                        Closed {r.closedAgo}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div
                        className={cn(
                          "text-[15px] font-extrabold leading-tight tabular-nums",
                          r.pnlUsd >= 0 ? "text-green-400" : "text-rose-400"
                        )}
                      >
                        {r.pnlUsd >= 0 ? "+" : "-"}
                        {fmtUsd(Math.abs(r.pnlUsd))}
                      </div>
                      <div
                        className={cn(
                          "text-[12.5px] font-bold leading-tight tabular-nums",
                          r.pnlPct >= 0 ? "text-green-400" : "text-rose-400"
                        )}
                      >
                        {r.pnlPct >= 0 ? "▲+" : "▼"}
                        {r.pnlPct.toFixed(2)}%
                      </div>
                    </div>
                  </>
                );
                const rowCls = "flex items-center gap-3 px-4 py-2.5";
                return r.href ? (
                  <Link
                    key={r.mint}
                    href={r.href}
                    className={cn(rowCls, "transition hover:bg-white/[0.04]")}
                  >
                    {body}
                  </Link>
                ) : (
                  <div key={r.mint} className={rowCls}>
                    {body}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
