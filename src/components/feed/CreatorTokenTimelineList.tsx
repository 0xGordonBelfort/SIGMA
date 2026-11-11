"use client";

// CreatorTokenTimelineList — the NEWEST-FIRST creator-token conveyor for the
// For You page's third tab (the surface that replaces the Clips grid).
//
// ── TWO LAYOUTS, ONE LIST (2026-08-05, founder) ───────────────────────────
// The founder replaced the wide bubble rows on the Creators tab with the
// SQUARE cue-card grid — the same grid the Terminal's Creator tab and the
// standalone Creator Tokens page render. That is a LAYOUT prop on this
// component, deliberately NOT a second list component:
//
//   layout="grid"     (DEFAULT — what the Creators tab renders)
//                     CUE_GRID_3COL_CLASS + CreatorTokenCueCard in its default
//                     square form, THREE tiles per row, on TerminalQCardGrid's
//                     own tile chrome (founder: match the Trenches Creators
//                     tab exactly).
//   layout="timeline" The previous wide horizontal rows. Retained behind the
//                     prop rather than deleted so the earlier grammar is one
//                     prop away. Only the timeline carries 📣; the Terminal
//                     grid has no Call trigger, so neither does this one.
//
// EVERYTHING ELSE IS SHARED, which is the whole point of doing this as a
// layout switch: one fetch of /api/launchpad/newest, one poll, one lifted
// useCardEngagement store (one batched /api/cue-hearts), one useGridFlip
// conveyor, one empty state, one error+Retry, one callout composer. A
// parallel "CreatorTokenGridList" would have had to re-grow all of it, and
// the two copies would drift the first time either was touched.
//
// ── THE TAP, AND WHY IT BRANCHES ──────────────────────────────────────────
// In GRID mode a tap does NOT unconditionally navigate. The founder's rule:
//   • No live room in the Docking Station → the tap POPULATES the dock with
//     the semi-expanded trade ticket (DockTokenSemiView). Staying on For You
//     is the point — you can skim the feed with a live chart + trade panel
//     parked beside it. The ticket's ⤢ Expand is the second click.
//   • A live room IS in the dock → the dock column is spoken for, so the tap
//     MINIMIZES the room to its floating bubble (never closes it — the space
//     keeps running) and routes straight to the full expanded trading view.
// Both halves of that condition are answered by useHandOffLiveRoom(), which
// returns true only when it actually had a room to hand off. Below 1200px
// (no dock column exists at all) the tap routes, same as it always did.
//
// WHAT IT REUSES (nothing here is a re-implementation):
//   • CreatorTokenCueCard — the canonical creator-token cue card, in its
//     DEFAULT square form for the grid and its existing horizontal variant
//     (art square left, content column right) for the timeline rows. Every
//     knob used here (layout / hideCreator / hideBond / chartMarginRight)
//     already exists on it.
//   • CUE_GRID_3COL_CLASS — the cue grid pinned to three columns, same 16px
//     column / 26px row gaps as every other cue grid, from PageChrome.
//   • useDockOrModal — the extracted ORB-TO-DOCK dance (gate on the exact
//     expression AppShell mounts the column with, extend BEFORE setting the
//     override, identity-guarded release on unmount/navigation). This list
//     uses its `openInDock` / `close` escape hatches directly instead of
//     `open()`, because the no-dock fallback here is a ROUTE CHANGE, not a
//     floating modal — a semi-expanded dock ticket has no meaning off a
//     dock surface.
//   • DockTokenSemiView + entryToTv2Token + terminalEntryFromLaunch — the
//     Terminal's own recipe for the in-dock ticket, unchanged. The mapper
//     was lifted out of LaunchpadPageLayout for this call site (see
//     components/launchpad/entryToTv2Token.ts).
//   • useCardEngagement — ONE lifted heart/diamond store for the whole list
//     (one batched GET /api/cue-hearts, one toast portal), the same way
//     TerminalQCardGrid and CreatorTokensView wire their grids. Per-card
//     wrappers (TimelineLaunchCard) would fire one request per row.
//   • useGridFlip — the EXACT Trenches Creators-tab conveyor animation.
//   • CueCardReactions + CueCardMenu — the cue-card system's OWN ◆/♥ row
//     and ⋮ overflow, the pair the grid card renders internally. The
//     timeline layout deliberately renders neither, so the host supplies
//     them (see the ENGAGEMENT note below).
//   • launchToTokenCueVM — the shared launch → cue-card VM adapter.
//
// ENGAGEMENT (2026-07-31): this row used to mount MarketEngagementRow via
// launchToPredictionShape. That was a SILENT NO-OP here — the shape builds
// a `t-<ticker>-<mint8>` slug for every token, and MarketEngagementRow
// early-returns on `slug.startsWith("t-")` BEFORE its POST, so every ♥ /
// repost / bookmark on this tab moved a number, wrote nothing, and died on
// unmount (its mount-time GET /api/prediction-markets/<slug>/engagement had
// no such guard and 404'd). Replaced with CueCardReactions on the SAME
// lifted useCardEngagement store the grid cards use: ♥ POSTs the CueHeart
// ledger (/api/cue-hearts), reverts on failure, and rehydrates from the
// batch GET on mount. Reply/repost/bookmark are NOT re-created here — no
// launch-side API backs them; distribution stays real via the ⋮ menu
// (Post / Quote Post / Send via DM / React).
//
// 📣 CALL — REMOVED 2026-07-31, RESTORED 2026-08-01 once both objections
// were actually fixed. Of the six controls this row used to carry, Call was
// the one that genuinely wrote: it POSTs /api/callouts
// { subjectKind:"TOKEN", subjectId:<mint> } and never hit the `t-` slug
// guard. It was pulled because neither way of shipping it was honest yet:
//   • The canonical quote-first composer (MarketQuoteComposer) rendered
//     `YES {pricePct(outcomes[0])}% / NO {pricePct(outcomes[1])}%`
//     UNCONDITIONALLY, and a token shape carries `outcomes: []` — so every
//     call on a creator token opened a modal reading "YES 0% NO 0%", an
//     invented prediction-market readout. FIXED: that row is now gated on
//     `market.outcomes.length >= 2`, and a token subject renders its own
//     block instead (art, ticker, and the REAL market cap the call is being
//     made at, carried on `tokenSubject` by launchToPredictionShape).
//   • A one-tap POST would spend the user's only call for six hours on
//     whatever row their thumb landed on. NOT DONE — and structurally can't
//     be: the button opens the composer, and the call is recorded only when
//     the user submits a thesis from it. The cooldown is read BEFORE that
//     screen too: while it runs the trigger is a disabled countdown, not a
//     button that fails at POST time.
// ONE composer instance serves the whole list (keyed by the launch being
// called), not one per row.
//
// CREATOR IDENTITY — THREE DISTINCT STATES, never a placeholder word.
// TokenLaunch.createdById AND creatorAddress are both nullable, and
// serializeForCard collapses the second into the literal string "anon"
// (src/lib/launchpad/serialize.ts:83). shortenWalletAddress passes anything
// <= 10 chars through unchanged, so that sentinel used to print verbatim —
// a bare "anon" next to the green CREATOR badge, reading like a forgotten
// placeholder. Resolved per row into exactly one of:
//   "profile" — creatorUsername resolved to a Sigma account. The card's own
//               CreatorRow renders, linking the REAL /profile/<handle>.
//   "wallet"  — no account, but a REAL on-chain creator address. The card's
//               creator row is hidden (launchToTokenCueVM stamps
//               `isReal: false`, which turns CreatorRow into a button that
//               toasts "is a demo creator" — a lie about a real launch, and
//               a dead control) and the truncated address is drawn as PLAIN,
//               NON-INTERACTIVE text in the card's own creator slot.
//   "none"    — the launch has no account and no address. NOTHING is
//               rendered. Absence is the honest signal; "anon" is not.
// Detection is a POSITIVE test on the value we intend to display
// (isCreatorAddress below), not a string-compare against "anon" — see the
// note on that helper for why.
//
// MOTION (requirement: "rotate-down + slide-in"): useGridFlip, unchanged —
// a WAAPI FLIP, not CSS. On a change to the MINT KEY LIST only, every row
// that moved slides from its old slot to its new one (450ms) and any row
// whose key is new slides in from the left with a fade (480ms), both on
// cubic-bezier(0.22, 1, 0.36, 1). In a single column that reads exactly as
// the founder described: the new launch lands at the top and the whole
// column rotates down one slot behind it.
//   TRIGGER: the key signature `mints.join("|")`. A poll that returns the
//   same mints re-renders and animates NOTHING; a scroll animates nothing;
//   the first paint animates nothing (it only records the baseline). Only a
//   real arrival/drop/re-rank moves anything.
//   REDUCED MOTION: useGridFlip is JS (WAAPI) — CSS @media can't stop it —
//   so the guard is the JS form of the same query: under
//   `(prefers-reduced-motion: reduce)` the FLIP refs are never attached, so
//   the hook has no elements and runs no animation. The CSS transitions
//   this file owns carry the literal @media block below.
//
// DATA: GET /api/launchpad/newest (real TokenLaunch rows, createdAt desc).
// With the viewer's demo switch off an empty table renders the honest
// empty state — never filler. The only fixture path is the switch-gated
// fallback at the bottom of this file.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { Loader2, Megaphone, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { MarketQuoteComposer } from "@/components/prediction-markets/MarketQuoteComposer";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { formatCalloutCooldown } from "@/lib/launchpad/callouts";
import { useCalloutCooldownRemaining } from "@/lib/launchpad/useCalloutCooldown";
import { postCallout } from "@/lib/launchpad/postCallout";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import {
  CreatorTokenCueCard,
  toQuotedLaunch,
  tokenHref,
} from "@/components/cuecards/CreatorTokenCueCard";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { launchToTokenCueVM } from "@/components/cuecards/adapters";
import { badgeChainFrom, resolveTokenBadges } from "@/lib/launchpad/badges";
import { CUE_GRID_3COL_CLASS } from "@/components/cuecards/PageChrome";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { useGridFlip } from "@/components/cuecards/useGridFlip";
import { CueCardReactions } from "@/components/cuecards/CueCardReactions";
import { CueCardMenu } from "@/components/cuecards/CueCardMenu";
import { DockTakeoverFrame, useDockOrModal } from "@/components/dock/useDockOrModal";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
// NOT from LaunchpadPageLayout (which re-exports it): importing the mapper
// from the Terminal page module would drag the whole Terminal — board,
// screener, create flow, @solana/web3.js — into the For You feed's bundle.
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { useHandOffLiveRoom } from "@/components/liveroom/useHandOffLiveRoom";
import { shortenWalletAddress } from "@/lib/wallet/connectWallet";
import type { TokenCueCardVM } from "@/lib/cuecards/types";

