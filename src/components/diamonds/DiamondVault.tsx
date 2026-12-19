"use client";

// DiamondVault — "The Vault": a premium, high-tech scanning chamber. Spend Green
// Diamonds to activate; a digital diamond sits in the chamber while a scan beam
// sweeps up + down and the HUD streams status lines ("ANALYZING MOLECULAR
// STRUCTURE…", "DETERMINING RARITY…"), then it dramatically reveals the result —
// Gold / Blue / Green Diamond, or Nothing.
//
// DESKTOP layout = THREE balanced bubbles side by side: a Rarity Table (left), the
// large, dominant scanning chamber + controls (center), and a Recent Reveals feed
// (right). All on the app's two-tone charcoal (ink) surfaces. MOBILE collapses to
// just the chamber bubble + odds line (the side bubbles are lg:-only).
//
// The draw and the SPEND are server-authoritative (POST /api/diamonds/vault/scan): the
// parent's balance change is optimistic display only, and the scan-in price is TIERED by
// the viewer's badge (500 gold check / 1,000 Δ-or-Matrix / 2,000 free), resolved server-side
// and handed in via `cost`. This component never derives or defaults a price.
// The reveal placeholder is the green Gem glyph (per-tier animated NFT videos drop in later).
// Honors prefers-reduced-motion (beam/flash/reveal animations no-op; flow still runs).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Coins, Gem, Info, PenSquare, PictureInPicture2, Plus, Quote, RotateCcw, ScanLine, Share2, X, type LucideIcon } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { DiamondProfileCard } from "./DiamondProfileCard";
import { DiamondActionsMenu, DiamondShareQuoteModal, diamondShareUrl, SHARE_MENU_ITEMS } from "./DiamondActionsMenu";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { formatCount } from "@/lib/streams/format";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cohortIdentity, demoCohortVerified } from "@/lib/diamonds/demoCohort";
import { TIERS, TIER_LIST, type DiamondTier } from "@/lib/diamonds/tiers";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  VAULT_PRIZES,
  SCAN_LINES,
  SCAN_HEAVY_LINES,
  VAULT_VERDICTS,
  SCAN_CHAR_MS,
  SCAN_LINE_GAP_MS,
  SCAN_HEAVY_GAP_MS,
  FADE_MS,
  BEAM_MS,
  type VaultOutcome,
} from "@/lib/diamonds/vault";

// idle → typing (lines type out, top-down) → linesOut (terminal fades away) → beam (green
// sweep). The outcome is decided by the SERVER (the scan endpoint), which also delivers the
// won cNFT — so after the beam we either reveal it (result) or, if the on-chain award is
// still in flight, wait (finalizing) before result; a failed scan goes to error.
type Phase = "idle" | "typing" | "linesOut" | "beam" | "finalizing" | "result" | "error";
type Reveal = { id: number; handle: string; tier: DiamondTier; ago: string; verified: boolean };

const GREEN = "74,222,128";
const MUTED = "100,116,139";

// Total supply targets per tier (display only — not enforced yet).
const SUPPLY: Record<DiamondTier, number> = { gold: 750, blue: 4000, green: 15000 };

// Gold founder check + Delta affiliate badge, shown together (matches the Market).
const VERIFIED_BADGES: UserBadge[] = [
  { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
  { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
];

// Demo "recent reveals" feed (other collectors) — follows the viewer's demo
// switch: with it off the feed starts honestly empty. The viewer's own wins
// prepend live in both modes.
//
// THE HANDLES ARE THE SHARED COHORT (lib/diamonds/demoCohort → mock-content
// PERSONAS), same as the Top-10 rail two panels away and the sellers on the
// Market grid. This feed used to run its own cast (@lumen / @nova / @apex /
// @titan …) who existed on no other surface in the app: the Vault claimed a
// gold reveal for someone the leaderboard had never heard of. `verified`
// mirrors whether that persona actually carries a badge, so the check here
// matches the badges on their posts.
//
// Frequency follows the published odds — mostly green, some blue, gold rare —
// so the feed can't contradict the Rarity Table sitting on the other side of
// the chamber.
//
// Built at call time, never at import: [] with the switch off.
const SEED_REVEAL_ROWS: Omit<Reveal, "verified">[] = [
  { id: 1, handle: "kirawave", tier: "blue", ago: "2m" },
  { id: 2, handle: "ronanmint", tier: "green", ago: "6m" },
  { id: 3, handle: "tobimakes", tier: "gold", ago: "11m" },
  { id: 4, handle: "miradev", tier: "blue", ago: "17m" },
  { id: 5, handle: "ashbuilds", tier: "green", ago: "23m" },
  { id: 6, handle: "echofm", tier: "green", ago: "31m" },
  { id: 7, handle: "junodelta", tier: "blue", ago: "38m" },
  { id: 8, handle: "ariascout", tier: "green", ago: "45m" },
  { id: 9, handle: "nightcap", tier: "green", ago: "52m" },
  { id: 10, handle: "shippingdaily", tier: "gold", ago: "1h" },
  { id: 11, handle: "leofounder", tier: "blue", ago: "1h" },
  { id: 12, handle: "inescode", tier: "green", ago: "2h" },
  { id: 13, handle: "zaramints", tier: "blue", ago: "2h" },
  { id: 14, handle: "jasperj", tier: "green", ago: "2h" },
  { id: 15, handle: "kyokineticx", tier: "green", ago: "3h" },
];
function seedReveals(demo: boolean): Reveal[] {
  if (!demo) return [];
  return SEED_REVEAL_ROWS.map((r) => ({
    ...r,
    // Derived, never hand-written: a cohort member is "verified" here exactly
    // when they carry a badge everywhere else in the app.
    verified: demoCohortVerified(r.handle, demo),
  }));
}

// "2m" / "1h" / "3d" — the seeded rows' grammar, for real settledAt stamps.
function agoLabel(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

// The Hold-Potential meter's target before the server outcome lands — a neutral
// "analysis in progress" reading, not any tier's real score. Once the scan resolves the
// meter retargets to the true VAULT_VERDICTS percentage.
const SCANNING_PCT = 50;

function rgbFor(phase: Phase, result: VaultOutcome | null): string {
  if (phase === "result" && result) {
    return result === "nothing" ? MUTED : TIERS[result].rgb;
  }
  return GREEN;
}

// The won tier's animated NFT video, shown in the Scan Chamber at the reveal. It tries
// the tier's .mp4 and falls back to the
// hollow placeholder diamond if it is not present yet — the chamber never breaks
// before the real assets land. Rendered inside the keyed reveal <span>, so it inherits the
// reveal animation + chamber scale and restarts from frame 0 on each new reveal (the span
// remounts per result). The box drop-shadow is dropped for the video branch (an opaque clip
// would get a square halo); the radial glow div behind carries the tier aura instead.
// Muted + playsInline + autoPlay + loop is the app's canonical recipe for reliable in-page
// autoplay (iOS Safari + Chrome).
function TierRevealVideo({ tier, gem = 96, width = "w-40" }: { tier: DiamondTier; gem?: number; width?: string }) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const base = TIERS[tier].video;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // If the clip is already decodable (e.g. cached) the 'canplay' event may have fired
    // before React attached onCanPlay, which would leave `ready` stuck false — seed it
    // from readyState so the placeholder always hands off to the video.
    if (v.readyState >= 3) setReady(true);
    // The autoPlay attribute's play() promise rejection (e.g. iOS Low Power Mode) never
    // reaches onError, so kick playback off imperatively too and treat a rejection as a
    // failure — a blocked autoplay then falls back to the placeholder instead of a paused
    // blank frame. (Mirrors streams/HoverPlayVideo.)
    v.play().catch(() => setFailed(true));
  }, []);

  if (failed || !base) {
    return <Gem size={gem} strokeWidth={1.25} fill="none" />;
  }
  return (
    // Keep the placeholder diamond painted until the video can render a frame, so the
    // reveal never flashes an empty box while the clip loads (or while a missing asset's
    // sources 404 their way to the onError fallback).
    <span className="relative inline-flex items-center justify-center">
      {!ready && (
        <span aria-hidden className="absolute inset-0 grid place-items-center">
          <Gem size={gem} strokeWidth={1.25} fill="none" />
        </span>
      )}
      <video
        ref={ref}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden
        onCanPlay={() => setReady(true)}
        onError={() => setFailed(true)}
        // The reveal clips are square with the gem centred + normalized to one size across
        // tiers; object-contain keeps any other aspect un-cropped. The radial mask feathers
        // the clip's black margins so they melt into the dark chamber rather than read as a box.
        style={{
          aspectRatio: "1 / 1",
          WebkitMaskImage: "radial-gradient(circle at 50% 50%, #000 74%, transparent 100%)",
          maskImage: "radial-gradient(circle at 50% 50%, #000 74%, transparent 100%)",
        }}
        className={`block ${width} object-contain transition-opacity duration-300 ${ready ? "opacity-100" : "opacity-0"}`}
      >
        {/* .mp4 only: no .webm ships in public/diamonds/vault, and the
            fallback <source> 404'd on every Diamonds load. */}
        <source src={`${base}.mp4`} type="video/mp4" />
      </video>
    </span>
  );
}

// Total time to type every scan line (chars + per-line gaps). Constant — depends
// only on SCAN_LINES, so compute once.
const TYPE_TOTAL_MS = SCAN_LINES.reduce(
  (t, line, i) => t + line.length * SCAN_CHAR_MS + (SCAN_HEAVY_LINES.has(i) ? SCAN_HEAVY_GAP_MS : SCAN_LINE_GAP_MS),
  0
);

// Where the single typing cursor is at a given elapsed time: the current line and
// how many of its characters are revealed (driven by elapsed ms, so it stays
// time-accurate even when background-tab timers throttle).
function typingPosition(elapsed: number): { line: number; chars: number; done: boolean } {
  let rem = elapsed;
  for (let i = 0; i < SCAN_LINES.length; i++) {
    const typeT = SCAN_LINES[i].length * SCAN_CHAR_MS;
    if (rem < typeT) return { line: i, chars: Math.floor(rem / SCAN_CHAR_MS), done: false };
    rem -= typeT;
    const gap = SCAN_HEAVY_LINES.has(i) ? SCAN_HEAVY_GAP_MS : SCAN_LINE_GAP_MS;
    if (rem < gap) return { line: i, chars: SCAN_LINES[i].length, done: false }; // line full, in the gap
    rem -= gap;
  }
  return { line: SCAN_LINES.length, chars: 0, done: true };
}

// ── The scan clock ──────────────────────────────────────────────────────────
// ONE timer drives every time-derived part of the scan (the typing console AND the
// Hold-Potential meter) instead of one 30ms interval per component. Subscribers get
// the raw `performance.now()` and keep their OWN start time, so they stay
// independent — the only thing they share is the wakeup.
//
// The rule for subscribers: map the clock to the value you actually RENDER and only
// commit state when THAT changes. The console renders a character position and the
// meter renders an integer percent; both change far more slowly than any tick rate,
// so React work tracks what is visibly different rather than the timer's frequency.
//
// A plain timer, not rAF, on purpose: a background tab suspends rAF outright, and the
// scan's completion (onTypingDone → the fade → the beam → the reveal) hangs off this
// clock. A throttled timer still lands; a suspended frame callback does not.
// Deliberately the same 30ms cadence the scan has always ticked at, so the typing is
// SAMPLED exactly as it is today (same characters land on the same frames). The saving
// is not a slower clock — it is one timer instead of two, plus the commit gating below.
const SCAN_TICK_MS = 30;
const scanClockSubs = new Set<(now: number) => void>();
let scanClockTimer: ReturnType<typeof setInterval> | null = null;

function subscribeScanClock(fn: (now: number) => void): () => void {
  scanClockSubs.add(fn);
  if (!scanClockTimer) {
    scanClockTimer = setInterval(() => {
      const now = performance.now();
      // Snapshot: a subscriber may unsubscribe from inside its own tick (on completion).
      for (const sub of Array.from(scanClockSubs)) sub(now);
    }, SCAN_TICK_MS);
  }
  return () => {
    scanClockSubs.delete(fn);
    if (!scanClockSubs.size && scanClockTimer) {
      clearInterval(scanClockTimer);
      scanClockTimer = null;
    }
  };
}

function rarityPct(o: VaultOutcome): string {
  const p = VAULT_PRIZES.find((x) => x.key === o);
  return p ? `${(p.prob * 100).toFixed(0)}%` : "";
}

const RAIL_TICKS = Array.from({ length: 11 }, (_, i) => i);

// App-standard "hyper" hover (lift/scale) — matched from LeftSidebar / ReplayCard /
// ToolsButton. Cards lift gently; small controls + rows lift + press-scale.
const CARD_HOVER = "transition-transform duration-200 ease-out will-change-transform hover:-translate-y-0.5";
const ROW_HOVER = "transition-all duration-150 ease-out will-change-transform hover:-translate-y-1 active:translate-y-0 active:scale-[0.98]";
const BTN_HOVER = "transition-all duration-150 ease-out will-change-transform enabled:hover:-translate-y-px enabled:active:scale-[0.97]";

// Result-screen action buttons — match the header "+ List" button (ink-800 pill,
// white/5 ring, gentle lift) so they read as one consistent family.
const RESULT_BTN =
  "inline-flex h-11 items-center gap-1.5 rounded-2xl bg-ink-800 px-4 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const RESULT_ICON_BTN =
  "inline-flex h-11 w-11 items-center justify-center rounded-full bg-ink-800 text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
// Compact (in-panel) twins of the two result-action button styles — identical
// tokens, one size down so the same four actions fit a ~518px drawer row.
const RESULT_BTN_SM =
  "inline-flex h-9 items-center gap-1.5 rounded-xl bg-ink-800 px-3 text-[12px] font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const RESULT_ICON_BTN_SM =
  "inline-flex h-9 w-9 items-center justify-center rounded-full bg-ink-800 text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
// One size below the SM twins, for the `tight` and `mini` densities below. Same
// tokens again — a drawer that is running out of room should look like the same
// button family shrunk, never like a different control.
const RESULT_BTN_XS =
  "inline-flex h-8 min-w-0 items-center gap-1 rounded-lg bg-ink-800 px-2.5 text-[11px] font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const RESULT_ICON_BTN_XS =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-800 text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

