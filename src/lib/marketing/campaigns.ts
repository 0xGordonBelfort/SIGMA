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
//     the allocation is minted by the launchpad's `create_launch_split` (v2
//     for a founder-curated one) in the launch transaction, and the EVM twin
//     is deferred (spec §3), so a registration for any other chain is
//     refused here as well as at the Robinhood record route.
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
//
// PRE-LAUNCH MARKETING (founder, 2026-10-17; docs/pre-launch-marketing-
// 2026-10-17.md §3.5). The campaign is keyed by its HASHTAG for Open and
// Whitelist (the 2026-10-13 directive), and the registration writes the
// GrindHashtag row the X pull iterates; a Founder-curated campaign has no
// hashtag and its slices become APPROVED MarketingParticipant rows. The
// ticker unique index stays (additive-only rule, §4), so the ticker is still
// one campaign forever — checkCampaignKeyAvailability refuses both before the
// creator signs anything, in every mode.

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { pgTableExistsStrict } from "@/lib/pgProbe";
import {
  CLAIM_WINDOW_DEFAULT_SECS,
  CLAIM_WINDOW_MAX_SECS,
  CLAIM_WINDOW_MIN_SECS,
  CURATED_WALLET_CAP_BPS,
  DEFAULT_WALLET_CAP_BPS,
  MAX_ALLOCATION_BPS,
  MAX_SNAPSHOT_LEAVES,
  MIN_ALLOCATION_BPS,
  thresholdWalletsForBps,
} from "@/lib/marketing/constants";
import { inspectHashtag } from "@/lib/marketing/hashtag";
import {
  MARKETING_MODES,
  curatedSlicesRefusal,
  type MarketingMode,
  type MarketingSlice,
} from "@/lib/solana/launchSplit";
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

/* ── Is the 2026-10-17 SQL applied? ──────────────────────────────────── */
//
// DEPLOY-ORDER SAFETY. MarketingCampaign.mode / .hashtag / .modeChangedAt and
// the MarketingParticipant table exist only once the founder has applied
// prisma/sql/2026-10-17-pre-launch-marketing.sql. A Prisma read that names
// one of them — or a findMany with no `select`, which names every column —
// fails with "column does not exist" until then, so every hot path that
// needs them asks this first and answers a degraded, honest reply instead of
// a 500. The file is ONE transaction, so the table's existence is the
// columns' existence. A positive answer is cached for the process (the
// columns never go away — additive only); a negative one for a minute, so a
// founder who applies the file does not have to restart anything. The probe
// THROWS on an unreachable database (pgTableExistsStrict): "could not ask"
// is not "not applied".

const SCHEMA_NEGATIVE_TTL_MS = 60_000;
let schemaProbe: { ok: boolean; at: number } | null = null;

export async function preLaunchSchemaReady(): Promise<boolean> {
  if (schemaProbe?.ok) return true;
  if (schemaProbe && Date.now() - schemaProbe.at < SCHEMA_NEGATIVE_TTL_MS) return false;
  const ok = await pgTableExistsStrict("MarketingParticipant");
  schemaProbe = { ok, at: Date.now() };
  return ok;
}

/* ── The pre-signature availability check ───────────────────────────── */

export type CampaignKeyAvailability =
  | { available: true }
  | { available: false; code: "FORMAT" | "TAKEN" | "TICKER_TAKEN"; reason: string };

/**
 * Can a launch with this ticker (and, for Open / Whitelist, this hashtag)
 * register a campaign? GET /api/marketing/hashtag/check answers with this, and
 * the pipeline refuses BEFORE the creator signs anything when it is not a yes
 * (audit high #2: a coin minted with an allocation and no campaign burns).
 *
 * The hashtag is checked against BOTH registries — GrindHashtag.tag (the
 * pull's, unique and load-bearing: presale and collection tags live there
 * too) and MarketingCampaign.hashtag — and the ticker against
 * MarketingCampaign.ticker, whose unique index still bites at INSERT (§4).
 * The reason never names the campaign that holds a key. THROWS on a database
 * failure — the route answers 503, never "available".
 */
