"use client";

import { useDemoMode } from "@/components/beta/DemoModeContext";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Camera,
  Loader2,
  X,
  Radio,
  CandlestickChart,
  Share2,
  Calendar,
  Lock,
  BadgeCheck,
  Coins,
  Sparkles,
  Wallet,
  ChevronDown,
  Globe,
  Heart,
} from "lucide-react";
import { Input, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { MaxAvatar } from "@/components/max/MaxAvatar";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { loadStoredWallet } from "@/lib/wallet/connectWallet";
import { CustomOverlaysField } from "@/components/liveroom/overlays/CustomOverlaysField";
import { LiveAdsField } from "@/components/liveroom/ads/LiveAdsField";
import { useOptionalLiveRoom } from "@/components/liveroom/LiveRoomController";
import {
  TokenLinkField,
  type LinkedToken,
} from "@/components/streams/TokenLinkField";
import { ScheduleWheel, fromKeys } from "@/components/streams/ScheduleWheel";

type RecordOption = "LIVE_ONLY" | "LIVE_AND_RECORD";
type Mode = "NOW" | "SCHEDULE";

/* ── The composer's bottom CTA ──────────────────────────────────────────────
   The button was still the shared <Button> primary: white fill, black text,
   `rounded-full`. Every other commit surface shipped this session (the
   landing "Create account", the auth pages, the Live Spaces controls) is the
   flat green rectangle, so this one read as the odd one out.

   The fix is scoped to the two call sites at the bottom of this file, NOT to
   src/components/ui/Button.tsx: that primitive is used across the whole
   product and restyling its `primary` variant would repaint every button in
   the app. `cn()` is tailwind-merge, so a bg-/text-/rounded- passed through
   className beats the primitive's own primary+md classes, while everything
   the primitive carries (disabled handling, forwarded ref, focus semantics)
   stays exactly as it was.

   Two details that are easy to get wrong:
     • NO shadow utility of any kind in the resting state. "No glow" was
       explicit, and staying free of shadow/ring classes is also what keeps
       computed box-shadow literally "none" — a `shadow-none` class would
       instead compute to three transparent shadow layers, which is not the
       same thing to anything reading the value.
     • The focus ring is WHITE at an offset, copied from the landing/auth
       recipe. A green ring on a green button is invisible; the offset ring
       reads against both the green fill and the near-black dock behind it.
   Height is deliberately unchanged (h-10 from `size="md"`): the collapsed
   composer clears its dock column by ~12px, so growing the CTA to the
   landing's 46px would be paid for out of the no-scroll budget. */
const GREEN_CTA_CLASS = cn(
  "rounded-xl border border-[#22c55e] bg-[#22c55e] font-extrabold text-[#06210f]",
  "hover:border-[#2ecf6d] hover:bg-[#2ecf6d]",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/90 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-900",
  // A disabled green button must not read as "a slightly darker green
  // button" — 50% of #22c55e over the dock is still recognisably green and
  // still looks pressable. So disabled drops the hue entirely for the
  // surface fill + a hairline + a muted label, at full opacity so it reads
  // as a deliberate state rather than a faded one.
  "disabled:border-ink-700 disabled:bg-ink-800 disabled:text-ink-400 disabled:opacity-100"
);

/* The post-creation "Open your live space" button.
 *
 * Deliberately NOT the green CTA. It occupies the exact same slot as the
 * green button, in a different state — so if both were solid green, the one
 * signal that tells a host "your space already exists, this no longer
 * creates anything" would be a text swap alone. Green is also this app's
 * commit colour; re-entering a room that is already live is navigation, not
 * a commit, and spending the loudest colour on it dilutes it on the button
 * that actually does something irreversible. It still leaves the white pill
 * behind — it is the landing's own secondary recipe (hairline, transparent,
 * mint label), so the pair reads as one family with a clear primary. */
const GREEN_GHOST_CLASS = cn(
  "rounded-xl border border-ink-600 bg-transparent font-bold text-[#86efac]",
  "hover:border-[#4ade80]/60 hover:bg-[#22c55e]/10 hover:text-[#bbf7d0]",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#86efac] focus-visible:ring-offset-2 focus-visible:ring-offset-ink-900"
);

/* ── The two utility toggles in the Schedule/Record row ──────────────────
 * Schedule and Record are the same KIND of control — a compact on/off state
 * chip — so they share one recipe rather than each carrying its own colour
 * list. They had drifted: Record was already the app's green while Schedule
 * still inverted to a WHITE fill when on, which made the row look like two
 * unrelated widgets and put a white button in a product whose commit colour
 * is green.
 *
 * ON is the standard green at 15% fill with a solid #22c55e hairline and a
 * #4ade80 label — enough presence to read as engaged without a fill so heavy
 * it competes with the "Go live" CTA below, which is the only SOLID green on
 * the surface. OFF is the neutral both already used.
 *
 * No shadow/ring utility in the resting state, deliberately: that is what
 * keeps computed boxShadow the literal string "none". A `shadow-none` class
 * would instead compute to three transparent layers. rounded-lg (8px) on
 * both, so they are rectangles with rounded corners, never pills. */
const TOGGLE_BASE_CLASS =
  "inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11.5px] font-bold leading-none transition-colors";
const TOGGLE_ON_CLASS = "border-[#22c55e] bg-[#22c55e]/15 text-[#4ade80]";
const TOGGLE_OFF_CLASS =
  "border-ink-600 bg-ink-900/60 text-ink-400 hover:bg-ink-800 hover:text-white";

/** Media mode every Live Space is created with.
 *
 *  The host-facing "Audio space / Video space" picker is gone: the Live
 *  Spaces layout lets a host turn their camera on or off at will once
 *  inside the room, so choosing up front no longer decides anything.
 *
 *  VIDEO is the ONLY default that keeps that promise. `toggleCam` in
 *  src/components/liveroom/hooks/useRoomConnection.ts early-returns
 *  unless `mode === "VIDEO"` ("audio rooms have no camera leg"), so an
 *  AUDIO default would ship a permanently dead camera button in every
 *  room. It also matches the Stream.mode column's own schema default
 *  (@default(VIDEO)).
 *
 *  The POST /api/streams contract is untouched — the route still
 *  validates `mode: z.enum(["VIDEO", "AUDIO"])` and we keep sending the
 *  field; only the value we send is now fixed. A host who never opens
 *  their camera simply runs a voice-only room. */
const SPACE_MEDIA_MODE = "VIDEO" as const;

/** Where Super Chat USDC lands. "MINE" routes to the user's saved
 *  Solana wallet; "CHARITY" routes to a separately-entered address
 *  the host designates as their charity / cause wallet. The two
 *  options are mutually exclusive — a stream picks one. */
type WalletChoice = "MINE" | "CHARITY";
/** Single-select privacy mode. Replaces the two parallel toggles
 *  (Request Access + Token Gate) with one radio group so the user
 *  can't end up in a confusing "both on" state.
 *    • PUBLIC          — open to everyone (default).
 *    • REQUEST_ACCESS  — listeners send a join request, host approves.
 *    • TOKEN_GATE      — viewers must hold a configured Solana mint.
 *    • REFERRAL_ONLY   — only users who joined via the host's
 *                        referral link can enter (UI captures intent;
 *                        backend gate is on the wiring roadmap). */
type Privacy =
  | "PUBLIC"
  | "REQUEST_ACCESS"
  | "TOKEN_GATE"
  | "REFERRAL_ONLY"
  | "SUBSCRIBERS";

/** Can this mint be sent as `tagMint`?
 *
 *  This MUST mirror the route's OPERATIVE guard, not its schema bound. The
 *  zod field is the looser `z.string().min(32).max(64)`, but the handler then
 *  runs `looksLikeMint` — base58, 32-44 — and SILENTLY DISCARDS anything that
 *  fails it (src/app/api/streams/route.ts:21-23, 167-170), forcing the space
 *  back to COMMUNITY. Checking only the schema bound let 45+ char fixture
 *  mints through the client and straight into that silent drop: the host saw
 *  a linked ticker and a green Creator badge, then got an untagged Community
 *  space with no explanation. Same regex, one source of truth. */
export const TAGGABLE_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isTaggableMint(mint: string | null | undefined): boolean {
  return TAGGABLE_MINT_RE.test((mint ?? "").trim());
}

// Default scheduled time = tomorrow at 9 AM in the viewer's local zone.
function defaultScheduleLocal(): { date: string; time: string } {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return { date: `${yyyy}-${mm}-${dd}`, time: "09:00" };
}

/** One human-readable line for a `scheduleDate` / `scheduleTime` pair, e.g.
 *  "Tue, Aug 4, 9:00 AM". Empty string when the pair is unset or malformed —
 *  callers render their own placeholder rather than an "Invalid Date".
 *
 *  Goes through ScheduleWheel's `fromKeys` (numeric Date constructor) on
 *  purpose: `new Date("2026-08-04")` is parsed as UTC midnight by spec, so
 *  formatting the string form would show the previous day to anyone west of
 *  Greenwich. */
function formatSlot(
  date: string,
  time: string,
  opts?: Intl.DateTimeFormatOptions
): string {
  const d = fromKeys(date, time);
  if (!d) return "";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...opts,
  }).format(d);
}

/** The element that actually scrolls behind the composer.
 *
 *  Walks ancestors and prefers the first one that is CURRENTLY overflowing,
 *  falling back to the first `overflow-y: auto|scroll` box. Both halves are
 *  load-bearing in the dock: GoLiveDockView wraps the composer in its own
 *  `overflow-y-auto` div, but that div sits in an auto-height frame so it
 *  never scrolls — the real scroller is AppShell's `[data-testid=dock-shell]`
 *  further up. With the form collapsed nothing overflows at all, and then the
 *  inner box is the right answer because it is the same size as the visible
 *  slice anyway. */
function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let fallback: HTMLElement | null = null;
  let node = el?.parentElement ?? null;
  while (node) {
    const oy = getComputedStyle(node).overflowY;
    if (oy === "auto" || oy === "scroll") {
      if (node.scrollHeight - node.clientHeight > 1) return node;
      if (!fallback) fallback = node;
    }
    node = node.parentElement;
  }
  return fallback;
}

/** Where to park the docked schedule sheet, in the composer root's own
 *  coordinate space — i.e. the slice of the composer the user can actually
 *  SEE right now.
 *
 *  This is why the docked sheet is `position: absolute` and not `fixed`: the
 *  dock column lives inside a transformed ancestor (AppShell animates the
 *  aside), and a transform is a containing block for fixed descendants, so a
 *  `fixed inset-0` sheet does NOT cover the viewport — it lands wherever that
 *  transform puts it. Absolute + a measured box keeps the sheet inside the
 *  takeover, which is what the dock wants anyway: one coherent surface. */