/* ── COMPACT DENSITY ────────────────────────────────────────────────────────
   WHY THIS EXISTS. The compact chamber cannot grow. Its height is handed down by
   the host panel (the Live Room DEX drawer's DeckVaultPanel, a `flex-1 min-h-0`
   column), so the same component is handed a ~342px box on a tall window and a
   ~222px box on an ordinary 900px-tall laptop. The footer — the ONLY interactive
   part of the chamber (redo / List / Share / Post, or the activate CTA) — wants
   93.5px mid-scan (81.5 at rest), the HUD bar wants 30.5px, and the scan stage used
   to refuse to go below `min-h-[150px]`. 30.5 + 150 + 93.5 = 274px of demand
   against a 220px box, and because the stage would not yield, the whole 54px
   overflow landed on the shrink-0 footer, which the chamber's own `overflow-hidden`
   then cut off. The founder's laptop showed a Vault with no buttons at all.

   Two independent fixes are needed and both live here:
     · VERTICAL — the stage gets `min-h-0` so the flex algorithm can take space
       back from it, and the HUD gets `min-h-0` so it can yield after the stage
       (and, past VAULT_HUD_MIN_H, `hidden` so it stops yielding a sliver).
       The footer keeps `shrink-0` and is therefore last in line, always.
     · HORIZONTAL — the four result pills measure ~274px plus gaps, which stops
       fitting on one line at about a 300px-wide chamber. Below that they either
       wrap (now harmless, because the stage absorbs the extra line) or, at the
       narrowest tier, collapse to icon-only circles.

   …and a third, which the first two do not cover: the footer must not CHANGE SIZE
   between phases. A footer that is 45px at rest and 49px mid-scan turns any
   chamber inside that 4px band into an intermittent clip — fine when you look at
   it, broken while it works. `floatBar` takes the mini progress bar out of flow so
   the mini footer measures 45px in every phase; see the token and the footer.

   THE TWO AXES STAY SEPARATE, and that separation is load-bearing. Dropping a
   button's LABEL buys width, never height: the labelled pill and the icon circle
   are both `h-8`, so a short-but-wide chamber that hid its labels would pay the
   full legibility cost for exactly 0px of vertical relief. So the TIER below
   (padding, status line, stacking, control size — the things that actually buy
   height) is chosen from height OR width, while `iconOnly` — the labels, the HUD's
   "STATUS: " prefix and the abbreviated CTA copy — is chosen from WIDTH ALONE.
   `iconOnly` therefore implies `mini` (width < 280 forces that tier) but `mini`
   does NOT imply `iconOnly`: a 494 × 164 drawer runs mini spacing with all four
   labels intact, which is what it has the room for.

   The tiers are read off the CHAMBER'S OWN border box, never the viewport: the
   drawer is a fixed-width panel inside a resizable host, so one 1440px screen can
   hand this component a 296px box or a 518px box. A media query cannot tell those
   apart; a ResizeObserver on the chamber can.

   THE ARITHMETIC. Every number below is MEASURED in the live drawer (Chrome, at
   the drawer's real 494px chamber width), not derived on paper, and it is measured
   in the TALLEST PHASE — which is SCANNING / FINALIZING, not result. An earlier
   version of this table was taken from the result screen alone and therefore
   under-counted every tier: the scan adds the progress bar plus the stack gap, and
   the two branches render an identical three-node stack, so "scanning" and
   "finalizing" are the same height.

     footer, by phase (idle = error = result; scanning = finalizing):
       tier    at rest   scanning   delta
       roomy      81.5       93.5    +12  (gap-2 8px + h-1 bar 4px)
       tight        66         76    +10  (gap-1.5 6px + h-1 bar 4px)
       mini         45         45     +0  ← `floatBar`: the bar left the flow

     chrome = HUD + footer, worst case (chamber content box = border box − 2px of
     border; the stage gets whatever chrome leaves):

       tier   HUD    footer(max)  chrome   worst box in tier      stage left
       roomy  30.5          93.5   124.0   260 × 340 (smallest)   134.0  ✓
       tight  26.5          76.0   102.5   190 × 280 (smallest)    85.5  ✓
       mini   22.5          45.0    67.5   189 × 280 (TOP of it)  119.5  ✓
       mini    hidden       45.0    45.0    47 × 280 (hard floor)    0.0  ✓

     Read the mini rows as a pair. Unlike the other two, mini has no lower bound of
     its own — it runs all the way down to the hard floor — so its worst case is
     split: the third row is the TOP of the tier (189, the last height before tight
     takes over) and the fourth is the bottom, where the HUD has gone and only the
     footer is left. Everything between them is covered by both.

   footer = 1px border + padding + status line + row margin + a 36/32/32px row
            (+ the in-flow bar and its stack gap while scanning, except at mini);
   HUD    = 1px border + padding + a ~13.5px 9px-mono line, and BELOW
            VAULT_HUD_MIN_H (70px of chamber) it is `hidden` outright, which is the
            last row above.

   Those footer numbers do NOT move with `iconOnly`: at `tight` and `mini` the
   labelled pill and the icon circle are the same `h-8`, so the row is 32px either
   way. The whole 66 → 45 saving is `pad` (13 → 9), `hideStatus` (15 → 0) and `row`
   (mt-1.5 → mt-1). That is the proof that labels belong on the width axis.

   THE HARD FLOOR: the footer never shrinks, so the smallest chamber that can show
   it whole is 45 + 2 = 47px (HUD hidden, stage 0) — and, because of `floatBar`,
   that is now true in EVERY phase rather than only at rest. 47px is about a fifth
   of the box the founder's laptop was clipping at. It is enforced, not merely
   hoped for: `min-h-[47px]` on the chamber and `min-h-[91px]` on the compact
   wrapper (47 + the 8px gap + the 36px odds strip), with DeckVaultPanel scrolling
   below that — see the chamberBubble comment.

   `roomy` reproduces today's compact spacing, type scale and control sizes exactly,
   so anything at or above 260 × 340 LOOKS exactly as it shipped. It is not
   byte-for-byte the old markup, and the difference is deliberate: the compact tree
   also carries `min-h-0` on the HUD, `min-h-0` (replacing `min-h-[150px]`) on the
   stage, `min-h-[47px]` on the chamber and `max-w-full min-w-0` on the CTA. All
   four are inert at roomy sizes — they are the guards that let the SMALL tiers
   exist, and roomy carries them only so the three tiers stay one code path. */
type VaultDensity = "roomy" | "tight" | "mini";

type VaultDensityTokens = {
  /** HUD top-bar box. `min-h-0` is the load-bearing token: a flex item defaults to
   *  `min-height:auto`, which pins the bar at its content height and pushes the
   *  overflow down onto the footer instead of absorbing it. */
  hud: string;
  /** Scan-beam sweep length. It was tuned for a 150px stage; a stage that has
   *  surrendered half its height should not sweep twice its own length. */
  beam: string;
  /** Footer box padding. */
  pad: string;
  /** Footer status-line type scale. */
  status: string;
  /** `mini` drops the status LINE from the visual footer (it stays in the DOM as
   *  sr-only). It is the only thing down there nobody can click, so it is the
   *  right thing to spend before the actions start losing their labels. */
  hideStatus: boolean;
  /** Gap inside the scanning / finalizing "label + progress bar" stack. */
  stack: string;
  /** `mini` takes the scan progress bar OUT OF FLOW: instead of an in-flow `h-1`
   *  bar under the status line it becomes a hairline pinned along the footer's own
   *  top border. That is what makes the mini footer measure the SAME in every
   *  phase — see the `progressTrack` helper and the footer comment below. */
  floatBar: boolean;
  /** Controls row: top margin + gap between the pills. */
  row: string;
  /** The labelled action pill for this tier (icon + word). */
  btn: string;
  /** The circular icon-only action for this tier. Always used for redo (which has
   *  never had a label) and, once the chamber is too NARROW for words, for every
   *  action. Note it is the same height as `btn` at every tier — swapping to it is
   *  a width decision, never a height one. */
  iconBtn: string;
  /** The idle activate CTA box (the widest thing in the footer). */
  cta: string;
  /** lucide sizes for the LABELLED pills. The `roomy` row is exactly what ships. */
  ico: { list: number; share: number; post: number; err: number; cta: number };
  /** lucide size inside a circular action, which has no label to sit beside and can
   *  therefore carry a slightly larger glyph. */
  icoCircle: number;
};

const VAULT_DENSITY: Record<VaultDensity, VaultDensityTokens> = {
  roomy: {
    // `min-h-0` is inert here (roomy always has slack) but keeps the three tiers
    // reading as one family; no `overflow-hidden`, which would clip the status
    // dot's glow and change a look this tier is required to reproduce exactly.
    hud: "min-h-0 px-3 py-2 text-[9px]",
    beam: "[--vault-beam-travel:200px]",
    pad: "px-3 py-2.5",
    status: "text-[11px]",
    hideStatus: false,
    stack: "gap-2",
    floatBar: false,
    row: "mt-2 gap-2",
    btn: RESULT_BTN_SM,
    iconBtn: RESULT_ICON_BTN_SM,
    cta: "h-9 px-4 text-[12px]",
    ico: { list: 14, share: 13, post: 13, err: 14, cta: 13 },
    icoCircle: 15,
  },
  tight: {
    hud: "min-h-0 overflow-hidden px-2.5 py-1.5 text-[9px]",
    beam: "[--vault-beam-travel:150px]",
    pad: "px-2.5 py-1.5",
    status: "text-[10px]",
    hideStatus: false,
    stack: "gap-1.5",
    floatBar: false,
    row: "mt-1.5 gap-1.5",
    btn: RESULT_BTN_XS,
    iconBtn: RESULT_ICON_BTN_XS,
    cta: "h-8 px-3 text-[11px]",
    ico: { list: 13, share: 12, post: 12, err: 13, cta: 12 },
    icoCircle: 14,
  },
  mini: {
    hud: "min-h-0 overflow-hidden px-2 py-1 text-[9px]",
    beam: "[--vault-beam-travel:110px]",
    pad: "px-2 py-1",
    status: "text-[10px]",
    hideStatus: true,
    stack: "gap-1",
    // THE PHASE-INVARIANCE TOKEN. At this tier the status line is already sr-only,
    // so the in-flow `h-1` progress bar was the entire difference between a 45px
    // idle/result footer and a 49px scanning/finalizing one — and that 4px was
    // enough to push the footer 2.6px past a 56.4px chamber. Out of flow it costs
    // nothing and the footer stops changing size when a scan starts.
    floatBar: true,
    row: "mt-1 gap-1",
    // Same pill class as `tight`: this tier is reached by a SHORT chamber as often
    // as by a narrow one, and a short-but-wide chamber keeps its labels. The circle
    // swap is `iconOnly`'s job (width only), not the tier's.
    btn: RESULT_BTN_XS,
    iconBtn: RESULT_ICON_BTN_XS,
    cta: "h-8 px-2.5 text-[10px]",
    ico: { list: 13, share: 12, post: 12, err: 13, cta: 12 },
    icoCircle: 15,
  },
};

/** What the chamber measurement decides. Two fields because there are two axes and
 *  they are NOT the same question — see the WHY block above. */
type VaultMetrics = {
  /** Spacing + control SIZE. Height OR width: height because the host starves it,
   *  width because a chamber that cannot fit the row on one line needs the smaller
   *  pill before it needs anything else. */
  tier: VaultDensity;
  /** Labels off (actions become circles, the HUD drops its "STATUS: " prefix, the
   *  CTA abbreviates). WIDTH ONLY — a label costs horizontal room and nothing else,
   *  so height must never be allowed to spend one. */
  iconOnly: boolean;
  /** The HUD bar is `display:none`, not merely squeezed. HEIGHT ONLY — see
   *  VAULT_HUD_MIN_H: below that the flex algorithm has already drained the stage
   *  to zero and is eating into the HUD itself, so it can only render as a clipped
   *  sliver of a 9px mono line. A sliver is noise, not information. */
  hudHidden: boolean;
};

// Thresholds, in chamber BORDER-box px. (Heights quoted against the TALLEST phase,
// scanning/finalizing — see the table above.)
//   tier.mini   height < 190 — a 76px footer + 26.5px HUD stops leaving a usable
//                              stage (188 − 102.5 = 85.5 and falling)
//            OR width  < 280 — the labelled `tight` row (219.3px + 18px of gaps =
//                              237.3) stops clearing the content box
//   tier.tight  height < 260 — the 124px roomy chrome stops leaving a usable stage
//            OR width  < 340 — the roomy row (274.5px + gaps) stops fitting one line
//   iconOnly    width  < 280 — the same point the labelled row runs out of width,
//                              and the ONLY thing that drops labels. Because the
//                              tier already goes mini at that width, `iconOnly`
//                              always implies `mini`; the converse is deliberately
//                              false (short-but-wide keeps its words).
const VAULT_ICON_ONLY_MAX_W = 280;

/* The chamber height below which the HUD bar is hidden outright.
   MEASURED ARITHMETIC, not a round number. Inside the chamber only three things
   have height, and by the time we are this small two of them are already fixed:
     · the chamber's own border        2px  (1px top + 1px bottom)
     · the footer (mini, shrink-0)    45px  — and, since `floatBar`, 45px in EVERY
                                             phase, so this threshold is phase-proof
     · the stage (`flex-1 min-h-0`)    0px  — it is the only grower, so it is
                                             already fully drained at these sizes
   which leaves the HUD exactly `height − 47` px. Its own natural height at mini
   MEASURES 22.5px (1px border-b + `py-1` 8px + a ~13.5px 9px-mono line), so:

       47 + 22.5 = 69.5  →  70   (the next whole pixel; rounding UP is the safe
                                  direction — it hides half a pixel early rather
                                  than showing a bar half a pixel short)

   Verified both sides: at a 70px chamber the HUD measures its full 22.5 and the
   stage keeps 0.5; at 68 the HUD is `display:none` and the stage gets all 21.
   Below the threshold the bar is not "smaller", it is CROPPED —
   at the founder's measured 56.4px chamber it came out 9.4px tall (= 56.4 − 47) with
   its own text sliced through the middle. Nothing is lost by hiding it: it carries
   only "SCAN CHAMBER" and "STATUS: <phase>", and the phase is also in the footer's
   status line (sr-only at mini, so still in the a11y tree in every phase, idle
   included) and in the role="status" live region above the footer.
   Height-only, deliberately: a NARROW chamber can still show a legible HUD. */