export async function checkCampaignKeyAvailability(a: {
  ticker: string;
  tag?: string | null;
}): Promise<CampaignKeyAvailability> {
  const ticker = normalizeTicker(a.ticker);
  if (!ticker) {
    return { available: false, code: "FORMAT", reason: "A ticker is 1–12 letters or numbers." };
  }
  let tag: string | null = null;
  if (a.tag != null && a.tag.trim() !== "") {
    const v = inspectHashtag(a.tag);
    if (!v.ok) return { available: false, code: "FORMAT", reason: v.reason };
    tag = v.tag;
  }
  const ready = await preLaunchSchemaReady();
  const [tickerRow, grindRow, campaignTagRow] = await Promise.all([
    prisma.marketingCampaign.findUnique({ where: { ticker }, select: { id: true } }),
    tag ? prisma.grindHashtag.findUnique({ where: { tag }, select: { id: true } }) : Promise.resolve(null),
    // Before the SQL is applied no campaign can hold a hashtag (the column
    // does not exist), so the GrindHashtag registry is the whole answer.
    tag && ready
      ? prisma.marketingCampaign.findUnique({ where: { hashtag: tag }, select: { id: true } })
      : Promise.resolve(null),
  ]);
  if (tickerRow) {
    return {
      available: false,
      code: "TICKER_TAKEN",
      reason: "Another coin already ran a pre-launch campaign for this ticker, and a ticker can carry only one.",
    };
  }
  if (grindRow || campaignTagRow) {
    return { available: false, code: "TAKEN", reason: "That hashtag is already taken — pick another one." };
  }
  return { available: true };
}

/* ── Registration ────────────────────────────────────────────────────── */

export type RegisterCampaignReason =
  | "TICKER_TAKEN"
  /** Another campaign — or a presale or collection in the pull's registry —
   *  holds the hashtag (GrindHashtag.tag or MarketingCampaign.hashtag). */
  | "HASHTAG_TAKEN"
  /** An Open / Whitelist registration without a hashtag X would recognise
   *  (an older client's body, or a hand-built one) — never a silently
   *  ticker-only row, which nothing would score. */
  | "INVALID_HASHTAG"
  /** A mode off the roster. */
  | "INVALID_MODE"
  /** Founder-curated slices the program would not pay in full (none, a bad
   *  wallet, a duplicate, Σ above the allocation, more than the tree cap). */
  | "INVALID_SLICES"
  | "INVALID_BPS"
  /** The creator's window is outside 24 h..21 d (pivot P4). */
  | "INVALID_WINDOW"
  /** Not in the spec's list: an empty or malformed ticker cannot become a
   *  campaign key, and reporting it as TICKER_TAKEN would be a lie. */
  | "INVALID_TICKER"
  /** Only Solana has a program; the EVM twin is deferred (spec §3). */
  | "SOLANA_ONLY"
  /** prisma/sql/2026-10-17-pre-launch-marketing.sql has not been applied to
   *  this database yet: the columns a campaign row now needs do not exist. */
  | "NOT_MIGRATED"
  /** Any other database failure. The launch row is already written by the
   *  time this is called and the allocation is on chain regardless. The poll
   *  never creates campaign rows, so the retries are the metadata route's
   *  own resave paths (an `alreadyRecorded` or PENDING retry), which call
   *  this again — the per-launch lookup below makes that call idempotent —
   *  and the creator's POST /api/launchpad/[mint]/pre-launch/register. */
  | "WRITE_FAILED";

