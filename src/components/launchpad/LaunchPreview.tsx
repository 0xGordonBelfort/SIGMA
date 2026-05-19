"use client";

// LaunchPreview — mini "this is what your launched token will look
// like" card that mirrors the actual LaunchTokenCard / PresaleCueCard
// rendering but reads from the in-flight form values instead of an
// indexed TokenLaunch row. Sits in the right rail of /launchpad
// while the Fair Launch creation form is open.
//
// Reference image 1 (Pump.fun "Create new coin") shows the same
// pattern: a "Preview" header on the right column with a small
// canvas showing "A preview of how the coin will look like." We
// improve on that by actually rendering the card live as the user
// types — gives the launch creator immediate feedback on how the
// branding lands before they commit 3 SOL.
//
// Empty / partial states:
//   • No name yet → "Your token name" placeholder copy
//   • No ticker → "$TICKER" placeholder
//   • No image → emoji fallback (same as LaunchTokenCard)
//   • No description → blank space (the real card line-clamps
//     anyway, so showing nothing matches the production rendering)

import { useMemo } from "react";
import { Flame, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

export interface LaunchPreviewProps {
  name: string;
  ticker: string;
  tagline: string;
  /** Data URL of the uploaded image. When null, we fall back to a
   *  ticker-derived emoji placeholder so the canvas is never empty. */
  imageDataUrl: string | null;
  /** Drives the chrome — fair launches render the LaunchTokenCard
   *  treatment (sparkline, price); presales render the
   *  PresaleCueCard treatment (curve-fill bar, PRESALE pill). */
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
}

export function LaunchPreview({
  name,
  ticker,
  tagline,
  imageDataUrl,
  kind,
}: LaunchPreviewProps) {
  const displayName = name.trim() || "Your token name";
  const displayTicker = ticker.trim() || "TICKER";
  const displayTagline =
    tagline.trim() ||
    (kind === "PUMP_MAX"
      ? "Your one-line pitch for the presale."
      : "Your one-line pitch for the launch.");

  // Stable placeholder emoji derived from the first character of
  // the ticker (or a default rocket if the ticker is empty). Keeps
  // the canvas visually identifiable even before the user types.
  const placeholderEmoji = useMemo(() => {
    const t = displayTicker.trim().toUpperCase();
    if (!t) return "🚀";
    // Cycle through a small palette of fun emojis based on the first
    // char so different tickers get different placeholders. Pure
    // visual flavor — once the user uploads an image this branch
    // never fires.
    const palette = ["🪙", "💎", "🚀", "🔥", "⚡", "🐶", "🐸", "🌌"];
    const idx = (t.charCodeAt(0) ?? 65) % palette.length;
    return palette[idx];
  }, [displayTicker]);

  const isPresale = kind === "PUMP_MAX";

  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
      <header className="px-4 pt-3.5 pb-2 border-b border-ink-700/70">
        <div className="text-[10px] uppercase font-extrabold tracking-wider text-ink-300">
          Preview
        </div>
        <h2 className="text-[13px] font-extrabold text-white tracking-tight leading-tight">
          How your card will look
        </h2>
      </header>

      <div className="p-4 space-y-3">
        {/* The card canvas — fixed 240px tall so it visually matches
            the compact mode that the production cue cards render at
            in the /launchpad grid. */}
        <div
          className={cn(
            "relative h-[240px] w-full overflow-hidden rounded-2xl text-left border border-white/10",
            "bg-gradient-to-br from-ink-900 to-ink-950"
          )}
        >
          {/* Background — image when uploaded, emoji-on-radial wash
              otherwise. Matches LaunchTokenCard's two-branch render. */}
          {imageDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageDataUrl}
              alt=""
              aria-hidden
              className="absolute inset-0 w-full h-full object-cover opacity-90"
            />
          ) : (
            <div
              aria-hidden
              className="absolute inset-0 flex items-center justify-center"
              style={{
                background: isPresale
                  ? "radial-gradient(circle at 50% 36%, rgba(74,222,128,0.22) 0%, rgba(0,0,0,0) 62%)"
                  : "radial-gradient(circle at 50% 38%, rgba(74,222,128,0.18) 0%, rgba(0,0,0,0) 60%)",
              }}
            >
              <span
                className="select-none leading-none"
                style={{
                  fontSize: 96,
                  filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))",
                  opacity: 0.92,
                }}
              >
                {placeholderEmoji}
              </span>
            </div>
          )}

          {/* Scrims — same two-layer approach as the production
              cards so the text block stays legible. */}
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0) 60%, rgba(0,0,0,0.85) 100%)",
            }}
          />

          {/* Top-left ticker chip */}
          <div className="absolute top-2.5 left-2.5">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest text-white bg-black/55 border border-white/15 backdrop-blur-md ring-1 ring-green-400/40">
              <span className="text-[12px] leading-none">
                {placeholderEmoji}
              </span>
              {displayTicker}
            </span>
          </div>

          {/* Top-right pill — kind-specific. Presales get the green
              PRESALE pill; fair launches get a placeholder "LIVE"
              pulse (the real card shows 24h Δ% chip; we don't have
              that signal pre-launch so LIVE is the honest substitute). */}
          <div className="absolute top-2.5 right-2.5">
            {isPresale ? (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider text-green-200 bg-green-500/15 border border-green-400/45 backdrop-blur-md"
                style={{ textShadow: "0 0 6px rgba(74,222,128,0.55)" }}
              >
                <Flame size={10} />
                Presale
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider text-green-200 bg-green-500/15 border border-green-400/45 backdrop-blur-md"
                style={{ textShadow: "0 0 6px rgba(74,222,128,0.55)" }}
              >
                <TrendingUp size={10} />
                Live
              </span>
            )}
          </div>

          {/* Bottom content block — name + tagline. The production
              card also renders price + mcap + holders + CTA, but
              those signals don't exist pre-launch so we'd be
              fabricating numbers. Better to render the honest
              "fields populated so far" view + a "metrics fill in
              after launch" hint at the bottom. */}
          <div className="absolute inset-x-0 bottom-0 p-3 space-y-1">
            <h3
              className={cn(
                "font-extrabold leading-tight",
                name.trim() ? "text-white" : "text-ink-400 italic"
              )}
              style={{ fontSize: 14 }}
            >
              {displayName}
            </h3>
            <p
              className={cn(
                "text-[11px] leading-snug line-clamp-2",
                tagline.trim() ? "text-ink-300" : "text-ink-500 italic"
              )}
            >
              {displayTagline}
            </p>
          </div>
        </div>

        {/* Footer hint — explains what fills in after launch. Mirrors
            the "Choose carefully, these can't be changed" subhead
            from the Pump.fun reference (image 1). */}
        <p className="text-[10px] text-ink-400 leading-snug">
          Price, market cap, holders, and chart fill in after the
          on-chain create lands. Name, ticker, and image are{" "}
          <span className="text-white font-bold">permanent</span> —
          double-check before you sign.
        </p>
      </div>
    </div>
  );
}
