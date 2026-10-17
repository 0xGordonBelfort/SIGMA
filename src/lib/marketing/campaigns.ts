// Marketing campaign registration + the user→wallet lookup the snapshot needs.
//
// SERVER-ONLY (Prisma). Two callers with very different failure budgets:
//
//   • registerMarketingCampaign runs INSIDE the launch-recording route
//     (src/app/api/launchpad/metadata) right after the TokenLaunch upsert.
//     The launch row is the thing that must be written; a campaign that
//     cannot be registered is a reason string in the response, never an
//     exception that turns a recorded launch into a 500. So this function
//     catches everything and returns a discriminated result. Solana only:
//     the allocation is minted by the launchpad's `create_launch_marketing`
//     in the launch transaction, and the EVM twin is deferred (spec §3), so
//     a registration for any other chain is refused here as well as at the
//     Robinhood record route.
//
//   • resolveWalletForUser runs in the poll while building snapshot leaves.
//     A user with no wallet on the campaign's chain simply has no leaf —
//     null, not a throw, so one wallet-less user cannot stop a snapshot.
//
//   • resolveAllWalletsForUser answers a different question — "is THIS
//     on-chain founder one of the creator's wallets?" — for the poll's
//     foreign-allocation check and the campaigns route. The leaf resolver
//     picks ONE wallet to pay; the founder check must accept ANY wallet the
//     creator controls, because the launch was signed from whichever wallet
//     the creator had connected, not necessarily the primary.

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  CLAIM_WINDOW_DEFAULT_SECS,
  CLAIM_WINDOW_MAX_SECS,
  CLAIM_WINDOW_MIN_SECS,
  MAX_ALLOCATION_BPS,
  MIN_ALLOCATION_BPS,
  thresholdWalletsForBps,
} from "@/lib/marketing/constants";
import { SIGMA_CHAINS, caip2For, type SigmaChain } from "@/lib/wallets/chains";

/* ── Ticker normalisation ────────────────────────────────────────────── */

/** Same shape the launch form enforces on the ticker field; kept strict so
 *  tickerMatch.ts's whole-token regex only ever sees plain word tokens. */
const TICKER_RE = /^[A-Z0-9]{1,12}$/;

/** Uppercase + trim; leading `$`/`#` stripped so "$cat" and "CAT" are the
 *  same campaign key. Null when what remains is not a ticker. */
export function normalizeTicker(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().replace(/^[$#]/, "").toUpperCase();
  return TICKER_RE.test(t) ? t : null;
}

/* ── Registration ────────────────────────────────────────────────────── */

export type RegisterCampaignReason =
  | "TICKER_TAKEN"
  | "INVALID_BPS"
  /** The creator's window is outside 24 h..21 d (pivot P4). */
  | "INVALID_WINDOW"
  /** Not in the spec's list: an empty or malformed ticker cannot become a
   *  campaign key, and reporting it as TICKER_TAKEN would be a lie. */
  | "INVALID_TICKER"
  /** Only Solana has a program; the EVM twin is deferred (spec §3). */
  | "SOLANA_ONLY"
  /** Any other database failure. The launch row is already written by the
   *  time this is called and the allocation is on chain regardless. The poll
   *  never creates campaign rows, so the ONLY retry is the metadata route's
   *  own resave paths (an `alreadyRecorded` or PENDING retry), which call
   *  this again; the per-launch lookup below makes that call idempotent. */
  | "WRITE_FAILED";

export type RegisterCampaignResult =
  | { registered: true; campaign: MarketingCampaignRow }
  | { registered: false; reason: RegisterCampaignReason };

export type MarketingCampaignRow = Prisma.MarketingCampaignGetPayload<Record<string, never>>;

export interface RegisterCampaignInput {
  launchId?: string | null;
  ticker: string;
  chain: SigmaChain | string;
  /** Solana mint or EVM token address; null when not yet known. */
  mint?: string | null;
  /** Whole percents as bps: 100..2000 step 100 (pivot P2). */
  allocationBps: number;
  /** The creator's airdrop window, 86_400..=1_814_400 seconds (P4); the
   *  program's default (7 d) when omitted — an older client's body. */
  windowSeconds?: number | null;
  createdById?: string | null;
}

function isSigmaChain(c: string): c is SigmaChain {
  return (SIGMA_CHAINS as readonly string[]).includes(c);
}

/**
 * Register a campaign for `ticker`. The ticker is the ONLY key: one campaign
 * per ticker across all chains, because the poll credits a post to a ticker,
 * not to a mint — two coins sharing "$CAT" would be one undifferentiated pool.
 * First registration wins; the unique index enforces it and P2002 is the
 * signal, so there is no read-then-write race.
 *
 * IDEMPOTENT PER LAUNCH. A resave of a launch that already registered must
 * answer `registered: true`, not TICKER_TAKEN against ourselves — the route
 * re-calls this on every retry path precisely so a first save whose create
 * failed on a pooler blip (WRITE_FAILED) gets a second chance; without it an
 * allocation the launchpad already minted would sit on chain with no
 * campaign row, never scored, never snapshotted, and sweep back to the
 * founder at the close. `launchId` is unique on the table, so the lookup is
 * exact and a P2002 lost to OUR OWN concurrent insert is re-read the same way.
 *
 * Never throws (see header).
 */
export async function registerMarketingCampaign(
  input: RegisterCampaignInput
): Promise<RegisterCampaignResult> {
  const bps = input.allocationBps;
  if (!Number.isInteger(bps) || bps < MIN_ALLOCATION_BPS || bps > MAX_ALLOCATION_BPS || bps % 100 !== 0) {
    return { registered: false, reason: "INVALID_BPS" };
  }
  const windowSeconds = input.windowSeconds ?? CLAIM_WINDOW_DEFAULT_SECS;
  if (!Number.isInteger(windowSeconds) || windowSeconds < CLAIM_WINDOW_MIN_SECS || windowSeconds > CLAIM_WINDOW_MAX_SECS) {
    return { registered: false, reason: "INVALID_WINDOW" };
  }
  const ticker = normalizeTicker(input.ticker);
  if (!ticker) return { registered: false, reason: "INVALID_TICKER" };
  // The chain is checked, not defaulted: a caller naming a chain we cannot
  // snapshot must hear "no", not get a Solana row for a Robinhood coin.
  if (!isSigmaChain(input.chain) || input.chain !== "solana") {
    return { registered: false, reason: "SOLANA_ONLY" };
  }
  const chain = input.chain;
  const launchId = input.launchId ?? null;

  try {
    if (launchId) {
      const mine = await prisma.marketingCampaign.findUnique({ where: { launchId } });
      if (mine) return { registered: true, campaign: mine };
    }
    const campaign = await prisma.marketingCampaign.create({
      data: {
        ticker,
        launchId: input.launchId ?? null,
        chain,
        mint: input.mint?.trim() || null,
        allocationBps: bps,
        // The two creator-chosen figures of the pivot, mirrored per row so the
        // board can quote them before the allocation is read: the window as
        // chosen (P4) and the threshold DERIVED from the bps — five wallets
        // per percent (P3), the program's own formula, never a founder input.
        claimWindowSecs: windowSeconds,
        thresholdWallets: thresholdWalletsForBps(bps),
        createdById: input.createdById ?? null,
      },
    });
    return { registered: true, campaign };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // The unique that fired may be OURS (two saves of one launch racing):
      // then the row exists under our launchId and the answer is yes. Only
      // when no row carries this launch does another coin hold the ticker.
      if (launchId) {
        try {
          const mine = await prisma.marketingCampaign.findUnique({ where: { launchId } });
          if (mine) return { registered: true, campaign: mine };
        } catch {
          // fall through to TICKER_TAKEN — the re-read is best-effort
        }
      }
      return { registered: false, reason: "TICKER_TAKEN" };
    }
    console.error("[marketing] registerMarketingCampaign failed:", e instanceof Error ? e.message : e);
    return { registered: false, reason: "WRITE_FAILED" };
  }
}

/* ── Wallet resolution ───────────────────────────────────────────────── */

/**
 * The wallet a user's points are paid to on `chain`: their primary `Wallet`
 * row for the chain's CAIP-2, else any of their rows there (oldest first — a
 * user with wallets but no primary flag still gets paid), else, on Solana
 * only, the legacy `User.embeddedWalletAddress` column that pre-Wallet-table
 * accounts still carry. Null when none.
 *
 * Returned in canonical stored form (lowercase EVM, verbatim base58), which is
 * what merkle.ts hashes — so the same user always yields the same leaf.
 */
export async function resolveWalletForUser(userId: string, chain: SigmaChain): Promise<string | null> {
  const caip2 = caip2For(chain);
  const rows = await prisma.wallet.findMany({
    where: { userId, caip2 },
    select: { address: true, isPrimary: true },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    take: 1,
  });
  const hit = rows[0]?.address?.trim();
  if (hit) return hit;
  if (chain !== "solana") return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { embeddedWalletAddress: true },
  });
  return user?.embeddedWalletAddress?.trim() || null;
}