export type RegisterCampaignResult =
  | {
      registered: true;
      campaign: MarketingCampaignRow;
      /** Founder-curated only: slices that named one of the founder's own
       *  wallets were NOT saved (FOUNDER_CANNOT_PARTICIPATE) — the rest were.
       *  On a registration that found its own row already there, the same
       *  notice whenever any slice sent is not saved as sent (registeredAgain).
       *  Either way the pipeline publishes nothing; the founder publishes the
       *  saved slices from the dashboard. */
      notice?: "FOUNDER_CANNOT_PARTICIPATE";
    }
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
  /** The founder's INTENT (§3.5). Absent → OPEN: every pre-directive client
   *  created a farmed allocation, which is what OPEN is on chain. */
  mode?: MarketingMode | null;
  /** Open / Whitelist: the campaign's hashtag, any form inspectHashtag
   *  accepts. Ignored for CURATED. */
  hashtag?: string | null;
  /** CURATED: the founder's slices (bps of supply), written as APPROVED
   *  participant rows. Ignored otherwise. */
  slices?: readonly MarketingSlice[] | null;
  /** The launch is chain-verified (the metadata route verified the create
   *  signature). Only then is the GrindHashtag written — an unverified launch
   *  may not exist, and a registry row would spend X reads on it until the
   *  window ran out. The poll's discovery writes it later from the chain's
   *  own allocation if no verifying retry ever comes. */
  chainVerified?: boolean;
  /** TokenLaunch.createdAt — the hashtag's `activeFrom` (the allocation's
   *  launch_at is the creation clock, so posts from creation count). */
  launchCreatedAt?: Date | null;
  /** The wallet that signed the create (the verified creator), when known —
   *  part of the founder set a curated slice may not name. */
  founderWallet?: string | null;
  /** CURATED: false only for the dashboard's recovery registration (POST
   *  …/pre-launch/register), where the campaign is registered first and the
   *  slices are added from the dashboard; the creation path always sends at
   *  least one (the composer requires it). Default true. */
  requireSlices?: boolean;
}

function isSigmaChain(c: string): c is SigmaChain {
  return (SIGMA_CHAINS as readonly string[]).includes(c);
}

/** Which unique index a P2002 fired on, from Prisma's `meta.target` (an
 *  array of field names on PostgreSQL, the index name on some paths). */
