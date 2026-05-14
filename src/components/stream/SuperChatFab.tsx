"use client";

// Stream-page-only floating action button. Sits to the left of the global
// Post FAB, matching its 56×56 size and bottom-right position so the two
// buttons read as a balanced pair. Glowing green border + green Σ glyph
// inside, hollow black fill so it doesn't compete with the white Post FAB.
//
// Shape: ROUNDED SQUARE (was rounded-full). Sigma brand rule — every
// bordered Σ chip is a rounded square, never a circle. Aligns this FAB
// with the in-room ActionBar's centered Σ super-chat button (also
// rounded-2xl), the SigmaGlyph empty-state placeholder, and every other
// bordered Σ in the app.
import { useState } from "react";
import { SuperChatComposer } from "./SuperChatComposer";

export function SuperChatFab({
  streamId,
  charityWalletAddress,
  hostUsername,
  hostWalletAddress,
}: {
  streamId: string;
  /** Optional per-stream charity wallet — when set, the composer shows
   *  a recipient picker so viewers can send to the host or the charity. */
  charityWalletAddress?: string | null;
  /** Host @handle for the recipient picker copy. */
  hostUsername?: string;
  /** Host's Solana wallet — surfaced in the recipient picker so viewers
   *  can verify the destination address before sending. */
  hostWalletAddress?: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Send a Super Chat"
        title="Super Chat"
        // Anchored on the LEFT edge of the viewport. On mobile we sit
        // above the live-room's own action bar (4rem tall + iOS safe-area
        // inset). On desktop we clear the 16rem LeftSidebar so the
        // button sits flush with the audience card's outer edge.
        className="fixed z-40 left-4 lg:bottom-6 lg:left-[17rem] h-14 w-14 rounded-2xl bg-black border-2 border-green-400 text-green-400 inline-flex items-center justify-center shadow-2xl hover:bg-green-400/10 hover:scale-105 active:scale-95 transition"
        style={{
          // On mobile, anchor 12px above the action bar (action bar = 4rem
          // tall + safe-area). On desktop the inline `lg:bottom-6` Tailwind
          // class wins via specificity, so this only matters on <lg.
          bottom: "calc(4rem + env(safe-area-inset-bottom) + 0.75rem)",
          // Solid green outer glow + a touch of inner shadow so it reads as
          // self-illuminated rather than just outlined.
          boxShadow:
            "0 0 12px rgba(74, 222, 128, 0.7), 0 0 24px rgba(74, 222, 128, 0.4), 0 8px 20px rgba(0,0,0,0.55)",
        }}
      >
        <span
          className="font-black leading-none select-none"
          style={{
            fontSize: 26,
            // Killing line-height + leading lets the glyph center on its own
            // bounding box rather than the font's em-box padding.
            lineHeight: 1,
            fontFamily:
              "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
            textShadow:
              "0 0 8px rgba(74, 222, 128, 0.95), 0 0 14px rgba(74, 222, 128, 0.6)",
          }}
        >
          Σ
        </span>
      </button>

      {open && (
        <SuperChatComposer
          streamId={streamId}
          charityWalletAddress={charityWalletAddress}
          hostUsername={hostUsername}
          hostWalletAddress={hostWalletAddress}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
