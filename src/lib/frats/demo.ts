// Frats — the third Communities surface (founder 2026-08-18): a regular
// group chat, NO token required and NO badge gate. A Frat can later
// "link" a token from inside its chat (the graduation precursor — a
// linked Frat is one launch away from becoming a Syndicate).
//
// Same demo-layer discipline as lib/syndicates/demo.ts: the cohort below
// only surfaces for a viewer whose demo switch is on (the builders take a
// required `demo`); switch-off renders an honest empty board. Every person
// is an existing mock-content identity — no new people are invented here.

import { PERSONAS, EXTRA_AUDIENCE } from "@/lib/mock-content";
import { DEMO_MODE } from "@/lib/demoMode";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { demoExtrasFor, type ArtMotif } from "@/lib/communities/demo";
import { demoMintForTicker } from "@/lib/launchpad/demoLaunches";
import {
  isSyndicateEligible,
  type SyndicateVM,
} from "@/lib/syndicates/demo";

export interface FratMemberVM {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** The frat's founder (admin of the room). */
  founder?: boolean;
  /** The registered account behind this row, when the server resolved one.
   *  Absent on demo/local frats. Identity checks compare THIS, never `handle`:
   *  a roster handle is frozen at write time and drifts when someone renames. */
  userId?: string | null;
  /** That account's name today, and what it wears beside it (server frats). */
  username?: string | null;
  badges?: UserBadge[];
}

export interface FratVM {
  id: string;
  name: string;
  tagline: string;
  /** The frat's uploaded graphic; null → seeded procedural art. */
  imageUrl?: string | null;
  /** Seed string for the CommunityArt painters (never rendered as text). */
  artSeed: string;
  motif: ArtMotif;
  hue: number;
  members: FratMemberVM[];
  ageDays: number;
  /** Created in THIS browser via the Create flow (localStorage). */
  isLocal?: boolean;
  /** Token linked from the frat chat (+ → Link a Token). Persisted
   *  per-frat in lib/frats/store.ts so demo frats can link too. */
  linkedMint?: string | null;
  /** Founder currently hosting a live space (demo seed — real streamIds
   *  thread through the same field the community rooms use). */
  isLive?: boolean;
  /** Unified-category board rank inputs (founder 2026-08-18: ALL frats
   *  appear on the leaderboard and accumulate P&L). Absent → $0/NEW. */
  pnl7dUsd?: number;
  pnl7dPct?: number;
  /** Founder 2026-08-23: the frat sits behind the founder's subscriber
   *  paywall — joining (and reading the chat) requires subscribing to the
   *  founder first. Absent/false → a plain join wall. */
  subscriberGated?: boolean;
  /** Wide profile banner (server frats; 3:1 recommended). */
  bannerUrl?: string | null;
  /** Founder opted into the P&L/payouts pipeline (server frats). */
  payoutsEnabled?: boolean;
  /** The founder's @handle (server frats — admin = viewer matches). */
  creatorHandle?: string;
  /** Frat.creatorId — the owner by id, as every server-side admin check uses.
   *  Absent on demo/local frats, which fall back to creatorHandle. */
  creatorId?: string;
}

// Three people at least, the founder one of them (founder 2026-12-30: "at
// least 3 members, including the founder"); the cap is generous — frats are
// social, not competitive rosters.
export const FRAT_MIN_MEMBERS = 3;
export const FRAT_MAX_MEMBERS = 32;

/* ── The pickable-people pool ───────────────────────────────────────────
 * Unlike Syndicates there is NO eligibility gate — any canonical cast
 * member can join a frat. Same honesty rule: the pool only surfaces
 * under demo/dev; flag-off create shows an honestly-empty picker until a
 * real user-search API exists. */
export interface FratPickVM {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** Shown in the picker; drives the verified counter (payout rule). */
  badges: UserBadge[];
}

export const FRAT_POOL: FratPickVM[] = [
  ...PERSONAS.map((p) => ({
    handle: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    badges: p.badges,
  })),
  ...EXTRA_AUDIENCE.map((a) => ({
    handle: a.username,
    displayName: a.displayName,
    avatarUrl: a.avatarUrl,
    badges: a.badges,
  })),
];

/* ── Verified-member rules (founder 2026-08-18, unified category) ──────
 * Every frat boards + accumulates P&L; PAYOUTS unlock at 3 members who
 * hold the Verified Matrix Badge or higher — the SAME predicate the
 * Syndicates era used (isSyndicateEligible), so the tier never drifts.
 * The real payout pipeline must re-derive this server-side. */
