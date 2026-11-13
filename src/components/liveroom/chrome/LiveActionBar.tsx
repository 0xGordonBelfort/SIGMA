"use client";

// LiveActionBar — the in-room bottom action bar for the new Live Room.
//
// COPIED VERBATIM from src/components/stream/MobileLiveLayout.tsx:
//   • ActionBar        (~3003–3343)  → exported here as <LiveActionBar>
//   • RoundIconButton  (~4158–4196)
//   • PlusMenuButton   (~3504–3760)  + ACTION_REACTION_EMOJIS (~3471)
//
// The JSX + className strings + inline styles are byte-for-byte the
// live-room originals so the bar is pixel-identical. The only change
// is the public name (LiveActionBar instead of ActionBar) and the
// sizing constants are re-declared locally (they're the same values
// exported from MobileLiveLayout) so this file has no import back into
// the old room.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  ChevronLeft,
  Clapperboard,
  MessageCircle,
  Mic,
  MicOff,
  Monitor,
  Pin,
  Plus,
  Video as VideoIcon,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ViewMode } from "@/components/stream/ViewModeSelector";
import type { ClipMode } from "../clip/ClipRecorder";

// ── Sizing constants (mirror MobileLiveLayout ~707–713) ──────────────
const ACTION_BAR_PX = 76;
const ACTION_BAR_BOTTOM_INSET_PX = 16;

// ── ACTION_REACTION_EMOJIS (MobileLiveLayout ~3471) ──────────────────
export const ACTION_REACTION_EMOJIS = [
  "👏",
  "😂",
  "🔥",
  "💀",
  "👍",
  "👎",
  "😭",
  "👊",
  "✋",
  "⭕",
  "🙌",
  "💯",
  "👀",
  "🤝",
] as const;

// 3-state reaction mode, cycled by the pill in the emoji picker. Off + Spam
// both show the picked emoji OVER your profile picture (a pop that fills the
// tile, grows slightly, then fades) — the ONLY difference is Spam keeps the
// picker OPEN for rapid-fire. Float instead makes emojis flutter UP off the
// profiles and fade quickly.
//   • off   (gray)  → emoji over your PFP; picker CLOSES after each pick
//   • spam  (green) → emoji over your PFP; picker STAYS OPEN (rapid-fire)
//   • float (blue)  → emoji flutters up off the PFPs and fades quickly
export type SpamMode = "off" | "spam" | "float";

const SPAM_STYLES: Record<SpamMode, string> = {
  off: "bg-white/5 text-white/55 ring-1 ring-white/10",
  spam: "bg-green-500/20 text-green-300 ring-1 ring-green-400/70",
  float: "bg-blue-500/20 text-blue-300 ring-1 ring-blue-400/70",
};
const SPAM_GLOW: Record<SpamMode, string | undefined> = {
  off: undefined,
  spam: "0 0 8px rgba(74,222,128,0.45), inset 0 0 4px rgba(74,222,128,0.18)",
  float: "0 0 8px rgba(59,130,246,0.5), inset 0 0 4px rgba(59,130,246,0.2)",
};
const SPAM_LABEL: Record<SpamMode, string> = {
  off: "Spam",
  spam: "Spam",
  float: "Float",
};
const SPAM_TITLE: Record<SpamMode, string> = {
  off: "Spam off — tap to keep the picker open (tap again for Float)",
  spam: "Spam on — picker stays open. Tap again for Float mode",
  float: "Float — emojis flutter up off the profiles. Tap to turn off",
};

/* ── The bar's ACTIVE look ────────────────────────────────────────────
 * Founder 2026-08-05: tapping a bottom-bar button must NOT flip it white.
 * It keeps its resting ink body and gains a green outline plus a subtle glow.
 *
 * One token, used by all four side buttons (chat + mic on the left, plus +
 * decks on the right), because the previous white was written out three
 * separate times and they would drift apart again otherwise. The glow is
 * deliberately softer than the centre Σ's (0.35 alpha at 10px against Σ's
 * 0.75 at 12px) — these are secondary controls and should not compete with
 * the one button the bar is built around.
 *
 * NOT applied to the muted-mic state, which stays RED. Red is not a white
 * highlight, it is the room telling a host nobody can hear them, and it is
 * the one signal in this bar that has to survive a glance. */
const BAR_ACTIVE =
  "bg-ink-800 text-white border-green-400 shadow-[0_0_10px_rgba(74,222,128,0.35)]";

/* ── The centre button's Fast Buy face ────────────────────────────────
 * Founder 2026-08-13: when a token is LINKED to the room, the centre Σ
 * becomes a lightning bolt — tap 1 opens the Decks drawer on that token's
 * chart, tap 2 submits the Quick Buy. With no token linked the button is the
 * Σ Super Chat launcher it has always been, untouched.
 *
 * The 52×52 box, the rounded-2xl radius and the resting green ring + glow are
 * the SAME as Σ's: the bar's composition is authored geometry and the bolt is
 * a face swap inside it, never a re-layout. Only the glyph and — once armed —
 * the fill change.
 *
 * ⚠️ ARMED IS A SPEND STATE. The second tap moves real SOL with no further
 * confirmation, so the armed face is deliberately loud (solid green fill,
 * black glyph, double glow) and PRINTS THE AMOUNT it is about to spend inside
 * the button. Nobody should be able to arm this and not know it. */
