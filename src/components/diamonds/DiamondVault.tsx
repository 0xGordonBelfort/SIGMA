"use client";

// DiamondVault — "The Vault": a premium, high-tech scanning chamber. Spend Green
// Diamonds to activate; a digital diamond sits in the chamber while a scan beam
// sweeps up + down and the HUD streams status lines ("ANALYZING MOLECULAR
// STRUCTURE…", "DETERMINING RARITY…"), then it dramatically reveals the result —
// Gold / Blue / Green Diamond, or Nothing.
//
// DESKTOP layout = THREE balanced bubbles side by side: a Rarity Table (left), the
// large, dominant scanning chamber + controls (center), and a Recent Reveals feed
// (right). All on the app's two-tone charcoal (ink) surfaces. MOBILE collapses to
// just the chamber bubble + odds line (the side bubbles are lg:-only).
//
// FRONT-END ONLY: the draw is a local weighted pick (lib/diamonds/vault.ts) and the
// "spend" is a local balance change in the parent. No backend / settlement yet — the
// placeholder is the green Gem glyph (per-tier animated NFT videos drop in later).
// Honors prefers-reduced-motion (beam/flash/reveal animations no-op; flow still runs).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Coins, Gem, MoreVertical, PenSquare, Quote, Repeat2, ScanLine, Send, type LucideIcon } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { DiamondProfileCard } from "./DiamondProfileCard";
import { formatCount } from "@/lib/streams/format";
import { TIERS, TIER_LIST, type DiamondTier } from "@/lib/diamonds/tiers";
import {
  VAULT_PRIZES,
  SCAN_STATUSES,
  SCAN_MS,
  STATUS_MS,
  scanResult,
  type VaultOutcome,
} from "@/lib/diamonds/vault";

type Phase = "idle" | "scanning" | "result";
type Reveal = { id: number; handle: string; tier: DiamondTier; ago: string; verified: boolean };

const GREEN = "74,222,128";
const MUTED = "100,116,139";

// Total supply targets per tier (display only — not enforced yet).
const SUPPLY: Record<DiamondTier, number> = { gold: 750, blue: 4000, green: 15000 };

