// ⚠️ DEAD CODE — NOT MOUNTED ANYWHERE (verified 2026-08-29: outside this file
// and its sibling CrossChainBuy.tsx, every reference in the repo is a comment —
// src/lib/wallets/chains.ts and src/app/api/intents/quote/route.ts).
// Commit efe49a2 ("take the cross-chain UI out of the Portfolio") deleted the
// import and the <CrossChainPositions /> mount from PortfolioPanels.tsx: the
// founder owns the multi-chain UI and asked for NO separate section and NO new
// buy surface — a cross-chain buy plugs into the existing Quick Buy flow.
// These two files stay on disk as REFERENCE ONLY. Do not re-mount them without
// the founder's sign-off: everything underneath (/api/positions,
// /api/positions/sell, the intents routes) is live and moves REAL mainnet
// money. The notes below describe the design as built, not a shipped surface.

"use client";

// CrossChainPositions — what the user bought on Base / BNB / Robinhood, and
// the way back out.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS EXISTS SEPARATELY FROM "Token holdings"
// ══════════════════════════════════════════════════════════════════════════
// The existing Tokens panel lists SIGMA launches, keyed on a Solana mint. A
// token bought cross-chain has no mint, no TokenLaunch row and no chart — the
// data model has no notion of it. Rather than force it into a shape that does
// not fit, these are their own section with their own affordance.
//
// ── THE POINT OF THE SELL BUTTON ──
// Until now a cross-chain buy was a one-way door: the token could not be sold
// (§3.8's arm does not exist), could not be withdrawn (the withdrawal route
// only moves the chain's stablecoin) and could not be moved without gas. This
// is the exit — a same-chain swap into that chain's stablecoin for ~$0.003,
// after which the deposit watcher credits it to the USD balance.
//
// Proceeds are NOT instant, and the copy says so: the watcher credits them
// after finality, PENDING first and then available.

