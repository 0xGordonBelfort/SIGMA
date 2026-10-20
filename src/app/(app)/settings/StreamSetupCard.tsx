"use client";

// Settings → Stream Setup (Multi-Streaming) card.
//
// Renders the user's per-account RTMP credentials so they can pipe a
// Sigma Space out through OBS / Streamlabs / any RTMP-capable broadcast
// software and re-broadcast simultaneously to YouTube, Twitch, TikTok
// Live, X, etc. Both fields (key + URL) have copy-to-clipboard buttons
// that flip a `Check` icon for ~1.5s on success.
//
// The stream key is generated client-side as a deterministic hash of
// the user's id so it stays stable across reloads but can't be guessed
// by another user. Production wiring should replace `deriveStreamKey`
// with a server-side route that issues + rotates real RTMP credentials
// signed against the streaming origin.
//
// ⚠️ NOTHING INGESTS THAT KEY YET, so it is demo content: the derived key
// and the ingest URL render only with the viewer's demo switch on. With it
// off the card says RTMP ingest isn't available — a placeholder must never
// read as a credential somebody pastes into OBS.

import { useMemo, useState } from "react";
import { Check, Copy, RadioTower, Eye, EyeOff } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";

interface StreamSetupCardProps {
  /** User id (or any stable per-account identifier). Drives the
   *  deterministic stream-key fingerprint. */
  userId: string;
}

/** Stable, low-entropy stream-key derivation. NOT cryptographically
 *  secure — this is a stand-in for the real server-issued key. The
 *  same userId always returns the same key string so the user can
 *  paste it once into OBS and reuse it across sessions. Output shape
 *  matches the spec example: `sigma_live_8f3k9p2m7x` (lowercase
 *  alphanumerics, 10 chars after the prefix). */
function deriveStreamKey(userId: string): string {
  // FNV-1a 32-bit hash — small, deterministic, no deps.
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i++) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // Spread the hash into 10 base36 chars by mixing two passes so the
  // tail isn't all the same low-entropy nibble.
  const a = (hash >>> 0).toString(36).padStart(7, "0");
  let h2 = hash;
  h2 ^= h2 << 13;
  h2 ^= h2 >>> 17;
  h2 ^= h2 << 5;
  const b = (h2 >>> 0).toString(36).padStart(7, "0");
  return `sigma_live_${(a + b).slice(0, 10)}`;
}