function measureSheetBox(
  root: HTMLElement | null
): { top: number; height: number } | null {
  if (!root) return null;
  const scroller = findScrollParent(root);
  if (!scroller) return { top: 0, height: root.clientHeight };
  const rootTop = root.getBoundingClientRect().top;
  const r = scroller.getBoundingClientRect();
  // clientTop/clientHeight = the scroller's PADDING box, so a bordered
  // scroller (dock-shell has a 1px border) doesn't shift the sheet.
  return { top: r.top + scroller.clientTop - rootTop, height: scroller.clientHeight };
}

/* ─── The takeover this composer is mounted in ─────────────────────────────
 * Today that is the Docking Station's Go Live panel (GoLiveDockView). A
 * successful "Go live" has to CLOSE that takeover before the live room opens
 * over the same column — otherwise the room paints on top of a form that is
 * still sitting in the dock behind it, and closing the room returns the user to
 * a filled-in create form for a space they already started.
 *
 * A context, not a prop, on purpose: `src/app/(app)/streams/new/page.tsx` does
 * `export { NewStreamPage as default }`, and Next's generated route type checks
 * the default export's props against PageProps — a component with an extra
 * `onClose` prop fails that check (the same class of error that forced the
 * composer out of the route module in the first place). The context leaves
 * NewStreamPage's signature prop-free, so the route stays typecheckable while
 * the docked mount can still tell the composer how to dismiss itself. */
interface GoLiveSurface {
  /** Dismiss the surface hosting the composer (the dock takeover's ✕ path). */
  close: () => void;
}
const GoLiveSurfaceCtx = createContext<GoLiveSurface | null>(null);

export function GoLiveSurfaceProvider({
  onClose,
  children,
}: {
  onClose: () => void;
  children: React.ReactNode;
}) {
  const value = useMemo<GoLiveSurface>(() => ({ close: onClose }), [onClose]);
  return (
    <GoLiveSurfaceCtx.Provider value={value}>
      {children}
    </GoLiveSurfaceCtx.Provider>
  );
}

/** Turn a POST /api/streams failure into something a host can act on.
 *
 *  The route answers with machine codes — UNAUTHORIZED / INVALID_BODY /
 *  CREATOR_SUBS_NOT_ENABLED — and the form used to print them verbatim, so a
 *  signed-out host saw the single word "UNAUTHORIZED" under the button. Any
 *  code we don't recognise is still shown (never swallowed), and a body with no
 *  code at all falls back to the HTTP status so the failure is never silent. */
function createStreamErrorMessage(status: number, code: unknown): string {
  const c = typeof code === "string" ? code.trim() : "";
  switch (c) {
    case "UNAUTHORIZED":
      return "You're signed out — sign in again, then start the space.";
    case "INVALID_BODY":
      return "The space was rejected: check the title, and any wallet or mint address you pasted.";
    case "CREATOR_SUBS_NOT_ENABLED":
      return "Subscribers-only needs creator subscriptions switched on first — pick another privacy option, or enable subs in Settings.";
    default:
      break;
  }
  if (c) return `Couldn't start the space — the server said "${c}".`;
  if (status === 401 || status === 403)
    return "You're not allowed to start a space right now — sign in again and retry.";
  if (status === 429)
    return "Too many spaces started too quickly — wait a moment and try again.";
  if (status >= 500)
    return `The server failed while creating the space (HTTP ${status}). Try again in a moment.`;
  return `Couldn't start the space (HTTP ${status}).`;
}

/** The signed-in host, as the live room's meta wants it. */
interface MeSummary {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

// Named export so the Docking Station can mount THIS composer rather than a
// second copy of it. Item 12 makes Go Live populate the dock where a dock
// column exists, and a fork of a 1,449-line live-creation flow would drift
// from the real one the moment either side changed — POST /api/streams,
// scheduling, privacy, wallet choice and the overlay/ads fields all live here.
export function NewStreamPage() {
  const router = useRouter();
  // The app-wide v2 live room, when one is mounted above us (AppShell mounts
  // LiveRoomProvider + LiveRoomHost for every (app) route, so this is non-null
  // in the dock takeover AND on the standalone /streams/new page). null only
  // where the composer is rendered outside the shell — then the legacy route
  // navigation below is the honest fallback.
  const liveRoom = useOptionalLiveRoom();
  const goLiveSurface = useContext(GoLiveSurfaceCtx);
  // Always-visible main fields
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);
  // The viewer's demo switch — the one gate on fixture content.
  const demo = useDemoMode();
  /* Recording. The union survives the move from two pills to one switch so
     the POST body's `recordingEnabled: recordOption === "LIVE_AND_RECORD"`
     line is byte-for-byte what it was; `recording` is just the boolean view
     of it that the switch binds to. The initial value is unchanged —
     LIVE_ONLY, i.e. the switch is OFF and nothing is saved until the host
     opts in. */
  const [recordOption, setRecordOption] = useState<RecordOption>("LIVE_ONLY");
  const recording = recordOption === "LIVE_AND_RECORD";

  // Advanced options drawer — collapsed by default so the form
  // surface area on first paint is just the four core fields plus
  // the Go Live CTA. Tap the header to expand.
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Schedule
  const [mode, setMode] = useState<Mode>("NOW");
  const initialSchedule = defaultScheduleLocal();
  const [scheduleDate, setScheduleDate] = useState(initialSchedule.date);
  const [scheduleTime, setScheduleTime] = useState(initialSchedule.time);

