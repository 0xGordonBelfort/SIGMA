"use client";
// Three lines at the top of the perps tab's right-hand column, directly above
// the order book: what the test wallet can still put into a trade, its
// position in the market on screen, and that position's PNL. They are account
// facts, not Max AI output, so they are drawn for a non-subscriber too.
// Every figure is the venue's own from the account state the tab already
// polls. The one thing worked out here is the PNL of the SELECTED market,
// which follows the tab's single live mark (handed in — this file must never
// open a subscription of its own) through the same formula the position
// strip uses. Unknown is "—", never a made-up number; a wallet that is flat
// in this market reads "None" with no PNL.
// Read-only: nothing here is a control, and nothing here may ever send.
import type { ReactNode } from "react";
import { cn } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { COLUMN_CARD } from "./columnTheme";
import { known, positionPnl, signedUsd, tone, usd } from "./PositionStrip";
import type { TestnetAccount } from "./useTestnet";

function Line({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    // A fixed height per line: the block is the same height whatever it
    // shows, so the order book and the ticket under it never move when a
    // position opens or the account state arrives.
    <div className="flex h-[18px] items-center justify-between gap-3">
      <dt className={cn(MICRO, "shrink-0")}>{label}</dt>
      <dd className={cn("min-w-0 truncate text-[12px] font-bold tabular-nums text-white", className)}>{children}</dd>
    </div>
  );
}

export function AccountLines({
  account,
  coin,
  liveMark,
  className,
}: {
  /** The test wallet's state; null while it is not known or cannot be read. */
  account: TestnetAccount | null;
  /** The market on screen: the one `liveMark` belongs to. */
  coin: string | null;
  /** That market's live mark from the tab's single price feed; null until it
   *  has spoken. */
  liveMark: number | null;
  className?: string;
}) {
  const position = account && coin ? (account.positions.find((p) => p.coin === coin && p.size !== 0) ?? null) : null;
  const pnl = position ? positionPnl(position, liveMark) : null;
  return (
    <section aria-label="Account" className={cn(COLUMN_CARD, "min-w-0 px-3 py-2", className)}>
      <dl>
        <Line label="Available to trade">{usd(account?.withdrawable)}</Line>
        <Line label="Current position">
          {!account || !coin ? (
            "—"
          ) : !position ? (
            "None"
          ) : (
            <>
              {Math.abs(position.size).toLocaleString("en-US", { maximumFractionDigits: 8 })} {position.coin}{" "}
              {/* The side is a word; the colour only repeats it. */}
              <span className={position.size > 0 ? "text-[#4ade80]" : "text-[#fb7185]"}>
                {position.size > 0 ? "Long" : "Short"}
              </span>
            </>
          )}
        </Line>
        {/* signedUsd writes the + or − out, so the colour is never the only
            thing telling a gain from a loss. */}
        <Line label="PNL" className={known(pnl) ? tone(pnl) : undefined}>
          {signedUsd(pnl)}
        </Line>
      </dl>
    </section>
  );
}
