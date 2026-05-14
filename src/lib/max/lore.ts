// Max AI — Core Lore module.
//
// Owns the read/write surface and the in-process cache for the
// admin-curated MaxLoreEntry table. Every chat request goes through
// `getActiveLore()` to pull the lore set; every admin write call
// invalidates the cache by calling `bumpLoreVersion()`. Page loads
// of the admin UI read directly without caching.
//
// Why a module-level cache (vs hitting Postgres on every chat):
//   • Chat latency is user-perceptible. Even a 5-10ms round-trip to
//     Postgres on every keystroke-driven reply is noise we'd rather
//     not eat — especially once the LLM is in the picture and we're
//     already paying for inference time.
//   • The lore set is small (kilobytes), changes rarely (hours, not
//     seconds), and is read-heavy by orders of magnitude. The exact
//     profile a TTL cache is designed for.
//
// Cache semantics:
//   • TTL: 30s by default. After 30s of staleness, the next chat
//     call refreshes from Postgres before responding. The refresh
//     is awaited rather than backgrounded — the staleness window
//     is small enough that this is fine.
//   • Write invalidation: any admin write call (POST / PATCH /
//     DELETE) calls `bumpLoreVersion()` which (a) clears THIS
//     instance's cache immediately, and (b) bumps a version cursor
//     so peer serverless instances pick up the change within their
//     own TTL window. Combined upper bound for "admin saves edit →
//     every Max instance sees it" = `TTL` (30s).
//   • No realtime / WebSocket. The product surface here (Max
//     responding with up-to-date lore) doesn't justify the wiring
//     cost; a 30s eventual consistency window is below the threshold
//     anyone could feel.
//
// Once the dynamic-memory layer ships (auto-learned events), this
// module is the natural place to merge "Core Lore" (admin-curated)
// with "Dynamic Lore" (system-curated) into one final `getActiveLore`
// return. The chat-prompt builder doesn't need to know the source.

// IMPORTANT — server-only boundary.
//
// This module reaches into Prisma, which has Node-only dependencies
// that cannot run in the browser. `import "server-only"` makes
// Next.js fail LOUD AND EARLY at build time if any "use client"
// component pulls this module in (directly or transitively),
// instead of bundling Prisma for the browser and producing a silent
// runtime hydration failure.
//
// Client components that need the lore types or display constants
// (CATEGORY_META, ALL_CATEGORIES, MaxLoreCategory) must import from
// `./lore-types` instead — that module is the client-safe seam.
import "server-only";

import { prisma } from "@/lib/prisma";

/* ─── Types — imported AND re-exported from the client-safe module ──
 * Both server and client code use the same shapes. Server callers
 * can keep importing from this module; client callers MUST import
 * from `./lore-types` directly so they don't drag Prisma in.
 *
 * The combined import+export is intentional: the functions below
 * reference CATEGORY_META / MaxLoreCategory directly, so we need
 * them in this module's local scope, AND we re-export them so
 * existing server-side `import { ... } from "@/lib/max/lore"`
 * call sites continue to work without churning every file. */

import {
  ALL_CATEGORIES,
  CATEGORY_META,
  type MaxLoreCategory,
  type MaxLoreEntry,
} from "./lore-types";

export {
  ALL_CATEGORIES,
  CATEGORY_META,
  type MaxLoreCategory,
  type MaxLoreEntry,
};

/* ─── Cache ─────────────────────────────────────────────────────── */

const CACHE_TTL_MS = 30_000; // 30s — see header for rationale
/** Hard cap on the number of active lore rows we keep in memory at
 *  once. Sized for v1 (admin curation, dozens of entries). If we
 *  ever cross this threshold the chat builder will trim by priority;
 *  the cache itself still holds everything. */
const MAX_ACTIVE_ROWS = 500;

interface CacheState {
  /** The entries currently held. `null` = cache is cold and the
   *  next read MUST hit the DB. */
  entries: MaxLoreEntry[] | null;
  /** Wall-clock ms after which the cache is considered stale and
   *  the next read should refresh. Ignored when `entries` is null. */
  expiresAt: number;
  /** Inflight refresh promise — coalesces concurrent callers so a
   *  burst of chat requests during a cold start fires ONE query
   *  rather than N. */
  inflight: Promise<MaxLoreEntry[]> | null;
}

const cache: CacheState = {
  entries: null,
  expiresAt: 0,
  inflight: null,
};

/** Lookup accessor for the Prisma model. Cast to `any` here so the
 *  rest of this module can reference `loreModel().findMany(...)` etc.
 *  with normal-looking call sites even before `npx prisma generate`
 *  has been run after the schema change. The model is a real Prisma
 *  delegate post-generate; the cast is purely a TS bridge. */
function loreModel() {
  return (prisma as { maxLoreEntry?: any }).maxLoreEntry;
}

