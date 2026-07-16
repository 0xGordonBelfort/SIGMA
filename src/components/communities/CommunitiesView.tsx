"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Lock,
  Search,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatUsdCompact } from "@/lib/communities/format";
import { formatCount } from "@/lib/streams/format";
import { demoEarners, demoPayouts } from "@/lib/communities/demo";
import type { CommunityCardVM } from "@/lib/communities/discovery";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { Avatar } from "@/components/ui/Avatar";
import { LivePill } from "@/components/streams/LivePill";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { CommunityArt } from "./CommunityArt";
import { CommunitySpark } from "./CommunitySpark";
import { CommunityMenu } from "./CommunityMenu";
import { CommunityReactions, type HeartTapRects } from "./CommunityReactions";
import styles from "./CommunitiesView.module.css";

// Communities discovery (/communities) — the locked v9 redesign: eyebrow
// header + search, TRENDING NOW carousel of 200px art tiles with hover
// reveal, gate-pill/sort controls, the borderless auto-fill grid (1:1 art +
// spark overlay + identity rows + ◆/members/♥ metrics), and the right rail
// (Recent Payouts + Top Earners) that morphs into horizontal carousels
// above the grid under 1080px. Heart taps ride the app-wide DiamondRewards
// bus with the standard once-per-hour per-community cooldown.

type GateFilter = "all" | "gated" | "open";
type Sort = "trending" | "members" | "holders" | "mcap" | "new";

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

// Same cooldown + storage convention as LiveCardReactions (sigma:heart:<id>
// stores the tap timestamp) so the once-per-hour rule is app-wide.
const HEART_COOLDOWN_MS = 60 * 60 * 1000;
const heartKey = (mint: string) => `sigma:heart:${mint}`;

const fmtAge = (days: number) => (days >= 1 ? `${days}d` : "<1d");

const MC_GLOW = { textShadow: "0 0 8px rgba(74,222,128,0.4)" } as const;

