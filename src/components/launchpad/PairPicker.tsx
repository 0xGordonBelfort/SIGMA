"use client";

// The pairing step of create-coin: which asset a launch is denominated in.
//
// ── LISTING IS NOT ENABLEMENT, AND THE UI MUST NOT PRETEND OTHERWISE ──
// All 93 pump.fun Custom Pairs are shown. Only the ones the DEPLOYED PROGRAMS
// can actually hold are selectable, and the reason a row is disabled is DERIVED
// from quoteAssets.ts — never a hardcoded string here. A picker that offers a
// pair the chain will reject is the same defect as a status page asserting its
// own health: it looks complete and is lying.
//
// Today that means SOL is selectable and 92 rows are not — 67 because they are
// Token-2022 and TRANSPORT_SUPPORT.solana.token2022 is false, and all 92 because
// the curve holds lamports on the Market PDA and has no quote vault of any kind
// (TRANSPORT_SUPPORT.solana.nonNative). Both flags are claims about deployed
// code. When the program gains a quote vault they flip and these rows light up
// with no change to this file.

import * as React from "react";
import {
  PUMP_PAIRS,
  PUMP_PAIR_CLASSES,
  PUMP_PAIRS_SOURCE,
  type PumpPair,
  type PumpPairClass,
} from "@/lib/launchpad/pumpPairs";
import { TileAvatar } from "@/components/brand/TileAvatar";

const CLASS_LABEL: Record<PumpPairClass, string> = {
  native: "Native",
  stable: "Stablecoins",
  equity: "Stocks & ETFs",
  metal: "Metals",
  crypto: "Crypto",
  meme: "Memecoins",
};

export type PairAvailability = {
  /** True when the deployed programs can hold this as a quote asset. */
  selectable: boolean;
  /** Derived reasons it cannot be, in the registry's own words. Never invented here. */
  reasons: readonly string[];
};

export function PairPicker({
  value,
  onChange,
  availabilityFor,
}: {
  value: string;
  onChange: (key: string) => void;
  /** Injected so this component owns no policy — the caller derives it from
   *  quoteAssets.ts. A picker that decides its own gating is a second source of
   *  truth about what the chain accepts. */
  availabilityFor: (p: PumpPair) => PairAvailability;
}) {
  const [q, setQ] = React.useState("");
  const [cls, setCls] = React.useState<PumpPairClass | "all">("all");

  const rows = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return PUMP_PAIRS.filter((p) => {
      if (cls !== "all" && p.class !== cls) return false;
      if (!needle) return true;
      return (
        p.symbol.toLowerCase().includes(needle) ||
        p.name.toLowerCase().includes(needle) ||
        p.issuer.toLowerCase().includes(needle) ||
        (p.address ?? "").toLowerCase().startsWith(needle)
      );
    });
  }, [q, cls]);

  const selectableCount = React.useMemo(
    () => PUMP_PAIRS.filter((p) => availabilityFor(p).selectable).length,
    [availabilityFor]
  );

  return (
    <section className="rounded-xl border border-ink-700 bg-ink-800 p-4">
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">Pair your coin against</h3>
        <span className="font-mono text-xs text-ink-500">
          {selectableCount} of {PUMP_PAIRS.length} available today
        </span>
      </header>

      <div className="mb-3 flex flex-wrap gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={`Search ${PUMP_PAIRS.length} pairs — symbol, name, issuer or mint`}
          className="min-w-0 flex-1 rounded-avatar border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white placeholder:text-ink-500 focus:border-ink-500 focus:outline-none"
          aria-label="Search pairs"
        />
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {(["all", ...PUMP_PAIR_CLASSES] as const).map((c) => {
          const n = c === "all" ? PUMP_PAIRS.length : PUMP_PAIRS.filter((p) => p.class === c).length;
          const on = cls === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => setCls(c)}
              className={`rounded-avatar px-2.5 py-1 text-xs font-medium transition ${
                on ? "bg-white/10 text-white" : "bg-ink-900 text-ink-400 hover:text-white"
              }`}
            >
              {c === "all" ? "All" : CLASS_LABEL[c]}
              <span className="ml-1.5 font-mono text-[10px] text-ink-500">{n}</span>
            </button>
          );
        })}
      </div>

      <ul className="grid max-h-[420px] gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
        {rows.map((p) => {
          const a = availabilityFor(p);
          const selected = value === p.key;
          return (
            <li key={p.key}>
              <button
                type="button"
                disabled={!a.selectable}
                onClick={() => a.selectable && onChange(p.key)}
                title={a.selectable ? undefined : a.reasons.join(" · ")}
                className={`flex w-full items-center gap-2.5 rounded-avatar border px-2.5 py-2 text-left transition ${
                  selected
                    ? "border-emerald-500/60 bg-emerald-500/10"
                    : a.selectable
                      ? "border-ink-600 bg-ink-900 hover:border-ink-500"
                      : "cursor-not-allowed border-ink-700/60 bg-ink-900/40 opacity-55"
                }`}
              >
                <TileAvatar seed={p.address ?? p.symbol} alt={p.symbol} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-white">{p.symbol}</span>
                    {p.tokenProgram === "token-2022" ? (
                      <span className="rounded-avatar bg-amber-500/15 px-1 py-px text-[9px] font-semibold text-amber-300">
                        T22
                      </span>
                    ) : null}
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-500">{p.decimals}dp</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-ink-400">{p.name}</span>
                  {!a.selectable && a.reasons[0] ? (
                    <span className="mt-0.5 block truncate text-[10px] text-ink-500">{a.reasons[0]}</span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-400">No pair matches “{q}”.</p>
      ) : null}

      <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
        Decimals and token program for every row were read from the mint account on
        chain, not from{" "}
        <a href={PUMP_PAIRS_SOURCE} className="underline hover:text-ink-300">
          the published list
        </a>
        . A greyed row is listed but not yet holdable by the deployed program —
        hover it for the derived reason. The quote asset is written into the launch
        once and never set again.
      </p>
    </section>
  );
}