const VAULT_HUD_MIN_H = 70;

function vaultDensityFor(width: number, height: number): VaultDensity {
  if (height < 190 || width < VAULT_ICON_ONLY_MAX_W) return "mini";
  if (height < 260 || width < 340) return "tight";
  return "roomy";
}

function vaultMetricsFor(width: number, height: number): VaultMetrics {
  return {
    tier: vaultDensityFor(width, height),
    iconOnly: width < VAULT_ICON_ONLY_MAX_W,
    // Implies `mini` for free (70 < 190), which is why the mini token set is the
    // only one that ever has to cope with a missing HUD.
    hudHidden: height < VAULT_HUD_MIN_H,
  };
}

/** Measures the compact chamber and picks its density tier + label mode.
 *
 *  A CALLBACK REF, NOT A LAYOUT EFFECT — and that is load-bearing, not taste. The
 *  first cut of this hook parked a `useRef` on the chamber and wired the observer
 *  up in a `useLayoutEffect`; measured live in the DEX drawer, the effect ran with
 *  `chamberRef.current` still null, hit its own guard, returned no cleanup, and the
 *  tier stayed frozen at "roomy" while the chamber sat at 222px. A callback ref
 *  cannot lose that race by construction: React hands it the element at the exact
 *  moment the node attaches (and null the moment it detaches), so the observer is
 *  wired to whatever chamber is actually in the document. It also survives the
 *  chamber being remounted — the drawer swapping panels, a Fast Refresh remount —
 *  without any dependency bookkeeping.
 *
 *  Still measured BEFORE PAINT: ref callbacks run in the commit phase, alongside
 *  layout effects and ahead of the browser's paint, so a narrow drawer never
 *  flashes the roomy layout on its way to mini.
 *
 *  The callback identity is stabilised with `useCallback` — an inline ref would be
 *  a new function every render, so React would detach/reattach (and rebuild the
 *  observer) on every single state change, including the ones this hook causes.
 *
 *  SSR + hydration: the tier starts at "roomy" — today's look — on the server AND on
 *  the client's first render, so the markup (`data-vault-density` included) matches
 *  on hydrate. Ref callbacks never run during renderToString, so there is nothing
 *  to warn about and nothing to mismatch.
 *
 *  NO FEEDBACK LOOP. We observe the CHAMBER, whose width and height are both imposed
 *  by its parent (a `flex-1 min-h-0` column in DeckVaultPanel / a stretched grid cell
 *  on /diamonds). Everything a density change touches — HUD padding, stage
 *  min-height, footer padding, pill sizes — lives INSIDE that box and is absorbed by
 *  the stage's `flex-1 min-h-0`. Re-styling the footer therefore cannot resize the
 *  observed element, so the observer cannot re-trigger itself and "ResizeObserver
 *  loop completed with undelivered notifications" cannot occur. The `prev === next`
 *  guard covers the other half of it: dragging the drawer within one tier commits no
 *  state at all. */
function useVaultDensity(enabled: boolean) {
  const [metrics, setMetrics] = useState<VaultMetrics>({ tier: "roomy", iconOnly: false, hudHidden: false });
  const observerRef = useRef<ResizeObserver | null>(null);

  const chamberRef = useCallback(
    (el: HTMLDivElement | null) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      // Non-compact hosts opt out entirely: no observer, no measurement, no state
      // churn — /diamonds must render exactly as it did before this existed. (The
      // ref is still attached there; attaching a ref changes no rendered markup.)
      if (!el || !enabled || typeof ResizeObserver === "undefined") return;

      const apply = (width: number, height: number) => {
        // A 0×0 box means the drawer is closed / display:none. Committing that would
        // slam the tier to "mini" and make the next open visibly pop back up, so we
        // keep the last real reading instead.
        if (width <= 0 || height <= 0) return;
        const next = vaultMetricsFor(width, height);
        // Field-wise compare, not identity: `vaultMetricsFor` allocates a fresh
        // object every measurement, so an identity check would commit on every
        // observer callback and re-render the chamber for nothing.
        setMetrics((prev) =>
          prev.tier === next.tier && prev.iconOnly === next.iconOnly && prev.hudHidden === next.hudHidden ? prev : next
        );
      };

      const first = el.getBoundingClientRect();
      apply(first.width, first.height);

      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        // borderBoxSize is the same box the thresholds were measured against;
        // contentRect would read 2px short of it (the chamber's own border). Older
        // Safari only ships contentRect, hence the rect fallback.
        const box = entry.borderBoxSize?.[0];
        if (box) apply(box.inlineSize, box.blockSize);
        else {
          const r = entry.target.getBoundingClientRect();
          apply(r.width, r.height);
        }
      });
      ro.observe(el);
      observerRef.current = ro;
    },
    [enabled]
  );

  // Belt and braces: React already calls the ref with null on unmount, which
  // disconnects above. This only matters if a future React drops that call in
  // favour of ref cleanup functions — an observer outliving its element is exactly
  // the kind of leak nobody notices.
  useEffect(() => () => observerRef.current?.disconnect(), []);

  return { chamberRef, density: metrics.tier, narrowActions: metrics.iconOnly, hudHidden: metrics.hudHidden };
}

const BUBBLE = `rounded-2xl border border-green-400/15 bg-gradient-to-b from-ink-800/70 to-ink-900 p-4 ${CARD_HOVER}`;

// The three-dot DiamondActionsMenu + its item lists (REVEAL_MENU_ITEMS = Post /
// Send via DM; SHARE_MENU_ITEMS = Post / Quote Post / React / Send via DM) live in
// ./DiamondActionsMenu, shared with the Marketplace listing cards.