/**
 * Batch form for the snapshot builder: one Wallet query + one User query for
 * N users instead of 2N round trips. Same precedence as the singular version.
 */
export async function resolveWalletsForUsers(
  userIds: readonly string[],
  chain: SigmaChain
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (userIds.length === 0) return out;
  const caip2 = caip2For(chain);
  const rows = await prisma.wallet.findMany({
    where: { userId: { in: [...userIds] }, caip2 },
    select: { userId: true, address: true, isPrimary: true, createdAt: true },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });
  // First row per user wins — the orderBy put the primary (then the oldest)
  // first, so this is the same choice resolveWalletForUser makes.
  for (const r of rows) {
    const addr = r.address?.trim();
    if (addr && !out.has(r.userId)) out.set(r.userId, addr);
  }
  if (chain !== "solana") return out;
  const missing = userIds.filter((id) => !out.has(id));
  if (missing.length === 0) return out;
  const users = await prisma.user.findMany({
    where: { id: { in: missing }, embeddedWalletAddress: { not: null } },
    select: { id: true, embeddedWalletAddress: true },
  });
  for (const u of users) {
    const addr = u.embeddedWalletAddress?.trim();
    if (addr) out.set(u.id, addr);
  }
  return out;
}

/**
 * EVERY wallet a user has on `chain`, in canonical stored form, plus the
 * legacy `User.embeddedWalletAddress` on Solana. Empty when none. Used only
 * for membership tests (see header) — never to choose a payout wallet.
 */
export async function resolveAllWalletsForUser(userId: string, chain: SigmaChain): Promise<string[]> {
  const caip2 = caip2For(chain);
  const rows = await prisma.wallet.findMany({
    where: { userId, caip2 },
    select: { address: true },
  });
  const out = new Set<string>();
  for (const r of rows) {
    const addr = r.address?.trim();
    if (addr) out.add(addr);
  }
  if (chain === "solana") {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { embeddedWalletAddress: true },
    });
    const addr = user?.embeddedWalletAddress?.trim();
    if (addr) out.add(addr);
  }
  return [...out];
}

/** Address equality in each chain's canonical form: EVM addresses are
 *  case-insensitive hex (a checksummed founder must equal a lowercase row);
 *  base58 is exact. */
export function walletsEqual(chain: SigmaChain, a: string, b: string): boolean {
  if (chain === "solana") return a.trim() === b.trim();
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
