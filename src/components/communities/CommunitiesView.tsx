"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Lock, MessageCircle, Plus, Search, Swords, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatUsdCompact } from "@/lib/communities/format";
import { formatCount } from "@/lib/streams/format";
import type { CommunityCardVM } from "@/lib/communities/discovery";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { CUE_GRID_3COL_CLASS } from "@/components/cuecards/PageChrome";
import { useRouter } from "next/navigation";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { demoFairLaunches } from "@/lib/launchpad/demoLaunches";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { LivePill } from "@/components/streams/LivePill";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import type { TerminalColumns } from "@/lib/terminal/useTerminalColumns";
import { CreatorRow } from "@/components/cuecards/CreatorRow";
import { CueCardReactions } from "@/components/cuecards/CueCardReactions";
import { CueAgeStamp } from "@/components/cuecards/CueAgeStamp";
import { SyndicatesBoard } from "@/components/syndicates/SyndicatesBoard";
import { CreateDockPanel } from "@/components/communities/CreateDockPanel";
import { demoSyndicates, type SyndicateVM } from "@/lib/syndicates/demo";
import { loadLocalSyndicates } from "@/lib/syndicates/store";
import { FratsBoard } from "@/components/frats/FratsBoard";
import { demoFrats, type FratVM } from "@/lib/frats/demo";
import { loadLocalFrats, loadFratLinks } from "@/lib/frats/store";
import { CommunityArt } from "./CommunityArt";
import { CommunitySpark } from "./CommunitySpark";
import { CommunityMenu } from "./CommunityMenu";
import { CommunityReactions, type HeartTapRects } from "./CommunityReactions";
import styles from "./CommunitiesView.module.css";

// Communities discovery (/communities) — the locked v9 redesign (rev 3):
// the app's token-page top bar (CommunitiesTopBar: back · global search
// (⌘K) · clipboard · Live Spaces cluster), TRENDING NOW auto-rotating
// marquee of 200px art tiles with hover reveal, gate-pill/filter/sort
// controls (the grid filter lives HERE, not in the top bar), the borderless
// auto-fill grid (1:1 art + spark overlay + identity rows + ◆/members/♥
// metrics), and the right-rail "Top Communities" leaderboard (all-real
// market-cap data) that morphs into a horizontal snap carousel above the
// grid under 1080px. Heart taps ride the shared useCardEngagement store —
// the app-wide DiamondRewards bus, the CueHeart ledger and the standard
// once-per-hour per-community cooldown. Every community surface routes to
// the community PROFILE (/c/[mint]) — never a chart or trading view; only
// creator avatars/@handles route to /profile.

type GateFilter = "all" | "gated" | "open";
type Sort = "trending" | "members" | "holders" | "mcap" | "new";
type PageTab = "communities" | "syndicates" | "frats";

