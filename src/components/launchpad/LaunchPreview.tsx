"use client";

// LaunchPreview — the live "this is your token's card" preview that
// rides the right rail while the Create flow is open. It is a
// faithful re-creation of the production CreatorTokenCard chrome —
// the Pump.fun-style card the launchpad grid currently renders —
// reading from in-flight form values instead of an indexed launch
// row.
//
// Idiom (matches CreatorTokenCard exactly): an INSET rounded-square
// media tile on the card surface, then a clean left-aligned text
// block below — name + hearts/diamonds on one eyeline, $TICKER,
// market-cap + Δ%, creator + age, and a thin bonding-curve bar.
//
// Why re-create rather than render the real CreatorTokenCard: the
// create flow supports image / GIF / **video** media, and
// CreatorTokenCard only renders an <img>. We mirror its exact
// classes here and add a <video> branch so video previews work.
//
// Pre-launch metric values (market cap, Δ%, holders, engagement) are
// zeroed rather than fabricated; the footer hint explains they
// populate after the on-chain create lands.

import { useMemo } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";

export interface LaunchPreviewProps {
  name: string;
  ticker: string;
  /** Object URL of the uploaded media (image, GIF, or video). When
   *  null we fall back to a ticker-derived emoji on a radial wash,
   *  exactly like CreatorTokenCard's no-artwork branch. */
  imageDataUrl: string | null;
  /** When true, `imageDataUrl` points at a video object URL and the
   *  tile renders an autoplaying muted loop instead of an <img>. */
  mediaIsVideo?: boolean;
  /** Drives the kind-specific bonding-bar color — green (fair) vs
   *  blue (presale). */
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
}

export function LaunchPreview({
  name,
  ticker,
  imageDataUrl,
  mediaIsVideo = false,
  kind,
}: LaunchPreviewProps) {
  const displayName = name.trim() || "Your token name";
  const displayTicker = ticker.trim().toUpperCase() || "TICKER";
  const isPresale = kind === "PUMP_MAX";

  // Stable placeholder emoji derived from the ticker's first char —
  // same idea as the production card's emoji fallback so an empty
  // tile still reads as a real token.
  const placeholderEmoji = useMemo(() => {
    const t = displayTicker.trim();
    if (!t) return "🚀";
    const palette = ["🪙", "💎", "🚀", "🔥", "⚡", "🐶", "🐸", "🌌"];
    const idx = (t.charCodeAt(0) ?? 65) % palette.length;
    return palette[idx];
  }, [displayTicker]);

  const hasImageAvatar = !!imageDataUrl && !mediaIsVideo;

  return (
    <div className="space-y-2.5">
      {/* Panel eyebrow — kept deliberately minimal. */}
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-400">
          Preview
        </span>
        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-ink-500">
          <span className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse" />
          Live
        </span>
      </div>

      {/* The card — faithful clone of CreatorTokenCard, wrapped in the
          same lift-on-hover treatment the live grid tiles use. */}
      <article
        className={cn(
          "group flex h-full w-full flex-col bg-ink-800 gap-2.5 p-2.5 rounded-2xl border border-white/10",
          "transition-all duration-200 ease-out will-change-transform",
          "hover:-translate-y-0.5 hover:border-white/30 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
        )}
      >
        {/* MEDIA — inset rounded tile. Letterboxed (not square) in the
            create preview so the right rail stays short enough to fit on
            one screen alongside the feature cards. */}
        <div className="relative w-full shrink-0 overflow-hidden rounded-xl bg-ink-950 ring-1 ring-inset ring-white/5 aspect-[16/10]">
          {imageDataUrl ? (
            mediaIsVideo ? (
              <video
                src={imageDataUrl}
                aria-hidden
                autoPlay
                muted
                loop
                playsInline
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageDataUrl}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
              />
            )
          ) : (
            <div
              aria-hidden
              className="absolute inset-0 flex items-center justify-center transition-transform duration-300 group-hover:scale-[1.04]"
              style={{
                background: isPresale
                  ? "radial-gradient(circle at 50% 42%, rgba(59,130,246,0.20) 0%, rgba(0,0,0,0) 60%)"
                  : "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.10) 0%, rgba(0,0,0,0) 60%)",
              }}
            >
              <span
                className="select-none leading-none"
                style={{
                  fontSize: 64,
                  filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))",
                }}
              >
                {placeholderEmoji}
              </span>
            </div>
          )}
        </div>

        {/* CONTENT — clean left-aligned text, no chips. */}
        <div className="flex flex-1 min-h-0 flex-col">
          <div className="flex items-center justify-between gap-3">
            <h3
              className={cn(
                "min-w-0 flex-1 truncate text-[15px] font-extrabold leading-tight",
                name.trim() ? "text-white" : "text-ink-500"
              )}
            >
              {displayName}
            </h3>
            <div className="shrink-0 flex items-center gap-3 text-[15px] font-extrabold tabular-nums leading-none">
              <span className="inline-flex items-center gap-1 text-rose-300">
                <Heart
                  size={14}
                  className="shrink-0"
                  fill="currentColor"
                  strokeWidth={0}
                />
                0
              </span>
              <span className="inline-flex items-center gap-1 text-green-300">
                <DiamondGlyph size={14} glow={false} className="shrink-0" />0
              </span>
            </div>
          </div>
          <p className="truncate text-[12px] font-medium text-ink-400 leading-tight">
            ${displayTicker}
          </p>

          {/* Market cap + Δ% — zeroed pre-launch (Δ% neutral, not
              colored, since there's no momentum yet). */}
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="text-[20px] font-extrabold tabular-nums text-white leading-none">
              $0
            </span>
            <span className="text-[11px] font-bold uppercase tracking-wide text-ink-500">
              MC
            </span>
            <span className="ml-auto text-[16px] font-bold tabular-nums leading-none text-ink-500">
              0.0%
            </span>
          </div>

          {/* Creator + age — tiny avatar + dim text. */}
          <div className="mt-1.5 flex items-center gap-1.5 min-w-0 text-[11px] text-ink-400">
            {hasImageAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageDataUrl as string}
                alt=""
                aria-hidden
                className="h-8 w-8 shrink-0 rounded-md object-cover"
              />
            ) : (
              <span
                className="h-8 w-8 shrink-0 rounded-md bg-ink-700 inline-flex items-center justify-center text-[14px] leading-none"
                aria-hidden
              >
                {placeholderEmoji}
              </span>
            )}
            <span className="truncate">by you</span>
            <span className="text-ink-600 shrink-0">•</span>
            <span className="shrink-0 tabular-nums">now</span>
          </div>

          {/* Bonding curve — thin flat bar pinned to the bottom, at 0%
              pre-launch. */}
          <div className="mt-auto pt-2.5 flex items-center gap-2">
            <div className="h-1 flex-1 rounded-full bg-ink-800 overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: "0%",
                  background: isPresale
                    ? "linear-gradient(90deg, rgba(59,130,246,0.9), rgba(96,165,250,0.7))"
                    : "linear-gradient(90deg, rgba(34,197,94,0.9), rgba(134,239,172,0.7))",
                }}
              />
            </div>
            <span className="shrink-0 text-[10px] font-bold tabular-nums text-ink-500">
              0%
            </span>
          </div>
        </div>
      </article>

      {/* Footer hint — explains the zeroed metrics. */}
      <p className="text-[10.5px] text-ink-500 leading-snug px-0.5">
        Market cap, holders, and engagement fill in after the on-chain
        create lands. Name, ticker, and image are{" "}
        <span className="text-ink-300 font-bold">permanent</span> —
        double-check before you sign.
      </p>
    </div>
  );
}