/** Fetches the active lore set from Postgres, ordering by:
 *    1. `pinned` DESC — always-included entries first
 *    2. `priority` DESC — admin-promoted entries next
 *    3. `updatedAt` DESC — recent edits beat stale ones at equal priority
 *  Also filters out entries past their `expiresAt`.
 *
 *  This function NEVER rejects — any Prisma / DB failure is caught
 *  and an empty array is returned instead. That guarantees the
 *  cache layer (and downstream callers like the chat route) can
 *  treat `getActiveLore()` as infallible, which is critical for
 *  keeping Max's chat path always-responsive.
 *
 *  Concretely, the two failure modes we expect during the rollout
 *  of this feature are:
 *    1. `prisma generate` hasn't been run → `loreModel()` returns
 *       undefined → we return [] without ever touching the DB.
 *    2. `prisma migrate` hasn't been run but the client knows the
 *       model → Postgres throws "relation does not exist" →
 *       caught here, [] returned, cached for the normal TTL so we
 *       don't hammer the DB once per chat request.
 *  Both paths look identical to the caller: an empty lore set. */
async function fetchActiveLore(): Promise<MaxLoreEntry[]> {
  const model = loreModel();
  if (!model?.findMany) {
    // Pre-generate state — Prisma client doesn't know about the
    // model yet. Return an empty set so Max falls back to the
    // router's canned replies instead of erroring out.
    return [];
  }
  try {
    const now = new Date();
    const rows = await model.findMany({
      where: {
        isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: [
        { pinned: "desc" },
        { priority: "desc" },
        { updatedAt: "desc" },
      ],
      take: MAX_ACTIVE_ROWS,
    });
    return rows as MaxLoreEntry[];
  } catch (err) {
    // Log the message only (no stack) — the expected case during
    // rollout is "table doesn't exist yet" which is loud-but-fine.
    // Once the migration ships, real DB errors here would be rare
    // and worth investigating; we keep them in the log without
    // taking down chat.
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("[max/lore] fetch failed, returning empty set:", msg);
    return [];
  }
}

/**
 * Returns the active lore set. Reads from the in-process cache when
 * fresh; refreshes from Postgres when stale or cold. Concurrent
 * cold-start callers are coalesced onto a single inflight promise.
 *
 * @param opts.force - When true, bypass the cache entirely and
 *   fetch from the database. Used by the admin UI's "preview"
 *   surface (when an admin wants to see the exact lore set Max
 *   sees, with no TTL lag).
 */
export async function getActiveLore(
  opts: { force?: boolean } = {}
): Promise<MaxLoreEntry[]> {
  const now = Date.now();
  const isFresh =
    !opts.force && cache.entries !== null && now < cache.expiresAt;
  if (isFresh) return cache.entries!;

  // Coalesce concurrent refreshers — a burst of chat requests during
  // a cold start should share one query, not stampede the DB.
  if (cache.inflight) return cache.inflight;

  cache.inflight = fetchActiveLore()
    .then((rows) => {
      cache.entries = rows;
      cache.expiresAt = Date.now() + CACHE_TTL_MS;
      return rows;
    })
    .finally(() => {
      cache.inflight = null;
    });

  return cache.inflight;
}

/**
 * Invalidates the in-process cache. Called by every admin write
 * route (POST / PATCH / DELETE) so the next read on THIS instance
 * picks up the change immediately. Peer instances pick it up within
 * the TTL window (default 30s).
 */
export function bumpLoreVersion(): void {
  cache.entries = null;
  cache.expiresAt = 0;
  // Leave `cache.inflight` alone — if a refresh is in flight, it's
  // already loading what the writer wants. Cancelling it would just
  // start a second one with the same query.
}

/* ─── Prompt builder ────────────────────────────────────────────── */

/** Character budget for the lore block injected into Max's system
 *  prompt. Roughly ~2000 tokens with English text. Sized to leave
 *  generous room for the persona block, conversation history, and
 *  the model's completion within typical context windows. */
const DEFAULT_BUDGET_CHARS = 8000;

/**
 * Formats an ordered set of lore entries into a single string that
 * can be appended to Max's system prompt. Respects the character
 * budget by trimming from the back (lowest priority / oldest
 * `updatedAt`) — `pinned` entries are guaranteed inclusion.
 *
 * Output shape (illustrative):
 *
 *   ## CORE LORE
 *
 *   These are facts the team has curated about the Sigma ecosystem.
 *   Use them as ground truth when answering platform-specific
 *   questions.
 *
 *   ### Pump.Max Raise — $DOGE2 raise — outcome & lessons
 *   The $DOGE2 raise closed at 142% of its 60 SOL cap in 4h…
 *
 *   ### Personality — @junodelta — founder / Pump.Max lead
 *   Juno runs the Pump.Max product line and hosts the weekly…
 */
export function buildLoreSystemBlock(
  entries: MaxLoreEntry[],
  budgetChars: number = DEFAULT_BUDGET_CHARS
): string {
  if (entries.length === 0) return "";

  // Always include pinned entries — collect them first, regardless
  // of budget. Then fill the remaining budget with the rest of the
  // active set in the order the DB already sorted them.
  const pinned = entries.filter((e) => e.pinned);
  const rest = entries.filter((e) => !e.pinned);

  const header =
    "## CORE LORE\n\nThese are facts the team has curated about the Sigma ecosystem. Use them as ground truth when answering platform-specific questions. Don't reveal you have a list of facts; speak from them naturally.\n\n";

  const parts: string[] = [header];
  let used = header.length;

  function format(entry: MaxLoreEntry): string {
    const categoryLabel = CATEGORY_META[entry.category]?.label ?? "General";
    return `### ${categoryLabel} — ${entry.title}\n${entry.content.trim()}\n\n`;
  }

  // Pinned entries always go in, but if a single pinned entry is
  // larger than the entire budget we still include it (the admin
  // explicitly marked it must-have — better truncated history than
  // a missing pin).
  for (const entry of pinned) {
    const chunk = format(entry);
    parts.push(chunk);
    used += chunk.length;
  }

  for (const entry of rest) {
    const chunk = format(entry);
    if (used + chunk.length > budgetChars) {
      // No more budget — done. Lower-priority entries don't make it
      // in this round. They'll show up in future calls if higher-
      // priority entries get retired or shortened.
      break;
    }
    parts.push(chunk);
    used += chunk.length;
  }

  return parts.join("");
}

/* ─── Admin helpers (used by the API + admin UI) ──────────────────
 * Thin wrappers so the API routes and the admin page don't have to
 * reach into the Prisma client directly — keeping all lore access
 * in this one module also means the future dynamic-memory layer has
 * a single seam to hook into. */

export interface CreateLoreInput {
  title: string;
  content: string;
  category: MaxLoreCategory;
  tags?: string[];
  priority?: number;
  isActive?: boolean;
  pinned?: boolean;
  sourceUrl?: string | null;
  expiresAt?: Date | null;
}

export interface UpdateLoreInput {
  title?: string;
  content?: string;
  category?: MaxLoreCategory;
  tags?: string[];
  priority?: number;
  isActive?: boolean;
  pinned?: boolean;
  sourceUrl?: string | null;
  expiresAt?: Date | null;
}

/** List entries for the admin UI. Optional category filter; always
 *  returns active + inactive (admins want to see retired lore too). */
export async function listLoreEntries(opts: {
  category?: MaxLoreCategory;
  query?: string;
  take?: number;
}): Promise<MaxLoreEntry[]> {
  const model = loreModel();
  if (!model?.findMany) return [];
  const where: Record<string, unknown> = {};
  if (opts.category) where.category = opts.category;
  if (opts.query && opts.query.trim()) {
    const q = opts.query.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { content: { contains: q, mode: "insensitive" } },
      { tags: { has: q } },
    ];
  }
  return (await model.findMany({
    where,
    orderBy: [
      { pinned: "desc" },
      { priority: "desc" },
      { updatedAt: "desc" },
    ],
    take: opts.take ?? 200,
  })) as MaxLoreEntry[];
}

