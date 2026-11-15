// ⚠️ DEAD CODE — NOT MOUNTED ANYWHERE. Its only consumer is the equally
// unmounted CrossChainPositions.tsx (see the banner there, and commit efe49a2:
// the founder asked for no separate section and no new buy surface). The hook
// it drives, src/lib/execution/useCrossChainBuy.ts, has no other caller.
// Do not re-mount without the founder's sign-off — the quote step RESERVES
// real mainnet funds. The notes below describe the design as built, not a
// shipped surface.

"use client";

// The other half of the door. CrossChainPositions could already SELL what you
// held on another chain; until now nothing in the app could buy it — that
// existed only on a dev harness page.
//
// ── WHY HERE, AND NOT ON THE QUICK BUY BOLT ──
// Every buy surface in the app (Terminal Fast Buy, the live-room bolt, the dock
// module, the V2 trade ticket) is keyed on a Solana mint, and the token model
// carries no chain at all. None of them can express "this token, on Base".
// This section already treats a chain and a bare contract address as
// first-class, so it is the one place the concept fits without inventing a
// multi-chain token model first.
//
// It is also deliberately plain. A contract address typed into a box is an
// expert action, and dressing it up as a one-tap bolt would misrepresent how
// much the user is being asked to verify themselves.
//
// ── WHAT THIS SCREEN MUST SAY, AND WHY ──
// Asking for a price RESERVES the money (the quote route locks funds before
// returning), the route's cost can legitimately be enormous (MAX_COST_BPS
// defaults to 2500 — a quarter of the value; this comment said 5000 long after
// the ceiling was tightened), and placing the order needs ~0.02 SOL of
// rent that the USD balance does not cover. A user who confirms without knowing
// those three things has not really agreed to this trade.

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, Loader2, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCrossChainBuy, type BuyQuote } from "@/lib/execution/useCrossChainBuy";
import {
  CHAINS,
  MONEY_CHAINS,
  isValidAddressFor,
  type SigmaChain,
} from "@/lib/wallets/chains";
import { getActivePreset } from "@/lib/launchpad/tradePresets";

const CARD = "rounded-2xl border border-ink-700 bg-ink-800";
/** Robinhood is reachable by the rail but has no exchange, so anything bought
 *  there cannot be sold back — see /api/positions/sell's NO_DEX branch.
 *
 *  Derived from MONEY_CHAINS rather than listed by hand: this was a literal
 *  ["base","bsc","robinhood"], which meant every registry addition needed a
 *  second, easily-missed edit here — and the failure mode of missing it runs
 *  BOTH ways. Forget to add a live chain and it is silently unbuyable;
 *  hand-add one whose rails are not proven and the UI offers a buy the
 *  backend cannot fill. Solana is excluded because it is the funding base,
 *  not a destination. */
const BUYABLE: SigmaChain[] = MONEY_CHAINS.filter((c) => c !== "solana");

function usd(micro: string | bigint): string {
  return `$${(Number(micro) / 1e6).toFixed(2)}`;
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[11px]">
      <span className="text-ink-500">{label}</span>
      <span className={cn("font-mono tabular-nums", tone ?? "text-ink-300")}>{value}</span>
    </div>
  );
}

function Countdown({ iso, onLapse }: { iso: string; onLapse: () => void }) {
  const [left, setLeft] = useState(() => Math.max(0, +new Date(iso) - Date.now()));
  useEffect(() => {
    const t = setInterval(() => {
      const ms = Math.max(0, +new Date(iso) - Date.now());
      setLeft(ms);
      if (ms === 0) onLapse();
    }, 250);
    return () => clearInterval(t);
  }, [iso, onLapse]);
  const s = Math.ceil(left / 1000);
  return (
    <span className={cn("font-mono tabular-nums", s <= 15 ? "text-amber-300" : "text-ink-400")}>
      {s}s
    </span>
  );
}