  /* ─── The schedule wheel sheet ──────────────────────────────────────────
   * Tapping "Schedule" no longer flips `mode` on the spot — it opens the
   * carousel wheel, and only CONFIRMING writes the picked slot into
   * scheduleDate / scheduleTime and sets mode = "SCHEDULE". Cancel and Escape
   * leave every one of those three untouched, so the form can never end up
   * half-scheduled.
   *
   * The wheel edits a DRAFT pair rather than the committed state for exactly
   * that reason: ScheduleWheel is controlled and reports corrections through
   * onChange (a past or malformed value comes straight back as the earliest
   * valid slot), so pointing it at the real state would mutate the form the
   * moment the sheet opened — Cancel would already be too late.
   *
   * WHICH SURFACE: `goLiveSurface` is non-null exactly inside the Docking
   * Station takeover. There the sheet is an ABSOLUTE overlay layered over the
   * composer's own takeover (see measureSheetBox for why not `fixed`) — it
   * must never be a second dock override, which would EVICT this composer and
   * bin a half-filled form. Off the dock (the standalone /streams/new page)
   * it is a portaled, centred modal with a scrim. */
  const docked = goLiveSurface !== null;
  // Both of these are read ONLY inside markup that requires mode ===
  // "SCHEDULE" or an open sheet — i.e. never on a first/SSR render — so the
  // client's zone can't disagree with the server's during hydration.
  const localTimeZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    []
  );
  const scheduledLabel = formatSlot(scheduleDate, scheduleTime);
  const [wheelOpen, setWheelOpen] = useState(false);
  const [draftDate, setDraftDate] = useState(initialSchedule.date);
  const [draftTime, setDraftTime] = useState(initialSchedule.time);
  const [sheetBox, setSheetBox] = useState<{
    top: number;
    height: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  /** What opened the sheet, so closing it can hand focus straight back.
   *  Recorded from the trigger's own click rather than read off
   *  `document.activeElement` at open time: a mouse-driven open may leave
   *  the document focused on <body>, and "restore to body" is a focus black
   *  hole — the next Tab restarts at the top of the page. */
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  // createPortal needs a DOM that exists — guarded so the server render and
  // the first client render agree.
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => setPortalReady(true), []);

  // While the sheet is open: nothing behind it scrolls, and the docked sheet
  // keeps covering the visible slice if the window is resized under it.
  useEffect(() => {
    if (!wheelOpen) return;
    const scroller = docked ? findScrollParent(rootRef.current) : null;
    const prevScroller = scroller?.style.overflowY ?? "";
    if (scroller) scroller.style.overflowY = "hidden";
    const prevBody = document.body.style.overflow;
    if (!docked) document.body.style.overflow = "hidden";
    const onResize = () => setSheetBox(measureSheetBox(rootRef.current));
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (scroller) scroller.style.overflowY = prevScroller;
      if (!docked) document.body.style.overflow = prevBody;
    };
  }, [wheelOpen, docked]);

  // Focus moves INTO the sheet on open and back to whatever opened it on
  // close (the toggle and the summary chip both survive the mode flip, so the
  // restore target is always still in the DOM). Escape cancels; Tab cycles
  // inside the sheet instead of walking off into the form behind it.
  //
  // Capture phase + stopPropagation so the Escape belongs to the sheet alone
  // and never reaches a surface that would close the whole takeover.
  useEffect(() => {
    if (!wheelOpen) return;
    const restoreTo =
      restoreFocusRef.current ?? (document.activeElement as HTMLElement | null);
    sheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setWheelOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const el = sheetRef.current;
      if (!el) return;
      const f = Array.from(
        el.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((n) => !n.hasAttribute("disabled"));
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      restoreTo?.focus?.();
    };
  }, [wheelOpen]);

  // Super Chats — defaults to enabled with USDC routed to the host's own
  // wallet. Charity is strictly OPT-IN: nothing in this component may move
  // the picker to CHARITY on the host's behalf, because that would route
  // their Super Chat revenue to a cause they never chose.
  const [superChatsEnabled, setSuperChatsEnabled] = useState(true);
  const [walletChoice, setWalletChoice] = useState<WalletChoice>("MINE");
  const [charityWallet, setCharityWallet] = useState("");
  // The two wallet columns on the User row, kept SEPARATE rather than
  // collapsed at the fetch. `myWallet` is the legacy external column
  // (User.walletAddress — the one a host pastes in Settings);
  // `myEmbeddedWallet` is the Privy-provisioned Solana wallet
  // (User.embeddedWalletAddress). They answer different questions further
  // down — payout preference is ordered, creator identity is a union — so
  // merging them here would throw away the ordering.
  const [myWallet, setMyWallet] = useState<string | null>(null);
  const [myEmbeddedWallet, setMyEmbeddedWallet] = useState<string | null>(null);

  // Privacy — single radio group. Token Gate exposes its sub-config
  // (chain picker + mint/min-amount inputs) below the radio row when
  // selected. Referral Only shows an inline note explaining the gate.
  const [privacy, setPrivacy] = useState<Privacy>("PUBLIC");
  // "Subscribers only" privacy is offered ONLY to creators with subs
  // enabled (one settings fetch per mount; 401/pre-migration read as
  // disabled and the choice stays hidden).
  const [creatorSubsEnabled, setCreatorSubsEnabled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/creator-subs/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { enabled?: boolean } | null) => {
        if (!cancelled) setCreatorSubsEnabled(!!data?.enabled);
      })
      .catch(() => {
        // Read as disabled: the "Subscribers only" choice stays hidden
        // (see the note above).
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [tokenGateChain, setTokenGateChain] = useState<
    | "SOLANA_NFT"
    | "SOLANA_SPL"
    | "BTC_INSCRIPTION"
    | "DOGE_INSCRIPTION"
    | "ERC20"
  >("SOLANA_NFT");
  const [tokenGateMint, setTokenGateMint] = useState("");
  const [tokenGateMinAmount, setTokenGateMinAmount] = useState("");

  // Share-to-timeline lives in advanced too — most hosts want it, but
  // it's not part of the "what is this room" core decision.
  const [shareToTimeline, setShareToTimeline] = useState(true);

  // Max AI Co-Pilot — when enabled, Max joins the live room as a
  // co-host with the green-diamond avatar and a "Co-Pilot" label.
  // Hosts can also seed Max with a free-form context blurb that
  // applies ONLY to this space (e.g. "we're discussing the upcoming
  // mainnet launch — focus on technical questions") so his replies
  // are scoped to the conversation. The context lives only on this
  // space's record; it doesn't bleed into Max's global memory.
  //
  // The same toggle + lore textarea ALSO lives in the live-room
  // 3-dot menu so hosts who skipped the create-space step can
  // enable Max mid-stream and update his lore at any time. The
  // two surfaces share the underlying Stream column via either the
  // create POST body or the PUT /api/streams/{id}/copilot endpoint.
  const [coPilotEnabled, setCoPilotEnabled] = useState(false);
  const [coPilotContext, setCoPilotContext] = useState("");

  // "Show Trading View by default" — only offered when a token is tagged. When
  // on, a /streams card/hero click opens this room straight into Trading View
  // (the live chart + swap + bonding curve); off → it opens as a normal
  // video/audio content stream, so a token creator can run a podcast without
  // forcing the trading UI on viewers.
  const [showTradingViewDefault, setShowTradingViewDefault] = useState(false);

  // ── Live Space tagging (pre-fill from a token's Live Spaces "+") ──
  // When opened from the launchpad, the URL carries the token to tag +
  // that token's creator wallet, so we pre-select Creator vs Community
  // against the viewer's connected wallet (only the real creator gets
  // "Creator"). The token's @handle is tagged so the room surfaces under
  // that token's Live Spaces.
  //
  // The launchpad "+" is no longer the ONLY way in: TokenLinkField lets any
  // host link any token at any stage from inside the composer, and writes the
  // same state. Everything downstream (the payload, the Trading View toggle)
  // is indifferent to which path filled it.
  const [taggedToken, setTaggedToken] = useState<LinkedToken | null>(null);
  const [spaceType, setSpaceType] = useState<"CREATOR" | "COMMUNITY">(
    "COMMUNITY"
  );

  // Post-create share composer — the auto-post on the create call is
  // suppressed and this Quote modal pops instead, so the host can pair the
  // share with text. Both kinds of space use it: a NOW space lands in its
  // room afterwards, a SCHEDULE space lands on its edit page. `scheduled`
  // is what tells submitShare which — it must NOT be re-read off `mode`,
  // because `mode` is still live form state the host could flip while the
  // composer is open, and the space that was actually created would then be
  // handed the wrong destination.
  const [sharePrompt, setSharePrompt] = useState<null | {
    streamId: string;
    scheduled: boolean;
  }>(null);
  const [shareQuote, setShareQuote] = useState("");
  const [sharingPost, setSharingPost] = useState(false);

  // Pull the viewer's wallets so "My wallet" in the Super Chats picker is a
  // real, resolved address from the FIRST render that has data. GET /api/me
  // returns the whole User row, so BOTH wallet columns are already in this
  // response body — walletAddress (the legacy external one) and
  // embeddedWalletAddress (the Privy-provisioned Solana wallet). Reading only
  // the first was the bug: a host whose only wallet is the embedded one had
  // no known payout address until the Privy SDK lazily booted (later, and
  // sometimes never), and the picker drew its "no wallet" states in the
  // meantime. Taking both costs NO extra request and no API change.
  //
  // The rest of the row is kept too: the live room's meta wants the host's
  // handle / display name / avatar, and this is the one request that already
  // has them — the alternative was a second /api/me at submit time, on the
  // critical path between "created" and "opened".
  const [me, setMe] = useState<MeSummary | null>(null);
  useEffect(() => {
    fetch("/api/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const u = data?.user;
        setMyWallet(u?.walletAddress ?? null);
        setMyEmbeddedWallet(u?.embeddedWalletAddress ?? null);
        if (u?.id && u?.username) {
          setMe({
            id: String(u.id),
            username: String(u.username),
            displayName: u.displayName ?? null,
            avatarUrl: u.avatarUrl ?? null,
          });
        }
      })
      .catch(() => {
        // Unanswered: both wallets stay unknown here, and the wallet SDK's
        // own address can still fill the picker in.
      });
  }, []);

  // Pre-fill from the launchpad "+" (?tagMint/tagHandle/tagTicker/creatorWallet).
  // Read from the URL on mount (client-only, so no Suspense boundary needed).
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const mint = sp.get("tagMint");
    const handle = sp.get("tagHandle");
    const ticker = sp.get("tagTicker");
    if (mint && handle && ticker) {
      setTaggedToken({
        mint,
        handle,
        ticker,
        name: ticker,
        imageUrl: null,
        emoji: "",
        phase: null,
        // The launchpad passes the creator wallet in its own param; fold it
        // into the token so the creator check has ONE source either way.
        creatorWallet: sp.get("creatorWallet"),
      });
      setTitle((t) => t || `$${ticker} Live Space`);
      // The URL only carries mint/handle/ticker, which renders as a bare
      // initial and a name that just repeats the ticker. Fill in the artwork,
      // real name, phase (and the creator wallet, if the link omitted it) from
      // the local board so an arrived-from-launchpad row is indistinguishable
      // from a searched one. Lazy import: only the pre-fill path pays for it,
      // and a miss simply leaves the URL values in place.
      // The board entry is FIXTURE content (getTerminalEntryByMint is the
      // mock detector and stays ungated); rendering it as the tagged
      // token's name and art follows the viewer's demo switch like every
      // other fixture read (beta item 17). Off, the URL's values stand.
      if (!demo) return;
      void import("@/components/launchpad/terminalData")
        .then((m) => {
          const entry = m.getTerminalEntryByMint(mint);
          if (!entry) return;
          const l = entry.launch;
          setTaggedToken((prev) =>
            prev && prev.mint === mint
              ? {
                  ...prev,
                  name: l.name || prev.name,
                  emoji: l.emoji || prev.emoji,
                  imageUrl: l.logoUrl ?? l.imageUrl ?? prev.imageUrl,
                  phase: l.phase ?? prev.phase,
                  creatorWallet: prev.creatorWallet ?? l.creatorWallet ?? null,
                }
              : prev
          );
        })
        .catch(() => {
          // A miss leaves the URL's values in place (see the note above).
        });
    }
  }, []);

  // Every wallet the viewer controls, lowercased: the legacy external wallet
  // (myWallet), the embedded Privy "Sigma Wallet" from BOTH the /api/me row
  // (myEmbeddedWallet, known immediately) and the live SDK (sigmaWallet, which
  // resolves later and can carry a wallet the row hasn't recorded yet — so
  // both are listed rather than one standing in for the other), and any
  // connected external wallet. Previously ONLY the legacy wallet was compared,
  // so a creator whose token is tied to their auto-generated Privy wallet was
  // wrongly locked out of "Creator Live" (mirrors the server's isAgentCreator,
  // which checks both columns).
  const sigmaWallet = useSigmaWallet();
  const myWallets = useMemo(() => {
    const stored = loadStoredWallet()?.address ?? null;
    return new Set(
      [myWallet, myEmbeddedWallet, sigmaWallet.address, stored]
        .filter((w): w is string => !!w)
        .map((w) => w.toLowerCase())
    );
  }, [myWallet, myEmbeddedWallet, sigmaWallet.address]);

  // The wallets the SERVER can actually see, and therefore the only ones the
  // Creator preview may count. isAgentCreator (src/lib/launchpad/agent.ts)
  // matches launch.createdById first, then compares launch.creatorAddress
  // case-insensitively against user.walletAddress AND
  // user.embeddedWalletAddress — so this set is exactly those two columns.
  // myEmbeddedWallet IS user.embeddedWalletAddress, read straight off the
  // /api/me row; including it makes the client agree with the server instead
  // of diverging while the Privy SDK is still booting. It never learns about
  // a wallet connected only in this browser (loadStoredWallet reads the
  // `sigma:wallet` localStorage key), so that one stays out: including it
  // made the badge read "Creator" for a host the server would then quietly
  // downgrade to COMMUNITY, with no explanation. myWallets above KEEPS the
  // stored wallet because creator IDENTITY elsewhere (isCreatorViewer for the
  // Terminal's Creator Live entry) is a looser, non-authoritative question.
  const serverKnownWallets = useMemo(
    () =>
      new Set(
        [myWallet, myEmbeddedWallet, sigmaWallet.address]
          .filter((w): w is string => !!w)
          .map((w) => w.toLowerCase())
      ),
    [myWallet, myEmbeddedWallet, sigmaWallet.address]
  );

  // The viewer can pick "Creator Live" only if ANY of their wallets IS the
  // token's creator wallet — the Privy-side half of the check the founder
  // described. It mirrors the server's isAgentCreator (case-insensitive match
  // of the launch's creatorAddress against the user's external + embedded
  // wallets), and is ONLY a preview: POST /api/streams re-runs the real check
  // against the TokenLaunch row before it will store spaceType = CREATOR.
  //
  // Read off the LINKED TOKEN only — never off a loose ?creatorWallet param.
  // The pre-fill folds that param into the token it arrived with, so keeping a
  // separate fallback would let the wallet from token A still authorize a
  // Creator badge after the host unlinks it and searches token B.
  const taggedCreatorWallet = taggedToken?.creatorWallet ?? null;
  const isCreatorViewer =
    !!taggedCreatorWallet &&
    serverKnownWallets.has(taggedCreatorWallet.toLowerCase());

  // ── Where Super Chats land ────────────────────────────────────────────
  // The address the "My wallet" option displays, in preference order:
  //   1. the embedded Privy wallet off the /api/me row
  //      (User.embeddedWalletAddress) — known immediately, no SDK wait,
  //   2. the saved external wallet (User.walletAddress) — the legacy column,
  //   3. the live Privy SDK address, for a wallet provisioned this session
  //      and not yet written to the row,
  //   4. a wallet connected only in this browser.
  // The first two arrive in the request that already fires on mount, so for
  // any host with a wallet on file the address is resolved on first paint.
  //
  // ⚠️ THE FIRST TWO ARE IN THIS ORDER BECAUSE THE SERVER PAYS OUT IN THIS
  // ORDER, and this row is the only place the app tells a host where their
  // money is going. referralCore.payoutWallet() takes "the first VALID of
  // [embedded, legacy]" and calls the embedded Sigma Wallet the one "where all
  // earnings land"; the super-chat receive path (api/streams/[id]/super-chats)
  // and its confirm route both resolve the creator leg through exactly that
  // function, as do referral and creator-subs payouts. Showing the legacy
  // column first — which this did until an adversarial pass caught it — meant
  // a host with BOTH columns populated read one address here while the USDC
  // landed in the other. If the server's house rule ever changes, change this
  // with it.
  //
  // This value is DISPLAY ONLY. It does not gate anything: "My wallet" is
  // always selectable, and picking it sends a null override so the server
  // resolves the destination itself at receive time. That matters because the
  // old code keyed the whole picker off this one string and silently defaulted
  // an unresolved host to CHARITY — routing their Super Chat revenue to a
  // cause they never chose.
  const payoutWallet =
    myEmbeddedWallet ??
    myWallet ??
    sigmaWallet.address ??
    loadStoredWallet()?.address ??
    null;

  // (There is deliberately no "has the user touched the picker yet" ref here.
  //  There used to be, to stop an auto-default from moving the host's choice
  //  under them — but nothing auto-selects any more, so the ref had no reader
  //  left and only looked like a guard. If a default is ever reintroduced,
  //  bring the ref back WITH the effect that reads it, not before.)

  // Assign the badge the moment a token is linked (and again once Privy's
  // embedded wallet resolves): Creator when one of the viewer's wallets is the
  // token's creator, Community otherwise.
  //
  // Keyed on the linked MINT so linking a different token always re-derives.
  // The `touched` ref is what protects a DELIBERATE downgrade: isCreatorViewer
  // flips false->true whenever the embedded wallet resolves, which is usually
  // AFTER the row has rendered — without this, a creator who tapped their own
  // Creator chip down to Community would be snapped back to Creator a moment
  // later. Linking a new token clears it, because that is a new decision.
  const taggedMint = taggedToken?.mint ?? null;
  const spaceTypeTouched = useRef(false);
  useEffect(() => {
    spaceTypeTouched.current = false;
  }, [taggedMint]);
  useEffect(() => {
    if (spaceTypeTouched.current) return;
    setSpaceType(taggedMint && isCreatorViewer ? "CREATOR" : "COMMUNITY");
  }, [taggedMint, isCreatorViewer]);

  // Upload state
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // The space this form already created, if any (NOW mode only).
  //
  // Two jobs. (1) NO DOUBLE-CREATE: opening the room as a MODAL leaves the
  // form mounted behind it, so a second click on "Go live" would POST a
  // second space. Once this is set the CTA re-opens the space it made instead
  // of creating another. (2) NO DEAD END: if the host closes the room, the
  // button underneath is a live way back in rather than a form for a space
  // that already exists. In the DOCK the composer unmounts the moment the
  // takeover closes, so this only ever matters on the modal surface.
  const [createdStreamId, setCreatedStreamId] = useState<string | null>(null);

  async function handleBackground(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setImageLoadFailed(false);
    setUploadStatus(null);
    setUploading(true);

    const log = (msg: string) => {
      console.log(`[stream-bg] ${msg}`);
      setUploadStatus(msg);
    };

    try {
      log(`Uploading ${file.name} (${file.type}, ${file.size} B)…`);

      const form = new FormData();
      form.append("file", file);

      const res = await fetch("/api/upload/stream-bg", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Upload failed (HTTP ${res.status})`);
      }
      const { publicUrl } = await res.json();
      console.log("[stream-bg] Public URL:", publicUrl);
      setBackgroundUrl(publicUrl);
      setUploadStatus("Uploaded.");
    } catch (e) {
      console.error("[stream-bg] error:", e);
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  /** OPEN the space that was just created.
   *
   *  This is the half of "Go Live" that was missing. The form created the
   *  Stream row and then did `router.replace("/streams/" + id)` — a FULL page
   *  navigation to the LEGACY v1 room. Submitted from the Docking Station that
   *  tore the whole page away from the dock the takeover had just populated,
   *  and it landed the host in the old room even though LiveRoomController's v2
   *  room is what every other entry point in the app now opens (LiveSpaceCard,
   *  LiveSpacesGrid, the dock's LiveSpacesModule, the top bar's Live Spaces
   *  drawer — all `openRoom`).
   *
   *  Surface choice is the same rule those call sites use, read from the one
   *  source of truth: `dockSlotEl` is non-null exactly when AppShell has a dock
   *  column mounted (≥1200px on a dock route), so "dock when a dock column
   *  exists, modal otherwise". The controller re-checks it anyway — a "dock"
   *  home with no slot degrades to the modal rather than stranding the room
   *  over a column that isn't there.
   *
   *  NO DEAD END: with no controller above us (the composer rendered outside
   *  AppShell) we still do exactly what the form always did. */
  function enterLiveSpace(streamId: string) {
    if (!liveRoom) {
      router.replace(`/streams/${streamId}`);
      return;
    }
    liveRoom.openRoom(streamId, {
      surface: liveRoom.dockSlotEl ? "dock" : "modal",
      meta: {
        title: title.trim() || "Live Space",
        hostName: me?.displayName ?? me?.username,
        hostUsername: me?.username,
        hostUserId: me?.id,
        hostAvatarUrl: me?.avatarUrl ?? null,
        // The graphic the host just added (the server fell back to their
        // profile picture when none was uploaded — the room reads that from
        // the row).
        backgroundUrl: backgroundUrl ?? null,
        listenerCount: 0,
        // The creator IS the host — this is the own-room path the room's
        // `viewerIsHost` flag exists for, so the host gets host chrome
        // instead of joining their own space as audience.
        viewerIsHost: true,
      },
    });
    // Close the Go Live takeover so the room replaces it in the column rather
    // than opening on top of a form that is still sitting behind it. Ordering
    // is deliberate: openRoom first, close second — both are context state
    // updates batched into this one event, and closing first would unmount the
    // composer (and this closure's `liveRoom`) mid-handler.
    goLiveSurface?.close();
  }

  /** Open the wheel on the slot the form currently holds. Measured here, in
   *  the click handler, rather than in a layout effect: the box is known
   *  synchronously with the state that opens the sheet, so the sheet's first
   *  paint is already in the right place. */
  function openScheduleWheel(e?: React.MouseEvent<HTMLElement>) {
    // Read synchronously: React nulls `currentTarget` once the handler
    // returns. Both triggers (the switch and the summary chip) survive the
    // mode flip, so this node is still in the DOM when the sheet closes.
    restoreFocusRef.current =
      (e?.currentTarget as HTMLElement | undefined) ?? null;
    setDraftDate(scheduleDate);
    setDraftTime(scheduleTime);
    setSheetBox(measureSheetBox(rootRef.current));
    setWheelOpen(true);
  }

  /** Close and change NOTHING — not the slot, not `mode`. */
  function cancelScheduleWheel() {
    setWheelOpen(false);
  }

  /** The sheet's "Schedule" button: the draft becomes the real slot and the
   *  form switches to SCHEDULE mode. This is the ONLY path that turns
   *  scheduling on, so mode and the slot always agree. */
  function confirmSchedule() {
    setScheduleDate(draftDate);
    setScheduleTime(draftTime);
    setMode("SCHEDULE");
    setWheelOpen(false);
    // A stale "Scheduled time must be in the future." from an earlier submit
    // is answered by this pick — clearing it here keeps the two in step.
    setError(null);
  }

  async function start() {
    setError(null);

    let scheduledForIso: string | undefined;
    if (mode === "SCHEDULE") {
      const local = new Date(`${scheduleDate}T${scheduleTime}`);
      if (isNaN(local.getTime())) {
        setError("Pick a valid date and time.");
        return;
      }
      if (local.getTime() <= Date.now()) {
        setError("Scheduled time must be in the future.");
        return;
      }
      scheduledForIso = local.toISOString();
    }

    // Resolve Super Chats wallet.
    //   • MINE — leave the override null so the API falls back to
    //     the creator's saved walletAddress at receive time.
    //   • CHARITY with an address — send it as both the Super Chats
    //     override AND the room's charity wallet (so the host info
    //     dropdown shows it as a tipping target too).
    //   • CHARITY left BLANK — identical to MINE: both fields stay null,
    //     i.e. "no override". The charity address is optional, so a blank
    //     one is a valid answer, never an error and never a blocked
    //     submit. Trimmed first, so whitespace counts as blank.
    let superChatReceiverWallet: string | null = null;
    let charityWalletAddress: string | null = null;
    if (superChatsEnabled && walletChoice === "CHARITY") {
      const trimmed = charityWallet.trim();
      if (trimmed) {
        superChatReceiverWallet = trimmed;
        charityWalletAddress = trimmed;
      }
    }

    // Privacy → API field mapping.
    const requestAccessRequired = privacy === "REQUEST_ACCESS";
    const tokenGateEnabled = privacy === "TOKEN_GATE";
    const subscriberGateEnabled = privacy === "SUBSCRIBERS";

    // Validate the token gate config client-side so the user gets a
    // clear error before we hit the API.
    if (tokenGateEnabled) {
      if (tokenGateChain !== "SOLANA_NFT" && tokenGateChain !== "SOLANA_SPL") {
        setError(
          "Only Solana gating is live right now — pick Solana NFT or SPL Token."
        );
        return;
      }
      if (!tokenGateMint.trim()) {
        setError(
          tokenGateChain === "SOLANA_NFT"
            ? "Paste the NFT mint address listeners must hold to join."
            : "Paste the SPL token mint address listeners must hold to join."
        );
        return;
      }
      if (tokenGateChain === "SOLANA_SPL") {
        const min = Number(tokenGateMinAmount);
        if (!min || min <= 0) {
          setError("Set a minimum token balance (e.g. 100, 500, 1000000).");
          return;
        }
      }
    }

    // For "Go live now" + "Share to timeline" we DON'T have the API
    // create the share post automatically — pop the Quote modal first
    // so the user can pair the share with text.
    //
    // SCHEDULED spaces now take that same composer UNCONDITIONALLY: the
    // founder's handoff is "confirm Schedule → the timeline post composer, so
    // they can quote or add context before the scheduled space goes live",
    // and a heads-up post is the whole point of announcing a space in
    // advance. That makes suppressing the server-side auto-share mandatory
    // rather than optional here — with both on, a host who left "Share to
    // timeline" checked would get TWO posts for one space. A host who
    // unchecked it still gets the composer, and Skip still posts nothing.
    const promptForQuote = mode === "SCHEDULE" || shareToTimeline;

    setLoading(true);
    try {
      const res = await fetch("/api/streams", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          // Trimmed: the server's z.string().min(1) happily accepts a title of
          // pure spaces, which the CTA's own `!title.trim()` guard already
          // refuses — sending the raw value made the two disagree.
          title: title.trim(),
          description,
          // Always VIDEO — see SPACE_MEDIA_MODE. The field is still sent so
          // the API contract (z.enum(["VIDEO","AUDIO"])) is unchanged.
          mode: SPACE_MEDIA_MODE,
          backgroundUrl: backgroundUrl ?? undefined,
          recordingEnabled: recordOption === "LIVE_AND_RECORD",
          charityWalletAddress,
          shareToTimeline: shareToTimeline && !promptForQuote,
          requestAccessRequired,
          superChatsEnabled,
          superChatReceiverWallet,
          subscriberGateEnabled,
          tokenGateEnabled,
          tokenGateChain: tokenGateEnabled ? tokenGateChain : null,
          tokenGateMint: tokenGateEnabled ? tokenGateMint.trim() || null : null,
          tokenGateMinAmount:
            tokenGateEnabled && tokenGateChain === "SOLANA_SPL"
              ? Number(tokenGateMinAmount) || null
              : null,
          // Max AI Co-Pilot — sent regardless of toggle so the API can
          // explicitly receive `false` (and clear any stale context).
          // Context is only meaningful when the toggle is on; the API
          // route additionally normalizes empty/whitespace to null.
          coPilotEnabled,
          coPilotContext: coPilotEnabled ? coPilotContext.trim() || null : null,
          goLive: mode === "NOW",
          ...(scheduledForIso ? { scheduledFor: scheduledForIso } : {}),
          // Live Spaces tagging — surface this room under the token's Live
          // Spaces. The server re-validates CREATOR against the connected wallet.
          //
          // Length-gated on purpose: the route's schema is
          // `tagMint: z.string().min(32).max(64)`, so a fixture-only synthetic
          // mint (the screener mints some as "<ticker>sigmadex") would fail
          // VALIDATION and 400 the whole create. The server already discards
          // any tagMint that fails its own looksLikeMint guard, so omitting an
          // untaggable mint loses nothing and keeps the space creatable.
          ...(taggedToken && isTaggableMint(taggedToken.mint)
            ? {
                spaceType,
                tagMint: taggedToken.mint,
                tagTicker: taggedToken.ticker,
                // Only meaningful with a tagged token: open the room in Trading
                // View by default vs as a normal video/audio content stream.
                showTradingViewDefault,
              }
            : {}),
        }),
      });
      // Defensive parse — a non-JSON error body (e.g. a 500 HTML page)
      // must surface as a form error, not an unhandled throw that
      // leaves the button stuck on "Starting…".
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(createStreamErrorMessage(res.status, data?.error));
        return;
      }
      const streamId: string | undefined = data?.stream?.id;
      if (!streamId) {
        // 200 with no id — the space may or may not exist. Say so instead of
        // implying the create failed outright.
        setError(
          "The server accepted the space but didn't return its id — check /streams before starting another one."
        );
        return;
      }

      if (mode === "SCHEDULE") {
        // Scheduled spaces have no room to enter yet, and the hop to the edit
        // page is still where they land — but they now go through the timeline
        // post composer FIRST (the same one the live path uses), so the host
        // can announce the space while it is fresh. submitShare owns the
        // edit-page hop from here; see `scheduled` on sharePrompt.
        setSharePrompt({ streamId, scheduled: true });
        return;
      }

      // Live from here down — remember the id so a second click re-opens this
      // space instead of creating another one.
      setCreatedStreamId(streamId);

      if (promptForQuote) {
        setSharePrompt({ streamId, scheduled: false });
        return;
      }

      enterLiveSpace(streamId);
    } catch (e) {
      // Network failure (offline, server unreachable) — same surfacing
      // grammar as handleBackground above.
      setError((e as Error).message || "Failed to start stream");
    } finally {
      setLoading(false);
    }
  }

  async function submitShare(skip: boolean) {
    if (!sharePrompt) return;
    const { streamId, scheduled } = sharePrompt;
    /** Where the host goes once the post is dealt with. A LIVE space has a
     *  room to enter; a SCHEDULED one does not exist as a room yet, so it
     *  keeps the hop to its edit page — the destination this composer was
     *  inserted in front of. */
    const leave = () => {
      if (scheduled) {
        // In the dock, useDockOrModal's pathname cleanup drops the takeover
        // as the route changes.
        router.replace(`/streams/${streamId}/edit?created=1`);
        return;
      }
      enterLiveSpace(streamId);
    };
    if (skip) {
      leave();
      return;
    }
    setSharingPost(true);
    try {
      await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: shareQuote.trim() || null,
          quotedPostId: null,
          media: [],
          streamId,
        }),
      });
    } catch {
      /* move on either way */
    } finally {
      // Both paths leave — the space already EXISTS; a failed share post must
      // not strand the host on a form for a space that was created.
      leave();
    }
  }

  /* The wheel sheet's contents — ONE panel, worn by two chromes (the docked
     absolute overlay and the portaled modal) so the two presentations cannot
     drift apart. Built unconditionally; it is only ever MOUNTED while
     `wheelOpen`, which is also what remounts ScheduleWheel on every open so
     its "earliest allowed moment" is re-read from the clock each time. */
  const schedulePanel = (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label="Pick a date and time"
      tabIndex={-1}
      className="relative w-full max-w-[420px] rounded-2xl border border-ink-600 bg-ink-900 p-3 shadow-[0_24px_60px_rgba(0,0,0,0.7)] outline-none"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-extrabold tracking-tight text-white">
          <Calendar size={14} /> Schedule this space
        </h2>
        <button
          type="button"
          onClick={cancelScheduleWheel}
          aria-label="Cancel scheduling"
          title="Cancel"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-ink-600 text-ink-300 transition hover:border-white/30 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>

      <ScheduleWheel
        value={{ date: draftDate, time: draftTime }}
        onChange={(v) => {
          setDraftDate(v.date);
          setDraftTime(v.time);
        }}
      />

      <p className="mt-2 text-center text-[11px] leading-snug text-ink-400">
        {formatSlot(draftDate, draftTime, { weekday: "long", month: "long" }) ||
          "Pick a future date and time."}
        <span className="ml-1 text-ink-500">({localTimeZone})</span>
      </p>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={cancelScheduleWheel}
          className="h-9 flex-1 rounded-xl border border-ink-600 text-sm font-semibold text-white transition-colors hover:bg-ink-800"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={confirmSchedule}
          /* The wheel's commit. Solid green like the composer's own CTA —
             it is the action that actually sets the slot — and rounded-xl
             rather than a pill, so it matches the rest of the surface. */
          className={cn(
            "inline-flex h-9 flex-[2] items-center justify-center gap-1.5 text-sm",
            GREEN_CTA_CLASS
          )}
        >
          <Calendar size={14} /> Schedule
        </button>
      </div>
    </div>
  );

  return (
    // `relative` is the docked sheet's anchor — see measureSheetBox. It has no
    // other effect here: nothing else in this subtree is absolutely
    // positioned against an outer box, and `position: fixed` descendants
    // (the share composer) are unaffected by a positioned ancestor.
    <div ref={rootRef} className="relative max-w-xl mx-auto pb-12">
      <h1 className="text-2xl font-bold mb-1">
        {mode === "NOW" ? "Go live" : "Schedule a space"}
      </h1>
      <p className="text-sm text-ink-400 mb-6">
        Up to 4 hosts can speak, and each can turn their camera on or off at any
        time once inside the space.
      </p>

      <div className="space-y-5">
        {/* ── Background image ─────────────────────────────────────
            Optional. Falls back to a soft animated gradient when no
            image is uploaded so the preview area never reads as a
            broken empty box. */}
        <div>
          <label className="text-sm text-ink-300 mb-1.5 block font-semibold">
            Background image
            <span className="ml-1.5 text-[11px] uppercase tracking-wider text-ink-500 font-bold">
              Optional
            </span>
          </label>
          {backgroundUrl ? (
            <div className="relative rounded-2xl overflow-hidden border border-ink-600 aspect-[3/1] bg-ink-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={backgroundUrl}
                alt="background"
                className="w-full h-full object-cover"
                onLoad={() => setImageLoadFailed(false)}
                onError={() => {
                  setImageLoadFailed(true);
                  setError(
                    `Image uploaded but the public URL is unreachable. Verify the bucket has a public-read bucket policy and NEXT_PUBLIC_S3_PUBLIC_URL is set correctly. URL: ${backgroundUrl}`
                  );
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setBackgroundUrl(null);
                  setImageLoadFailed(false);
                  setUploadStatus(null);
                }}
                className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/70 text-white inline-flex items-center justify-center hover:bg-black"
                aria-label="Remove background image"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label="Add a background image"
              className="relative w-full aspect-[3/1] rounded-2xl border border-dashed border-ink-600 hover:border-white transition overflow-hidden group"
              style={{
                // Soft brand-aligned gradient — replaces the flat
                // dashed empty state so the preview area always shows
                // SOMETHING, even pre-upload. Hovering brightens the
                // overlay so the upload affordance reads clearly.
                backgroundImage:
                  "linear-gradient(135deg, #1f2937 0%, #0f172a 35%, #064e3b 70%, #052e1c 100%)",
              }}
            >
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/15 transition" />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                {uploading ? (
                  <>
                    <Loader2 size={22} className="animate-spin text-white/80" />
                    {uploadStatus && (
                      <span className="text-xs text-white/80">
                        {uploadStatus}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <div className="h-10 w-10 rounded-full bg-black/35 inline-flex items-center justify-center">
                      <Camera size={18} className="text-white" />
                    </div>
                    <span className="text-sm text-white font-semibold">
                      Add a background
                    </span>
                    <span className="text-[11px] text-white/70">
                      Recommend a 3:1 image — falls back to this gradient
                    </span>
                  </>
                )}
              </div>
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={handleBackground}
          />
        </div>

        {/* ── Title (required) ───────────────────────────────────── */}
        <div>
          <label className="text-sm text-ink-300 mb-1.5 block font-semibold">
            Title
            <span className="ml-1.5 text-[11px] uppercase tracking-wider text-red-300/80 font-bold">
              Required
            </span>
          </label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What are we talking about?"
            maxLength={120}
          />
        </div>

        {/* ── Description (optional) ─────────────────────────────── */}
        <div>
          <label className="text-sm text-ink-300 mb-1.5 block font-semibold">
            Description
            <span className="ml-1.5 text-[11px] uppercase tracking-wider text-ink-500 font-bold">
              Optional
            </span>
          </label>
          <Textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="A few words…"
            maxLength={500}
          />
        </div>

        {/* ── Link a ticker + Schedule/Recording (two compact utility rows) ──
            ONE stack child on purpose. The composer's scroll container in the
            dock takeover fits the collapsed form EXACTLY (839px of content in
            839px of box), so the ticker row has to be PAID FOR, not added:
            the old Recording block was a stacked label + two 65px tiles (93px
            total), and shrinking it to a single inline segmented row funds a
            40px search row with height left over. Keeping both rows inside one
            child also avoids a second 20px `space-y-5` gap.
            Measured: 40 + 8 + 30 = 78px, replacing 93px. */}
        <div className="space-y-2">
          <TokenLinkField
            value={taggedToken}
            onChange={setTaggedToken}
            isCreatorViewer={isCreatorViewer}
            spaceType={spaceType}
            onSpaceTypeChange={(next) => {
              spaceTypeTouched.current = true;
              setSpaceType(next);
            }}
          />

          {/* Schedule (left) + Recording (right) — ONE 30px row.
              Schedule was promoted out of Advanced and given the space the old
              "Recording · Nothing is saved" caption held. Two rules govern the
              shape:
                • ZERO added height in either schedule state. The collapsed form
                  fits its dock column with ~12px of slack, so the picker had to
                  live INSIDE this row, not below it — hence ONE `datetime-local`
                  (h-7 = 28px, matching the Recording switch, which together set
                  the row's 30px floor) instead of the old h-11 date + h-11 time
                  + timezone paragraph, which was ~100px+ of new height.
                • The standalone "Recording" heading is gone: the switch itself
                  is labelled "Recording", so a separate label would say it
                  twice — and that width is what lets the picker sit here
                  without wrapping.
              The timezone note the old caption carried moved onto the picker's
              own tooltip; the recording consequence is stated beside the switch
              and again in its tooltip. */}
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {/* A real focusable button, not the old checkbox-in-a-label row:
                  keyboard reachable via Tab, toggled with Enter/Space, and
                  announced as a switch with its state. */}
              <button
                type="button"
                role="switch"
                aria-checked={mode === "SCHEDULE"}
                aria-label="Schedule for later"
                aria-haspopup={mode === "SCHEDULE" ? undefined : "dialog"}
                title={
                  mode === "SCHEDULE"
                    ? "Scheduled for later — click to go live immediately instead."
                    : "Schedule for later — pick a future date and time instead of going live now."
                }
                /* ON → OFF is still one tap on this same switch, unchanged:
                   the toggle stays the way back to "go live now", and it is
                   the inverted (filled) pill while scheduling is on. OFF → ON
                   no longer happens HERE, though — it opens the wheel, and
                   confirming there is what flips the switch. A schedule with
                   no slot behind it isn't a state worth being able to reach. */
                onClick={(e) => {
                  if (mode === "SCHEDULE") {
                    setMode("NOW");
                    return;
                  }
                  openScheduleWheel(e);
                }}
                className={cn(
                  TOGGLE_BASE_CLASS,
                  mode === "SCHEDULE" ? TOGGLE_ON_CLASS : TOGGLE_OFF_CLASS
                )}
              >
                <Calendar size={12} />
                {mode === "NOW" && "Schedule"}
              </button>

              {mode === "SCHEDULE" && (
                /* A READ-ONLY summary, not an input. The wheel is now the one
                   way to pick a slot, so a second editable control beside it
                   would be a second source of truth (and `datetime-local`
                   renders a whole native picker of its own on click). Same
                   28px box, same flex-1 slot, same state — it just re-opens
                   the wheel instead of editing in place, which is what keeps
                   the row at 30px and the dock free of scroll in BOTH
                   schedule states. */
                <button
                  type="button"
                  onClick={openScheduleWheel}
                  aria-haspopup="dialog"
                  aria-expanded={wheelOpen}
                  aria-label={
                    scheduledLabel
                      ? `Scheduled for ${scheduledLabel} — change`
                      : "Pick a scheduled date and time"
                  }
                  title={`Scheduled start, in your local timezone (${localTimeZone}). Followers see the local conversion automatically. Click to change.`}
                  className="h-7 min-w-0 flex-1 truncate rounded-lg border border-ink-600 bg-ink-800 px-2 text-left text-[11.5px] font-semibold text-white transition-colors hover:border-[#22c55e]/60 focus:border-[#22c55e] focus:outline-none"
                >
                  {scheduledLabel || "Pick a date and time"}
                </button>
              )}
            </div>
            {/* ── Recording ──────────────────────────────────────────────
                ONE switch, not a two-pill segmented picker. It is the SAME
                idiom as the Schedule control immediately to its left — same
                role="switch", same h-7 lozenge, same "on = inverted fill" —
                so the row reads as one family of two toggles instead of a
                picker sitting next to a toggle.

                Default OFF is preserved, not re-derived: `recordOption`
                still initialises to "LIVE_ONLY", so a host who touches
                nothing goes live with nothing saved, exactly as before.

                The consequence copy the two pills carried only in their
                hover tooltips now lives in TWO places: the `title` here, and
                a visible hint beside the switch, so it no longer takes a
                hover (or a mouse at all) to learn what the switch does.
                Width: measured at 1680×1000 in the dock, the old two-pill
                group was 199.9px and the switch + hint together are 174.5px,
                so 25.4px comes back. It is NOT reclaimed by anything on the
                right — it goes to the left cell (284 → 309.5px), whose
                scheduled-slot summary is `flex-1 truncate` and therefore
                elides ~25px later. Row height also drops 30 → 28px, since
                the 24px pills inside a bordered p-0.5 group are gone and the
                switch is the same h-7 as its Schedule neighbour. */}
            <button
              type="button"
              role="switch"
              aria-checked={recording}
              aria-label="Record"
              // The state now reads off the dot and the word, so the tooltip is
              // the only place the CONSEQUENCE still lives. Kept short, and kept
              // at all, because "Recorded" alone does not tell a first-time host
              // that a replay lands on their profile.
              title={
                recording ? "Recording — replay saved" : "Not recording"
              }
              onClick={() =>
                setRecordOption(recording ? "LIVE_ONLY" : "LIVE_AND_RECORD")
              }
              className={cn(
                TOGGLE_BASE_CLASS,
                "gap-1.5",
                recording ? TOGGLE_ON_CLASS : TOGGLE_OFF_CLASS
              )}
            >
              {/* The dot IS the state indicator — green and travelled right when
                  on, grey and parked left when off. A 20px track with an 8px
                  dot and 2px insets gives exactly 8px of travel, which reads as
                  a slide at this size without widening the row. */}
              <span
                aria-hidden
                className={cn(
                  "relative inline-block h-3.5 w-5 shrink-0 rounded-full transition-colors",
                  recording ? "bg-[#22c55e]/25" : "bg-ink-700"
                )}
              >
                <span
                  className={cn(
                    "absolute top-[3px] h-2 w-2 rounded-full transition-all duration-200 ease-out",
                    recording ? "left-[10px] bg-[#22c55e]" : "left-[2px] bg-ink-400"
                  )}
                />
              </span>
              {recording ? "Recorded" : "Record"}
            </button>
          </div>
        </div>

        {/* ── Advanced Options (collapsed) ────────────────────────
            Single header row toggles a single panel containing
            overlays, ads, super-chat wallet, privacy, and share-to-
            timeline controls. Closed by default so the first-time
            host sees a 4-field form, not a wall of options. */}
        <div className="rounded-2xl border border-ink-600 overflow-hidden">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            aria-expanded={advancedOpen}
            className="w-full flex items-center gap-3 px-4 py-3 hover:bg-ink-800/40 transition text-left"
          >
            <div className="flex-1">
              <div className="text-sm font-semibold text-white">
                Advanced options
              </div>
              <div className="text-xs text-ink-400">
                Super Chats, privacy, sharing, overlays, ads.
              </div>
            </div>
            <ChevronDown
              size={16}
              className={cn(
                "text-ink-400 transition-transform",
                advancedOpen && "rotate-180"
              )}
            />
          </button>

          {advancedOpen && (
            <div className="border-t border-ink-700 px-4 py-4 space-y-5">
              {/* ── Custom Overlays — preload branded overlays that become
                     selectable Presets in the live room's ⋯ → Overlays menu. */}
              <CustomOverlaysField />

              {/* ── Advertisements — upload video/image ads playable in the
                     live room (⋯ → Advertisements + the green top-bar dot). */}
              <LiveAdsField />

              {/* Schedule used to sit here. It now lives inline beside the
                  Recording switch above — see that row. */}

              {/* ── Super Chats ─────────────────────────────────── */}
              <div>
                <label className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-ink-600 hover:bg-ink-800/40 transition cursor-pointer">
                  <input
                    type="checkbox"
                    checked={superChatsEnabled}
                    onChange={(e) => setSuperChatsEnabled(e.target.checked)}
                    className="h-4 w-4 accent-white"
                  />
                  <Sparkles size={14} className="text-yellow-300" />
                  <div className="flex-1 text-sm">
                    <div className="text-white font-semibold">
                      Allow Super Chats
                    </div>
                    <div className="text-xs text-ink-400">
                      Listeners can send paid USDC tips that pin in the chat.
                    </div>
                  </div>
                </label>

                {superChatsEnabled && (
                  <div className="mt-3 rounded-xl border border-ink-700 px-3 py-3 space-y-2 bg-ink-900/40">
                    <div className="text-[11px] uppercase tracking-wider text-ink-400 font-bold inline-flex items-center gap-1.5">
                      <Wallet size={12} /> Receive Super Chats at
                    </div>

                    {/* Option 1 — the host's own wallet. The DEFAULT, and
                        never disabled. It used to be gated on `payoutWallet`
                        being resolved, which locked out exactly the hosts who
                        needed it most (a Privy-only creator, or anyone read
                        before the SDK booted) and pushed them into CHARITY.
                        Selecting it sends a null override, so the server
                        resolves the destination itself at receive time
                        (payoutWallet: embedded Sigma Wallet first, legacy
                        external second) — an unresolved address here is a
                        display gap, not an error. */}
                    <label
                      className={cn(
                        "flex items-center gap-3 px-3 py-2.5 rounded-xl border transition cursor-pointer",
                        walletChoice === "MINE"
                          ? "border-white bg-ink-800/60"
                          : "border-ink-600 hover:bg-ink-800/40"
                      )}
                    >
                      <input
                        type="radio"
                        name="superChatWallet"
                        checked={walletChoice === "MINE"}
                        onChange={() => {
                          setWalletChoice("MINE");
                        }}
                        className="h-4 w-4 accent-white"
                      />
                      <Wallet size={14} className="text-ink-300" />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold">My wallet</div>
                        {payoutWallet ? (
                          <div className="text-[11px] font-mono text-ink-300 truncate">
                            {payoutWallet.slice(0, 6)}…{payoutWallet.slice(-6)}
                          </div>
                        ) : (
                          /* Quiet, and NOT a problem statement — no "missing",
                             no Settings link to chase, and no spinner (a
                             spinner in this slot reads as broken for the whole
                             time Privy takes to resolve).

                             It also must not ASSERT a destination. "Your Sigma
                             wallet" was the first attempt and it is a claim we
                             cannot back: if the host has neither wallet column
                             set, the receive path falls all the way through
                             payoutWallet() to SOLANA_TREASURY_ADDRESS, so the
                             creator leg of every tip would go to the platform
                             under a line promising it went to them. This copy
                             names the MECHANISM instead, which is true in every
                             case — resolved, still resolving, or absent. */
                          <div className="text-[11px] text-ink-400">
                            Paid to your Sigma wallet on file
                          </div>
                        )}
                      </div>
                    </label>

                    {/* Option 2 — a charity / cause wallet */}
                    <label
                      className={cn(
                        "flex items-center gap-3 px-3 py-2.5 rounded-xl border transition cursor-pointer",
                        walletChoice === "CHARITY"
                          ? "border-white bg-ink-800/60"
                          : "border-ink-600 hover:bg-ink-800/40"
                      )}
                    >
                      <input
                        type="radio"
                        name="superChatWallet"
                        checked={walletChoice === "CHARITY"}
                        onChange={() => {
                          setWalletChoice("CHARITY");
                        }}
                        className="h-4 w-4 accent-white"
                      />
                      <Heart size={14} className="text-pink-300" />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold">
                          Charity wallet
                        </div>
                        {/* Phrased as an invitation, not a promise. The old
                            copy ("Send all Super Chats to a cause you're
                            raising for") became false the moment the address
                            was allowed to be blank — which is now the default
                            state of this option — because blank routes every
                            tip straight back to the host. */}
                        <div className="text-[11px] text-ink-400">
                          Add an address to send Super Chats to a cause instead.
                        </div>
                      </div>
                    </label>
                    {/* The charity address is OPTIONAL — same treatment as
                        Background image and Description above, because it is
                        the same kind of field. Blank means "no override": the
                        submit path sends null for both wallet fields and Super
                        Chats keep going to the host, so the form never blocks
                        on this input and the placeholder never demands one. */}
                    {walletChoice === "CHARITY" && (
                      <div>
                        <label className="text-sm text-ink-300 mb-1.5 block font-semibold">
                          Charity address
                          <span className="ml-1.5 text-[11px] uppercase tracking-wider text-ink-500 font-bold">
                            Optional
                          </span>
                        </label>
                        <Input
                          placeholder="Paste a Solana address, or leave blank"
                          value={charityWallet}
                          onChange={(e) => setCharityWallet(e.target.value)}
                          className="font-mono text-xs"
                        />
                        <div className="mt-1.5 text-[11px] text-ink-400">
                          Leave this blank and Super Chats keep going to your
                          own wallet.
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ── Privacy (single radio group) ────────────────── */}
              <div>
                <div className="text-sm font-semibold text-white mb-2">
                  Privacy
                </div>
                <div className="space-y-2">
                  <PrivacyChoice
                    active={privacy === "PUBLIC"}
                    onSelect={() => setPrivacy("PUBLIC")}
                    icon={<Globe size={14} className="text-ink-300" />}
                    title="Public"
                    subtitle="Open to everyone — anyone can join the space."
                  />
                  <PrivacyChoice
                    active={privacy === "REQUEST_ACCESS"}
                    onSelect={() => setPrivacy("REQUEST_ACCESS")}
                    icon={<Lock size={14} className="text-ink-300" />}
                    title="Request access required"
                    subtitle="Listeners send a request and you approve them before they can join."
                  />
                  <PrivacyChoice
                    active={privacy === "TOKEN_GATE"}
                    onSelect={() => setPrivacy("TOKEN_GATE")}
                    icon={<Coins size={14} className="text-ink-300" />}
                    title="Token gated"
                    subtitle="Restrict entry to holders of a specific token. We verify on-chain ownership."
                  />
                  {/* "Referral only" is HIDDEN until the backend gate exists.
                      It mapped to no gate at all — start() only derives
                      requestAccessRequired / tokenGateEnabled /
                      subscriberGateEnabled, and there is zero referral
                      handling in src/app/api/streams/ — so a host who picked
                      it got a fully PUBLIC room while the UI promised "only
                      people who joined using your referral link can enter".
                      A privacy control that fails OPEN is worse than a missing
                      one, so it is not offered until the join-time referrer
                      check lands. Restore this block together with that gate. */}
                  {/* Creator subs (phase 3) — offered only when the
                      host's creator subscriptions are enabled. */}
                  {creatorSubsEnabled && (
                    <PrivacyChoice
                      active={privacy === "SUBSCRIBERS"}
                      onSelect={() => setPrivacy("SUBSCRIBERS")}
                      icon={<BadgeCheck size={14} className="text-green-400" />}
                      title="Subscribers only"
                      subtitle="Only your paid subscribers can join — enforced when they connect."
                    />
                  )}
                </div>

                {/* Token Gate sub-config — chain picker + mint /
                    min-amount inputs. Renders only when Token Gate
                    is the active privacy choice. */}
                {privacy === "TOKEN_GATE" && (
                  <div className="mt-3 rounded-xl border border-ink-700 px-3 py-3 space-y-3 bg-ink-900/40">
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
                        Token type
                      </label>
                      <div className="relative">
                        <select
                          value={tokenGateChain}
                          onChange={(e) =>
                            setTokenGateChain(
                              e.target.value as
                                | "SOLANA_NFT"
                                | "SOLANA_SPL"
                                | "BTC_INSCRIPTION"
                                | "DOGE_INSCRIPTION"
                                | "ERC20"
                            )
                          }
                          className="h-11 w-full appearance-none rounded-xl bg-ink-800 border border-ink-600 px-3 pr-9 text-white focus:outline-none focus:border-white transition"
                        >
                          <option value="SOLANA_NFT">Solana NFT (Beta)</option>
                          <option value="SOLANA_SPL">
                            Solana SPL Token (Beta)
                          </option>
                          <option value="BTC_INSCRIPTION" disabled>
                            Bitcoin Inscriptions (Coming Soon)
                          </option>
                          <option value="DOGE_INSCRIPTION" disabled>
                            Dogecoin Inscriptions (Coming Soon)
                          </option>
                          <option value="ERC20" disabled>
                            ERC-20 (Coming Soon)
                          </option>
                        </select>
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-400 text-xs">
                          ▼
                        </span>
                      </div>
                    </div>

                    {tokenGateChain === "SOLANA_NFT" && (
                      <div>
                        <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
                          NFT mint address
                        </label>
                        <Input
                          placeholder="e.g. 4Nd1mYz3PmSxDjK6P1RjF8u9o2sqW5tH3aB1c4DeFgHi"
                          value={tokenGateMint}
                          onChange={(e) => setTokenGateMint(e.target.value)}
                        />
                        <p className="mt-2 text-[11px] text-ink-400 leading-snug">
                          <span className="text-white font-semibold">
                            Note —
                          </span>{" "}
                          viewers must hold at least one NFT from this mint in
                          their connected Solana wallet to join. Verified
                          against the live RPC at join time.
                        </p>
                      </div>
                    )}

                    {tokenGateChain === "SOLANA_SPL" && (
                      <>
                        <div>
                          <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
                            SPL token mint address
                          </label>
                          <Input
                            placeholder="e.g. EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
                            value={tokenGateMint}
                            onChange={(e) => setTokenGateMint(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
                            Minimum balance required
                          </label>
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            placeholder="e.g. 100, 500, 1000000"
                            value={tokenGateMinAmount}
                            onChange={(e) =>
                              setTokenGateMinAmount(e.target.value)
                            }
                          />
                          <p className="mt-2 text-[11px] text-ink-400 leading-snug">
                            <span className="text-white font-semibold">
                              Note —
                            </span>{" "}
                            works for meme coins, alt coins, and utility tokens.
                            Viewers must hold at least this amount of the token
                            in their connected Solana wallet.
                          </p>
                        </div>
                      </>
                    )}

                    {tokenGateChain !== "SOLANA_NFT" &&
                      tokenGateChain !== "SOLANA_SPL" && (
                        <div className="rounded-xl border border-ink-700 bg-ink-900/40 px-3 py-2 text-[11px] text-ink-400">
                          {tokenGateChain === "BTC_INSCRIPTION" &&
                            "Bitcoin Inscriptions gating is coming soon. "}
                          {tokenGateChain === "DOGE_INSCRIPTION" &&
                            "Dogecoin Inscriptions gating is coming soon. "}
                          {tokenGateChain === "ERC20" &&
                            "ERC-20 gating is coming soon. "}
                          Switch to{" "}
                          <span className="text-white font-semibold">
                            Solana NFT
                          </span>{" "}
                          or{" "}
                          <span className="text-white font-semibold">
                            Solana SPL Token
                          </span>{" "}
                          to enable gating today.
                        </div>
                      )}
                  </div>
                )}

                {/* Referral Only — descriptive note only. The actual
                    gate (referrer table → membership check at join
                    time) is on the wiring roadmap; the current API
                    treats this as Public until that lands. */}
                {privacy === "REFERRAL_ONLY" && (
                  <div className="mt-3 rounded-xl border border-ink-700 bg-ink-900/40 px-3 py-2.5 text-[12px] text-ink-200 leading-snug">
                    <span className="font-semibold text-white">Note —</span>{" "}
                    only users who joined using your referral link can enter
                    this space.
                  </div>
                )}
              </div>

              {/* ── Share to timeline ──────────────────────────── */}
              <label className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-ink-600 hover:bg-ink-800/40 transition cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareToTimeline}
                  onChange={(e) => setShareToTimeline(e.target.checked)}
                  className="h-4 w-4 accent-white"
                />
                <Share2 size={14} className="text-ink-300" />
                <div className="text-sm">
                  <div className="text-white font-semibold">
                    Share to timeline
                  </div>
                  <div className="text-xs text-ink-400">
                    Posts a card to your followers' feeds with a "Start
                    Listening" button.
                  </div>
                </div>
              </label>

              {/* ── Show Trading View by default ──────────────────
                  Only meaningful when a token is tagged — a content
                  stream has no chart/swap to trade. When on, a click
                  on this room's card/hero opens straight into Trading
                  View; off → it opens as a normal video/audio stream. */}
              {taggedToken && (
                <label className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-ink-600 hover:bg-ink-800/40 transition cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showTradingViewDefault}
                    onChange={(e) =>
                      setShowTradingViewDefault(e.target.checked)
                    }
                    className="h-4 w-4 accent-white"
                  />
                  <CandlestickChart size={14} className="text-green-300" />
                  <div className="text-sm">
                    <div className="text-white font-semibold">
                      Show Trading View by default
                    </div>
                    <div className="text-xs text-ink-400">
                      Opens this room straight into the live chart + swap for $
                      {taggedToken.ticker}. Off → it opens as a normal
                      video/audio stream.
                    </div>
                  </div>
                </label>
              )}

              {/* ── Co-Pilot (Max AI) ─────────────────────────────
                  Toggle + conditional context textarea. When the
                  toggle is on, the host gets a textarea to seed
                  Max with the conversation's intent — temporary
                  context that scopes Max's replies during this
                  specific space and is discarded when the room
                  ends. The same toggle is also available inside
                  the live-room 3-dot menu so hosts can enable /
                  disable Max mid-stream and update his lore on
                  the fly. */}
              <CoPilotSection
                enabled={coPilotEnabled}
                setEnabled={setCoPilotEnabled}
                context={coPilotContext}
                setContext={setCoPilotContext}
              />
            </div>
          )}
        </div>

        {/* ── Submit ───────────────────────────────────────────────
            Once a space HAS been created (NOW mode), the CTA stops being a
            create button and becomes the way back into that space — see
            `createdStreamId`. Without this, the modal surface (which leaves
            this form mounted underneath the room) let a second click POST a
            second space, and closing the room left the host staring at a
            create form for a space that was already live. */}
        {createdStreamId ? (
          <>
            <Button
              onClick={() => enterLiveSpace(createdStreamId)}
              className={cn("w-full gap-1.5", GREEN_GHOST_CLASS)}
            >
              <Radio size={15} /> Open your live space
            </Button>
            <p className="text-[11px] text-ink-400">
              Your space is live. This button re-opens it — it won&apos;t create
              another one.
            </p>
          </>
        ) : (
          <Button
            onClick={start}
            disabled={!title.trim() || loading}
            className={cn("w-full", GREEN_CTA_CLASS)}
          >
            {loading
              ? mode === "NOW"
                ? "Starting…"
                : "Scheduling…"
              : mode === "NOW"
                ? "Go live"
                : "Schedule space"}
          </Button>
        )}
        {error && (
          <p role="alert" className="text-red-400 text-sm">
            {error}
          </p>
        )}
      </div>

      {/* ── The schedule wheel ────────────────────────────────────────────
          DOCKED: an absolute overlay inside the composer's OWN takeover,
          covering exactly the slice of the dock column the user can see. Not
          a second dock override (that would evict this composer and bin the
          half-filled form), and not `fixed` (trapped by the dock's transform
          containing block — see measureSheetBox).
          NOT DOCKED: a portaled, centred modal over the standalone page. */}
      {wheelOpen &&
        (docked ? (
          <div
            className="absolute inset-x-0 z-40 flex items-center justify-center px-3"
            style={{
              top: sheetBox?.top ?? 0,
              height: sheetBox?.height ?? undefined,
            }}
          >
            <button
              type="button"
              aria-label="Cancel scheduling"
              onClick={cancelScheduleWheel}
              className="absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
            />
            {schedulePanel}
          </div>
        ) : portalReady ? (
          createPortal(
            <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
              <button
                type="button"
                aria-label="Cancel scheduling"
                onClick={cancelScheduleWheel}
                className="absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
              />
              {schedulePanel}
            </div>,
            document.body
          )
        ) : null)}

      {/* Share-to-timeline composer — appears after the space is created,
          for a live space AND a scheduled one. Optional quote text mirrors
          any other post. */}
      {sharePrompt && (
        <div
          className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !sharingPost && submitShare(true)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-ink-500 bg-ink-800 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 pt-4 pb-3">
              <h2 className="text-lg font-extrabold tracking-tight inline-flex items-center gap-2">
                <Share2 size={16} /> Share to timeline
              </h2>
              <button
                type="button"
                onClick={() => submitShare(true)}
                disabled={sharingPost}
                className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center"
                aria-label="Skip"
              >
                <X size={16} />
              </button>
            </div>
            <div className="px-4 pb-3">
              {/* Same composer, honest copy for each kind of space: one is
                  already live, the other is an invitation to a slot. */}
              <p className="text-xs text-ink-400 mb-3">
                {sharePrompt.scheduled ? (
                  <>
                    Drop in a line about what you&apos;ll be talking about. It
                    posts to your followers&apos; feeds with the space&apos;s
                    card and its start time attached. Skip to go straight to the
                    space&apos;s settings.
                  </>
                ) : (
                  <>
                    Drop in a line about what you&apos;re going live to talk
                    about. It posts to your followers&apos; feeds with the
                    live-space card attached. Skip to go straight to the room.
                  </>
                )}
              </p>
              <Textarea
                value={shareQuote}
                onChange={(e) => setShareQuote(e.target.value)}
                placeholder={
                  sharePrompt.scheduled
                    ? `Going live ${scheduledLabel || "soon"} — ${title || "join me"}`
                    : `Live now — ${title || "join me"}`
                }
                rows={4}
                maxLength={500}
              />
              <div className="text-[10px] text-ink-500 text-right mt-1 tabular-nums">
                {shareQuote.length}/500
              </div>
            </div>
            <div className="px-4 pb-4 flex gap-2">
              <button
                type="button"
                onClick={() => submitShare(true)}
                disabled={sharingPost}
                className="h-11 px-4 rounded-full border border-ink-500 text-white text-sm font-semibold hover:bg-ink-800 disabled:opacity-60"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => submitShare(false)}
                disabled={sharingPost}
                className="flex-1 h-11 rounded-full bg-white text-black text-sm font-bold hover:bg-ink-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {sharingPost ? (
                  <>
                    <Loader2 size={14} className="animate-spin" /> Posting…
                  </>
                ) : sharePrompt.scheduled ? (
                  <>
                    <Share2 size={14} /> Post and continue
                  </>
                ) : (
                  <>
                    <Share2 size={14} /> Post and join live
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* `RecordChoice` — one half of the old Live-only / Live+Record segmented
   picker — lived here. It went away with the picker itself (replaced by the
   single "Recording" switch inline in the schedule row); it had no other call
   site in the app, so it is deleted rather than left orphaned. */

/* Single privacy radio row. Mirrors the shape of the existing
   checkbox rows in the form but uses a controlled radio so only
   one option is selectable at a time. The whole row is the click
   target; the radio just reflects state. */
function PrivacyChoice({
  active,
  onSelect,
  icon,
  title,
  subtitle,
}: {
  active: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <label
      className={cn(
        "flex items-start gap-3 px-3 py-2.5 rounded-xl border transition cursor-pointer",
        active
          ? "border-white bg-ink-800/60"
          : "border-ink-600 hover:bg-ink-800/40"
      )}
    >
      <input
        type="radio"
        name="streamPrivacy"
        checked={active}
        onChange={onSelect}
        className="h-4 w-4 mt-0.5 accent-white"
      />
      <span className="mt-0.5">{icon}</span>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-white">{title}</div>
        <div className="text-xs text-ink-400">{subtitle}</div>
      </div>
    </label>
  );
}

/* ─── Co-Pilot (Max AI) toggle + context ───────────────────────────
 * Renders inside the create-space form's advanced section. When the
 * toggle is on, a textarea expands underneath letting the host seed
 * Max with intent for THIS space only. Visual treatment uses the
 * matrix-green identity (border + glow + diamond chip) so it reads
 * as a "powered by Max" affordance rather than another generic
 * setting checkbox.
 *
 * The same toggle + lore textarea is also available mid-stream from
 * the live-room 3-dot menu — see `MaxAILoreModal` in
 * src/components/stream/MaxAILoreModal.tsx and the
 * `Max AI Co-Pilot` / `Set Max AI Lore` items in
 * `FixedTitleRowMenu`. Both surfaces write to the same
 * `Stream.coPilotEnabled` + `Stream.coPilotContext` columns. */
function CoPilotSection({
  enabled,
  setEnabled,
  context,
  setContext,
}: {
  enabled: boolean;
  setEnabled: (next: boolean) => void;
  context: string;
  setContext: (next: string) => void;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border transition overflow-hidden",
        enabled
          ? "border-green-500/55 bg-green-500/[0.04]"
          : "border-ink-600 bg-transparent"
      )}
      style={
        enabled
          ? {
              boxShadow:
                "0 0 12px rgba(74, 222, 128, 0.18), inset 0 0 12px rgba(74, 222, 128, 0.06)",
            }
          : undefined
      }
    >
      <label className="flex items-center gap-3 px-3 py-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4 accent-green-400"
        />
        {/* Inline mini-diamond mark to telegraph "this is Max." */}
        <MaxAvatar size={20} />
        <div className="text-sm flex-1 min-w-0">
          <div className="text-white font-semibold flex items-center gap-1.5">
            Enable Co-Pilot (Max AI)
            <span
              className="text-[8px] uppercase font-bold tracking-wide px-1 py-px rounded-full border border-green-400 text-green-300 bg-transparent leading-none"
              style={{
                textShadow: "0 0 4px rgba(74, 222, 128, 0.7)",
                boxShadow: "0 0 4px rgba(74, 222, 128, 0.3)",
              }}
            >
              Beta
            </span>
          </div>
          <div className="text-xs text-ink-400">
            Max joins as a co-host with the green diamond avatar — can answer
            questions, summarize, fact-check.
          </div>
        </div>
      </label>

      {/* Context textarea — only renders when the toggle is on. The
          context is scoped to THIS space; it doesn't enter Max's
          global memory. */}
      {enabled && (
        <div className="border-t border-green-500/30 px-3 py-3">
          <label
            className="text-[11px] uppercase tracking-wider text-green-300/85 font-bold mb-1.5 block"
            htmlFor="copilot-context"
          >
            Give Max context for this space
          </label>
          <Textarea
            id="copilot-context"
            value={context}
            onChange={(e) => setContext(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="e.g. We're discussing the upcoming mainnet launch. Focus on technical questions and avoid speculative price talk."
            className="bg-ink-900 border-green-500/40 focus:border-green-400 text-white placeholder:text-ink-500"
          />
          <div className="mt-1.5 text-[10px] text-ink-400 text-right tabular-nums">
            {context.length} / 1000
          </div>
        </div>
      )}
    </div>
  );
}

