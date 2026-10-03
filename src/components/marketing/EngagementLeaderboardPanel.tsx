"use client";

// EngagementLeaderboardPanel — the /communities engagement board.
//
// ONE panel, TWO boards: X engagement (scores from the daily poll, per ticker
// or across all campaigns) and Sigma engagement (the diamond-points ledger
// the /leaderboard page ranks). It sits in the 320px right rail when the dock
// is closed and renders full-width above the grid when the dock has taken the
// rail, so every control wraps and nothing assumes a width.
//
// Row grammar is RoomLeaderboardPanel's (crown medal cells for 1–3, square
// Avatar 34, name over @handle, green mono value) with DiamondGlyph on the
// value because both ledgers pay in diamond points. The footer pins the
// viewer's own row — or the honest reason there is none: signed out, not
// connected to X, or connected with nothing scored yet.
//
// HONEST DATA ONLY. Every figure comes from a route; an empty board is an
// empty board. The Claim affordance only appears once the proof route, the
// chain and the wallet bridge have each said yes, and each refusal names the
// gate that refused (client/claim.ts). The founder's wallet is never offered
// one: `claim` refuses it on chain (FounderCannotClaim, settled 2026-10-02)
// and its share returns with the rest at sweep, so the panel says that in a
// sentence instead of letting the program say it in an error. There is no
// Fund affordance: in v2 the launchpad mints the allocation into the campaign
// vault at creation, so nothing is ever pulled from the founder.
//
// With a ticker selected the header carries "Participants n / threshold
// wallets" and a thin meter, live from the leaderboard route — the number a
// founder watches climb, and the one that decides whether claims open or the
// vault returns to them. The meter's LABEL, though, never comes from that
// count: claims open only when publish_snapshot sets `threshold_met` on
// chain, so the label reads the campaigns route's live Allocation
// (`thresholdMet`, `swept`, `claimEnd`) and says "met" only when the chain
// does. Under it, the founder's Return control: `sweep` is permissionless on
// chain but somebody has to submit it, and nothing server-side signs (no hot
// wallet), so the return the create card promises is founder-triggered here.
//
// Token-gating is deliberately a DISABLED control, not an absent one: the
// founder's rule is that leaderboards are public by design, and a visible,
// locked toggle says so where a missing toggle would invite the request.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { Crown, Loader2, Lock, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatPoints } from "@/lib/points";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { nextSevenPmEastern } from "@/lib/marketing/eastern";
import { isMarketingProgramConfigured } from "@/lib/marketing/pda";
import type { MarketingCampaignStatus } from "@/lib/marketing/types";
import { CLAIM_GRACE_SECS } from "@/lib/marketing/constants";
import {
  buildSweepInstruction,
  claimAllocation,
  describeClaimGate,
  estimateClaimPayout,
  fetchClaimProof,
  readClaimState,
  type ClaimEstimate,
  type ClaimProofLookup,
  type ClaimState,
} from "@/lib/marketing/client/claim";
import {
  MarketingTxUnconfirmedError,
  formatBaseUnits,
  marketingConnection,
  readMarketingSignerAddress,
  resolveMintTokenProgram,
  sendMarketingTx,
} from "@/lib/marketing/client/send";
import { ScoringInfoBubble } from "./ScoringInfoBubble";
import { noticeFor, type Notice } from "./XConnectButton";
import { XConnectModal } from "./XConnectModal";
import { XLogo } from "./XLogo";

/* ── Route shapes (spec §6), redeclared per the house rule ───────────── */

interface XLeaderRow {
  rank: number;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  xHandle: string | null;
  points: number;
  postCount: number;
}
interface XLeaderboardResponse {
  rows: XLeaderRow[];
  total: number;
  me: { rank: number; points: number } | null;
  /** With a ticker: that campaign's wallet target and the live count of
   *  wallets with points > 0 (spec §6). */
  threshold?: number;
  participants?: number;
}
/** The "n / threshold wallets" pair, from whichever route answered last. */
interface Participation {
  participants: number;
  threshold: number;
}
/** The slice of the campaigns route's `onchain.live` (the Allocation PDA,
 *  read live, 30 s cache) that the meter label and the Return control
 *  decide from. Clocks cross as ISO. */
interface LiveAllocation {
  founder: string;
  claimEnd: string;
  thresholdMet: boolean;
  swept: boolean;
}
interface SigmaRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
}
interface SigmaViewer {
  id: string;
  username: string;
  rank: number | null;
  points: number | null;
}
interface Campaign {
  ticker: string;
  name: string | null;
  imageUrl: string | null;
  chain: string;
  mint: string | null;
  allocationBps: number;
  status: MarketingCampaignStatus;
  onchain: Record<string, unknown> | null;
  /** launch_at + 7 days: the threshold deadline (ISO), null before the poll
   *  has read the allocation. */
  claimEnd: string | null;
  /** launch_at + 7 days: where the paper-hands hook stops measuring (ISO). */
  taxEnd: string | null;
  /** The list route's live count / target, the meter's fallback until the
   *  board route answers for the selected ticker. */
  participants?: number;
  threshold?: number;
}
interface Viewer {
  id: string;
  username: string;
}
interface XMe {
  connected: boolean;
  handle: string | null;
  wallet: string | null;
  /** False only when /api/x/me said the deployment has no X credentials;
   *  the "Connect X" CTA is then a sentence, not a link into a 503. */
  configured: boolean;
}

/** What every row renders, whichever board it came from. */
interface BoardRow {
  key: string;
  rank: number | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** The sub-line: @xHandle on the X board, @username on the Sigma board. */
  handle: string;
  points: number;
  isViewer: boolean;
}

type Board = "x" | "sigma";
type Limit = 10 | 20;