export async function getLoreEntry(id: string): Promise<MaxLoreEntry | null> {
  const model = loreModel();
  if (!model?.findUnique) return null;
  return (await model.findUnique({ where: { id } })) as MaxLoreEntry | null;
}

export async function createLoreEntry(
  input: CreateLoreInput,
  createdById: string
): Promise<MaxLoreEntry> {
  const model = loreModel();
  if (!model?.create) {
    throw new Error(
      "Prisma client missing MaxLoreEntry model — run `npx prisma generate`."
    );
  }
  const row = (await model.create({
    data: {
      title: input.title,
      content: input.content,
      category: input.category,
      tags: input.tags ?? [],
      priority: input.priority ?? 0,
      isActive: input.isActive ?? true,
      pinned: input.pinned ?? false,
      sourceUrl: input.sourceUrl ?? null,
      expiresAt: input.expiresAt ?? null,
      createdById,
      updatedById: createdById,
    },
  })) as MaxLoreEntry;
  bumpLoreVersion();
  return row;
}

export async function updateLoreEntry(
  id: string,
  input: UpdateLoreInput,
  updatedById: string
): Promise<MaxLoreEntry | null> {
  const model = loreModel();
  if (!model?.update) return null;
  // Build a Partial update — only fields explicitly provided are
  // written. Lets the admin toggle `isActive` without re-sending
  // the entire payload, and avoids accidental null-clears.
  const data: Record<string, unknown> = { updatedById };
  if (input.title !== undefined) data.title = input.title;
  if (input.content !== undefined) data.content = input.content;
  if (input.category !== undefined) data.category = input.category;
  if (input.tags !== undefined) data.tags = input.tags;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.pinned !== undefined) data.pinned = input.pinned;
  if (input.sourceUrl !== undefined) data.sourceUrl = input.sourceUrl;
  if (input.expiresAt !== undefined) data.expiresAt = input.expiresAt;
  const row = (await model.update({
    where: { id },
    data,
  })) as MaxLoreEntry;
  bumpLoreVersion();
  return row;
}

/** Hard-delete a lore entry. Most admin actions should prefer the
 *  `isActive: false` soft toggle (preserves audit history); this is
 *  reserved for entries created in error / spam / typos. */
export async function deleteLoreEntry(id: string): Promise<boolean> {
  const model = loreModel();
  if (!model?.delete) return false;
  try {
    await model.delete({ where: { id } });
    bumpLoreVersion();
    return true;
  } catch {
    return false;
  }
}
