"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Coins, Hash, Heart, Lock, Plus, Search, Swords, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatUsdCompact } from "@/lib/communities/format";
import { formatCount } from "@/lib/streams/format";
import type { CommunityCardVM } from "@/lib/communities/discovery";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { CARD_GRID_CLASS, CARD_GRID_HOST_CLASS } from "./cardGrid";
import { TOP_ROW_MARGIN } from "./topRow";
import {
  RAIL_HEADER_CLASS,
  RAIL_LIST_CLASS,
  RAIL_PANEL_CLASS,
  RAIL_ROW_CLASS,
} from "./railChrome";
import { LeaderboardsDockPanel } from "./LeaderboardsDockPanel";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { CUE_GRID_3COL_CLASS } from "@/components/cuecards/PageChrome";
import { useRouter } from "next/navigation";
import { DockTokenSemiView, type SemiChatOffPanel } from "@/components/dock/DockSemiExpanded";
import { TakeoverModalShell } from "@/components/dock/useDockOrModal";
import { demoFairLaunches } from "@/lib/launchpad/demoLaunches";
import {
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { Tv2TokenData } from "@/components/launchpad/tradeViewV2/tokenContext";
import { LivePill } from "@/components/streams/LivePill";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import type { TerminalColumns } from "@/lib/terminal/useTerminalColumns";
import { CreatorRow } from "@/components/cuecards/CreatorRow";
import { CueCardReactions } from "@/components/cuecards/CueCardReactions";
import { CueAgeStamp } from "@/components/cuecards/CueAgeStamp";
import { SyndicatesBoard } from "@/components/syndicates/SyndicatesBoard";
import { CreateDockPanel } from "@/components/communities/CreateDockPanel";
import { EngagementLeaderboardPanel } from "@/components/marketing/EngagementLeaderboardPanel";
import { demoSyndicates, type SyndicateVM } from "@/lib/syndicates/demo";
import { loadLocalSyndicates } from "@/lib/syndicates/store";

import {
  boardRowFromFrat,
  demoFrats,
  type FratVM,
} from "@/lib/frats/demo";
import {
  fetchServerFrats,
  loadFratMembersMap,
  loadLocalFrats,
} from "@/lib/frats/store";
import { CommunityArt } from "./CommunityArt";
import {
  GrindPeek,
  PreLaunchTab,
  TopPreLaunchesPanel,
} from "@/components/grind/PreLaunchTab";
import { GrindLeaderboard } from "@/components/grind/GrindLeaderboard";
import { demoGrindProjects } from "@/lib/grind/demo";
import type { GrindProjectVM } from "@/lib/grind/types";
import { CommunitySpark } from "./CommunitySpark";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { CommunityMenu } from "./CommunityMenu";
import type { HeartTapRects } from "./CommunityReactions";

// Communities discovery — the DEX's CREATORS TAB since 2026-11-23 (founder:
// every launch auto-creates a community, so Creators and Communities were one
// surface twice). /launchpad?tab=creator mounts this view with `inTerminal`;
// /communities redirects there and no longer has a left-nav row. The dev
// /preview shell still mounts it as the standalone page it was.
//
// The current unified-hub layout:
// segmented Communities | Frats | Pre-launch page tabs + the always-visible
// Create CTA (chrome comes from the shell-level SigmaTopBar, not a page top
// bar), the platform-standard PageRailAlternator Trending ⇄ Dex Boost
// carousel above the tabs' bodies, then per-tab bodies — Frats mounts
// SyndicatesBoard; Communities renders the ALL COMMUNITIES head,
// gate-pill/search/sort controls (the grid filter lives HERE), and a
// fixed-ceiling 1/2/3/4-column grid of CommunityGridCards (the exact Creator
// Token cue-card grammar: 1:1 art + spark overlay + identity rows);
// Pre-launch renders the same cards in the same grid.
//
// THE LEADERBOARDS LIVE IN THE DOCKING STATION ONLY (founder 2026-11-24, the
// Creators layout pass: "Move both leaderboards into the docking station on
// the right so they fill it completely ... When the docking station is
// closed, the main area shows just the normal community grid ... The
// leaderboards only appear when the docking station is open."). The
// engagement board and Top Communities (Top Pre-launches on the Pre-launch
// tab) are two toggled views of one dock panel, LeaderboardsDockPanel; the
// main area has no rail, and nothing is stacked above the grid. Below the
// dock's 1200px floor there is no dock, so there are no leaderboards.
//
// Heart taps ride the shared useCardEngagement store — the app-wide
// DiamondRewards bus, the CueHeart ledger and the standard once-per-hour
// per-community cooldown.
// A community card opens its room at /c/[mint] — UNLESS its creator launched
// without a chat (Community.chatEnabled = false, founder 2026-10-17), in
// which case the click opens the token's semi-expanded trading view: in the
// Docking Station where one exists, in its modal seat everywhere else. Only
// creator avatars/@handles route to /profile.

/** Layout effects never run during SSR, and React warns when one is mounted
 *  there — the standard isomorphic guard (DiamondsView's, for the same
 *  reason: the dock's default must land before the first painted frame). */
const useIsoLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Set once this page load's X OAuth return (?x=) has opened the dock — see
 *  "THE X CONNECT RETURN" in CommunitiesView. Module scope on purpose: a hub
 *  remounted without a navigation must not act on it again, and the next
 *  full load (every OAuth return is one) starts it false. */
let xConnectReturnHandled = false;

type GateFilter = "all" | "gated" | "open";
type Sort = "trending" | "members" | "holders" | "mcap" | "new";
type PageTab = "communities" | "frats" | "prelaunch";

function parsePageTab(v: string | null): PageTab {
  // Legacy deep links from the Syndicates era land on the unified tab.
  if (v === "frats" || v === "syndicates") return "frats";
  // The one-day "grinding" alias is gone with the rest of that naming
  // (founder 2026-10-16). It only ever covered links shared inside a single
  // day, none of which are public — unlike syndicates->frats above, which
  // protects a real rebrand's worth of them.
  if (v === "prelaunch") return "prelaunch";
  return "communities";
}

/* THE GRIND LEADERBOARD LIVES HERE — NOW BUILT, see the status note at
   the end of this block (founder
   2026-10-13). Written down now so the next pass has the shape rather than
   re-deriving it, and placed on GATE_FILTERS because this is the control it
   sits beside.

   WHAT EXISTS TODAY: these three filters cover communities whose token is
   ALREADY LIVE — token-gated, open, or both.

   WHAT SHIPPED 2026-10-15: the PRE-LAUNCH TAB — launches that are NOT live yet
   but are being actively grinded for. Same card graphics, same layout; the
   difference is the thing being ranked, not the furniture. Cue cards left,
   the selected project's leaderboard right.
     • THE CARD STATES THE DEAL, THE BOARD RANKS PEOPLE. Threshold, window,
       allocation and the burn condition live on the cue card and never on the
       leaderboard (founder 2026-10-15).
     • STILL TO COME: the NFT sub-tab. The original plan was two sub-tabs,
       tokens and NFTs; only tokens were asked for, and collections are absent
       from CreatorLaunchVM anyway, so there is nothing to list yet.

   WHERE THE RANKING COMES FROM — and this is the part that does not exist:
     • The creator picks a GRIND HASHTAG at creation (see
       components/create/CreateConsole.tsx). It replaces the ticker for X
       tracking because tickers collide on X and pull up charts; a hashtag is
       unique and carries no token connotation, which also lets the NFT side
       use the identical mechanism despite having no ticker.
     • A holder qualifies ONLY after authorising Sigma to read their X
       activity from the button on their profile page, and only posts tagging
       that hashtag count.
     • The X API is polled EVERY 24 HOURS and distilled into the leaderboard.
     • The leaderboard then feeds two different things: a token's AIRDROP
       ALLOCATION share, and a collection's WHITELIST spots (hybrid — curated
       handles the creator added outrank it, the remainder fills top-down).

   HOW THE RANKING IS SCORED — tiered, and weighted to resist gaming. Point
   values are TBD; THE ORDERING IS DECIDED and encodes the intent:
     1. the post itself (most), 2. comments (the strongest signal of real
     engagement), 3. views, 4. likes (least — easiest to farm).
   Do not reorder these to match whatever the API returns most cheaply.
   A post carrying MORE THAN ONE project hashtag SPLITS ITS POINTS EVENLY —
   two halve, three divide in thirds. Without that rule the optimal play is one
   post tagging every live project, which would make every leaderboard the
   same leaderboard.

   THE CARD CARRIES A HOVER BUBBLE reading "updates every 24 hours". One API
   call a day is the budget; 12 hours is available if fresher data is ever
   wanted, and 24 is the default.

   STATUS, 2026-10-15 — the pipeline now EXISTS but holds nothing:
     • BUILT: lib/grind/scoring (log-compressed weights 50/30/5/1),
       lib/grind/xSearch, /api/grind/cron/pull (daily, GRIND_PULL_UTC_HOUR in
       lib/marketing/poll.ts), and the four tables, applied. Spec:
       X_AUTHORIZATION_SPEC.md.
     • ⛔ BLOCKED: X API credits are at zero, so every search returns 402 and
       GrindScore is empty. The cron answers 503 BUDGET_EXHAUSTED rather than
       a false 200.

   STATUS, 2026-10-17 — CONVERGED (docs/pre-launch-marketing-2026-10-17.md
   §3.5a). The tab lists the REAL campaigns the composer's pre-launch
   marketing step registers: the host passes them as `grindProjects`
   (lib/grind/preLaunch.ts — hashtag campaigns, Open or Whitelist, window
   open), read through lib/communities/creatorsHub.ts since 2026-11-23
   (the DEX's Creators tab; the /communities page that used to pass them is
   a redirect now). X OAuth exists (the XConnectModal round trip) and
   the peek and the board carry its control. Until credits land the real
   boards are honestly empty; the threshold meter is the chain's count. Do
   not wire demo data into a real row to make it look populated: a
   leaderboard that invents grinders claims people earned allocation they
   did not. */
const GATE_FILTERS: { key: GateFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "gated", label: "Token-gated" },
  { key: "open", label: "Open" },
];

