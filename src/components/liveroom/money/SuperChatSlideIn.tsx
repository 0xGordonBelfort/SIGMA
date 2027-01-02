"use client";

// SuperChatSlideIn — the PUBLIC notification when SOMEONE ELSE sends a Super
// Chat. A super-chat bar slides in from the right across the top of the video,
// holds, then shrinks up-and-right INTO the drawer (the content drawer + its
// toggle live at the top of the panel). Distinct from the personal diamond
// explosion (SuperChatCelebration), which fires only when YOU send.
//
// Styling MATCHES the drawer's Super Chat card EXACTLY (opaque dark glass +
// green hairline) — so it never reads as a faint/transparent wash — plus a soft
// drop shadow since this one floats over the video with no scrim behind it.
//
// One-shot: a new `sc` (by id) remounts the bar so the CSS animation replays;
// the parent clears `sc` when the animation finishes.

export interface IncomingSuperChat {
  id: string;
  username: string;
  amountUsd: number;
  message: string;
}

export function SuperChatSlideIn({
  sc,
  onRead,
}: {
  sc: IncomingSuperChat | null;
  /** Tapping the Σ logo reads this Super Chat aloud with Max AI. */
  onRead?: (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => void;
}) {
  if (!sc) return null;
  return (
    <div
      key={sc.id}
      className="absolute top-2 inset-x-2 z-[35] pointer-events-none animate-sigma-superchat-notif"
      aria-live="polite"
      aria-label={`Super Chat from @${sc.username}`}
    >
      <div
        className="relative flex items-center overflow-hidden"
        style={{
          height: 52,
          borderRadius: 12,
          gap: 10,
          padding: "0 12px",
          background: "rgba(10,14,11,0.85)",
          backdropFilter: "blur(8px)",
          WebkitBackdropFilter: "blur(8px)",
          boxShadow:
            "inset 0 0 0 1px rgba(74,222,128,0.28), 0 8px 24px rgba(0,0,0,0.45)",
        }}
      >
        {/* 32px letter avatar (same as the drawer card). */}
        <div
          className="shrink-0 flex items-center justify-center overflow-hidden"
          style={{
            width: 32,
            height: 32,
            borderRadius: 8,
            background: "#122117",
            boxShadow: "inset 0 0 0 1px rgba(74,222,128,0.35)",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 800, color: "#86efac" }}>
            {sc.username.slice(0, 1).toUpperCase()}
          </span>
        </div>
        <div className="flex-1 min-w-0">
          <div
            className="flex items-baseline"
            style={{ gap: 5, paddingRight: 30 }}
          >
            <span
              className="tabular-nums shrink-0"
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: "#86efac",
                textShadow: "0 0 8px rgba(74,222,128,0.45)",
              }}
            >
              ${sc.amountUsd.toFixed(2)}
            </span>
            <span
              className="truncate"
              style={{
                display: "block",
                minWidth: 0,
                fontSize: 11,
                fontWeight: 600,
                color: "#8B98A5",
              }}
            >
              · @{sc.username}
            </span>
          </div>
          <span
            className="truncate"
            style={{
              display: "block",
              fontSize: 11,
              color: "#CFD9DE",
              marginTop: 1,
              paddingRight: 30,
              lineHeight: 1.3,
            }}
          >
            {sc.message}
          </span>
        </div>
        {/* Σ (Max AI) logo — matches the drawer card (15px tile, green ring).
            Tapping reads the chat aloud with Max AI. The outer bar is
            pointer-events-none (a passive notification), so pointer events are
            re-enabled on just this control. */}
        {onRead ? (
          <button
            type="button"
            aria-label="Read this Super Chat aloud with Maxx AI"
            title="Read aloud with Maxx AI"
            onClick={() =>
              onRead({
                username: sc.username,
                amountUsd: sc.amountUsd,
                message: sc.message,
              })
            }
            className="shrink-0 inline-flex items-center justify-center pointer-events-auto transition active:scale-90 hover:brightness-125"
            style={{
              width: 15,
              height: 15,
              borderRadius: 5,
              background: "#000",
              boxShadow:
                "inset 0 0 0 1.5px rgba(74,222,128,0.9), 0 0 6px rgba(74,222,128,0.4)",
              color: "#86efac",
              fontSize: 10,
              fontWeight: 900,
            }}
          >
            Σ
          </button>
        ) : (
          <span
            className="shrink-0 inline-flex items-center justify-center"
            style={{
              width: 15,
              height: 15,
              borderRadius: 5,
              background: "#000",
              boxShadow:
                "inset 0 0 0 1.5px rgba(74,222,128,0.9), 0 0 6px rgba(74,222,128,0.4)",
              color: "#86efac",
              fontSize: 10,
              fontWeight: 900,
            }}
            aria-hidden
          >
            Σ
          </span>
        )}
      </div>
    </div>
  );
}