/** One row on the wire: the shared LaunchCardData/FakeSigmaLaunch payload
 *  plus the REAL columns /api/launchpad/newest adds (see that route's
 *  header). Every extra is optional — a stale/degraded payload just falls
 *  back to the adapter's own value. Keep in sync with
 *  src/app/api/launchpad/newest/route.ts. */
type TimelineLaunch = FakeSigmaLaunch & {
  creatorUsername?: string | null;
  creatorAvatarUrl?: string | null;
  creatorLive?: boolean;
  /** REAL bonding fill, or null when the indexer has no curve data. */
  bondPct?: number | null;
  features?: {
    goldenHour: boolean;
    bigRed: boolean;
    tokenizedAgent: boolean;
    pairUsdc: boolean;
    teamBps?: number;
    devBps?: number;
    holdersBps?: number;
    gold?: boolean;
    marketing?: boolean;
  };
  quoteAssetKey?: string | null;
};

/** Fold a wire row's flags through resolveTokenBadges into the VM's feature
 *  shape. The resolver is the only place the destination rule lives; this
 *  just writes its answer back as booleans the cue card's glyph slot reads. */
function normalizeFeatures(
  row: TimelineLaunch,
  base: TokenCueCardVM
): NonNullable<TokenCueCardVM["features"]> {
  const raw = row.features ?? base.features;
  const badges = resolveTokenBadges({
    ...raw,
    quoteAssetKey: row.quoteAssetKey,
    chain: badgeChainFrom(row.chain),
  });
  return {
    // The resolver's split, written back as the three columns the card's glyph
    // slot reads — a legacy Gold row leaves here as the split it is on chain
    // (0 / 0 / leg), so no reader downstream can prefer the retired flags.
    teamBps: badges.split?.teamBps,
    devBps: badges.split?.devBps,
    holdersBps: badges.split?.holdersBps,
    gold: false,
    bigRed: badges.contract === "bigRed",
    goldenHour: false,
    marketing: badges.marketing,
    tokenizedAgent: badges.agent,
    pairUsdc: Boolean(raw?.pairUsdc),
    quoteAssetKey: row.quoteAssetKey ?? null,
  };
}