export const PAYOUT_MIN_VERIFIED = 3;

const badgesByHandle = new Map(FRAT_POOL.map((u) => [u.handle, u.badges]));

/** The mock cast's attestation, as the PAYOUT rule reads it. SERVER AUTHORITY:
 *  /api/frats and /api/frats/[id]/members count it toward the 3-verified
 *  payout unlock, so it never reads a viewer's switch. Client surfaces use
 *  isVerifiedHandleShown below. */
export function isVerifiedHandle(handle: string): boolean {
  // ONLY a plain local `next dev` (no beta flag) lets the mock cast attest.
  // It used to attest on every DEMO_MODE build too — and beta PRODUCTION
  // runs with that flag, so any real user (switch off) could POST three
  // persona handles that have no account and get a real frat displaying
  // "payouts unlocked" with no verified teammate. A payout is money; on any
  // deployed build only bound, badge-verified seats count.
  if (!(!DEMO_MODE && process.env.NODE_ENV === "development")) return false;
  return castIsVerified(handle);
}

/** DISPLAY ONLY — the green "Verified" pill and the payout meter. Follows the
 *  viewer's demo switch (plain `next dev` without the flag keeps its local
 *  cast), so a switch-off viewer never sees the mock cast attest. Never feeds
 *  a payout decision: that is isVerifiedHandle, on the server. */
export function isVerifiedHandleShown(handle: string, demo: boolean): boolean {
  if (!(demo || (!DEMO_MODE && process.env.NODE_ENV === "development"))) return false;
  return castIsVerified(handle);
}

function castIsVerified(handle: string): boolean {
  if (handle === "you") return true;
  const b = badgesByHandle.get(handle);
  return b ? isSyndicateEligible(b) : false;
}

/** The roster's verified count for DISPLAY (see isVerifiedHandleShown). */
export function verifiedMemberCount(members: FratMemberVM[], demo: boolean): number {
  return members.filter((m) => isVerifiedHandleShown(m.handle, demo)).length;
}

/* ── Unified-category adapters ──────────────────────────────────────────
 * The board keeps the LOCKED Syndicates design (its type included); the
 * rooms are FratRoom. These map between the two shapes losslessly. */
export function fratFromSyndicate(s: SyndicateVM): FratVM {
  return {
    id: s.id,
    name: s.name,
    tagline: s.tagline,
    imageUrl: s.imageUrl ?? null,
    artSeed: s.artSeed,
    motif: s.motif,
    hue: s.hue,
    members: s.members.map((m) => ({
      handle: m.handle,
      displayName: m.displayName,
      avatarUrl: m.avatarUrl,
      ...(m.founder ? { founder: true } : {}),
    })),
    ageDays: s.ageDays,
    ...(s.isLocal ? { isLocal: true } : {}),
    pnl7dUsd: s.pnl7dUsd,
    pnl7dPct: s.pnl7dPct,
  };
}

/** A board row that also says whether its P&L was ever measured. Server
 *  frats (GET /api/frats) carry no P&L (there is no P&L pipeline yet), so
 *  their 0 below is a placeholder, not a reading: `pnlUntracked` marks it
 *  and the board renders "— PNL" and never ranks or crowns on it. */
export type FratBoardRowVM = SyndicateVM & { pnlUntracked?: true };

export function boardRowFromFrat(f: FratVM): FratBoardRowVM {
  return {
    id: f.id,
    name: f.name,
    tagline: f.tagline,
    imageUrl: f.imageUrl ?? null,
    artSeed: f.artSeed,
    motif: f.motif,
    hue: f.hue,
    pnl7dUsd: f.pnl7dUsd ?? 0,
    pnl7dPct: f.pnl7dPct ?? 0,
    ...(f.pnl7dUsd == null ? { pnlUntracked: true as const } : {}),
    members: f.members.map((m) => ({
      handle: m.handle,
      displayName: m.displayName,
      avatarUrl: m.avatarUrl,
      ...(m.founder ? { founder: true } : {}),
      payoutWallet: null,
    })),
    ageDays: f.ageDays,
    ...(f.isLocal ? { isLocal: true } : {}),
  };
}

const poolByHandle = new Map(FRAT_POOL.map((u) => [u.handle, u]));

