"use client";

// EngagementLeaderboardPanel — the communities hub's engagement board.
//
// ONE panel, TWO boards: X engagement (scores from the daily poll, per ticker
// or across all campaigns) and Sigma engagement (the diamond-points ledger
// the /leaderboard page ranks). Since 2026-11-24 it lives in the Docking
// Station only, as one of the DEX Creators tab's two dock views beside Top
// Communities (LeaderboardsDockPanel; founder: "toggle between them, don't
// stack them"). It fills the height it is given: the header and controls
// stay put, the board scrolls inside the panel, and the footer stays pinned
// at the bottom. Every control still wraps and nothing assumes a width.
//
// THE X ⇄ SIGMA SWITCH REPAINTS AT ONCE (the same pass: "the X engagement
// toggle isn't switching cleanly"). Each board read is kept per query, so a
// board, size, campaign or search already seen comes back immediately and
// refreshes quietly behind; only a query never seen shows loading rows. And
// the board no longer reloads when /api/me answers: who "you" are is matched
// at render time, so the first paint is not followed by a second round of
// loading rows.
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
// and whatever goes unclaimed BURNS at settle (fee-split pivot §6 O11 — both
// settle paths burn), so the panel says that in a sentence instead of letting
// the program say it in an error. There is no
// Fund affordance: in v2 the launchpad mints the allocation into the campaign
// vault at creation, so nothing is ever pulled from the founder.
//
// With a ticker selected the header carries "Participants n / threshold
// wallets" and a thin meter, live from the leaderboard route — the number a
// founder watches climb, and the one that decides whether claims open or the
// allocation burns. The meter's LABEL, though, never comes from that
// count: claims open only when publish_snapshot sets `threshold_met` on
// chain, so the label reads the campaigns route's live Allocation
// (`thresholdMet`, `swept`, `claimEnd`) and says "met" only when the chain
// does. Under it, the founder's Settle control: `settle_marketing` is
// permissionless on chain and BURNS the remainder (O11). The poll's settle
// keeper sends it (docs/pre-launch-marketing-2026-10-17.md §3.5); this button
// is the founder's manual fallback. 2026-10-17: it used to promise the
// remainder went back to the founder's wallet — the retired sigma_marketing
// sweep's copy, false since the pivot: `settle_marketing` burns and transfers
// nothing.
//
// HASHTAG-AWARE (2026-10-17, docs/pre-launch-marketing-2026-10-17.md §3.5):
// a pre-launch campaign is keyed by its hashtag, so the select names it
// "#tag" and the board, the meter and the detail read are asked with
// `?hashtag=`; a legacy ticker row (no hashtag) is still "$TICKER" and asked
// with `?ticker=`. The ticker stays the select's value — every campaign row
// has one, unique — and the claim path still finds the proof by it.
//
// FOUNDER-CURATED HAS A CLAIM HERE TOO (review fix, 2026-10-17). A curated
// campaign has no board — its wallets get fixed slices — so the footer's
// claim, which sat behind a scored X row, was unreachable for every curated
// recipient, and every slice burned at claim_end + the grace. With a curated
// campaign selected the footer now asks /api/marketing/proof for the
// connected wallet whatever the X state, and shows the claim when it has a
// leaf. ClaimAffordance is exported for the other two surfaces that offer a
// claim: the token's community page (/c/[mint], curated) and the Pre-launch
// board (GrindLeaderboard, Open / Whitelist), both leaf-only.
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
import { SlideOnPhone } from "@/components/ui/SlideOnPhone";
import { formatPoints } from "@/lib/points";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { nextSevenPmEastern } from "@/lib/marketing/eastern";
import { isMarketingProgramConfigured } from "@/lib/marketing/pda";
import type { MarketingCampaignStatus } from "@/lib/marketing/types";
import { CLAIM_GRACE_SECS } from "@/lib/marketing/constants";
import {
  buildSettleInstruction,
  NOT_RECORDED_CLAIM_COPY,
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
import { useDockViewVisible } from "@/components/dock/DockViewVisibleContext";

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
 *  read live, 30 s cache) that the meter label and the Settle control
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
  /** The campaign's key for Open / Whitelist (2026-10-17); null for a
   *  founder-curated campaign or a legacy ticker row. Absent from an older
   *  server. */
  hashtag?: string | null;
  /** The founder's intent: "OPEN" | "WHITELIST" | "CURATED". */
  mode?: string;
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

