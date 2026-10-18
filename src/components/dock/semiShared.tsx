"use client";

// semiShared — the LOCKED semi-expanded modal's layout blocks, shared by all
// three variants (Token 🔒 2026-08-22 @ bab9c89, Pre-sale, Predictions).
//
// Every block here is PURE PRESENTATION extracted verbatim from
// DockTokenSemiRedesign's JSX: same tags, same classes, same data-testids,
// same inline styles. The token view was re-pointed at these blocks with a
// DOM-signature diff guard (tags/classes/testids/styles before vs after), so
// the locked design did not move; the other two variants compose the SAME
// blocks with their own content, which is how "match the token design as
// closely as possible" is enforced rather than approximated.
//
// Rules:
//   • No DATA hooks in here — blocks take ReactNodes / handlers only.
//     (Local UI state is fine and present: the callout drawer's draft
//     text and the band countdown's ticking clock. Fetching is not.)
//   • Changing a block changes all three variants: that is the point.
//   • Variant-specific chrome (chart, lists, tickets, bolt logic) stays in
//     the variant files.

import { type ReactNode, useEffect, useState } from "react";
import {
  Bell,
  Maximize2,
  Megaphone,
  Share,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LiveActionBar } from "@/components/liveroom/chrome/LiveActionBar";
import { SevenSegLCD } from "@/components/cuecards/SevenSegLCD";

/* ── Shared chrome tokens ───────────────────────────────────────────── */

/** The modal's one control chrome: ⤢ / ✕ / share / bell / drawer ✕. */
export const SEMI_CTRL =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white";

/** Hollow rounded-square toggle chrome (bell / band ⇄) — off / on. */
export const SEMI_TOGGLE_OFF =
  "border-ink-700 bg-ink-900/60 text-ink-300 hover:bg-white/10 hover:text-white";
export const SEMI_TOGGLE_ON = "border-green-300 bg-green-400/20 text-green-300";
/** Hollow rounded-square toggle, AMBER on — the watchlist star's lit
 *  state. SEMI_TOGGLE_ON's exact grammar (border-N-300 · bg-N-400/20 ·
 *  text-N-300) in amber rather than green, so the lit star is the same
 *  CONTROL as the lit bell beside it, one hue apart — and amber-300 is
 *  the hue HeaderGridIcon's `tone="yellow"` already gives a starred token
 *  in the full trade view, so the two surfaces agree on "watched". */
export const SEMI_TOGGLE_ON_YELLOW =
  "border-amber-300 bg-amber-400/20 text-amber-300";

/** The TAB-STRIP row's 24px box for the same hollow toggle.
 *
 *  Why a second size rather than reusing the 28px banner box: the strip's
 *  own tab buttons measure 24px (text-[11px] + py-1), so dropping a 28px
 *  control onto that eyeline would grow the row by 4px and push the locked
 *  151px bubble — and everything under it — down. Same border, same radius,
 *  same tones; one size down. Compose with SEMI_TOGGLE_OFF / _ON /
 *  _ON_YELLOW exactly as the 28px bell does. */
export const SEMI_TOGGLE_SM =
  "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition-colors";

/** The quick-toggle pair's face (BUY/SELL, YES/NO): 38px, borderless. */
export const SEMI_PAIR_BTN =
  "h-[38px] rounded-lg px-6 text-[12px] font-extrabold uppercase tracking-wide transition";

const SEMI_NOOP = () => {};

/* ── ⤢ Expand ───────────────────────────────────────────────────────── */

/** ⤢ Expand — the SECOND click: lands on the full V2 view. */
export function ExpandButton({ onExpand }: { onExpand: () => void }) {
  return (
    <button
      type="button"
      data-testid="dock-semi-expand"
      aria-label="Expand to the full view"
      title="Expand"
      onClick={onExpand}
      // h-7, not h-8 (round 43): it has to clear the 36px hero band, which
      // clips its overflow. Still a 28px hit target with a 16px glyph.
      className={SEMI_CTRL}
    >
      <Maximize2 className="h-4 w-4" />
    </button>
  );
}

/* ── 1. Banner + avatar header ──────────────────────────────────────── */