export interface BoltState {
  /** Ticker of the token linked to the room (drives the label + copy). */
  ticker: string;
  /** True once tap 1 has opened the drawer on this token — the NEXT tap
   *  submits the buy. */
  armed: boolean;
  /** DOLLARS the armed tap will spend (the Quick Buy preset; USD-first
   *  re-denomination 2026-08-23 — the user never sees SOL).
   *
   *  ⚠️ NO LONGER PRINTED ON THE BUTTON (founder 2026-08-13: "remove the
   *  amount that appears below the button"). It still carries the button's
   *  aria-label / tooltip. Null = the figure can't be stated yet (a
   *  SOL-priced subject waiting on the live rate) — spoken as withheld,
   *  never guessed. */
  amountUsd: number | null;
  /** Set when the bolt is a PREDICTION BET (founder 2026-08-17: "the
   *  lightning bolt should now represent betting on Yes or No for that
   *  specific prediction"). Carries the outcome the drawer's YES/NO pair
   *  armed plus the market's question for the accessible name. Null/absent →
   *  the bolt is the token Fast Buy it always was, byte-identical. */
  bet?: { side: "yes" | "no"; question: string } | null;
  /** Set when the bolt is a DIAMOND PURCHASE (founder 2026-08-17): opening a
   *  diamond's chart IS tap one — the bolt arrives ARMED in the standard
   *  yellow, and the next tap buys that exact NFT. priceUsd is the ask at
   *  the live rate; null = rate pending, the price is spoken as withheld. */
  diamond?: { label: string; priceUsd: number | null } | null;
  /** Direction of the armed trade (founder 2026-08-16).
   *
   *  "buy"  — spend `amountUsd` on the token; ARMED renders YELLOW.
   *  "sell" — sell enough of the token to receive about `amountUsd`; ARMED
   *           renders RED.
   *
   *  Optional and defaulting to "buy" so the cue-card catalog and any other
   *  mount that predates the sell mode keeps exactly the button it had. */
  mode?: "buy" | "sell";
  /** True while a submitted buy is in flight — the button is inert so a
   *  double-tap can't submit twice. */
  busy?: boolean;
}

/* ── Action bar (in-room) ─────────────────────────────────────────── */