export function CrossChainBuy() {
  const [open, setOpen] = useState(false);
  const [chain, setChain] = useState<SigmaChain>("base");
  const [token, setToken] = useState("");
  const [amount, setAmount] = useState("");
  const { state, getQuote, confirm, reset } = useCrossChainBuy();

  const amountMicro = (() => {
    const n = Number(amount);
    return Number.isFinite(n) && n > 0 ? BigInt(Math.floor(n * 1e6)) : 0n;
  })();
  const addressOk = isValidAddressFor(chain, token.trim());
  const canQuote = amountMicro > 0n && addressOk && state.phase === "idle";

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-ink-700 px-3 py-2 text-[12px] font-semibold text-ink-300 transition hover:border-ink-600 hover:text-white"
      >
        <Plus size={13} />
        Buy a token on another chain
      </button>
    );
  }

  return (
    <div className={cn(CARD, "mt-3 p-4")}>
      <div className="mb-3 flex items-center justify-between">
        <h4 className="text-[13px] font-bold text-white">Buy on another chain</h4>
        <button
          onClick={() => {
            setOpen(false);
            reset();
          }}
          className="text-ink-500 hover:text-white"
          aria-label="Close"
        >
          <X size={14} />
        </button>
      </div>

      {/* ── INPUTS ── */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <div className="relative">
            <select
              value={chain}
              onChange={(e) => setChain(e.target.value as SigmaChain)}
              disabled={state.phase !== "idle"}
              className="appearance-none rounded-xl border border-ink-700 bg-ink-900 py-2 pl-3 pr-8 text-[12px] font-semibold text-white outline-none disabled:opacity-50"
            >
              {BUYABLE.map((c) => (
                <option key={c} value={c}>
                  {CHAINS[c].label}
                </option>
              ))}
            </select>
            <ChevronDown
              size={12}
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500"
            />
          </div>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={state.phase !== "idle"}
            inputMode="decimal"
            placeholder="Amount in USD"
            className="min-w-0 flex-1 rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-[12px] text-white outline-none placeholder:text-ink-600 disabled:opacity-50"
          />
        </div>
        <input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          disabled={state.phase !== "idle"}
          spellCheck={false}
          placeholder={`Token contract address on ${CHAINS[chain].label}`}
          className="w-full rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 font-mono text-[11px] text-white outline-none placeholder:text-ink-600 disabled:opacity-50"
        />
        {token.trim() !== "" && !addressOk && (
          <p className="text-[11px] text-red-300">
            That is not a valid {CHAINS[chain].label} address.
          </p>
        )}
      </div>

      {/* ── WHAT YOU ARE AGREEING TO, BEFORE YOU ASK FOR A PRICE ── */}
      {state.phase === "idle" && (
        <ul className="mt-3 space-y-1 text-[11px] leading-snug text-ink-500">
          <li>
            · Getting a price <span className="text-ink-300">reserves the amount</span>{" "}
            from your balance for 90 seconds. If you don&apos;t confirm, it is
            released automatically — there is no cancel button because nothing
            can take it back sooner.
          </li>
          <li>
            · Placing the order needs about{" "}
            <span className="text-ink-300">0.02 SOL</span> on Solana for account
            rent. Most of it comes back when the order fills.
          </li>
          <li>
            · Nobody checks this contract address but you. Paste it from a source
            you trust.
          </li>
          {chain === "robinhood" && (
            <li className="text-amber-300/80">
              · No exchange has deployed on {CHAINS.robinhood.label} yet, so
              anything you buy there <strong>cannot be sold back</strong> from
              this app.
            </li>
          )}
        </ul>
      )}

      {/* ── THE QUOTE ── */}
      {(state.phase === "quoted" || state.phase === "signing") && (
        <QuotePanel
          quote={state.quote}
          chain={chain}
          busy={state.phase === "signing"}
          onConfirm={() => void confirm(state.quote)}
          onLapse={reset}
        />
      )}

      {state.phase === "done" && (
        <div className="mt-3 rounded-xl bg-green-500/10 px-3 py-2 text-[11px] leading-snug text-green-300">
          Order placed. It settles on {CHAINS[chain].label} in a minute or two,
          and appears above once it lands — the bridge, not this page, decides
          when.
        </div>
      )}

      {state.phase === "error" && (
        <div className="mt-3 flex items-start gap-1.5 rounded-xl bg-red-500/10 px-3 py-2 text-[11px] leading-snug text-red-300">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            {state.detail ?? state.message}{" "}
            <button onClick={reset} className="underline">
              start over
            </button>
          </span>
        </div>
      )}

      {state.phase === "idle" && (
        <button
          type="button"
          disabled={!canQuote}
          onClick={() =>
            void getQuote({
              chain,
              token: token.trim(),
              amountMicroUsd: amountMicro,
              // The active trade preset: the same toggle every chain uses.
              slippagePct: getActivePreset().slippagePct,
            })
          }
          className={cn(
            "mt-3 w-full rounded-xl px-3 py-2.5 text-[12px] font-bold transition",
            canQuote
              ? "bg-green-500 text-black hover:bg-green-400"
              : "cursor-not-allowed bg-ink-700 text-ink-500"
          )}
        >
          Get a price
        </button>
      )}
      {state.phase === "quoting" && (
        <div className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-ink-700 px-3 py-2.5 text-[12px] font-bold text-ink-400">
          <Loader2 size={13} className="animate-spin" />
          Pricing and reserving…
        </div>
      )}
    </div>
  );
}

