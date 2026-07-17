"use client";

// Diamonds landing — the full expanded detail modals. Clicking ANY card or
// row (Diamonds rail, Currently Minting rail, Collections table) opens the
// matching modal: big square art on the left, the full record on the right —
// identity, creator (square-rounded pfp + blue @handle + badges), stats, the
// live ◆/♥ engagement row (same shared hook → same cooldown + full
// DiamondRewards sequence), the standard share kebab, and — for collections —
// the Mint/Notify action, which moved here off the cards (the card's primary
// action is now opening this modal). House modal grammar: fixed z-[300]
// overlay, blur, Esc + click-away close, portaled to <body>.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { TierMediaVideo } from "@/components/diamonds/DiamondBundleCard";
import { formatCompactAmount } from "@/lib/bagwork/format";
import type { CollectionVM } from "@/lib/collections/types";
import type { DiamondItemVM } from "@/lib/collections/demoDiamonds";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { toShareVM } from "./TrendingDiamondCard";
import { useCollectionHeart } from "./useCollectionHeart";

function pairBadges(badges: CollectionVM["creator"]["badges"]) {
  const raw = badges ?? [];
  const hasGold = raw.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  return raw.filter((b) => b.kind !== "DELTA" || hasGold);
}

function ModalShell({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!mounted) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}