export function LiveActionBar({
  isHost,
  micOn,
  toggleMic,
  myRequestPending,
  toggleSpeakRequest,
  busy,
  viewMode,
  onOpenChat,
  onOpenSuperChat,
  onOpenCreateClip,
  onOpenPresale,
  onOpenDecks,
  onEmojiReact,
  reactionEmojis,
  spamMode,
  onCycleSpamMode,
  onHeart,
  transparent,
  bottomInset,
  bolt,
  onBolt,
  boltRef,
  decksIcon,
  decksLabel,
  plusIcon,
  plusLabel,
  onPlusClick,
  plusActive,
  micIcon,
  micSlotLabel,
  onMicClick,
  micActive,
  chatIcon,
  chatSlotLabel,
  chatActive,
  chatDisabled,
}: {
  isHost: boolean;
  micOn: boolean;
  toggleMic: () => void | Promise<void>;
  myRequestPending: boolean;
  toggleSpeakRequest: () => void | Promise<void>;
  busy?: boolean;
  /** Active room view mode — drives the listener's middle-button
   *  label: Audio → "Request to Speak", Video → "Request Video".
   *  Hosts ignore this and stay on Mute / Unmute. */
  viewMode: ViewMode;
  onOpenChat: () => void;
  /** Opens the SuperChatComposer modal — wired to the centered Σ
   *  button. */
  onOpenSuperChat: () => void;
  /** Starts the clip recording flow with the chosen mode. The Video/Screen
   *  choice is picked IN-PLACE inside the Plus popover (no separate modal). */
  /** Omit to hide Create Clip (real rooms: no capture exists yet, so a REC
   *  timer would record nothing). */
  onOpenCreateClip?: (mode: ClipMode) => void;
  /** Opens the Presale + Predictions panel. (No longer wired to a
   *  bar button — the rightmost slot now opens Decks — but kept so the
   *  panel remains reachable programmatically.) */
  onOpenPresale: () => void;
  /** Opens the Decks command deck (compact DEX + prediction markets) —
   *  wired to the rightmost action-bar button for everyone. Optional so
   *  other ActionBar hosts (e.g. LaunchDetailModal) fall back to the
   *  presale panel until they adopt Decks. */
  onOpenDecks?: () => void;
  /** Called with the picked emoji from the Plus menu's emoji
   *  picker. Drives the existing flutter-across-screen reaction. */
  onEmojiReact: (emoji: string) => void;
  /** Override the emoji picker's set (e.g. the launchpad modal adds a
   *  ❤️ that routes to its heart counter). Defaults to the standard set. */
  reactionEmojis?: readonly string[];
  /** 3-state reaction mode (off gray / spam green / float blue) — owned by the
   *  parent, shown in the emoji picker's cycle pill. */
  spamMode: SpamMode;
  /** Cycle the mode (off → spam → float → off). */
  onCycleSpamMode: () => void;
  /** Send a heart — parent bumps the heart counter + diamond rewards. */
  onHeart: () => void;
  /** When true, the bar's solid black background + top border are
   *  replaced with `bg-transparent` so the video / stage behind it
   *  reads through. Used by the LaunchDetailModal in Full Video
   *  mode (and any other view that wants the bar to behave as a
   *  floating hover-state overlay instead of a hard footer band).
   *  Default false — the standard solid black band the live room uses. */
  transparent?: boolean;
  /** Distance from the frame's bottom edge, in px (default 16). The live
   *  room raises this by the empty space under the last avatar row so the
   *  bar sits directly below it instead of at the very bottom of the
   *  520×910 frame — which, on a short window, was below the fold. */
  bottomInset?: number;
  /** Present ONLY when a token is linked to the room — swaps the centre Σ for
   *  the Fast Buy bolt. Omit (the default, and what every other ActionBar host
   *  does) and the button is the Σ Super Chat launcher, unchanged. */
  bolt?: BoltState | null;
  /** Tap handler for the bolt face. The parent owns the one-tap-opens /
   *  two-taps-buys state machine — this component only reports the tap. */
  onBolt?: () => void;
  /** The bolt's own DOM node, handed back to the room. The confirmed-buy
   *  celebration measures this rect against the frame's to erupt FROM the
   *  button (see boltBurstOrigin in NewLiveRoomPreview) — a ref, not a
   *  querySelector, so two rooms on one page can never read each other's. */
  boltRef?: React.Ref<HTMLButtonElement>;
  /** Override the rightmost button's face/label (default BarChart3 /
   *  "Open Decks") — the dock's semi-expanded modal points this slot at
   *  its Swap drawer with a $ face. Omit everywhere else: the live room's
   *  bar is byte-identical without them. */
  decksIcon?: React.ReactNode;
  decksLabel?: string;
  /** Override the PLUS slot with a plain toggle button (no popover) — the
   *  dock's semi-expanded modal points it at its creator-audit drawer with
   *  a σ face. Rendered ONLY when onPlusClick is supplied; omit everywhere
   *  else and the emoji/clip PlusMenuButton is byte-identical. */
  plusIcon?: React.ReactNode;
  plusLabel?: string;
  onPlusClick?: () => void;
  plusActive?: boolean;
  /** Additive MIC-slot override (dock semi round 32): the semi-expanded
   *  modal has no stage, so its second footer slot becomes the token's
   *  HOLDERS leaderboard drawer (a Users face). Rendered ONLY when
   *  onMicClick is supplied; omit everywhere else and the Mic / Request
   *  to Speak button is byte-identical. */
  micIcon?: React.ReactNode;
  micSlotLabel?: string;
  onMicClick?: () => void;
  micActive?: boolean;
  /** Additive CHAT-slot overrides (dock semi, 2026-10-17): a token whose
   *  creator launched without a community chat has no room to open, so the
   *  semi-expanded modal either points the seat at the pre-launch airdrop
   *  board (a face + label + active state) or disables it. All omitted
   *  everywhere else, and the Chat button is byte-identical. */
  chatIcon?: React.ReactNode;
  chatSlotLabel?: string;
  chatActive?: boolean;
  chatDisabled?: boolean;
}) {
  const micOnClick = isHost ? toggleMic : toggleSpeakRequest;
  // The bolt only takes the centre slot when BOTH the linked-token state and
  // its handler are supplied, so a half-wired host can never render a bolt
  // that does nothing.
  const boltActive = !!bolt && !!onBolt;

  // The five nav buttons stay ALWAYS visible in the live room — NO idle
  // auto-hide — so Chat / Mic / Σ / Plus / Decks are always reachable. (The
  // old behavior hid the four side buttons on load + faded them after 4s.)
  const controlsVisible = true;

  // Listener label varies by mode:
  //   • Audio → "Request to Speak"
  //   • Video → "Request to Join Video"
  const listenerRequestLabel =
    viewMode === "STAGE" ? "Request to Join Video" : "Request to Speak";
  const listenerCancelLabel =
    viewMode === "STAGE" ? "Cancel join request" : "Cancel request to speak";
  const micLabel = isHost
    ? micOn
      ? "Mute"
      : "Unmute"
    : myRequestPending
      ? listenerCancelLabel
      : listenerRequestLabel;

  return (
    // 2-button bar: Chat (left) + SigmaActionWheel (right). Mic,
    // Emoji, and Heart used to live here as separate buttons —
    // they've been collapsed into the radial wheel (Mic, Emoji,
    // Create Clip, Super Chat). Heart reactions still fire from
    // tap-anywhere-on-video; the dedicated heart bar button is gone.
    //
    // The bar floats ABOVE the home-indicator inset and stays the
    // same height + chrome as before so room layout above doesn't
    // need any adjustment.
    <div
      className={cn(
        "absolute inset-x-0 z-30",
        transparent
          ? // Transparent floating overlay — used by the
            // LaunchDetailModal's Full Video mode. The video reads
            // straight through. No top border, no solid band; the
            // buttons themselves carry the visual weight.
            "bg-transparent"
          : // Default solid band the live room uses.
            "bg-black/95 backdrop-blur border-t border-ink-800"
      )}
      style={{
        height: ACTION_BAR_PX,
        bottom: `calc(env(safe-area-inset-bottom) + ${
          bottomInset ?? ACTION_BAR_BOTTOM_INSET_PX
        }px)`,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      {/* 5-button bar — evenly distributed across the row:
            Chat · Mic · Σ · Plus · Presale
          Layout: `flex items-center justify-between` with all 5
          buttons as direct siblings. justify-between anchors the
          first (Chat) to the left edge and the last (Presale) to
          the right edge, then distributes the middle 3 (Mic, Σ,
          Plus) with equal gaps in between. Net effect: every
          button is roughly 25% apart from its neighbors instead
          of the prior layout where Chat+Mic clustered at the
          left and Plus+Presale clustered at the right with Σ
          floating absolutely-positioned in the middle.
          Σ is now a regular inline flex child (no `absolute
          left-1/2 -translate-x-1/2`) — flex distribution lands
          it naturally near the center.
          Auto-hide opacity is applied to each of the 4 side
          buttons INDIVIDUALLY (wrapped in <span>s) instead of
          the two cluster wrappers used before, so Σ stays
          always-visible while the others fade. */}
      <div className="flex items-center justify-between h-full max-w-md mx-auto px-4">
        {/* Chat — leftmost. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            controlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
        >
          <RoundIconButton
            label={chatSlotLabel ?? "Open chat"}
            onClick={onOpenChat}
            active={chatActive}
            disabled={chatDisabled}
            icon={chatIcon ?? <MessageCircle size={16} />}
            size="sm"
          />
        </span>

        {/* Mic — between Chat and Σ. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            controlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
        >
          {onMicClick ? (
            <RoundIconButton
              label={micSlotLabel ?? "Holders"}
              onClick={onMicClick}
              active={micActive}
              icon={micIcon ?? <Mic size={16} />}
              size="sm"
            />
          ) : (
          <button
            type="button"
            onClick={micOnClick}
            disabled={busy}
            aria-label={micLabel}
            aria-pressed={isHost ? micOn : myRequestPending}
            title={micLabel}
            className={cn(
              "h-9 w-9 rounded-full inline-flex items-center justify-center transition border",
              isHost
                ? micOn
                  ? BAR_ACTIVE
                  : // Muted — NEUTRAL ink chip, never solid red (founder
                    // 2026-08-10: bar buttons read green-outline when
                    // engaged; the red fill looked like an error state and
                    // survived the 97d7b16 green-means-live pass because it
                    // was this separate branch). The MicOff slash carries
                    // the muted signal; green stays reserved for "live".
                    "bg-ink-800 text-ink-200 border-ink-700 hover:bg-ink-700"
                : // Listeners "request to join" — never the muted-mic
                  // slash. A pending request lights the button green
                  // (request is live); resting is a neutral ink chip.
                  myRequestPending
                  ? "bg-green-500/20 text-green-300 border-green-400/60 shadow-[0_0_10px_rgba(74,222,128,0.4)]"
                  : "bg-ink-800 text-ink-200 border-ink-700 hover:bg-ink-700",
              busy && "opacity-40 cursor-not-allowed"
            )}
          >
            {isHost ? (
              micOn ? (
                <Mic size={16} />
              ) : (
                <MicOff size={16} />
              )
            ) : viewMode === "STAGE" ? (
              <VideoIcon size={16} />
            ) : (
              <Mic size={16} />
            )}
          </button>
          )}
        </span>

        {/* Σ Super Chat — center. Always visible UNLESS a drawer
            (chat + ticker, presale + predictions) is open — at
            which point Σ fades to opacity 0 + pointer-events-
            none so it doesn't peek through behind the drawer's
            translucent backdrop. Closing the drawer fades it
            back in. The 4 side buttons follow their own auto-
            hide logic and are independent of this gate.
            Inline flex child #3 so justify-between positions it
            naturally near center — 5 evenly-distributed items at
            this container width land at the bar's midpoint. */}
        {boltActive ? (
          <BoltButton bolt={bolt!} onBolt={onBolt!} buttonRef={boltRef} />
        ) : (
          <button
            type="button"
            onClick={onOpenSuperChat}
            aria-label="Send a Super Chat"
            title="Super Chat"
            className={cn(
              "rounded-2xl bg-transparent border-2 border-green-400 text-green-400 inline-flex items-center justify-center transition active:scale-95 hover:bg-green-400/10 shrink-0"
            )}
            style={{
              height: 52,
              width: 52,
              boxShadow:
                "0 0 12px rgba(74, 222, 128, 0.75), 0 0 26px rgba(74, 222, 128, 0.5)",
            }}
          >
            <span
              className="font-black leading-none select-none"
              style={{
                fontSize: 26,
                lineHeight: 1,
                fontFamily:
                  "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
                textShadow:
                  "0 0 6px rgba(74, 222, 128, 0.95), 0 0 14px rgba(74, 222, 128, 0.6)",
              }}
            >
              Σ
            </span>
          </button>
        )}

        {/* Plus — between Σ and Presale. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            controlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
        >
          {onPlusClick ? (
            <RoundIconButton
              label={plusLabel ?? "More"}
              onClick={onPlusClick}
              active={plusActive}
              icon={plusIcon ?? <Plus size={16} />}
              size="sm"
            />
          ) : (
          <PlusMenuButton
            onPickEmoji={onEmojiReact}
            onCreateClip={onOpenCreateClip}
            size="sm"
            showHandRaise={isHost}
            emojis={reactionEmojis}
            spamMode={spamMode}
            onCycleSpamMode={onCycleSpamMode}
            onHeart={onHeart}
            // Σ is the room's ONLY Super Chat launcher — the ⋯ menu, the chat
            // drawer and the composer carry no send route (they only DISPLAY
            // incoming ones). So the moment the bolt takes the centre slot,
            // Super Chat would have no way in at all. It moves here for
            // exactly that window; with no token linked the Σ is still on the
            // bar and this item stays hidden rather than duplicating it.
            onSuperChat={boltActive ? onOpenSuperChat : undefined}
          />
          )}
        </span>

        {/* Decks — rightmost. The right-drawer command deck (compact DEX +
            thesis markets) for hosts and audience alike. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            controlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
        >
          <RoundIconButton
            label={
              decksLabel ??
              (onOpenDecks ? "Open Decks" : PRESALES_SURFACED ? "Open presale & predictions" : "Open predictions")
            }
            onClick={onOpenDecks ?? onOpenPresale}
            icon={decksIcon ?? <BarChart3 size={16} />}
            size="sm"
          />
        </span>
      </div>
    </div>
  );
}

/* ── BoltButton — the centre button's Fast Buy face ───────────────────
 *
 * Two visual states inside ONE 52×52 box (the Σ's exact geometry, so the bar
 * never reflows when the room links or unlinks a token):
 *
 *   RESTING  transparent body, GREEN ring + glow, filled bolt glyph.
 *            Identical weight to the Σ it replaces. Tap = open the chart.
 *            No spend.
 *   ARMED    still transparent, still an outline button — the ring, glyph and
 *            glow turn YELLOW. Tap = submit the buy.
 *
 * The armed state deliberately stays SEE-THROUGH rather than inverting to a
 * solid fill: this button sits over live video, and a solid block punches a
 * hole in the picture the whole room is watching. Colour carries the state
 * change on its own — green→yellow is the universal "you are one step from
 * committing" signal, and it reads across a 520px frame without changing the
 * button's visual weight or its geometry.
 *
 * ⚠️ THE PRINTED SOL FIGURE IS GONE (founder 2026-08-13: "remove the SOL
 * amount that appears below the button"). It was a 9px label under the glyph
 * and it was this surface's only VISIBLE statement of what tap 2 spends, so
 * two things were deliberately kept rather than quietly dropped with it:
 *   · `amountLabel` still builds the aria-label / title — screen readers and
 *     the hover tooltip still say "the next tap spends 0.5 SOL on $X",
 *   · the bolt's own notice still announces "Buying 0.5 SOL of $X…" the
 *     moment tap 2 submits.
 * Nothing NEW was invented to compensate — no tooltip, no confirm sheet —
 * because none was asked for. With the label gone the glyph keeps its resting
 * 26px in both states: the box is otherwise empty, and a shrunken glyph
 * floating above dead space read as a rendering bug rather than a state. */
function BoltButton({
  bolt,
  onBolt,
  buttonRef,
}: {
  bolt: BoltState;
  onBolt: () => void;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const { ticker, armed, amountUsd, busy, mode = "buy", bet = null, diamond = null } = bolt;
  const selling = mode === "sell";
  // The dollar figure the next tap spends, in its shortest true form —
  // withheld ("an amount") only while the live rate can't state it.
  const amountLabel =
    amountUsd == null ? "—" : `$${String(Number(amountUsd.toFixed(2)))}`;
  // ⚠️ EVERY STRING IS DIRECTIONAL. The accessible name is this control's only
  // spoken statement of what tap 2 does (the printed figure was removed in
  // 2026-08-13), so a screen-reader user hearing "spends" before a SELL would
  // be told the opposite of the truth about their own money.
  const diamondPriceLabel =
    diamond == null
      ? ""
      : diamond.priceUsd == null
        ? "at its listed price"
        : `for $${String(Number(diamond.priceUsd.toFixed(2)))}`;
  const label = diamond
    ? busy
      ? `Buying ${diamond.label} — in progress`
      : armed
        ? `Confirm purchase — the next tap buys ${diamond.label} ${diamondPriceLabel}`
        : `Buy ${diamond.label} ${diamondPriceLabel} — the first tap arms`
    : bet
    ? busy
      ? `Placing ${amountLabel} on ${bet.side.toUpperCase()} — in progress`
      : armed
        ? `Confirm bet — the next tap stakes ${amountLabel} on ${bet.side.toUpperCase()} · ${bet.question}`
        : `Bet ${amountLabel} on ${bet.side.toUpperCase()} — the first tap arms · ${bet.question}`
    : busy
      ? selling
        ? `Selling ${amountLabel} of $${ticker} — in progress`
        : `Buying ${amountLabel} of $${ticker} — in progress`
      : armed
        ? selling
          ? `Confirm Fast Sell — the next tap sells about ${amountLabel} of $${ticker}`
          : `Confirm Fast Buy — the next tap spends ${amountLabel} on $${ticker}`
        : selling
          ? `Fast Sell $${ticker} — opens its chart`
          : `Fast Buy $${ticker} — opens its chart`;
  return (
    <button
      type="button"
      ref={buttonRef}
      onClick={onBolt}
      disabled={busy}
      aria-label={label}
      aria-pressed={armed}
      aria-busy={busy || undefined}
      title={label}
      data-testid="liveroom-bolt"
      data-armed={armed ? "true" : "false"}
      className={cn(
        "rounded-2xl border-2 bg-transparent inline-flex items-center justify-center transition active:scale-95 shrink-0",
        // ARMED = one tap from spending real money, and the colour says WHICH
        // WAY: yellow to buy, RED to sell (founder 2026-08-16). Idle stays
        // green in both modes — nothing is committed yet, so nothing warns.
        // A PREDICTION arm wears the OUTCOME's own color (founder
        // 2026-08-17: "the lightning bolt should match that color — blue for
        // Yes, orange for No"); token arms keep yellow-buy / red-sell.
        armed
          ? bet
            ? bet.side === "yes"
              ? "border-sky-400 text-sky-300 hover:bg-sky-400/10"
              : "border-orange-400 text-orange-300 hover:bg-orange-400/10"
            : selling
              ? "border-rose-500 text-rose-300 hover:bg-rose-500/10"
              : "border-yellow-400 text-yellow-300 hover:bg-yellow-400/10"
          : "border-green-400 text-green-400 hover:bg-green-400/10",
        busy && "opacity-60 cursor-not-allowed"
      )}
      style={{
        height: 52,
        width: 52,
        // Armed glows harder AND in the new colour — the two cues are
        // redundant on purpose, so the state survives a colourblind viewer
        // and a washed-out phone screen alike.
        boxShadow: armed
          ? bet
            ? bet.side === "yes"
              ? "0 0 18px rgba(56, 189, 248, 0.95), 0 0 40px rgba(56, 189, 248, 0.6)"
              : "0 0 18px rgba(251, 146, 60, 0.95), 0 0 40px rgba(251, 146, 60, 0.6)"
            : selling
              ? "0 0 18px rgba(244, 63, 94, 0.95), 0 0 40px rgba(244, 63, 94, 0.6)"
              : "0 0 18px rgba(250, 204, 21, 0.95), 0 0 40px rgba(250, 204, 21, 0.6)"
          : "0 0 12px rgba(74, 222, 128, 0.75), 0 0 26px rgba(74, 222, 128, 0.5)",
      }}
    >
      <Zap
        size={26}
        fill="currentColor"
        strokeWidth={2}
        style={{
          filter: armed
            ? bet
              ? bet.side === "yes"
                ? "drop-shadow(0 0 6px rgba(56, 189, 248, 0.95)) drop-shadow(0 0 14px rgba(56, 189, 248, 0.6))"
                : "drop-shadow(0 0 6px rgba(251, 146, 60, 0.95)) drop-shadow(0 0 14px rgba(251, 146, 60, 0.6))"
              : "drop-shadow(0 0 6px rgba(250, 204, 21, 0.95)) drop-shadow(0 0 14px rgba(250, 204, 21, 0.6))"
            : "drop-shadow(0 0 6px rgba(74, 222, 128, 0.95)) drop-shadow(0 0 14px rgba(74, 222, 128, 0.6))",
        }}
      />
    </button>
  );
}

/* ── RoundIconButton (MobileLiveLayout ~4158–4196) ────────────────── */

function RoundIconButton({
  label,
  disabled,
  active,
  onClick,
  icon,
  size = "md",
}: {
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void | Promise<void>;
  icon: React.ReactNode;
  /** "sm" → smaller h-9 w-9 used in the new ActionBar layout where
   *  the side buttons sit alongside the prominent center Σ. "md"
   *  (default) keeps the legacy h-11 w-11 sizing for any other
   *  callers. */
  size?: "sm" | "md";
}) {
  const dim = size === "sm" ? "h-9 w-9" : "h-11 w-11";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cn(
        "rounded-full inline-flex items-center justify-center transition border",
        dim,
        active
          ? BAR_ACTIVE
          : "bg-ink-800 text-ink-200 border-ink-600 hover:bg-ink-700",
        disabled && "opacity-40 cursor-not-allowed"
      )}
    >
      {icon}
    </button>
  );
}

/* ── PlusMenuButton (MobileLiveLayout ~3504–3760) ─────────────────── */

function PlusMenuButton({
  onPickEmoji,
  onCreateClip,
  size = "md",
  showHandRaise = true,
  emojis = ACTION_REACTION_EMOJIS,
  spamMode,
  onCycleSpamMode,
  onHeart,
  onSuperChat,
}: {
  onPickEmoji: (emoji: string) => void;
  onCreateClip?: (mode: ClipMode) => void;
  size?: "sm" | "md";
  /** When false, ✋ is filtered out of the emoji grid (listeners
   *  can't raise their hand from this picker). */
  showHandRaise?: boolean;
  /** Override the emoji set (e.g. the launchpad modal adds a ❤️). When
   *  omitted, the standard live-room reaction set is used. */
  emojis?: readonly string[];
  /** 3-state reaction mode (off gray / spam green / float blue). Owned by the
   *  parent so it can decide over-PFP pop vs. upward flutter. */
  spamMode: SpamMode;
  /** Cycle the mode: off → spam → float → off. */
  onCycleSpamMode: () => void;
  /** Send a heart — the parent bumps the room heart counter + diamond rewards
   *  (25 hearts = 1 diamond to sender + 1 to host). */
  onHeart: () => void;
  /** Opens the Super Chat composer. Supplied ONLY while the Fast Buy bolt has
   *  taken the centre Σ slot — otherwise Super Chat would lose its one and
   *  only launcher. Undefined → the item isn't rendered. */
  onSuperChat?: () => void;
}) {
  const [phase, setPhase] = useState<"closed" | "menu" | "emoji" | "clip">(
    "closed"
  );
  const visibleEmojis = showHandRaise
    ? emojis
    : emojis.filter((e) => e !== "✋");
  // Grid is 7 columns of h-10 (40px) cells with gap-1 (4px). Height is
  // derived from the row count so the spam + heart sidebar matches the grid
  // (default 14 → 2 rows → 84px).
  const emojiRows = Math.max(1, Math.ceil(visibleEmojis.length / 7));
  const GRID_HEIGHT_PX = emojiRows * 40 + (emojiRows - 1) * 4;
  const dim = size === "sm" ? "h-9 w-9" : "h-11 w-11";
  const close = () => setPhase("closed");
  return (
    // Deliberately NOT position:relative — the popover below anchors
    // `absolute` to the bar ROOT (the nearest positioned ancestor), which
    // spans the room's full width. Making this wrapper the containing block
    // would center the popover on the '+' button and push the emoji grid
    // past the room's right edge.
    <div>
      <button
        type="button"
        onClick={() => setPhase((p) => (p === "closed" ? "menu" : "closed"))}
        aria-label="More actions"
        title="More"
        aria-expanded={phase !== "closed"}
        className={cn(
          "rounded-full inline-flex items-center justify-center transition border",
          dim,
          // Open → the same green outline + glow its three siblings use, so
          // tapping Plus gives the same feedback as tapping Chat, Mic or
          // Decks. It had none at all before: the popover appeared and the
          // button that opened it stayed inert.
          phase !== "closed"
            ? BAR_ACTIVE
            : "bg-ink-800 border-ink-600 hover:bg-ink-700"
        )}
      >
        <Plus size={16} className="text-white" />
      </button>
      {phase !== "closed" && (
        <>
          {/* Backdrop — full-screen click target to dismiss. */}
          <div className="fixed inset-0 z-40" onClick={close} aria-hidden />
          {/* Popover — anchored 12px above the action bar, centered on the
              ROOM (absolute against the bar root, which spans inset-x-0 of
              the room frame). Was `fixed` + a viewport-bottom formula, which
              only lines up when the room fills the viewport: in the DOCK at
              dockScale=1 there is no scale transform to re-root fixed
              descendants, so the popover centered on the whole browser
              window, floating over the feed. Width adapts to phase (menu is
              narrow; emoji grid is wider). */}
          <div
            className="absolute left-1/2 -translate-x-1/2 z-50 rounded-2xl border border-white/10 bg-black/90 backdrop-blur-md shadow-2xl p-2"
            style={{
              width:
                phase === "emoji" ? "min(92vw, 360px)" : "min(70vw, 240px)",
              bottom: "calc(100% + 12px)",
            }}
            role="dialog"
            aria-label={
              phase === "menu"
                ? "More actions"
                : phase === "clip"
                  ? "Create clip"
                  : "Pick an emoji"
            }
          >
            {phase === "menu" && (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => setPhase("emoji")}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg hover:bg-white/10 active:scale-[0.99] transition text-[13px] font-bold text-white"
                >
                  <span className="text-lg leading-none" aria-hidden>
                    😂
                  </span>
                  <span>Emoji</span>
                </button>
                {onCreateClip && (
                  <>
                    <div
                      className="h-px bg-white/10 my-0.5"
                      role="separator"
                      aria-hidden
                    />
                    <button
                      type="button"
                      onClick={() => setPhase("clip")}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg hover:bg-white/10 active:scale-[0.99] transition text-[13px] font-bold text-white"
                    >
                      <Clapperboard size={15} className="text-red-400" />
                      <span>Create Clip</span>
                    </button>
                  </>
                )}
                {onSuperChat && (
                  <>
                    <div
                      className="h-px bg-white/10 my-0.5"
                      role="separator"
                      aria-hidden
                    />
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        onSuperChat();
                      }}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg hover:bg-white/10 active:scale-[0.99] transition text-[13px] font-bold text-white"
                    >
                      <span
                        className="text-[15px] font-black leading-none text-green-400"
                        aria-hidden
                      >
                        Σ
                      </span>
                      <span>Super Chat</span>
                    </button>
                  </>
                )}
              </div>
            )}
            {phase === "clip" && onCreateClip && (
              /* In-place page swap — the Video / Screen choice stays INSIDE
                 this same small popover (no second modal). */
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => setPhase("menu")}
                  className="w-full h-9 inline-flex items-center gap-2 px-1.5 rounded-lg hover:bg-white/10 transition text-[12px] font-bold text-white/70"
                >
                  <ChevronLeft size={15} className="shrink-0" />
                  <span>Create Clip</span>
                </button>
                <div
                  className="h-px bg-white/10 my-0.5"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onCreateClip("video");
                  }}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg hover:bg-white/10 active:scale-[0.99] transition text-[13px] font-bold text-white"
                >
                  <VideoIcon size={15} className="text-green-300" />
                  <span>Video Record</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onCreateClip("screen");
                  }}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg hover:bg-white/10 active:scale-[0.99] transition text-[13px] font-bold text-white"
                >
                  <Monitor size={15} className="text-green-300" />
                  <span>Screen Record</span>
                </button>
              </div>
            )}
            {phase === "emoji" && (
              <div className="flex items-stretch gap-2">
                {/* Emoji grid — `flex-1` lets it absorb the row's
                    remaining width after the sidebar's fixed
                    width is subtracted, so the grid doesn't
                    overflow regardless of popover width. 7 cols
                    × h-10 cells with gap-1. */}
                <div className="grid grid-cols-7 gap-1 justify-items-center flex-1">
                  {visibleEmojis.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        // Only "off" (gray) closes the picker; spam + float
                        // keep it open for rapid-fire. The reaction fires either
                        // way (the parent reads spamMode to decide the effect).
                        if (spamMode === "off") close();
                        onPickEmoji(emoji);
                      }}
                      className="h-10 w-full inline-flex items-center justify-center rounded-lg hover:bg-white/10 active:scale-95 transition text-2xl leading-none"
                      aria-label={`React with ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                {/* Right sidebar — the 3-state Spam button (gray → green →
                    blue, cycled on tap) with the new Heart directly below it.
                    Both stretch to the grid's height. */}
                <div
                  className="shrink-0 w-9 flex flex-col gap-1"
                  style={{ height: GRID_HEIGHT_PX }}
                >
                  <button
                    type="button"
                    onClick={onCycleSpamMode}
                    aria-pressed={spamMode !== "off"}
                    aria-label={SPAM_TITLE[spamMode]}
                    title={SPAM_TITLE[spamMode]}
                    className={cn(
                      "flex-1 w-full rounded-lg inline-flex flex-col items-center justify-center gap-0.5 transition select-none",
                      SPAM_STYLES[spamMode]
                    )}
                    style={
                      SPAM_GLOW[spamMode]
                        ? { boxShadow: SPAM_GLOW[spamMode] }
                        : undefined
                    }
                  >
                    <Pin size={11} />
                    <span className="text-[8px] font-extrabold uppercase tracking-widest leading-none">
                      {SPAM_LABEL[spamMode]}
                    </span>
                  </button>
                  {/* Heart — always increments the room heart counter +
                      diamond rewards, regardless of the spam mode. */}
                  <button
                    type="button"
                    onClick={onHeart}
                    aria-label="Send a heart"
                    title="Send a heart — every 25 hearts earns you and the host a diamond"
                    className="flex-1 w-full rounded-lg inline-flex items-center justify-center bg-pink-500/10 ring-1 ring-pink-400/25 hover:bg-pink-500/20 active:scale-95 transition"
                  >
                    <span className="text-2xl leading-none" aria-hidden>
                      ❤️
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
