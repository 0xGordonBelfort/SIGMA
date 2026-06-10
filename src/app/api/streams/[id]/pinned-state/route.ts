// PUT /api/streams/{id}/pinned-state
//
// Persists the host-driven layout state (pinned tickers + the
// actually-pinned subset + the in-video overlay token + the TRADE-
// mode token) so a viewer who joins MID-stream can hydrate from a
// canonical snapshot instead of an empty list.
//
// Live propagation still runs through the Supabase realtime broadcast
// on `stream:{id}:layout` — this endpoint is the durable companion.
// Each host action fires both:
//   1. A PUT here (snapshot for late joiners + page refresh).
//   2. A broadcast on the layout channel (realtime fan-out to every
//      currently-connected viewer).
// The two writes happen in parallel; eventual consistency is fine
// because both arrive within ~hundreds of ms and a stale read self-
// heals on the next host action.
//
// Auth: caller must be the stream creator OR a current StreamHost
// member (matches the `isHost` gate AudioSpaceLayout uses for its
// broadcaster wrappers — speakers/co-hosts/hosts can write,
// listeners cannot).
//
// Body: a *partial* — any subset of the four keys can be sent. The
// endpoint reads the existing column, shallow-merges the partial,
// and writes back. This lets each per-slice broadcaster (one for
// pinnedTickers, one for addresses, one for overlay, one for trade
// token) hit the same endpoint without needing the full state.
//
// Race note: two simultaneous host actions can clobber each other
// because we read-modify-write without a transaction. Acceptable
// trade-off for a low-frequency UI surface; the next host action
// re-syncs everyone.

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { parsePinnedState } from "@/lib/pinned-state";

// FakePumpFunToken's serialized shape — kept loose because the
// client's source of truth is the FAKE_PUMPFUN_TOKENS directory and
// we don't want to fail a write if a future column gets added there.
// `passthrough` preserves any extra keys without rejecting.
const TokenSchema = z
  .object({
    ticker: z.string(),
    name: z.string(),
    address: z.string(),
    priceUsd: z.number(),
    change24h: z.number(),
    marketCapUsd: z.number(),
    athUsd: z.number(),
  })
  .passthrough();

// MagicEdenCollection's serialized shape. `image` is legitimately
// nullable (ME doesn't always return a thumbnail), so we accept
// `string | null`. Same `passthrough` rationale as TokenSchema.
const CollectionSchema = z
  .object({
    symbol: z.string(),
    name: z.string(),
    image: z.string().nullable(),
    floorPriceSol: z.number(),
    volumeAllSol: z.number(),
    listedCount: z.number(),
  })
  .passthrough();

// Loose object schema for the presale slots — the Pump.Max Presale
// + Prediction Market card types haven't shipped yet, so we accept
// any plain object (rejecting numbers / strings / arrays / null at
// the array-item level). When the real card type lands, replace
// this with the proper `z.object({...}).passthrough()` and drop the
// `any` from PinnedStateSnapshot.pinnedPresales.
const PresaleSchema = z.record(z.unknown());

// A Max AI response the host pinned from the Max Co-Pilot drawer.
// `question` is the viewer's preceding chat message; `null` when
// the pinned response was Max's standalone greeting / opener.
// `passthrough` preserves any extra metadata we attach later
// (e.g., model id, response latency) without rejecting writes.
const MaxResponseSchema = z
  .object({
    id: z.string(),
    question: z.string().nullable(),
    response: z.string(),
    timestamp: z.number(),
  })
  .passthrough();

const PutSchema = z
  .object({
    pinnedTickers: z.array(TokenSchema).optional(),
    /** Sets aren't JSON-serializable on the client side; the column
     *  stores them as a flat array of mint addresses, and the client
     *  rehydrates to a `Set<string>` on read. */
    pinnedTickerAddresses: z.array(z.string()).optional(),
    overlayTicker: TokenSchema.nullable().optional(),
    tradeToken: TokenSchema.nullable().optional(),
    pinnedCollections: z.array(CollectionSchema).optional(),
    overlayCollection: CollectionSchema.nullable().optional(),
    pinnedPresales: z.array(PresaleSchema).optional(),
    overlayPresale: PresaleSchema.nullable().optional(),
    pinnedMaxResponses: z.array(MaxResponseSchema).optional(),
    overlayMaxResponse: MaxResponseSchema.nullable().optional(),
  })
  // Reject any unknown keys at the top level so a typo on the client
  // doesn't silently land in the column. Token / collection objects
  // themselves use passthrough above for forward-compat; presale
  // entries use `z.record(z.unknown())` for the same reason while
  // their card type is TBD.
  .strict();

/** Shape of the persisted column. Matches the JSDoc on
 *  `Stream.pinnedState` in schema.prisma. Exported so the SSR page
 *  + the client can share the parser below without re-deriving it. */
export type PinnedStateSnapshot = z.infer<typeof PutSchema>;