/* ── shared: the live ◆/♥ engagement row (hook-driven) + share kebab ── */
function EngagementRow({
  vm,
  onEngagement,
}: {
  vm: CollectionVM;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  const { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef } =
    useCollectionHeart(vm, onEngagement);
  return (
    <div className="flex items-center gap-4">
      <span
        ref={diamondChipRef}
        title="Diamonds earned from hearts"
        className="relative inline-flex items-center gap-1.5 font-mono text-[15px] font-extrabold tabular-nums text-green-300"
        style={{ textShadow: "0 0 8px rgba(74,222,128,0.5)" }}
      >
        <DiamondGlyph size={16} className="shrink-0" />
        <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
        {rewardPulse > 0 ? (
          <span key={`p-${rewardPulse}`} className="sigma-bond-reward pointer-events-none absolute -top-4 left-0 text-[13px] font-extrabold text-green-300">
            +1
          </span>
        ) : null}
      </span>
      <button
        ref={heartBtnRef}
        type="button"
        onClick={onHeart}
        title="Heart this — once per hour"
        aria-label={`Heart ${vm.name}`}
        className="relative inline-flex items-center gap-1.5 font-mono text-[15px] font-extrabold tabular-nums text-rose-300 transition-transform hover:scale-110 active:scale-90"
      >
        <Heart size={15} fill="currentColor" strokeWidth={0} />
        <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
        {note ? (
          <span className="absolute -top-6 left-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
            {note}
          </span>
        ) : null}
      </button>
      {/* the hidden creator target keeps the bus's fly-to-creator working */}
      <span ref={creatorRef} className="sr-only" aria-hidden />
      <span className="ml-auto">
        <CollectionShareMenu collection={vm} />
      </span>
    </div>
  );
}

function CreatorRow({ creator }: { creator: CollectionVM["creator"] }) {
  return (
    <div className="flex items-center gap-2">
      <span className="relative h-7 w-7 shrink-0 overflow-hidden rounded-lg bg-ink-800 ring-1 ring-inset ring-white/10">
        {creator.avatarUrl ? (
          <img src={creator.avatarUrl} alt={creator.username} className="h-full w-full object-cover" />
        ) : (
          <span aria-hidden className="grid h-full w-full place-items-center text-[10px] font-extrabold uppercase text-ink-300">
            {creator.username.slice(0, 2)}
          </span>
        )}
      </span>
      <span className="min-w-0 truncate text-[13px] font-semibold text-blue-400">@{creator.username}</span>
      <BadgeRow badges={pairBadges(creator.badges)} size={14} max={2} />
    </div>
  );
}

/* ── Diamond detail — an individual diamond from the rail ── */
export function DiamondDetailModal({
  diamond: d,
  onClose,
  onEngagement,
}: {
  diamond: DiamondItemVM;
  onClose: () => void;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  const t = TIERS[d.tier];
  const vm = toShareVM(d);
  return (
    <ModalShell label={d.name} onClose={onClose}>
      <div className="flex items-center justify-between border-b border-ink-800 px-5 py-3.5">
        <h2 className="min-w-0 truncate text-[15px] font-extrabold text-white">{d.name}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white">
          <X size={16} />
        </button>
      </div>
      <div className="grid gap-5 p-5 sm:grid-cols-[280px_minmax(0,1fr)]">
        {/* art — the real NFT reveal clip on the tier tone */}
        <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700" style={{ background: t.cardBg }}>
          <TierMediaVideo tier={t} />
          <span
            className="absolute left-2.5 top-2.5 z-10 rounded-md bg-black/60 px-2 py-0.5 font-mono text-[10px] font-extrabold uppercase tracking-wider backdrop-blur-sm"
            style={{ color: `rgb(${t.rgb})` }}
          >
            {t.label} #{String(d.serial).padStart(4, "0")}
          </span>
        </div>
        {/* the record */}
        <div className="flex min-w-0 flex-col gap-4">
          <CreatorRow creator={d.creator} />
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-ink-700 bg-ink-850 px-3.5 py-3">
              <span className="block text-[9px] font-bold uppercase tracking-[0.16em] text-ink-500">Floor price</span>
              <span className="mt-1 block font-mono text-[20px] font-extrabold tabular-nums text-green-300" style={{ textShadow: "0 0 12px rgba(74,222,128,0.4)" }}>
                ◎ {d.floorSol.toLocaleString("en-US", { maximumFractionDigits: 3 })}
              </span>
            </div>
            <div className="rounded-xl border border-ink-700 bg-ink-850 px-3.5 py-3">
              <span className="block text-[9px] font-bold uppercase tracking-[0.16em] text-ink-500">Tier</span>
              <span className="mt-1 block font-mono text-[20px] font-extrabold uppercase tabular-nums" style={{ color: `rgb(${t.rgb})` }}>
                {t.short}
              </span>
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-ink-400">
            {t.short}-tier collectible diamond, serial #{String(d.serial).padStart(4, "0")} — revealed in The Vault and
            tradeable on the marketplace, settled in SOL. <span className="text-ink-600">Sample data.</span>
          </p>
          <div className="mt-auto border-t border-ink-800 pt-3.5">
            <EngagementRow vm={vm} onEngagement={onEngagement} />
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

/* ── Collection detail — a minting drop from the rail or the table ── */
export function CollectionDetailModal({
  collection: c,
  onClose,
  onMint,
  onEngagement,
}: {
  collection: CollectionVM;
  onClose: () => void;
  onMint?: (c: CollectionVM) => void;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  const pct = c.supply > 0 ? Math.min(100, Math.round((c.minted / c.supply) * 100)) : 0;
  const glyphColor = c.tier ? `rgba(${TIERS[c.tier].rgb},0.95)` : "rgba(196,181,253,0.95)";
  const media: React.CSSProperties = c.tier
    ? { background: TIERS[c.tier].cardBg }
    : { background: "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)" };
  const price = c.currency === "SOL" ? `◎ ${c.mintPrice}` : `◆ ${Math.round(c.mintPrice).toLocaleString()}`;
  const pill =
    c.status === "LIVE"
      ? { label: "Minting", cls: "bg-green-400 text-black shadow-[0_0_14px_rgba(74,222,128,0.35)]" }
      : c.status === "UPCOMING"
        ? { label: "Upcoming", cls: "bg-white/10 text-white ring-1 ring-inset ring-white/20 backdrop-blur-sm" }
        : { label: "Sold out", cls: "bg-black/60 text-green-300 ring-1 ring-inset ring-green-400/40 backdrop-blur-sm" };
  return (
    <ModalShell label={c.name} onClose={onClose}>
      <div className="flex items-center justify-between border-b border-ink-800 px-5 py-3.5">
        <h2 className="min-w-0 truncate text-[15px] font-extrabold text-white">{c.name}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white">
          <X size={16} />
        </button>
      </div>
      <div className="grid gap-5 p-5 sm:grid-cols-[280px_minmax(0,1fr)]">
        {/* art */}
        <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700" style={media}>
          {c.bannerUrl ? (
            <img src={c.bannerUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <div aria-hidden className="absolute inset-0 grid place-items-center text-[84px]" style={{ color: glyphColor, filter: "drop-shadow(0 6px 24px rgba(0,0,0,0.6))" }}>
              {c.glyph}
            </div>
          )}
          <span className={cn("absolute left-2.5 top-2.5 z-10 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide", pill.cls)}>
            {pill.label}
          </span>
        </div>
        {/* the record */}
        <div className="flex min-w-0 flex-col gap-4">
          <CreatorRow creator={c.creator} />
          {c.description ? <p className="text-[12.5px] leading-relaxed text-ink-300">{c.description}</p> : null}
          <div>
            <div className="h-2 overflow-hidden rounded-full bg-ink-800 ring-1 ring-inset ring-white/5">
              <div
                className="h-full rounded-full transition-[width] duration-700 ease-out"
                style={{ width: `${pct}%`, background: "linear-gradient(90deg, rgba(34,197,94,0.7), rgba(134,239,172,1))", boxShadow: "0 0 8px rgba(74,222,128,0.45)" }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] font-semibold tabular-nums text-ink-400">
              <span>
                <span key={c.minted} className="sigma-count-pop inline-block text-green-300">{c.minted.toLocaleString()}</span> / {c.supply.toLocaleString()} minted
              </span>
              <span>{pct}%</span>
            </div>
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="block text-[9px] font-bold uppercase tracking-[0.16em] text-ink-500">Mint price</span>
              <span className="mt-0.5 block font-mono text-[20px] font-extrabold tabular-nums text-green-300" style={{ textShadow: "0 0 12px rgba(74,222,128,0.4)" }}>
                {price}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onMint?.(c)}
              className={cn(
                "inline-flex h-10 shrink-0 items-center justify-center rounded-xl px-5 text-[13px] font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-px active:scale-[0.97]",
                c.status === "LIVE" ? "bg-green-500 text-black hover:bg-green-400" : "bg-ink-800 text-ink-200 ring-1 ring-inset ring-white/10 hover:bg-ink-700"
              )}
            >
              {c.status === "LIVE" ? "Mint" : c.status === "UPCOMING" ? "Notify me" : "View items"}
            </button>
          </div>
          <div className="mt-auto border-t border-ink-800 pt-3.5">
            <EngagementRow vm={c} onEngagement={onEngagement} />
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