/** Build a member list from pool handles; the first handle founds. */
function crew(...handles: string[]): FratMemberVM[] {
  return handles.map((h, i) => {
    const u = poolByHandle.get(h);
    // Fallback through the shared mock-content identities (a founder like a
    // market author may not sit in the verified pool) — never invented.
    const persona =
      PERSONAS.find((x) => x.username === h) ??
      EXTRA_AUDIENCE.find((x) => x.username === h);
    return {
      handle: h,
      displayName: u?.displayName ?? persona?.displayName ?? h,
      avatarUrl: u?.avatarUrl ?? persona?.avatarUrl ?? null,
      ...(i === 0 ? { founder: true } : {}),
    };
  });
}

function frat(
  id: string,
  name: string,
  tagline: string,
  members: FratMemberVM[],
  ageDays: number,
  extra?: Partial<FratVM>
): FratVM {
  const seed = name.toUpperCase();
  const art = demoExtrasFor(seed);
  return {
    id,
    name,
    tagline,
    imageUrl: null,
    artSeed: seed,
    motif: art.motif,
    hue: art.hue,
    members,
    ageDays,
    ...extra,
  };
}

/* ── Demo cohort ─────────────────────────────────────────────────────────
 * Six frats across the arc the surface is FOR: fresh group chats, an
 * established circle, one already token-linked (the graduation story),
 * and one with its founder live right now. */
const DEMO_FRATS: FratVM[] = [
  frat(
    "sq-nightshift",
    "Night Shift",
    "charts after midnight, sleep is exit liquidity",
    crew("kirawave", "satsdealer", "chartsurgeon", "perpqueen", "fundingphil"),
    4,
    { isLive: true, pnl7dUsd: 84_312.44, pnl7dPct: 3.1 }
  ),
  frat(
    "sq-galleyclub",
    "Galley Club",
    "the group chat that cooks together",
    crew("junodelta", "ariascout", "tobimakes", "sorashapes"),
    11,
    // Already linked a token — the pre-graduation story beat.
    {
      linkedMint: demoMintForTicker("CHILLGUY"),
      pnl7dUsd: 212_940.18,
      pnl7dPct: 5.4,
    }
  ),
  frat(
    "sq-sundaycandles",
    "Sunday Candles",
    "low-cap church, weekly confession thread",
    crew("candlemath", "wickhunterx", "greeksgreta"),
    7,
    { pnl7dUsd: -12_408.77, pnl7dPct: -1.9 }
  ),
  frat(
    "sq-ghostfloor",
    "Ghost Floor",
    "we haunt the order book",
    crew("nikoreaper", "hexnext", "echofm", "zaramints", "orderflow_ori"),
    19,
    { pnl7dUsd: 41_205.33, pnl7dPct: 2.2 }
  ),
  frat(
    "sq-copiumden",
    "Copium Den",
    "support group with a trading problem",
    crew("nightcap", "jasperj", "remyhandles"),
    2,
    { pnl7dUsd: -3_150.12, pnl7dPct: -0.8 }
  ),
  frat(
    "sq-quietcompound",
    "Quiet Compound",
    "no hype, just entries",
    crew("basisbaron", "oakglyph", "daltonbuilds", "miradev"),
    31,
    { pnl7dUsd: 148_775.91, pnl7dPct: 4.6 }
  ),
  // ── Prediction-modal chat branching (founder 2026-08-23): ONE frat
  // founded by a demo MARKET AUTHOR behind the subscriber paywall, so the
  // gated wall is reviewable (@kirawave's Night Shift above already covers
  // the plain join wall; @tobimakes / @leofounder stay fratless → their
  // markets fall through to the plain comment section).
  frat(
    "sq-scoutscircle",
    "Scout's Circle",
    "ariascout's paid research floor",
    crew("ariascout", "jasperj", "remyhandles"),
    14,
    { subscriberGated: true, pnl7dUsd: 63_902.18, pnl7dPct: 2.9 }
  ),
];

/** The frat a creator FOUNDED, or null — the prediction modal's chat
 *  branching key (founder 2026-08-23: frat chat when one exists, the plain
 *  comment section otherwise). Demo cohort today; the real syndicates API
 *  resolves the same way once it lands. */
export function fratFoundedBy(handle: string, demo: boolean): FratVM | null {
  return (
    demoFrats(demo).find(
      (f) => f.members.find((m) => m.founder)?.handle === handle
    ) ?? null
  );
}

/** The demo cohort — only when the viewer's demo switch is on (same contract
 *  as demoSyndicates: nothing here can leak into a switch-off render). */
export function demoFrats(demo: boolean): FratVM[] {
  return demo ? DEMO_FRATS : [];
}

/** Fixture export for the dev-only benches (flag-off design review). */
export const PREVIEW_FRATS: FratVM[] = DEMO_FRATS;