/** Scoped chrome for THIS list only (no globals.css edit). The reduced-motion
 *  block is the no-animation guard every animated surface in this repo
 *  carries; the FLIP itself is guarded in JS (see the header note). */
// `.ctl-card` = a TIMELINE row (bordered bubble).
//
// `.ctl-tile` = a GRID tile, and it now carries NO look of its own. The tile's
// hover/selected raise moved onto TerminalQCardGrid's exact Tailwind classes so
// this grid is byte-identical to the Terminal's, which is what the founder
// asked for; a `.ctl-tile` transform rule alongside them would just fight the
// utility classes.
//
// ⚠️ THE ONE RULE KEPT IS THE REDUCED-MOTION SUPPRESSION, and it is the single
// thing here the Terminal grid does NOT have. Its tiles animate their raise
// unconditionally. Matching that literally would have meant silently deleting
// a motion accommodation from a surface that already had one — invisible to
// everyone except the users who set the preference, and a regression for them.
// It changes no layout, no spacing and no tap behaviour, so the "match exactly"
// instruction is untouched by it.
const SCOPED_CSS = `
.ctl-card{transition:border-color 200ms ease-out,transform 200ms ease-out}
.ctl-card:hover{border-color:rgba(255,255,255,.22);transform:translateY(-2px)}
@media (prefers-reduced-motion:reduce){
.ctl-card,.ctl-tile{transition:none!important}
.ctl-card:hover,.ctl-tile:hover,.ctl-tile:active{transform:none!important}
}
`;

/** Solana addresses are base58 — 32–44 chars, alphabet minus 0 O I l.
 *
 *  This is the "is there a real creator here?" test, and it is deliberately
 *  a POSITIVE shape check rather than `wire !== "anon"`:
 *    • The sentinel lives in a file this component doesn't own
 *      (serialize.ts:83 `row.creatorAddress ?? "anon"`). String-matching it
 *      couples this render to a literal that can be renamed, and would keep
 *      passing "", "  ", "unknown" or any future sentinel straight through.
 *    • It is exactly the condition under which the display is even correct:
 *      shortenWalletAddress returns its input UNCHANGED at <= 10 chars, so
 *      only a value that passes this test actually renders as `4…4`.
 *  Anything that fails it is treated as "no creator" and renders nothing. */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
function isCreatorAddress(v: string | null | undefined): boolean {
  return typeof v === "string" && BASE58_ADDRESS.test(v.trim());
}

/** Card-internal geometry this list has to mirror to place the wallet-only
 *  creator line in the card's OWN creator slot from the outside. Every value
 *  is the timeline layout's own token, not a measured fudge:
 *  108px art square + `gap-3` row gap = where the content column starts;
 *  `px-0.5` + a 24px (h-6/w-6) avatar + `gap-[7px]` = where CreatorRow's
 *  handle text starts. See the CREATOR LINE note at the call site. */
const CARD_ART_PX = 108;
const CARD_AVATAR_PX = 24;

/** The 📣 trigger sits in the same strip as CueCardMenu's ⋮ and has to read
 *  as its sibling, so it mirrors that trigger's geometry + chrome exactly
 *  (h-6 w-6, rounded-[5px], inset hairline, lift-on-hover). CueCardMenu's
 *  own TRIGGER_CLASS is module-private, so the string is repeated here
 *  rather than the button being re-implemented as a fork of the menu; the
 *  only deviation is the green hover, the app-wide callout colour. */
const CALL_TRIGGER_CLASS =
  "grid h-6 w-6 shrink-0 place-items-center rounded-[5px] bg-white/[0.03] text-ink-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] transition hover:-translate-y-px hover:bg-green-400/15 hover:text-green-300 hover:shadow-[inset_0_0_0_1px_rgba(74,222,128,0.35)] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70";

export interface CreatorTokenTimelineListProps {
  /** Rows to request (1–50, server-clamped). Default 30. */
  limit?: number;
  /** Refresh interval in ms — this is what makes new launches arrive (and
   *  therefore what fires the conveyor). 0 disables polling. Default 30000.
   *  Paused while the tab is hidden; refetches on re-show. */
  pollMs?: number;
  /** "grid" (DEFAULT, founder 2026-08-05) — the LOCKED square cue-card grid,
   *  the layout the Creators tab now renders. "timeline" — the previous wide
   *  horizontal rows. See the TWO LAYOUTS note at the top of this file.
   *  Grid is the default on purpose: a bare `<CreatorTokenTimelineList />`
   *  must never silently resurrect the layout the founder replaced. */
  layout?: "grid" | "timeline";
  /** Override the card tap entirely. When supplied it wins over BOTH the
   *  dock-population branch and the default navigation — a caller that
   *  states where a tap goes owns the whole decision. */
  onOpenToken?: (mint: string) => void;
  /** Extra classes on the list wrapper. */
  className?: string;
}