export function SemiBannerHeader({
  bannerUrl,
  bannerIsVideo,
  bannerPoster,
  bannerOverlay,
  onShare,
  shareLabel,
  onExpand,
  onClose,
  isLive,
  liveLabel,
  onLive,
  avatar,
  title,
  meta,
  right,
}: {
  bannerUrl: string | null | undefined;
  bannerIsVideo: boolean;
  /** Poster for a video banner (ad creatives carry one); omitted by the
   *  token view → the <video> renders exactly as before. */
  bannerPoster?: string | null;
  /** Rendered INSIDE the banner box, over the media and under the controls
   *  (e.g. the Predictions variant's bottom scrim). Omitted by the token
   *  view → nothing rendered. */
  bannerOverlay?: ReactNode;
  onShare: () => void;
  shareLabel: string;
  /** ⤢ Expand to the fully expanded modal. MODAL RULES (founder
   *  2026-08-23): only LIVE tokens (including graduated ex-pre-sales) have
   *  a fully expanded view — Prediction Markets and Pre-sales are
   *  semi-expanded ONLY, so those variants omit this and no ⤢ renders. */
  onExpand?: () => void;
  onClose?: () => void;
  /** The subject's creator / a member is live right now. */
  isLive: boolean;
  liveLabel: string;
  onLive: () => void;
  /** The 96px art (Avatar or glyph fallback) — the header wraps it. */
  avatar: ReactNode;
  /** Contents of the title row (name span + age + chip). */
  title: ReactNode;
  /** Contents of the meta line under the title. */
  meta: ReactNode;
  /** The right cluster: bell + Follow⇄Subscribe. */
  right: ReactNode;
}) {
  return (
    <div className="shrink-0 px-2">
      <div className="relative w-full overflow-hidden rounded-2xl border border-white/10 bg-ink-800 aspect-[3/1]">
        {bannerUrl ? (
          bannerIsVideo ? (
            <video
              src={bannerUrl}
              poster={bannerPoster ?? undefined}
              autoPlay
              muted
              loop
              playsInline
              aria-hidden
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={bannerUrl}
              alt=""
              aria-hidden
              className="absolute inset-0 h-full w-full object-cover"
            />
          )
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-ink-700 to-ink-900" />
        )}
        {bannerOverlay}
        {/* Share / send (round 37) — the banner's top-left: rounded-square,
            the ✕'s exact chrome so the banner's controls read as one set.
            GLYPH (founder 2026-10-09): lucide `Share` — the standard share
            arrow, an upward arrow over a horizontal line. It used to be
            `SquareArrowOutUpRight`, lucide's EXTERNAL-LINK glyph (a
            three-sided box with an arrow leaving the corner), which is the
            family this codebase deliberately reserves for real outbound
            links — Solscan, the pair's aggregator page, the launch link
            tiles — so the button read "open this somewhere else" rather
            than "share this". One edit, four modals: token, pre-sale,
            prediction and NFT all mount THIS header, and it also settles a
            disagreement with the full trade view, which already draws
            `Share` at the same 14px (TradeViewV2's Share · Call line). */}
        <div className="absolute left-2 top-2">
          <button
            type="button"
            onClick={onShare}
            aria-label={shareLabel}
            title={shareLabel}
            data-testid="dock-semi-share"
            className={SEMI_CTRL}
          >
            <Share size={14} />
          </button>
        </div>
        {/* ⤢ + ✕ overlay the banner's top-right; the ✕ wears the exact
            chrome ExpandButton ships so the pair reads as one control set. */}
        <div className="absolute right-2 top-2 flex items-center gap-2">
          {onExpand && <ExpandButton onExpand={onExpand} />}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close"
              className={SEMI_CTRL}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
      {/* Stagger band — avatar half over the banner edge (h-24, -mt-12),
          name to its RIGHT below the banner, bell + Follow ⇄ Subscribe at
          the band's right directly below the banner. The band is 50px,
          avatar-driven; anything extra in the name column must stay
          absolute or the avatar shifts. */}
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-end gap-3">
          <div className="relative -mt-12 ml-2 shrink-0">
            <div className="relative rounded-2xl border border-white/10">
              {/* Round 36: while live, the art wears a green glowing,
                  pulsating rounded-square ring (a separate overlay so the
                  art itself never fades). */}
              {isLive && (
                <span
                  aria-hidden
                  data-testid="dock-semi-avatar-live-ring"
                  className="pointer-events-none absolute -inset-[3px] z-10 animate-pulse rounded-[12px] border-2 border-green-400"
                  style={{
                    boxShadow:
                      "0 0 16px rgba(74,222,128,0.8), 0 0 4px rgba(74,222,128,0.9), inset 0 0 8px rgba(74,222,128,0.35)",
                  }}
                />
              )}
              {avatar}
            </div>
          </div>
          <div
            // relative = the LIVE pill's anchor (round 36); the title
            // itself never moves, live or not.
            className="relative min-w-0 pb-0.5"
          >
            {/* LIVE pill (round 16 → moved round 36, −40px): above the
                title, right of the avatar, inside the banner's bottom edge.
                Borderless black-gradient rectangle, pulsating green dot; one
                click flips the docking station to the live room. */}
            {isLive && (
              <div className="absolute left-0 -top-[40px] z-10">
                <button
                  type="button"
                  onClick={onLive}
                  data-testid="dock-semi-live-pill"
                  aria-label={liveLabel}
                  title={liveLabel}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-gradient-to-r from-black/90 to-black/55 px-2.5 text-[10px] font-extrabold uppercase tracking-wider text-white transition hover:from-black hover:to-black/70 active:scale-95"
                >
                  <span className="relative flex h-2 w-2" aria-hidden>
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-green-400" />
                  </span>
                  LIVE
                </button>
              </div>
            )}
            <h1 className="flex min-w-0 items-center gap-2 text-xl font-bold leading-tight">
              {title}
            </h1>
            <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] font-extrabold leading-tight">
              {meta}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-start pt-2 pr-1">
          {right}
        </div>
      </div>
    </div>
  );
}