import { useState } from "react";
import { AlertCircle, ArrowDownLeft, ExternalLink, Fuel, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { CrossChainBuy } from "./CrossChainBuy";
import {
  usePositions,
  useSellPosition,
  type Position,
} from "@/lib/execution/usePositions";

const CARD = "rounded-2xl border border-ink-700 bg-ink-800";

function fmtBalance(raw: string | null, decimals: number | null): string {
  if (raw == null || decimals == null) return "—";
  const n = Number(raw) / 10 ** decimals;
  if (n === 0) return "0";
  // NEVER exponential. A gas balance of 0.000607 ETH rendered as "6.07e-4" is
  // developer output; people read their own money in decimals. Small balances
  // are the NORM on these chains, so the small case is the main case.
  if (n < 0.00000001) return "<0.00000001";
  return n.toFixed(n < 1 ? 8 : 6).replace(/\.?0+$/, "");
}

function explorerFor(chain: string, hash: string): string {
  const base =
    chain === "base"
      ? "https://basescan.org/tx/"
      : chain === "bsc"
        ? "https://bscscan.com/tx/"
        : "https://explorer.mainnet.chain.robinhood.com/tx/";
  return base + hash;
}

function PositionRow({ p, onSold }: { p: Position; onSold: () => void }) {
  const { state, sell, reset } = useSellPosition();
  const busy =
    state.phase === "quoting" ||
    state.phase === "approving" ||
    state.phase === "swapping";

  return (
    <div className="px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-white">
              {p.symbol ?? "Unknown token"}
            </span>
            <span className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-semibold text-ink-400">
              {p.chainLabel}
            </span>
            {p.kind === "stranded" && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300"
                title="Your order bridged but the final swap didn't run"
              >
                <TriangleAlert size={9} />
                stuck
              </span>
            )}
            {p.kind === "review" && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300"
                title="This order failed and is being investigated"
              >
                <AlertCircle size={9} />
                under review
              </span>
            )}
            {p.kind === "gas" && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-ink-700 px-2 py-0.5 text-[10px] font-semibold text-ink-300"
                title="Pays transaction fees on this chain"
              >
                <Fuel size={9} />
                gas
              </span>
            )}
          </div>
          <div className="mt-0.5 font-mono text-[12px] tabular-nums text-ink-400">
            {p.kind === "review" ? (
              <span className="text-amber-300/80">
                {p.valueUnavailable?.detail ?? "Under review."}
              </span>
            ) : p.error ? (
              // A read failure is NOT a zero balance. Saying "0" here would
              // read as "your position is gone".
              <span className="text-amber-300/80">
                balance unavailable — could not read {p.chainLabel}
              </span>
            ) : (
              `${fmtBalance(p.balanceRaw, p.decimals)} ${p.symbol ?? ""}`
            )}
          </div>
        </div>

        {p.sellable && !p.error ? (
          <button
            type="button"
            onClick={() => void sell(p).then((ok) => ok && onSold())}
            disabled={busy}
            className={cn(
              "shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-bold transition",
              busy
                ? "bg-ink-700 text-ink-400 cursor-wait"
                : "bg-green-500 text-black hover:bg-green-400"
            )}
          >
            {busy ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>
                  {state.phase === "quoting"
                    ? "Pricing…"
                    : state.phase === "approving"
                      ? "Approve…"
                      : "Selling…"}
                </span>
              </>
            ) : (
              <>
                <ArrowDownLeft size={13} />
                <span>Sell to balance</span>
              </>
            )}
          </button>
        ) : (
          <span
            className="shrink-0 max-w-[9rem] text-right text-[12px] leading-tight tabular-nums text-ink-400"
            title={p.reason ?? "Could not read this chain right now"}
          >
            {p.error
              ? "unavailable"
              : p.kind === "review"
                // "no market here" would be a nonsense answer for funds whose
                // location is the open question.
                ? "investigating"
                : p.kind === "gas"
                  ? "pays fees"
                  : "no market here"}
          </span>
        )}
      </div>

      {p.kind === "stranded" && p.reason && !p.error && (
        <p className="mt-1.5 rounded-lg bg-amber-400/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-300">
          {p.reason}
        </p>
      )}

      {state.phase === "done" && (
        <div className="mt-2 rounded-xl bg-green-500/10 px-3 py-2 text-[11px] text-green-300">
          Sold for about ${state.expectedOut} {state.stableSymbol}. It will
          appear in your balance once the transfer settles — not instantly.{" "}
          <a
            href={explorerFor(p.chain, state.txHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 underline"
          >
            View <ExternalLink size={10} />
          </a>
        </div>
      )}
      {state.phase === "error" && (
        <div className="mt-2 flex items-start gap-1.5 rounded-xl bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
          <TriangleAlert size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            {state.message}{" "}
            <button onClick={reset} className="underline">
              dismiss
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

export function CrossChainPositions() {
  const { positions, loading, error, refresh } = usePositions();
  const [justSold, setJustSold] = useState(0);

  // ── SILENT WHILE LOADING; NEVER SILENT FOR A SIGNED-IN USER ──
  // This section used to hide itself entirely when the user held nothing, which
  // was right while it could only LIST holdings. It is wrong now that it also
  // contains the only cross-chain BUY in the app: hiding it from everyone who
  // has never bought means nobody can ever make their first purchase.
  //
  // Signed-out is still silent. `positions == null` with no error is the 401
  // case — the hook deliberately reports a signed-out read as "no error" — so a
  // logged-out preview renders nothing at all, as before.
  const signedOut = !error && positions == null;
  if (loading || signedOut) return null;
  const empty = !error && positions !== null && positions.length === 0;

  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold text-white">Other chains</h3>
        <span className="text-xs text-ink-500">
          {error ? "" : empty ? "" : `${positions?.length ?? 0} position(s)`}
        </span>
      </div>

      {error ? (
        <div className={cn(CARD, "px-4 py-6 text-center text-xs text-amber-300/80")}>
          Couldn&apos;t load positions right now.{" "}
          <button onClick={() => void refresh()} className="underline">
            retry
          </button>
        </div>
      ) : empty ? (
        <div className={cn(CARD, "px-4 py-5 text-center")}>
          <div className="text-[13px] font-semibold text-white">
            Nothing on other chains yet
          </div>
          <div className="mt-1 text-[11px] text-ink-500">
            Your balance can buy tokens on Base, BNB Chain and Robinhood Chain.
          </div>
        </div>
      ) : (
        <div className={cn(CARD, "divide-y divide-white/[0.05] overflow-hidden")}>
          {positions?.map((p) => (
            <PositionRow
              key={`${p.chain}:${p.token}:${justSold}`}
              p={p}
              onSold={() => {
                // Re-read after a sell: the balance is now lower (or gone) and
                // the row must reflect the chain, not our optimism.
                setJustSold((n) => n + 1);
                void refresh();
              }}
            />
          ))}
        </div>
      )}
      <CrossChainBuy />
    </section>
  );
}