/** RoomLeaderboardPanel's crown cells, redeclared per the house pattern. */
const MEDAL_TONES = [
  {
    rank: "text-yellow-400",
    label: "1ST",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(250,204,21,0.6))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(250,204,21,0.6)",
  },
  {
    rank: "text-zinc-200",
    label: "2ND",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(228,228,231,0.5))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(228,228,231,0.5)",
  },
  {
    rank: "text-amber-500",
    label: "3RD",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(217,119,6,0.55))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(217,119,6,0.55)",
  },
] as const;

const SEG_BTN = "h-7 rounded-lg px-2.5 text-[10.5px] font-extrabold transition";
const SEG_ON = "bg-green-500 text-black";
const SEG_OFF = "text-ink-400 hover:bg-white/[0.05] hover:text-white";
const FIELD =
  "h-7 rounded-lg border border-ink-700 bg-ink-900 px-2 text-[11px] font-semibold text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none";

const LOAD_ERROR = "We're having trouble loading the board right now.";

function shortSig(sig: string): string {
  return `${sig.slice(0, 6)}…${sig.slice(-6)}`;
}

function errorMessage(e: unknown): string {
  if (e instanceof MarketingTxUnconfirmedError) {
    return `Broadcast but not confirmed yet — check ${shortSig(e.signature)} before retrying.`;
  }
  if (e instanceof Error && e.message) return e.message;
  return "That didn't go through. Try again.";
}

/* ── The panel ───────────────────────────────────────────────────────── */