function parsePageTab(v: string | null): PageTab {
  return v === "syndicates" || v === "frats" ? v : "communities";
}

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
}: {
  communities: CommunityCardVM[];
  /** Optional host-supplied board columns for the trending carousel below.
   *  ABSENT on the real /communities route, where the rail keeps resolving
   *  its own value (and its honest empty strip). The dev-only /preview route
   *  passes a fixture so the rail renders populated there without touching
   *  the app-wide NEXT_PUBLIC_DEMO_MODE flag. */
  railColumns?: TerminalColumns;
  /** Optional host-supplied Syndicates cohort — same contract as
   *  railColumns: ABSENT on the real route (which sources the DEMO_MODE
   *  cohort via demoSyndicates()); the dev-only /preview route passes the
   *  fixture directly. */
  syndicates?: SyndicateVM[];
}) {
  // ── Search / filter / sort, MIRRORED IN THE URL ──────────────────────
  // These three were plain useState with nothing behind them, so leaving
  // the page threw them away: open a community, hit Back, and the browser
  // faithfully restored the scroll offset (y=217) into a list that had
  // silently reset to All / no search / Trending — i.e. the user landed
  // mid-page inside a DIFFERENT, longer list than the one they left.
  //
  // Reading the initial value from the query string (and writing it back)
  // makes Back restore the same list the offset was measured against. The
  // writes go through history.replaceState rather than router.replace on
  // purpose: /communities is `force-dynamic`, so a router navigation per
  // keystroke would re-run getCommunities() on the server every letter.
  // Next syncs the native call into useSearchParams, and reading from
  // useSearchParams (not window.location) keeps SSR and the first client
  // render agreeing on a deep-linked ?gate=…&q=… load.
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<PageTab>(() =>
    parsePageTab(searchParams.get("tab"))
  );
  // URL → state resync for the page tab. Unlike q/gate/sort (whose only
  // writer is this component), ?tab= has an OUTSIDE writer: the left-nav
  // "Communities" item router.pushes a clean /communities onto this same
  // mounted route, and without this the page would stay stuck on the
  // Syndicates tab under a URL that says otherwise. Also what makes
  // Back/Forward restore the tab. No loop with the mirror effect below:
  // once the mirror writes, url and state already agree.
  useEffect(() => {
    const urlTab: PageTab = parsePageTab(searchParams.get("tab"));
    setTab((cur) => (cur === urlTab ? cur : urlTab));
  }, [searchParams]);
  const [q, setQ] = useState(() => searchParams.get("q") ?? "");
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

  // Defaults stay OUT of the URL, so a plain /communities visit keeps a
  // clean address and any param the host owns (/preview's ?view=) rides
  // through untouched — this rewrites the existing query, it never
  // replaces it.
  useEffect(() => {
    const next = new URLSearchParams(window.location.search);
    const set = (key: string, value: string, isDefault: boolean) => {
      if (isDefault) next.delete(key);
      else next.set(key, value);
    };
    set("tab", tab, tab === "communities");
    set("q", q.trim(), q.trim() === "");
    set("gate", gate, gate === "all");
    set("sort", sort, sort === "trending");
    const qs = next.toString();
    const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (url !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(window.history.state, "", url);
    }
  }, [tab, q, gate, sort]);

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
  const baselines = useMemo(
    () =>
      communities.map((c) => ({
        id: c.mint,
        hearts: c.hearts,
        diamonds: c.diamonds,
      })),
    [communities]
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

  // ── Docking Station behavior (founder 2026-08-18) ────────────────────
  // Closed by DEFAULT on this page (mount-only — reopening then switching
  // tabs must not re-close it), and while OPEN the Top Communities panel
  // moves INTO the dock (the PredictionMarketsPageLayout dockOverride
  // pattern) — the in-page right rail hides so the grid takes the width.
  const { setDockExtended, setDockOverride, dockExtended, providerPresent } =
    useDockUx();
  const wideDesktop = useWideDesktop();
  useEffect(() => {
    setDockExtended(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // providerPresent: the no-provider preview fallback reads extended=true
  // with no dock column — never switch to the dock-open layout there.
  const railInDock = wideDesktop && dockExtended && providerPresent;
  const router = useRouter();
  // Gated-community "peek" (founder 2026-08-18): clicking a token-gated
  // card does NOT enter the chat — it opens the dock with the token's
  // semi-expanded chart. State (not a direct setDockOverride call) so the
  // single override effect below can arbitrate chart vs. panel.
  const [dockChartMint, setDockChartMint] = useState<string | null>(null);

  const peekGatedChart = (c: CommunityCardVM, e: React.MouseEvent) => {
    if (!c.gated) return; // open community → the room docks its own chart
    if (!wideDesktop) return; // no dock below 1440 — fall through to the gate wall
    // Second click on the card whose chart is ALREADY docked → enter (the
    // founder's post-buy path: the server gate decides at /c/[mint]).
    if (dockChartMint === c.mint) return;
    const launch = demoFairLaunches().find((l) => l.mint === c.mint);
    if (!launch) return; // mint outside the terminal registry — gate wall
    e.preventDefault();
    setDockChartMint(c.mint);
    setDockExtended(true);
  };

  // ── Syndicates tab ───────────────────────────────────────────────────
  // Cohort = locally created crews (localStorage, hydrated AFTER mount so
  // SSR and the first client render agree) on top of the host fixture
  // (/preview) or the DEMO_MODE cohort. Ranking happens in the board.
  const [createOpen, setCreateOpen] = useState(false);
  const [localSyndicates, setLocalSyndicates] = useState<SyndicateVM[]>([]);
  useEffect(() => {
    setLocalSyndicates(loadLocalSyndicates());
  }, []);
  // ── Frats tab — same client-side cohort recipe as syndicates. ──────
  const [localFrats, setLocalFrats] = useState<FratVM[]>([]);
  const [fratLinks, setFratLinks] = useState<Record<string, string>>({});
  useEffect(() => {
    setLocalFrats(loadLocalFrats());
    setFratLinks(loadFratLinks());
  }, []);
  const allFrats = useMemo(() => {
    const base = demoFrats();
    return [
      ...localFrats,
      ...base.filter((b) => !localFrats.some((l) => l.id === b.id)),
      // In-room links overlay the seeded value (the store contract) so a
      // token linked in the chat shows on the board without a reload.
    ].map((s) =>
      fratLinks[s.id] ? { ...s, linkedMint: fratLinks[s.id] } : s
    );
  }, [localFrats, fratLinks]);
  const allSyndicates = useMemo(() => {
    const base = syndicates ?? demoSyndicates();
    return [
      ...localSyndicates,
      ...base.filter((b) => !localSyndicates.some((l) => l.id === b.id)),
    ];
  }, [syndicates, localSyndicates]);

  const handleFratCreated = (s: FratVM) => {
    setLocalFrats((prev) => [s, ...prev.filter((x) => x.id !== s.id)]);
    setCreateOpen(false);
    // A frat IS its chat — land the founder in the room (which is its
    // own confirmation; a toast here would be unmounted by the push).
    router.push(`/sq/${s.id}`);
  };

  const handleSyndicateCreated = (s: SyndicateVM) => {
    setLocalSyndicates((prev) => [s, ...prev.filter((x) => x.id !== s.id)]);
    setCreateOpen(false);
    // The one-screen modal closes immediately on create — land the
    // creator on the board (their crew now heads the My Syndicate
    // section) and confirm with the house toast.
    setTab("syndicates");
    showToast(
      <>
        <Swords size={13} className="text-green-300" />
        <span>
          <b>{s.name}</b> is live on the Syndicates board
        </span>
      </>
    );
  };

  // ── Filter / sort ────────────────────────────────────────────────────
  const norm = q.trim().toLowerCase();
  const visible = useMemo(() => {
    const filtered = communities.filter((c) => {
      if (gate === "gated" && !c.gated) return false;
      if (gate === "open" && c.gated) return false;
      if (
        norm &&
        !c.name.toLowerCase().includes(norm) &&
        !c.ticker.toLowerCase().includes(norm)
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

  // ── Right rail: Top Communities — ranked by REAL market cap. ────────
  const topCommunities = useMemo(
    () =>
      [...communities]
        .sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0))
        .slice(0, 10),
    [communities]
  );

  const canDock = wideDesktop && providerPresent;
  // One station-open per create-flow ENTRY — re-runs of the effect (tab
  // switches, orb retract flipping railInDock) must not force the column
  // back open against the user's explicit retract.
  const createOpenedDock = useRef(false);
  useEffect(() => {
    // The + Create flow outranks everything and may OPEN the station
    // (founder 2026-08-18: creation lives INSIDE the docking station).
    if (createOpen && canDock) {
      if (!createOpenedDock.current) {
        createOpenedDock.current = true;
        setDockExtended(true);
      }
      setDockOverride(
        <CreateDockPanel
          onClose={() => setCreateOpen(false)}
          onFratCreated={handleFratCreated}
          onSyndicateCreated={handleSyndicateCreated}
        />
      );
      return () => setDockOverride(null);
    }
    createOpenedDock.current = false;
    if (!railInDock) {
      setDockOverride(null);
      return;
    }
    // Chart peek outranks the panel; ✕ (or the peeked mint vanishing)
    // hands the dock to Top Communities, then to the module stack.
    const peekLaunch = dockChartMint
      ? demoFairLaunches().find((l) => l.mint === dockChartMint)
      : undefined;
    if (peekLaunch) {
      const entry = terminalEntryFromLaunch(peekLaunch, "new");
      setDockOverride(
        <DockTokenSemiView
          // key: a FRESH semi-view per token — internal chart state must
          // never carry over from the previously peeked mint.
          key={peekLaunch.mint}
          token={entryToTv2Token(entry)}
          onExpand={() =>
            router.push(`/launchpad?tab=dex&v2=${peekLaunch.mint}`, {
              scroll: false,
            })
          }
          onClose={() => setDockChartMint(null)}
        />
      );
    } else if (tab === "communities" && topCommunities.length > 0) {
      setDockOverride(
        <TopCommunitiesPanel
          topCommunities={topCommunities}
          onToast={showToast}
        />
      );
    } else {
      setDockOverride(null);
    }
    return () => setDockOverride(null);
    // Handlers are per-render identities; the states that MATTER are
    // createOpen/canDock — same suppression recipe as the room hooks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createOpen, canDock, railInDock, dockChartMint, tab, topCommunities, showToast, setDockOverride, router]);

  const empty = communities.length === 0;
  const noMatch = !empty && visible.length === 0;

  return (
    // Full available width (founder 2026-08-18): the carousel runs from
    // the left nav to the Docking Station edge — the old centered 1440px
    // cap left dead gutters on wide screens.
    <div className="relative">
      {/* Subtle green grid backdrop fading out down the page (v9). */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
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
        {/* ── Round 24 SUPERSESSION: the locked CommunitiesTopBar is GONE
               from this page — the platform-standard SigmaTopBar now mounts
               ONCE at the shell (AppShell / the preview shells) for every
               route, per the header-rollout directive. Its behaviors map:
               search → /search (base bar Enter), clipboard → the ⭐
               dropdown reads the same store, Live Spaces/Go Live → base
               wiring. CommunitiesTopBar itself still exists for the
               ?token= trading view. ──────────────────────────────────── */}

        {/* ── Page tabs — Communities | Syndicates — + the Create CTA.
               Segmented pill per the hub standard (DiamondMarketTabs
               grammar); the Syndicates pill wears the green treatment when
               active — founder-directed prominence for the competitive
               surface. The Create Syndicate button stays visible on BOTH
               tabs ("a prominent button on the Communities page"). ────── */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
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
              aria-selected={tab === "syndicates"}
              onClick={() => setTab("syndicates")}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tab === "syndicates"
                  ? "bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-green-300"
              )}
            >
              <Swords size={14} strokeWidth={2.5} />
              Syndicates
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "frats"}
              onClick={() => setTab("frats")}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tab === "frats"
                  ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              <MessageCircle size={14} strokeWidth={2.5} />
              Frats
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
               NEXT_PUBLIC_DEMO_MODE=1 for design iteration). ──────────── */}
        <div className="mt-5">
          <PageRailAlternator columns={railColumns} />
        </div>

        {tab === "syndicates" ? (
          /* ── Syndicates — the board owns the page below the shared
                rail (no community controls). ── */
          <div className="mt-5">
            <SyndicatesBoard
              syndicates={allSyndicates}
              onCreate={() => setCreateOpen(true)}
            />
          </div>
        ) : tab === "frats" ? (
          /* ── Frats — group-chat list, same cushion as the grid. ── */
          <div className="mt-5 px-1 sm:px-6 min-[1440px]:px-10">
            <FratsBoard
              frats={allFrats}
              onCreate={() => setCreateOpen(true)}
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
              header (the top bar's search is the app-wide global search). */}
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

        {/* ── Grid + right rail ──────────────────────────────────────── */}
        <div
          className={cn(
            "grid items-start",
            railInDock
              ? "gap-5"
              : "gap-5 min-[1080px]:gap-8 min-[1080px]:grid-cols-[minmax(0,1fr)_320px]"
          )}
        >
          {empty ? (
            <EmptyState
              title="No communities yet"
              body="Every new token launch gets a token-gated community — they'll show up here as coins launch."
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
            <div
              className={cn(
                railInDock
                  ? // Dock OPEN — the For You Creators tab EXACTLY: its
                    // 3-up class INSIDE the feed's 680px centered column
                    // (that cap is what sizes its cards), so the two
                    // surfaces match by construction. Centered, cushion
                    // on both sides, never edge-to-edge.
                    cn("mx-auto w-full max-w-[680px]", CUE_GRID_3COL_CLASS)
                  : // Dock CLOSED — a FIXED 4-wide ceiling (auto-fill was
                    // flowing 5 at wide widths, founder complaint).
                    "grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 min-[1240px]:grid-cols-4"
              )}
            >
              {visible.map((c) => (
                <CommunityGridCard
                  key={c.mint}
                  c={c}
                  onNavigate={peekGatedChart}
                  hearts={heartsOf(c.mint, c.hearts)}
                  diamonds={diamondsOf(c.mint, c.diamonds)}
                  hearted={isHearted(c.mint)}
                  onHeart={onHeart}
                  onToast={showToast}
                  onDemoProfile={onDemoProfile}
                />
              ))}
            </div>
          )}

          {/* Right rail — Top Communities leaderboard; while the dock is
              OPEN the panel lives THERE instead (dockOverride below), so
              the rail hides and the grid takes the width. */}
          {!railInDock && (
          <aside
            aria-label="Top Communities leaderboard"
            className="flex min-w-0 flex-col gap-4 max-[1079px]:order-first max-[1079px]:gap-3"
          >
            {topCommunities.length > 0 && (
              <TopCommunitiesPanel
                topCommunities={topCommunities}
                onToast={showToast}
              />
            )}
          </aside>
          )}
        </div>
        </div>
          </>
        )}
      </div>

      {/* Create — the dock hosts the flow on wide screens; below 1440px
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
              onSyndicateCreated={handleSyndicateCreated}
            />
          </div>
        </div>
      )}

      {/* Bottom-center toast (house pattern — local portal, no library). */}
      {toastPortal}
    </div>
  );
}

// Right-rail rows: vertical list ≥1080px, 232px snap-carousel pills below.
const RAIL_LIST_CLASS =
  "no-scrollbar flex snap-x gap-2 overflow-x-auto p-1 pb-2 min-[1080px]:flex-col min-[1080px]:snap-none min-[1080px]:gap-0 min-[1080px]:overflow-visible min-[1080px]:p-0";
const RAIL_ROW_CLASS =
  "flex w-[232px] shrink-0 snap-start items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-2 transition max-[1079px]:hover:-translate-y-0.5 max-[1079px]:hover:border-white/20 max-[1079px]:hover:bg-white/5 min-[1080px]:w-auto min-[1080px]:border-0 min-[1080px]:bg-transparent min-[1080px]:px-2.5 min-[1080px]:py-[7px] min-[1080px]:hover:translate-x-0.5 min-[1080px]:hover:bg-white/[0.04]";

// ── Top Communities panel — ONE implementation for both seats: the page
//    right rail (dock closed) and the Docking Station (dockOverride while
//    open — founder 2026-08-18). All-real market-cap data.
function TopCommunitiesPanel({
  topCommunities,
  onToast,
}: {
  topCommunities: CommunityCardVM[];
  onToast: (msg: ReactNode) => void;
}) {
  return (
    <section className="rounded-2xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]">
      <div className="mb-1 flex items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2 pt-1.5">
        <span className="text-[13px] font-extrabold tracking-tight text-white">
          Top Communities
        </span>
        <span className="ml-auto text-[10.5px] font-semibold text-ink-500">
          by market cap
        </span>
      </div>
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
                aria-label={`${c.name} community`}
                className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-[7px] bg-black ring-1 ring-ink-700 transition hover:ring-green-400/60"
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
    </section>
  );
}

// ── Trending tile ──────────────────────────────────────────────────────
function TrendingTile({
  c,
  hearts,
  diamonds,
  hearted,
  onHeart,
  ghost = false,
}: {
  c: CommunityCardVM;
  hearts: number;
  diamonds: number;
  hearted: boolean;
  onHeart: (mint: string, rects: HeartTapRects) => void;
  /** Marquee duplicate copy: out of the tab order (its parent is
   *  aria-hidden) but still hoverable/clickable mid-loop. */
  ghost?: boolean;
}) {
  return (
    <div
      className={cn(
        "group relative h-[200px] w-[200px] shrink-0 overflow-hidden rounded-xl border border-ink-700 bg-black transition-all duration-200 ease-out will-change-transform max-[720px]:h-[170px] max-[720px]:w-[170px]",
        "hover:-translate-y-[5px] hover:border-green-400/50 hover:shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85),0_0_22px_-6px_rgba(74,222,128,0.25)]",
        "focus-within:-translate-y-[5px] focus-within:border-green-400/50",
        styles.sweepHost
      )}
    >
      {/* Art (zooms on hover) */}
      <div className="absolute inset-0 transition-transform duration-300 ease-out group-hover:scale-[1.06]">
        <CommunityArt
          ticker={c.ticker}
          motif={c.motif}
          hue={c.hue}
          imageUrl={c.imageUrl}
          tag="tile"
        />
      </div>
      <div className={styles.sweep} aria-hidden />

      {/* Whole-tile navigation → the community PROFILE /c/[mint] (gate wall
          renders server-side). */}
      <Link
        href={`/c/${c.mint}`}
        aria-label={`${c.name} community`}
        tabIndex={ghost ? -1 : undefined}
        className="absolute inset-0 z-[1] focus-visible:outline-none"
      />

      {/* Resting overlays: rank chip + LIVE pill ONLY (fade out on hover). */}
      <span
        className="pointer-events-none absolute left-2 top-2 z-[2] font-mono text-[11px] font-bold tracking-widest text-green-300 transition-opacity duration-200 group-hover:opacity-0"
        style={{ textShadow: "0 0 8px rgba(74,222,128,0.6)" }}
      >
        #{c.rank}
      </span>
      {c.live && (
        <LivePill className="pointer-events-none absolute right-2 top-2 z-[2] transition-opacity duration-200 group-hover:opacity-0" />
      )}

      {/* Hover / focus-within reveal */}
      <div
        className="pointer-events-none absolute inset-0 z-[2] flex flex-col justify-between p-2.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:opacity-100"
        style={{
          background:
            "linear-gradient(to bottom,rgba(0,0,0,.78),rgba(0,0,0,.15) 34%,rgba(0,0,0,.2) 60%,rgba(0,0,0,.86))",
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="min-w-0 truncate text-[13px] font-extrabold leading-tight tracking-tight text-white"
            style={{ textShadow: "0 1px 5px rgba(0,0,0,0.9)" }}
          >
            {c.name}
          </span>
          {c.badges.length > 0 && <BadgeRow badges={c.badges} size={13} max={2} />}
          <span className="flex-1" />
          <span
            className="shrink-0 text-[11px] font-extrabold text-ink-300"
            style={{ textShadow: "0 1px 5px rgba(0,0,0,0.9)" }}
          >
            ${c.ticker}
          </span>
        </div>
        <div>
          <div className="text-[11.5px] font-bold tabular-nums text-ink-300">
            <span className="text-green-300" style={MC_GLOW}>
              {formatUsdCompact(c.marketCapUsd)}
            </span>{" "}
            <span className="font-semibold text-ink-400">MC · </span>
            {formatCount(c.memberCount)}{" "}
            <span className="font-semibold text-ink-400">members</span>
          </div>
          <CommunityReactions
            mint={c.mint}
            hearts={hearts}
            diamonds={diamonds}
            members={null}
            hearted={hearted}
            onHeart={onHeart}
            variant="tile"
            ghost={ghost}
            className="mt-1.5"
          />
        </div>
      </div>
    </div>
  );
}

// ── Grid card ──────────────────────────────────────────────────────────
function CommunityGridCard({
  c,
  hearts,
  diamonds,
  hearted,
  onHeart,
  onToast,
  onDemoProfile,
  onNavigate,
}: {
  c: CommunityCardVM;
  /** Intercepts community-bound clicks — the gated "peek chart in dock"
   *  path preventDefault()s instead of navigating (founder 2026-08-18). */
  onNavigate: (c: CommunityCardVM, e: React.MouseEvent) => void;
  hearts: number;
  diamonds: number;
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
          corner spark. */}
      <Link
        href={`/c/${c.mint}`}
        aria-label={`${c.name} community`}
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
          />
        </span>
        <CommunitySpark ticker={c.ticker} change24hPct={c.change24hPct} />
        {c.live && <LivePill className="absolute left-2 top-2" />}
        {c.gated && (
          // Gate lock — upsized chip (founder 2026-08-17): 28px, soft gold
          // inset ring + faint glow so it reads as a premium seal, still
          // the house dark-translucent chip underneath.
          <span
            className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-lg bg-black/65 text-yellow-300 ring-1 ring-inset ring-yellow-300/25 backdrop-blur-md shadow-[0_0_10px_-2px_rgba(253,224,71,0.35)]"
            title="Token-gated"
          >
            <Lock size={14} strokeWidth={2.25} />
          </span>
        )}
      </Link>

      {/* title row — 15px/700 + vertical ⋮ */}
      <div className="mt-2.5 flex min-w-0 items-center gap-1.5 px-0.5">
        <Link
          href={`/c/${c.mint}`}
          onClick={(e) => onNavigate(c, e)}
          className="min-w-0 flex-1 truncate text-left text-[15px] font-bold leading-[1.3] tracking-[-0.01em] text-white transition-colors hover:text-green-300"
        >
          {c.name}
        </Link>
        <CommunityMenu community={c} onToast={onToast} />
      </div>

      {/* ticker line — age stamp on the RIGHT (cue round-24 grammar). */}
      <div className="mt-0.5 flex items-center justify-between gap-2 px-0.5 text-[12px] font-medium text-ink-400">
        <span className="min-w-0 truncate">${c.ticker}</span>
        <CueAgeStamp createdAt={createdAtIso} />
      </div>

      {/* MC line — 17px/800 + small label; the 24h Δ sits right-aligned on
          this same eyeline (the cue card seats its bond LCD here). */}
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

      {/* metrics row — SQUARE card: ♥ bottom-left · ◆ bottom-right (the
          cue grid order, founder 2026-08-03). */}
      <CueCardReactions
        order="heart-first"
        id={c.mint}
        hearts={hearts}
        diamonds={diamonds}
        hearted={hearted}
        onHeart={(id, rects) =>
          onHeart(id, rects, avatarRef.current?.getBoundingClientRect() ?? null)
        }
        className="mt-2.5 px-0.5"
      />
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
