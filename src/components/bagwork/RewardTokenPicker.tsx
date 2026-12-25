"use client";

// Bag Work — reward-token picker. Preset SOL + USDC, plus a live search over
// platform meme coins (/api/bagwork/tokens). Selecting sets the reward token
// (currency / mint / symbol / decimals / image) for the bounty.

import { ArtImg } from "@/components/ui/ArtImg";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Search, X, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { PRESET_OPTIONS } from "@/lib/bagwork/reward";
import { formatUsd } from "@/lib/bagwork/format";
import type { RewardTokenOption } from "@/lib/bagwork/types";

// TOKEN LOGO — square, like every other logo/avatar/pool graphic. Both branches
// used to be circles (`rounded-full`), which is how a token logo ends up looking
// like a different design system to the cue cards it sits beside. Radius follows
// <Avatar>'s own formula, max(5, size * 0.12), so a 24px glyph matches a 24px
// avatar exactly. See src/components/ui/Avatar.tsx:19.
const glyphRadius = (size: number) => Math.max(5, size * 0.12);

function TokenGlyph({ opt, size = 24 }: { opt: RewardTokenOption; size?: number }) {
  if (opt.imageUrl) {
    return (
      <span className="block shrink-0 overflow-hidden bg-[#1b1e1b]" style={{ width: size, height: size, borderRadius: glyphRadius(size) }}>
        <ArtImg src={opt.imageUrl} className="block h-full w-full object-cover" />
      </span>
    );
  }
  const bg =
    opt.currency === "SOL"
      ? "linear-gradient(135deg,#9945FF,#7d4fe0)"
      : opt.currency === "USDC"
        ? "linear-gradient(135deg,#2775CA,#68a4e6)"
        : "linear-gradient(135deg,#22c55e,#4ade80)";
  const glyph = opt.currency === "SOL" ? "◎" : opt.currency === "USDC" ? "$" : opt.symbol.slice(0, 1).toUpperCase();
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center font-black text-black/80"
      style={{ width: size, height: size, background: bg, fontSize: size * 0.5, borderRadius: glyphRadius(size) }}
    >
      {glyph}
    </span>
  );
}

function sameOpt(a: RewardTokenOption, b: RewardTokenOption) {
  return a.currency === b.currency && a.mint === b.mint;
}

function Row({ opt, selected, onPick }: { opt: RewardTokenOption; selected: boolean; onPick: (o: RewardTokenOption) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(opt)}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition",
        selected ? "bg-white/5" : "hover:bg-ink-800"
      )}
    >
      <TokenGlyph opt={opt} size={26} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-bold text-white">${opt.symbol}</div>
        <div className="truncate text-[11px] text-ink-500">{opt.name}</div>
      </div>
      {opt.marketCapUsd ? (
        <span className="shrink-0 text-[11px] font-semibold tabular-nums text-ink-400">MC {formatUsd(opt.marketCapUsd)}</span>
      ) : null}
      {selected ? <Check size={15} className="shrink-0 text-green-400" /> : null}
    </button>
  );
}

export function RewardTokenPicker({
  value,
  onChange,
}: {
  value: RewardTokenOption;
  onChange: (o: RewardTokenOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [tokens, setTokens] = useState<RewardTokenOption[]>([]);
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/bagwork/tokens?q=${encodeURIComponent(q)}`, { cache: "no-store" });
        const data = await res.json();
        if (!cancelled) setTokens(data.tokens ?? []);
      } catch {
        if (!cancelled) setTokens([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [open, q]);

  function pick(o: RewardTokenOption) {
    onChange(o);
    setOpen(false);
    setQ("");
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-12 w-full items-center gap-2.5 rounded-xl border border-ink-700 bg-ink-900 px-3 text-left transition hover:border-white/25"
      >
        <TokenGlyph opt={value} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-white">${value.symbol}</div>
          <div className="truncate text-[11px] text-ink-500">{value.name}</div>
        </div>
        <ChevronDown size={16} className={cn("text-ink-400 transition-transform", open && "rotate-180")} />
      </button>

      {open ? (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl">
          <div className="flex items-center gap-2 border-b border-ink-700/60 px-3 py-2">
            <Search size={14} className="shrink-0 text-ink-500" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search a coin by name, ticker, or mint"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
            />
            {q ? (
              <button type="button" onClick={() => setQ("")} aria-label="Clear">
                <X size={13} className="text-ink-400" />
              </button>
            ) : null}
          </div>
          <div className="max-h-[280px] overflow-y-auto p-1">
            {!q ? (
              <>
                <div className="px-2 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">Presets</div>
                {PRESET_OPTIONS.map((o) => (
                  <Row key={o.symbol} opt={o} selected={sameOpt(o, value)} onPick={pick} />
                ))}
                <div className="px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-ink-500">Top platform coins</div>
              </>
            ) : null}
            {loading ? <div className="px-3 py-4 text-center text-[12px] text-ink-500">Searching…</div> : null}
            {!loading && tokens.length === 0 && q ? (
              <div className="px-3 py-4 text-center text-[12px] text-ink-500">No coins match “{q}”.</div>
            ) : null}
            {!loading && tokens.length === 0 && !q ? (
              <div className="px-3 py-4 text-center text-[12px] text-ink-500">
                No platform coins can be held in bounty escrow yet — use SOL or USDC.
              </div>
            ) : null}
            {tokens.map((o) => (
              <Row key={o.mint} opt={o} selected={sameOpt(o, value)} onPick={pick} />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