export function EngagementLeaderboardPanel({ className }: { className?: string }) {
  const [board, setBoard] = useState<Board>("x");
  const [limit, setLimit] = useState<Limit>(10);
  const [ticker, setTicker] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");

  const [rows, setRows] = useState<BoardRow[]>([]);
  const [total, setTotal] = useState(0);
  const [xMe, setXMe] = useState<XLeaderboardResponse["me"]>(null);
  // The board route's live pair for the selected ticker; null without a
  // ticker or before it answers (the campaign list's pair fills in meanwhile).
  const [participation, setParticipation] = useState<Participation | null>(null);
  const [sigmaMe, setSigmaMe] = useState<SigmaViewer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [campaignsError, setCampaignsError] = useState(false);
  const [campaignsKey, setCampaignsKey] = useState(0);
  // The selected campaign's live Allocation; null = no ticker, no Solana
  // allocation, or the read failed. The meter and the Return control treat
  // null as "unknown" and never print "met" or offer a sweep from it.
  const [live, setLive] = useState<LiveAllocation | null>(null);
  const [liveKey, setLiveKey] = useState(0);

  // undefined = not asked yet; null = signed out.
  const [viewer, setViewer] = useState<Viewer | null | undefined>(undefined);
  const [xLink, setXLink] = useState<XMe | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [nextRefresh, setNextRefresh] = useState<string | null>(null);
  // The OAuth callback's ?x= result when the round trip started HERE (the
  // modal sends `next` = this page). Nothing else on /communities reads it.
  const [xNotice, setXNotice] = useState<Notice | null>(null);

  // Debounce the search box so a keystroke is not a request.
  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  // "Refreshes at" — computed on the client so the server render (in UTC)
  // and the browser (in the viewer's zone) cannot disagree on the wording.
  useEffect(() => {
    const next = nextSevenPmEastern(new Date());
    setNextRefresh(
      next.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
    );
  }, []);

  // ?x=<result> from the OAuth callback. Read from window, and rewritten with
  // history.replaceState rather than router.replace: /communities is
  // force-dynamic, so a router navigation would re-run getCommunities() on the
  // server for a URL cleanup (CommunitiesView.tsx uses the same native call for
  // the same reason; Next syncs it into useSearchParams). Without the rewrite
  // a reload would replay the notice.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("x");
    if (!code) return;
    const n = noticeFor(code, null);
    if (n) setXNotice(n);
    params.delete("x");
    params.delete("x_reason");
    const qs = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}`
    );
  }, []);

  // Once /api/x/me answers with a handle, upgrade a bare "X connected." to
  // name it — the same upgrade XConnectButton makes.
  useEffect(() => {
    const handle = xLink?.connected ? xLink.handle : null;
    setXNotice((n) => (n && n.tone === "ok" && handle ? { tone: "ok", text: `X connected — @${handle}.` } : n));
  }, [xLink]);

  // Who is looking. /api/me is the one route that says "signed out" (401)
  // distinctly from "not on the board".
  useEffect(() => {
    const ac = new AbortController();
    fetch("/api/me", { cache: "no-store", signal: ac.signal })
      .then(async (r) => {
        if (r.status === 401) return null;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as { user?: { id?: string; username?: string } };
        return d.user && typeof d.user.id === "string" && typeof d.user.username === "string"
          ? { id: d.user.id, username: d.user.username }
          : null;
      })
      .then((v) => {
        if (!ac.signal.aborted) setViewer(v);
      })
      .catch(() => {
        // Unknown ≠ signed out: leave the footer's sign-in copy unrendered
        // rather than tell a signed-in user to sign in.
        if (!ac.signal.aborted) setViewer(undefined);
      });
    return () => ac.abort();
  }, []);

  // The viewer's X link, for the footer's "Connect X to appear" branch.
  useEffect(() => {
    if (!viewer) return;
    const ac = new AbortController();
    fetch("/api/x/me", { cache: "no-store", signal: ac.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as Partial<XMe>) : null))
      .then((d) => {
        if (ac.signal.aborted || !d) return;
        setXLink({
          connected: d.connected === true,
          handle: typeof d.handle === "string" ? d.handle : null,
          wallet: typeof d.wallet === "string" ? d.wallet : null,
          // Absent (older server) stays true: never invent "not available".
          configured: d.configured !== false,
        });
      })
      .catch(() => {
        /* unknown — the footer falls back to the ranked / unranked copy */
      });
    return () => ac.abort();
  }, [viewer]);

  // Registered campaigns feed the ticker select. Accepts a bare array or a
  // {campaigns} envelope so the panel keeps working across either spelling.
  useEffect(() => {
    const ac = new AbortController();
    setCampaignsError(false);
    fetch("/api/marketing/campaigns", { cache: "no-store", signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as Campaign[] | { campaigns?: Campaign[] };
        return Array.isArray(d) ? d : Array.isArray(d.campaigns) ? d.campaigns : [];
      })
      .then((list) => {
        if (!ac.signal.aborted) setCampaigns(list.filter((c) => typeof c.ticker === "string"));
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          setCampaigns([]);
          setCampaignsError(true);
        }
      });
    return () => ac.abort();
  }, [campaignsKey]);

  // The selected ticker's live Allocation (detail mode of the campaigns
  // route). Separate from the list fetch above: the list is DB-only by design
  // and carries no `thresholdMet`, and the chain — not the live user count —
  // is what says whether claims are open.
  useEffect(() => {
    setLive(null);
    if (board !== "x" || !ticker) return;
    const ac = new AbortController();
    fetch(`/api/marketing/campaigns?ticker=${encodeURIComponent(ticker)}`, {
      cache: "no-store",
      signal: ac.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as {
          campaign?: { onchain?: { live?: Partial<LiveAllocation> | null } | null } | null;
        };
        const l = d.campaign?.onchain?.live;
        return l &&
          typeof l.founder === "string" &&
          typeof l.claimEnd === "string" &&
          typeof l.thresholdMet === "boolean" &&
          typeof l.swept === "boolean"
          ? { founder: l.founder, claimEnd: l.claimEnd, thresholdMet: l.thresholdMet, swept: l.swept }
          : null;
      })
      .then((l) => {
        if (!ac.signal.aborted) setLive(l);
      })
      .catch(() => {
        // Unknown stays null — the label falls through to the clock/status
        // branches, which can say "closed" but never "met".
        if (!ac.signal.aborted) setLive(null);
      });
    return () => ac.abort();
  }, [board, ticker, liveKey, reloadKey]);

  // The board itself.
  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    const viewerId = viewer?.id ?? null;

    async function loadX() {
      const params = new URLSearchParams({ limit: String(limit) });
      if (ticker) params.set("ticker", ticker);
      if (dq) params.set("q", dq);
      const r = await fetch(`/api/marketing/leaderboard?${params.toString()}`, {
        cache: "no-store",
        signal: ac.signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as Partial<XLeaderboardResponse>;
      const list = Array.isArray(d.rows) ? d.rows : [];
      setRows(
        list.map((r) => ({
          key: r.userId,
          rank: r.rank,
          username: r.username,
          displayName: r.displayName ?? (r.xHandle ? `@${r.xHandle}` : `@${r.username}`),
          avatarUrl: r.avatarUrl,
          handle: r.xHandle ?? r.username,
          points: r.points,
          isViewer: viewerId !== null && r.userId === viewerId,
        }))
      );
      setTotal(typeof d.total === "number" ? d.total : list.length);
      setXMe(d.me ?? null);
      // Only a ticker'd board carries the pair; an aggregate board has no
      // single threshold, so the meter has nothing to show and says nothing.
      setParticipation(
        ticker && typeof d.participants === "number" && typeof d.threshold === "number"
          ? { participants: d.participants, threshold: d.threshold }
          : null
      );
    }

    async function loadSigma() {
      if (dq) {
        const r = await fetch(`/api/points/search?q=${encodeURIComponent(dq)}`, {
          cache: "no-store",
          signal: ac.signal,
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as { results?: (SigmaRow & { rank: number | null })[] };
        const list = Array.isArray(d.results) ? d.results : [];
        setRows(
          list.map((r) => ({
            key: r.id,
            rank: r.rank,
            username: r.username,
            displayName: r.displayName ?? `@${r.username}`,
            avatarUrl: r.avatarUrl,
            handle: r.username,
            points: r.points,
            isViewer: viewerId !== null && r.id === viewerId,
          }))
        );
        // Search answers with candidates, not a total — keep the last known
        // board size rather than print the candidate count as the field.
        return;
      }
      const r = await fetch(`/api/points/leaderboard?limit=${limit}`, {
        cache: "no-store",
        signal: ac.signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { top?: SigmaRow[]; totalUsers?: number; me?: SigmaViewer | null };
      const list = Array.isArray(d.top) ? d.top : [];
      setRows(
        list.map((r, i) => ({
          key: r.id,
          rank: i + 1,
          username: r.username,
          displayName: r.displayName ?? `@${r.username}`,
          avatarUrl: r.avatarUrl,
          handle: r.username,
          points: r.points,
          isViewer: viewerId !== null && r.id === viewerId,
        }))
      );
      setTotal(typeof d.totalUsers === "number" ? d.totalUsers : list.length);
      setSigmaMe(d.me ?? null);
    }

    (board === "x" ? loadX() : loadSigma())
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        console.error("[EngagementLeaderboardPanel] load failed:", e);
        setRows([]);
        setError(LOAD_ERROR);
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [board, limit, ticker, dq, viewer, reloadKey]);

  const selectedCampaign = useMemo(
    () => (ticker && campaigns ? campaigns.find((c) => c.ticker === ticker) ?? null : null),
    [ticker, campaigns]
  );

  // The board route is the live source; the cached campaign list stands in
  // until it answers so the meter does not flash empty on every ticker change.
  const meter: Participation | null = useMemo(() => {
    if (board !== "x" || !ticker) return null;
    if (participation) return participation;
    if (
      selectedCampaign &&
      typeof selectedCampaign.participants === "number" &&
      typeof selectedCampaign.threshold === "number"
    ) {
      return { participants: selectedCampaign.participants, threshold: selectedCampaign.threshold };
    }
    return null;
  }, [board, ticker, participation, selectedCampaign]);

  const viewerInList = rows.some((r) => r.isViewer);

  /* ── Render ──────────────────────────────────────────────────────── */
  return (
    <section
      aria-label="Engagement leaderboard"
      className={cn(
        "rounded-2xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]",
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-white/[0.06] px-2.5 pb-2 pt-1.5">
        <span className="text-[13px] font-extrabold tracking-tight text-white">
          Engagement leaderboard
        </span>
        {/* Hangs LEFT: the ⓘ sits ~170px into a 320px rail on the page's
            right edge, so a bubble extending rightward would leave the
            viewport. Leftward it overlays the grid, which is fine at z-50. */}
        <ScoringInfoBubble align="left" />
        <button
          type="button"
          disabled
          aria-disabled="true"
          title="Leaderboards are public by design"
          className="ml-auto inline-flex h-6 cursor-not-allowed items-center gap-1 rounded-md border border-ink-700 bg-ink-900/60 px-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-600 opacity-70"
        >
          <Lock size={10} aria-hidden />
          Token-gate
        </button>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-1.5 px-1.5 pt-2">
        <div role="group" aria-label="Board" className="inline-flex gap-0.5 rounded-lg border border-ink-700 bg-ink-900/60 p-0.5">
          <button
            type="button"
            onClick={() => setBoard("x")}
            aria-pressed={board === "x"}
            className={cn(SEG_BTN, "inline-flex items-center gap-1.5", board === "x" ? SEG_ON : SEG_OFF)}
          >
            <XLogo size={10} /> X engagement
          </button>
          <button
            type="button"
            onClick={() => setBoard("sigma")}
            aria-pressed={board === "sigma"}
            className={cn(SEG_BTN, "inline-flex items-center gap-1.5", board === "sigma" ? SEG_ON : SEG_OFF)}
          >
            <DiamondGlyph size={10} glow={false} /> Sigma engagement
          </button>
        </div>
        <div role="group" aria-label="Board size" className="inline-flex gap-0.5 rounded-lg border border-ink-700 bg-ink-900/60 p-0.5">
          {([10, 20] as Limit[]).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setLimit(n)}
              aria-pressed={limit === n}
              className={cn(SEG_BTN, limit === n ? SEG_ON : SEG_OFF)}
            >
              Top {n}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-1.5 pt-1.5">
        {board === "x" && (
          <select
            value={ticker}
            onChange={(e) => setTicker(e.target.value)}
            aria-label="Campaign"
            className={cn(FIELD, "min-w-0 max-w-full cursor-pointer")}
          >
            <option value="">All tickers</option>
            {(campaigns ?? []).map((c) => (
              <option key={c.ticker} value={c.ticker}>
                ${c.ticker}
              </option>
            ))}
          </select>
        )}
        <label className="relative min-w-0 flex-1">
          <Search size={11} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-500" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={board === "x" ? "Search @user or X handle" : "Search @user"}
            aria-label="Search the board"
            className={cn(FIELD, "w-full pl-7")}
          />
        </label>
      </div>
      {campaignsError && board === "x" && (
        <p role="alert" className="px-2.5 pt-1.5 text-[11px] text-red-400">
          Couldn&apos;t load tickers.{" "}
          <button
            type="button"
            onClick={() => setCampaignsKey((k) => k + 1)}
            className="font-bold text-white hover:text-green-300"
          >
            Retry
          </button>
        </p>
      )}

      {/* Meta line. "From 7 PM", not "at": `nextRefresh` is the next START
          (eastern.ts), and a big day's continuation runs keep moving the
          board through 11 PM (§11.5). */}
      <div className="flex items-center justify-between gap-2 px-2.5 pb-1 pt-2 font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-600">
        <span className="truncate">
          {board === "x"
            ? nextRefresh
              ? `Refreshes from 7 PM ET · next ${nextRefresh}`
              : "Refreshes daily from 7 PM ET"
            : "Updates every minute"}
        </span>
        {!loading && !error && rows.length > 0 && !dq && (
          <span className="shrink-0">
            Top {rows.length} of {total.toLocaleString()}
          </span>
        )}
      </div>

      {/* Participation meter — the threshold and the live count, spec §1;
          the label from the chain's state, never from the count. */}
      {meter && (
        <ParticipationMeter
          participants={meter.participants}
          threshold={meter.threshold}
          thresholdMet={live ? live.thresholdMet : null}
          swept={live ? live.swept : null}
          claimEnd={live?.claimEnd ?? selectedCampaign?.claimEnd ?? null}
          status={selectedCampaign?.status ?? null}
        />
      )}

      {/* The founder's Return control — mounted here, not in the footer,
          because the footer only renders its campaign block for a scored,
          X-connected viewer, and the founder need be neither. */}
      {board === "x" && live && selectedCampaign?.chain === "solana" && selectedCampaign.mint && (
        <SweepAffordance
          ticker={selectedCampaign.ticker}
          mint={selectedCampaign.mint}
          live={live}
          onSwept={() => setLiveKey((k) => k + 1)}
        />
      )}

      {/* Board */}
      <div className="mx-1 mb-1 rounded-xl border border-ink-700/70 bg-ink-900/40 p-1.5">
        {loading ? (
          <ol aria-busy="true" aria-label="Loading the board" className="space-y-1.5">
            {Array.from({ length: Math.min(limit, 6) }).map((_, i) => (
              <li key={i} className="h-[54px] animate-pulse rounded-xl border border-ink-800/70 bg-white/[0.02]" />
            ))}
          </ol>
        ) : error ? (
          <p className="px-3 py-8 text-center text-[12px] text-ink-400">
            {error}{" "}
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="font-bold text-white hover:text-green-300"
            >
              Retry
            </button>
          </p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[12px] leading-snug text-ink-500">
            {dq
              ? `No one matching “${dq}”.`
              : board === "sigma"
                ? "No engagement yet — be the first on the board."
                : ticker
                  ? `No scored posts for $${ticker} yet.`
                  : "No scored posts yet. Connect X and post about a registered ticker — scores land daily from 7 PM ET."}
          </p>
        ) : (
          <ol className="space-y-1.5">
            {rows.map((r, i) => (
              <BoardRowItem key={r.key} row={r} index={i} />
            ))}
          </ol>
        )}
      </div>

      {/* Footer — the viewer's own row, or the honest reason there is none. */}
      <PanelFooter
        board={board}
        viewer={viewer}
        xLink={xLink}
        xMe={xMe}
        sigmaMe={sigmaMe}
        viewerInList={viewerInList}
        campaign={selectedCampaign}
        founder={live?.founder ?? null}
        xNotice={xNotice}
        onConnect={() => {
          // A fresh attempt supersedes the last result's message.
          setXNotice(null);
          setModalOpen(true);
        }}
      />

      <XConnectModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        configured={xLink?.configured ?? true}
      />
    </section>
  );
}

/* ── Row ─────────────────────────────────────────────────────────────── */

function BoardRowItem({ row, index }: { row: BoardRow; index: number }) {
  const medal = row.rank !== null && row.rank >= 1 && row.rank <= 3 ? MEDAL_TONES[row.rank - 1] : null;
  return (
    <li>
      <Link
        href={`/profile/${row.username}`}
        className={cn(
          "flex items-center gap-2.5 rounded-xl border py-2 pl-2 pr-3 transition-colors",
          row.isViewer
            ? "border-green-400/40 bg-green-500/[0.07] hover:bg-green-500/[0.1]"
            : "border-ink-800/70 bg-white/[0.02] hover:border-ink-700 hover:bg-white/[0.05]"
        )}
      >
        {medal ? (
          <span className={cn("flex w-9 shrink-0 flex-col items-center", medal.rank)}>
            <Crown
              size={15}
              strokeWidth={2.25}
              aria-hidden
              style={{ transform: "rotate(-14deg)", filter: medal.crownGlow }}
            />
            <span
              className="mt-0.5 text-[9px] font-black italic leading-none tracking-[0.14em]"
              style={{ textShadow: medal.textGlow }}
            >
              {medal.label}
            </span>
          </span>
        ) : (
          <span className="w-9 shrink-0 text-center text-[12px] font-bold tabular-nums text-ink-500">
            {row.rank !== null ? `${row.rank}.` : "—"}
          </span>
        )}
        <Avatar src={row.avatarUrl} alt={row.displayName} size={34} className="!rounded-lg shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-bold text-white">
            <span className="truncate">{row.displayName}</span>
            {row.isViewer && <YouChip />}
          </span>
          <span className="block truncate text-[10.5px] font-semibold text-ink-500">@{row.handle}</span>
        </span>
        <span
          className="inline-flex shrink-0 items-center gap-1 font-mono text-[12.5px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
        >
          <DiamondGlyph size={11} glow={false} />
          {formatPoints(row.points)}
        </span>
      </Link>
    </li>
  );
}

function YouChip() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-green-400/50 bg-green-500/10 px-1.5 py-px text-[9px] font-bold uppercase tracking-[0.15em] text-green-300">
      You
    </span>
  );
}

/* ── Participation meter ─────────────────────────────────────────────── */

/** "Participants n / threshold wallets" over a thin bar. The bar fills to
 *  the threshold and stops: past it, "more than full" would read as an
 *  error. A threshold of 0 (a malformed row) renders the line without a bar
 *  rather than divide by it.
 *
 *  The count is the live DB figure (spec §1 wants it) but the LABEL is not
 *  derived from it: claims open only when the nightly publish_snapshot sets
 *  `threshold_met` on chain (it runs at whichever 7–11 PM ET hour reads the
 *  day's last account, §11.5 — so the copy says "nightly", never "7 PM"),
 *  publish is refused after claim_end, and the
 *  snapshot counts linked wallets with points, which can be fewer than the
 *  live user count. So 101 / 100 can be a campaign that closed unmet, or one
 *  waiting for tonight's run — and the old `participants >= threshold` label
 *  printed "Threshold met" in green for both. `thresholdMet` / `swept` null =
 *  live read unavailable: fall through to the clock and status, which may say
 *  "closed" but never "met". */
function ParticipationMeter({
  participants,
  threshold,
  thresholdMet,
  swept,
  claimEnd,
  status,
}: {
  participants: number;
  threshold: number;
  thresholdMet: boolean | null;
  swept: boolean | null;
  /** ISO; the live read's when available, else the poll's. */
  claimEnd: string | null;
  status: MarketingCampaignStatus | null;
}) {
  const pct = threshold > 0 ? Math.min(100, (participants / threshold) * 100) : 0;
  const now = Date.now();
  const claimEndMs = claimEnd ? Date.parse(claimEnd) : NaN;
  const pastClaimEnd = Number.isFinite(claimEndMs) && now >= claimEndMs;
  const pastGrace = Number.isFinite(claimEndMs) && now >= claimEndMs + CLAIM_GRACE_SECS * 1000;
  // The program's own order: swept is terminal; a met threshold stays open
  // through the grace; otherwise the window decides; the count only ever
  // says "waiting", never "met".
  const open = swept !== true && thresholdMet === true && !pastGrace;
  const label =
    swept === true
      ? "Closed — remainder returned to the founder"
      : thresholdMet === true
        ? open
          ? "Threshold met · claims open"
          : "Claim window closed"
        : status === "CLOSED" || pastClaimEnd
          ? "Closed — threshold not met"
          : threshold > 0 && participants >= threshold
            ? "Awaiting the nightly snapshot"
            : "To open claims";
  return (
    <div className="px-2.5 pb-1.5">
      <div className="flex items-baseline justify-between gap-2 font-mono text-[9px] font-extrabold uppercase tracking-[0.14em]">
        <span
          className={open ? "text-green-300" : "text-ink-400"}
          title="Scored users; the nightly snapshot (from 7 PM ET) counts linked wallets with points."
        >
          Participants{" "}
          <span className="tabular-nums text-white">{participants.toLocaleString()}</span> /{" "}
          <span className="tabular-nums">{threshold.toLocaleString()}</span> wallets
        </span>
        <span className={cn("shrink-0", open ? "text-green-300" : "text-ink-600")}>{label}</span>
      </div>
      {threshold > 0 && (
        <div
          role="progressbar"
          aria-label="Wallets toward the participation threshold"
          aria-valuemin={0}
          aria-valuemax={threshold}
          aria-valuenow={Math.min(participants, threshold)}
          className="mt-1 h-1 w-full overflow-hidden rounded-sm bg-white/[0.06]"
        >
          <div
            className={cn("h-full rounded-sm transition-[width] duration-300", open ? "bg-green-400" : "bg-green-500/70")}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

/* ── Footer ──────────────────────────────────────────────────────────── */

function PanelFooter({
  board,
  viewer,
  xLink,
  xMe,
  sigmaMe,
  viewerInList,
  campaign,
  founder,
  xNotice,
  onConnect,
}: {
  board: Board;
  viewer: Viewer | null | undefined;
  xLink: XMe | null;
  xMe: XLeaderboardResponse["me"];
  sigmaMe: SigmaViewer | null;
  viewerInList: boolean;
  campaign: Campaign | null;
  /** `allocation.founder` from the panel's live read, for the claim control;
   *  null when there is no live read (the control then asks the chain). */
  founder: string | null;
  /** The OAuth callback's result, X board only. */
  xNotice: Notice | null;
  onConnect: () => void;
}) {
  // Identity still loading, or the read failed: say nothing rather than
  // guess "sign in" at someone who is signed in.
  if (viewer === undefined) return null;

  if (viewer === null) {
    return (
      <FooterShell>
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-400">Sign in to appear on the board.</span>
        <Link
          href="/login"
          className="shrink-0 rounded-lg border border-ink-600 bg-ink-800 px-2.5 py-1 text-[11px] font-bold text-white transition hover:border-green-400/50 hover:text-green-300"
        >
          Sign in
        </Link>
      </FooterShell>
    );
  }

  if (board === "sigma") {
    const ranked = sigmaMe !== null && sigmaMe.rank !== null && sigmaMe.rank > 0;
    if (!sigmaMe) return null;
    return (
      <FooterShell>
        <YouChip />
        <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-white">@{viewer.username}</span>
        {ranked ? (
          <>
            <span className="shrink-0 text-[11px] font-semibold tabular-nums text-green-400/80">
              #{sigmaMe.rank!.toLocaleString()}
            </span>
            <PointsValue points={sigmaMe.points ?? 0} />
          </>
        ) : (
          <span className="shrink-0 text-[11px] text-ink-500">Not ranked yet</span>
        )}
      </FooterShell>
    );
  }

  // X board. A scored viewer who later disconnected X keeps their points
  // (leaderboard.ts only nulls the handle), so a non-null `xMe` must reach
  // the pinned row before any "connect X" branch can return early.
  const disconnected = xLink !== null && !xLink.connected;
  const connectAvailable = xLink?.configured !== false;

  const notice = xNotice && (
    <p
      role="alert"
      className={cn(
        "mx-1 mb-1 mt-1 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug",
        xNotice.tone === "error" ? "border-red-500/40 text-red-400" : "border-green-400/40 text-green-300"
      )}
    >
      {xNotice.text}
    </p>
  );

  const connectButton = connectAvailable ? (
    <button
      type="button"
      onClick={onConnect}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-green-400/50 bg-green-500/10 px-2.5 py-1 text-[11px] font-bold text-green-300 transition hover:bg-green-500/20"
    >
      <XLogo size={11} /> Connect X
    </button>
  ) : null;

  // Nothing to pin: the honest reason there is no row.
  if (!xMe) {
    if (disconnected) {
      return (
        <>
          {notice}
          <FooterShell>
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-400">
              {connectAvailable
                ? "Connect X to appear on this board."
                : "X linking isn't available on this deployment yet."}
            </span>
            {connectButton}
          </FooterShell>
        </>
      );
    }
    // Connected (or link state unknown) but not on this board. Only say
    // "connected as" when the link route actually said so.
    return (
      <>
        {notice}
        <FooterShell>
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-400">
            {xLink?.connected && xLink.handle
              ? `Connected as @${xLink.handle} — no scored posts on this board yet.`
              : "You're not on this board yet."}
          </span>
        </FooterShell>
      </>
    );
  }

  return (
    <>
      {notice}
      <div className="mx-1 mb-1 mt-1 rounded-xl border border-green-400/40 bg-green-500/[0.07] px-2.5 py-2">
        {xMe && (
          <div className="flex items-center gap-2">
            <YouChip />
            <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-white">
              @{xLink?.connected && xLink.handle ? xLink.handle : viewer.username}
            </span>
            {!viewerInList && (
              <span className="shrink-0 text-[11px] font-semibold tabular-nums text-green-400/80">
                #{xMe.rank.toLocaleString()}
              </span>
            )}
            <PointsValue points={xMe.points} />
          </div>
        )}
        {disconnected && (
          // The connect CTA stays reachable for a scored viewer whose link is
          // gone, without hiding the row it used to replace.
          <div className="mt-1.5 flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[11px] text-ink-400">
              {connectAvailable
                ? "X not connected — connect to keep appearing with your handle."
                : "X linking isn't available on this deployment yet."}
            </span>
            {connectButton}
          </div>
        )}
        {campaign && campaign.chain === "solana" && campaign.mint && (
          // Every v2 Solana campaign has its allocation from the launch
          // transaction; the affordance decides from the chain, not from a
          // status the poll may not have written yet.
          <ClaimAffordance ticker={campaign.ticker} mint={campaign.mint} founder={founder} />
        )}
        {campaign && campaign.chain !== "solana" && (
          // A pre-v2 row on another chain: the honest state of this panel is
          // that it has no EVM claim surface (the twin is deferred).
          <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
            Claims for {campaign.chain === "robinhood" ? "Robinhood Chain" : campaign.chain} campaigns
            aren&apos;t available from this panel yet.
          </p>
        )}
      </div>
    </>
  );
}

function FooterShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-1 mb-1 mt-1 flex items-center gap-2 rounded-xl border border-ink-700/70 bg-ink-900/40 px-2.5 py-2">
      {children}
    </div>
  );
}

function PointsValue({ points }: { points: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[12px] font-extrabold tabular-nums text-green-300">
      <DiamondGlyph size={11} glow={false} />
      {formatPoints(points)}
    </span>
  );
}

/* ── Wallet bridge poll ──────────────────────────────────────────────── */

/** <SigmaWalletBridge/> publishes the signer some time after mount and
 *  republishes it on every wallet change / sign-out, so mirror the global on
 *  a cheap interval for the component's lifetime instead of deciding
 *  "no wallet" from the first render or freezing the first address seen. A
 *  slow Privy init (> 15 s) or a wallet switch would otherwise leave the
 *  affordance reading the wrong wallet until a reload; send.ts's sign-time
 *  NO_WALLET / WALLET_CHANGED guards stay the safety net. */
function useSignerAddress(): string | null {
  const [address, setAddress] = useState<string | null>(() => readMarketingSignerAddress());
  useEffect(() => {
    const id = setInterval(() => {
      const a = readMarketingSignerAddress();
      // Functional update: React bails out when unchanged, so the steady
      // state costs no render.
      setAddress((prev) => (prev === a ? prev : a));
    }, 1000);
    return () => clearInterval(id);
  }, []);
  return address;
}

/* ── Return (sweep) ──────────────────────────────────────────────────── */

/** The founder's "Return unclaimed $TICKER to your wallet" control, under the
 *  meter. `sweep` is permissionless on chain but someone must submit it, and
 *  there is deliberately no server signer (a hot wallet the branch rules
 *  forbid), so the create card's "you can return the vault" is honoured
 *  HERE. Shown to the connected wallet only when it is `allocation.founder`
 *  — anyone may legally sweep, but the tokens go to the founder regardless,
 *  and a stranger's button labelled "to your wallet" would be a lie. The
 *  gate is the program's (§2.2.3.5): not yet swept, and either the window
 *  closed unmet or the grace has run out. Before it opens nothing renders;
 *  once swept, a static line for everyone. */
function SweepAffordance({
  ticker,
  mint,
  live,
  onSwept,
}: {
  ticker: string;
  mint: string;
  live: LiveAllocation;
  onSwept: () => void;
}) {
  const wallet = useSignerAddress();
  const [sweeping, setSweeping] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const sweep = useCallback(async () => {
    if (!wallet) return;
    setSweeping(true);
    setTxError(null);
    try {
      const connection = marketingConnection();
      const mintKey = new PublicKey(mint);
      // Derived from the mint's owner, as claimAllocation does: a hooked
      // marketing mint is Token-2022, and the wrong program fails the
      // instruction with an unrelated-looking Anchor error.
      const tokenProgram = await resolveMintTokenProgram(connection, mintKey);
      const ix = await buildSweepInstruction({ connection, mint: mintKey, caller: new PublicKey(wallet), tokenProgram });
      if (!ix) throw new Error(`No allocation was found on chain for $${ticker}.`);
      const sig = await sendMarketingTx([ix], wallet);
      if (!alive.current) return;
      setSignature(sig);
      onSwept();
    } catch (e) {
      if (!alive.current) return;
      setTxError(errorMessage(e));
    } finally {
      if (alive.current) setSweeping(false);
    }
  }, [wallet, mint, ticker, onSwept]);

  if (live.swept || signature) {
    return (
      <p className="px-2.5 pb-1.5 text-[10.5px] leading-snug text-ink-500">
        Unclaimed tokens were returned to the founder.
        {signature && (
          <>
            {" "}
            <a
              href={`https://solscan.io/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-green-300 underline decoration-green-400/40 hover:text-white"
            >
              {shortSig(signature)}
            </a>
          </>
        )}
      </p>
    );
  }
  if (!wallet || wallet !== live.founder) return null;
  const claimEndMs = Date.parse(live.claimEnd);
  if (!Number.isFinite(claimEndMs)) return null;
  const now = Date.now();
  const gateOpen =
    (now >= claimEndMs && !live.thresholdMet) || now >= claimEndMs + CLAIM_GRACE_SECS * 1000;
  if (!gateOpen) return null;
  return (
    <div className="px-2.5 pb-1.5">
      <button
        type="button"
        onClick={() => void sweep()}
        disabled={sweeping}
        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-green-400/40 bg-green-500/[0.08] text-[12px] font-bold text-green-300 transition hover:bg-green-500/[0.16] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {sweeping && <Loader2 size={12} className="animate-spin" />}
        Return unclaimed ${ticker} to your wallet
      </button>
      {txError && (
        <p role="alert" className="mt-1 text-[10.5px] leading-snug text-red-400">
          {txError}
        </p>
      )}
    </div>
  );
}