export function DiamondVault({
  balance,
  cost,
  costTierLabel,
  onScan,
  onResult,
  onSell,
  compact = false,
  balanceKnown = true,
}: {
  balance: number;
  /** Green Diamonds THIS viewer pays for one scan. The scan-in price is TIERED by badge
   *  (500 gold check / 1,000 Δ-or-Matrix / 2,000 free) and is resolved SERVER-SIDE — this
   *  component only renders what it is handed and never derives or defaults a price, so it
   *  cannot quote a discount the scan endpoint would refuse. */
  cost: number;
  /** Which tier that price came from ("Gold check rate" / "Δ / Matrix rate" / "Standard
   *  rate"), shown beside it so the number is explained rather than arbitrary. */
  costTierLabel?: string;
  /** Run a real scan: POST the endpoint with the `nonce`, resolve to the server's
   *  authoritative outcome (+ the delivered cNFT asset id on a win). Rejects on failure. */
  onScan: (nonce: string) => Promise<{ outcome: VaultOutcome; assetId: string | null }>;
  onResult: (outcome: VaultOutcome) => void;
  /** Open the List modal pre-selected to the just-won tier. */
  onSell: (tier: DiamondTier) => void;
  /** COMPACT (in-panel) rendering — the SAME chamber, scan flow, reveal, error panel
   *  and result actions, sized for a narrow host like the Live Room's DEX drawer
   *  (~518×332). It drops only the two desktop side bubbles (Rarity Table / Recent
   *  Reveals) and neutralises every `lg:` upscale, which is viewport- not
   *  container-based and would otherwise fire at full size inside a 518px panel.
   *  Default false → /diamonds renders exactly as before. */
  compact?: boolean;
  /** False when the host surface could not read the viewer's Green balance at all
   *  (e.g. a signed-out preview where /api/me answers 401). The activate button then
   *  stays enabled and does NOT claim "Insufficient Green Diamonds" — a balance we
   *  don't know must not be rendered as a balance of zero. The scan is still fully
   *  server-authoritative: an unaffordable/unauthorised attempt comes back as the
   *  endpoint's own rejection and lands in this component's real error panel. */
  balanceKnown?: boolean;
}) {
  // Compact drops the `lg:`/`xl:` responsive upscales (viewport-based, so they would
  // otherwise all fire inside a narrow panel on a wide screen).
  const wide = (cls: string) => (compact ? "" : cls);
  // Compact only: measure the chamber and pick a density (see VAULT_DENSITY above).
  // Inert when compact is false — no observer is created and `density` never leaves
  // "roomy", which is exactly today's token set, so /diamonds is untouched.
  const { chamberRef, density, narrowActions, hudHidden } = useVaultDensity(compact);
  const den = VAULT_DENSITY[compact ? density : "roomy"];
  // WIDTH-driven, deliberately independent of the tier: hiding a label buys
  // horizontal room and exactly 0px of height (the labelled pill and the circle are
  // both `h-8`), so a short-but-wide chamber must keep its words.
  const iconOnly = compact && narrowActions;
  // The class every result action wears. Circles only once the words are gone.
  const actionBtn = iconOnly ? den.iconBtn : den.btn;
  // A bare circle has no label beside it, so it carries the larger glyph.
  const actionIco = (labelled: number) => (iconOnly ? den.icoCircle : labelled);
  // Without a visible label each action has to carry its own — the same
  // aria-label + title pattern the redo button has always used. Spreads to nothing
  // whenever the labels are on screen, and in non-compact.
  const iconOnlyLabel = (label: string): { "aria-label"?: string; title?: string } =>
    iconOnly ? { "aria-label": label, title: label } : {};
  // The footer's mono status line. Identical output to before at every tier except
  // `mini`, where it goes sr-only: the words are already announced by the
  // role="status" live region above, so nothing is lost but the pixels.
  const statusLine = (extra: string) =>
    compact ? `${den.hideStatus ? "sr-only " : ""}${den.status} ${extra}` : `text-[11px] ${extra}`;
  // The HUD is GONE (display:none), not squeezed, below VAULT_HUD_MIN_H — a
  // height-only call, and compact-only (`hudHidden` never leaves false otherwise).
  const hideHud = compact && hudHidden;
  // The scan progress bar's TRACK. Roomy / tight keep the in-flow `h-1` bar under
  // the status line, exactly as it ships. At `mini` it goes ABSOLUTE — a 2px
  // hairline pinned across the top of the footer's own padding box (the footer is
  // `relative`), so it occupies no flow height and the footer measures the same
  // 45px in EVERY phase: idle, typing, linesOut, beam, finalizing, error, result.
  // The BAR ITSELF is untouched by this — same element, same `sigma-vault-progress`
  // / `sigma-bond-shimmer` animation, same `scanTotalMs` — so it animates
  // identically; only its container leaves the flex column.
  const floatBar = compact && den.floatBar;
  const progressTrack = (bar: ReactNode) => (
    <div
      className={
        floatBar
          ? "pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-green-400/10"
          : "h-1 w-full overflow-hidden rounded-full bg-green-400/10"
      }
    >
      {bar}
    </div>
  );
  // The CTA's non-idle copy. These are bare text nodes in the markup, and the CTA
  // is `min-w-0` in compact, so below ~137px they WRAPPED (two lines inside an h-8
  // button) where the idle label — which has always had this wrapper — ellipsises.
  // Compact-only so /diamonds keeps the exact text node it renders today.
  const ctaLabel = (text: string) => (compact ? <span className="min-w-0 truncate">{text}</span> : text);
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<VaultOutcome | null>(null);
  // The viewer's demo switch: the seeded reveals, the fixture floor chart and
  // its range toggle follow it (a flip reloads the page, so the initial seed
  // below never goes stale).
  const demo = useDemoMode();
  const [reveals, setReveals] = useState<Reveal[]>(() => seedReveals(demo));
  // Real reveals (switch off): every collector's DELIVERED wins from the scan ledger
  // (GET /api/diamonds/vault/reveals). Merged UNDER any of the viewer's own wins this
  // session ("you" rows), so a fresh win never gets pushed out by the load landing late.
  useEffect(() => {
    if (demo) return;
    const ac = new AbortController();
    fetch("/api/diamonds/vault/reveals", { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { reveals?: { id: string; handle: string; tier: string; settledAt: string }[] } | null) => {
        const rows = (d?.reveals ?? []).filter(
          (r): r is { id: string; handle: string; tier: DiamondTier; settledAt: string } =>
            r.tier === "gold" || r.tier === "blue" || r.tier === "green"
        );
        if (rows.length === 0) return;
        setReveals((prev) =>
          [
            ...prev.filter((p) => p.handle === "you"),
            ...rows.map((r, i) => ({
              // Negative ids never collide with the session counter (starts at 100).
              id: -(i + 1),
              handle: r.handle,
              tier: r.tier,
              ago: agoLabel(r.settledAt),
              verified: false,
            })),
          ].slice(0, 13)
        );
      })
      .catch(() => {
        /* the honest empty feed stays */
      });
    return () => ac.abort();
  }, [demo]);
  const [floorRange, setFloorRange] = useState<FloorRange>("24H");
  const [postOpen, setPostOpen] = useState(false); // the Post → Post / Quote Post / React modal
  const [quoteOpen, setQuoteOpen] = useState(false); // PostModal "Quote Post" → quote composer
  const [confirmOpen, setConfirmOpen] = useState(false); // "Are you sure?" before a scan
  // Post/Quote feedback — the CollectionShareMenu bottom-center flash pill.
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const shareNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // PostModal "React" → Clip Studio in reaction mode over the scan result
  // (state-held so the source reference stays stable while the studio is open).
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(null);
  const resultRef = useRef<VaultOutcome | null>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const revealId = useRef(100);

  // ── Server scan resolution ──
  // The outcome is no longer decided here — it's decided (and the won cNFT delivered) by
  // the scan endpoint, fired at scan-start and racing the animation. These track that
  // request: `scanDoneRef` flips once it settles (read synchronously by the beam-end timer,
  // so the reveal can't fire before the server answers), and `scanReady` is a re-render
  // nudge so a beam that finishes FIRST (parked in "finalizing") advances when it lands.
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanReady, setScanReady] = useState(0);
  const scanDoneRef = useRef(false);
  const errorRef = useRef<string | null>(null);

  // Reduced-motion: the beam is a pure CSS sweep that no-ops here, so collapse
  // its long beat to a short one (otherwise it reads as a frozen hang).
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const scanning = phase === "typing" || phase === "linesOut" || phase === "beam";
  // The whole locked window: the animation PLUS the post-beam wait for a slow on-chain
  // award ("finalizing"). The activate button stays disabled across all of it.
  const busy = scanning || phase === "finalizing";
  // Only a KNOWN balance can block activation. When it is unknown the server is the
  // gate (it re-checks the balance inside the debit transaction anyway).
  const tooPoor = balanceKnown && balance < cost;
  const canActivate = phase === "idle" && !tooPoor;
  // Beam length + the total progress-bar duration are SNAPSHOT at activate() (refs),
  // not derived live from reducedMotion — so toggling the OS setting mid-scan can't
  // re-arm the beam timer or restart the "continuous" bar. Next scan picks up the
  // new preference. (scanTotal = typing + the log fade + beam.)
  const beamMsRef = useRef(BEAM_MS);
  const [scanTotalMs, setScanTotalMs] = useState(0);

  // Commit the resolved outcome: reveal it, notify the parent (which fires the burst),
  // and prepend it to the recent-wins ticker. The won cNFT is already in the parent's
  // owned set by now (DiamondsView.onScan adds it the moment the endpoint resolves).
  const revealResult = useCallback(() => {
    setPhase("result");
    const o = resultRef.current;
    if (o) {
      onResultRef.current(o);
      if (o !== "nothing") {
        setReveals((prev) =>
          [
            { id: revealId.current++, handle: "you", tier: o, ago: "just now", verified: false },
            ...prev,
          ].slice(0, 13)
        );
      }
    }
  }, []);

  // After the lines finish typing, the stages are a chain of single timers:
  // linesOut (terminal fades) → beam → reveal. (The typing phase is driven inside
  // ScanConsole → onTypingDone → "linesOut".) The reveal is now GATED on the server: at
  // beam-end we reveal only if the scan has already resolved; if it errored we go to
  // "error"; if it's still in flight (a slow on-chain award) we park in "finalizing" and
  // the effect below advances us the moment it lands.
  useEffect(() => {
    if (phase === "linesOut") {
      const to = setTimeout(() => setPhase("beam"), FADE_MS);
      return () => clearTimeout(to);
    }
    if (phase === "beam") {
      const to = setTimeout(() => {
        if (!scanDoneRef.current) setPhase("finalizing");
        else if (errorRef.current) setPhase("error");
        else revealResult();
      }, beamMsRef.current);
      return () => clearTimeout(to);
    }
  }, [phase, revealResult]);

  // Parked in "finalizing" (beam finished before the server answered): advance as soon as
  // the scan settles. `scanReady` re-runs this when the promise lands; it also covers the
  // race where the scan resolved between the beam-end check and this effect mounting.
  useEffect(() => {
    if (phase !== "finalizing" || !scanDoneRef.current) return;
    if (errorRef.current) setPhase("error");
    else revealResult();
  }, [phase, scanReady, revealResult]);

  // Run a real scan. The endpoint is fired NOW and races the fixed-length animation: the
  // outcome (and, on a win, the delivered cNFT) comes back from the server, never from the
  // client. We snapshot the beam length up front (reducedMotion can't re-arm it mid-scan),
  // reset the resolution trackers, then kick off both the animation and the request.
  const activate = () => {
    if (!canActivate) return;
    const bm = reducedMotion ? 700 : BEAM_MS;
    beamMsRef.current = bm;
    setScanTotalMs(TYPE_TOTAL_MS + FADE_MS + bm);

    resultRef.current = null;
    errorRef.current = null;
    scanDoneRef.current = false;
    setResult(null);
    setScanError(null);
    setPhase("typing");

    const nonce =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${performance.now()}-${revealId.current++}`;
    onScan(nonce)
      .then(({ outcome }) => {
        resultRef.current = outcome;
        setResult(outcome);
      })
      .catch((e: unknown) => {
        errorRef.current = e instanceof Error ? e.message : "Scan failed";
        setScanError(errorRef.current);
      })
      .finally(() => {
        scanDoneRef.current = true;
        setScanReady((n) => n + 1); // nudge a parked "finalizing" phase to advance
      });
  };

  const reset = () => {
    setPhase("idle");
    setResult(null);
    setScanError(null);
    setPostOpen(false);
    setQuoteOpen(false);
  };

  // The one-line share text for the current result — shared by the Share sheet,
  // the PostModal's Post action, and the quote composer.
  const resultShareText = (): string | null => {
    if (!result) return null;
    return result === "nothing"
      ? "I ran a Sigma Vault scan — no anomaly detected this time."
      : `I just secured a ${TIERS[result].label} in the Sigma Vault.`;
  };

  const flashShareNotice = (msg: string) => {
    setShareNotice(msg);
    if (shareNoticeTimer.current) clearTimeout(shareNoticeTimer.current);
    shareNoticeTimer.current = setTimeout(() => setShareNotice(null), 2600);
  };
  useEffect(
    () => () => {
      if (shareNoticeTimer.current) clearTimeout(shareNoticeTimer.current);
    },
    []
  );

  // PostModal "Post" → really posts the share line to the feed (POST /api/posts,
  // the CollectionShareMenu pattern), then flashes the result.
  const postResultToFeed = async () => {
    const text = resultShareText();
    if (!text) return;
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: `${text}\n${diamondShareUrl()}` }),
      });
      flashShareNotice(res.ok ? "Posted to your feed" : "Couldn't post. Try again.");
    } catch {
      flashShareNotice("Couldn't post. Try again.");
    }
  };

  // Share the result. Front-end only: the native share sheet, falling back to the
  // clipboard — no backend. Defensive: a sync throw is caught here, and the async
  // rejection is handled via .catch so it never surfaces as an unhandled rejection.
  const onShare = () => {
    const text = resultShareText();
    if (!text || typeof navigator === "undefined") return;
    if (navigator.share) {
      try {
        const p = navigator.share({ title: "Sigma Diamonds", text });
        if (p && typeof p.catch === "function") p.catch(() => {
          // The share sheet was dismissed: nothing to report.
        });
      } catch {
        /* unsupported context — no-op */
      }
      return;
    }
    // M4: with no share sheet the press copies the line, and a copy that did
    // not land (refused, or no clipboard at all) is said in the vault's own
    // notice.
    const copyFailed = () => flashShareNotice("Couldn't copy — clipboard blocked.");
    try {
      const copy = navigator.clipboard?.writeText(text);
      if (!copy) copyFailed();
      else if (typeof copy.catch === "function") copy.catch(copyFailed);
    } catch {
      copyFailed();
    }
  };

  // PostModal "React" → Clip Studio over the scan result: a win reacts over the
  // tier's animated NFT clip, a miss over the share line as a quote card.
  const onReactToResult = () => {
    if (!result) return;
    setReactSource(
      makeReactionSource({
        id: `vault-scan-${result}`,
        title: result === "nothing" ? "Sigma Vault scan" : `${TIERS[result].label} — Vault scan`,
        videoUrl: result === "nothing" ? null : `${TIERS[result].video}.mp4`,
        postText:
          result === "nothing"
            ? "I ran a Sigma Vault scan — no anomaly detected this time."
            : `I just secured a ${TIERS[result].label} in the Sigma Vault.`,
        author: { username: "you" },
      })
    );
  };

  const activeRgb = rgbFor(phase, result);
  const isWin = phase === "result" && result !== null && result !== "nothing";
  // The won tier (null on a loss / pre-result), forwarded to the List modal so it opens
  // pre-selected to what the user just revealed.
  const wonTier: DiamondTier | null = result !== null && result !== "nothing" ? result : null;

  // ── LEFT bubble: Rarity Table ── (desktop-only; not built at all in compact)
  const rarityBubble = compact ? null : (
    <aside className={`hidden flex-col ${BUBBLE} lg:flex`}>
      <PanelTitle>Rarity Table</PanelTitle>
      <div className="mt-3 flex items-center justify-between px-1 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-500">
        <span>Specimen</span>
        {/* Current Odds + hover/focus tooltip setting expectations */}
        <span
          tabIndex={0}
          aria-describedby="vault-odds-disclaimer"
          className="group relative inline-flex cursor-help items-center gap-1 rounded outline-none focus-visible:text-ink-300"
        >
          Current Odds
          <Info size={10} className="text-ink-500/70" aria-hidden />
          <span
            id="vault-odds-disclaimer"
            role="tooltip"
            className="pointer-events-none absolute right-0 top-full z-50 mt-2 w-48 rounded-lg border border-ink-600 bg-ink-900 px-2.5 py-2 text-[10px] font-medium normal-case leading-snug tracking-normal text-ink-200 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.8)] transition-opacity duration-150 group-hover:opacity-100 group-focus:opacity-100"
          >
            Odds are not guaranteed and are subject to change over time.
          </span>
        </span>
      </div>
      {/* tier cards — 50% shorter (h-16) */}
      <div className="mt-2 flex flex-col gap-[18px]">
        {VAULT_PRIZES.map((p) => {
          const supply = p.key !== "nothing" ? SUPPLY[p.key as DiamondTier] : null;
          return (
            <div
              key={p.key}
              className={`flex h-16 flex-col justify-center gap-1.5 rounded-xl border border-white/5 bg-white/[0.02] px-3.5 hover:border-white/10 hover:bg-white/[0.04] ${ROW_HOVER}`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[13px] font-extrabold text-white">
                  <Gem size={14} style={{ color: `rgb(${p.rgb})` }} />
                  {p.label.replace(" Diamond", "")}
                </span>
                <span className="font-mono text-[13px] font-bold tabular-nums" style={{ color: `rgb(${p.rgb})` }}>
                  {(p.prob * 100).toFixed(0)}%
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                  <div className="h-full rounded-full" style={{ width: `${Math.max((p.prob / 0.5) * 100, 7)}%`, background: `rgb(${p.rgb})` }} />
                </div>
                <span className="shrink-0 font-mono text-[9px] uppercase tracking-wide text-ink-500">
                  {supply !== null ? formatCount(supply) : "—"}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* floor-price trend chart (3 tier lines) — fills the bottom half. The
          series is fixture data that follows the viewer's demo switch — with
          it off, the honest placeholder panel until real floor trades feed it. */}
      {demo ? <FloorChart range={floorRange} /> : <FloorChartEmpty />}

      {/* cost (left) + time-range toggle (bottom-right of the column, below the
          chart — demo-only, there's nothing to zoom without a chart) */}
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="inline-flex flex-col items-start gap-0.5 rounded-lg bg-green-400/10 px-3 py-2 text-[11px] font-semibold text-green-300">
          <span className="inline-flex items-center gap-1.5">
            <Coins size={13} />
            {cost.toLocaleString()} Green per scan
          </span>
          {/* The tier behind the number, so a discounted rate reads as earned, not random. */}
          {costTierLabel ? (
            <span className="pl-[21px] text-[9px] font-medium uppercase tracking-[0.14em] text-green-300/60">
              {costTierLabel}
            </span>
          ) : null}
        </div>
        {demo ? (
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-ink-900/80 p-0.5 ring-1 ring-inset ring-white/10">
            {(["1H", "6H", "24H"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setFloorRange(r)}
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums transition ${
                  floorRange === r ? "bg-green-400/20 text-green-200" : "text-ink-400 hover:text-white"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </aside>
  );

  // ── RIGHT bubble: Recent Reveals ── (desktop-only; not built at all in compact)
  const recentBubble = compact ? null : (
    <aside className={`hidden flex-col ${BUBBLE} lg:flex`}>
      <PanelTitle>Recent Reveals</PanelTitle>
      {/* THE FEED SCROLLS INSIDE ITS OWN BUBBLE — it does not set the page's height.
          This rail is the only cell in the vault grid whose height is DATA-driven: the
          grid is `items-stretch`, so the row is as tall as its tallest cell, and one
          more reveal made the whole page taller. Measured at 1440×790 before this: the
          seeded 15 rows gave the rail an 835px natural height (the other two cells are
          637.5 and 147.5), which set the grid to 835 and the document to 1130px against
          a 790px viewport. Decoupled, the grid falls to the Rarity Table's 637.5 and the
          document to 932 — 198px of page scroll removed without touching a single row.
          It is also the only cell that can never fit by construction: the list grows
          with every scan (and the running cap is 13 while the seed ships 15), so no
          fixed height could ever show "all" of it.

          WHY absolute-inside-relative and not just `flex-1 min-h-0 overflow-y-auto`:
          verified in Chrome, the plain flex version leaves the grid at 835. A flex
          container's max-content height still counts each item's content height, so an
          in-flow list keeps inflating the row it is supposed to be scrolling inside; it
          only scrolls once something else has already decided the height. Taking the
          list out of flow is what actually breaks that circularity.

          The min-height is a floor, not a target (well under the 637.5 the Rarity Table
          already imposes, so it never becomes the thing dictating the row): it stops the
          rail collapsing to an unusable sliver if the layout beside it ever shrinks.
          Both popovers a row can open — DiamondProfileCard and DiamondActionsMenu — are
          portaled to <body> with position:fixed, so the new scroll container clips
          neither. */}
      <div className="relative mt-3 min-h-[180px] flex-1">
      <div className="absolute inset-0 flex flex-col gap-1.5 overflow-y-auto">
        {/* Honest prod empty state (no demo seed rows) — the DiamondsRail
            empty-strip grammar. The viewer's wins still prepend live. */}
        {reveals.length === 0 ? (
          <p className="py-10 text-sm text-ink-500">
            No reveals yet — run a scan to be the first.
          </p>
        ) : null}
        {reveals.map((r) => {
          const t = TIERS[r.tier];
          // The cohort's OWN face and badges, so @tobimakes here is the same
          // person as @tobimakes on the timeline — not a generic gold check on
          // a stock photo. Off-cohort handles (and the local "you" row) keep
          // the handle-seeded placeholder + the generic verified pair in demo;
          // with the switch off the "you" row wears the Avatar's initial tile,
          // never a stranger's stock photo.
          const identity = cohortIdentity(r.handle, demo);
          const avatarSrc =
            identity?.avatarUrl ??
            (demo ? `https://picsum.photos/seed/${r.handle}-pfp/120/120` : null);
          const rowBadges = identity?.badges ?? VERIFIED_BADGES;
          const rowClass = `grid grid-cols-[auto_minmax(0,1fr)_auto_2.25rem_auto] items-center gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-2.5 py-1.5 hover:border-white/10 hover:bg-white/[0.05] ${ROW_HOVER}`;
          const rowBody = (
            <>
              <Avatar src={avatarSrc} alt={r.handle} size={32} className="shrink-0 ring-1 ring-ink-700" />
              <span className="flex min-w-0 items-center text-[12px] font-semibold text-ink-100">
                <span className="truncate">{r.handle === "you" ? "You" : `@${r.handle}`}</span>
                {r.verified && <BadgeRow badges={rowBadges} size={12} max={2} />}
              </span>
              {/* hollow diamond, tier-coloured outline — fixed column so these line up */}
              <Gem size={15} style={{ color: `rgb(${t.rgb})` }} />
              <span className="text-right font-mono text-[10px] tabular-nums text-ink-500">{r.ago}</span>
              <DiamondActionsMenu
                share={{
                  title: r.handle === "you" ? "My Vault reveal" : `@${r.handle}`,
                  subtitle: `${t.label} · Vault reveal`,
                  avatarUrl: avatarSrc,
                  message:
                    r.handle === "you"
                      ? `I just secured a ${t.label} in the Sigma Vault.`
                      : `@${r.handle} just secured a ${t.label} in the Sigma Vault.`,
                }}
              />
            </>
          );
          // With the switch off the only row is the viewer's own "you" win,
          // and a profile card for a placeholder handle has nothing real to
          // show — the row renders without one.
          if (!demo) {
            return (
              <div key={r.id} className={rowClass}>
                {rowBody}
              </div>
            );
          }
          return (
            <DiamondProfileCard
              key={r.id}
              handle={r.handle}
              verified={r.verified}
              openOn="click"
              // Every row is a demo/fixture handle (seed rows) or the local
              // "you" placeholder — none has a real /profile route, so the
              // card must not navigate (it would 404).
              demo
              className={`cursor-pointer ${rowClass}`}
            >
              {rowBody}
            </DiamondProfileCard>
          );
        })}
      </div>
      </div>
    </aside>
  );

  // ── CENTER bubble: the scanning chamber (largest + most prominent) ──
  //
  // COMPACT CARRIES A HARD FLOOR (`min-h-[91px]`), and it is a floor on the WRAPPER,
  // not on the chamber — because the wrapper is what the host actually squeezes.
  // Below a ~700px-tall window the whole DEX drawer collapses (measured at 1280×640:
  // drawer root 102.8px → vault panel 40.8 → this wrapper 26.8), and `h-full` obeyed
  // that all the way down: the chamber was crushed to 2px while its shrink-0 footer
  // stayed 45px, so the footer hung 53px past the chamber's overflow-hidden edge and
  // every control in the Vault vanished. No amount of in-chamber flex tuning fixes
  // that — there is simply nothing left to distribute — so the wrapper refuses to go
  // below the vault's genuinely irreducible height and lets the host scroll instead
  // (DeckVaultPanel is `overflow-y-auto overscroll-contain` for exactly this).
  //
  // THE ARITHMETIC — everything collapsible collapsed, measured post-fix:
  //     footer, mini, shrink-0 ................. 45   (all phases now, see `floatBar`)
  //   + chamber border (1px top + 1px bottom) ..  2
  //   + stage (`flex-1 min-h-0`) ...............  0   (drained first, by design)
  //   + HUD ....................................  0   (hidden below VAULT_HUD_MIN_H)
  //   ------------------------------------------------
  //   = chamber ................................ 47
  //   + wrapper `gap-2` ........................  8
  //   + odds/price strip (`shrink-0`, measured) . 36
  //   ------------------------------------------------
  //   = 91px  → `min-h-[91px]`
  //
  // At that exact height the Vault is still WHOLE: the scan CTA (or all four result
  // actions) is on screen and clickable, and the published odds + price are still
  // readable. Only the chamber's scenery — the specimen, the beam, the HUD — is gone,
  // which is the honest thing to drop first.
  //
  // COMPACT ONLY. /diamonds hands this component a stretched grid cell hundreds of px
  // tall and must not gain a min-height it never had.
  const chamberBubble = (
    <div className={`flex min-w-0 flex-col ${compact ? "h-full min-h-[91px] gap-2" : "gap-3"}`}>
      <div
        ref={chamberRef}
        // The measured tier, published to the DOM so a reviewer (or a browser
        // check) can read which density is live without inferring it from pixels.
        // Compact only — /diamonds emits no attribute at all.
        data-vault-density={compact ? density : undefined}
        // The label mode is a SEPARATE axis from the tier, so it gets its own
        // attribute — otherwise "mini" alone would be read as "labels are gone",
        // which is exactly the conflation this pair exists to prevent.
        data-vault-actions={compact ? (narrowActions ? "icon" : "label") : undefined}
        // COMPACT: `min-h-[47px]`, which REPLACES (and subsumes) the `min-h-0` this
        // element used to carry — an explicit min-height already defeats a flex item's
        // automatic `min-height:auto`, so the chamber still shrinks freely from 340px
        // down to 47, it just stops one pixel before it would start eating its own
        // footer. 47 = the 45px mini footer + the chamber's own 2px border, with the
        // stage and the HUD both already at 0.
        //   WHY BOTH THIS AND THE WRAPPER'S 91px: the wrapper floor is the whole
        // vault's floor and has to include the odds strip, which is 36px at the
        // drawer's real 494px chamber but WRAPS TO 57px once the chamber is ~274px
        // wide. A single width-blind constant on the wrapper therefore leaves the
        // chamber 26px at that width and clips the footer by 21px (measured). This
        // floor is width-independent, so the footer survives at ANY size and the
        // surplus simply overflows into DeckVaultPanel's scroll.
        className={`relative flex flex-1 ${compact ? "min-h-[47px]" : ""} flex-col overflow-hidden rounded-2xl border border-green-400/30 bg-ink-950 ${compact ? "" : CARD_HOVER}`}
        style={{ boxShadow: "0 0 0 1px rgba(74,222,128,0.06), inset 0 0 120px rgba(0,0,0,0.5)" }}
      >
        {/* depth grid — radially masked so it fades toward the edges (reads as a
            3D chamber volume, not a flat panel) with a slow downward drift. The
            drift element is oversized (-inset-10) so its translate never bares an
            edge; the 30px grid × 30px drift loops seamlessly. */}
        <div aria-hidden className="absolute inset-0 overflow-hidden opacity-60">
          <div
            className={reducedMotion ? "absolute -inset-10" : "absolute -inset-10 animate-vault-grid"}
            style={{
              backgroundImage:
                "linear-gradient(rgba(74,222,128,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(74,222,128,0.06) 1px, transparent 1px)",
              backgroundSize: "30px 30px",
              maskImage: "radial-gradient(72% 66% at 50% 45%, #000 38%, transparent 100%)",
              WebkitMaskImage: "radial-gradient(72% 66% at 50% 45%, #000 38%, transparent 100%)",
            }}
          />
        </div>
        {/* top-down chamber light — a soft key light from above for volume. */}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "linear-gradient(180deg, rgba(74,222,128,0.055), transparent 32%)" }}
        />
        {/* tier radial glow (idle green → tier colour on win → muted on loss) */}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: `radial-gradient(48% 44% at 50% 42%, rgba(${activeRgb},0.13), transparent 70%)` }}
        />
        {/* ambient motes drifting in the chamber (idle + scanning) */}
        {(phase === "idle" || scanning) && <VaultMotes reduced={reducedMotion} />}

        {/* corner brackets */}
        <span aria-hidden className="absolute left-2.5 top-2.5 h-4 w-4 border-l-2 border-t-2 border-green-400/60" />
        <span aria-hidden className="absolute right-2.5 top-2.5 h-4 w-4 border-r-2 border-t-2 border-green-400/60" />
        <span aria-hidden className="absolute bottom-2.5 left-2.5 h-4 w-4 border-b-2 border-l-2 border-green-400/60" />
        <span aria-hidden className="absolute bottom-2.5 right-2.5 h-4 w-4 border-b-2 border-r-2 border-green-400/60" />

        {/* HUD top bar — SECOND in line to surrender height (the stage goes first,
            the footer never). `min-h-0` in the compact tokens is what lets it: without
            it a flex item's automatic minimum size pins the bar at its content height
            and the deficit falls through to the shrink-0 footer instead.

            …and BELOW VAULT_HUD_MIN_H it stops yielding and starts DISAPPEARING:
            `hidden` (display:none) removes it from the flex flow entirely rather than
            leaving the 9.4px crop-through-the-middle of a 23px bar that a 56.4px
            chamber produced. Tailwind emits `.hidden` after `.flex`, so the class order
            in the string is irrelevant — display:none wins either way. */}
        <div
          className={`relative flex items-center justify-between border-b border-green-400/15 font-mono uppercase tracking-[0.2em] text-green-300/80 ${
            compact ? `${hideHud ? "hidden " : ""}${den.hud}` : "px-[26px] py-3.5 text-[10px]"
          }`}
        >
          <span className={`inline-flex items-center gap-1.5${compact ? " min-w-0" : ""}`}>
            <ScanLine size={12} className={`${scanning ? "animate-pulse" : ""}${compact ? " shrink-0" : ""}`} />
            {/* Compact wraps the label so it can ellipsis rather than shove the
                status readout off the bar; non-compact keeps the bare text node. */}
            {compact ? <span className="truncate">Scan Chamber</span> : "Scan Chamber"}
          </span>
          <span className={`inline-flex items-center gap-1.5${compact ? " shrink-0" : ""}`}>
            {scanning && (
              <span
                aria-hidden
                className="inline-block h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
                style={{ boxShadow: "0 0 8px 1px rgba(74,222,128,0.9)" }}
              />
            )}
            {/* A NARROW chamber drops the "STATUS: " prefix — the state word is the
                payload and the prefix is 8 characters of a bar that is only ~180px
                wide there. Keyed off width, not the tier: on a short-but-wide bar the
                prefix costs nothing, so it stays. */}
            {iconOnly
              ? phase === "idle"
                ? "READY"
                : scanning
                  ? "SCANNING"
                  : "COMPLETE"
              : phase === "idle"
                ? "STATUS: READY"
                : scanning
                  ? "STATUS: SCANNING"
                  : "STATUS: COMPLETE"}
          </span>
        </div>

        {/* scan stage (large + dominant)
            COMPACT: `min-h-0` replaces the old `min-h-[150px]` floor, and it is the
            single most important character in this file. `flex-1` is `1 1 0%`, so the
            stage's hypothetical size is 0 and it is the ONLY item that grows — it
            therefore swallows every pixel of slack (it still renders 150px+ whenever
            the chamber has room, i.e. the roomy look is unchanged) and, when the
            chamber shrinks, it is the first and only thing that gives space back.
            The old floor overrode that: below a 263px chamber the stage stopped
            shrinking and the overflow was dumped onto the shrink-0 footer, straight
            past the chamber's overflow-hidden edge. Ordering falls out of the flex
            algorithm for free: stage (basis 0) drains to zero first, then the HUD
            (basis auto, shrinkable) yields, and the footer — shrink-0 — never does. */}
        <div
          className={
            compact
              ? `relative min-h-0 flex-1 overflow-hidden ${den.beam}`
              : "relative min-h-[380px] overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1 [--vault-beam-travel:370px] lg:[--vault-beam-travel:560px]"
          }
        >
          {/* measurement rails (desktop) — ticks flicker in sequence while scanning,
              as if reading live values off the specimen. */}
          <div aria-hidden className={`absolute inset-y-12 left-5 hidden flex-col justify-between ${wide("lg:flex")}`}>
            {RAIL_TICKS.map((i) => (
              <span
                key={i}
                className={scanning && !reducedMotion ? "bg-green-400/25 animate-vault-tick" : "bg-green-400/25"}
                style={{ height: 1, width: i % 5 === 0 ? 16 : 8, animationDelay: `${i * 0.12}s` }}
              />
            ))}
          </div>
          <div aria-hidden className={`absolute inset-y-12 right-5 hidden flex-col items-end justify-between ${wide("lg:flex")}`}>
            {RAIL_TICKS.map((i) => (
              <span
                key={i}
                className={scanning && !reducedMotion ? "bg-green-400/25 animate-vault-tick" : "bg-green-400/25"}
                style={{ height: 1, width: i % 5 === 0 ? 16 : 8, animationDelay: `${(RAIL_TICKS.length - i) * 0.12}s` }}
              />
            ))}
          </div>

          {/* win-only: tier-coloured light rays radiating from BEHIND the specimen
              (drawn before the diamond so it sits behind the reveal video). The
              masked centre hole keeps the diamond itself clean. */}
          {phase === "result" && result && result !== "nothing" && !reducedMotion && (
            <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
              <div
                key={`rays-${result}`}
                className={`animate-vault-rays ${compact ? "h-[230px] w-[230px]" : "h-[440px] w-[440px]"}`}
                style={{
                  background: `repeating-conic-gradient(from 0deg at 50% 50%, rgba(${activeRgb},0.5) 0deg, rgba(${activeRgb},0) 7deg 20deg)`,
                  maskImage: "radial-gradient(circle, transparent 16%, #000 30%, transparent 70%)",
                  WebkitMaskImage: "radial-gradient(circle, transparent 16%, #000 30%, transparent 70%)",
                }}
              />
            </div>
          )}

          {/* the diamond + targeting reticle */}
          <div className="absolute inset-0 flex items-center justify-center">
            {/* targeting reticle — tightens (scales in) and brightens as the scan
                locks onto the specimen, releasing at reveal. */}
            <div
              aria-hidden
              className={`absolute left-1/2 top-1/2 hidden h-56 w-56 ${wide("lg:block xl:h-72 xl:w-72")}`}
              style={{
                transform: `translate(-50%,-50%) scale(${scanning ? 0.9 : 1})`,
                transition: "transform 600ms cubic-bezier(0.2,0.8,0.2,1)",
              }}
            >
              {["left-0 top-0 border-l-2 border-t-2", "right-0 top-0 border-r-2 border-t-2", "bottom-0 left-0 border-b-2 border-l-2", "bottom-0 right-0 border-b-2 border-r-2"].map((c) => (
                <span
                  key={c}
                  className={`absolute ${c} h-7 w-7`}
                  style={{ borderColor: `rgba(${activeRgb},${scanning ? 0.8 : 0.45})`, transition: "border-color 400ms ease-out" }}
                />
              ))}
              {/* rotating radar sweep inside the reticle during the scan */}
              {scanning && !reducedMotion && (
                <div
                  className="animate-vault-radar absolute inset-0 rounded-full"
                  style={{
                    background: `conic-gradient(from 0deg, transparent 0deg, rgba(${activeRgb},0.16) 40deg, transparent 80deg)`,
                    maskImage: "radial-gradient(circle, #000 62%, transparent 63%)",
                    WebkitMaskImage: "radial-gradient(circle, #000 62%, transparent 63%)",
                  }}
                />
              )}
            </div>

            <div
              className={`relative grid place-items-center transition-[transform,opacity] duration-500 ${wide("lg:scale-[1.55]")}`}
              style={{ opacity: scanning && phase !== "beam" ? 0.16 : 1 }}
            >
              <div
                aria-hidden
                className={`absolute rounded-full blur-2xl ${compact ? "h-24 w-24" : "h-36 w-36"}`}
                style={{ background: `radial-gradient(circle, rgba(${activeRgb},${isWin ? 0.55 : 0.22}), transparent 70%)` }}
              />
              <span
                key={phase === "result" ? `r-${result}` : "core"}
                className={phase === "result" ? "animate-vault-reveal" : "animate-diamond-breathe"}
                style={{
                  color: `rgb(${activeRgb})`,
                  // The Gem (a transparent glyph) gets a tier drop-shadow that hugs its
                  // shape; an opaque video would instead get a square halo, so drop it for
                  // the video branch and let the radial glow div behind carry the aura.
                  filter:
                    isWin && !reducedMotion
                      ? "none"
                      : `drop-shadow(0 0 14px rgba(${activeRgb},${isWin ? 0.85 : 0.45}))`,
                  opacity: phase === "result" && result === "nothing" ? 0.4 : 1,
                }}
              >
                {/* Win → the won tier's animated NFT video; otherwise (idle/scan,
                    "nothing", or reduced motion) the hollow placeholder diamond. */}
                {phase === "result" && result && result !== "nothing" && !reducedMotion ? (
                  <TierRevealVideo
                    tier={result}
                    gem={compact ? 58 : 96}
                    width={compact ? "w-24" : "w-40"}
                  />
                ) : (
                  <Gem size={compact ? 58 : 96} strokeWidth={1.25} fill="none" />
                )}
              </span>
            </div>
          </div>

          {/* green scan beam — sweeps the diamond after the log finishes
              (skipped under reduced motion, where it can't animate) */}
          {phase === "beam" && !reducedMotion && (
            <div aria-hidden className="animate-vault-beam pointer-events-none absolute inset-x-0 top-0">
              <div
                className="h-[2px] w-full"
                style={{ background: `linear-gradient(90deg, transparent, rgb(${GREEN}), transparent)`, boxShadow: `0 0 16px 3px rgba(${GREEN},0.7)` }}
              />
              <div className="h-10 w-full" style={{ background: `linear-gradient(rgba(${GREEN},0.18), transparent)` }} />
            </div>
          )}

          {/* terminal scan log: types each line top-down, then fades away. The log is
              generic (SCAN_LINES, outcome-independent), so it runs during the typing/fade
              window WITHOUT waiting on the server — the outcome reveals later, at beam-end.
              aria-hidden — the outcome is announced via the live region. */}
          {(phase === "typing" || phase === "linesOut") && (
            <ScanConsole outcome={result ?? "nothing"} phase={phase} compact={compact} onTypingDone={() => setPhase("linesOut")} />
          )}

          {/* reveal flash */}
          {phase === "result" && (
            <div
              key={`flash-${result}`}
              aria-hidden
              className="animate-vault-flash pointer-events-none absolute inset-0"
              style={{ background: `radial-gradient(circle at 50% 45%, rgba(${activeRgb},0.6), transparent 60%)` }}
            />
          )}

          {/* reveal impact — a WIN fires a tier-coloured shockwave ring expanding
              from the specimen; a LOSS releases a single muted de-energising pulse
              so it still reads as a finished, deliberate beat (not a dead stop). */}
          {phase === "result" && result && !reducedMotion && (
            <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
              {result !== "nothing" ? (
                <div
                  key={`shock-${result}`}
                  className={`animate-vault-shockwave rounded-full ${compact ? "h-28 w-28" : "h-44 w-44"}`}
                  style={{ border: `2px solid rgba(${activeRgb},0.85)`, boxShadow: `0 0 26px 5px rgba(${activeRgb},0.45)` }}
                />
              ) : (
                <div
                  key="deenergize"
                  className={`animate-vault-deenergize rounded-full ${compact ? "h-24 w-24" : "h-40 w-40"}`}
                  style={{ border: `2px solid rgba(${activeRgb},0.6)` }}
                />
              )}
            </div>
          )}

          {/* result reveal — split headline up in the open space above the reticle:
              the big glowing tier name, then a smaller "SECURED!" underneath. */}
          {phase === "result" && result && (
            <div className="absolute inset-x-0 top-4 flex justify-center px-4 text-center">
              {result === "nothing" ? (
                <div className="animate-vault-reveal flex flex-col items-center gap-1">
                  <div
                    className={`font-extrabold uppercase tracking-wide ${compact ? "text-xl" : "text-2xl lg:text-4xl"}`}
                    style={{ color: `rgb(${activeRgb})` }}
                  >
                    No Anomaly
                  </div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-400">
                    No rare signature detected
                  </div>
                </div>
              ) : (
                <div className="animate-vault-reveal flex flex-col items-center gap-0.5">
                  {/* big glowing tier name (the full "<Tier> Diamond") — sized to fit one line
                      on a wide chamber and wrap gracefully (band-safe) on a narrow one. */}
                  <div
                    className={`font-black uppercase leading-none tracking-wide ${compact ? "text-xl" : "text-2xl lg:text-4xl"}`}
                    style={{ color: `rgb(${activeRgb})`, textShadow: `0 0 32px rgba(${activeRgb},0.8), 0 0 12px rgba(${activeRgb},0.55)` }}
                  >
                    {TIERS[result].label}
                  </div>
                  <div
                    className={`font-extrabold uppercase tracking-[0.42em] ${compact ? "text-[13px]" : "text-base lg:text-xl"}`}
                    style={{ color: `rgb(${activeRgb})`, opacity: 0.88 }}
                  >
                    Secured!
                  </div>
                  <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-400">
                    Rarity {rarityPct(result)} · added to your collection
                  </div>
                </div>
              )}
            </div>
          )}

          {/* finalizing — the beam finished but the won cNFT is still being delivered
              on-chain (a real transfer can take several seconds + retries). Hold the
              chamber with a working indicator rather than revealing prematurely. */}
          {phase === "finalizing" && (
            <div className="absolute inset-x-0 top-4 flex justify-center px-4 text-center">
              <div className="flex flex-col items-center gap-1">
                <div className="animate-pulse font-mono text-[13px] font-bold uppercase tracking-[0.2em] text-green-300">
                  Finalizing
                </div>
                <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-400">
                  Securing your specimen on-chain
                </div>
              </div>
            </div>
          )}

          {/* error — the scan failed (or the award couldn't be delivered). The parent has
              already restored the spent Green optimistically, so we can say so plainly. */}
          {phase === "error" && (
            <div className="absolute inset-x-0 top-4 flex justify-center px-4 text-center">
              <div className="animate-vault-reveal flex flex-col items-center gap-1">
                <div
                  className={`font-extrabold uppercase tracking-wide text-amber-300 ${compact ? "text-base" : "text-xl lg:text-3xl"}`}
                >
                  Scan Interrupted
                </div>
                <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-400">
                  {scanError ?? "Something went wrong"} · your diamonds are safe
                </div>
              </div>
            </div>
          )}

          {/* Hold-Potential meter — fills in real time during the scan, locks at the end,
              and reads "Max AI Analysis Complete" at the reveal (below the diamond). Runs
              for the whole scan (not gated on the server outcome): until the result lands
              it ramps toward a neutral "analyzing" target, then locks to the real score. */}
          {phase !== "idle" && phase !== "error" && (
            <HoldPotentialMeter
              phase={phase}
              pct={result ? VAULT_VERDICTS[result].pct : SCANNING_PCT}
              rgb={activeRgb}
              compact={compact}
            />
          )}
        </div>

        {/* screen-reader announcements — the visual scan log is aria-hidden, so a
            live region conveys the start of the scan + the final outcome to AT. */}
        <div role="status" aria-live="polite" className="sr-only">
          {scanning
            ? "Scanning. Analyzing on-chain behavior."
            : phase === "finalizing"
              ? "Finalizing. Delivering your specimen on-chain."
              : phase === "error"
                ? `Scan interrupted. ${scanError ?? "Please try again."} Your diamonds were not spent.`
                : phase === "result" && result
                  ? result === "nothing"
                    ? "Scan complete. No anomaly detected."
                    : `Scan complete. ${TIERS[result].label} secured.`
                  : ""}
        </div>

        {/* footer: status + progress + controls
            LAST IN LINE FOR SPACE, ON PURPOSE. It keeps `shrink-0` so the flex
            algorithm can never take a pixel from it; what changes with density is how
            much it ASKS for — 81.5 → 66 → 45px at rest, 93.5 → 76 → 45 mid-scan (the
            in-flow progress bar, which mini floats out of the flow; see VAULT_DENSITY
            and the chrome table up top, which is derived from the mid-scan column
            because that is the one that has to fit). Every phase renders
            through here — idle CTA, scanning bar, finalizing shimmer, error, result —
            so each branch below is density-aware, not just the result row. */}
        <div className={`relative shrink-0 border-t border-green-400/15 ${compact ? den.pad : "px-4 py-3.5"}`}>
          <div className="font-mono">
            {scanning ? (
              <div className={`flex flex-col ${compact ? den.stack : "gap-2"}`}>
                <div className={statusLine("tracking-wide text-green-300")}>
                  {phase === "beam" ? "» CALIBRATING RESONANCE BEAM" : "» RUNNING DEEP SCAN"}
                </div>
                {/* one smooth bar that fills continuously across the whole scan
                    (at `mini` the same bar, in a track that has left the flow) */}
                {progressTrack(
                  <div
                    className="h-full w-full rounded-full"
                    style={{
                      background: `rgb(${GREEN})`,
                      boxShadow: `0 0 8px rgba(${GREEN},0.6)`,
                      transformOrigin: "left",
                      animation: `sigma-vault-progress ${scanTotalMs}ms linear forwards`,
                    }}
                  />
                )}
              </div>
            ) : phase === "finalizing" ? (
              <div className={`flex flex-col ${compact ? den.stack : "gap-2"}`}>
                <div className={statusLine("tracking-wide text-green-300")}>» FINALIZING — DELIVERING SPECIMEN</div>
                {/* indeterminate shimmer — the on-chain delivery has no fixed duration */}
                {progressTrack(
                  <div
                    className="sigma-bond-shimmer h-full w-1/3 rounded-full"
                    style={{ background: `rgb(${GREEN})`, boxShadow: `0 0 8px rgba(${GREEN},0.6)` }}
                  />
                )}
              </div>
            ) : phase === "error" ? (
              <div className={statusLine("tracking-wide text-amber-300/80")}>» SCAN INTERRUPTED — DIAMONDS REFUNDED</div>
            ) : phase === "result" ? (
              <div className={statusLine("tracking-wide text-green-300/70")}>
                {result === "nothing" ? "» SCAN COMPLETE — NO MATCH" : "» SCAN COMPLETE — SPECIMEN SECURED"}
              </div>
            ) : (
              <div className={statusLine("tracking-[0.18em] text-green-300/50")}>
                ◇ INSERT {cost.toLocaleString()} GREEN DIAMONDS TO BEGIN SCAN
              </div>
            )}
          </div>

          {/* controls — normal-size pill buttons, centred (not full-width).
              `flex-wrap` stays: a two-line row is now ABSORBED (the stage hands back the
              extra ~40px) instead of being clipped, so wrapping is a graceful degradation
              rather than a bug. Below a 280px chamber the icon-only circles — 4 × 32px +
              3 × 4px gaps = 140px — make wrapping unnecessary down to a ~158px chamber;
              above it the labelled XS row (237.3px) still clears the content box. */}
          <div className={`flex flex-wrap justify-center ${compact ? den.row : "mt-3 gap-3"}`}>
            {phase === "result" ? (
              <>
                {/* Scan Again — circular redo icon only */}
                <button type="button" onClick={reset} aria-label="Scan again" title="Scan again" className={compact ? den.iconBtn : RESULT_ICON_BTN}>
                  <RotateCcw size={compact ? den.icoCircle : 18} />
                </button>
                {/* + List (win only) — same style as the header "+ List" button; passes the
                    won tier so the modal opens pre-selected to it */}
                {wonTier && (
                  <button type="button" onClick={() => onSell(wonTier)} {...iconOnlyLabel("List")} className={compact ? actionBtn : RESULT_BTN}>
                    <Plus size={compact ? actionIco(den.ico.list) : 16} />
                    {iconOnly ? null : "List"}
                  </button>
                )}
                <button type="button" onClick={onShare} {...iconOnlyLabel("Share")} className={compact ? actionBtn : RESULT_BTN}>
                  <Share2 size={compact ? actionIco(den.ico.share) : 15} />
                  {iconOnly ? null : "Share"}
                </button>
                <button type="button" onClick={() => setPostOpen(true)} {...iconOnlyLabel("Post")} className={compact ? actionBtn : RESULT_BTN}>
                  <PenSquare size={compact ? actionIco(den.ico.post) : 15} />
                  {iconOnly ? null : "Post"}
                </button>
              </>
            ) : phase === "error" ? (
              // The scan failed (or the award couldn't be delivered). The Green was already
              // restored optimistically, so "Try again" just returns to idle for a fresh run.
              <button type="button" onClick={reset} {...iconOnlyLabel("Try again")} className={compact ? actionBtn : RESULT_BTN}>
                <RotateCcw size={compact ? actionIco(den.ico.err) : 16} />
                {iconOnly ? null : "Try again"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                disabled={busy || tooPoor}
                aria-label={
                  !busy && !tooPoor
                    ? `Activate scanner — costs ${cost.toLocaleString()} Green Diamonds`
                    : iconOnly && tooPoor
                      ? "Insufficient Green Diamonds"
                      : undefined
                }
                // The abbreviated narrow copy still says the whole thing on hover/AT.
                // BOTH narrow states need this, not just the poor one: at `iconOnly` the
                // funded label is "Activate = 5,000" inside a `truncate`, so a mouse user
                // on a squeezed footer reads "Activate = 5,00…" and a title is the only
                // way back to the number. AT users already had the aria-label above.
                title={
                  iconOnly
                    ? tooPoor
                      ? "Insufficient Green Diamonds"
                      : `Activate scanner — costs ${cost.toLocaleString()} Green Diamonds`
                    : undefined
                }
                // `max-w-full min-w-0` in compact is the clip guard: this CTA is the widest
                // thing the footer ever renders, so at the narrow tiers it must be allowed
                // to bound itself to the footer and ellipsis rather than run off the edge.
                className={`group inline-flex items-center justify-center gap-2 rounded-xl border border-green-400/40 bg-green-400/15 font-extrabold uppercase tracking-wide text-green-200 enabled:hover:bg-green-400/25 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300 ${
                  compact ? `max-w-full min-w-0 ${den.cta}` : "h-11 px-6 text-[14px]"
                } ${BTN_HOVER}`}
              >
                <Gem size={compact ? den.ico.cta : 15} className="shrink-0" />
                {phase === "finalizing" ? (
                  ctaLabel("Finalizing…")
                ) : scanning ? (
                  ctaLabel("Scanning…")
                ) : tooPoor ? (
                  iconOnly ? (
                    ctaLabel("Insufficient")
                  ) : (
                    ctaLabel("Insufficient Green Diamonds")
                  )
                ) : iconOnly ? (
                  // NARROW: the two-layer hover swap is wider than the entire footer here
                  // (25 uppercase characters against a ~180px content box), so the button
                  // simply states its price outright on one short line instead. A short
                  // but wide chamber has the room and keeps the full copy.
                  <span className="min-w-0 truncate">Activate = {cost.toLocaleString()}</span>
                ) : (
                  // Normal: "Obtain Generational Wealth"; hover/focus: "Activate Scanner = {cost}".
                  // Both texts share one grid cell so the button keeps a stable width when they swap.
                  <span className={`grid whitespace-nowrap text-center${compact ? " min-w-0" : ""}`}>
                    <span className={`col-start-1 row-start-1 transition-opacity duration-150 group-hover:opacity-0 group-focus:opacity-0${compact ? " truncate" : ""}`}>
                      Obtain Generational Wealth
                    </span>
                    <span className={`col-start-1 row-start-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus:opacity-100${compact ? " truncate" : ""}`}>
                      Activate Scanner = {cost.toLocaleString()}
                    </span>
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Odds + price line — shown wherever the Rarity Table bubble ISN'T: on mobile,
          and in compact (which has no side bubbles at all), so the published odds and
          the tiered price are never hidden from the scanner. */}
      <div
        className={`flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1.5 font-medium text-ink-500 ${
          compact ? "text-[10px]" : "text-[11px] lg:hidden"
        }`}
      >
        <span>
          Each scan costs {cost.toLocaleString()} Green
          {costTierLabel ? <span className="text-ink-600"> · {costTierLabel}</span> : null}
        </span>
        <span className="text-ink-700">|</span>
        {VAULT_PRIZES.map((p) => (
          <span key={p.key} className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ background: `rgb(${p.rgb})` }} />
            <span className="text-ink-300">{p.label.replace(" Diamond", "")}</span>
            <span className="tabular-nums text-ink-500">{(p.prob * 100).toFixed(0)}%</span>
          </span>
        ))}
      </div>
    </div>
  );

  return (
    <>
      {/* Compact hosts (the Live Room DEX drawer) get the chamber ALONE, filling
          whatever height they give it; /diamonds keeps the three-bubble grid. */}
      {compact ? (
        chamberBubble
      ) : (
        // Rails are bounded-fluid, not fixed: 380px+400px of hard rail crushed
        // the CENTER chamber (the page's primary interactive) to ~148px at a
        // 1280 viewport. Maxes keep the wide layout byte-identical (380/400
        // resolve whenever there's room); mins keep the chamber >=336px — it
        // holds the 224px scanner visual — down to ~1150px viewports.
        <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(216px,380px)_minmax(336px,1fr)_minmax(236px,400px)]">
          {rarityBubble}
          {chamberBubble}
          {recentBubble}
        </div>
      )}
      <PostModal
        open={postOpen}
        onClose={() => setPostOpen(false)}
        onPost={postResultToFeed}
        onQuote={() => setQuoteOpen(true)}
        onReact={onReactToResult}
      />
      {/* PostModal "Quote Post" → the shared quote composer over the scan result. */}
      {quoteOpen && result ? (
        <DiamondShareQuoteModal
          subject={{
            title: result === "nothing" ? "Sigma Vault scan" : `${TIERS[result].label} — Vault scan`,
            subtitle: "The Vault · Sigma Diamonds",
            emoji: "💎",
            message: resultShareText() ?? "",
          }}
          heading="Quote your scan result"
          onClose={() => setQuoteOpen(false)}
          onDone={() => flashShareNotice("Quote posted")}
        />
      ) : null}
      {/* Post/Quote feedback pill — the CollectionShareMenu notice grammar. */}
      {shareNotice
        ? createPortal(
            // bottom-6 puts the pill under the ~68px BottomMobileNav below lg.
            <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[320] flex justify-center px-4 max-lg:bottom-[calc(5rem_+_env(safe-area-inset-bottom))]" role="status">
              <div className="rounded-full border border-ink-700 bg-ink-800 px-4 py-2 text-sm font-semibold text-white shadow-2xl">
                {shareNotice}
              </div>
            </div>,
            document.body
          )
        : null}
      {/* Clip Studio in reaction mode — opened from the Post modal's React
          option. Lazy: nothing mounts until the first open. */}
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
      <VaultScanConfirmModal
        open={confirmOpen}
        cost={cost}
        costTierLabel={costTierLabel}
        balance={balanceKnown ? balance : null}
        onConfirm={() => {
          setConfirmOpen(false);
          activate();
        }}
        onClose={() => setConfirmOpen(false)}
      />
    </>
  );
}

