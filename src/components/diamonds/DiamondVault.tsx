"use client";

// DiamondVault — "The Vault": a premium, high-tech scanning chamber. Spend Green
// Diamonds to activate; a digital diamond sits in the chamber while a scan beam
// sweeps up + down and the HUD streams status lines ("ANALYZING MOLECULAR
// STRUCTURE…", "DETERMINING RARITY…"), then it dramatically reveals the result —
// Gold / Blue / Green Diamond, or Nothing.
//
// FRONT-END ONLY: the draw is a local weighted pick (lib/diamonds/vault.ts) and the
// "spend" is a local balance change in the parent. No backend / settlement yet — the
// placeholder is the green Gem glyph (per-tier animated NFT videos drop in later).
// Honors prefers-reduced-motion (beam/flash/reveal animations no-op; flow still runs).
import { useEffect, useRef, useState } from "react";
import { Gem } from "lucide-react";
import { TIERS } from "@/lib/diamonds/tiers";
import {
  VAULT_PRIZES,
  SCAN_STATUSES,
  SCAN_MS,
  STATUS_MS,
  scanResult,
  type VaultOutcome,
} from "@/lib/diamonds/vault";

type Phase = "idle" | "scanning" | "result";

const GREEN = "74,222,128";
const MUTED = "100,116,139";

function rgbFor(phase: Phase, result: VaultOutcome | null): string {
  if (phase === "result" && result) {
    return result === "nothing" ? MUTED : TIERS[result].rgb;
  }
  return GREEN;
}

function rarityPct(o: VaultOutcome): string {
  const p = VAULT_PRIZES.find((x) => x.key === o);
  return p ? `${(p.prob * 100).toFixed(0)}%` : "";
}