const SORTS: { key: Sort; label: string }[] = [
  { key: "trending", label: "Trending" },
  { key: "members", label: "Most members" },
  { key: "holders", label: "Most holders" },
  { key: "mcap", label: "Market cap" },
  { key: "new", label: "Newest" },
];

const fmtAge = (days: number) => (days >= 1 ? `${days}d` : "<1d");

const MC_GLOW = { textShadow: "0 0 8px rgba(74,222,128,0.4)" } as const;

export function CommunitiesView({
  communities,
  railColumns,
  syndicates,
  grindProjects,
  inTerminal = false,
  search,
  onSearchChange,
  onOpenTokenV2,
  onOpenRailEntry,
  urlReady = true,
}: {
  communities: CommunityCardVM[];
  /** Optional host-supplied board columns for the trending carousel below.
   *  ABSENT on the real /communities route, where the rail keeps resolving
   *  its own value (and its honest empty strip). The dev-only /preview route
   *  passes a fixture so the rail renders populated there without touching
   *  the app-wide NEXT_PUBLIC_DEMO_MODE flag. */
  railColumns?: TerminalColumns;
  /** Optional host-supplied Syndicates cohort — same contract as
   *  railColumns: ABSENT on the real route (which sources the demo cohort
   *  via demoSyndicates(demo), the viewer's switch); the dev-only /preview
   *  route passes the fixture directly. */
  syndicates?: SyndicateVM[];
  /** Pre-launch grinds for the Pre-launch tab. The real route passes the
   *  real campaigns (lib/grind/preLaunch.ts) whenever there is at least one;
   *  absent, the tab stands in the demo cohort (switch off: the honest
   *  empty state) — real and fixture rows never share the grid, and only a
   *  fixture row (`sample`) wears the preview chip. The dev-only /preview
   *  route passes the fixture directly. */
  grindProjects?: GrindProjectVM[];
  /** TERMINAL-EMBED MODE — set only when the DEX's Creators tab mounts this
   *  hub (founder 2026-11-23: every launch auto-creates a community, so the
   *  Creators tab now renders this whole view and /communities redirects
   *  there). The Thesis tab's `wide` embed is the precedent. It changes
   *  exactly what the host page already owns, and nothing else:
   *    • the page tab rides `?section=` instead of `?tab=` — the Terminal's
   *      own tab lives in ?tab=, and this view's writer deleting it (the
   *      default tab) or overwriting it (?tab=frats) sent every reload,
   *      share and Back to the DEX tab;
   *    • the first row's top margin, which sits under the Terminal's tab
   *      row rather than the shell bar;
   *    • the dock's closed-by-default, which the host asserts the moment
   *      its tab is chosen (this view mounts later, once data lands).
   *  EVERY SECTION STILL RENDERS, its own Trending ⇄ Dex Boost carousel
   *  included (founder 2026-11-24: "No hidden modules, no suppressed
   *  sections. Whatever Communities displayed before, it all renders
   *  visibly in that tab."). The Creators tab mounts no carousel of its own
   *  for this one to duplicate, and it lets the page scroll as /communities
   *  did. The leaderboards are the exception the founder set later that
   *  day: they live in the Docking Station, on every mount (see the file
   *  header). Absent (the dev /preview mount, which wraps this view in the
   *  real AppShell, dock included), the view is the standalone page it was,
   *  its boards docked the same way. */
  inTerminal?: boolean;
  /** Host-owned search text (the Terminal's top-bar search). Given, the
   *  grid's search box and the top bar edit ONE query; absent, the box keeps
   *  its own state. */
  search?: string;
  onSearchChange?: (value: string) => void;
  /** Host route to a token's full in-page V2 (⤢ Expand, or a card whose
   *  token cannot be resolved). The Terminal passes its own opener so the
   *  view stays on the Creators tab; absent, it navigates to the DEX tab's
   *  ?v2= as before. */
  onOpenTokenV2?: (mint: string) => void;
  /** Host route for a click on the carousel's cards. The Terminal passes
   *  the same in-page opener its other tabs' carousels use, so the token's
   *  V2 opens on the Creators tab; absent, the carousel's own default lands
   *  on the DEX tab's ?v2=. */
  onOpenRailEntry?: (entry: TerminalEntry) => void;
  /** False while the host's own navigation onto this view is still in
   *  flight. The DEX paints its cached hub the instant Creators is clicked,
   *  before the router has moved to ?tab=creator; a URL write in that window
   *  would be overwritten when the navigation lands, and the section picked
   *  meanwhile would snap back. The mirror below holds its writes until this
   *  turns true, then writes the current state once. Default true. */
  urlReady?: boolean;
}) {
  // ── Search / filter / sort, MIRRORED IN THE URL ──────────────────────
  // These three were plain useState with nothing behind them, so leaving
  // the page threw them away: open a community, hit Back, and the browser
  // faithfully restored the scroll offset (y=217) into a list that had
  // silently reset to All / no search / Trending — i.e. the user landed
  // mid-page inside a DIFFERENT, longer list than the one they left.
  //
  // Reading the initial value from the query string (and writing it back)
  // makes Back restore the same list the offset was measured against. (The
  // DEX's Creators tab scrolls the window too, so Back works the same way
  // there; the host also puts the hub back where it was when a token view
  // or Swap closes over it.) The
  // writes go through history.replaceState rather than router.replace on
  // purpose: the host page is `force-dynamic`, so a router navigation per
  // keystroke would re-run getCommunities() on the server every letter.
  // Next syncs the native call into useSearchParams (client-side, no server
  // request) — PROVIDED the call does not hand Next its own history state:
  // see the ⚠️ on the mirror below. Reading from useSearchParams (not
  // window.location) keeps SSR and the first client render agreeing on a
  // deep-linked ?gate=…&q=… load.
  const searchParams = useSearchParams();
  // The viewer's demo switch (pinned per page): the fixture cohorts below
  // stand in only when it is on.
  const demo = useDemoMode();
  // Which query key carries the page tab — see the `inTerminal` prop: the
  // DEX owns ?tab= for its own tabs, so embedded the hub's tab is ?section=.
  const pageTabKey = inTerminal ? "section" : "tab";
  const [tab, setTab] = useState<PageTab>(() =>
    parsePageTab(searchParams.get(pageTabKey))
  );
  // URL → state resync for the page tab. Unlike q/gate/sort (whose only
  // writer is this component), the tab key has OUTSIDE writers: a router
  // navigation onto the mounted route (the top bar's "Browse the Frats
  // board" link) would otherwise leave the page stuck on the old tab under a
  // URL that says otherwise. Also what makes Back/Forward restore the tab.
  // KEYED ON THE KEY'S VALUE, not on the searchParams object — the host's
  // pattern for its own ?tab= — so a navigation that changes only OTHER
  // params (the DEX landing its own ?tab=creator switch) can never reset a
  // section the viewer just picked. No loop with the mirror effect below:
  // once the mirror writes, url and state already agree.
  const urlPageTab = searchParams.get(pageTabKey);
  useEffect(() => {
    const urlTab: PageTab = parsePageTab(urlPageTab);
    setTab((cur) => (cur === urlTab ? cur : urlTab));
  }, [urlPageTab]);
  // The search text: the host's when it owns one (the DEX's top-bar search
  // edits this same query), else local. A host query starts empty — the
  // Terminal clears its search on every tab switch — so a ?q= the URL
  // carries (a Back onto a filtered list) is handed to the host once.
  const [localQ, setLocalQ] = useState(() => searchParams.get("q") ?? "");
  const q = search ?? localQ;
  const setQ = onSearchChange ?? setLocalQ;
  const seededHostQuery = useRef(false);
  useEffect(() => {
    if (seededHostQuery.current || !onSearchChange) return;
    seededHostQuery.current = true;
    const urlQ = searchParams.get("q") ?? "";
    if (urlQ && !search) onSearchChange(urlQ);
    // Mount-only seed; later edits flow through `search` itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [gate, setGate] = useState<GateFilter>(() =>
    GATE_FILTERS.some((f) => f.key === searchParams.get("gate"))
      ? (searchParams.get("gate") as GateFilter)
      : "all"
  );
  const [sort, setSort] = useState<Sort>(() =>
    SORTS.some((s) => s.key === searchParams.get("sort"))
      ? (searchParams.get("sort") as Sort)
      : "trending"
  );

  // Defaults stay OUT of the URL, so a plain visit keeps a clean address
  // and any param the host owns (the DEX's ?tab=, /preview's ?view=) rides
  // through untouched — this rewrites the existing query, it never
  // replaces it.
  //
  // ⚠️ replaceState(NULL, …), NOT replaceState(window.history.state, …).
  // Next's own history entries carry an `__NA` marker, and its patched
  // replaceState treats any call that passes one as its OWN write: it
  // updates the address bar and skips the router. That is what this used
  // to do, so useSearchParams never saw a section / q / gate / sort picked
  // here — a remount without navigation (the DEX's Swap view and back)
  // then restored stale state from the router, and an outside link to the
  // URL the router still held (the Frats board) changed nothing. With
  // `null`, Next copies its internal tree into the entry itself (Back and
  // Forward keep working) and syncs the router on the client.
  //
  // Held while `urlReady` is false (the host's navigation onto this view
  // is still in flight); `urlReady` is a dependency, so the current state
  // is written the moment it lands.
  useEffect(() => {
    if (!urlReady) return;
    const next = new URLSearchParams(window.location.search);
    const set = (key: string, value: string, isDefault: boolean) => {
      if (isDefault) next.delete(key);
      else next.set(key, value);
    };
    set(pageTabKey, tab, tab === "communities");
    set("q", q.trim(), q.trim() === "");
    set("gate", gate, gate === "all");
    set("sort", sort, sort === "trending");
    const qs = next.toString();
    const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (url !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", url);
    }
  }, [tab, q, gate, sort, pageTabKey, urlReady]);

  // Lifted reaction state — one tap updates the community's trending tile,
  // grid card AND Top Earners row in lockstep. This IS the store that was
  // extracted out of this component into useCardEngagement; mounting the
  // shared hook (rather than keeping the local copy it was cut from) is what
  // gives communities the real CueHeart ledger: taps POST /api/cue-hearts,
  // page loads hydrate the true totals plus the caller's server-side
  // cooldown, and a write that fails reverts the bump AND clears the local
  // stamp — the old local-only copy left the hour-long cooldown behind for a
  // heart that was never recorded anywhere.
  //
  // Subjects are keyed by MINT, the same unprefixed sigma:heart:<mint>
  // subject the launch cue cards use, so one token's heart holds its window
  // across both surfaces (see src/lib/heartCooldown.ts on keying a subject
  // consistently everywhere it can be rewarded).
  /* ⚠️ PRE-LAUNCH CARDS MUST BE IN HERE TOO. useCardEngagement.onHeart opens
     with `const base = baseline(id); if (!base) return;`, so a card whose
     mint is not registered swallows every tap SILENTLY — no count, no
     animation, no error. That is exactly what happened when the Pre-launch
     grid first got its heart: the button rendered, the click landed, and
     nothing moved. The tab's rows below are whichever cohort it shows —
     the real campaigns, or the DEMO_MODE stand-in when there are none. */
  /* Resolved ONCE and used by both the engagement baselines and the tab, so
     the two can never disagree about which projects exist. They did disagree
     once: baselines read `grindProjects ?? []` while the tab had moved on to
     the DEMO_MODE cohort, which made every pre-launch heart a silent no-op
     (useCardEngagement.onHeart opens `const base = baseline(id); if (!base)
     return;` — no count, no animation, no error). */
  const preLaunchProjects = useMemo(
    () => grindProjects ?? demoGrindProjects(demo),
    [grindProjects, demo]
  );

  const baselines = useMemo(
    () => [
      ...communities.map((c) => ({
        id: c.mint,
        hearts: c.hearts,
        diamonds: c.diamonds,
      })),
      ...preLaunchProjects.map((p) => ({
        id: p.card.mint,
        hearts: p.card.hearts,
        diamonds: p.card.diamonds,
      })),
    ],
    [communities, preLaunchProjects]
  );
  const {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(baselines);

  // ── Docking Station behavior (founder 2026-08-18; 2026-11-24) ────────
  // Closed by DEFAULT on this page (mount-only — reopening then switching
  // tabs must not re-close it). The dock is where the leaderboards live
  // (LeaderboardsDockPanel, the PredictionMarketsPageLayout dockOverride
  // pattern) and the only place they render: since 2026-11-24 there is no
  // in-page rail to fall back to, open or closed.
  //
  // ⚠️ A PAGE OPINION, NOT THE SESSION FLAG (2026-11-23). This was
  // setDockExtended(false), which writes the module-scope session value
  // DockUxContext forbids pages to touch. Once this view became the DEX's
  // Creators tab — entered and left on every tab click — that would have
  // shut the dock for the rest of the session on every other Terminal tab
  // and every dock page. setPageDockExtended(false) is DiamondsView's
  // page-scoped channel: the cleanup hands the dock back to the session
  // value when the view unmounts, and the viewer working the orb (or any
  // open-in-dock path below, which call setDockExtended(true)) outranks it.
  // A layout effect so the dock's closed state lands before the first
  // painted frame, as on /diamonds.
  //
  // Embedded (inTerminal) the HOST asserts the same default the instant its
  // Creators tab is chosen — earlier than this view can, since it mounts
  // only once the directory lands — so this one stands down there: a second
  // assertion on mount would re-close a dock the viewer opened meanwhile.
  const {
    setDockExtended,
    setPageDockExtended,
    setDockOverride,
    dockOverride,
    dockExtended,
    providerPresent,
  } = useDockUx();
  const wideDesktop = useWideDesktop();
  useIsoLayoutEffect(() => {
    if (inTerminal) return;
    setPageDockExtended(false);
    return () => setPageDockExtended(null);
  }, [inTerminal, setPageDockExtended]);
  // providerPresent: the no-provider preview fallback reads extended=true
  // with no dock column — never switch to the dock-open layout there.
  const dockOpen = wideDesktop && dockExtended && providerPresent;
  const router = useRouter();
  // A token's full in-page V2 (⤢ Expand, or a card whose token cannot be
  // resolved): the host's opener when embedded — the DEX keeps the viewer
  // on its Creators tab — else the DEX tab's ?v2= as before. Read through a
  // ref because the dock effect below captures its node once per run.
  const openTokenV2 = (mint: string) => {
    if (onOpenTokenV2) onOpenTokenV2(mint);
    else router.push(`/launchpad?tab=dex&v2=${mint}`, { scroll: false });
  };
  const openTokenV2Ref = useRef(openTokenV2);
  openTokenV2Ref.current = openTokenV2;
  // ONE ticket slot for every card-opened trading view, so the single dock
  // effect below can arbitrate it against the + Create flow and the Top
  // Communities panel. `seat` is decided when the ticket opens and never
  // re-decided: a dock ticket whose dock goes away (the window narrows) waits
  // for it to come back rather than leaping into a modal nobody asked for,
  // and a modal ticket stays a modal if the window widens under it.
  const [dockTicket, setDockTicket] = useState<{
    mint: string;
    token: Tv2TokenData;
    seat: "dock" | "modal";
    /** A chat-off PRE-LAUNCH card's project: its airdrop board rides the
     *  ticket's chat seat (§3.5a — "a pre-launch card whose chat is off
     *  opens the dock's trading view with the board"). */
    preLaunch?: GrindProjectVM;
  } | null>(null);
  const canDock = wideDesktop && providerPresent;

  // Gated-community "peek" (founder 2026-08-18): clicking a token-gated
  // card does NOT enter the chat — it opens the dock with the token's
  // semi-expanded chart. UNCHANGED, and still DEMO-ONLY: it resolves the mint
  // through the demo registry, so a real gated card falls straight through to
  // its room at /c/[mint] — where the room docks the same trading view beside
  // the chat on its own (CommunityPage, founder 2026-10-16). A chat-ON card
  // keeps today's behaviour exactly; the chat-OFF branch is below.
  const peekGatedChart = (c: CommunityCardVM, e: React.MouseEvent) => {
    if (!c.gated) return; // open community → the room docks its own chart
    if (!wideDesktop) return; // no dock below 1200 — fall through to the gate wall
    // Second click on the card whose chart is ALREADY docked → enter (the
    // founder's post-buy path: the server gate decides at /c/[mint]).
    if (dockTicket?.mint === c.mint) return;
    const launch = demoFairLaunches(demo).find((l) => l.mint === c.mint);
    if (!launch) return; // mint outside the terminal registry — gate wall
    e.preventDefault();
    setDockTicket({
      mint: launch.mint,
      token: entryToTv2Token(terminalEntryFromLaunch(launch, demo, "new")),
      seat: "dock",
    });
    setDockExtended(true);
  };

  // ── NO CHAT → THE TRADING VIEW (founder 2026-10-17, audit §9) ──
  // "A token with no backend chat, when clicked from the communities page,
  // opens the extended semi-expanded trading modal in the docking station
  // instead." There is no room to enter, so the click never navigates: it
  // opens the REAL token's ticket at EVERY width — the dock where one exists,
  // the same ticket in its modal shell where it does not (useOpenTokenSemi's
  // platform rule; never a dead click).
  //
  // The token is resolved from the CARD'S OWN MINT through the one by-mint
  // reader every cold deep link uses (/api/launchpad/[mint] →
  // terminalEntryFromLaunch → entryToTv2Token, CommunityPage's exact chain),
  // never through the demo registry the peek above reads — which held no real
  // token, so a real card could never open there. That route also answers the
  // demo fixtures under DEMO_MODE, so a walkthrough takes the same path.
  // If it cannot resolve the token, the click routes to the token's own page
  // (its cold ?v2= resolver) rather than open an empty ticket.
  const ticketSeq = useRef(0);
  const openTradingTicket = (
    c: CommunityCardVM,
    e: React.MouseEvent,
    preLaunch?: GrindProjectVM
  ) => {
    e.preventDefault();
    // On a phone a coin has one page, whatever list it is opened from. A pre-launch card keeps
    // the ticket: its airdrop board is in no other place.
    if (!preLaunch && phoneLayoutNow()) {
      openTokenV2Ref.current(c.mint);
      return;
    }
    // Already open for this card. A second click must still SHOW it: the
    // viewer may have retracted the dock (the orb), or narrowed the window
    // until the dock went away — either way the ticket is held but unseen.
    if (dockTicket?.mint === c.mint) {
      if (dockTicket.seat === "modal") return; // on screen already
      if (canDock) {
        setDockExtended(true);
        return;
      }
      setDockTicket({ ...dockTicket, seat: "modal" });
      return;
    }
    const seat: "dock" | "modal" = canDock ? "dock" : "modal";
    const seq = ++ticketSeq.current;
    void (async () => {
      let launch: FakeSigmaLaunch | null = null;
      try {
        const res = await fetch(`/api/launchpad/${encodeURIComponent(c.mint)}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const body = (await res.json()) as { launch?: FakeSigmaLaunch };
          launch = body.launch ?? null;
        }
      } catch {
        launch = null;
      }
      if (seq !== ticketSeq.current) return; // a newer click superseded this one
      if (!launch) {
        openTokenV2Ref.current(c.mint);
        return;
      }
      // Bucket from lifecycle phase — the board's grouping, as CommunityPage
      // and the launchpad's cold deep-link resolver map it.
      const bucket =
        launch.phase === "graduated"
          ? ("graduated" as const)
          : launch.phase === "live"
            ? ("mid" as const)
            : ("new" as const);
      const token = entryToTv2Token(terminalEntryFromLaunch(launch, demo, bucket));
      setDockTicket({
        mint: c.mint,
        // The click branched on the CARD's chat flag, so the ticket says the
        // same thing even if the by-mint read did not carry the community
        // (its chatEnabled is optional on the wire): the view then offers no
        // chat — and, for a pre-launch, docks the board in that seat.
        token:
          c.chatEnabled === false
            ? { ...token, launch: { ...token.launch, chatEnabled: false } }
            : token,
        seat,
        preLaunch,
      });
      if (seat === "dock") setDockExtended(true);
    })();
  };

  /** A Pre-launch card's click. Chat ON → the card's Link opens the room,
   *  whose dock hosts the board (no interception). Chat OFF → there is no
   *  room, so the trading view opens with the board in its chat seat — the
   *  communities grid's own no-chat path (openTradingTicket), extended with
   *  the board rather than forked. The board is never behind the gate: the
   *  gate guards a chat and a join, and this path has neither. */
  const onPreLaunchNavigate =
    (proj: GrindProjectVM) => (c: CommunityCardVM, e: React.MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      if (c.chatEnabled === false) openTradingTicket(c, e, proj);
    };

  /** The chat seat's board for a pre-launch ticket — the room's own
   *  GrindLeaderboard, totals and Connect X included. */
  const boardSeat = (proj: GrindProjectVM | undefined): SemiChatOffPanel | undefined =>
    proj
      ? {
          label: "Airdrop leaderboard",
          openInitially: true,
          content: (
            <div className="flex min-h-0 flex-1 flex-col">
              <GrindLeaderboard
                key={`grind-${proj.card.mint}`}
                tag={proj.hashtag}
                rows={proj.board}
                totalPoints={proj.totalPoints}
                participants={proj.participants}
                cut={proj.cut}
                connectX={!proj.sample}
                // Who is paid and where the viewer stands, plus the claim for
                // a wallet with a leaf (review fix, 2026-10-17).
                campaign={{ mint: proj.card.mint, mode: proj.mode, viewerIsCreator: proj.viewerIsCreator }}
                claim={proj.claim}
              />
            </div>
          ),
        }
      : undefined;

  /** THE card click: chat off → the trading view; chat on → today's path
   *  (the demo peek, else the Link navigates to the room). `chatEnabled`
   *  absent reads as on — the column's default. */
  const onCardNavigate = (c: CommunityCardVM, e: React.MouseEvent) => {
    // A modified or non-primary click (new tab, new window) is the viewer
    // asking for the LINK — /c/[mint], the community's public entry, which
    // says plainly when there is no chat. Never hijack it.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (c.chatEnabled === false) {
      openTradingTicket(c, e);
      return;
    }
    peekGatedChart(c, e);
  };
  // The Top Communities panel can be docked, and a docked node is a snapshot
  // taken when the dock effect last ran — so its rows call through a ref that
  // always holds this render's handler, never a stale one.
  const onCardNavigateRef = useRef(onCardNavigate);
  onCardNavigateRef.current = onCardNavigate;
  const navigateFromPanel = useRef(
    (c: CommunityCardVM, e: React.MouseEvent) => onCardNavigateRef.current(c, e)
  ).current;
  const closeTicket = () => {
    ticketSeq.current += 1; // a fetch still in flight must not reopen it
    setDockTicket(null);
  };

  // ── Syndicates tab ───────────────────────────────────────────────────
  // Cohort = locally created crews (localStorage, hydrated AFTER mount so
  // SSR and the first client render agree) on top of the host fixture
  // (/preview) or the demo cohort (the viewer's switch). Ranking happens in
  // the board.
  const [createOpen, setCreateOpen] = useState(false);
  const [localSyndicates, setLocalSyndicates] = useState<SyndicateVM[]>([]);
  useEffect(() => {
    setLocalSyndicates(loadLocalSyndicates());
  }, []);
  // ── Frats tab — same client-side cohort recipe as syndicates. ──────
  const [localFrats, setLocalFrats] = useState<FratVM[]>([]);
  const [rosterOverlay, setRosterOverlay] = useState<
    ReturnType<typeof loadFratMembersMap>
  >({});
  useEffect(() => {
    setLocalFrats(loadLocalFrats());
    setRosterOverlay(loadFratMembersMap());
  }, []);
  // Server frats (POST /api/frats era) — fetched once after hydration,
  // non-blocking: the board paints local/demo rows immediately and the
  // server rows merge in when they land ([] on any failure).
  const [serverFrats, setServerFrats] = useState<FratVM[]>([]);
  useEffect(() => {
    let alive = true;
    void fetchServerFrats().then((rows) => {
      if (alive && rows.length > 0) setServerFrats(rows);
    });
    return () => {
      alive = false;
    };
  }, []);
  // ── The unified board list (founder 2026-08-18: Frats are THE
  //    category — ALL frats board and accumulate P&L). Sources merge in
  //    precedence order: local creations (both eras' stores) over the
  //    host fixture / demo cohorts. The board keeps the locked
  //    Syndicates-era design, so rows travel in its shape.
  const allBoardFrats = useMemo(() => {
    const rows: SyndicateVM[] = [
      // Server rows FIRST — the authoritative /api/frats copy wins the
      // first-id-wins dedupe over its own localStorage mirror.
      ...serverFrats.map(boardRowFromFrat),
      ...localSyndicates,
      ...localFrats.map(boardRowFromFrat),
      ...(syndicates ?? demoSyndicates(demo)),
      ...demoFrats(demo).map(boardRowFromFrat),
    ];
    const seen = new Set<string>();
    // Server rows are AUTHORITATIVE for their roster: the localStorage
    // overlay is only repaired when the room is opened, so kicks, bans and
    // leaves by others left the board showing stale members and counts.
    const serverIds = new Set(serverFrats.map((f) => f.id));
    return rows
      .filter((r) => {
        if (seen.has(r.id)) return false;
        seen.add(r.id);
        return true;
      })
      // Manage-Members edits overlay the seeded roster of LOCAL / fixture
      // rows here too, so the board's counts/avatar stacks agree with the
      // room.
      .map((r) =>
        rosterOverlay[r.id] && !serverIds.has(r.id)
          ? {
              ...r,
              members: rosterOverlay[r.id].map((m) => ({
                ...m,
                payoutWallet: null,
              })),
            }
          : r
      );
  }, [syndicates, serverFrats, localSyndicates, localFrats, rosterOverlay, demo]);

  const handleFratCreated = (s: FratVM) => {
    setLocalFrats((prev) => [s, ...prev.filter((x) => x.id !== s.id)]);
    setCreateOpen(false);
    // A frat IS its chat — land the founder in the room (which is its
    // own confirmation; a toast here would be unmounted by the push).
    router.push(`/sq/${s.id}`);
  };

  // ── Filter / sort ────────────────────────────────────────────────────
  const norm = q.trim().toLowerCase();
  const visible = useMemo(() => {
    const filtered = communities.filter((c) => {
      if (gate === "gated" && !c.gated) return false;
      if (gate === "open" && c.gated) return false;
      // Name, ticker — and the mint, so a pasted contract address finds its
      // community (the DEX top bar's search drives this box on the Creators
      // tab, and the old Creators grid matched the mint too).
      if (
        norm &&
        !c.name.toLowerCase().includes(norm) &&
        !c.ticker.toLowerCase().includes(norm) &&
        !c.mint.toLowerCase().includes(norm)
      )
        return false;
      return true;
    });
    const cmp: Record<
      Sort,
      (a: CommunityCardVM, b: CommunityCardVM) => number
    > = {
      trending: (a, b) =>
        (a.rank ?? 99) - (b.rank ?? 99) ||
        (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0),
      members: (a, b) => b.memberCount - a.memberCount,
      holders: (a, b) => b.holderCount - a.holderCount,
      mcap: (a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0),
      new: (a, b) => a.ageDays - b.ageDays,
    };
    return [...filtered].sort(cmp[sort]);
  }, [communities, gate, norm, sort]);

  // ── Top Communities — ranked by REAL market cap (a dock view). ──────
  const topCommunities = useMemo(
    () =>
      [...communities]
        .sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0))
        .slice(0, 10),
    [communities]
  );

  // One station-open per create-flow ENTRY — re-runs of the effect (tab
  // switches, orb retract flipping dockOpen) must not force the column
  // back open against the user's explicit retract.
  const createOpenedDock = useRef(false);

  // ── SHARING THE DOCK'S ONE SLOT ─────────────────────────────────────
  // The hub is not the slot's only user on this tab: Max AI (the left nav),
  // Go Live, the callout board and the other useDockOrModal surfaces put
  // their own panels there, each opened by the viewer on purpose. So the hub
  // writes its panel ONLY into a slot that is empty or already its own —
  // or when the viewer has just asked for one of the hub's own flows (a new
  // ticket, + Create), which is the same kind of explicit request. It never
  // clears another surface's panel, and when one of them closes and leaves
  // the slot empty, the boards come back (the re-assert effect below)
  // instead of the module stack. Before this, opening the dock to Max AI
  // from a closed Creators dock showed the boards instead (the hub's re-run
  // overwrote Max), and closing Max left the module stack behind.
  //
  // liveSlot: the slot's latest RENDERED value, for effects and cleanups
  // whose closures are older than the latest write.
  const liveSlot = useRef<ReactNode>(dockOverride);
  liveSlot.current = dockOverride;
  /** The node the hub last put in the slot. */
  const hubNode = useRef<ReactNode>(null);
  /** The node the hub wants in the slot now (null: nothing to dock). */
  const wantedNode = useRef<ReactNode>(null);
  /** The last of the hub's own takeovers ("create", "ticket:<mint>"), to
   *  tell a NEW request (which may take the slot) from a re-run. */
  const lastTakeover = useRef<string | null>(null);

  useEffect(() => {
    // No dock column here (under 1200px): nothing to dock, and no
    // leaderboards anywhere. The + Create flow renders as a centered sheet
    // instead (below).
    if (!canDock) {
      createOpenedDock.current = false;
      lastTakeover.current = null;
      wantedNode.current = null;
      if (hubNode.current !== null && liveSlot.current === hubNode.current) {
        liveSlot.current = null;
        setDockOverride(null);
      }
      hubNode.current = null;
      return;
    }
    // WHAT COVERS THE BOARDS, if anything. The + Create flow outranks
    // everything and may OPEN the station (founder 2026-08-18: creation
    // lives INSIDE the docking station). A card's ticket (the demo peek, or
    // a chat-off card's trading view) comes next, shown while the dock is
    // open; a MODAL-seat ticket is not the dock's to show. Either one is
    // handed to the leaderboards panel as its takeover rather than put in
    // the slot in its place, so the boards stay mounted beneath it and its
    // ✕ hands them back exactly as they were (LeaderboardsDockPanel).
    let takeover: ReactNode = null;
    let takeoverId: string | null = null;
    if (createOpen) {
      if (!createOpenedDock.current) {
        createOpenedDock.current = true;
        setDockExtended(true);
      }
      takeoverId = "create";
      takeover = (
        <CreateDockPanel
          onClose={() => setCreateOpen(false)}
          onFratCreated={handleFratCreated}
        />
      );
    } else {
      createOpenedDock.current = false;
      if (dockTicket && dockTicket.seat === "dock") {
        const ticketMint = dockTicket.mint;
        // The request is the ticket itself, whether or not the dock is open
        // right now: a retract and re-open is not a new request.
        takeoverId = `ticket:${ticketMint}`;
        if (dockOpen) {
          takeover = (
            <DockTokenSemiView
              // key: a FRESH semi-view per token — internal chart state must
              // never carry over from the previously opened mint.
              key={ticketMint}
              token={dockTicket.token}
              chatOffPanel={boardSeat(dockTicket.preLaunch)}
              onExpand={() => openTokenV2Ref.current(ticketMint)}
              onClose={closeTicket}
            />
          );
        }
      }
    }
    // THE LEADERBOARDS — the dock's content whenever the column exists,
    // RETRACTED included. The column only tweens to zero width (DockColumn
    // keeps its content mounted), so the boards load once, keep their state
    // across the orb, and are already painted when the dock opens; they are
    // seen only while it is open. The same element type in the same place on
    // every run, so a re-run (a section switch, a ticket, the orb) updates
    // the mounted panel rather than remounting it, and the panel keeps its
    // own view selection.
    const panel = (
      <LeaderboardsDockPanel
        takeover={takeover}
        views={[
          {
            id: "engagement",
            label: "Engagement",
            content: <EngagementLeaderboardPanel />,
          },
          // The second view follows the section: Top Pre-launches on the
          // Pre-launch tab, the seat Top Communities holds on the others
          // (PreLaunchTab's founder note, 2026-10-16).
          tab === "prelaunch"
            ? {
                id: "top",
                label: "Top Pre-launches",
                content: <TopPreLaunchesPanel projects={preLaunchProjects} />,
              }
            : {
                id: "top",
                label: "Top Communities",
                content: (
                  <TopCommunitiesPanel
                    topCommunities={topCommunities}
                    onToast={showToast}
                    onNavigate={navigateFromPanel}
                  />
                ),
              },
        ]}
      />
    );
    wantedNode.current = panel;
    const slot = liveSlot.current;
    const slotIsOurs = slot === null || slot === hubNode.current;
    const newRequest = takeoverId !== null && takeoverId !== lastTakeover.current;
    lastTakeover.current = takeoverId;
    if (slotIsOurs || newRequest) {
      hubNode.current = panel;
      liveSlot.current = panel;
      setDockOverride(panel);
    }
    // No cleanup here: clearing before every re-run would evict whatever
    // another surface put in the slot meanwhile. Leaving the tab is the
    // unmount effect's job.
    // Handlers are per-render identities; the states that MATTER are
    // createOpen/canDock — same suppression recipe as the room hooks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createOpen, canDock, dockOpen, dockTicket, tab, topCommunities, preLaunchProjects, showToast, setDockOverride, router]);

  // Another surface closed and emptied the slot (Max AI's ✕, a callout
  // board's): the boards take the dock back rather than leave the module
  // stack showing on this tab.
  useEffect(() => {
    if (dockOverride !== null || !canDock || wantedNode.current === null) return;
    hubNode.current = wantedNode.current;
    liveSlot.current = wantedNode.current;
    setDockOverride(wantedNode.current);
  }, [dockOverride, canDock, setDockOverride]);

  // Leaving the tab: clear the slot if it still holds the hub's panel, and
  // only then (another surface's panel is its own to clear).
  useEffect(
    () => () => {
      if (hubNode.current !== null && liveSlot.current === hubNode.current) {
        liveSlot.current = null;
        setDockOverride(null);
      }
      hubNode.current = null;
    },
    [setDockOverride]
  );

  // ── THE X CONNECT RETURN (?x=) ──────────────────────────────────────
  // Connect X starts in the dock's Engagement view, and the OAuth trip comes
  // back as a FULL LOAD of this tab with ?x=<result> (XConnectModal's
  // `next`). That load re-closes the dock (the tab's closed default), while
  // the engagement board, mounted in the retracted column, reads the result
  // into its footer and strips it from the URL — so "X connected", or a
  // "linked to another account" refusal, landed somewhere nobody could see
  // or hear (the panel is inert while retracted). So a load that carries a
  // result opens the dock, ONCE: the board's default view is Engagement and
  // its default board is X, which is where the notice renders.
  // setDockExtended is the open-in-dock channel (it outranks the tab's
  // closed default), the same one a ticket uses.
  //
  // ONCE PER PAGE LOAD, decided from the ADDRESS BAR at mount, not from
  // useSearchParams: the router can keep a stripped ?x= after the address
  // bar has dropped it, and a hub remounted without navigation (Swap and
  // back) would otherwise read it again and reopen the dock against the
  // viewer's retract. The module flag resets on the next full load, which
  // is what every OAuth return is.
  const xConnectReturn = useRef<boolean | null>(null);
  useEffect(() => {
    if (xConnectReturn.current === null) {
      xConnectReturn.current =
        !xConnectReturnHandled &&
        new URLSearchParams(window.location.search).has("x");
    }
    if (!xConnectReturn.current || !canDock) return;
    xConnectReturn.current = false;
    xConnectReturnHandled = true;
    setDockExtended(true);
  }, [canDock, setDockExtended]);

  const empty = communities.length === 0;
  const noMatch = !empty && visible.length === 0;

  // THE CARD GRID — one class for BOTH card tabs, Communities and Pre-launch
  // (founder 2026-10-16: "both tabs use the identical grid logic so they
  // always stay in tandem").
  //  • Dock OPEN — the For You Creators tab EXACTLY: its 3-up class INSIDE
  //    the feed's 680px centered column (that cap is what sizes its cards),
  //    so the two surfaces match by construction. Centered, cushion on both
  //    sides, never edge-to-edge.
  //  • Dock CLOSED — the SHARED grid (see cardGrid.ts). Still ceilinged at 4
  //    (auto-fill flowed 5 at wide widths, an old founder complaint), its
  //    steps measured against the CONTENT width rather than the window, so
  //    the count follows the nav expanding. With no rail beside it since
  //    2026-11-24, the grid has the whole band.
  const gridClass = dockOpen
    ? cn("mx-auto w-full max-w-[680px]", CUE_GRID_3COL_CLASS)
    : CARD_GRID_CLASS;

  return (
    // Full available width (founder 2026-08-18): the carousel runs from
    // the left nav to the Docking Station edge — the old centered 1440px
    // cap left dead gutters on wide screens.
    <div className="relative">
      {/* Subtle green grid backdrop fading out down the page (v9). Never
          the page's scroll anchor ([overflow-anchor:none]): spanning the
          whole hub, it was the node Chrome picked, and it does not move when
          the hub's own content does, so a change above the cards (the
          carousel filling in) shifted them instead of being absorbed. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 [overflow-anchor:none]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(74,222,128,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(74,222,128,.035) 1px,transparent 1px)",
          backgroundSize: "34px 34px",
          maskImage:
            "linear-gradient(to bottom,rgba(0,0,0,.8),rgba(0,0,0,.15) 420px,rgba(0,0,0,.06))",
          WebkitMaskImage:
            "linear-gradient(to bottom,rgba(0,0,0,.8),rgba(0,0,0,.15) 420px,rgba(0,0,0,.06))",
        }}
      />

      <div className="relative">
        {/* ── Round 24 SUPERSESSION: this page renders no top bar of its
               own — the platform-standard SigmaTopBar mounts ONCE at the
               shell (AppShell / the preview shells) for every route, per
               the header-rollout directive. The old page bar's behaviors
               map: search → /search (base bar Enter), clipboard → the ⭐
               dropdown reads the same store, Live Spaces/Go Live → base
               wiring. ────────────────────────────────────────────────── */}

        {/* ── Page tabs — Communities | Syndicates — + the Create CTA.
               Segmented pill per the hub standard (DiamondMarketTabs
               grammar); the Syndicates pill wears the green treatment when
               active — founder-directed prominence for the competitive
               surface. The Create Syndicate button stays visible on BOTH
               tabs ("a prominent button on the Communities page"). ────── */}
        <div
          className={cn(
            inTerminal ? TOP_ROW_MARGIN.inTerminal : TOP_ROW_MARGIN.page,
            "flex flex-wrap items-center gap-3"
          )}
        >
          <div
            role="tablist"
            aria-label="Communities sections"
            className="inline-flex items-center gap-1 overflow-x-auto rounded-2xl border border-ink-700 bg-ink-850 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "communities"}
              onClick={() => setTab("communities")}
              className={cn(
                "h-9 shrink-0 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tab === "communities"
                  ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              Communities
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "frats"}
              onClick={() => setTab("frats")}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tab === "frats"
                  ? "bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-green-300"
              )}
            >
              <Swords size={14} strokeWidth={2.5} />
              Frats
            </button>
            {/* Pre-launch — tokens whose pre-launch marketing window is open.
                The amber family rather than Frats' green: this tab is about a
                deadline and a threshold that can be missed, not a cohort. */}
            <button
              type="button"
              role="tab"
              aria-selected={tab === "prelaunch"}
              onClick={() => setTab("prelaunch")}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tab === "prelaunch"
                  ? "bg-amber-400/15 text-amber-300 ring-1 ring-inset ring-amber-400/40"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-amber-300"
              )}
            >
              <Hash size={14} strokeWidth={2.5} />
              Pre-launch
            </button>
          </div>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-green-500 px-5 text-sm font-bold text-black shadow-[0_0_20px_-6px_rgba(74,222,128,0.55)] transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
          >
            <Plus size={15} strokeWidth={2.5} />
            Create
          </button>
        </div>

        {/* ── Trending rail — the platform-standard two-sided Trending ⇄
               Dex Boost carousel, mounted verbatim rather than
               re-implemented (PageRailAlternator owns its own header).
               Founder 2026-08-17: the rail sits ABOVE the tab switch and
               stays visible on BOTH the Communities and Syndicates tabs.

               NOTE: this rail ranks TOKENS. Every token maps 1:1 to its
               community via mint (terminalLinks.community) — and with no
               live board feed it renders the alternator's honest empty
               strip until real board data exists (or
               NEXT_PUBLIC_DEMO_MODE=1 for design iteration).

               It renders in the DEX's Creators tab too, in this same slot
               (founder 2026-11-24: no suppressed sections — PR 103 had
               swapped it for the Terminal's own carousel above the tab
               row, which also dropped this rail's demo-switch fixtures).
               There a card click opens the token's V2 on that tab
               (onOpenRailEntry) rather than on the DEX tab. ──────────── */}
        <div className="mt-5">
          <PageRailAlternator columns={railColumns} onOpen={onOpenRailEntry} />
        </div>

        {tab === "frats" ? (
          /* ── Frats — the unified board (locked Syndicates-era design)
                owns the page below the shared rail. ── */
          <div className="mt-5">
            <SyndicatesBoard
              syndicates={allBoardFrats}
              onCreate={() => setCreateOpen(true)}
            />
          </div>
        ) : tab === "prelaunch" ? (
          /* ── Pre-launch — tokens whose pre-launch marketing window is
                open (2026-10-17: the airdrop window, not "not trading" —
                §3.5a). The cards alone, in the Communities tab's grid; the
                Top Pre-launches ranking is a dock view since 2026-11-24, and
                each card's board lives in its room's dock. Real campaigns,
                else the DEMO_MODE stand-in; see the grindProjects prop. ── */
          /* The SAME side cushion the communities band gets below the
             carousel — "ONLY the carousel is full bleed", per the note on
             that wrapper. Without it this tab ran 48px wider than the other,
             which is half of why the two tabs' cards were different sizes;
             the grid constant alone could not have fixed that. */
          <div className="px-1 sm:px-6 min-[1440px]:px-10">
          <PreLaunchTab
            /* The real campaigns (lib/grind/preLaunch.ts, via the page), else
               the host fixture (/preview) or the DEMO_MODE cohort (beta) —
               never a mix. The preview chip follows the rows' own `sample`
               mark (PreLaunchTab), so it shows on fixtures only. */
            projects={preLaunchProjects}
            gridClassName={gridClass}
            /* The card is THIS component's own CommunityGridCard, fed a real
               CommunityCardVM — not a lookalike rebuilt inside the tab.
               Selection rides the card's existing onNavigate seam, the same
               one peekGatedChart uses to preventDefault() instead of
               navigating, so nothing about the card changes. */
            renderCard={(proj, index) => (
              <div
                key={proj.id}
                /* ⚠️ relative + hover/focus z-lift, and it is LOAD-BEARING.
                   CommunityGridCard carries `will-change-transform`, which
                   creates a STACKING CONTEXT on every card — so GrindPeek's
                   bubble, however high its own z-index, is trapped inside its
                   own card's context and every card later in DOM order paints
                   over it. Confirmed in the browser: elementFromPoint at the
                   bubble's footer returned the NEXT card's <canvas>. Raising
                   the wrapper lifts the whole card above its later siblings.
                   focus-within covers keyboard and tap, which have no hover. */
                /* NO GREEN BORDER (founder 2026-10-15) — the magnifier
                   alone signals the card. The z-lift stays and is
                   load-bearing: CommunityGridCard carries
                   `will-change-transform`, which makes every card its own
                   stacking context, so without raising the wrapper the peek
                   bubble is painted over by every card later in DOM order.
                   Confirmed in the browser: elementFromPoint at the bubble's
                   footer returned the NEXT card's <canvas>. */
                className="relative z-0 rounded-2xl hover:z-30 focus-within:z-30"
              >
                <CommunityGridCard
                  c={proj.card}
                  priority={index < 4}
                  /* Chat ON: no preventDefault — the card is a real Link and
                     clicking it OPENS THE ROOM (founder 2026-10-16), whose
                     dock hosts the grind board. Chat OFF (2026-10-17): no
                     room exists, so the click docks the trading view with
                     the board in its chat seat (onPreLaunchNavigate). */
                  onNavigate={onPreLaunchNavigate(proj)}
                  hearts={heartsOf(proj.card.mint, proj.card.hearts)}
                  hearted={isHearted(proj.card.mint)}
                  onHeart={onHeart}
                  onToast={showToast}
                  onDemoProfile={onDemoProfile}
                  peek={<GrindPeek p={proj} />}
                  /* The market row only where there is no market to show:
                     the fixture has none (marketCapUsd null by design), and a
                     REAL campaign trades from its first day (§3.5a), so its
                     card keeps the figure the Communities grid shows. */
                  hideMarket={proj.card.marketCapUsd == null}
                />
              </div>
            )}
          />
          </div>
        ) : (
          <>
        {/* Founder 2026-08-18: ONLY the carousel is full bleed — everything
            below it breathes with side cushion. */}
        <div className="px-1 sm:px-6 min-[1440px]:px-10">
        {/* ── All communities: head + controls ───────────────────────── */}
        <div className="mb-3.5 mt-5 flex items-center gap-2.5">
          <span className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
            ALL COMMUNITIES
          </span>
          {!empty && (
            <span className="text-xs font-bold tabular-nums text-ink-500">
              {visible.length}{" "}
              {visible.length === 1 ? "community" : "communities"}
            </span>
          )}
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
            {GATE_FILTERS.map((f) => {
              const active = f.key === gate;
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setGate(f.key)}
                  aria-pressed={active}
                  className={cn(
                    "h-[34px] rounded-xl px-4 text-[13px] font-bold transition",
                    active
                      ? "bg-ink-700 text-white"
                      : "text-ink-400 hover:bg-ink-800 hover:text-white"
                  )}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
          {/* Communities grid filter — relocated here from the old page
              header. On a page of its own the top bar's search is the
              app-wide global search; in the DEX's Creators tab the top bar
              edits this same query (the `search` prop). */}
          <div className="relative min-w-0 max-sm:basis-full flex-1 sm:max-w-[250px]">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search communities…"
              aria-label="Search communities"
              className="h-[42px] w-full rounded-xl border border-ink-600 bg-ink-800 pl-9 pr-3 text-[13px] font-semibold text-white placeholder:text-ink-400 transition focus:border-white focus:outline-none"
            />
          </div>
          {/* Spacer only from sm up. At 375 this flex-1 competed with the
              search wrapper for ~77px of free space, resolving the input to
              ~38px against its own 48px of pl-9/pr-3 padding — unusable. */}
          <div className="hidden flex-1 sm:block" />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort communities"
            className="h-[42px] shrink-0 rounded-xl border border-ink-600 bg-ink-800 px-3 text-[13px] font-semibold text-white transition focus:border-white focus:outline-none"
          >
            {SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {/* ── The grid, and nothing beside or above it: the leaderboards
               live in the dock (see the file header). ─────────────────── */}
        <div className={CARD_GRID_HOST_CLASS}>
          {empty ? (
            <EmptyState
              title="No communities yet"
              body="Every new token launch gets a community here — they'll show up as coins launch."
            />
          ) : noMatch ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center">
              <Users size={32} className="text-ink-400" />
              <p className="max-w-sm text-sm text-ink-400">
                No communities match your search or filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setGate("all");
                }}
                className="rounded-xl bg-ink-800 px-4 py-2 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className={gridClass}>
              {visible.map((c, i) => (
                <CommunityGridCard
                  key={c.mint}
                  c={c}
                  // The first row (four at most) is on screen at first paint.
                  priority={i < 4}
                  onNavigate={onCardNavigate}
                  hearts={heartsOf(c.mint, c.hearts)}
                  hearted={isHearted(c.mint)}
                  onHeart={onHeart}
                  onToast={showToast}
                  onDemoProfile={onDemoProfile}
                />
              ))}
            </div>
          )}
        </div>
        </div>
          </>
        )}
      </div>

      {/* Create — the dock hosts the flow on wide screens; below 1200px
          (or without a dock provider) the SAME panel renders as a
          centered sheet so the flow is identical everywhere. */}
      {createOpen && !canDock && (
        <div className="fixed inset-0 z-[120] grid place-items-center px-4 py-6">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setCreateOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Create"
            className="relative h-[min(92vh,760px)] w-full max-w-lg"
          >
            <CreateDockPanel
              onClose={() => setCreateOpen(false)}
              onFratCreated={handleFratCreated}
            />
          </div>
        </div>
      )}

      {/* A chat-off card's trading view where there is no dock — the same
          ticket in the platform's modal seat (useOpenTokenSemi's shell and
          recipe), so the click is never dead below 1200px. */}
      {dockTicket?.seat === "modal" && (
        <TakeoverModalShell
          icon={<Coins size={14} />}
          title="Creator token"
          ariaLabel="Creator token ticket"
          onClose={closeTicket}
        >
          <DockTokenSemiView
            key={dockTicket.mint}
            token={dockTicket.token}
            chatOffPanel={boardSeat(dockTicket.preLaunch)}
            onClose={closeTicket}
            onExpand={() => {
              const m = dockTicket.mint;
              closeTicket();
              openTokenV2(m);
            }}
          />
        </TakeoverModalShell>
      )}

      {/* Bottom-center toast (house pattern — local portal, no library). */}
      {toastPortal}
    </div>
  );
}

// Right-rail chrome now lives in ./railChrome so the Pre-launch rail can
// use the SAME strings rather than a copy that drifts.

// ── Top Communities panel — one of the dock's two leaderboard views
//    (LeaderboardsDockPanel; founder 2026-11-24). It was ONE implementation
//    for two seats — the page's right rail and the dock — and the rail seat
//    is gone, so it fills the dock view's height: the header stays put and
//    the list scrolls inside the panel. All-real market-cap data.
function TopCommunitiesPanel({
  topCommunities,
  onToast,
  onNavigate,
}: {
  topCommunities: CommunityCardVM[];
  onToast: (msg: ReactNode) => void;
  /** The page's card click, so a chat-off row opens its trading view here
   *  too instead of a room it does not have. */
  onNavigate: (c: CommunityCardVM, e: React.MouseEvent) => void;
}) {
  return (
    <section
      aria-label="Top Communities"
      className={cn(RAIL_PANEL_CLASS, "flex h-full min-h-0 flex-col")}
    >
      <div className={RAIL_HEADER_CLASS}>
        <span className="text-[13px] font-extrabold tracking-tight text-white">
          Top Communities
        </span>
        <span className="ml-auto text-[10.5px] font-semibold text-ink-500">
          by market cap
        </span>
      </div>
      {topCommunities.length === 0 ? (
        // The view is always offered now (it is half of the dock's toggle),
        // so an empty directory says so instead of leaving a blank panel.
        <p className="px-4 py-8 text-center text-[12px] leading-snug text-ink-500">
          No communities yet. Every new token launch gets one.
        </p>
      ) : (
      /* overflow-x-hidden: a row nudges 2px right on hover (RAIL_ROW_CLASS),
         and a vertical scroller is a horizontal one too, so without it
         the hover flickers a sideways scrollbar. (A plain comment: this
         is a ternary branch, where a braced one is a parse error.) */
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
      <ol className={RAIL_LIST_CLASS}>
        {topCommunities.map((c, i) => {
          const up = c.change24hPct >= 0;
          return (
            <li key={c.mint} className={RAIL_ROW_CLASS}>
              <span
                className={cn(
                  "w-[18px] shrink-0 text-center text-[11.5px] font-bold tabular-nums",
                  i < 3 ? "text-green-300" : "text-ink-400"
                )}
                style={i < 3 ? MC_GLOW : undefined}
              >
                {i + 1}
              </span>
              <Link
                href={`/c/${c.mint}`}
                aria-label={cardLinkLabel(c)}
                onClick={(e) => onNavigate(c, e)}
                className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-[5px] bg-black ring-1 ring-ink-700 transition hover:ring-green-400/60"
              >
                <CommunityArt
                  ticker={c.ticker}
                  motif={c.motif}
                  hue={c.hue}
                  imageUrl={c.imageUrl}
                  tag="lb"
                />
              </Link>
              <span className="min-w-0 flex-1">
                <Link
                  href={`/c/${c.mint}`}
                  onClick={(e) => onNavigate(c, e)}
                  className="block max-w-full truncate text-left text-[12.5px] font-bold text-white transition hover:text-green-300"
                >
                  {c.name}
                </Link>
                <span className="mt-px block truncate text-[10.5px] font-semibold tabular-nums text-ink-500">
                  ${c.ticker} · {formatCount(c.memberCount)} members
                </span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span
                  className="block text-[12px] font-extrabold text-green-300"
                  style={MC_GLOW}
                >
                  {formatUsdCompact(c.marketCapUsd)}
                </span>
                <span
                  className={cn(
                    "mt-px block text-[10px] font-extrabold",
                    up ? "text-green-300" : "text-rose-300"
                  )}
                >
                  {up ? "▲" : "▼"} {Math.abs(c.change24hPct).toFixed(1)}%
                </span>
              </span>
              <CommunityMenu community={c} onToast={onToast} />
            </li>
          );
        })}
      </ol>
      </div>
      )}
    </section>
  );
}

/** What a card's links actually open, for assistive tech: the room, or —
 *  for a community whose creator launched without a chat — the trading view. */
function cardLinkLabel(c: CommunityCardVM): string {
  return c.chatEnabled === false
    ? `${c.name} — open the trading view (no community chat)`
    : `${c.name} community`;
}

// ── Grid card ──────────────────────────────────────────────────────────
function CommunityGridCard({
  c,
  hearts,
  hearted,
  onHeart,
  onToast,
  onDemoProfile,
  onNavigate,
  peek,
  hideMarket = false,
  priority = false,
}: {
  /** On screen at first paint (the grid's first row): its art loads eagerly
   *  so it keeps the server-render preload (CommunityArt's `loading`). */
  priority?: boolean;
  /** Affordance seated in the title row IMMEDIATELY LEFT OF THE ⋮ (founder
   *  2026-10-15). Pre-launch only; absent everywhere else. */
  peek?: ReactNode;
  /** Drop the MC / 24h-change row. A pre-launch token has no market, so the
   *  row can only ever show "— MC" and a green "+0.0%" — a figure that reads
   *  as a real flat day rather than as absence. Omitting it is more honest
   *  than em-dashing it (founder 2026-10-15). */
  hideMarket?: boolean;
  c: CommunityCardVM;
  /** Intercepts community-bound clicks — the gated "peek chart in dock"
   *  path preventDefault()s instead of navigating (founder 2026-08-18). */
  onNavigate: (c: CommunityCardVM, e: React.MouseEvent) => void;
  hearts: number;
  hearted: boolean;
  onHeart: (
    mint: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
  onToast: (msg: ReactNode) => void;
  onDemoProfile: (handle: string) => void;
}) {
  const avatarRef = useRef<HTMLSpanElement>(null);
  const heartBtnRef = useRef<HTMLButtonElement>(null);

  /* The heart that rides the art (founder 2026-10-16). Identical bus call to
     the one the metrics row used to make, so the burst, the ♥ float, the
     creator diamond and the footer diamond are the EXISTING animation — see
     rewardFromHeart in components/rewards/DiamondRewards.
     ⚠️ diamondRect IS NULL ON PURPOSE. With the ◆ chip gone there is no
     card-level counter to fly to, and the bus documents omission as "that
     flight is skipped" — passing the heart's own rect instead would loop the
     diamond back onto itself. The footer flight (your +1, bottom-left) and
     the creator flight (their +1) both still run. */
  const tapHeart = (e: React.MouseEvent) => {
    // The art is a stretched Link — never bubble into navigation.
    e.preventDefault();
    e.stopPropagation();
    onHeart(
      c.mint,
      {
        heartRect: heartBtnRef.current?.getBoundingClientRect() ?? null,
        diamondRect: null,
      },
      avatarRef.current?.getBoundingClientRect() ?? null
    );
  };
  const up = c.change24hPct >= 0;
  // CueAgeStamp derives age from a timestamp; the VM carries whole days.
  const createdAtIso = new Date(
    Date.now() - c.ageDays * 86_400_000
  ).toISOString();

  return (
    // EXACT Creator Token grid-card clone (founder 2026-08-17, round 2:
    // "mimic the creator token metrics and layout exactly"). Every class
    // string below is CreatorTokenCueCard's grid layout verbatim, and the
    // rows are the REAL cue components (CreatorRow, CueCardReactions,
    // CueAgeStamp) — communities only substitute their own data: the gate
    // lock on the art, the 24h Δ in the bond-LCD slot, and the member
    // count in the contract-glyph slot.
    <article
      className="group relative min-w-0 text-left transition-transform duration-200 ease-out will-change-transform hover:-translate-y-[3px]"
    >
      {/* 1:1 borderless art (cue thumb grammar) + LIVE pill, gate lock,
          corner spark — and the hover heart, which is a SIBLING of the Link
          rather than a child: a <button> inside an <a> is invalid HTML, and
          nesting it would also make every heart tap a navigation the handler
          has to cancel. */}
      <div className="relative">
      <Link
        href={`/c/${c.mint}`}
        aria-label={cardLinkLabel(c)}
        onClick={(e) => onNavigate(c, e)}
        className="relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl bg-black transition-shadow duration-200 group-hover:shadow-[0_14px_34px_-18px_rgba(0,0,0,0.7)]"
      >
        <span className="absolute inset-0 block transition-transform duration-300 ease-out group-hover:scale-[1.03]">
          <CommunityArt
            ticker={c.ticker}
            motif={c.motif}
            hue={c.hue}
            imageUrl={c.imageUrl}
            tag="thumb"
            loading={priority ? "eager" : "lazy"}
          />
        </span>
        <CommunitySpark ticker={c.ticker} change24hPct={c.change24hPct} />
        {c.live && <LivePill className="absolute left-2 top-2" />}
        {c.gated && (
          // Gate lock — upsized chip (founder 2026-08-17): 28px, soft gold
          // inset ring + faint glow so it reads as a premium seal, still
          // the house dark-translucent chip underneath. Shown for EVERY gated
          // community, "any holder" included (that is still a holding
          // requirement); only the creator's "No gate" drops it, and only
          // those cards land under the "Open" filter.
          <span
            className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-lg bg-black/65 text-yellow-300 ring-1 ring-inset ring-yellow-300/25 backdrop-blur-md shadow-[0_0_10px_-2px_rgba(253,224,71,0.35)]"
            title={c.chatEnabled === false ? "Token-gated · no chat" : "Token-gated"}
          >
            <Lock size={14} strokeWidth={2.25} />
          </span>
        )}
      </Link>

      {/* ♥ ON THE ART, revealed WITH the chart (founder 2026-10-16).
          CommunitySpark sits scrunched in the corner at rest and expands
          across the bottom half on card hover; this rides the same
          group-hover so the two arrive together. focus-visible keeps it
          reachable by keyboard, where there is no hover at all. */}
      <button
        type="button"
        ref={heartBtnRef}
        onClick={tapHeart}
        aria-pressed={hearted}
        aria-label={`Heart ${c.name} to earn a diamond`}
        title={`${hearts.toLocaleString()} hearts · tap to earn a diamond`}
        className={cn(
          "absolute bottom-2 right-2 z-10 inline-flex items-center gap-[5px] rounded-lg bg-black/65 px-2 py-1 text-[12px] font-bold tabular-nums ring-1 ring-inset backdrop-blur-md",
          "opacity-0 transition-all duration-200 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70 group-hover:opacity-100",
          "hover:scale-105 active:scale-90",
          hearted
            ? "text-rose-200 ring-rose-300/35"
            : "text-rose-300 ring-white/15 hover:text-rose-200"
        )}
      >
        <Heart
          size={12}
          fill="currentColor"
          strokeWidth={0}
          className={cn(
            "shrink-0 transition-transform duration-150",
            hearted && "scale-110"
          )}
        />
        <span key={hearts} className="sigma-count-pop">
          {formatCount(hearts)}
        </span>
      </button>
      </div>

      {/* title row — 15px/700 + vertical ⋮ */}
      <div className="mt-2.5 flex min-w-0 items-center gap-1.5 px-0.5">
        <Link
          href={`/c/${c.mint}`}
          onClick={(e) => onNavigate(c, e)}
          className="min-w-0 flex-1 truncate text-left text-[15px] font-bold leading-[1.3] tracking-[-0.01em] text-white transition-colors hover:text-green-300"
        >
          {c.name}
        </Link>
        {peek}
        <CommunityMenu community={c} onToast={onToast} />
      </div>

      {/* ticker line — age stamp on the RIGHT (cue round-24 grammar). */}
      <div className="mt-0.5 flex items-center justify-between gap-2 px-0.5 text-[12px] font-medium text-ink-400">
        <span className="min-w-0 truncate">${c.ticker}</span>
        <CueAgeStamp createdAt={createdAtIso} />
      </div>

      {/* MC line — 17px/800 + small label; the 24h Δ sits right-aligned on
          this same eyeline (the cue card seats its bond LCD here).
          Omitted entirely when the token has no market — see hideMarket. */}
      {hideMarket ? null : (
      <div className="mt-[7px] flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0 text-[17px] font-extrabold tracking-[-0.01em] tabular-nums text-white">
          {formatUsdCompact(c.marketCapUsd)}
          <span className="ml-1 text-[10px] font-semibold tracking-[0.04em] text-ink-500">
            MC
          </span>
        </div>
        <span
          className={cn(
            "shrink-0 text-[12px] font-semibold tabular-nums",
            up ? "text-green-400" : "text-rose-400"
          )}
        >
          {up ? "+" : ""}
          {c.change24hPct.toFixed(1)}%
        </span>
      </div>
      )}

      {/* creator row — the REAL cue CreatorRow (badges ride the creator,
          BadgeRow size 12); member count sits FAR RIGHT in the cue card's
          contract-glyph slot. Dropped entirely when the launch has no
          resolvable identity — absence is honest (the cue hideCreator
          rule). */}
      {c.creator.handle ? (
        <CreatorRow
          ref={avatarRef}
          creator={{ ...c.creator, badges: c.badges }}
          onDemoProfile={onDemoProfile}
          className="mt-[9px]"
          truncateHandle={10}
          // The platform-proper handle affordance (cue timeline grammar):
          // blue link that brightens on hover; the shared handleClass adds
          // the underline.
          handleClassName="text-blue-400 hover:text-blue-300"
          trailing={
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums text-ink-400">
              <Users size={11} strokeWidth={2.5} />
              {formatCount(c.memberCount)}
            </span>
          }
        />
      ) : (
        <div className="mt-[9px] flex items-center justify-between gap-2 px-0.5">
          <span className="min-w-0 truncate text-[12.5px] font-bold text-ink-400">
            Creator unknown
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums text-ink-400">
            <Users size={11} strokeWidth={2.5} />
            {formatCount(c.memberCount)}
          </span>
        </div>
      )}

      {/* ⚠️ NO ♥/◆ METRICS ROW (founder 2026-10-16). The hearts chip that
          sat bottom-left and the diamonds chip bottom-right are both gone;
          the heart moved onto the art, revealed with the chart. The shared
          CueCardReactions component is UNTOUCHED — ten other surfaces still
          mount it, so this is a call site removed, not a component changed.
          Note: a comment in JSX CHILDREN must be brace-wrapped, the mirror of
          a ternary BRANCH where the braces are what breaks it. Both forms
          fail as parse errors, not lint warnings. */}
    </article>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center">
      <Users size={32} className="text-ink-400" />
      <h2 className="font-semibold text-white">{title}</h2>
      <p className="max-w-sm text-sm text-ink-400">{body}</p>
    </div>
  );
}
