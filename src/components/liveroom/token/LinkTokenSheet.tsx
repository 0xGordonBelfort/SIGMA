"use client";

// LinkTokenSheet — the "Link Token" picker opened from the live-room ⋯ menu.
// A frame-scoped bottom sheet listing launchpad tokens (bonding + graduated);
// picking one attaches it to the room, which flips the top bar from the plain
// creator identity to the token identity (ticker + bonding curve, or the ATH
// bar once graduated). PREVIEW: selection is local state; the real room would
// PATCH the Stream's tagged mint + activate token features server-side.

import { useMemo, useState } from "react";
import { Coins, Search, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { useRoomDemoFurniture } from "../roomDemo";

// Tokens a host can attach: the live fair-launches (still bonding) plus a
// couple of graduated variants (on DEX) so both top-bar states are reachable.
// FIXTURES — built at render from the room's demo answer (`demo`), never at
// module scope: `[]` when it is false (liveFairLaunches gates them).
function linkableTokens(demo: boolean): FakeSigmaLaunch[] {
  const raw = liveFairLaunches(demo);
  // Bonding rows — scale each into a realistic pre-graduation cap (a fraction
  // of the ~$69K graduation target) so the "Bonding N%" badge is meaningful.
  // The raw fixtures are large-cap live tokens far past the cap, which would
  // otherwise pin every badge to "Bonding 100%".
  const bonding = raw.map((t, i) => ({
    ...t,
    marketCapUsd: Math.round(69_000 * (0.24 + i * 0.12)),
  }));
  // Graduated variants (on DEX) — keep the big original cap; unique mint so
  // React keys + current-selection matching never collide with the bonding row.
  const graduated = raw.slice(0, 2).map((t) => ({
    ...t,
    mint: `${t.mint}-dex`,
    phase: "graduated" as const,
  }));
  return [...bonding, ...graduated];
}

function fmtCompactUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}
function bondingPct(t: FakeSigmaLaunch): number {
  return Math.min(100, Math.round((t.marketCapUsd / 69_000) * 100));
}

function TokenGlyph({ token }: { token: FakeSigmaLaunch }) {
  return (
    <span className="h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-ink-800 ring-1 ring-white/10 inline-flex items-center justify-center">
      {token.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={token.imageUrl}
          alt={token.ticker}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="text-[20px] leading-none">{token.emoji}</span>
      )}
    </span>
  );
}

export function LinkTokenSheet({
  open,
  onClose,
  onSelect,
  currentMint,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (token: FakeSigmaLaunch) => void;
  currentMint?: string | null;
}) {
  const [q, setQ] = useState("");
  // The room's demo answer (the viewer's switch AND not a real space; the
  // switch alone outside a room).
  const demo = useRoomDemoFurniture();
  const linkable = useMemo(() => linkableTokens(demo), [demo]);
  const shown = linkable.filter(
    (t) =>
      !q ||
      t.ticker.toLowerCase().includes(q.toLowerCase()) ||
      t.name.toLowerCase().includes(q.toLowerCase())
  );

  return (
    // overflow-hidden clips the sheet while it's translated off the bottom
    // (closed) — WITHOUT it, the closed sheet's "Link a token" header leaks
    // below the speaker region and covers the bottom nav. Same guard the
    // Chat / Decks drawers use.
    <div
      className="absolute inset-0 z-[80] overflow-hidden"
      aria-hidden={!open}
      style={{ pointerEvents: open ? "auto" : "none" }}
    >
      {/* Scrim. */}
      <div
        className="absolute inset-0 bg-black/60 transition-opacity duration-300"
        style={{ opacity: open ? 1 : 0 }}
        onClick={onClose}
        aria-hidden
      />
      {/* Bottom sheet. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Link a token"
        className="absolute inset-x-0 bottom-0 flex flex-col rounded-t-3xl border-t border-white/10 bg-ink-900"
        style={{
          maxHeight: "78%",
          transform: open ? "translateY(0)" : "translateY(100%)",
          transition: "transform 300ms cubic-bezier(0.4, 0, 0.2, 1)",
        }}
      >
        <div className="shrink-0 px-4 pt-2 pb-2">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" />
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 shrink-0 rounded-xl inline-flex items-center justify-center bg-green-500/15 text-green-300">
              <Coins size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-extrabold text-white leading-tight">
                Link a token
              </div>
              <div className="text-[11px] text-ink-400 leading-tight">
                Attach a token to turn this into a token creator room.
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="h-8 w-8 shrink-0 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
            >
              <X size={18} />
            </button>
          </div>
          <div className="relative mt-2.5">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search token or ticker…"
              className="w-full h-10 rounded-full bg-ink-950 border border-ink-700 pl-9 pr-3 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-green-400/60 transition"
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-4 space-y-1.5">
          {linkable.length === 0 && (
            <div className="px-2 py-6 text-center text-[12px] text-ink-400">
              No tokens to link yet
            </div>
          )}
          {shown.map((t) => {
            const isGrad = t.phase === "graduated";
            const isCurrent = currentMint === t.mint;
            return (
              <button
                key={t.mint}
                type="button"
                onClick={() => onSelect(t)}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-2xl border p-2 text-left transition",
                  isCurrent
                    ? "border-green-400/60 bg-green-500/10"
                    : "border-white/[0.07] bg-ink-800 hover:border-white/20"
                )}
              >
                <TokenGlyph token={t} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[14px] font-extrabold text-white truncate">
                      ${t.ticker}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase tracking-wider",
                        isGrad
                          ? "bg-teal-500/15 text-teal-300"
                          : "bg-green-500/15 text-green-300"
                      )}
                    >
                      {isGrad ? "DEX" : `Bonding ${bondingPct(t)}%`}
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-400 truncate">
                    {t.name}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[13px] font-extrabold text-white tabular-nums leading-none">
                    {fmtCompactUsd(t.marketCapUsd)}
                  </div>
                  <div className="text-[10px] text-ink-500 uppercase tracking-wide">
                    MC
                  </div>
                </div>
                {isCurrent && (
                  <Check size={16} className="shrink-0 text-green-400" />
                )}
              </button>
            );
          })}
          {shown.length === 0 && (
            <div className="pt-8 text-center text-[12px] text-ink-500">
              No tokens found.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