function PanelTitle({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-green-300/70">
      <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
      {children}
      <span className="ml-1 h-px flex-1 bg-green-400/15" />
    </div>
  );
}

// "Post" result action → a small modal offering Post, Quote Post or React. Matches the
// app's modal vocabulary (portal, blurred backdrop, pop-in card, Escape + scroll
// lock). All three options are real: Post posts the share line straight to the feed
// (onPost → POST /api/posts), Quote Post opens the quote composer (onQuote), and
// React opens the Clip Studio over the result (via onReact).
const POST_OPTIONS: { icon: LucideIcon; label: string; sub: string }[] = [
  { icon: PenSquare, label: "Post", sub: "Share it straight to your feed" },
  { icon: Quote, label: "Quote Post", sub: "Add your own commentary" },
  { icon: PictureInPicture2, label: "React", sub: "Camera reaction — green screen / PiP" },
];

function PostModal({
  open,
  onClose,
  onPost,
  onQuote,
  onReact,
}: {
  open: boolean;
  onClose: () => void;
  /** The Post option — posts the share line straight to the feed. */
  onPost: () => void;
  /** The Quote Post option — opens the quote composer over the share line. */
  onQuote: () => void;
  /** The React option — opens the Clip Studio in reaction mode over the scan result. */
  onReact: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share your scan result"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="animate-sigma-overlay-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />
      <div className="animate-sigma-pop-in relative w-full max-w-[340px] overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 p-5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
        >
          <X size={18} />
        </button>
        <h3 className="text-[15px] font-bold text-white">Share to your feed</h3>
        <p className="mt-1 text-[12px] text-ink-400">Show the world your scan result.</p>
        <div className="mt-4 flex flex-col gap-2">
          {POST_OPTIONS.map((o) => (
            <button
              key={o.label}
              type="button"
              onClick={() => {
                onClose();
                if (o.label === "React") onReact();
                else if (o.label === "Quote Post") onQuote();
                else onPost();
              }}
              className="flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-850 px-3.5 py-3 text-left transition hover:border-white/20 hover:bg-ink-800 active:scale-[0.99]"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/5 text-green-300">
                <o.icon size={16} />
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-bold text-white">{o.label}</span>
                <span className="block text-[11px] text-ink-400">{o.sub}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}

// VaultScanConfirmModal — the "Are you sure?" gate before a scan, so Green Diamonds are
// never burned by an accidental click. Mirrors PostModal's portal/backdrop/Escape/
// scroll-lock; styled in the Vault's green so it reads as part of the chamber. Confirm
// runs the scan (debits the cost); Cancel / backdrop / Esc back out with nothing spent.
function VaultScanConfirmModal({
  open,
  cost,
  costTierLabel,
  balance,
  onConfirm,
  onClose,
}: {
  open: boolean;
  /** The server-resolved, badge-tiered price for THIS viewer. */
  cost: number;
  costTierLabel?: string;
  /** null = the host surface could not read the viewer's balance. The "balance after
   *  scan" row then reads "—" rather than inventing a before/after pair. */
  balance: number | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  const after = balance === null ? null : balance - cost;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm Vault scan"
    >
      <button
        type="button"
        aria-label="Cancel"
        onClick={onClose}
        className="animate-sigma-overlay-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />
      <div className="animate-sigma-pop-in relative w-full max-w-[360px] overflow-hidden rounded-2xl border border-green-400/25 bg-ink-900 p-5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-28"
          style={{ background: "radial-gradient(70% 100% at 50% 0%, rgba(74,222,128,0.18), transparent 70%)" }}
        />
        <div className="relative">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-green-400/12 text-green-300 ring-1 ring-inset ring-green-400/30">
            <Gem size={26} />
          </div>
          <h3 className="mt-4 text-center text-[17px] font-extrabold text-white">
            Activate the scanner?
          </h3>
          <p className="mx-auto mt-1.5 max-w-[290px] text-center text-[13px] leading-snug text-ink-300">
            This spends{" "}
            <span className="font-bold text-green-300">{cost.toLocaleString()} Green Diamonds</span>{" "}
            to run one Vault scan. Diamonds are burned whether or not you reveal a collectible.
          </p>
          {/* Which rate this viewer is on — the scan endpoint charges from the same badge
              resolution, so this is the price that will actually be debited. */}
          {costTierLabel ? (
            <p className="mt-1 text-center font-mono text-[10px] uppercase tracking-[0.16em] text-green-300/60">
              {costTierLabel}
            </p>
          ) : null}
          <div className="mt-4 flex items-center justify-between rounded-xl bg-ink-800/60 px-4 py-3 text-[12px] ring-1 ring-inset ring-white/5">
            <span className="text-ink-400">Balance after scan</span>
            <span className="inline-flex items-center gap-1.5 font-bold tabular-nums text-white">
              {balance === null || after === null ? (
                // Balance unknown on this surface — say so instead of showing "0 → 0".
                <span className="text-ink-400">Unknown</span>
              ) : (
                <>
                  <span className="text-ink-500 line-through">{balance.toLocaleString()}</span>
                  <span className="text-green-300">→</span>
                  <span>{after.toLocaleString()}</span>
                </>
              )}
              <Gem size={13} className="text-green-300" />
            </span>
          </div>
          <div className="mt-5 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-xl bg-ink-800 text-[14px] font-semibold text-ink-200 ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="h-11 flex-[1.3] rounded-xl border border-green-400/40 bg-green-400/15 text-[14px] font-extrabold uppercase tracking-wide text-green-200 transition hover:bg-green-400/25 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
            >
              Scan for {cost}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// The terminal scan log. During "typing" it types each SCAN_LINE out character by
// character with a single blinking cursor that drops to the next line (top-down:
// first line at the top, building downward); once done it calls onTypingDone. In
// "linesOut" the whole log cross-fades away. aria-hidden — the outcome is announced
// via the parent's live region.
//
// The cursor is derived from ELAPSED TIME (not one timer per char) off the shared
// scan clock, so the typing stays time-accurate even when a background tab throttles
// the timer. State is committed only when the cursor actually moves, and the log
// scroller is re-pinned to the bottom only when a LINE is added — the active line
// stays visible once the lines overflow the stage (they sit at the top until then)
// without paying a forced synchronous layout per character.
function ScanConsole({
  outcome,
  phase,
  compact = false,
  onTypingDone,
}: {
  outcome: VaultOutcome;
  phase: "typing" | "linesOut";
  /** In-panel host — tighter padding and a shorter reserved bottom band. */
  compact?: boolean;
  onTypingDone: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  const startRef = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef(onTypingDone);
  doneRef.current = onTypingDone;
  // The cursor position already COMMITTED to state, packed as line*1e4+chars. The clock
  // ticks faster than characters appear (and does not stop during the between-line
  // gaps), so this gates the commit: `elapsed` only enters state when the rendered
  // position actually moves. Everything downstream reads `elapsed` exactly as before.
  const shownRef = useRef(-1);

  useEffect(() => {
    if (phase !== "typing") return;
    startRef.current = performance.now();
    shownRef.current = -1;
    setElapsed(0);
    let stop = () => {};
    stop = subscribeScanClock((now) => {
      const e = now - startRef.current;
      if (e >= TYPE_TOTAL_MS) {
        stop();
        setElapsed(TYPE_TOTAL_MS);
        doneRef.current();
        return;
      }
      const p = typingPosition(e);
      const key = p.line * 10000 + p.chars;
      if (key === shownRef.current) return;
      shownRef.current = key;
      setElapsed(e);
    });
    return () => stop();
  }, [phase]);

  const pos = phase === "typing" ? typingPosition(elapsed) : { line: SCAN_LINES.length, chars: 0, done: true };
  const visibleCount = phase === "typing" ? Math.min(pos.line + 1, SCAN_LINES.length) : SCAN_LINES.length;
  // The one line still being typed (-1 = none: the scan is done, or we are fading out).
  // Everything before it is finished text and never changes again.
  const activeLine = phase === "typing" && !pos.done && pos.line < SCAN_LINES.length ? pos.line : -1;
  const doneCount = activeLine >= 0 ? activeLine : visibleCount;

  // The finished lines are static, so build them once per COMPLETED LINE (21 times)
  // rather than once per character (626 times) — a per-character commit then
  // reconciles one <div>, not the whole log.
  const doneLines = useMemo(
    () =>
      SCAN_LINES.slice(0, doneCount).map((text, i) => (
        <div key={i} className="whitespace-pre text-green-300/90">
          <span className="mr-1.5 text-green-400/45">›</span>
          {text}
        </div>
      )),
    [doneCount]
  );

  // Keep the newest line in view once the log overflows (no-op while it fits → the
  // lines stay anchored to the top, so typing reads top-down). Depends on the LINE
  // COUNT, not on every render: the lines are `whitespace-pre` (never wrap), so
  // scrollHeight can only change when a line is added. Without the dependency this
  // read-then-write forced a synchronous layout on every character.
  useLayoutEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [visibleCount]);

  return (
    <div
      aria-hidden
      className={`absolute inset-x-0 top-0 z-10 flex flex-col ${
        compact ? "bottom-[74px] px-4 py-2.5" : "bottom-24 px-5 py-4 lg:px-9 lg:py-6"
      } ${phase === "linesOut" ? "animate-sigma-fade-out" : ""}`}
    >
      <div className="mb-2 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.2em] text-green-300/55">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400 motion-reduce:animate-none" />
          Quantum Scan Log
        </span>
        <span className="tabular-nums">
          {visibleCount}/{SCAN_LINES.length}
        </span>
      </div>
      {/* scroller pinned to the bottom on overflow; lines flow top-down */}
      <div
        ref={logRef}
        className={`flex-1 overflow-hidden font-mono leading-[1.55] ${
          compact ? "text-[10px]" : "text-[11px] max-[360px]:text-[10px] lg:text-[12.5px]"
        }`}
      >
        <div className="flex flex-col gap-[3px]">
          {doneLines}
          {activeLine >= 0 && (
            <div key={activeLine} className="whitespace-pre text-green-300/90">
              <span className="mr-1.5 text-green-400/45">›</span>
              {SCAN_LINES[activeLine].slice(0, pos.chars)}
              <span className="ml-0.5 animate-sigma-caret text-green-200">▋</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// The Hold-Potential meter. During the typing scan it fills in real time toward the
// outcome's score (the % counting up); once the scan finishes it LOCKS at the final
// percentage, and at the reveal it reads "Max AI Analysis Complete". Self-contained (its
// own elapsed state, off the shared scan clock) so its ticks don't re-render the whole
// Vault, and time-driven (performance.now) so it stays accurate under background-tab
// throttling. A premium bar:
// gradient fill + glow + glassy top highlight + a glowing scan-head + a shimmer sweep.
function HoldPotentialMeter({
  phase,
  pct,
  rgb,
  compact = false,
}: {
  phase: Phase;
  pct: number;
  rgb: string;
  /** In-panel host — sits tighter to the chamber floor, no `lg:` upscale. */
  compact?: boolean;
}) {
  const [elapsed, setElapsed] = useState(0);
  const startRef = useRef(0);
  // The bar renders one INTEGER percent, which moves ~5×/second at most — so commit
  // `elapsed` only when that integer changes, not on every tick. `pct` is read through
  // a ref because it flips mid-scan (neutral "analyzing" target → the server's real
  // score) and the gate has to be judged against the current target.
  const pctRef = useRef(pct);
  pctRef.current = pct;
  const shownRef = useRef(-1);

  useEffect(() => {
    if (phase !== "typing") return;
    startRef.current = performance.now();
    shownRef.current = -1;
    setElapsed(0);
    let stop = () => {};
    stop = subscribeScanClock((now) => {
      const e = Math.min(now - startRef.current, TYPE_TOTAL_MS);
      const next = Math.round(pctRef.current * Math.min(1, e / TYPE_TOTAL_MS));
      if (next !== shownRef.current) {
        shownRef.current = next;
        setElapsed(e);
      }
      if (e >= TYPE_TOTAL_MS) stop();
    });
    return () => stop();
  }, [phase]);

  // Ramp to pct over the typing duration; locked at pct once typing is done.
  const progress = phase === "typing" ? Math.min(1, elapsed / TYPE_TOTAL_MS) : 1;
  const current = Math.round(pct * progress);
  const complete = phase === "result";
  const dampened = rgb === MUTED; // the locked "No Anomaly" (non-win) state — drop the celebratory white flourishes

  return (
    <div
      className={`absolute inset-x-0 z-20 mx-auto flex w-full max-w-[340px] flex-col px-6 ${
        compact ? "bottom-2 gap-1" : "bottom-5 gap-1.5"
      }`}
    >
      <div className="text-center font-mono text-[9.5px] uppercase tracking-[0.22em] text-ink-400">
        {complete ? "✓ Max AI Analysis Complete" : "Max AI · Scanning…"}
      </div>
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-300">Hold Potential</span>
        <span
          className={`font-mono font-extrabold tabular-nums ${compact ? "text-[13px]" : "text-[15px] lg:text-[17px]"}`}
          style={{ color: `rgb(${rgb})`, textShadow: `0 0 14px rgba(${rgb},0.7)` }}
        >
          {current}%
        </span>
      </div>
      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-ink-800 ring-1 ring-inset ring-white/10">
        <div aria-hidden className="absolute inset-0 rounded-full" style={{ background: `rgba(${rgb},0.06)` }} />
        <div
          className="absolute inset-y-0 left-0 overflow-hidden rounded-full"
          style={{
            width: `${Math.max(current, 0)}%`,
            background: `linear-gradient(90deg, rgba(${rgb},0.5), rgb(${rgb}))`,
            boxShadow: `0 0 14px rgba(${rgb},0.8), inset 0 1px 0 rgba(255,255,255,0.4)`,
            transition: "width 90ms linear",
          }}
        >
          {!dampened && (
            <div
              aria-hidden
              className="sigma-bond-shimmer absolute inset-y-0 left-0 w-1/2"
              style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.6), transparent)" }}
            />
          )}
        </div>
        {current > 1 && !dampened && (
          <div
            aria-hidden
            className="absolute inset-y-0 w-[3px] rounded-full bg-white/90"
            style={{ left: `calc(${current}% - 2px)`, boxShadow: "0 0 10px 1px rgba(255,255,255,0.9)" }}
          />
        )}
        {/* segment dividers — reads as a measured instrument, not a plain fill */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          {Array.from({ length: 9 }, (_, i) => (
            <span
              key={i}
              className="absolute inset-y-0 w-px"
              style={{ left: `${(i + 1) * 10}%`, background: "rgba(8,18,12,0.5)" }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ─── Vault ambient motes ───────────────────────────────────────
 * A few slow-drifting green particles inside the chamber — subtle life
 * during idle + scanning. Reduced-motion renders them static + faint. */
function VaultMotes({ reduced }: { reduced: boolean }) {
  // Deterministic positions so they don't reshuffle each render.
  const motes = Array.from({ length: 9 }, (_, i) => {
    const s1 = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1);
    const s2 = Math.abs((Math.sin(i * 78.233) * 12543.21) % 1);
    const s3 = Math.abs((Math.sin(i * 39.425) * 26251.4) % 1);
    // Rounded so the SSR + client strings are byte-identical (no hydration diff).
    return {
      left: Number((12 + s1 * 76).toFixed(2)),
      top: Number((18 + s2 * 64).toFixed(2)),
      size: Number((2 + s3 * 2.5).toFixed(2)),
      dur: Number((5 + s2 * 5).toFixed(2)),
      delay: Number((s1 * 5).toFixed(2)),
    };
  });
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {motes.map((m, i) => (
        <span
          key={i}
          className={reduced ? "absolute rounded-full" : "animate-vault-mote absolute rounded-full"}
          style={{
            left: `${m.left}%`,
            top: `${m.top}%`,
            width: m.size,
            height: m.size,
            background: "rgba(134,239,172,0.8)",
            boxShadow: "0 0 6px 1px rgba(74,222,128,0.7)",
            opacity: reduced ? 0.3 : undefined,
            animationDuration: `${m.dur}s`,
            animationDelay: `${m.delay}s`,
          }}
        />
      ))}
    </div>
  );
}

// Speculative floor-price trend (demo data) — fills the bottom half of the Rarity
// Table bubble: THREE lines, one per tier (Gold / Blue / Green), each that tier's
// floor over time, on a shared axis (Gold highest → Green lowest). The 1H/6H/24H
// range (lifted to the parent so the toggle can sit below the card) zooms to the
// recent tail. A ⋯ share menu (top-right) carries Post / Quote Post / Send via DM.
export type FloorRange = "1H" | "6H" | "24H";

// Per-tier 24H series (Gold dearest → Green cheapest); shorter ranges slice the
// tail. Fixture data: the chart renders only with the viewer's demo switch on
// (otherwise FloorChartEmpty until real floor trades feed it).
const FLOOR_24H: Record<DiamondTier, number[]> = {
  gold: [3.2, 3.35, 3.28, 3.5, 3.7, 3.62, 3.85, 4.0, 3.92, 4.15, 4.3, 4.22, 4.5, 4.7, 4.85, 5.1],
  blue: [1.7, 1.78, 1.74, 1.86, 1.98, 1.92, 2.08, 2.18, 2.12, 2.28, 2.4, 2.34, 2.52, 2.66, 2.78, 2.9],
  green: [0.85, 0.9, 0.88, 0.97, 1.06, 1.02, 1.14, 1.22, 1.18, 1.3, 1.4, 1.36, 1.5, 1.6, 1.65, 1.7],
};
const RANGE_POINTS: Record<FloorRange, number> = { "1H": 6, "6H": 10, "24H": 16 };

// The honest stand-in for the floor chart (demo switch off): the same
// container + title grammar as FloorChart, no fabricated series — just the
// DiamondsRail-style empty note until real Market trades feed the chart.
function FloorChartEmpty() {
  return (
    <div className="mt-[18px] flex flex-1 flex-col rounded-xl border border-white/5 bg-white/[0.02] p-3.5">
      <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-500">
        Floor Price
      </span>
      <p className="flex flex-1 items-center py-10 text-sm text-ink-500">
        No floor data yet — Market trades will chart here.
      </p>
    </div>
  );
}

function FloorChart({ range }: { range: FloorRange }) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: fcSolUsd } = useSolUsd();
  const n = RANGE_POINTS[range];
  const lines = TIER_LIST.map((t) => ({ tier: t.tier, rgb: t.rgb, short: t.short, data: FLOOR_24H[t.tier].slice(-n) }));
  // Share menu "React" → Clip Studio in reaction mode over the current floors,
  // rendered as a quote card (state-held so the source reference stays stable).
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(null);
  // The one-line floors summary — shared by React, Post/Quote Post and Send via DM.
  const floorsLine = `Diamond floors (${range}) — ${lines
    .map(
      (l) =>
        `${l.short} ${
          fcSolUsd != null
            ? `$${(l.data[l.data.length - 1] * fcSolUsd).toFixed(0)}`
            : "—"
        }`
    )
    .join(" · ")}`;
  const onReact = () =>
    setReactSource(
      makeReactionSource({
        id: "diamond-floor-chart",
        title: "Diamond floor prices",
        postText: floorsLine,
        author: { username: "you" },
      })
    );
  const W = 220;
  const H = 80;
  const all = lines.flatMap((l) => l.data);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const yFor = (v: number) => H - 6 - ((v - min) / (max - min || 1)) * (H - 12);
  // Every line shares the bottom-left origin (0, H) and fans out across the width.
  const pathFor = (arr: number[]) =>
    `M0 ${H} ` +
    arr.map((v, i) => `L${(((i + 1) / arr.length) * W).toFixed(1)} ${yFor(v).toFixed(1)}`).join(" ");

  return (
    <div className="mt-[18px] flex flex-1 flex-col rounded-xl border border-white/5 bg-white/[0.02] p-3.5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-500">
          Floor Price · Speculative
        </span>
        <DiamondActionsMenu
          items={SHARE_MENU_ITEMS}
          share={{
            title: "Diamond floor prices",
            subtitle: `Speculative floors · ${range}`,
            emoji: "💎",
            message: floorsLine,
          }}
          onReact={onReact}
        />
      </div>
      {/* tier legend — a small tier-coloured diamond per line */}
      <div className="mt-1.5 flex items-center gap-3">
        {lines.map((l) => (
          <span key={l.tier} className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-300">
            <Gem size={12} className="shrink-0" style={{ color: `rgb(${l.rgb})` }} />
            {l.short}
          </span>
        ))}
      </div>
      {/* chart body — lines (left) + per-tier current-floor SOL labels (right) */}
      <div className="relative mt-2 min-h-[80px] flex-1">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="absolute inset-y-0 left-0 h-full"
          style={{ width: "calc(100% - 56px)" }}
        >
          {lines.map((l) => (
            <path
              key={l.tier}
              d={pathFor(l.data)}
              fill="none"
              stroke={`rgb(${l.rgb})`}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {lines.map((l) => {
          const last = l.data[l.data.length - 1];
          return (
            <span
              key={l.tier}
              className="absolute right-0 -translate-y-1/2 whitespace-nowrap text-[10px] font-bold tabular-nums"
              style={{ top: `${(yFor(last) / H) * 100}%`, color: `rgb(${l.rgb})` }}
            >
              {fcSolUsd != null ? `$${(last * fcSolUsd).toFixed(0)}` : "—"}
            </span>
          );
        })}
      </div>
      {/* Clip Studio in reaction mode — opened from the share menu's React
          item. Lazy: nothing mounts until the first open. */}
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
    </div>
  );
}
