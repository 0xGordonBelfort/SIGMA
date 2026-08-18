// Frats — the third Communities surface (founder 2026-08-18): a regular
// group chat, NO token required and NO badge gate. A Frat can later
// "link" a token from inside its chat (the graduation precursor — a
// linked Frat is one launch away from becoming a Syndicate).
//
// Same demo-layer discipline as lib/syndicates/demo.ts: the cohort below
// only surfaces under NEXT_PUBLIC_DEMO_MODE=1 or `next dev`; flag-off
// production renders an honest empty board. Every person is an existing
// mock-content identity — no new people are invented here.

import { PERSONAS, EXTRA_AUDIENCE } from "@/lib/mock-content";
import { DEMO_MODE } from "@/lib/demoMode";
import { demoExtrasFor, type ArtMotif } from "@/lib/communities/demo";
import { demoMintForTicker } from "@/lib/launchpad/demoLaunches";

export interface FratMemberVM {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** The frat's founder (admin of the room). */
  founder?: boolean;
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
}

// A group chat needs you + at least one other; the cap is generous —
// frats are social, not competitive rosters.
export const FRAT_MIN_MEMBERS = 2;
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
}

export const FRAT_POOL: FratPickVM[] = [
  ...PERSONAS.map((p) => ({
    handle: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
  })),
  ...EXTRA_AUDIENCE.map((a) => ({
    handle: a.username,
    displayName: a.displayName,
    avatarUrl: a.avatarUrl,
  })),
];

const poolByHandle = new Map(FRAT_POOL.map((u) => [u.handle, u]));

/** Build a member list from pool handles; the first handle founds. */
function crew(...handles: string[]): FratMemberVM[] {
  return handles.map((h, i) => {
    const u = poolByHandle.get(h);
    return {
      handle: h,
      displayName: u?.displayName ?? h,
      avatarUrl: u?.avatarUrl ?? null,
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
    { isLive: true }
  ),
  frat(
    "sq-galleyclub",
    "Galley Club",
    "the group chat that cooks together",
    crew("junodelta", "ariascout", "tobimakes", "sorashapes"),
    11,
    // Already linked a token — the pre-graduation story beat.
    { linkedMint: demoMintForTicker("CHILLGUY") }
  ),
  frat(
    "sq-sundaycandles",
    "Sunday Candles",
    "low-cap church, weekly confession thread",
    crew("candlemath", "wickhunterx", "greeksgreta"),
    7
  ),
  frat(
    "sq-ghostfloor",
    "Ghost Floor",
    "we haunt the order book",
    crew("nikoreaper", "hexnext", "echofm", "zaramints", "orderflow_ori"),
    19
  ),
  frat(
    "sq-copiumden",
    "Copium Den",
    "support group with a trading problem",
    crew("nightcap", "jasperj", "remyhandles"),
    2
  ),
  frat(
    "sq-quietcompound",
    "Quiet Compound",
    "no hype, just entries",
    crew("basisbaron", "oakglyph", "daltonbuilds", "miradev"),
    31
  ),
];

/** The demo cohort — DEMO_MODE only (same contract as demoSyndicates:
 *  nothing here can leak into a flag-off render). */
export function demoFrats(): FratVM[] {
  return DEMO_MODE ? DEMO_FRATS : [];
}

/** Fixture export for the dev-only benches (flag-off design review). */
export const PREVIEW_FRATS: FratVM[] = DEMO_FRATS;