export function DiamondVault({
  balance,
  cost,
  onActivate,
  onResult,
  onSell,
}: {
  balance: number;
  cost: number;
  onActivate: () => void;
  onResult: (outcome: VaultOutcome) => void;
  onSell: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<VaultOutcome | null>(null);
  const [statusIdx, setStatusIdx] = useState(0);
  const resultRef = useRef<VaultOutcome | null>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const canActivate = phase === "idle" && balance >= cost;

  // Drive the scan: advance the HUD lines, then reveal after SCAN_MS. Cleans up its
  // timers if the chamber unmounts (e.g. a tab switch) mid-scan.
  useEffect(() => {
    if (phase !== "scanning") return;
    const iv = setInterval(
      () => setStatusIdx((i) => Math.min(i + 1, SCAN_STATUSES.length - 1)),
      STATUS_MS
    );
    const to = setTimeout(() => {
      setPhase("result");
      const o = resultRef.current;
      if (o) onResultRef.current(o);
    }, SCAN_MS);
    return () => {
      clearInterval(iv);
      clearTimeout(to);
    };
  }, [phase]);

  const activate = () => {
    if (!canActivate) return;
    const outcome = scanResult();
    resultRef.current = outcome;
    setResult(outcome);
    setStatusIdx(0);
    onActivate();
    setPhase("scanning");
  };

  const reset = () => {
    setPhase("idle");
    setResult(null);
    setStatusIdx(0);
  };

  const activeRgb = rgbFor(phase, result);
  const isWin = phase === "result" && result !== null && result !== "nothing";

  return (
    <div className="flex w-full flex-col items-center">
      {/* ── Scanning chamber ── */}
      <div
        className="relative w-full max-w-[520px] overflow-hidden rounded-2xl border border-green-400/30 bg-[#05080a]"
        style={{
          boxShadow:
            "0 0 0 1px rgba(74,222,128,0.06), 0 28px 70px -22px rgba(0,0,0,0.9), inset 0 0 90px rgba(74,222,128,0.05)",
        }}
      >
        {/* grid + radial glow */}
        <div
          aria-hidden
          className="absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              "linear-gradient(rgba(74,222,128,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(74,222,128,0.07) 1px, transparent 1px)",
            backgroundSize: "26px 26px",
          }}
        />
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: `radial-gradient(58% 50% at 50% 44%, rgba(${activeRgb},0.12), transparent 70%)` }}
        />

        {/* corner brackets */}
        <span aria-hidden className="absolute left-2.5 top-2.5 h-4 w-4 border-l-2 border-t-2 border-green-400/60" />
        <span aria-hidden className="absolute right-2.5 top-2.5 h-4 w-4 border-r-2 border-t-2 border-green-400/60" />
        <span aria-hidden className="absolute bottom-2.5 left-2.5 h-4 w-4 border-b-2 border-l-2 border-green-400/60" />
        <span aria-hidden className="absolute bottom-2.5 right-2.5 h-4 w-4 border-b-2 border-r-2 border-green-400/60" />

        {/* HUD top bar */}
        <div className="relative flex items-center justify-between border-b border-green-400/15 px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.2em] text-green-300/80">
          <span className="inline-flex items-center gap-1.5">
            <Gem size={11} fill="currentColor" />
            The Vault
          </span>
          <span>
            {phase === "idle" ? "STATUS: READY" : phase === "scanning" ? "STATUS: SCANNING" : "STATUS: COMPLETE"}
          </span>
        </div>

        {/* scan stage */}
        <div className="relative h-[300px] overflow-hidden">
          {/* the diamond */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="relative grid place-items-center">
              <div
                aria-hidden
                className="absolute h-36 w-36 rounded-full blur-2xl"
                style={{ background: `radial-gradient(circle, rgba(${activeRgb},${isWin ? 0.55 : 0.22}), transparent 70%)` }}
              />
              <span
                key={phase === "result" ? `r-${result}` : "core"}
                className={phase === "result" ? "animate-vault-reveal" : "animate-diamond-breathe"}
                style={{
                  color: `rgb(${activeRgb})`,
                  filter: `drop-shadow(0 0 14px rgba(${activeRgb},${isWin ? 0.85 : 0.45}))`,
                  opacity: phase === "result" && result === "nothing" ? 0.4 : 1,
                }}
              >
                <Gem size={96} strokeWidth={1.25} fill={isWin ? "currentColor" : "none"} />
              </span>
            </div>
          </div>

          {/* scan beam (scanning only) */}
          {phase === "scanning" && (
            <div
              aria-hidden
              className="animate-vault-beam pointer-events-none absolute inset-x-0 top-0"
              style={{ ["--vault-beam-travel" as string]: "290px" }}
            >
              <div
                className="h-[2px] w-full"
                style={{ background: `linear-gradient(90deg, transparent, rgb(${GREEN}), transparent)`, boxShadow: `0 0 16px 3px rgba(${GREEN},0.7)` }}
              />
              <div
                className="h-10 w-full"
                style={{ background: `linear-gradient(rgba(${GREEN},0.18), transparent)` }}
              />
            </div>
          )}

          {/* reveal flash */}
          {phase === "result" && (
            <div
              key={`flash-${result}`}
              aria-hidden
              className="animate-vault-flash pointer-events-none absolute inset-0"
              style={{ background: `radial-gradient(circle at 50% 45%, rgba(${activeRgb},0.6), transparent 60%)` }}
            />
          )}

          {/* result banner */}
          {phase === "result" && result && (
            <div className="animate-vault-reveal absolute inset-x-0 bottom-5 flex flex-col items-center gap-1 px-4 text-center">
              <div
                className="text-2xl font-extrabold uppercase tracking-wide"
                style={{ color: `rgb(${activeRgb})`, textShadow: isWin ? `0 0 20px rgba(${activeRgb},0.7)` : "none" }}
              >
                {result === "nothing" ? "No Anomaly" : TIERS[result].label}
              </div>
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-400">
                {result === "nothing"
                  ? "No rare signature detected"
                  : `Rarity ${rarityPct(result)} · added to your collection`}
              </div>
            </div>
          )}
        </div>

        {/* HUD footer: status / progress / hint */}
        <div className="relative border-t border-green-400/15 px-4 py-3 font-mono">
          {phase === "scanning" ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px] tracking-wide text-green-300">
                <span>{SCAN_STATUSES[statusIdx]}</span>
                <span className="text-green-300/60">{statusIdx + 1}/{SCAN_STATUSES.length}</span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-green-400/10">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: "100%",
                    background: `rgb(${GREEN})`,
                    boxShadow: `0 0 8px rgba(${GREEN},0.7)`,
                    transformOrigin: "left",
                    animation: `sigma-vault-progress ${SCAN_MS}ms linear forwards`,
                  }}
                />
              </div>
            </div>
          ) : phase === "result" ? (
            <div className="text-[11px] tracking-wide text-green-300/70">
              {result === "nothing" ? "» SCAN COMPLETE — NO MATCH" : "» SCAN COMPLETE — SPECIMEN SECURED"}
            </div>
          ) : (
            <div className="text-[11px] tracking-[0.18em] text-green-300/50">
              ◇ INSERT {cost} GREEN DIAMONDS TO BEGIN SCAN
            </div>
          )}
        </div>
      </div>

      {/* ── Controls ── */}
      <div className="mt-6 flex w-full max-w-[520px] flex-col items-center gap-3">
        {phase === "result" ? (
          <div className="flex w-full gap-3">
            <button
              type="button"
              onClick={reset}
              className="h-12 flex-1 rounded-xl bg-ink-800 text-[14px] font-bold text-ink-100 ring-1 ring-inset ring-white/10 transition hover:bg-ink-700 active:scale-[0.98]"
            >
              Scan again
            </button>
            {isWin && (
              <button
                type="button"
                onClick={onSell}
                className="h-12 flex-1 rounded-xl text-[14px] font-bold text-black transition active:scale-[0.98]"
                style={{ background: `rgb(${activeRgb})`, boxShadow: `0 8px 24px -6px rgba(${activeRgb},0.6)` }}
              >
                List on Market
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={activate}
            disabled={phase === "scanning" || balance < cost}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-green-400/40 bg-green-400/15 text-[14px] font-extrabold uppercase tracking-wide text-green-200 transition enabled:hover:bg-green-400/25 enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
          >
            <Gem size={15} />
            {phase === "scanning"
              ? "Scanning…"
              : balance < cost
                ? "Insufficient Green Diamonds"
                : `Activate scanner · ${cost}`}
          </button>
        )}

        {/* cost + odds */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-ink-500">
          <span>Each scan costs {cost} Green</span>
          <span className="text-ink-700">|</span>
          {VAULT_PRIZES.map((p) => (
            <span key={p.key} className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ background: `rgb(${p.rgb})` }} />
              <span className="text-ink-300">{p.label.replace(" Diamond", "")}</span>
              <span className="tabular-nums text-ink-500">{(p.prob * 100).toFixed(0)}%</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