/** The reminder bell — hollow rounded-square; left of Follow. */
export function SemiReminderBell({
  remind,
  onToggle,
  testid = "dock-semi-header-bell",
  subject = "this creator",
}: {
  remind: boolean;
  onToggle: () => void;
  testid?: string;
  subject?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={remind}
      aria-label={
        remind ? "Reminders on — tap to turn off" : `Remind me about ${subject}`
      }
      title={remind ? "Reminders on" : "Remind me"}
      data-testid={testid}
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors",
        remind ? SEMI_TOGGLE_ON : SEMI_TOGGLE_OFF
      )}
    >
      <Bell size={14} fill={remind ? "currentColor" : "none"} />
    </button>
  );
}

/* ── 2. Tab strip + the fixed 151px bubble ──────────────────────────── */

export function SemiTabStrip<K extends string>({
  tabs,
  active,
  onChange,
  right,
  children,
}: {
  tabs: ReadonlyArray<readonly [K, string]>;
  active: K;
  onChange: (k: K) => void;
  /** ◆ + ♥ cluster (or the variant's equivalent). */
  right: ReactNode;
  /** The active tab's body — lives in the fixed 151px hairline box. */
  children: ReactNode;
}) {
  return (
    <div className="mx-2 shrink-0">
      {/* Tab buttons live OUTSIDE the box (round 5): the hairline encloses
          just the metrics list below them. */}
      <div className="flex items-center justify-between px-2 py-1.5">
        <div className="flex items-center gap-1">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => onChange(key)}
              aria-pressed={active === key}
              className={cn(
                "rounded-lg border px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide transition",
                active === key
                  ? "border-ink-700 bg-white/[0.06] text-white"
                  : "border-transparent text-ink-400 hover:text-ink-200"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-2.5 pr-1">{right}</div>
      </div>
      {/* The fixed 151px box is what keeps this section short, and it
          NEVER changes height (round 11). */}
      <div className="h-[151px] min-h-0 overflow-hidden rounded-xl border border-white/10">
        {children}
      </div>
    </div>
  );
}

/* ── The button band ─────────────────────────────────────────────────── */

export function SemiBand({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div
      className="mx-2 flex h-10 shrink-0 items-center justify-between gap-3"
      data-testid="dock-semi-button-band"
    >
      {left}
      <div className="flex shrink-0 items-center gap-3">{right}</div>
    </div>
  );
}

/* ── The chart box + its drawers ────────────────────────────────────── */

/** The flex-1 hairline box the chart lives in; drawers are its children. */
export function SemiChartBox({ children }: { children: ReactNode }) {
  return (
    <div className="relative mx-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-white/10">
      {children}
    </div>
  );
}

/** A bottom drawer over the chart: the room ChatDrawer's slide, verbatim
 *  (320ms cubic-bezier, inert + pointer-events gating). z 30 = the four
 *  peers; z 35 = a layer over them (trade settings, the quote composer,
 *  and the shared callout drawer). */
export function SemiDrawer({
  open,
  testid,
  z = 30,
  children,
}: {
  open: boolean;
  testid: string;
  z?: 30 | 35;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "absolute inset-0 overflow-hidden",
        z === 35 ? "z-[35]" : "z-30"
      )}
      aria-hidden={!open}
      inert={!open}
      style={{ pointerEvents: open ? "auto" : "none" }}
    >
      {/* ONE SURFACE WITH THE MODAL (founder 2026-10-08, all three semi
          modals). This painted `bg-ink-900` — #0e100e once TwoToneTheme
          remaps it — while the dock shell every one of these modals sits in
          paints DOCK_SURFACE, `bg-ink-800` → #151815. So a drawer slid a
          SECOND, darker tone up over its modal and read as a separate panel.
          Matching the shell makes each drawer continuous with the thing it
          opened from.
          `semi-drawer-flat` carries the one rule the classes above cannot:
          the bodies these drawers borrow bring their own recessed wells.
          See globals.css. */}
      <div
        className="semi-drawer-flat absolute inset-0 flex flex-col bg-ink-800"
        style={{
          transform: open ? "translateY(0)" : "translateY(100%)",
          transition: "transform 320ms cubic-bezier(0.4, 0, 0.2, 1)",
        }}
        data-testid={testid}
      >
        {children}
      </div>
    </div>
  );
}