export function CreatorTokenTimelineList({
  limit = 30,
  pollMs = 30_000,
  layout = "grid",
  onOpenToken,
  className,
}: CreatorTokenTimelineListProps) {
  const isGrid = layout === "grid";
  const router = useRouter();
  // TWO JOBS, one call (see the hook — it now returns a boolean):
  //  1. Tapping a token can leave For You for the expanded trading view, which
  //     has no Docking Station column — so a docked live room would re-host
  //     itself as a MODAL over the trading view. Handing it off to the
  //     floating bubble first keeps it mounted and audible, just out of the
  //     way. NEVER close(): the space must keep running.
  //  2. Its return value IS the founder's branch condition. `true` means a
  //     room really was occupying a surface (so the dock column is not ours
  //     to take, and the tap routes to the full trading view); `false` means
  //     the column is free for the semi-expanded ticket.
  const handOffLiveRoom = useHandOffLiveRoom();
  // The dock gate + the extend-before-override dance + the identity-guarded
  // release on navigation/unmount. `open()` is deliberately unused: its
  // no-dock fallback is a floating modal, and this surface's no-dock fallback
  // is a route change.
  const { dockAvailable, openInDock, close: releaseDock } = useDockOrModal();
  // The viewer's demo switch — the fixture fallback, the demo creator row
  // and the seeded bond LCD follow it.
  const demo = useDemoMode();
  const [rows, setRows] = useState<TimelineLaunch[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await fetch(`/api/launchpad/newest?limit=${limit}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        launches?: TimelineLaunch[];
        error?: string;
      };
      // The route degrades to 200 + error rather than 500ing the feed —
      // treat that as a load failure, NOT as "no launches exist".
      if (data.error) throw new Error(data.error);
      const next = Array.isArray(data.launches) ? data.launches : [];
      setRows(next.length === 0 ? demoRows(limit, demo) : next);
      setFailed(false);
      setLoaded(true);
    } catch (err) {
      console.error("[CreatorTokenTimelineList] load failed:", err);
      // A failed POLL must not blank a populated list — keep what's on
      // screen and surface the retry line underneath it.
      setFailed(true);
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [limit, demo]);

  // Initial load — mounting this component IS the tab activation.
  useEffect(() => {
    void load();
  }, [load]);

  // Poll for arrivals. Skipped while the document is hidden (a background
  // tab shouldn't hammer the route, and its animations are suspended
  // anyway); refetches immediately when the tab comes back.
  useEffect(() => {
    if (!pollMs || pollMs <= 0) return;
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      void load();
    };
    const id = window.setInterval(tick, pollMs);
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pollMs, load]);

  const reduceMotion = useMedia("(prefers-reduced-motion: reduce)");
  // Narrow viewports: the card's fixed 108px art + 77px chart + 74px chart
  // margin + glyph column leave the text column 0px wide at a 343px card
  // (MEASURED). Both fixes use props the card already has — chart margin
  // 74 → 0 and the glyph column off — which restores 108px of text.
  // Desktop is untouched (245px of text at a 600px card, 293px at 648px).
  //   NB (2026-07-31): chartMarginRight only costs anything when a chart is
  //   actually drawn. CueCardSpark returns null with no real series and
  //   DEMO_MODE off, and the card's chart wrapper is `empty:hidden`, so on
  //   this surface today the column AND its margin are already out of the
  //   flex row (MEASURED width 0 at 1600px). The prop stays because it is
  //   the correct value the moment a real series is wired or demo is on.
  const narrow = useMedia("(max-width: 640px)");

  const items = useMemo(
    () =>
      rows.map((row) => {
        const base = launchToTokenCueVM(row, demo);
        const bondReal =
          typeof row.bondPct === "number" && Number.isFinite(row.bondPct);
        // The raw creator field off the wire: serializeForCard's
        // `creatorAddress ?? "anon"` for real rows, a fixture handle for
        // DEMO rows. Never rendered directly — see creatorMode.
        const wireCreator = base.creator.handle;
        // Only a resolved Sigma account gives this launch a profile to
        // open. Everything else is a bare creator WALLET (createdById is
        // nullable) — real data with no destination, so it must not get
        // the adapter's isReal:false "demo creator" treatment.
        const hasProfile = Boolean(row.creatorUsername?.trim());
        // THE THREE STATES (see the CREATOR IDENTITY header note). Order
        // matters: a real address always beats the demo path, so turning
        // the demo switch on can never re-label a real launch's creator.
        const creatorMode: "profile" | "wallet" | "demo" | "none" = hasProfile
          ? "profile"
          : isCreatorAddress(wireCreator)
            ? "wallet"
            : demo && wireCreator.trim() !== ""
              ? "demo"
              : "none";
        const vm: TokenCueCardVM = {
          ...base,
          // REAL columns from the route beat the client adapter's
          // hash-seeded stand-ins wherever the route supplied them.
          creatorLive: row.creatorLive ?? base.creatorLive,
          creator: hasProfile
            ? {
                handle: row.creatorUsername as string,
                avatarUrl: row.creatorAvatarUrl ?? null,
                isReal: true,
              }
            : base.creator,
          bondPct: bondReal ? Math.round(row.bondPct as number) : base.bondPct,
          bondIsReal: bondReal,
          // The route's REAL flags, NORMALISED through the one badge resolver
          // (docs/TOKEN_CONTRACTS_SPEC.md §6.1) so this list cannot drift from
          // the card: a legacy `goldenHour` row leaves here as the split
          // 0 / 0 / leg, a row with nothing set with no split at all (plain),
          // exactly what the card will draw.
          features: normalizeFeatures(row, base),
          chain: badgeChainFrom(row.chain),
        };
        return {
          vm,
          // The RAW launch, kept alongside the VM purely for the 📣 Call
          // flow: the composer needs the ticker + the REAL marketCapUsd,
          // and launchToPredictionShape is the one adapter that carries
          // them (as `tokenSubject`). Never rendered directly.
          launch: row,
          creatorMode,
          // Only ever read in the "wallet" branch, where isCreatorAddress
          // has already guaranteed shortenWalletAddress really truncates
          // (4…4) instead of echoing the value back.
          creatorWallet: wireCreator,
          creatorWalletShort: shortenWalletAddress(wireCreator),
          // With the demo switch off an unbacked bond % is seededBondingPct's
          // invention — hide the LCD instead of printing fiction.
          hideBond: !bondReal && !demo,
        };
      }),
    [rows, demo]
  );

  const baselines = useMemo(
    () =>
      items.map(({ vm }) => ({
        id: vm.mint,
        hearts: vm.hearts,
        diamonds: vm.diamonds,
      })),
    [items]
  );
  const {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onStar,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(baselines);

  // The Trenches conveyor, verbatim. Keys are always passed so the hook's
  // signature tracking stays coherent; under reduced motion no ref is
  // attached, so it has nothing to animate.
  const registerFlip = useGridFlip(items.map(({ vm }) => vm.mint));

  // ── THE TAP ──────────────────────────────────────────────────────────
  // Three destinations, decided in this order (see the header note):
  //   1. onOpenToken — a caller that states where a tap goes owns it wholly.
  //   2. the FULL trading view — because a live room was occupying the dock
  //      (we just handed it off to the bubble) or because there is no dock
  //      column here at all (< 1200px, or an off-dock route).
  //   3. the SEMI-EXPANDED ticket in the Docking Station — the default on
  //      the Creators grid, and the only branch that does NOT navigate.
  // Timeline rows always take (1)/(2): the wide row predates the dock rule
  // and the founder scoped the new behaviour to the square grid.

  /** Leave For You for the new redesigned trading page. tokenHref is the
   *  shared builder — `/trade-view-v2/<mint>`, no legacy ?v2= branch. */
  const routeToToken = useCallback(
    (mint: string) => {
      if (onOpenToken) onOpenToken(mint);
      else router.push(tokenHref(mint));
    },
    [onOpenToken, router]
  );
  // Founder 2026-08-10: every branch that used to NAVIGATE now opens the
  // semi-expanded ticket first (dock or TakeoverModalShell per the
  // platform rule); Expand inside the ticket does the navigation.
  const { openTokenSemi, portal: tokenSemiPortal } = useOpenTokenSemi();

  /** The mint whose ticket is currently in the dock. Drives the SELECTED tile
   *  raise, matching the Terminal grid, where the tile whose ticket you are
   *  looking at stays lifted so you can see which card the dock belongs to. */
  const [dockedMint, setDockedMint] = useState<string | null>(null);
  // Releasing the dock (the frame's ✕, or unmount) must drop the raise too —
  // otherwise a tile stays lifted pointing at a ticket that is no longer there.
  useEffect(() => {
    if (!dockAvailable) setDockedMint(null);
  }, [dockAvailable]);

  /** Put this launch's semi-expanded ticket in the Docking Station column. */
  const dockSemiView = useCallback(
    (launch: TimelineLaunch) => {
      // The Terminal's own two-step mapping, reused verbatim: launch →
      // TerminalEntry → Tv2TokenData. Nothing about the ticket is forked for
      // the feed; it is the same component the Terminal's Creators tab docks.
      const token = entryToTv2Token(terminalEntryFromLaunch(launch, demo));
      // RELEASE FIRST — this is load-bearing, not defensive. openInDock
      // deliberately no-ops when the override is already OURS (re-setting it
      // would throw away a live panel's internal state, e.g. a half-typed
      // trade amount), so a bare call would leave card A's ticket on screen
      // when card B is tapped. Dropping our claim first makes the swap real;
      // both setState calls land in one React batch, so the column never
      // paints empty in between.
      releaseDock();
      setDockedMint(launch.mint);
      openInDock(
        // ⚠️ WRAPPED IN DockTakeoverFrame, WHICH THE TERMINAL DOES NOT DO —
        // and the difference is the whole point. AppShell CSS-hides the entire
        // <DockStation/> module stack while an override is set. On the Terminal
        // that costs nothing: those tabs call setPageDock(true), so the dock
        // exists ONLY to host this ticket. On For You the dock is the user's
        // OWN customised stack (Live Tokens / Trending / Clips / …), so an
        // un-dismissable ticket evicts it with no way back short of leaving the
        // tab — tapping the same card again does not toggle it off, and the orb
        // only retracts the column. The frame is the documented "chrome every
        // dock takeover wears": a label and an exit ✕. `close` has a stable
        // identity precisely so it can be captured inside the docked node.
        <DockTakeoverFrame
          label="Creator token"
          // BARE (2026-08-07, founder): no header strip, no frame scroll.
          // The strip's black bar put a SECOND, bordered ✕ directly above
          // the ticket's own eye-line ✕, and its overflow-y-auto let the
          // engagement bar scroll out of a ticket that is sized never to
          // scroll. The ticket now owns both — `onClose` goes straight to
          // its eye-line ✕ below, so there is exactly one close control.
          bare
          seamless
          onClose={() => {
            releaseDock();
            setDockedMint(null);
          }}
          surface={{ kind: "token", id: launch.mint }}
        >
          <DockTokenSemiView
            token={token}
            onClose={() => {
              releaseDock();
              setDockedMint(null);
            }}
            // Tokens only on this tab. DockTokenSemiView still self-detects a
            // `phase === "presale"` row, so this flag can't contradict the data.
            presale={false}
            onExpand={() => {
              // The ⤢ second click. It routes; there is deliberately no
              // handOffLiveRoom() here. A room CANNOT be occupying the dock at
              // this moment — this ticket is in that column, and AppShell hides
              // the dock shell outright while a room holds it — so the only
              // reachable states are "no room" and "room already a bubble",
              // both of which the hook answers with a no-op. An earlier draft
              // called it anyway and claimed to cover a room opened after the
              // ticket was docked; that was doubly wrong, since this element is
              // a snapshot and would have captured a stale callback.
              routeToToken(launch.mint);
            }}
          />
        </DockTakeoverFrame>
      );
    },
    [openInDock, releaseDock, routeToToken, demo]
  );

  const openToken = useCallback(
    (launch: TimelineLaunch) => {
      // Hand off BEFORE anything else. On the routing branch that matters for
      // presentation (minimizing first means the room never renders its modal
      // surface on the destination, so there is no flash of a sheet over the
      // trading view); on the dock branch its RETURN VALUE is the decision.
      const roomHandedOff = handOffLiveRoom();
      // 2026-10-08 → 2026-08-10: the grid-only scoping is gone — timeline
      // rows get the same semi-first flow as grid tiles.
      if (!roomHandedOff && dockAvailable && !onOpenToken) {
        dockSemiView(launch);
        return;
      }
      if (onOpenToken) {
        onOpenToken(launch.mint);
        return;
      }
      // No dock (or a just-handed-off room): the shared hook opens the
      // ticket in its modal shell — never a bare navigation.
      openTokenSemi(launch);
    },
    [
      dockAvailable,
      dockSemiView,
      handOffLiveRoom,
      onOpenToken,
      openTokenSemi,
    ]
  );

  // ── 📣 Call ──────────────────────────────────────────────────────────
  // ONE composer for the whole list. `callLaunch` is both the open flag and
  // the subject, so there is no window where a stale token is on screen.
  // The 6h cooldown is global per user and shared across every Call button
  // in the app; it is read here so the trigger can refuse BEFORE the
  // composer opens, not at POST time.
  const [callLaunch, setCallLaunch] = useState<TimelineLaunch | null>(null);
  const callCooldown = useCalloutCooldownRemaining();
  const callMarket = useMemo(
    () => (callLaunch ? launchToPredictionShape(callLaunch) : null),
    [callLaunch]
  );
  const submitCall = useCallback(
    async (quote: string) => {
      if (!callLaunch) return;
      // Throws on a real failure → the composer stays open with the thesis
      // intact. A 429 resolves instead, so a cooldown closes cleanly.
      const result = await postCallout({
        subjectKind: "TOKEN",
        subjectId: callLaunch.mint,
        subjectName: callLaunch.name,
        quote,
      });
      if (!result.ok) {
        showToast(
          <span>
            On cooldown — you can call again in{" "}
            <b>{formatCalloutCooldown(result.remainingMs)}</b>.
          </span>
        );
        return;
      }
      showToast(
        <span>
          📣 Called <b className="text-green-300">${callLaunch.ticker}</b> ·{" "}
          <b className="text-green-300">+{result.reward}</b> Diamond Points
        </span>
      );
    },
    [callLaunch, showToast]
  );

  const empty = loaded && !failed && rows.length === 0;

  return (
    <div
      className={cn(
        // TIMELINE bleeds to the column edges — its rows carry their own
        // px-4, matching the PostCard column it sits among. GRID does the
        // opposite: it INHERITS the feed column's px-4 gutter so the tiles
        // line up with every other card on the page, so no -mx-4 here.
        isGrid ? "pt-3" : "-mx-4",
        className
      )}
      data-testid="creator-token-timeline"
      data-layout={layout}
    >
      <style>{SCOPED_CSS}</style>

      {empty && (
        <div className="px-6 py-16 text-center text-ink-400">
          No launches yet. The newest creator tokens land here the moment
          they mint.
        </div>
      )}

      {isGrid ? (
        /* ── SQUARE CUE-CARD GRID (founder 2026-08-05) ────────────────────
           CUE_GRID_CLASS + the cue card in its DEFAULT (square) form — the
           locked arrangement CreatorTokensView and TerminalQCardGrid render.
           The tile wrapper is TerminalQCardGrid's, reused: a role="button"
           <div> (never a <button>, which would nest the card's own ★/♥/⋮
           interactives) so a tap ANYWHERE on the tile opens the token, plus
           the FLIP ref and the raise-on-hover that is the grid's only hover
           cue.
           ENGAGEMENT DE-DUP: the square card renders its OWN CueCardReactions
           (♥ left · ◆ right) and its own ⋮ CueCardMenu internally — unlike
           the timeline layout, which renders neither. So this branch must NOT
           render the host strip below, or every tile would show two ♥/◆ pairs
           and two ⋮ menus. It still rides the SAME lifted useCardEngagement
           store: the counts and the ♥ POST are handed to the card as props,
           so there is exactly one engagement source for the list. */
        <div
          className={cn("py-3", CUE_GRID_3COL_CLASS)}
          data-testid="creator-token-grid"
          data-cols="2"
        >
          {items.map(({ vm, launch, hideBond, creatorMode }) => (
            <div
              key={vm.mint}
              ref={reduceMotion ? undefined : registerFlip(vm.mint)}
              data-mint={vm.mint}
              role="button"
              tabIndex={0}
              aria-label={`Open ${vm.name} ($${vm.ticker})`}
              onClick={(e) => {
                // CueCardMenu portals its composer / DM / React-Studio
                // modals to <body>; their clicks bubble through the REACT
                // tree to this wrapper. Only open when the click actually
                // landed inside the tile's own DOM.
                if (!e.currentTarget.contains(e.target as Node)) return;
                openToken(launch);
              }}
              onKeyDown={(e) => {
                // Only when the TILE itself is focused — not a nested
                // control or a portaled modal (preventDefault here would
                // swallow Space/newlines typed into the composer).
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openToken(launch);
                }
              }}
              // Byte-for-byte the Terminal tile's own classes
              // (TerminalQCardGrid): no hover plate, the RAISE is the whole
              // hover/selected cue, and the selected tile stays raised while
              // its ticket is the one in the dock.
              className={cn(
                "ctl-tile w-full block rounded-2xl p-2 transition-all duration-200 ease-out active:scale-[0.99] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70",
                vm.mint === dockedMint
                  ? "-translate-y-1.5"
                  : "hover:-translate-y-1.5"
              )}
            >
              <CreatorTokenCueCard
                vm={vm}
                hearts={heartsOf(vm.mint, vm.hearts)}
                diamonds={diamondsOf(vm.mint, vm.diamonds)}
                hearted={isHearted(vm.mint)}
                onHeart={onHeart}
                onStar={onStar}
                onDemoProfile={onDemoProfile}
                onToast={showToast}
                // The card's thumb + title become buttons on this handler
                // instead of <Link>s, so they take the SAME branch the tile
                // does — a stray Link would navigate past the dock rule.
                onOpen={() => openToken(launch)}
                // The tile owns the raise; two translates would compound.
                hoverLift={false}
                hideBond={hideBond}
                // Identical rule to the timeline rows: only a resolvable
                // identity may use the card's own creator row. A wallet-only
                // or absent creator draws nothing rather than let the
                // adapter's isReal:false turn a REAL launch's creator into a
                // button that toasts "is a demo creator".
                hideCreator={
                  creatorMode !== "profile" && creatorMode !== "demo"
                }
              />
              {/* NO 📣 strip here. An earlier pass added one under each tile
                  to preserve the surface's only writing control, and flagged
                  it as needing a design call — the founder made it: this tab
                  must match the Terminal's Creators tab EXACTLY, and that grid
                  carries no Call trigger. A tile is the card and nothing else.
                  (CallTrigger still serves the timeline layout, which has a
                  host strip to put it in.) */}
            </div>
          ))}
        </div>
      ) : (
        items.map(({
          vm,
          launch,
          hideBond,
          creatorMode,
          creatorWallet,
          creatorWalletShort,
        }) => {
          const open = () => openToken(launch);
          return (
          <div
            key={vm.mint}
            ref={reduceMotion ? undefined : registerFlip(vm.mint)}
            data-mint={vm.mint}
            className="border-b border-ink-600 px-4 py-3"
          >
            {/* Navigation wrapper — the timeline cue card renders no
                internal link, so the wrapper owns the click (the same
                role="link" div DiscoveryCard uses). A <div>, never a
                <button>: the card's own creator/star controls are
                interactive, and a button inside a button is the repo's
                known hydration trap. */}
            <div
              role="link"
              tabIndex={0}
              aria-label={`Open ${vm.name} ($${vm.ticker}) — trading view`}
              onClick={(e) => {
                // Portaled menus/modals from inside the card bubble
                // through the React tree — only open on real in-DOM hits.
                if (!e.currentTarget.contains(e.target as Node)) return;
                // Cmd/Ctrl/Shift-click = open-in-new-tab muscle memory; a
                // div role=link has no href to honor it, so do it by hand.
                if (e.metaKey || e.ctrlKey || e.shiftKey) {
                  window.open(tokenHref(vm.mint), "_blank", "noopener");
                  return;
                }
                open();
              }}
              onAuxClick={(e) => {
                // Middle-click — same new-tab intent as the modifier guard.
                if (e.button !== 1) return;
                if (!e.currentTarget.contains(e.target as Node)) return;
                window.open(tokenHref(vm.mint), "_blank", "noopener");
              }}
              onKeyDown={(e) => {
                // Only when the wrapper itself is focused: inner controls
                // stop click propagation, but their Enter keydown bubbles.
                if (e.key === "Enter" && e.target === e.currentTarget) open();
              }}
              className="ctl-card cursor-pointer rounded-2xl border border-ink-700 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70"
            >
              {/* CREATOR LINE — the card and the wallet-only creator line
                  share ONE grid cell (both `col-start-1 row-start-1`), so
                  the line is drawn INSIDE the card's own band instead of
                  being stacked under it. That is what makes a wallet-only
                  row the SAME HEIGHT as a handle row: the grid row is
                  sized by the taller child (the card's 108px art square),
                  and a ~24px overlay can't add to it. Stacking it as a
                  sibling added mt-2 + the line box on top of the card
                  (MEASURED at 1600px: 160.0px vs a handle row's 134.0px,
                  with the wallet text sitting 8px BELOW the art).

                  `items-end` is the whole vertical story — no offset is
                  hardcoded. The card's content column ends flush with the
                  art square, so CreatorRow's bottom IS the card's bottom;
                  bottom-aligning the overlay lands it on the same eyeline
                  by construction, and it stays there if the card's type
                  scale moves.

                  HORIZONTALLY it does mirror three of the card's own
                  tokens (CARD_ART_PX + gap-3, then px-0.5 + a
                  CARD_AVATAR_PX avatar box + gap-[7px]) to reach the same
                  left edge as a real @handle. That mirror is the honest
                  limit of fixing this from the OUTSIDE. The clean fix is
                  ONE prop on CreatorTokenCueCard —
                  `creatorSlot?: ReactNode` — rendered in place of
                  <CreatorRow> inside the timeline layout's content column
                  when supplied; this whole overlay then collapses to
                  `creatorSlot={walletLine}` and the mirrored constants
                  disappear. That file is concurrently owned, so it is
                  named here rather than edited. */}
              <div className="grid">
                <div className="col-start-1 row-start-1 min-w-0">
                  <CreatorTokenCueCard
                    vm={vm}
                    layout="timeline"
                    hearts={heartsOf(vm.mint, vm.hearts)}
                    diamonds={diamondsOf(vm.mint, vm.diamonds)}
                    hearted={isHearted(vm.mint)}
                    onHeart={onHeart}
                    onStar={onStar}
                    onDemoProfile={onDemoProfile}
                    onToast={showToast}
                    onOpen={open}
                    hideBond={hideBond}
                    // Only a resolvable identity may use the card's own
                    // creator row: "profile" links a real /profile, "demo"
                    // is the DEMO_MODE fixture path where the adapter's
                    // "demo creator" toast is literally true. "wallet"
                    // draws the overlay below; "none" draws nothing.
                    hideCreator={
                      creatorMode !== "profile" && creatorMode !== "demo"
                    }
                    hideGlyphs={narrow}
                    chartMarginRight={narrow ? 0 : 74}
                  />
                </div>

                {creatorMode === "wallet" && (
                  // An on-chain creator address with no Sigma account:
                  // real data with no destination. PLAIN TEXT — no link,
                  // no button, no toast. pointer-events-none keeps the
                  // overlay from swallowing clicks meant for the card
                  // underneath; the address itself re-enables them only so
                  // its full-value title tooltip works (a click there
                  // still bubbles to the row wrapper and opens the token,
                  // exactly like a click anywhere else on the card).
                  // `relative` is load-bearing: the cue card's <article> is
                  // positioned, so a static overlay paints (and hit-tests)
                  // BENEATH it and the tooltip never fires — MEASURED,
                  // elementFromPoint over the address returned the card's
                  // text column.
                  <div
                    data-testid="ctl-wallet-creator"
                    className="pointer-events-none relative col-start-1 row-start-1 flex items-end"
                  >
                    <span
                      aria-hidden
                      className="shrink-0"
                      style={{ width: CARD_ART_PX }}
                    />
                    <span className="ml-3 flex min-w-0 flex-1 items-center gap-[7px] px-0.5">
                      {/* Reserves the avatar box a real CreatorRow shows,
                          so the address starts on the @handle's left edge.
                          Empty on purpose: a launch with no Sigma account
                          has no avatar, and the card's InitialPfp would
                          mint a monogram identity out of a raw address. */}
                      <span
                        aria-hidden
                        className="shrink-0"
                        style={{
                          width: CARD_AVATAR_PX,
                          height: CARD_AVATAR_PX,
                        }}
                      />
                      <span
                        title={creatorWallet}
                        className="pointer-events-auto min-w-0 truncate text-[12px] font-semibold text-ink-400"
                      >
                        {creatorWalletShort}
                      </span>
                      <span className="shrink-0 rounded-[3px] bg-green-500/15 px-1.5 py-[1px] text-[9px] font-bold uppercase tracking-[0.06em] text-green-400/80">
                        creator
                      </span>
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* ◆/♥ + ⋮ — the timeline layout renders neither, so the host
                supplies the cue-card system's own pair. The ♥ rides the
                lifted useCardEngagement store, so a tap POSTs the CueHeart
                ledger and survives a tab switch / reload.
                ORDER: this row deliberately keeps the DEFAULT ◆ left · ♥
                right. The 2026-08-03 ♥-left/◆-right flip is scoped to
                SQUARE cue cards and CAROUSEL cards; this is a horizontal
                timeline conveyor row whose strip also carries the 📣 Call
                button, so it stays on the original grammar. */}
            <div className="mt-1.5 flex items-center gap-2.5 px-3">
              <CueCardReactions
                id={vm.mint}
                hearts={heartsOf(vm.mint, vm.hearts)}
                diamonds={diamondsOf(vm.mint, vm.diamonds)}
                hearted={isHearted(vm.mint)}
                onHeart={onHeart}
                className="min-w-0 flex-1"
              />
              {/* 📣 Call — see CallTrigger. This row sits OUTSIDE the
                  role="link" card wrapper, so it is a plain sibling button,
                  not a nested interactive. */}
              <CallTrigger
                ticker={vm.ticker}
                cooldownMs={callCooldown}
                onCall={() => setCallLaunch(launch)}
              />
              <CueCardMenu
                label={vm.name}
                displayName={`$${vm.ticker}`}
                quotedLaunch={toQuotedLaunch(vm)}
                share={{
                  title: vm.name,
                  subtitle: `$${vm.ticker} creator token`,
                  avatarUrl: vm.imageUrl ?? undefined,
                  message: `Check out ${vm.name} — $${vm.ticker}`,
                }}
                onToast={showToast}
              />
            </div>
          </div>
          );
        })
      )}

      {failed && !loading && (
        // Same failed-state grammar as the feed's FeedLoadError (that one
        // is module-private to FeedTabs.tsx, so it can't be imported).
        <div className="px-6 py-10 text-center">
          <p className="text-sm text-ink-400">Couldn&apos;t load new launches.</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-2 inline-flex h-6 items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 text-[10px] font-bold text-ink-200 transition hover:bg-white/10 hover:text-white"
          >
            <RotateCw size={10} />
            Retry
          </button>
        </div>
      )}

      <div className="flex h-12 items-center justify-center">
        {loading && !loaded && (
          <Loader2 size={18} className="animate-spin text-ink-400" />
        )}
        {loaded && !failed && rows.length > 0 && (
          <span className="text-xs text-ink-400">You&apos;re caught up.</span>
        )}
      </div>

      {/* 📣 Call composer — ONE for the list. Quote-first: this screen is
          what "Call" opens, and POST /api/callouts only fires when the user
          submits from it. It reads `tokenSubject` off the adapted shape, so
          it shows the token's art, ticker and REAL market cap — never a
          YES/NO row, which a token has no outcomes to price. */}
      {callMarket && (
        <MarketQuoteComposer
          open
          onClose={() => setCallLaunch(null)}
          market={callMarket}
          onSubmit={submitCall}
          calloutMode
          title="Make your call"
          ctaLabel="📣 Call it"
          ctaBusyLabel="Calling…"
          placeholder="Add your thesis (optional)…"
          dialogLabel="Make your call"
          icon={<Megaphone size={14} className="text-green-300" />}
        />
      )}

      {toastPortal}
      {tokenSemiPortal}
    </div>
  );
}

/** 📣 Call trigger — ONE definition, both layouts.
 *
 *  It opens the quote screen; NOTHING is recorded until the user submits a
 *  thesis from it. On cooldown it is a disabled COUNTDOWN, not a button that
 *  fails at POST time — the 6h global limit is visible before the composer.
 *
 *  stopPropagation is unconditional. In the timeline row the strip lives
 *  outside the card's click wrapper so it changes nothing there; in the grid
 *  it is the whole reason a tap on 📣 opens the composer instead of also
 *  opening the token underneath it. */
function CallTrigger({
  ticker,
  cooldownMs,
  onCall,
}: {
  ticker: string;
  cooldownMs: number;
  onCall: () => void;
}) {
  if (cooldownMs > 0) {
    return (
      <span
        aria-label={`Call on cooldown — ${formatCalloutCooldown(
          cooldownMs
        )} left`}
        title={`On cooldown — you can call again in ${formatCalloutCooldown(
          cooldownMs
        )}`}
        // The cooldown chip swallows the click too. It is inert as a control,
        // but inside a grid tile it still sits in the tile's own DOM, so
        // without this a tap on the countdown fell through to the wrapper and
        // docked the token — the one thing the user was NOT reaching for.
        onClick={(e) => e.stopPropagation()}
        className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[5px] bg-white/[0.03] px-1.5 text-[10px] font-bold tabular-nums text-ink-500 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]"
      >
        <Megaphone size={12} />
        {formatCalloutCooldown(cooldownMs)}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onCall();
      }}
      aria-label={`Call $${ticker}`}
      title={`Call $${ticker}`}
      className={CALL_TRIGGER_CLASS}
    >
      <Megaphone size={14} />
    </button>
  );
}

/** Local matchMedia subscription — the house pattern (each component owns
 *  its own; there is no shared hook in this repo). SSR renders `false`. */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(query);
    const sync = () => setMatches(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

/** THE ONLY FIXTURE PATH IN THIS FILE, and it follows the viewer's demo
 *  switch. With it off an empty TokenLaunch table renders the honest
 *  empty state. Reuses the existing FAKE_SIGMA_LAUNCHES helper — no new
 *  invented tokens — re-sorted newest-first to match the real ordering. */
function demoRows(limit: number, demo: boolean): TimelineLaunch[] {
  if (!demo) return [];
  return liveFairLaunches(demo)
    .slice()
    .sort(
      (a, b) =>
        new Date(b.launchedAt).getTime() - new Date(a.launchedAt).getTime()
    )
    .slice(0, limit);
}