export function StreamSetupCard({ userId }: StreamSetupCardProps) {
  // The viewer's demo switch — the placeholder credentials follow it.
  const demo = useDemoMode();
  const streamKey = useMemo(() => deriveStreamKey(userId), [userId]);
  const rtmpUrl = "rtmp://ingest.sigma.app/live";

  const [copied, setCopied] = useState<"KEY" | "URL" | null>(null);
  // Stream key is sensitive — start hidden behind a mask so over-the-
  // shoulder readers don't snag it. Tap the eye icon to reveal.
  const [revealed, setRevealed] = useState(false);

  async function copy(value: string, kind: "KEY" | "URL") {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1500);
    } catch {
      /* clipboard blocked — silently no-op */
    }
  }

  // Masked view of the key — keep the `sigma_live_` prefix visible so
  // the user knows what kind of value they're looking at, then bullet
  // out the secret tail. Length matches the real value so the layout
  // doesn't shift when the user toggles reveal.
  const maskedKey = useMemo(() => {
    const prefix = "sigma_live_";
    const tail = streamKey.slice(prefix.length);
    return prefix + "•".repeat(tail.length);
  }, [streamKey]);

  if (!demo) {
    return (
      <p className="text-sm text-ink-300 leading-relaxed">
        RTMP ingest isn&apos;t available yet. Your stream key and server URL
        will appear here once Sigma issues them.
      </p>
    );
  }

  return (
    <div>
      <p className="text-sm text-ink-300 mb-4 leading-relaxed">
        Use this stream key in{" "}
        <span className="text-white font-semibold">OBS</span>,{" "}
        <span className="text-white font-semibold">Streamlabs</span>, or
        any broadcasting software to send your Sigma Space to{" "}
        <span className="text-white font-semibold">YouTube</span>,{" "}
        <span className="text-white font-semibold">Twitch</span>,{" "}
        <span className="text-white font-semibold">TikTok Live</span>,
        or <span className="text-white font-semibold">X</span> at the
        same time.
      </p>

      {/* RTMP URL — read-only, full-width, with Copy. */}
      <div className="mb-3">
        <label className="block text-[10px] uppercase tracking-wider text-ink-400 font-bold mb-1">
          RTMP Server URL
        </label>
        <div className="flex items-center gap-2">
          <code className="flex-1 min-w-0 bg-ink-800 border border-ink-600 px-3 h-10 inline-flex items-center rounded-xl text-sm font-mono text-white truncate">
            {rtmpUrl}
          </code>
          <button
            type="button"
            onClick={() => copy(rtmpUrl, "URL")}
            aria-label="Copy RTMP URL"
            title={copied === "URL" ? "Copied!" : "Copy"}
            className="shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-xl border border-ink-600 bg-ink-800 text-ink-200 hover:border-white hover:text-white transition"
          >
            {copied === "URL" ? <Check size={15} /> : <Copy size={15} />}
          </button>
        </div>
      </div>

      {/* Stream key — masked by default. Click the value (or Copy) to
          grab it without revealing; tap the eye icon to peek. */}
      <div className="mb-4">
        <label className="block text-[10px] uppercase tracking-wider text-ink-400 font-bold mb-1">
          Sigma Stream Key
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => copy(streamKey, "KEY")}
            aria-label="Copy stream key"
            title={
              copied === "KEY"
                ? "Copied!"
                : "Click to copy — never share this key publicly."
            }
            className="flex-1 min-w-0 bg-ink-800 border border-ink-600 px-3 h-10 inline-flex items-center rounded-xl text-sm font-mono text-white text-left truncate hover:border-white transition focus:outline-none focus-visible:border-white"
          >
            {revealed ? streamKey : maskedKey}
          </button>
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? "Hide stream key" : "Reveal stream key"}
            title={revealed ? "Hide" : "Reveal"}
            aria-pressed={revealed}
            className="shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-xl border border-ink-600 bg-ink-800 text-ink-200 hover:border-white hover:text-white transition"
          >
            {revealed ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
          <button
            type="button"
            onClick={() => copy(streamKey, "KEY")}
            aria-label="Copy stream key"
            title={copied === "KEY" ? "Copied!" : "Copy"}
            className="shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-xl border border-ink-600 bg-ink-800 text-ink-200 hover:border-white hover:text-white transition"
          >
            {copied === "KEY" ? <Check size={15} /> : <Copy size={15} />}
          </button>
        </div>
      </div>

      {/* Multi-streaming destinations strip — visual cue that this one
          key fans out to every major platform. Pure decoration; the
          real per-platform setup happens in OBS. */}
      <div className="rounded-xl border border-ink-700 bg-ink-900/40 px-3 py-2.5">
        <div className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-ink-300 font-bold mb-1.5">
          <RadioTower size={12} className="text-green-300" />
          Re-broadcast destinations
        </div>
        <div className="flex flex-wrap gap-1.5">
          {["YouTube Live", "Twitch", "TikTok Live", "X / Twitter"].map(
            (label) => (
              <span
                key={label}
                className="px-2 py-0.5 rounded-full border border-ink-600 bg-ink-800 text-[11px] text-ink-200"
              >
                {label}
              </span>
            )
          )}
        </div>
      </div>

      {/* Safety footnote — keep stream keys out of the public eye. */}
      <p className="mt-3 text-[11px] text-ink-400 leading-relaxed">
        Keep this key private. Anyone who has it can stream as you.
        Rotate the key by tapping{" "}
        <span className="text-ink-200 font-semibold">Reset stream key</span>{" "}
        (coming soon) if you ever paste it somewhere shared by mistake.
      </p>
    </div>
  );
}