/* ── The hollow money glyph ──────────────────────────────────────────── */

// Moved to components/icons/HollowDollarIcon so the profile's portfolio
// widget can use the SAME glyph without dragging this file's liveroom
// imports into the profile bundle. Re-exported here: every call site that
// imported it from semiShared still works, and there is one glyph, not two.
export { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
// …and imported for this file's own use (a re-export is not a binding).
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";

/* ── The band countdown (shared 7-seg clock) ────────────────────────── */

/** Ticking countdown state — TOTAL hours (founder: "just hours", no day
 *  roll-over): 117 days reads 2831:59:45. Extracted verbatim from the
 *  prediction modal so the pre-sale band ticks the exact same clock. */
export function useBandCountdown(closesAt: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const ms = Math.max(0, new Date(closesAt).getTime() - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const sec = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { ms, hours: h, clock: `${pad(h)}:${pad(m)}:${pad(sec)}`, closed: ms <= 0 };
}

/** The band's big borderless 7-seg countdown — the prediction modal's
 *  clock, now shared: the pre-sale band mounts it in the pre-sale BLUE
 *  (founder 2026-08-24 "stay on brand"); the market keeps its green. */
export function BandCountdown({
  closesAt,
  color = "rgba(74,222,128,.95)",
  glow = "rgba(74,222,128,.45)",
  closedLabel = "Closed",
  closedClassName = "text-[14px] font-black uppercase tracking-wider text-green-300",
  title,
  ariaSubject,
  suffix,
  testid = "dock-semi-band-countdown",
}: {
  closesAt: string;
  /** SevenSegLCD lit color. */
  color?: string;
  /** Drop-shadow glow color behind the digits. */
  glow?: string;
  closedLabel?: string;
  closedClassName?: string;
  /** Hover title when running; the closed state titles itself. */
  title?: string;
  /** "market" / "pre-sale" — the accessible sentence's subject. */
  ariaSubject?: string;
  /** Rendered right AFTER the digits (founder 2026-08-24: the pre-sale's
   *  blue "RAISE ENDS" / the market's green "MARKET ENDS" caps tag).
   *  Absent → the clock alone, unchanged. */
  suffix?: ReactNode;
  testid?: string;
}) {
  const { hours, clock, closed } = useBandCountdown(closesAt);
  return (
    <div
      className="flex shrink-0 items-center gap-1.5"
      title={
        closed
          ? `This ${ariaSubject ?? "market"} has closed`
          : title ?? `Closes ${new Date(closesAt).toLocaleString()}`
      }
      data-testid={testid}
      aria-label={
        closed
          ? `${ariaSubject ?? "market"} closed`
          : `${hours} hours ${clock.slice(clock.indexOf(":") + 1)} until this ${ariaSubject ?? "market"} closes`
      }
      style={{
        filter: `drop-shadow(0 0 8px ${glow}) drop-shadow(0 1px 3px rgba(0,0,0,.8))`,
      }}
    >
      {closed ? (
        <span className={closedClassName}>{closedLabel}</span>
      ) : (
        <>
          <SevenSegLCD value={clock} color={color} height={22} />
          {suffix}
        </>
      )}
    </div>
  );
}

/* ── The shared CALLOUT drawer (founder 2026-08-23) ─────────────────── */

/** THE callout composer for ALL THREE semi modals — token, pre-sale and
 *  prediction mount this exact drawer (the founder's rule: one shared
 *  component, a bottom slide-up like every other drawer, never a modal).
 *
 *  Layout: header (📣 + title + ✕) · subject line · a labeled THESIS
 *  field · a SMALL rounded-rect Call button, right-aligned — deliberately
 *  not the full-width bar the old composers used.
 *
 *  The draft text is LOCAL UI state (allowed here — it is input chrome,
 *  not data; the no-data-hooks rule above is about fetching). The thesis
 *  is optional: a call stands on its own, commentary is a bonus. Each
 *  variant supplies its own submit path (token/market callout POST). */
export function SemiCalloutDrawer({
  open,
  onClose,
  title,
  subject,
  busy = false,
  onSubmit,
  ctaLabel = "Call",
  z = 35,
  testid = "dock-semi-callout-drawer",
}: {
  open: boolean;
  onClose: () => void;
  /** Header line — `Call $GOAT` / `Call YES on this market`. */
  title: string;
  /** Context line above the field — the token name or market question. */
  subject: string;
  busy?: boolean;
  /** Receives the trimmed thesis; "" is a valid bare call. */
  onSubmit: (thesis: string) => void | Promise<void>;
  ctaLabel?: string;
  z?: 30 | 35;
  testid?: string;
}) {
  const [text, setText] = useState("");
  // A closed drawer drops its draft — reopening starts clean, and a
  // submitted call can never resurface as a stale draft.
  useEffect(() => {
    if (!open) setText("");
  }, [open]);
  return (
    <SemiDrawer open={open} testid={testid} z={z}>
      <div className="flex shrink-0 items-center gap-2 border-b border-ink-800/60 px-3 py-2">
        <Megaphone size={14} className="shrink-0 text-green-300" />
        <div className="min-w-0 flex-1 truncate text-[13px] font-extrabold text-white">
          {title}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close callout"
          title="Close"
          className={SEMI_CTRL}
        >
          <X size={14} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <div className="truncate text-[11.5px] font-bold text-ink-400">
          {subject}
        </div>
        <label
          htmlFor="semi-callout-thesis"
          className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500"
        >
          Thesis
        </label>
        <textarea
          id="semi-callout-thesis"
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 280))}
          rows={4}
          placeholder="Why this call…"
          className="w-full flex-1 resize-none rounded-lg border border-ink-700 bg-ink-800 px-2.5 py-2 text-[12.5px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none"
        />
        <div className="flex shrink-0 items-center justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onSubmit(text.trim())}
            data-testid="semi-callout-submit"
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-green-500 px-4 text-[12px] font-bold text-black transition hover:bg-green-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
          >
            <Megaphone size={13} />
            {busy ? "Calling…" : ctaLabel}
          </button>
        </div>
      </div>
    </SemiDrawer>
  );
}

