"use client";

// DiamondVault — "The Vault": a premium, high-tech scanning chamber. Spend Green
// Diamonds to activate; a digital diamond sits in the chamber while a scan beam
// sweeps up + down and the HUD streams status lines ("ANALYZING MOLECULAR
// STRUCTURE…", "DETERMINING RARITY…"), then it dramatically reveals the result —
// Gold / Blue / Green Diamond, or Nothing.
//
// On DESKTOP this is a large, immersive "scanner console" that fills the content
// width: a bezelled machine frame on the app's two-tone charcoal (ink) surface —
// corner bolts, a "Specimen Scanner mk.III" title bar, atmospheric grid/glow —
// wrapping an enlarged chamber (taller stage, larger specimen, targeting reticle +
// measurement rails), flanked by a Rarity Table (left) and Recent Reveals +
// How-it-works (right). On MOBILE it collapses to just the chamber + controls + odds.
//
// FRONT-END ONLY: the draw is a local weighted pick (lib/diamonds/vault.ts) and the
// "spend" is a local balance change in the parent. No backend / settlement yet — the
// placeholder is the green Gem glyph (per-tier animated NFT videos drop in later).
// Honors prefers-reduced-motion (beam/flash/reveal animations no-op; flow still runs).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Coins, Gem, ScanLine, ShieldCheck } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";
import {
  VAULT_PRIZES,
  SCAN_STATUSES,
  SCAN_MS,
  STATUS_MS,
  scanResult,
  type VaultOutcome,
} from "@/lib/diamonds/vault";

type Phase = "idle" | "scanning" | "result";
type Reveal = { id: number; handle: string; tier: DiamondTier; ago: string };

const GREEN = "74,222,128";
const MUTED = "100,116,139";

// Total supply targets per tier (display only — not enforced yet).
const SUPPLY: Record<DiamondTier, number> = { gold: 750, blue: 4000, green: 15000 };

// Demo "recent reveals" feed (other collectors). The viewer's wins prepend live.
const SEED_REVEALS: Reveal[] = [
  { id: 1, handle: "lumen", tier: "blue", ago: "2m" },
  { id: 2, handle: "nova", tier: "green", ago: "6m" },
  { id: 3, handle: "apex", tier: "gold", ago: "11m" },
  { id: 4, handle: "vela", tier: "green", ago: "18m" },
  { id: 5, handle: "forge", tier: "blue", ago: "25m" },
];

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