/* ── StreamToken index maintenance ─────────────────────────────────────
 *  pinnedState is the source of truth for "which tokens is this room
 *  surfacing". We mirror it into the StreamToken join table so the
 *  launchpad can count LIVE rooms per mint with an indexed query instead
 *  of scanning JSON. Strongest role wins (trade > overlay > pinned).      */
type StreamTokenRole = "TRADE" | "OVERLAY" | "PINNED";
const ROLE_RANK: Record<StreamTokenRole, number> = {
  TRADE: 3,
  OVERLAY: 2,
  PINNED: 1,
};

/** Collapse a full pinnedState snapshot into the set of mints it surfaces,
 *  each tagged with its strongest role. */
function collectStreamTokenMints(
  snap: ReturnType<typeof parsePinnedState>
): Map<string, StreamTokenRole> {
  const out = new Map<string, StreamTokenRole>();
  const add = (mint: string | null | undefined, role: StreamTokenRole) => {
    if (!mint) return;
    const cur = out.get(mint);
    if (!cur || ROLE_RANK[role] > ROLE_RANK[cur]) out.set(mint, role);
  };
  for (const t of snap.pinnedTickers) add(t?.address, "PINNED");
  for (const a of snap.pinnedTickerAddresses) add(a, "PINNED");
  add(snap.overlayTicker?.address, "OVERLAY");
  add(snap.tradeToken?.address, "TRADE");
  return out;
}

/** Reconcile a stream's StreamToken rows to exactly match its current
 *  pinnedState — delete the mints it no longer surfaces, upsert the rest.
 *  Runs inside the same transaction as the pinnedState write so the index
 *  never diverges from the column. `tx` is typed `any` because the
 *  generated Prisma client lacks `streamToken` until `prisma generate`
 *  runs against the new schema (same boundary cast the pinnedState write
 *  already uses for `data: { pinnedState }`). */
async function syncStreamTokens(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  streamId: string,
  snap: ReturnType<typeof parsePinnedState>
) {
  const desired = collectStreamTokenMints(snap);
  const existing: Array<{ mint: string }> = await tx.streamToken.findMany({
    where: { streamId },
    select: { mint: true },
  });
  const toDelete = existing.map((r) => r.mint).filter((m) => !desired.has(m));
  if (toDelete.length) {
    await tx.streamToken.deleteMany({
      where: { streamId, mint: { in: toDelete } },
    });
  }
  // Upsert in a deterministic (mint-sorted) order so two concurrent
  // transactions touching the same stream acquire row locks in the same
  // order and can't deadlock.
  const entries = [...desired.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [mint, role] of entries) {
    await tx.streamToken.upsert({
      where: { streamId_mint: { streamId, mint } },
      create: { streamId, mint, role },
      update: { role },
    });
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;

  // Pull the stream + its host roster so we can run the multi-host
  // permission check. `findUnique` with the hosts relation is what
  // every other host-gated endpoint in this directory does — see
  // /requests/[reqId]/route.ts for the canonical pattern.
  // We cast through `any` at the Prisma boundary because the
  // generated client types may lag the schema until the developer
  // runs `npm run db:push` (or `prisma generate`). The schema in
  // prisma/schema.prisma is the source of truth — `pinnedState
  // Json?` is a real column once the migration lands. After the
  // generate step, these casts become no-ops.
  const stream = (await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  })) as any;
  if (!stream) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const isCreator = stream.creatorId === user.id;
  const isStageMember = (stream.hosts as Array<{ userId: string; leftAt: Date | null }>).some(
    (h) => h.userId === user.id && h.leftAt === null
  );
  if (!isCreator && !isStageMember) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Validate. Bad shapes throw; we surface a 400 with the issue list
  // so the client can log a useful error during development.
  let patch: PinnedStateSnapshot;
  try {
    patch = PutSchema.parse(await req.json());
  } catch (e: any) {
    return NextResponse.json(
      { error: "BAD_REQUEST", details: e?.issues ?? null },
      { status: 400 }
    );
  }

  // Read-modify-write merge. The current column is `Json | null`
  // from Prisma's perspective; coerce to a plain object and shallow-
  // merge the patch on top. Defensive `typeof === "object"` guards
  // against legacy rows that might somehow hold a string / array.
  const rawExisting = stream.pinnedState as unknown;
  const existing =
    rawExisting &&
    typeof rawExisting === "object" &&
    !Array.isArray(rawExisting)
      ? (rawExisting as Record<string, unknown>)
      : {};

  const merged = { ...existing, ...patch };

  // Persist the snapshot AND reconcile the StreamToken index in ONE
  // transaction, so the denormalized join can never disagree with the
  // pinnedState column. `merged` is the full post-merge state; parse it
  // through the canonical parser to extract the surfaced mints + roles.
  const snapshot = parsePinnedState(merged);
  await prisma.$transaction(async (tx) => {
    await tx.stream.update({
      where: { id },
      // Cast at the boundary — `StreamUpdateInput` doesn't include
      // `pinnedState` until `prisma generate` runs against the schema.
      data: { pinnedState: merged } as any,
    });
    await syncStreamTokens(tx, id, snapshot);
  });

  return NextResponse.json({ pinnedState: merged });
}