function QuotePanel({
  quote,
  chain,
  busy,
  onConfirm,
  onLapse,
}: {
  quote: BuyQuote;
  chain: SigmaChain;
  busy: boolean;
  onConfirm: () => void;
  onLapse: () => void;
}) {
  const out = Number(quote.estimatedOutRaw) / 10 ** quote.buyDecimals;
  const min = Number(quote.minReceiveRaw) / 10 ** quote.buyDecimals;
  // The charge as this panel can state it: notional + Sigma fee. Showing the
  // notional alone under-stated it by exactly the fee, and this is the surface
  // a user reads before signing.
  //
  // ⚠️ IT IS NOT EXACTLY WHAT lockForIntent RESERVES, and the previous version
  // of this comment claimed it was. The lock is taken against `actualInRaw` —
  // what the RAIL says it needs — which deBridge can inflate above the notional
  // via prependOperatingExpenses. So the reserved amount can exceed this figure
  // by the rail's operating expense. The quote response does not carry that
  // number, so this panel cannot show it without a new field; stating the
  // known-low figure as if it were exact is what had to stop.
  const totalSpendMicroUsd =
    BigInt(quote.notionalMicroUsd) + BigInt(quote.sigmaFeeMicroUsd);
  // costBps is the round trip: what you spend versus what you get, in basis
  // points. The ROUTER accepts up to MAX_COST_BPS — 2500 by default, a quarter
  // of the value, overridable via DEBRIDGE_MAX_COST_BPS (src/lib/execution/
  // debridge.ts:96; enforced for every rail at router.ts:230, not just
  // deBridge). This file's own header records that this comment said 5000 long
  // after the ceiling was tightened. So it is the number most worth showing
  // loudly rather than burying.
  const costly = quote.costBps >= 300;

  return (
    <div className="mt-3 space-y-1.5 rounded-xl border border-ink-700 bg-ink-900 p-3">
      <Row
        label={`You spend (incl. ${quote.sigmaFeeLabel} Sigma fee)`}
        value={usd(totalSpendMicroUsd)}
        tone="text-white"
      />
      <Row label="You receive (estimated)" value={`≈ ${out.toPrecision(6)}`} />
      <Row label="At least" value={min.toPrecision(6)} />
      <Row label="Worth about" value={usd(quote.outUsdMicro)} />
      <Row label="Bridge fees" value={usd(quote.feesMicroUsd)} />
      <Row
        label="Total cost of this route"
        value={`${(quote.costBps / 100).toFixed(2)}%`}
        tone={costly ? "text-amber-300" : "text-ink-300"}
      />
      <div className="flex items-baseline justify-between gap-3 text-[11px]">
        <span className="text-ink-500">Price expires in</span>
        <Countdown iso={quote.expiresAt} onLapse={onLapse} />
      </div>

      {costly && (
        <p className="!mt-2 flex items-start gap-1.5 rounded-lg bg-amber-400/10 px-2 py-1.5 text-[11px] leading-snug text-amber-300">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>
            This route costs {(quote.costBps / 100).toFixed(1)}% of what you are
            spending. That is high — usually a thin market on{" "}
            {CHAINS[chain].label}.
          </span>
        </p>
      )}

      <button
        type="button"
        onClick={onConfirm}
        disabled={busy}
        className={cn(
          "!mt-3 w-full rounded-xl px-3 py-2.5 text-[12px] font-bold transition",
          busy
            ? "cursor-wait bg-ink-700 text-ink-400"
            : "bg-green-500 text-black hover:bg-green-400"
        )}
      >
        {busy ? "Waiting for your signature…" : `Confirm — spend ${usd(totalSpendMicroUsd)}`}
      </button>
    </div>
  );
}