const RAIL_TICKS = Array.from({ length: 11 }, (_, i) => i);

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
  const [reveals, setReveals] = useState<Reveal[]>(SEED_REVEALS);
  const resultRef = useRef<VaultOutcome | null>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const revealId = useRef(100);

  const canActivate = phase === "idle" && balance >= cost;

  useEffect(() => {
    if (phase !== "scanning") return;
    const iv = setInterval(
      () => setStatusIdx((i) => Math.min(i + 1, SCAN_STATUSES.length - 1)),
      STATUS_MS
    );
    const to = setTimeout(() => {
      setPhase("result");
      const o = resultRef.current;
      if (o) {
        onResultRef.current(o);
        if (o !== "nothing") {
          setReveals((prev) =>
            [
              { id: revealId.current++, handle: "you", tier: o, ago: "just now" },
              ...prev,
            ].slice(0, 6)
          );
        }
      }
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

  // ── The scanning chamber (center column on desktop, sole element on mobile) ──
  const chamber = (
    <div
      className="relative w-full overflow-hidden rounded-2xl border border-green-400/30 bg-ink-950"
      style={{ boxShadow: "0 0 0 1px rgba(74,222,128,0.06), inset 0 0 120px rgba(0,0,0,0.55)" }}
    >
      {/* grid + radial glow */}
      <div
        aria-hidden
        className="absolute inset-0 opacity-50"
        style={{
          backgroundImage:
            "linear-gradient(rgba(74,222,128,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(74,222,128,0.06) 1px, transparent 1px)",
          backgroundSize: "28px 28px",
        }}
      />
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ background: `radial-gradient(50% 46% at 50% 44%, rgba(${activeRgb},0.13), transparent 70%)` }}
      />

      {/* corner brackets */}
      <span aria-hidden className="absolute left-2.5 top-2.5 h-4 w-4 border-l-2 border-t-2 border-green-400/60" />
      <span aria-hidden className="absolute right-2.5 top-2.5 h-4 w-4 border-r-2 border-t-2 border-green-400/60" />
      <span aria-hidden className="absolute bottom-2.5 left-2.5 h-4 w-4 border-b-2 border-l-2 border-green-400/60" />
      <span aria-hidden className="absolute bottom-2.5 right-2.5 h-4 w-4 border-b-2 border-r-2 border-green-400/60" />

      {/* HUD top bar */}
      <div className="relative flex items-center justify-between border-b border-green-400/15 px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.2em] text-green-300/80">
        <span className="inline-flex items-center gap-1.5">
          <ScanLine size={12} />
          Scan Chamber
        </span>
        <span>
          {phase === "idle" ? "STATUS: READY" : phase === "scanning" ? "STATUS: SCANNING" : "STATUS: COMPLETE"}
        </span>
      </div>

      {/* scan stage (taller + larger specimen on desktop) */}
      <div className="relative h-[320px] overflow-hidden lg:h-[540px] [--vault-beam-travel:310px] lg:[--vault-beam-travel:530px]">
        {/* measurement rails (desktop) */}
        <div aria-hidden className="absolute inset-y-12 left-5 hidden flex-col justify-between lg:flex">
          {RAIL_TICKS.map((i) => (
            <span key={i} className="bg-green-400/25" style={{ height: 1, width: i % 5 === 0 ? 16 : 8 }} />
          ))}
        </div>
        <div aria-hidden className="absolute inset-y-12 right-5 hidden flex-col items-end justify-between lg:flex">
          {RAIL_TICKS.map((i) => (
            <span key={i} className="bg-green-400/25" style={{ height: 1, width: i % 5 === 0 ? 16 : 8 }} />
          ))}
        </div>

        {/* the diamond + targeting reticle */}
        <div className="absolute inset-0 flex items-center justify-center">
          {/* reticle (desktop) */}
          <div aria-hidden className="absolute left-1/2 top-1/2 hidden h-56 w-56 -translate-x-1/2 -translate-y-1/2 lg:block xl:h-64 xl:w-64">
            {["left-0 top-0 border-l-2 border-t-2", "right-0 top-0 border-r-2 border-t-2", "bottom-0 left-0 border-b-2 border-l-2", "bottom-0 right-0 border-b-2 border-r-2"].map((c) => (
              <span key={c} className={`absolute ${c} h-7 w-7`} style={{ borderColor: `rgba(${activeRgb},0.45)` }} />
            ))}
          </div>

          <div className="relative grid place-items-center transition-transform lg:scale-[1.5]">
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
          <div aria-hidden className="animate-vault-beam pointer-events-none absolute inset-x-0 top-0">
            <div
              className="h-[2px] w-full"
              style={{ background: `linear-gradient(90deg, transparent, rgb(${GREEN}), transparent)`, boxShadow: `0 0 16px 3px rgba(${GREEN},0.7)` }}
            />
            <div className="h-10 w-full" style={{ background: `linear-gradient(rgba(${GREEN},0.18), transparent)` }} />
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
          <div className="animate-vault-reveal absolute inset-x-0 bottom-7 flex flex-col items-center gap-1 px-4 text-center">
            <div
              className="text-2xl font-extrabold uppercase tracking-wide lg:text-4xl"
              style={{ color: `rgb(${activeRgb})`, textShadow: isWin ? `0 0 22px rgba(${activeRgb},0.7)` : "none" }}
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
  );

  // ── Controls (center column, below the chamber) ──
  const controls = (
    <div className="mt-6 flex w-full flex-col items-center gap-3">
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

      {/* mobile-only odds line (desktop uses the Rarity Table panel) */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-ink-500 lg:hidden">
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
  );

  return (
    <div className="relative w-full overflow-hidden lg:rounded-[26px] lg:border-2 lg:border-green-400/25 lg:bg-gradient-to-b lg:from-ink-800 lg:to-ink-900 lg:p-8 lg:shadow-[inset_0_0_120px_rgba(74,222,128,0.05),0_40px_120px_-40px_rgba(0,0,0,0.85)]">
      {/* atmospheric console background (desktop only — mobile stays as the bare chamber) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 hidden lg:block"
        style={{ background: "radial-gradient(52% 56% at 50% 36%, rgba(74,222,128,0.09), transparent 72%)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 hidden opacity-30 lg:block"
        style={{
          backgroundImage:
            "linear-gradient(rgba(74,222,128,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(74,222,128,0.05) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
        }}
      />

      {/* corner bolts (desktop) */}
      {["left-3.5 top-3.5", "right-3.5 top-3.5", "bottom-3.5 left-3.5", "bottom-3.5 right-3.5"].map((pos) => (
        <span
          key={pos}
          aria-hidden
          className={`absolute ${pos} hidden h-2.5 w-2.5 rounded-full bg-green-400/25 ring-1 ring-green-400/30 lg:block`}
        />
      ))}

      {/* machine title bar (desktop) */}
      <div className="relative mb-7 hidden items-center justify-between border-b border-green-400/15 pb-4 font-mono lg:flex">
        <span className="inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.22em] text-green-300">
          <ShieldCheck size={15} />
          The Vault
          <span className="text-green-300/40">// Specimen Scanner mk.III</span>
        </span>
        <span className="inline-flex items-center gap-3 text-[10px] uppercase tracking-[0.2em] text-green-300/50">
          Secure link
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
            <span className="h-1.5 w-1.5 rounded-full bg-green-400/60" />
            <span className="h-1.5 w-1.5 rounded-full bg-green-400/30" />
          </span>
        </span>
      </div>

      {/* layout: 3-col on desktop, single column on mobile */}
      <div className="relative grid items-stretch gap-7 lg:grid-cols-[minmax(320px,360px)_minmax(0,1fr)_minmax(340px,380px)]">
        {/* LEFT — Rarity Table (desktop only) */}
        <aside className="hidden flex-col gap-3 lg:flex">
          <PanelTitle>Rarity Table</PanelTitle>
          <div className="flex items-center justify-between px-1 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-500">
            <span>Specimen</span>
            <span>Current Odds</span>
          </div>
          <div className="flex flex-col gap-2.5">
            {VAULT_PRIZES.map((p) => {
              const supply = p.key !== "nothing" ? SUPPLY[p.key as DiamondTier] : null;
              return (
                <div key={p.key} className="rounded-xl border border-white/5 bg-white/[0.02] px-3.5 py-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-[13px] font-bold text-ink-100">
                      <Gem size={14} style={{ color: `rgb(${p.rgb})` }} />
                      {p.label.replace(" Diamond", "")}
                    </span>
                    <span className="font-mono text-[13px] font-bold tabular-nums" style={{ color: `rgb(${p.rgb})` }}>
                      {(p.prob * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/5">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max((p.prob / 0.5) * 100, 7)}%`, background: `rgb(${p.rgb})` }}
                    />
                  </div>
                  {supply !== null && (
                    <div className="mt-1.5 font-mono text-[10px] uppercase tracking-wide text-ink-500">
                      {supply.toLocaleString()} total supply
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-green-400/10 px-3 py-2 text-[11px] font-semibold text-green-300">
            <Coins size={13} />
            {cost} Green per scan
          </div>
        </aside>

        {/* CENTER — chamber + controls */}
        <div className="flex min-w-0 flex-col items-center">
          {chamber}
          {controls}
        </div>

        {/* RIGHT — Recent Reveals + How it works (desktop only) */}
        <aside className="hidden flex-col gap-6 lg:flex">
          <div className="flex flex-col gap-3">
            <PanelTitle>Recent Reveals</PanelTitle>
            <div className="flex flex-col gap-1.5">
              {reveals.map((r) => {
                const t = TIERS[r.tier];
                const avatarSrc = `https://picsum.photos/seed/${r.handle}-pfp/120/120`;
                return (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Avatar src={avatarSrc} alt={r.handle} size={26} className="shrink-0 ring-1 ring-ink-700" />
                      <span className="truncate text-[12px] font-semibold text-ink-100">
                        {r.handle === "you" ? "You" : `@${r.handle}`}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {/* hollow diamond, tier-coloured outline */}
                      <Gem size={14} style={{ color: `rgb(${t.rgb})` }} />
                      <span className="text-[11px] font-semibold" style={{ color: `rgb(${t.rgb})` }}>
                        {t.short}
                      </span>
                      <span className="ml-1 font-mono text-[10px] tabular-nums text-ink-500">{r.ago}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <PanelTitle>How it works</PanelTitle>
            <div className="flex flex-col gap-3">
              {[
                { icon: <Coins size={15} />, t: "Insert Green", d: `Spend ${cost} Green Diamonds to power the scanner.` },
                { icon: <ScanLine size={15} />, t: "Scan", d: "The chamber analyzes the specimen's rarity." },
                { icon: <Gem size={15} />, t: "Reveal", d: "Win a rare collectible, then list it on the Market." },
              ].map((s, i) => (
                <div key={i} className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-green-400/45 bg-green-400/10 text-green-300">
                    {s.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold text-ink-100">{s.t}</div>
                    <div className="text-[12px] leading-snug text-ink-400">{s.d}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function PanelTitle({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-green-300/70">
      <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
      {children}
      <span className="ml-1 h-px flex-1 bg-green-400/15" />
    </div>
  );
}