/* ── Claim ───────────────────────────────────────────────────────────── */

function ClaimAffordance({
  ticker,
  mint,
  founder,
}: {
  ticker: string;
  mint: string;
  /** The live Allocation's founder, or null when the panel has no live read. */
  founder: string | null;
}) {
  const wallet = useSignerAddress();
  // undefined = not asked yet; otherwise the proof route's named answer.
  const [lookup, setLookup] = useState<ClaimProofLookup | undefined>(undefined);
  const [state, setState] = useState<ClaimState | null | undefined>(undefined);
  const [estimate, setEstimate] = useState<ClaimEstimate | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [readKey, setReadKey] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!wallet) return;
    const ac = new AbortController();
    setReadError(null);
    setLookup(undefined);
    setState(undefined);
    setEstimate(null);
    (async () => {
      try {
        const l = await fetchClaimProof(ticker, wallet, ac.signal);
        if (ac.signal.aborted) return;
        setLookup(l);
        if (l.kind !== "leaf") return;
        // No program id for this cluster means readClaimState would answer
        // null without asking the chain; skip the round-trip and let the
        // render name the real reason.
        if (!isMarketingProgramConfigured()) {
          setState(null);
          return;
        }
        const s = await readClaimState(marketingConnection(), new PublicKey(mint), new PublicKey(wallet));
        if (ac.signal.aborted) return;
        setState(s);
        // The proof's root rides along so a leaf from a tree the chain does
        // not hold is named SNAPSHOT_MISMATCH instead of priced.
        if (s) setEstimate(estimateClaimPayout(s, BigInt(l.proof.points), undefined, l.proof.root));
      } catch (e) {
        if (ac.signal.aborted) return;
        console.error("[ClaimAffordance] read failed:", e);
        setReadError("Couldn't read your claim from the chain.");
      }
    })();
    return () => ac.abort();
  }, [ticker, mint, wallet, readKey, signature]);

  const claim = useCallback(async () => {
    if (!lookup || lookup.kind !== "leaf" || !state) return;
    setClaiming(true);
    setTxError(null);
    try {
      const res = await claimAllocation({ mint, proof: lookup.proof, state });
      if (!alive.current) return;
      setSignature(res.signature);
    } catch (e) {
      if (!alive.current) return;
      setTxError(errorMessage(e));
    } finally {
      if (alive.current) setClaiming(false);
    }
  }, [mint, lookup, state]);

  if (!wallet) {
    return <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">Connect your wallet to check your ${ticker} claim.</p>;
  }
  // The founder never claims from its own vault (FounderCannotClaim; its
  // share returns with the rest at sweep). Decided from the live Allocation
  // when the panel has it and from the chain read when it does not, so a
  // failed live fetch cannot hand the founder a button the program refuses.
  // Decided at render, not in the effect above: `founder` arrives after the
  // lookup starts, and restarting the lookup on it would cost every claimant
  // a round-trip to spare the one wallet that is not one.
  const isFounder = wallet === founder || (state != null && state.allocation.founder === wallet);
  if (isFounder) {
    return (
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        This is your campaign. The creator&apos;s share isn&apos;t claimable here — whatever goes
        unclaimed returns to your wallet when the campaign closes.
      </p>
    );
  }
  if (readError) {
    return (
      <p role="alert" className="mt-1.5 text-[10.5px] leading-snug text-red-400">
        {readError}{" "}
        <button type="button" onClick={() => setReadKey((k) => k + 1)} className="font-bold text-white hover:text-green-300">
          Retry
        </button>
      </p>
    );
  }
  if (lookup === undefined || (lookup.kind === "leaf" && state === undefined)) {
    return (
      <p className="mt-1.5 inline-flex items-center gap-1.5 text-[10.5px] text-ink-500">
        <Loader2 size={10} className="animate-spin" /> Checking your ${ticker} claim…
      </p>
    );
  }
  // Each 404 the route distinguishes gets its own sentence: "no snapshot
  // exists yet" told as "you weren't in it" is the one thing the route
  // itself refuses to say.
  if (lookup.kind === "no_snapshot") {
    return (
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        No snapshot has been built for ${ticker} yet — the nightly poll builds the first one, from 7 PM ET.
      </p>
    );
  }
  if (lookup.kind === "not_found") {
    return (
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        ${ticker} isn&apos;t registered as a campaign.
      </p>
    );
  }
  if (lookup.kind === "not_in_snapshot") {
    return (
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        This wallet isn&apos;t in the latest ${ticker} snapshot.
      </p>
    );
  }
  if (state === null) {
    // readClaimState answers null both for "no Allocation PDA" and for "no
    // program id configured in this bundle". Name each: on an unconfigured
    // client "no allocation" would be a claim about the chain nobody read.
    return (
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        {isMarketingProgramConfigured()
          ? `No allocation was found on chain for $${ticker}.`
          : `Claims for $${ticker} aren't available on this deployment yet — the marketing program isn't configured.`}
      </p>
    );
  }
  if (signature) {
    return (
      <p className="mt-1.5 text-[10.5px] leading-snug text-green-300">
        Claimed.{" "}
        <a
          href={`https://solscan.io/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
          target="_blank"
          rel="noreferrer"
          className="font-mono underline decoration-green-400/40 hover:text-white"
        >
          {shortSig(signature)}
        </a>
      </p>
    );
  }
  // No vesting in v2: the button pays the whole entitlement at once, so the
  // figure on it is the figure the chain moves.
  const ok = estimate?.gate === "OK";
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => void claim()}
        disabled={!ok || claiming}
        title={ok ? `Claim your full $${ticker} share` : estimate ? describeClaimGate(estimate.gate) : undefined}
        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-green-500 text-[12px] font-bold text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
      >
        {claiming && <Loader2 size={12} className="animate-spin" />}
        {ok && estimate && state
          ? `Claim ${formatBaseUnits(estimate.payout, state.decimals)} $${ticker}`
          : `Claim $${ticker}`}
      </button>
      {estimate && !ok && (
        <p className="mt-1 text-[10.5px] leading-snug text-ink-500">{describeClaimGate(estimate.gate)}</p>
      )}
      {txError && (
        <p role="alert" className="mt-1 text-[10.5px] leading-snug text-red-400">
          {txError}
        </p>
      )}
    </div>
  );
}