function p2002Target(e: Prisma.PrismaClientKnownRequestError): string {
  const t = (e.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(t) ? t.map(String).join(",") : String(t ?? "");
}

/**
 * Register a campaign. One campaign per ticker across all chains (the unique
 * index — retired as the KEY by the re-key, kept because the additive-only
 * rule cannot drop it), and for Open / Whitelist one per hashtag, which is
 * what the scorer credits a post to. First registration wins; the unique
 * indexes enforce it and P2002 is the signal, so there is no read-then-write
 * race.
 *
 * IDEMPOTENT PER LAUNCH. A resave of a launch that already registered must
 * answer `registered: true`, not TICKER_TAKEN against ourselves — the route
 * re-calls this on every retry path precisely so a first save whose create
 * failed on a pooler blip (WRITE_FAILED) gets a second chance; without it an
 * allocation the launchpad already minted would sit on chain with no
 * campaign row, never scored, never snapshotted, and burn unclaimed at the
 * close (O11). `launchId` is unique on the table, so the lookup is exact and
 * a P2002 lost to OUR OWN concurrent insert is re-read the same way — BEFORE
 * the index is classified, because a racing save of the same launch can fire
 * on the ticker first.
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
  const mode: MarketingMode = input.mode ?? "OPEN";
  if (!MARKETING_MODES.includes(mode)) return { registered: false, reason: "INVALID_MODE" };
  const curated = mode === "CURATED";

  let hashtag: string | null = null;
  if (!curated) {
    const v = inspectHashtag(input.hashtag);
    if (!v.ok) return { registered: false, reason: "INVALID_HASHTAG" };
    hashtag = v.tag;
  }

  try {
    if (!(await preLaunchSchemaReady())) return { registered: false, reason: "NOT_MIGRATED" };

    // Founder-curated: the slices, validated by the same rule the composer
    // and the publish plan run, then the FOUNDER SET removed — every wallet
    // the creator holds plus the wallet that signed the create. The program
    // refuses only `allocation.founder`'s claim, and the composer can compare
    // a pasted wallet only with the one connected; the server is where "the
    // founder's own wallets are refused" is actually true (§3.7).
    const sliceRows: Array<{ wallet: string; sliceBps: number; userId: string | null }> = [];
    let refusedFounderSlices = 0;
    if (curated) {
      const slices = input.slices ?? [];
      // The shape rule only (no founder wallet passed): a slice naming the
      // founder set is dropped one by one below, not the whole set refused.
      const emptyAllowed = input.requireSlices === false && slices.length === 0;
      if (!emptyAllowed && (curatedSlicesRefusal("solana", bps, slices, null) || slices.length > MAX_SNAPSHOT_LEAVES)) {
        return { registered: false, reason: "INVALID_SLICES" };
      }
      const founderSet = new Set<string>(
        input.createdById ? await resolveAllWalletsForUser(input.createdById, chain) : []
      );
      if (input.founderWallet?.trim()) founderSet.add(input.founderWallet.trim());
      // A slice the composer made from an @handle records that user, so the
      // dashboard names it — but only when the handle still resolves to the
      // very wallet the slice pays (the resolve route's own rule). A pasted
      // wallet records no one, whoever owns it (review [9]: a row's userId
      // is a name the founder chose, never one looked up from an address).
      const named = await usersPaidAt(slices);
      for (const s of slices) {
        const wallet = s.wallet.trim();
        if (founderSet.has(wallet)) {
          refusedFounderSlices++;
          continue;
        }
        sliceRows.push({ wallet, sliceBps: s.points, userId: named.get(wallet) ?? null });
      }
    }
    const notice = refusedFounderSlices > 0 ? ("FOUNDER_CANNOT_PARTICIPATE" as const) : undefined;

    if (launchId) {
      const mine = await prisma.marketingCampaign.findUnique({ where: { launchId } });
      if (mine) {
        // The campaign IS registered; a registry write that fails here is
        // logged, not reported as WRITE_FAILED — the poll's discovery writes
        // it from the chain's allocation anyway.
        await ensureGrindHashtagFor(mine, input).catch((e) =>
          console.error("[marketing] GrindHashtag write on resave failed:", e instanceof Error ? e.message : e)
        );
        return registeredAgain(mine, input, curated);
      }
    }

    const activeFrom = input.launchCreatedAt ?? new Date();
    const campaignCreate = prisma.marketingCampaign.create({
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
        // Founder-curated is the program's other shape (create_launch_split_v2,
        // marketing_mode 1): no threshold, and the cap lifted to the whole
        // bucket so a slice is paid in full — the row says what the chain
        // stamped, or the board would quote a 5 % cap and a wallet minimum
        // that do not exist.
        claimWindowSecs: windowSeconds,
        thresholdWallets: curated ? 0 : thresholdWalletsForBps(bps),
        walletCapBps: curated ? CURATED_WALLET_CAP_BPS : DEFAULT_WALLET_CAP_BPS,
        createdById: input.createdById ?? null,
        mode,
        hashtag,
        ...(curated && sliceRows.length > 0 && input.createdById
          ? {
              participants: {
                createMany: {
                  data: sliceRows.map((r) => ({
                    wallet: r.wallet,
                    userId: r.userId,
                    status: "APPROVED" as const,
                    sliceBps: r.sliceBps,
                    addedById: input.createdById!,
                  })),
                },
              },
            }
          : {}),
      },
    });
    // The pull's registry row, in the SAME transaction: a campaign that holds
    // a hashtag the pull never iterates would farm nothing and burn, and a
    // registry row with no campaign would spend reads on nobody's coin.
    const writes: Prisma.PrismaPromise<unknown>[] = [campaignCreate];
    if (hashtag && input.chainVerified && input.mint?.trim()) {
      writes.push(
        prisma.grindHashtag.create({
          data: {
            tag: hashtag,
            mint: input.mint.trim(),
            kind: "MARKETING",
            activeFrom,
            // Corrected to the allocation's claim_end by the poll's discovery
            // write (the launch tx's own clock is unobserved here).
            activeUntil: new Date(activeFrom.getTime() + windowSeconds * 1000),
          },
        })
      );
    }
    const [campaign] = (await prisma.$transaction(writes)) as [MarketingCampaignRow, ...unknown[]];
    return notice ? { registered: true, campaign, notice } : { registered: true, campaign };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // The unique that fired may be OURS (two saves of one launch racing):
      // then the row exists under our launchId and the answer is yes — read
      // FIRST, before the index is classified. Only when no row carries this
      // launch does another campaign hold the key.
      if (launchId) {
        try {
          const mine = await prisma.marketingCampaign.findUnique({ where: { launchId } });
          if (mine) {
            await ensureGrindHashtagFor(mine, input).catch(() => undefined);
            return registeredAgain(mine, input, curated);
          }
        } catch {
          // fall through to the classification — the re-read is best-effort
        }
      }
      const target = p2002Target(e);
      if (/hashtag|\btag\b|_tag_key/.test(target)) return { registered: false, reason: "HASHTAG_TAKEN" };
      if (/ticker/.test(target)) return { registered: false, reason: "TICKER_TAKEN" };
      console.error(`[marketing] registerMarketingCampaign: unique violation on ${target || "an unnamed index"}`);
      return { registered: false, reason: "WRITE_FAILED" };
    }
    console.error("[marketing] registerMarketingCampaign failed:", e instanceof Error ? e.message : e);
    return { registered: false, reason: "WRITE_FAILED" };
  }
}

/**
 * The answer for a registration that found its OWN row already there (the
 * per-launch re-read, and a P2002 lost to our own concurrent insert). A
 * founder-curated row must carry the same notice the first save did: the
 * pipeline publishes the composer's slices on chain only on a bare
 * `registered: true` (client/curated.ts curatedPublishSkip), so a retried
 * metadata POST whose first 200 was lost after the commit used to answer
 * yes without the notice — and the raw list, the dropped founder slice
 * included, went on chain under a root no saved row matches (review [11] /
 * [16], 2026-10-17). The saved rows are the truth, so the notice is
 * recomputed from them rather than from the founder set again: any slice the
 * composer sent that is not saved as an APPROVED row at its figure is a
 * slice the pipeline must not publish. A read that fails answers with the
 * notice — "could not confirm" sends the founder to the dashboard's saved
 * slices, never to a blind publish.
 */
async function registeredAgain(
  mine: MarketingCampaignRow,
  input: RegisterCampaignInput,
  curated: boolean
): Promise<RegisterCampaignResult> {
  const sent = curated ? input.slices ?? [] : [];
  if (sent.length === 0) return { registered: true, campaign: mine };
  try {
    const saved = await prisma.marketingParticipant.findMany({
      where: { campaignId: mine.id, status: "APPROVED", wallet: { in: sent.map((s) => s.wallet.trim()) } },
      select: { wallet: true, sliceBps: true },
    });
    return unsavedSlices(sent, saved) > 0
      ? { registered: true, campaign: mine, notice: "FOUNDER_CANNOT_PARTICIPATE" }
      : { registered: true, campaign: mine };
  } catch (e) {
    console.error("[marketing] re-read of the saved curated slices failed:", e instanceof Error ? e.message : e);
    return { registered: true, campaign: mine, notice: "FOUNDER_CANNOT_PARTICIPATE" };
  }
}

/** How many of the composer's slices are NOT saved as sent: no APPROVED row
 *  for the wallet, or one at another figure. Wallets compare trimmed, as the
 *  first save wrote them. */
export function unsavedSlices(
  sent: ReadonlyArray<Pick<MarketingSlice, "wallet" | "points">>,
  saved: ReadonlyArray<{ wallet: string; sliceBps: number | null }>
): number {
  const at = new Map(saved.map((r) => [r.wallet.trim(), r.sliceBps]));
  return sent.filter((s) => at.get(s.wallet.trim()) !== s.points).length;
}

/** wallet → the user a curated slice names: the slice's @handle, kept only
 *  when that user's payout wallet (resolveWalletForUser) IS the slice's
 *  wallet. Slices without a handle are absent. */
async function usersPaidAt(slices: readonly MarketingSlice[]): Promise<Map<string, string>> {
  const handles = [
    ...new Set(
      slices
        .map((s) => (typeof s.handle === "string" ? s.handle.trim().replace(/^@+/, "").toLowerCase() : ""))
        .filter(Boolean)
    ),
  ];
  const out = new Map<string, string>();
  if (handles.length === 0) return out;
  const users = await prisma.user.findMany({
    where: { username: { in: handles, mode: "insensitive" } },
    select: { id: true, username: true },
  });
  const byHandle = new Map(users.map((u) => [u.username.toLowerCase(), u.id]));
  const paid = await resolveWalletsForUsers(users.map((u) => u.id), "solana");
  for (const s of slices) {
    const handle = typeof s.handle === "string" ? s.handle.trim().replace(/^@+/, "").toLowerCase() : "";
    const userId = handle ? byHandle.get(handle) : undefined;
    if (userId && paid.get(userId) === s.wallet.trim()) out.set(s.wallet.trim(), userId);
  }
  return out;
}

/**
 * The verifying retry's half of registration: a campaign registered by an
 * UNVERIFIED first save (an RPC blip → PENDING) has its hashtag but no
 * GrindHashtag; the save that verifies the launch writes it. Never moves a
 * registry row that belongs to another mint — that would re-point someone
 * else's pull — and never throws past the caller's catch.
 */
async function ensureGrindHashtagFor(campaign: MarketingCampaignRow, input: RegisterCampaignInput): Promise<void> {
  if (!campaign.hashtag || !input.chainVerified || !campaign.mint) return;
  const existing = await prisma.grindHashtag.findUnique({
    where: { tag: campaign.hashtag },
    select: { id: true, mint: true },
  });
  if (existing) {
    if (existing.mint !== campaign.mint) {
      console.error(`[marketing] #${campaign.hashtag} is in the pull's registry for another mint — not re-pointed`);
    }
    return;
  }
  const activeFrom = input.launchCreatedAt ?? campaign.registeredAt;
  await prisma.grindHashtag
    .create({
      data: {
        tag: campaign.hashtag,
        mint: campaign.mint,
        kind: "MARKETING",
        activeFrom,
        activeUntil: campaign.claimEnd ?? new Date(activeFrom.getTime() + campaign.claimWindowSecs * 1000),
      },
    })
    .catch((e) => {
      // A racing save wrote it first: the row exists, which is the goal.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    });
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
  const lists = await resolveWalletListsForUsers(userIds, chain);
  const out = new Map<string, string>();
  for (const [userId, list] of lists) if (list[0]) out.set(userId, list[0]);
  return out;
}

/**
 * EVERY wallet of each user on `chain`, in PAYOUT order: the first entry is
 * exactly what resolveWalletForUser picks (primary, else oldest Wallet row,
 * else — Solana only, and only for a user with no Wallet row there — the
 * legacy embeddedWalletAddress), the rest follow oldest first, and the legacy
 * column is appended when it is not already listed. Users with no wallet are
 * absent. This is what the mode planner needs (§3.5): an Open removal must
 * catch a user by ANY of their wallets (a primary changed after the removal
 * must not escape it), and a Whitelist pays the user's wallet that is
 * APPROVED on chain, primary preferred.
 */
export async function resolveWalletListsForUsers(
  userIds: readonly string[],
  chain: SigmaChain
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (userIds.length === 0) return out;
  const caip2 = caip2For(chain);
  const rows = await prisma.wallet.findMany({
    where: { userId: { in: [...userIds] }, caip2 },
    select: { userId: true, address: true, isPrimary: true, createdAt: true },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });
  for (const r of rows) {
    const addr = r.address?.trim();
    if (!addr) continue;
    const list = out.get(r.userId) ?? [];
    if (!list.includes(addr)) list.push(addr);
    out.set(r.userId, list);
  }
  if (chain !== "solana") return out;
  const users = await prisma.user.findMany({
    where: { id: { in: [...userIds] }, embeddedWalletAddress: { not: null } },
    select: { id: true, embeddedWalletAddress: true },
  });
  for (const u of users) {
    const addr = u.embeddedWalletAddress?.trim();
    if (!addr) continue;
    const list = out.get(u.id) ?? [];
    if (!list.includes(addr)) list.push(addr);
    out.set(u.id, list);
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

/**
 * The FOUNDER SET (§3.5): `allocation.founder` ∪ every wallet of the creator.
 * Excluded from every farmed snapshot's leaves (and so from the
 * participant_count the threshold latches on — O11 says the founder's wallet
 * is not a participant) and refused by every dashboard add. The program
 * refuses only `allocation.founder`'s claim; the creator's OTHER wallets are
 * the server's to keep out.
 */
export async function founderWalletSet(
  createdById: string | null,
  allocationFounder: string | null,
  chain: SigmaChain
): Promise<string[]> {
  const set = new Set<string>(createdById ? await resolveAllWalletsForUser(createdById, chain) : []);
  if (allocationFounder?.trim()) set.add(allocationFounder.trim());
  return [...set];
}

/** Address equality in each chain's canonical form: EVM addresses are
 *  case-insensitive hex (a checksummed founder must equal a lowercase row);
 *  base58 is exact. */
export function walletsEqual(chain: SigmaChain, a: string, b: string): boolean {
  if (chain === "solana") return a.trim() === b.trim();
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