// Gold founder check + Delta affiliate badge, shown together (matches the Market).
const VERIFIED_BADGES: UserBadge[] = [
  { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
  { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
];

// Demo "recent reveals" feed (other collectors). The viewer's wins prepend live.
const SEED_REVEALS: Reveal[] = [
  { id: 1, handle: "lumen", tier: "blue", ago: "2m", verified: true },
  { id: 2, handle: "nova", tier: "green", ago: "6m", verified: true },
  { id: 3, handle: "apex", tier: "gold", ago: "11m", verified: true },
  { id: 4, handle: "forge", tier: "blue", ago: "17m", verified: false },
  { id: 5, handle: "vela", tier: "green", ago: "23m", verified: true },
  { id: 6, handle: "kairo", tier: "green", ago: "31m", verified: false },
  { id: 7, handle: "zenith", tier: "blue", ago: "38m", verified: true },
  { id: 8, handle: "orbital", tier: "green", ago: "45m", verified: false },
  { id: 9, handle: "pixel", tier: "green", ago: "52m", verified: false },
  { id: 10, handle: "titan", tier: "gold", ago: "1h", verified: true },
  { id: 11, handle: "echo", tier: "blue", ago: "1h", verified: false },
  { id: 12, handle: "delta", tier: "green", ago: "2h", verified: false },
  { id: 13, handle: "zephyr", tier: "blue", ago: "2h", verified: true },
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

// App-standard "hyper" hover (lift/scale) — matched from LeftSidebar / ReplayCard /
// ToolsButton. Cards lift gently; small controls + rows lift + press-scale.
const CARD_HOVER = "transition-transform duration-200 ease-out will-change-transform hover:-translate-y-0.5";
const ROW_HOVER = "transition-all duration-150 ease-out will-change-transform hover:-translate-y-1 active:translate-y-0 active:scale-[0.98]";
const BTN_HOVER = "transition-all duration-150 ease-out will-change-transform enabled:hover:-translate-y-px enabled:active:scale-[0.97]";

const BUBBLE = `rounded-2xl border border-green-400/15 bg-gradient-to-b from-ink-800/70 to-ink-900 p-4 ${CARD_HOVER}`;

// Three-dot actions menu, visually matching the app's ItemActionsMenu (ink-800
// dropdown, ink-600 border). Used on Recent Reveals entries (Post / Repost / Send
// via DM) and the floor chart (Post / Quote Post / Send via DM).
// FRONT-END ONLY: handlers are stubs until the social wiring lands.
type MenuItem = { label: string; icon: LucideIcon };

const REVEAL_MENU_ITEMS: MenuItem[] = [
  { label: "Post", icon: PenSquare },
  { label: "Repost", icon: Repeat2 },
  { label: "Send via DM", icon: Send },
];

function RevealMenu({ items = REVEAL_MENU_ITEMS }: { items?: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="More"
        onClick={() => setOpen((o) => !o)}
        className="grid h-7 w-7 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
      >
        <MoreVertical size={15} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 min-w-[150px] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-2xl">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-white transition hover:bg-ink-700"
            >
              <it.icon size={14} />
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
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
  const [reveals, setReveals] = useState<Reveal[]>(SEED_REVEALS);
  const [floorRange, setFloorRange] = useState<FloorRange>("24H");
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
              { id: revealId.current++, handle: "you", tier: o, ago: "just now", verified: false },
              ...prev,
            ].slice(0, 13)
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

  // ── LEFT bubble: Rarity Table ──
  const rarityBubble = (
    <aside className={`hidden flex-col ${BUBBLE} lg:flex`}>
      <PanelTitle>Rarity Table</PanelTitle>
      <div className="mt-3 flex items-center justify-between px-1 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-500">
        <span>Specimen</span>
        <span>Current Odds</span>
      </div>
      {/* tier cards — 50% shorter (h-16) */}
      <div className="mt-2 flex flex-col gap-[18px]">
        {VAULT_PRIZES.map((p) => {
          const supply = p.key !== "nothing" ? SUPPLY[p.key as DiamondTier] : null;
          return (
            <div
              key={p.key}
              className={`flex h-16 flex-col justify-center gap-1.5 rounded-xl border border-white/5 bg-white/[0.02] px-3.5 hover:border-white/10 hover:bg-white/[0.04] ${ROW_HOVER}`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[13px] font-extrabold text-white">
                  <Gem size={14} style={{ color: `rgb(${p.rgb})` }} />
                  {p.label.replace(" Diamond", "")}
                </span>
                <span className="font-mono text-[13px] font-bold tabular-nums" style={{ color: `rgb(${p.rgb})` }}>
                  {(p.prob * 100).toFixed(0)}%
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                  <div className="h-full rounded-full" style={{ width: `${Math.max((p.prob / 0.5) * 100, 7)}%`, background: `rgb(${p.rgb})` }} />
                </div>
                <span className="shrink-0 font-mono text-[9px] uppercase tracking-wide text-ink-500">
                  {supply !== null ? formatCount(supply) : "—"}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* floor-price trend chart (3 tier lines) — fills the bottom half */}
      <FloorChart range={floorRange} />

      {/* cost (left) + time-range toggle (bottom-right of the column, below the chart) */}
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 rounded-lg bg-green-400/10 px-3 py-2 text-[11px] font-semibold text-green-300">
          <Coins size={13} />
          {cost} Green per scan
        </div>
        <div className="inline-flex items-center gap-0.5 rounded-lg bg-ink-900/80 p-0.5 ring-1 ring-inset ring-white/10">
          {(["1H", "6H", "24H"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setFloorRange(r)}
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums transition ${
                floorRange === r ? "bg-green-400/20 text-green-200" : "text-ink-400 hover:text-white"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );

  // ── RIGHT bubble: Recent Reveals ──
  const recentBubble = (
    <aside className={`hidden flex-col ${BUBBLE} lg:flex`}>
      <PanelTitle>Recent Reveals</PanelTitle>
      <div className="mt-3 flex flex-col gap-1.5">
        {reveals.map((r) => {
          const t = TIERS[r.tier];
          const avatarSrc = `https://picsum.photos/seed/${r.handle}-pfp/120/120`;
          return (
            <DiamondProfileCard
              key={r.id}
              handle={r.handle}
              verified={r.verified}
              className={`grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto_2.25rem_auto] items-center gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-2.5 py-1.5 hover:border-white/10 hover:bg-white/[0.05] ${ROW_HOVER}`}
            >
              <Avatar src={avatarSrc} alt={r.handle} size={32} className="shrink-0 ring-1 ring-ink-700" />
              <span className="flex min-w-0 items-center text-[12px] font-semibold text-ink-100">
                <span className="truncate">{r.handle === "you" ? "You" : `@${r.handle}`}</span>
                {r.verified && <BadgeRow badges={VERIFIED_BADGES} size={12} max={2} />}
              </span>
              {/* hollow diamond, tier-coloured outline — fixed column so these line up */}
              <Gem size={15} style={{ color: `rgb(${t.rgb})` }} />
              <span className="text-right font-mono text-[10px] tabular-nums text-ink-500">{r.ago}</span>
              <RevealMenu />
            </DiamondProfileCard>
          );
        })}
      </div>
    </aside>
  );

  // ── CENTER bubble: the scanning chamber (largest + most prominent) ──
  const chamberBubble = (
    <div className="flex min-w-0 flex-col gap-3">
      <div
        className={`relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-green-400/30 bg-ink-950 ${CARD_HOVER}`}
        style={{ boxShadow: "0 0 0 1px rgba(74,222,128,0.06), inset 0 0 120px rgba(0,0,0,0.5)" }}
      >
        {/* grid + radial glow */}
        <div
          aria-hidden
          className="absolute inset-0 opacity-50"
          style={{
            backgroundImage:
              "linear-gradient(rgba(74,222,128,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(74,222,128,0.06) 1px, transparent 1px)",
            backgroundSize: "30px 30px",
          }}
        />
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: `radial-gradient(48% 44% at 50% 42%, rgba(${activeRgb},0.13), transparent 70%)` }}
        />

        {/* corner brackets */}
        <span aria-hidden className="absolute left-2.5 top-2.5 h-4 w-4 border-l-2 border-t-2 border-green-400/60" />
        <span aria-hidden className="absolute right-2.5 top-2.5 h-4 w-4 border-r-2 border-t-2 border-green-400/60" />
        <span aria-hidden className="absolute bottom-2.5 left-2.5 h-4 w-4 border-b-2 border-l-2 border-green-400/60" />
        <span aria-hidden className="absolute bottom-2.5 right-2.5 h-4 w-4 border-b-2 border-r-2 border-green-400/60" />

        {/* HUD top bar */}
        <div className="relative flex items-center justify-between border-b border-green-400/15 px-[26px] pb-2.5 pt-[28px] font-mono text-[10px] uppercase tracking-[0.2em] text-green-300/80">
          <span className="inline-flex items-center gap-1.5">
            <ScanLine size={12} />
            Scan Chamber
          </span>
          <span>
            {phase === "idle" ? "STATUS: READY" : phase === "scanning" ? "STATUS: SCANNING" : "STATUS: COMPLETE"}
          </span>
        </div>

        {/* scan stage (large + dominant) */}
        <div className="relative h-[340px] overflow-hidden lg:h-auto lg:flex-1 [--vault-beam-travel:330px] lg:[--vault-beam-travel:560px]">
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
            <div aria-hidden className="absolute left-1/2 top-1/2 hidden h-56 w-56 -translate-x-1/2 -translate-y-1/2 lg:block xl:h-72 xl:w-72">
              {["left-0 top-0 border-l-2 border-t-2", "right-0 top-0 border-r-2 border-t-2", "bottom-0 left-0 border-b-2 border-l-2", "bottom-0 right-0 border-b-2 border-r-2"].map((c) => (
                <span key={c} className={`absolute ${c} h-7 w-7`} style={{ borderColor: `rgba(${activeRgb},0.45)` }} />
              ))}
            </div>

            <div className="relative grid place-items-center transition-transform lg:scale-[1.55]">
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

        {/* footer: status + progress + controls */}
        <div className="relative border-t border-green-400/15 px-4 py-3.5">
          <div className="font-mono">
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

          {/* controls — normal-size pill button, centred (not full-width) */}
          <div className="mt-3 flex justify-center gap-3">
            {phase === "result" ? (
              <>
                <button
                  type="button"
                  onClick={reset}
                  className={`inline-flex h-11 items-center justify-center rounded-xl bg-ink-800 px-5 text-[14px] font-bold text-ink-100 ring-1 ring-inset ring-white/10 hover:bg-ink-700 ${BTN_HOVER}`}
                >
                  Scan again
                </button>
                {isWin && (
                  <button
                    type="button"
                    onClick={onSell}
                    className={`inline-flex h-11 items-center justify-center rounded-xl px-5 text-[14px] font-bold text-black ${BTN_HOVER}`}
                    style={{ background: `rgb(${activeRgb})`, boxShadow: `0 8px 24px -6px rgba(${activeRgb},0.6)` }}
                  >
                    List on Market
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={activate}
                disabled={phase === "scanning" || balance < cost}
                className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-green-400/40 bg-green-400/15 px-6 text-[14px] font-extrabold uppercase tracking-wide text-green-200 enabled:hover:bg-green-400/25 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300 ${BTN_HOVER}`}
              >
                <Gem size={15} />
                {phase === "scanning" ? "Scanning…" : balance < cost ? "Insufficient Green Diamonds" : `Activate scanner · ${cost}`}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* mobile-only odds line (desktop uses the Rarity Table bubble) */}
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
    <div className="grid items-stretch gap-4 lg:grid-cols-[380px_minmax(0,1fr)_400px]">
      {rarityBubble}
      {chamberBubble}
      {recentBubble}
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

// Speculative floor-price trend (demo data) — fills the bottom half of the Rarity
// Table bubble: THREE lines, one per tier (Gold / Blue / Green), each that tier's
// floor over time, on a shared axis (Gold highest → Green lowest). The 1H/6H/24H
// range (lifted to the parent so the toggle can sit below the card) zooms to the
// recent tail. A ⋯ share menu (top-right) carries Post / Quote Post / Send via DM.
export type FloorRange = "1H" | "6H" | "24H";

const CHART_MENU_ITEMS: MenuItem[] = [
  { label: "Post", icon: PenSquare },
  { label: "Quote Post", icon: Quote },
  { label: "Send via DM", icon: Send },
];

// Per-tier 24H series (Gold dearest → Green cheapest); shorter ranges slice the tail.
const FLOOR_24H: Record<DiamondTier, number[]> = {
  gold: [3.2, 3.35, 3.28, 3.5, 3.7, 3.62, 3.85, 4.0, 3.92, 4.15, 4.3, 4.22, 4.5, 4.7, 4.85, 5.1],
  blue: [1.7, 1.78, 1.74, 1.86, 1.98, 1.92, 2.08, 2.18, 2.12, 2.28, 2.4, 2.34, 2.52, 2.66, 2.78, 2.9],
  green: [0.85, 0.9, 0.88, 0.97, 1.06, 1.02, 1.14, 1.22, 1.18, 1.3, 1.4, 1.36, 1.5, 1.6, 1.65, 1.7],
};
const RANGE_POINTS: Record<FloorRange, number> = { "1H": 6, "6H": 10, "24H": 16 };

function FloorChart({ range }: { range: FloorRange }) {
  const n = RANGE_POINTS[range];
  const lines = TIER_LIST.map((t) => ({ tier: t.tier, rgb: t.rgb, short: t.short, data: FLOOR_24H[t.tier].slice(-n) }));
  const W = 220;
  const H = 80;
  const all = lines.flatMap((l) => l.data);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const yFor = (v: number) => H - 6 - ((v - min) / (max - min || 1)) * (H - 12);
  // Every line shares the bottom-left origin (0, H) and fans out across the width.
  const pathFor = (arr: number[]) =>
    `M0 ${H} ` +
    arr.map((v, i) => `L${(((i + 1) / arr.length) * W).toFixed(1)} ${yFor(v).toFixed(1)}`).join(" ");

  return (
    <div className="mt-[18px] flex flex-1 flex-col rounded-xl border border-white/5 bg-white/[0.02] p-3.5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-500">
          Floor Price · Speculative
        </span>
        <RevealMenu items={CHART_MENU_ITEMS} />
      </div>
      {/* tier legend — a small tier-coloured diamond per line */}
      <div className="mt-1.5 flex items-center gap-3">
        {lines.map((l) => (
          <span key={l.tier} className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-300">
            <Gem size={12} className="shrink-0" style={{ color: `rgb(${l.rgb})` }} />
            {l.short}
          </span>
        ))}
      </div>
      {/* chart body — lines (left) + per-tier current-floor SOL labels (right) */}
      <div className="relative mt-2 min-h-[80px] flex-1">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="absolute inset-y-0 left-0 h-full"
          style={{ width: "calc(100% - 56px)" }}
        >
          {lines.map((l) => (
            <path
              key={l.tier}
              d={pathFor(l.data)}
              fill="none"
              stroke={`rgb(${l.rgb})`}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {lines.map((l) => {
          const last = l.data[l.data.length - 1];
          return (
            <span
              key={l.tier}
              className="absolute right-0 -translate-y-1/2 whitespace-nowrap text-[10px] font-bold tabular-nums"
              style={{ top: `${(yFor(last) / H) * 100}%`, color: `rgb(${l.rgb})` }}
            >
              {last.toFixed(1)}
              <span className="ml-0.5 text-[8px] font-semibold opacity-75">SOL</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
