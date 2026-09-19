"use client";

// CamAvatar — THE camera-off fallback for every face slot in the Live Room.
//
// The rule the founder asked for: "any face cam slot without an active camera
// always displays the user's profile picture instead of a blank or broken
// state". The old per-surface code was `avatarUrl ? <Image/> : <initial/>`,
// repeated in five places, which covers exactly ONE of the three failure
// modes:
//   • avatarUrl === null      → handled (initial)
//   • avatarUrl === ""/"   "  → "" is falsy so empty was fine, but a
//                               whitespace-only string is TRUTHY and rendered
//                               an <Image> with a blank src → blank box.
//   • avatarUrl 404s / is an
//     unreachable host        → NOT handled: the <img> stayed mounted and the
//                               slot showed the browser's broken-image glyph.
//
// So this component renders the fallback as a PERMANENT LAYER underneath and
// paints the photo ON TOP of it. If the photo never arrives — null, blank,
// 404, DNS failure, blocked by CSP — the layer beneath is already the right
// answer and the slot degrades to the person's initial instead of a hole.
//
// `onError` unmounts the broken <img> (keyed on the URL that failed, so a
// later prop change with a good URL retries without an effect or a reset).
//
// Raw <img>, not next/image, ON PURPOSE: next/image THROWS at render time for
// a src whose host isn't in next.config's remotePatterns, which would take the
// whole room down with an error boundary — strictly worse than the broken
// image we're fixing. A plain <img> can only ever fire onError. (ContentSlot's
// VideoPanel already used a raw <img> for the same reason.)
//
// The host element must be positioned (relative/absolute); both layers are
// `absolute inset-0`.
//
// ── GHOST-LETTER FIX (`dim`, replaces a translucent photo) ────────────────
// Callers used to dim the camera-off photo by putting `opacity-70` on the
// <img> ITSELF. That made the photo 30% see-through, and the fallback letter
// sitting underneath GHOSTED STRAIGHT THROUGH IT — a big white initial printed
// over the person's face. It was invisible in a settled client render (the
// effect below unmounts the fallback once the photo is confirmed), but this
// component is SERVER-RENDERED: the HTML Next.js ships contains BOTH layers
// (verified with curl), so from first paint until React hydrates AND the
// post-paint effect runs, every camera-off tile in the room painted its
// letter over the photo. That is the "letters appearing over profile graphics
// on video" report.
//
// The cure is to stop making the PHOTO translucent. `dim` renders the exact
// same darkening as a scrim ON TOP of a fully-opaque photo, so the photo
// occludes the letter completely and no JS is needed for it to be right:
//   before: 0.7·photo + 0.3·(letter layer)      ← ghost
//   after:  1.0·photo, then 0.3 ink-900 over it ← same tone, no ghost
// The scrim is ink-900 because that is the background every dimming caller
// (VideoStageTile, VideoPanel) sits on, so the settled composite is unchanged.
// It only renders WITH the photo, so the genuine fallback state (null / dead
// avatar) still shows the initial at full brightness exactly as before.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

export function CamAvatar({
  src,
  name,
  dim = 0,
  imgClassName,
  fallbackClassName,
  initialClassName,
  initialStyle,
}: {
  /** The person's profile picture. null / "" / whitespace / a dead URL all
   *  fall back to the initial rather than a blank or broken slot. */
  src?: string | null;
  /** Used for the alt text AND for the first-initial fallback glyph. */
  name: string;
  /** How much to DARKEN the photo, 0–1 (e.g. 0.3 for the camera-off tiles).
   *  Applied as an ink-900 scrim ABOVE a fully-opaque photo — never as
   *  `opacity` on the <img>, which would let the fallback initial show
   *  through the picture. See the ghost-letter note above. */
  dim?: number;
  /** Extra classes on the photo layer. Do NOT put `opacity-*` here — use
   *  `dim` instead, or the fallback letter ghosts through the photo. */
  imgClassName?: string;
  /** Extra classes on the fallback layer (e.g. a different backdrop). */
  fallbackClassName?: string;
  /** Extra classes on the initial glyph — size it per tile. */
  initialClassName?: string;
  initialStyle?: CSSProperties;
}) {
  // Load outcome for ONE url. Keyed by the url itself so a prop change to a
  // different picture re-arms automatically — no reset effect, no stale state.
  const [settled, setSettled] = useState<{ url: string; ok: boolean } | null>(
    null
  );
  const imgRef = useRef<HTMLImageElement | null>(null);

  const url = typeof src === "string" ? src.trim() : "";
  const result = settled && settled.url === url ? settled : null;
  const broken = result !== null && !result.ok;
  const showPhoto = url.length > 0 && !broken;
  // The fallback stays mounted UNDER the photo until the photo is confirmed
  // painted. Hiding it on success matters: the camera-off photo renders at
  // opacity-70, so a fallback left underneath would ghost its letter through
  // the picture — the layer is insurance, not a permanent backdrop.
  const showFallback = !(result !== null && result.ok);
  // First non-space character; "?" when the name itself is empty, so the slot
  // is never blank even for an unnamed participant.
  const initial = name.trim().slice(0, 1).toUpperCase() || "?";

  // SSR RACE — the reason onError alone is not enough. Next.js ships this <img>
  // in the server HTML, so the browser starts (and often FINISHES) the request
  // before React hydrates and attaches the handlers. A dead URL then errors
  // with nobody listening and the broken glyph sticks forever — verified in the
  // browser before this effect existed. So on mount, ask the element what
  // already happened: `complete && naturalWidth === 0` is a load that failed.
  useEffect(() => {
    const el = imgRef.current;
    if (!el || !el.complete) return;
    setSettled({ url, ok: el.naturalWidth > 0 });
  }, [url]);

  return (
    <>
      {showFallback && (
        <div
          aria-hidden
          className={cn(
            "absolute inset-0 flex items-center justify-center bg-ink-800 pointer-events-none",
            fallbackClassName
          )}
        >
          <span
            className={cn(
              "text-white font-bold leading-none select-none",
              initialClassName ?? "text-2xl"
            )}
            style={initialStyle}
          >
            {initial}
          </span>
        </div>
      )}
      {showPhoto && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={url}
            alt={name}
            onLoad={() => setSettled({ url, ok: true })}
            onError={() => setSettled({ url, ok: false })}
            className={cn(
              "absolute inset-0 h-full w-full object-cover pointer-events-none",
              imgClassName
            )}
          />
          {/* Darkening scrim — ABOVE the photo, so the photo stays opaque and
              the fallback initial can never bleed through it. Paired with the
              photo (not the fallback), so a null / dead avatar still shows its
              initial undimmed. */}
          {dim > 0 && (
            <div
              aria-hidden
              className="absolute inset-0 bg-ink-900 pointer-events-none transition-opacity"
              style={{ opacity: dim }}
            />
          )}
        </>
      )}
    </>
  );
}
