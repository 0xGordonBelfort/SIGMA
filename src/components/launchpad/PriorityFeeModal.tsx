"use client";

// PriorityFeeModal — Transaction Priority Fee settings (Fast/Turbo/Ultra level,
// Max Cap vs Exact Fee mode, the SOL input, Save). The saved config is stored in
// the shared priorityFee store and applied to Sigma's on-chain transactions
// (Swap, Liquidity, launchpad, escrow) via a ComputeBudget instruction.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HelpCircle, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getPriorityFee,
  setPriorityFee,
  type PriorityFeeConfig,
  type PriorityLevel,
  type PriorityMode,
} from "@/lib/priorityFee";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

// Fallback SOL price for the ~$ estimate while the live oracle loads.

const LEVELS: { id: PriorityLevel; label: string }[] = [
  { id: "fast", label: "Fast" },
  { id: "turbo", label: "Turbo" },
  { id: "ultra", label: "Ultra" },
];

export function PriorityFeeModal({
  open,
  onClose,
  variant = "modal",
}: {
  open: boolean;
  onClose: () => void;
  /** "inline" renders the same form as a plain block (no portal, no
   *  backdrop, no card chrome, no ✕ — the host supplies the shell and the
   *  way back). Added for the dock trade drawer's settings sub-drawer;
   *  default "modal" keeps every other mount byte-identical. */
  variant?: "modal" | "inline";
}) {
  // Draft state — initialised from the saved config each time the modal opens,
  // committed only on Save.
  const [cfg, setCfg] = useState<PriorityFeeConfig>(getPriorityFee());
  const { price: liveSolUsd } = useSolUsd();
  useEffect(() => {
    if (open) setCfg(getPriorityFee());
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isMaxCap = cfg.mode === "maxCap";
  const amount = isMaxCap ? cfg.maxCapSol : cfg.exactFeeSol;
  // USD-first (founder 2026-08-23): the fee is EDITED in dollars; the
  // config keeps storing SOL (the execution budget). No live rate ⇒ the
  // field waits ("—") — never the old hardcoded 171.41.
  const usdShown =
    liveSolUsd == null || !Number.isFinite(amount) ? null : amount * liveSolUsd;

  const setAmountUsd = (v: number) => {
    if (liveSolUsd == null || liveSolUsd <= 0) return;
    const sol = v / liveSolUsd;
    setCfg((c) =>
      c.mode === "maxCap" ? { ...c, maxCapSol: sol } : { ...c, exactFeeSol: sol }
    );
  };

  const save = () => {
    setPriorityFee(cfg);
    onClose();
  };

  const card = (
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          variant === "modal"
            ? "w-[480px] max-w-[94vw] rounded-2xl border border-ink-700 bg-ink-800 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85)]"
            : "w-full p-4"
        )}
      >
        {/* Header */}
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <h2
              className={cn(
                "font-extrabold tracking-tight text-white",
                variant === "modal" ? "text-[18px]" : "text-[15px]"
              )}
            >
              Transaction Priority Fee
            </h2>
            <HelpCircle size={15} className="text-ink-500" />
          </div>
          {variant === "modal" && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <X size={18} />
            </button>
          )}
        </div>
        <p className="mb-4 text-[13px] leading-snug text-ink-400">
          Fee settings are applied across all Sigma features, including Swap and
          Liquidity.
        </p>

        {/* Priority Level */}
        <div className="mb-1.5 text-[12px] font-bold text-[#86efac]">
          Priority Level
        </div>
        <div className="mb-4 grid grid-cols-3 gap-0 rounded-xl border border-ink-700 bg-ink-900 p-1">
          {LEVELS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setCfg((c) => ({ ...c, level: l.id }))}
              className={cn(
                "h-9 rounded-lg text-[13px] font-bold transition-colors",
                cfg.level === l.id
                  ? "bg-[#22c55e]/20 text-[#86efac] shadow-[inset_0_0_0_1px_rgba(74,222,128,0.35)]"
                  : "text-ink-400 hover:text-white"
              )}
            >
              {l.label}
            </button>
          ))}
        </div>

        {/* Priority Mode */}
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[12px] font-bold text-[#86efac]">
            Priority Mode
          </span>
          <div className="inline-flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
            {(["maxCap", "exactFee"] as PriorityMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setCfg((c) => ({ ...c, mode: m }))}
                className={cn(
                  "rounded-md px-3 py-1 text-[12px] font-bold transition-colors",
                  cfg.mode === m
                    ? "bg-[#22c55e]/20 text-[#86efac]"
                    : "text-ink-400 hover:text-white"
                )}
              >
                {m === "maxCap" ? "Max Cap" : "Exact Fee"}
              </button>
            ))}
          </div>
        </div>
        <p className="mb-4 text-[13px] leading-snug text-ink-400">
          {isMaxCap
            ? "Sigma auto-optimizes priority fees for your transaction. Set a max cap to prevent overpaying."
            : "Pay an exact priority fee on every transaction, regardless of network conditions."}
        </p>

        {/* Amount input */}
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[12px] font-bold text-[#86efac]">
            {isMaxCap ? "Set Max Cap" : "Exact Fee"}
          </span>
          <span className="text-[12px] font-semibold text-ink-500">
            {usdShown == null ? "live price pending" : ""}
          </span>
        </div>
        <div className="mb-5 flex items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-3 focus-within:border-[#4ade80]/55">
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step={0.01}
            value={usdShown == null ? "" : Number(usdShown.toFixed(2))}
            onChange={(e) => setAmountUsd(parseFloat(e.target.value) || 0)}
            disabled={usdShown == null}
            className="min-w-0 flex-1 bg-transparent text-[15px] font-bold text-white focus:outline-none disabled:opacity-50"
            placeholder={usdShown == null ? "—" : "0.00"}
          />
          <span className="shrink-0 text-[12px] font-bold uppercase tracking-wide text-ink-500">
            USD
          </span>
        </div>

        {/* Save */}
        <button
          type="button"
          onClick={save}
          className="h-11 w-full rounded-xl bg-gradient-to-r from-[#4ade80] to-[#22c55e] text-[15px] font-extrabold text-black transition hover:from-[#86efac] hover:to-[#4ade80] active:scale-[0.99]"
        >
          Save
        </button>
      </div>
  );

  if (variant === "inline") return card;
  return createPortal(
    <div
      // z-[340]: above every surface that can open this modal — the swap
      // ticket's cog lives inside LaunchDetailModal (z-[200]) and
      // FullSwapModal (z-[330]); at the old z-[140] it opened BEHIND them.
      className="fixed inset-0 z-[340] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      {card}
    </div>,
    document.body
  );
}