/** How the panel names a campaign: its hashtag when it has one (its key),
 *  else its ticker. */
function campaignLabel(c: Pick<Campaign, "ticker" | "hashtag">): string {
  return c.hashtag ? `#${c.hashtag}` : `$${c.ticker}`;
}
interface XMe {
  connected: boolean;
  handle: string | null;
  wallet: string | null;
  /** False only when /api/x/me said the deployment has no X credentials;
   *  the "Connect X" CTA is then a sentence, not a link into a 503. */
  configured: boolean;
}

/** What every row renders, whichever board it came from. `key` is the
 *  row's user id on both boards, which is how the viewer's own row is found
 *  (at render time — see the board effect). */
interface BoardRow {
  key: string;
  rank: number | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** The sub-line: @xHandle on the X board, @username on the Sigma board. */
  handle: string;
  points: number;
}

/** One board read, as the state it sets. A field is present only when that
 *  read sets it (a Sigma search keeps the last known total and viewer row),
 *  so replaying a kept read sets exactly what the original did. */
interface BoardRead {
  rows: BoardRow[];
  total?: number;
  xMe?: XLeaderboardResponse["me"];
  participation?: Participation | null;
  sigmaMe?: SigmaViewer | null;
}

/** How long a kept read is shown without asking the route again. */
const BOARD_READ_FRESH_MS = 30_000;
/** Kept reads per panel (one per board × size × campaign × search). */
const BOARD_READS_KEPT = 40;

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
  // Whether this board is on screen (DockViewVisibleContext). The Creators
  // tab keeps the panel MOUNTED while the dock is retracted, while the other
  // dock view is selected and while a ticket covers it, so mounting is no
  // longer "being seen": the reads below refresh when this turns true.
  const visible = useDockViewVisible();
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
  // The selected campaign's hashtag (its key since 2026-10-17), once the list
  // has it; null for a legacy ticker row or before the list loads — the
  // ticker alone still addresses the campaign on every route.
  const selectedHashtag = useMemo(
    () => (ticker && campaigns ? campaigns.find((c) => c.ticker === ticker)?.hashtag ?? null : null),
    [ticker, campaigns]
  );
  // The selected campaign's live Allocation; null = no ticker, no Solana
  // allocation, or the read failed. The meter and the Settle control treat
  // null as "unknown" and never print "met" or offer a settle from it.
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
  // Recomputed each time the board comes into sight, so a panel mounted
  // hours earlier never names a refresh time that has already passed.
  useEffect(() => {
    if (!visible) return;
    const next = nextSevenPmEastern(new Date());
    setNextRefresh(
      next.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
    );
  }, [visible]);

  // ?x=<result> from the OAuth callback. Read from window, and rewritten with
  // history.replaceState rather than router.replace: the page is
  // force-dynamic, so a router navigation would re-run the whole page on the
  // server for a URL cleanup (CommunitiesView.tsx uses the same native call for
  // the same reason). Without the rewrite a reload would replay the notice.
  //
  // ⚠️ replaceState(NULL, …), NOT replaceState(window.history.state, …) — the
  // hub's own URL mirror explains it: Next 15.5 treats a call that hands it
  // its own history state (the `__NA` marker) as its own write, updates the
  // address bar and SKIPS the router, so useSearchParams kept `x` long after
  // the address bar dropped it. With null, Next syncs the router too. This
  // runs once, at mount on the OAuth return's full load, with no navigation
  // pending.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("x");
    if (!code) return;
    const n = noticeFor(code, null, params.get("x_reason"));
    if (n) setXNotice(n);
    params.delete("x");
    params.delete("x_reason");
    const qs = params.toString();
    window.history.replaceState(
      null,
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
  //
  // Keyed on the CAMPAIGN, not on the board: only the X board shows it, but
  // re-reading it on every X ⇄ Sigma switch blanked the meter's label to
  // "unknown" each time the viewer came back to X. The ticker survives a
  // trip to Sigma, so the read does too. It is re-read, quietly (the label
  // stays up meanwhile), each time the board comes back into sight, and not
  // while nobody can see it; only a different campaign blanks it.
  const liveCampaign = useRef("");
  useEffect(() => {
    const campaign = ticker ? `${ticker}|${selectedHashtag ?? ""}` : "";
    if (campaign !== liveCampaign.current) {
      liveCampaign.current = campaign;
      setLive(null);
    }
    if (!ticker || !visible) return;
    const ac = new AbortController();
    const [qk, qv] = selectedHashtag ? ["hashtag", selectedHashtag] : ["ticker", ticker];
    fetch(`/api/marketing/campaigns?${qk}=${encodeURIComponent(qv)}`, {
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
  }, [ticker, selectedHashtag, liveKey, reloadKey, visible]);

  // The board itself.
  //
  // KEPT READS. Every read is kept under its query (board, size, campaign,
  // search), and a query already seen repaints from the kept read at once —
  // no loading rows — then asks the route again behind it if the read is
  // more than BOARD_READ_FRESH_MS old and the board is in sight. Coming back
  // into sight (the dock opening, the view selected, a ticket closing) runs
  // the same check, so a board read while hidden is never shown as current
  // once it is stale. That is what makes the X ⇄ Sigma
  // switch clean: it used to drop every row for loading placeholders on each
  // click, however many times the same two boards had been shown. A quiet
  // refresh that fails keeps the rows on screen rather than replace them
  // with an error. Retry (reloadKey) always reads afresh.
  //
  // NO `viewer` DEPENDENCY. The routes identify the caller from the session
  // themselves (`me` on both boards), and the "You" row is matched at render
  // time (viewerId below), so /api/me answering no longer reloads the board.
  const boardReads = useRef(new Map<string, { read: BoardRead; at: number }>());
  const lastReloadKey = useRef(reloadKey);
  useEffect(() => {
    const ac = new AbortController();
    // The query names ONLY what the route answers to, so a choice that does
    // not change a board does not miss its kept read: the Sigma board takes
    // no campaign, and a Sigma search takes no size.
    const query =
      board === "x"
        ? ["x", limit, ticker, selectedHashtag ?? "", dq].join("|")
        : dq
          ? ["sigma-search", dq].join("|")
          : ["sigma", limit].join("|");
    const retry = lastReloadKey.current !== reloadKey;
    lastReloadKey.current = reloadKey;
    const kept = retry ? undefined : boardReads.current.get(query);

    const apply = (read: BoardRead) => {
      setRows(read.rows);
      if (read.total !== undefined) setTotal(read.total);
      if (read.xMe !== undefined) setXMe(read.xMe);
      if (read.participation !== undefined) setParticipation(read.participation);
      if (read.sigmaMe !== undefined) setSigmaMe(read.sigmaMe);
    };

    if (kept) {
      apply(kept.read);
      setError(null);
      setLoading(false);
      // Out of sight, or read moments ago: what is on screen stands. The
      // board re-runs this when it comes back into sight (`visible`), and a
      // stale read is then refreshed quietly behind the rows.
      if (!visible || Date.now() - kept.at < BOARD_READ_FRESH_MS) return;
    } else {
      // Never read: read now, seen or not, so the board is ready the first
      // time the dock opens.
      setLoading(true);
      setError(null);
      // A campaign not read yet must not wear the last one's live pair: with
      // it cleared, the meter shows the campaign list's own pair (its
      // designed stand-in) until this read lands.
      if (board === "x") setParticipation(null);
    }

    async function loadX(): Promise<BoardRead> {
      const params = new URLSearchParams({ limit: String(limit) });
      if (ticker) {
        if (selectedHashtag) params.set("hashtag", selectedHashtag);
        else params.set("ticker", ticker);
      }
      if (dq) params.set("q", dq);
      const r = await fetch(`/api/marketing/leaderboard?${params.toString()}`, {
        cache: "no-store",
        signal: ac.signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as Partial<XLeaderboardResponse>;
      const list = Array.isArray(d.rows) ? d.rows : [];
      return {
        rows: list.map((r) => ({
          key: r.userId,
          rank: r.rank,
          username: r.username,
          displayName: r.displayName ?? (r.xHandle ? `@${r.xHandle}` : `@${r.username}`),
          avatarUrl: r.avatarUrl,
          handle: r.xHandle ?? r.username,
          points: r.points,
        })),
        total: typeof d.total === "number" ? d.total : list.length,
        xMe: d.me ?? null,
        // Only a ticker'd board carries the pair; an aggregate board has no
        // single threshold, so the meter has nothing to show and says nothing.
        participation:
          ticker && typeof d.participants === "number" && typeof d.threshold === "number"
            ? { participants: d.participants, threshold: d.threshold }
            : null,
      };
    }

    async function loadSigma(): Promise<BoardRead> {
      if (dq) {
        const r = await fetch(`/api/points/search?q=${encodeURIComponent(dq)}`, {
          cache: "no-store",
          signal: ac.signal,
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as { results?: (SigmaRow & { rank: number | null })[] };
        const list = Array.isArray(d.results) ? d.results : [];
        // Search answers with candidates, not a total — keep the last known
        // board size rather than print the candidate count as the field.
        return {
          rows: list.map((r) => ({
            key: r.id,
            rank: r.rank,
            username: r.username,
            displayName: r.displayName ?? `@${r.username}`,
            avatarUrl: r.avatarUrl,
            handle: r.username,
            points: r.points,
          })),
        };
      }
      const r = await fetch(`/api/points/leaderboard?limit=${limit}`, {
        cache: "no-store",
        signal: ac.signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { top?: SigmaRow[]; totalUsers?: number; me?: SigmaViewer | null };
      const list = Array.isArray(d.top) ? d.top : [];
      return {
        rows: list.map((r, i) => ({
          key: r.id,
          rank: i + 1,
          username: r.username,
          displayName: r.displayName ?? `@${r.username}`,
          avatarUrl: r.avatarUrl,
          handle: r.username,
          points: r.points,
        })),
        total: typeof d.totalUsers === "number" ? d.totalUsers : list.length,
        sigmaMe: d.me ?? null,
      };
    }

    (board === "x" ? loadX() : loadSigma())
      .then((read) => {
        if (ac.signal.aborted) return;
        const reads = boardReads.current;
        reads.delete(query);
        reads.set(query, { read, at: Date.now() });
        // Oldest first (Map keeps insertion order): drop past the cap.
        while (reads.size > BOARD_READS_KEPT) {
          const oldest = reads.keys().next().value;
          if (oldest === undefined) break;
          reads.delete(oldest);
        }
        apply(read);
        setError(null);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        console.error("[EngagementLeaderboardPanel] load failed:", e);
        // A quiet refresh keeps the kept rows; a first read has none.
        if (kept) return;
        setRows([]);
        setError(LOAD_ERROR);
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [board, limit, ticker, selectedHashtag, dq, reloadKey, visible]);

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

  // The viewer's own row, matched at render time (see the board effect).
  const viewerId = viewer?.id ?? null;
  const viewerInList = viewerId !== null && rows.some((r) => r.key === viewerId);

  /* ── Render ──────────────────────────────────────────────────────── */
  return (
    // FILLS THE HEIGHT IT IS GIVEN (the dock view): a flex column whose board
    // is the one flexible, scrolling part. Given no height, it lays out at its
    // natural height exactly as before.
    <section
      aria-label="Engagement leaderboard"
      className={cn(
        "flex h-full min-h-0 flex-col rounded-2xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]",
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-white/[0.06] px-2.5 pb-2 pt-1.5">
        <span className="text-[13px] font-extrabold tracking-tight text-white">
          Engagement leaderboard
        </span>
        {/* Extends RIGHT, into the panel, and FITS it: the ⓘ sits ~185px into
            a 494px dock view and the dock shell clips whatever leaves it, so
            the bubble runs 296px wide (ending ~15px inside the panel) and is
            capped to the screen's height, scrolling past that, rather than
            losing its last lines off the shell's bottom on a laptop. Hanging
            left (the old 320px rail's setting) would cross the dock's left
            edge. */}
        <ScoringInfoBubble align="right" fit />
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
            <option value="">All campaigns</option>
            {(campaigns ?? []).map((c) => (
              <option key={c.ticker} value={c.ticker}>
                {campaignLabel(c)}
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
          Couldn&apos;t load campaigns.{" "}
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

      {/* The founder's Settle control — mounted here, not in the footer,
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

      {/* Board — the panel's one flexible part: it takes the height the
          header, controls and footer leave, and scrolls inside it. */}
      <div className="mx-1 mb-1 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-ink-700/70 bg-ink-900/40 p-1.5">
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
                  ? selectedCampaign?.mode === "CURATED"
                    ? `${campaignLabel(selectedCampaign)} is founder-curated — its wallets get fixed slices, so there is no board. A wallet with a slice claims it below.`
                    : `No scored posts for ${selectedCampaign ? campaignLabel(selectedCampaign) : `$${ticker}`} yet.`
                  : "No scored posts yet. Connect X and post with a registered hashtag — scores land daily from 7 PM ET."}
          </p>
        ) : (
          <ol className="space-y-1.5">
            {rows.map((r, i) => (
              <BoardRowItem key={r.key} row={r} index={i} isViewer={viewerId !== null && r.key === viewerId} />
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

function BoardRowItem({ row, index, isViewer }: { row: BoardRow; index: number; isViewer: boolean }) {
  const medal = row.rank !== null && row.rank >= 1 && row.rank <= 3 ? MEDAL_TONES[row.rank - 1] : null;
  return (
    <li>
      <Link
        href={`/profile/${row.username}`}
        className={cn(
          "flex items-center gap-2.5 rounded-xl border py-2 pl-2 pr-3 transition-colors",
          isViewer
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
            {isViewer && <YouChip />}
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
  // Settled = the remainder BURNED (O11). With the threshold never met that
  // is the whole extra mint, so supply is back to the billion; with it met,
  // what was claimed stays claimed and only the rest burned — "back to one
  // billion" would then be false.
  const label =
    swept === true
      ? thresholdMet === true
        ? "Closed — the unclaimed remainder burned"
        : "Closed — burned; supply is back to one billion"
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
  // FOUNDER-CURATED: no board, no X row — the claim is the wallet's alone.
  // Decided before every identity branch below: a curated slice is paid to a
  // wallet, never to an X account, so neither the sign-in nor the X state can
  // stand between a recipient and its claim (review fix, 2026-10-17).
  if (board === "x" && campaign?.mode === "CURATED" && campaign.chain === "solana" && campaign.mint) {
    return (
      <div className="mx-1 mb-1 mt-1 rounded-xl border border-ink-700/70 bg-ink-900/40 px-2.5 py-2">
        <ClaimAffordance
          ticker={campaign.ticker}
          label={campaignLabel(campaign)}
          curated
          mint={campaign.mint}
          founder={founder}
        />
      </div>
    );
  }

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
          <ClaimAffordance
            ticker={campaign.ticker}
            label={campaignLabel(campaign)}
            curated={campaign.mode === "CURATED"}
            mint={campaign.mint}
            founder={founder}
          />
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

/* ── Settle (burn) ───────────────────────────────────────────────────── */

/** The founder's "Burn unclaimed $TICKER" control, under the meter.
 *  `settle_marketing` is permissionless on chain and BURNS whatever is left
 *  in the vault — both settle paths burn (fee-split pivot §6 O11); nothing
 *  goes to the founder or anyone else. The poll's settle keeper sends it
 *  (docs/pre-launch-marketing-2026-10-17.md §3.5); this is the founder's
 *  manual fallback, so it is still shown only to `allocation.founder`. The
 *  gate is the program's (`settle_allowed`): not yet settled, and either the
 *  window closed unmet or the grace has run out. Before it opens nothing
 *  renders; once settled, a static line for everyone.
 *
 *  2026-10-17: the button and its done-line used to promise the remainder went
 *  back to the founder's wallet — the retired sweep's copy, false under O11
 *  (described, not quoted, so a copy gate scanning for the old phrasing never
 *  trips on this note). */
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
      const ix = await buildSettleInstruction({ connection, mint: mintKey, tokenProgram });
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
        {live.thresholdMet
          ? "The unclaimed remainder was burned."
          : "The allocation was burned — supply is back to one billion."}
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
        Burn unclaimed ${ticker}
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

/** The claim control: the viewer's leaf from /api/marketing/proof, priced on
 *  chain, one button. Exported (review fix, 2026-10-17) so every surface that
 *  pays a pre-launch allocation offers the same control: this panel's footer,
 *  the token's community page (founder-curated) and the Pre-launch board. */
export function ClaimAffordance({
  ticker,
  label,
  curated,
  mint,
  founder,
  leafOnly = false,
  frame,
  notRecordedFrame,
}: {
  /** The token's ticker — what a claim pays out, and the proof's lookup key. */
  ticker: string;
  /** How the campaign is named ("#tag", or "$TICKER" for a legacy row). */
  label: string;
  /** Founder-curated: the founder publishes the slices, not the poll. */
  curated: boolean;
  mint: string;
  /** The live Allocation's founder, or null when the caller has no live read
   *  (the control then asks the chain). */
  founder: string | null;
  /** Render NOTHING unless the connected wallet has a leaf in the published
   *  snapshot (or has just claimed): the surfaces every visitor sees — the
   *  community page, the board — offer the claim to its recipients and stay
   *  silent for everyone else. This panel, where the viewer picked the
   *  campaign, explains every other state instead. */
  leafOnly?: boolean;
  /** Wraps whatever this renders (leafOnly surfaces bring their own chrome,
   *  which must not show around nothing). */
  frame?: (children: React.ReactNode) => React.ReactNode;
  /** A leafOnly surface's chrome for the one notice it shows WITHOUT a leaf:
   *  the founder's slices are on chain but Sigma has not recorded them yet
   *  (`not_recorded`), so nobody can tell yet whether this wallet holds one.
   *  `frame` is not used for it — a leafOnly frame speaks to a recipient
   *  ("You have a slice …"), which this viewer may not be. Without this prop a
   *  leafOnly surface stays silent in that state, as before. */
  notRecordedFrame?: (children: React.ReactNode) => React.ReactNode;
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

  const out = (node: React.ReactNode) => (frame ? frame(node) : node);
  // leafOnly: everything short of a leaf (or a claim just made) is silence —
  // the recipient sees the control, nobody else sees a sentence about it.
  // ONE EXCEPTION (integration, 2026-10-17): `not_recorded` — the slices are
  // published on chain and Sigma records them by the next nightly run, so a
  // recipient must not read silence as "nothing for you". It speaks only
  // where the surface gave it a frame of its own (notRecordedFrame).
  const hasLeaf = lookup?.kind === "leaf";
  const notRecorded = lookup?.kind === "not_recorded";
  if (leafOnly && !signature && (!wallet || state === null || (!hasLeaf && !(notRecorded && notRecordedFrame)))) {
    return null;
  }

  if (!wallet) {
    return out(<p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">Connect your wallet to check your ${ticker} claim.</p>);
  }
  // The founder never claims from its own vault (FounderCannotClaim; what
  // goes unclaimed burns at settle, O11). Decided from the live Allocation
  // when the panel has it and from the chain read when it does not, so a
  // failed live fetch cannot hand the founder a button the program refuses.
  // Decided at render, not in the effect above: `founder` arrives after the
  // lookup starts, and restarting the lookup on it would cost every claimant
  // a round-trip to spare the one wallet that is not one.
  const isFounder = wallet === founder || (state != null && state.allocation.founder === wallet);
  if (isFounder) {
    // A founder has no leaf (the snapshot never carries the founder set), so
    // a leafOnly surface reaches this only through `not_recorded` — and the
    // founder holds no slice to wait for, so it stays silent there.
    if (leafOnly) return null;
    return out(
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        This is your campaign. The creator&apos;s wallet can&apos;t claim from it — whatever goes
        unclaimed burns when the campaign closes.
      </p>
    );
  }
  if (readError) {
    return out(
      <p role="alert" className="mt-1.5 text-[10.5px] leading-snug text-red-400">
        {readError}{" "}
        <button type="button" onClick={() => setReadKey((k) => k + 1)} className="font-bold text-white hover:text-green-300">
          Retry
        </button>
      </p>
    );
  }
  if (lookup === undefined || (lookup.kind === "leaf" && state === undefined)) {
    return out(
      <p className="mt-1.5 inline-flex items-center gap-1.5 text-[10.5px] text-ink-500">
        <Loader2 size={10} className="animate-spin" /> Checking your ${ticker} claim…
      </p>
    );
  }
  // Each 404 the route distinguishes gets its own sentence: "no snapshot
  // exists yet" told as "you weren't in it" is the one thing the route
  // itself refuses to say.
  if (lookup.kind === "no_snapshot") {
    return out(
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        {curated
          ? `The founder hasn't published the ${label} slices yet — nothing can be claimed until they do.`
          : `No snapshot has been built for ${label} yet — the nightly poll builds the first one, from 7 PM ET.`}
      </p>
    );
  }
  // Founder-curated, published, not yet recorded: the proof exists on chain
  // but Sigma cannot serve it until the poll records the slices. Not "you
  // weren't in it" — nobody can say that yet.
  if (lookup.kind === "not_recorded") {
    const node = <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">{NOT_RECORDED_CLAIM_COPY}</p>;
    return leafOnly ? (notRecordedFrame ?? out)(node) : out(node);
  }
  if (lookup.kind === "not_found") {
    return out(
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        {label} isn&apos;t registered as a campaign.
      </p>
    );
  }
  if (lookup.kind === "not_in_snapshot") {
    return out(
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        This wallet isn&apos;t in the latest {label} snapshot.
      </p>
    );
  }
  if (state === null) {
    // readClaimState answers null both for "no Allocation PDA" and for "no
    // program id configured in this bundle". Name each: on an unconfigured
    // client "no allocation" would be a claim about the chain nobody read.
    return out(
      <p className="mt-1.5 text-[10.5px] leading-snug text-ink-500">
        {isMarketingProgramConfigured()
          ? `No allocation was found on chain for $${ticker}.`
          : `Claims for $${ticker} aren't available on this deployment yet — the launchpad program isn't configured.`}
      </p>
    );
  }
  if (signature) {
    return out(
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
  return out(
    <div className="mt-1.5">
      <SlideOnPhone
        className="[--slide-end:10px] [--slide-words:15px]"
        when={ok}
        label={claiming ? "Claiming…" : `Slide to claim ${estimate && state ? formatBaseUnits(estimate.payout, state.decimals) : ""}`}
        ready
        busy={claiming}
        onConfirm={() => void claim()}
      >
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
      </SlideOnPhone>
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