/** Click-anywhere-outside closes an open drawer (round 20) — z-[25] sits
 *  below the drawers and the action bar (both z-30). */
export function SemiOutsideCatcher({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <button
      type="button"
      aria-label="Close drawer"
      className="absolute inset-0 z-[25] cursor-default"
      onClick={onClose}
    />
  );
}

/* ── 4. The Live Room five-button bar ───────────────────────────────── */

export type SemiBoltState = {
  ticker: string;
  armed: boolean;
  /** Dollars the armed tap spends (USD-first 2026-08-23); null = live
   *  rate pending, the figure is spoken as withheld. */
  amountUsd: number | null;
  mode: "buy" | "sell";
  busy: boolean;
};

/** The footer: chat · Holders · Σ bolt · σ · $ — LiveActionBar with the
 *  modal's slot assignments. 76 = LiveActionBar's ACTION_BAR_PX. */
export function SemiActionBar({
  onChat,
  onHolders,
  holdersActive,
  holdersLabel = "Holders",
  onArm,
  onSigma,
  sigmaActive,
  sigmaLabel = "Creator holdings",
  onDollar,
  dollarLabel = "Open swap",
  bolt,
  onBolt,
  boltRef,
  chatIcon,
  chatLabel,
  chatActive,
  chatDisabled,
}: {
  onChat: () => void;
  /** The chat seat's overrides, passed straight to LiveActionBar — set only
   *  by the token modal for a community without a chat (2026-10-17): the
   *  seat then holds the pre-launch airdrop board, or stands disabled. */
  chatIcon?: React.ReactNode;
  chatLabel?: string;
  chatActive?: boolean;
  chatDisabled?: boolean;
  onHolders: () => void;
  holdersActive: boolean;
  holdersLabel?: string;
  /** Σ tap 1 — arms the bolt (the face swaps to ⚡; tap 2 fires). */
  onArm: () => void;
  onSigma: () => void;
  sigmaActive: boolean;
  sigmaLabel?: string;
  onDollar: () => void;
  dollarLabel?: string;
  bolt: SemiBoltState | null;
  onBolt?: () => void;
  boltRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div className="relative shrink-0" style={{ height: 76 }}>
      <LiveActionBar
        isHost={false}
        micOn={false}
        toggleMic={SEMI_NOOP}
        myRequestPending={false}
        toggleSpeakRequest={SEMI_NOOP}
        // Round 32: the MIC seat is the HOLDERS leaderboard drawer — a
        // Users face (no stage in this modal, so no mic to own).
        onMicClick={onHolders}
        micIcon={<Users size={16} />}
        micSlotLabel={holdersLabel}
        micActive={holdersActive}
        viewMode="AUDIO"
        onOpenChat={onChat}
        chatIcon={chatIcon}
        chatSlotLabel={chatLabel}
        chatActive={chatActive}
        chatDisabled={chatDisabled}
        // Σ's job in THIS modal (round 12): tap 1 arms Quick Buy — the
        // face swaps to the ⚡ — and the bolt's tap 2 fires. No Super Chat.
        onOpenSuperChat={onArm}
        onOpenCreateClip={SEMI_NOOP}
        onOpenPresale={SEMI_NOOP}
        // Round 19: the far-right slot is the ticket drawer — $ face.
        onOpenDecks={onDollar}
        // Founder 2026-08-24: the Holo-style hollow money glyph — all
        // three semi modals; live rooms keep their own icons untouched.
        decksIcon={<HollowDollarIcon size={22} />}
        decksLabel={dollarLabel}
        // Round 24: the PLUS slot is the creator-audit drawer — a lowercase
        // sigma face (the house Σ glyph treatment, no glow).
        plusIcon={
          <span
            className="font-black leading-none select-none text-white"
            style={{
              fontSize: 27,
              lineHeight: 1,
              // σ is an x-height glyph: its ink sits ~0.11em below the
              // em-box centre, so lift it to centre the INK, not the box
              // (measured 2.94px low at 27px before this nudge).
              transform: "translate(0.25px, -0.11em)",
              fontFamily:
                "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
            }}
          >
            σ
          </span>
        }
        plusLabel={sigmaLabel}
        onPlusClick={onSigma}
        plusActive={sigmaActive}
        onEmojiReact={SEMI_NOOP}
        spamMode="off"
        onCycleSpamMode={SEMI_NOOP}
        onHeart={SEMI_NOOP}
        transparent
        bottomInset={0}
        bolt={bolt}
        onBolt={onBolt}
        boltRef={boltRef}
      />
    </div>
  );
}

/** The bolt's report pill — frame-scoped, above the action bar. */
export function SemiBoltNotice({ notice }: { notice: string | null }) {
  if (!notice) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-[46] flex justify-center px-6"
      style={{ bottom: 88 }}
      role="status"
      aria-live="polite"
      data-testid="dock-semi-bolt-notice"
    >
      <div className="max-w-[300px] rounded-xl border border-green-400/35 bg-black/90 px-3 py-2 text-center text-[11px] font-bold leading-snug text-white shadow-[0_6px_24px_rgba(0,0,0,0.7)] backdrop-blur-sm">
        {notice}
      </div>
    </div>
  );
}