export function CommunitiesView({
  communities,
}: {
  communities: CommunityCardVM[];
}) {
  const rewards = useDiamondRewards();
  const [q, setQ] = useState("");
  const [gate, setGate] = useState<GateFilter>("all");
  const [sort, setSort] = useState<Sort>("trending");

  // Lifted optimistic reaction state — one tap updates the community's
  // trending tile, grid card AND Top Earners row in lockstep.
  // TODO: replace the demo baselines + optimistic deltas with a real
  // launch/community heart API once one exists (none today — recon'd).
  const [counts, setCounts] = useState<
    Record<string, { hearts: number; diamonds: number }>
  >({});
  const [heartedAt, setHeartedAt] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<ReactNode | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Hydrate persisted heart cooldowns (client-only — SSR renders unhearted).
  useEffect(() => {
    try {
      const next: Record<string, number> = {};
      for (const c of communities) {
        const raw = window.localStorage.getItem(heartKey(c.mint));
        const t = raw ? Number(raw) : NaN;
        if (Number.isFinite(t)) next[c.mint] = t;
      }
      setHeartedAt(next);
    } catch {
      /* localStorage unavailable — in-memory only */
    }
  }, [communities]);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  const showToast = useCallback((node: ReactNode) => {
    setToast(node);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const heartsOf = useCallback(
    (c: CommunityCardVM) => counts[c.mint]?.hearts ?? c.hearts,
    [counts]
  );
  const diamondsOf = useCallback(
    (c: CommunityCardVM) => counts[c.mint]?.diamonds ?? c.diamonds,
    [counts]
  );
  const isHearted = useCallback(
    (mint: string) => {
      const t = heartedAt[mint];
      return t != null && Date.now() - t < HEART_COOLDOWN_MS;
    },
    [heartedAt]
  );

  const byMint = useMemo(() => {
    const m = new Map<string, CommunityCardVM>();
    for (const c of communities) m.set(c.mint, c);
    return m;
  }, [communities]);

  const onHeart = useCallback(
    (mint: string, rects: HeartTapRects, creatorRect?: DOMRect | null) => {
      const c = byMint.get(mint);
      if (!c) return;
      const last = heartedAt[mint];
      const now = Date.now();
      if (last != null && now - last < HEART_COOLDOWN_MS) {
        const mins = Math.ceil((last + HEART_COOLDOWN_MS - now) / 60_000);
        showToast(
          <>
            <Heart size={14} fill="currentColor" className="shrink-0 text-rose-300" />
            <span>
              One heart per hour — come back soon.{" "}
              <b className="tabular-nums">{mins >= 1 ? `${mins}m` : "<1m"}</b>
            </span>
          </>
        );
        return;
      }
      setHeartedAt((prev) => ({ ...prev, [mint]: now }));
      try {
        window.localStorage.setItem(heartKey(mint), String(now));
      } catch {
        /* ignore persistence failure */
      }
      setCounts((prev) => ({
        ...prev,
        [mint]: {
          hearts: (prev[mint]?.hearts ?? c.hearts) + 1,
          diamonds: (prev[mint]?.diamonds ?? c.diamonds) + 1,
        },
      }));
      // App-standard reward sequence (heart float → diamond burst → flights
      // to the creator + PTS counter → "+1" pop) via the shared bus.
      if (rects.heartRect) {
        rewards?.rewardFromHeart({
          heartRect: rects.heartRect,
          diamondRect: rects.diamondRect,
          creatorRect: creatorRect ?? null,
          amount: 1,
        });
      }
      // TODO: persist to a real launch/community heart endpoint when one
      // exists (streams have /api/streams/[id]/hearts; launches have none).
    },
    [byMint, heartedAt, rewards, showToast]
  );

  const onDemoProfile = useCallback(
    (handle: string) => {
      showToast(
        <span>
          <b className="text-sky-400">@{handle}</b> is a demo creator — no
          profile yet
        </span>
      );
    },
    [showToast]
  );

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

  const trending = useMemo(
    () =>
      communities
        .filter((c) => c.rank != null)
        .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)),
    [communities]
  );

  // ── Right-rail demo feeds (TODO: wire to real payouts feed) ─────────
  const payoutSources = useMemo(
    () =>
      communities.map((c) => ({
        ticker: c.ticker,
        mint: c.mint,
        handle: c.creator.handle,
        avatarUrl: c.creator.avatarUrl,
        diamonds: diamondsOf(c),
        marketCapUsd: c.marketCapUsd,
      })),
    [communities, diamondsOf]
  );
  const payouts = useMemo(() => demoPayouts(payoutSources), [payoutSources]);
  const earners = useMemo(() => demoEarners(payoutSources), [payoutSources]);

  const railRef = useRef<HTMLDivElement>(null);
  const scrollRail = (dir: 1 | -1) =>
    railRef.current?.scrollBy({ left: dir * 214, behavior: "smooth" });

  const empty = communities.length === 0;
  const noMatch = !empty && visible.length === 0;

  return (
    <div className="relative mx-auto max-w-[1440px]">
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
        {/* ── Header ─────────────────────────────────────────────────── */}
        <header className="mb-2.5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
              <span
                className="text-green-400"
                style={{ textShadow: "0 0 10px rgba(74,222,128,0.55)" }}
              >
                Σ
              </span>
              THE SOCIAL ΣXCHANGE
            </div>
            <h1 className="mt-2 text-[26px] font-extrabold leading-[1.1] tracking-tight text-white">
              Communities
            </h1>
            <p className="mt-1.5 text-[13.5px] text-ink-400">
              Token-gated hubs for every launch. Hold the coin, join the
              floor.
            </p>
          </div>
          <div className="relative w-full sm:w-auto">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search communities…"
              aria-label="Search communities"
              className="h-11 w-full rounded-xl border border-ink-600 bg-ink-800 pl-9 pr-4 text-[13.5px] text-white placeholder:text-ink-400 transition focus:border-white focus:outline-none sm:w-[250px]"
            />
          </div>
        </header>

        {/* ── Trending rail ──────────────────────────────────────────── */}
        {trending.length > 0 && (
          <>
            <div className="mb-3.5 mt-6 flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
                <span className="text-green-400">▲</span> TRENDING NOW
                <span className={styles.caret} aria-hidden />
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => scrollRail(-1)}
                  aria-label="Scroll trending left"
                  className="grid h-[34px] w-[34px] place-items-center rounded-[10px] border border-ink-700 bg-ink-800 text-ink-300 transition hover:-translate-y-px hover:border-white/30 hover:text-white active:scale-95"
                >
                  <ChevronLeft size={15} strokeWidth={2.5} />
                </button>
                <button
                  type="button"
                  onClick={() => scrollRail(1)}
                  aria-label="Scroll trending right"
                  className="grid h-[34px] w-[34px] place-items-center rounded-[10px] border border-ink-700 bg-ink-800 text-ink-300 transition hover:-translate-y-px hover:border-white/30 hover:text-white active:scale-95"
                >
                  <ChevronRight size={15} strokeWidth={2.5} />
                </button>
              </div>
            </div>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 left-0 z-[5] w-10 bg-gradient-to-r from-ink-900 to-transparent" />
              <div className="pointer-events-none absolute inset-y-0 right-0 z-[5] w-10 bg-gradient-to-l from-ink-900 to-transparent" />
              <div
                ref={railRef}
                className="no-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto px-1 pb-4 pt-1.5"
              >
                {trending.map((c) => (
                  <TrendingTile
                    key={c.mint}
                    c={c}
                    hearts={heartsOf(c)}
                    diamonds={diamondsOf(c)}
                    hearted={isHearted(c.mint)}
                    onHeart={onHeart}
                  />
                ))}
              </div>
            </div>
          </>
        )}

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
          <div className="flex-1" />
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
        <div className="grid items-start gap-5 min-[1080px]:grid-cols-[minmax(0,1fr)_320px]">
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
            <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-4 gap-y-6">
              {visible.map((c) => (
                <CommunityGridCard
                  key={c.mint}
                  c={c}
                  hearts={heartsOf(c)}
                  diamonds={diamondsOf(c)}
                  hearted={isHearted(c.mint)}
                  onHeart={onHeart}
                  onToast={showToast}
                  onDemoProfile={onDemoProfile}
                />
              ))}
            </div>
          )}

          {/* Right rail — order-first + horizontal carousels under 1080px. */}
          <aside
            aria-label="Leaderboards"
            className="flex min-w-0 flex-col gap-4 max-[1079px]:order-first max-[1079px]:gap-3"
          >
            <section className="rounded-2xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]">
              <div className="mb-1 flex items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2 pt-1.5">
                <span className="text-[13px] font-extrabold tracking-tight text-white">
                  Recent Payouts
                </span>
                <span className="ml-auto inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[9px] font-bold tracking-[0.14em] text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.35)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-green-400 motion-safe:animate-pulse" />
                  LIVE
                </span>
              </div>
              <ol className={RAIL_LIST_CLASS}>
                {payouts.map((p, i) => {
                  const c = byMint.get(p.mint);
                  return (
                    <li key={`${p.mint}-${i}`} className={RAIL_ROW_CLASS}>
                      <RailProfileBit
                        handle={p.handle}
                        avatarUrl={p.avatarUrl}
                        ticker={p.ticker}
                        isReal={c?.creator.isReal ?? false}
                        onDemoProfile={onDemoProfile}
                      />
                      <span className="shrink-0 text-right tabular-nums">
                        <span
                          className="flex items-center justify-end gap-1 text-[12px] font-extrabold text-green-300"
                          style={MC_GLOW}
                        >
                          +<DiamondGlyph size={11} /> {p.amount}
                        </span>
                        <span className="mt-px block text-[9.5px] font-semibold text-ink-500">
                          {p.ago} ago
                        </span>
                      </span>
                      {c && <CommunityMenu community={c} onToast={showToast} />}
                    </li>
                  );
                })}
              </ol>
            </section>

            <section className="rounded-2xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]">
              <div className="mb-1 flex items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2 pt-1.5">
                <span className="text-[13px] font-extrabold tracking-tight text-white">
                  Top Earners
                </span>
                <span className="ml-auto text-[10.5px] font-semibold text-ink-500">
                  by diamonds
                </span>
              </div>
              <ol className={RAIL_LIST_CLASS}>
                {earners.map((e, i) => {
                  const c = byMint.get(e.mint);
                  const total = c ? diamondsOf(c) : e.total;
                  return (
                    <li key={e.mint} className={RAIL_ROW_CLASS}>
                      <span
                        className={cn(
                          "w-[18px] shrink-0 text-center text-[11.5px] font-bold tabular-nums",
                          i < 3 ? "text-green-300" : "text-ink-400"
                        )}
                        style={i < 3 ? MC_GLOW : undefined}
                      >
                        {i + 1}
                      </span>
                      <RailProfileBit
                        handle={e.handle}
                        avatarUrl={e.avatarUrl}
                        ticker={e.ticker}
                        isReal={c?.creator.isReal ?? false}
                        onDemoProfile={onDemoProfile}
                      />
                      <span
                        className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-extrabold tabular-nums text-green-300"
                        style={MC_GLOW}
                        title="Diamonds earned"
                      >
                        <DiamondGlyph size={12} />
                        <span key={total} className="sigma-count-pop">
                          {formatCount(total)}
                        </span>
                      </span>
                      {c && <CommunityMenu community={c} onToast={showToast} />}
                    </li>
                  );
                })}
              </ol>
            </section>
          </aside>
        </div>
      </div>

      {/* Bottom-center toast (house pattern — local portal, no library). */}
      {mounted &&
        toast != null &&
        createPortal(
          <div
            className="pointer-events-none fixed inset-x-0 bottom-6 z-[600] flex justify-center px-4"
            role="status"
          >
            <div className="animate-sigma-fade-in flex max-w-[88vw] items-center gap-2 rounded-xl border border-ink-600 bg-ink-800 px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-2xl">
              {toast}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

// Right-rail rows: vertical list ≥1080px, 232px snap-carousel pills below.
const RAIL_LIST_CLASS =
  "no-scrollbar flex snap-x gap-2 overflow-x-auto p-1 pb-2 min-[1080px]:flex-col min-[1080px]:snap-none min-[1080px]:gap-0 min-[1080px]:overflow-visible min-[1080px]:p-0";
const RAIL_ROW_CLASS =
  "flex w-[232px] shrink-0 snap-start items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-2 transition max-[1079px]:hover:-translate-y-0.5 max-[1079px]:hover:border-white/20 max-[1079px]:hover:bg-white/5 min-[1080px]:w-auto min-[1080px]:border-0 min-[1080px]:bg-transparent min-[1080px]:px-2.5 min-[1080px]:py-[7px] min-[1080px]:hover:translate-x-0.5 min-[1080px]:hover:bg-white/[0.04]";

function RailProfileBit({
  handle,
  avatarUrl,
  ticker,
  isReal,
  onDemoProfile,
}: {
  handle: string;
  avatarUrl: string | null;
  ticker: string;
  isReal: boolean;
  onDemoProfile: (handle: string) => void;
}) {
  const inner = (
    <>
      <Avatar
        src={avatarUrl}
        alt={handle}
        size={36}
        className="shrink-0 ring-1 ring-ink-700"
      />
    </>
  );
  return (
    <>
      {isReal ? (
        <Link href={`/profile/${handle}`} aria-label={`@${handle}'s profile`}>
          {inner}
        </Link>
      ) : (
        <button
          type="button"
          onClick={() => onDemoProfile(handle)}
          aria-label={`@${handle}'s profile`}
        >
          {inner}
        </button>
      )}
      <span className="min-w-0 flex-1">
        {isReal ? (
          <Link
            href={`/profile/${handle}`}
            className="block max-w-full truncate text-left text-[12.5px] font-bold text-sky-400 transition hover:text-sky-300 hover:underline hover:underline-offset-2"
          >
            @{handle}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onDemoProfile(handle)}
            className="block max-w-full truncate text-left text-[12.5px] font-bold text-sky-400 transition hover:text-sky-300 hover:underline hover:underline-offset-2"
          >
            @{handle}
          </button>
        )}
        <span className="mt-px block truncate text-[10.5px] font-semibold tabular-nums text-ink-500">
          ${ticker} community
        </span>
      </span>
    </>
  );
}

// ── Trending tile ──────────────────────────────────────────────────────
function TrendingTile({
  c,
  hearts,
  diamonds,
  hearted,
  onHeart,
}: {
  c: CommunityCardVM;
  hearts: number;
  diamonds: number;
  hearted: boolean;
  onHeart: (mint: string, rects: HeartTapRects) => void;
}) {
  return (
    <div
      className={cn(
        "group relative h-[200px] w-[200px] shrink-0 snap-start overflow-hidden rounded-xl border border-ink-700 bg-black transition-all duration-200 ease-out will-change-transform max-[720px]:h-[170px] max-[720px]:w-[170px]",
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

      {/* Whole-tile navigation → /c/[mint] (gate wall renders server-side). */}
      <Link
        href={`/c/${c.mint}`}
        aria-label={`${c.name} community`}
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
}: {
  c: CommunityCardVM;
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
  const router = useRouter();
  const avatarRef = useRef<HTMLSpanElement>(null);
  const up = c.change24hPct >= 0;

  return (
    <article
      className={cn(
        "group relative min-w-0 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1.5",
        styles.sweepHost
      )}
    >
      {/* 1:1 art with hairline border, LIVE pill, gate lock, spark overlay */}
      <Link
        href={`/c/${c.mint}`}
        aria-label={`${c.name} community`}
        className="relative block aspect-square overflow-hidden rounded-xl border border-ink-700 bg-black transition-[border-color,box-shadow] duration-200 group-hover:border-green-400/50 group-hover:shadow-[0_18px_44px_-18px_rgba(0,0,0,0.8),0_0_18px_-8px_rgba(74,222,128,0.22)]"
      >
        <span className="absolute inset-0 block transition-transform duration-300 ease-out group-hover:scale-[1.06]">
          <CommunityArt
            ticker={c.ticker}
            motif={c.motif}
            hue={c.hue}
            imageUrl={c.imageUrl}
            tag="thumb"
          />
        </span>
        <CommunitySpark ticker={c.ticker} change24hPct={c.change24hPct} />
        <span className={styles.sweep} aria-hidden />
        {c.live && <LivePill className="absolute left-2 top-2" />}
        {c.gated && (
          <span
            className="absolute right-2 top-2 grid h-[22px] w-[22px] place-items-center rounded-md bg-black/65 text-yellow-300 backdrop-blur-md"
            title="Token-gated"
          >
            <Lock size={11} strokeWidth={2.4} />
          </span>
        )}
      </Link>

      {/* row1 — name + badges + $TICK + ⋮ (directly on the page bg). */}
      <div className="mt-2 flex min-w-0 items-center gap-1.5 px-0.5">
        <Link
          href={`/c/${c.mint}`}
          className="min-w-0 truncate text-[13.5px] font-extrabold leading-tight tracking-tight text-white transition-colors hover:text-green-300"
        >
          {c.name}
        </Link>
        {c.badges.length > 0 && <BadgeRow badges={c.badges} size={14} max={2} />}
        <span className="flex-1" />
        <span className="shrink-0 text-[11.5px] font-extrabold tabular-nums text-ink-400">
          ${c.ticker}
        </span>
        <CommunityMenu community={c} onToast={onToast} />
      </div>

      {/* row2 — creator avatar + @handle + age·MC·chg sub-line. */}
      <div className="mt-2 flex min-w-0 items-center gap-2.5 px-0.5">
        <span ref={avatarRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() =>
              c.creator.isReal
                ? router.push(`/profile/${c.creator.handle}`)
                : onDemoProfile(c.creator.handle)
            }
            aria-label={`@${c.creator.handle}'s profile`}
            className="block transition hover:-translate-y-px"
          >
            <Avatar
              src={c.creator.avatarUrl}
              alt={c.creator.handle}
              size={40}
              className={cn(
                "shrink-0",
                c.live ? styles.liveRing : "ring-1 ring-ink-700"
              )}
            />
          </button>
          {c.live && (
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-ink-900 bg-green-400 motion-safe:animate-pulse" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          {c.creator.isReal ? (
            <Link
              href={`/profile/${c.creator.handle}`}
              className="block max-w-full truncate text-[12.5px] font-bold text-sky-400 transition hover:text-sky-300 hover:underline hover:underline-offset-2"
            >
              @{c.creator.handle}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => onDemoProfile(c.creator.handle)}
              className="block max-w-full truncate text-left text-[12.5px] font-bold text-sky-400 transition hover:text-sky-300 hover:underline hover:underline-offset-2"
            >
              @{c.creator.handle}
            </button>
          )}
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] font-bold tabular-nums">
            <span className="font-semibold text-ink-500">
              {fmtAge(c.ageDays)}
            </span>
            <span className="text-ink-600">·</span>
            <span className="text-green-300" style={MC_GLOW}>
              {formatUsdCompact(c.marketCapUsd)}
            </span>
            <span className="text-[10px] font-semibold text-ink-500">MC</span>
            <span
              className={cn(
                "text-[11px] font-extrabold",
                up ? "text-green-300" : "text-rose-300"
              )}
            >
              {up ? "▲" : "▼"} {Math.abs(c.change24hPct).toFixed(1)}%
            </span>
          </div>
        </div>
      </div>

      {/* metrics row — ◆ left · members center · ♥ right. */}
      <CommunityReactions
        mint={c.mint}
        hearts={hearts}
        diamonds={diamonds}
        members={c.memberCount}
        hearted={hearted}
        onHeart={(mint, rects) =>
          onHeart(
            mint,
            rects,
            avatarRef.current?.getBoundingClientRect() ?? null
          )
        }
        variant="grid"
        className="mt-2 px-0.5"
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
