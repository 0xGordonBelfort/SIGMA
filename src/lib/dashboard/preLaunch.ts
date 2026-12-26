// The dashboard's Pre-launch tab — the pure half: the route contract parsed,
// the writes the founder may sign, the units, the burn status and the refusal
// copy. Isomorphic and side-effect free, so the sub-section stays a renderer
// and a gate can drive these directly.
//
// Founder, 2026-10-17 (docs/pre-launch-marketing-2026-10-17.md §1, §3.6):
// "Open and private are switchable from the dashboard at any time. In public
// mode you can only remove wallets, never add — the hashtag is the only entry.
// In private mode, adding wallets is how the list gets built." On 2026-12-25
// the founder opened adding to both ("whitelist and open should have a search
// bar to search for users to adds"). The chain is
// the authority on membership and the enforced mode (§3.3); the server's rows
// are staging. Everything below keeps those two apart.

import { claimedSliceBps } from "@/lib/marketing/client/curated";
import { BIG_RED_TOTAL_SUPPLY_RAW } from "@/lib/launchpad/bigRed";
import { CLAIM_GRACE_SECS } from "@/lib/marketing/constants";
import { LAUNCH_TOKEN_DECIMALS } from "@/lib/solana/programs";
import type {
  PreLaunchDetailVM,
  PreLaunchMemberStatus,
  PreLaunchMode,
  PreLaunchRowVM,
} from "@/lib/dashboard/types";

/* ── Parsing the route ────────────────────────────────────────────────── */

const MODES: readonly PreLaunchMode[] = ["OPEN", "WHITELIST", "CURATED"];
const STATUSES: readonly PreLaunchMemberStatus[] = ["APPROVED", "REMOVED", "CLEARED"];
const CAMPAIGN_STATUSES = ["REGISTERED", "FUNDED", "CLOSED"] as const;

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}
/** A number, or a numeric string (a BigInt or Decimal the route serialised). */
function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
function bool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}
/** ISO string, or unix seconds / milliseconds → ISO. The contract names the
 *  field, not its encoding, and the chain speaks seconds while Prisma speaks
 *  Dates — accept either rather than mis-time a burn. */
export function toIso(v: unknown): string | null {
  if (typeof v === "string" && v) {
    if (/^\d+$/.test(v)) return toIso(Number(v));
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  }
  return null;
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null;
}

function parseRow(v: unknown): PreLaunchRowVM | null {
  const r = obj(v);
  const wallet = str(r?.wallet);
  if (!r || !wallet) return null;
  const claimed = r.claimedRaw;
  return {
    wallet,
    userId: str(r.userId),
    username: str(r.username),
    avatarUrl: str(r.avatarUrl),
    points: num(r.points),
    desired: oneOf(r.desired, STATUSES),
    onchain: oneOf(r.onchain, STATUSES),
    sliceBps: num(r.sliceBps),
    claimedRaw:
      typeof claimed === "string" && /^\d+$/.test(claimed)
        ? claimed
        : typeof claimed === "number" && Number.isFinite(claimed)
          ? String(Math.trunc(claimed))
          : null,
    source: str(r.source),
  };
}

/** The §3.5 GET body, or null when it is not one (the caller says "couldn't
 *  read", never "empty"). */
export function parsePreLaunchDetail(json: unknown): PreLaunchDetailVM | null {
  const root = obj(json);
  const c = obj(root?.campaign);
  if (!root || !c) return null;
  const id = str(c.id);
  const mode = oneOf(c.mode, MODES);
  const allocationBps = num(c.allocationBps);
  if (!id || !mode || allocationBps === null) return null;
  const g = obj(c.gate);
  const gateMode = oneOf(g?.mode, ["OPEN", "WHITELIST"] as const);
  const cur = obj(c.curated);
  const rows = Array.isArray(root.rows) ? root.rows.map(parseRow).filter((x): x is PreLaunchRowVM => x !== null) : [];
  const pending = Array.isArray(root.pendingMemberWrites)
    ? root.pendingMemberWrites.flatMap((w) => {
        const o = obj(w);
        const wallet = str(o?.wallet);
        const status = oneOf(o?.status, STATUSES);
        return wallet && status ? [{ wallet, status }] : [];
      })
    : [];
  return {
    campaign: {
      id,
      mode,
      hashtag: str(c.hashtag),
      ticker: str(c.ticker) ?? "",
      allocationBps,
      thresholdWallets: num(c.thresholdWallets) ?? 0,
      windowSeconds: num(c.windowSeconds) ?? 0,
      launchAt: toIso(c.launchAt),
      claimEnd: toIso(c.claimEnd),
      status: oneOf(c.status, CAMPAIGN_STATUSES) ?? "REGISTERED",
      founderWallet: str(c.founderWallet),
      gate:
        g && gateMode
          ? { mode: gateMode, approvedCount: num(g.approvedCount) ?? 0, version: num(g.version) ?? 0 }
          : null,
      drift: oneOf(c.drift, ["GATE_NOT_ON_CHAIN", "GATE_MODE_DRIFT"] as const),
      thresholdMet: bool(c.thresholdMet),
      settled: bool(c.settled),
      wouldBeLeaves: num(c.wouldBeLeaves),
      wouldBeCut: num(c.wouldBeCut),
      curated: cur
        ? {
            publishedVersion: num(cur.publishedVersion) ?? 0,
            publishedRoot: str(cur.publishedRoot),
            draftRoot: str(cur.draftRoot),
            unpublished: bool(cur.unpublished) ?? true,
          }
        : null,
    },
    rows,
    pendingMemberWrites: pending,
  };
}

/* ── The enforced mode and the founder's writes ───────────────────────── */

/** The mode the chain enforces: an absent gate is Open at version 0. */
export function enforcedMode(d: PreLaunchDetailVM): "OPEN" | "WHITELIST" {
  return d.campaign.gate?.mode ?? "OPEN";
}

/** The version the next set_marketing_mode must name (compare-and-swap). */
export function expectedGateVersion(d: PreLaunchDetailVM): number {
  return d.campaign.gate?.version ?? 0;
}

export interface OnScreenWrites {
  /** What the founder's transaction(s) carry — every one a wallet this page
   *  is showing, with the status its row shows. */
  writes: { wallet: string; status: PreLaunchMemberStatus }[];
  /** Pending writes the server named that this page will NOT sign: a wallet
   *  not on screen, a status its row does not show, or an approval while the
   *  list runs Open. Shown to the founder, never signed. */
  withheld: { wallet: string; status: PreLaunchMemberStatus; why: string }[];
}

/**
 * The member writes "Save on chain" may sign: the server's pendingMemberWrites
 * INTERSECTED with the rows on screen (§3.3 Trust — "each wallet is an
 * instruction argument in the founder's own signed transaction, built by the
 * dashboard from the list it displays — a compromised or buggy server cannot
 * add a payee").
 *
 * `allowApprovals` is false while the list runs Open, where an approval changes
 * nothing: anybody may earn. One staged there goes out with the list if it
 * turns to Whitelist — except over a removal the chain holds, which is signed
 * as what it is, the removal lifted.
 */
export function memberWritesOnScreen(
  d: PreLaunchDetailVM,
  shown: readonly PreLaunchRowVM[],
  opts: { allowApprovals: boolean; only?: ReadonlySet<string> }
): OnScreenWrites {
  const byWallet = new Map(shown.map((r) => [r.wallet, r]));
  const writes: OnScreenWrites["writes"] = [];
  const withheld: OnScreenWrites["withheld"] = [];
  const seen = new Set<string>();
  for (const w of d.pendingMemberWrites) {
    if (opts.only && !opts.only.has(w.wallet)) continue;
    if (seen.has(w.wallet)) continue;
    seen.add(w.wallet);
    const row = byWallet.get(w.wallet);
    if (!row) {
      withheld.push({ ...w, why: "not on this list" });
      continue;
    }
    if (row.desired !== w.status) {
      withheld.push({ ...w, why: "does not match what this list shows" });
      continue;
    }
    if (w.status === "APPROVED" && !opts.allowApprovals && row.onchain !== "REMOVED") {
      withheld.push({ ...w, why: "the list runs Open, where nobody has to be approved" });
      continue;
    }
    if ((row.onchain ?? "CLEARED") === w.status) continue; // already on chain
    writes.push({ wallet: w.wallet, status: w.status });
  }
  return { writes, withheld };
}

/** What a list still has to have signed: the server's own rule
 *  (preLaunchServer.buildPreLaunchView). In Open an approval waits for nothing,
 *  unless the chain holds the wallet removed. */
export function pendingFor(rows: readonly PreLaunchRowVM[], mode: PreLaunchMode): { wallet: string; status: PreLaunchMemberStatus }[] {
  return rows.flatMap((r) =>
    r.desired && r.desired !== (r.onchain ?? "CLEARED") && (r.desired !== "APPROVED" || mode === "WHITELIST" || r.onchain === "REMOVED")
      ? [{ wallet: r.wallet, status: r.desired }]
      : []
  );
}

/** An Open list as it would start as a Whitelist: whoever has earned stands on
 *  it, unless they were taken off. The route stages the same rows when the
 *  switch is made (PATCH …/pre-launch); this is how they are shown before
 *  anything is saved. */
export function asWhitelist(d: PreLaunchDetailVM): PreLaunchDetailVM {
  const rows = d.rows.map((r) =>
    (r.points ?? 0) > 0 && (r.desired === null || r.desired === "CLEARED") && r.onchain !== "REMOVED" ? { ...r, desired: "APPROVED" as const } : r
  );
  return { ...d, campaign: { ...d.campaign, mode: "WHITELIST" }, rows, pendingMemberWrites: pendingFor(rows, "WHITELIST") };
}

/** How many wallets a whitelist would stand on once `writes` are signed: the
 *  ones the chain has approved, less any being taken off, and the approvals
 *  among them. At none the chain refuses the switch (MarketingWhitelistEmpty). */
export function approvedAfter(d: PreLaunchDetailVM, writes: OnScreenWrites["writes"]): number {
  const on = new Set(d.rows.filter((r) => r.onchain === "APPROVED").map((r) => r.wallet));
  const now = d.campaign.gate?.approvedCount ?? 0;
  return Math.max(0, writes.reduce((n, w) => n + (w.status === "APPROVED" ? 1 : on.has(w.wallet) ? -1 : 0), now));
}

/* ── Units ────────────────────────────────────────────────────────────── */

/** bps → "5%", "0.25%" — derived, never typed (verify-usd-surfaces §8a). */
export function bpsPct(bps: number): string {
  const v = bps / 100;
  if (Number.isInteger(v)) return `${v}%`;
  return `${v.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

/** A slice in both units (founder: "slices of the percentage"; review spec#17c):
 *  "N% of supply · M% of the allocation". */
export function sliceUnits(sliceBps: number, allocationBps: number): string {
  const ofAllocation = allocationBps > 0 ? (sliceBps / allocationBps) * 10_000 : 0;
  return `${bpsPct(sliceBps)} of supply · ${bpsPct(Math.round(ofAllocation))} of the allocation`;
}

/** What a wallet has claimed, as whole bps of supply rounded UP — the floor
 *  its slice can never go below (claims are never taken back). */
export function claimedFloorBps(claimedRaw: string | null, allocationBps: number): number {
  if (!claimedRaw || allocationBps <= 0) return 0;
  const reserved = (BIG_RED_TOTAL_SUPPLY_RAW * BigInt(allocationBps)) / 10_000n;
  return claimedSliceBps(BigInt(claimedRaw), allocationBps, reserved);
}

/** "40.5" (percent of supply) → 4050 bps, or null when it is not a whole
 *  number of bps of at least one. */
export function percentToBps(input: string): number | null {
  const t = input.trim().replace(/%$/, "").trim();
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return Number.isInteger(bps) && bps >= 1 ? bps : null;
}

/** The curve's supply in whole tokens, spelled from the program's constants. */
export const SUPPLY_TOKENS_LABEL = Number(
  BIG_RED_TOTAL_SUPPLY_RAW / 10n ** BigInt(LAUNCH_TOKEN_DECIMALS)
).toLocaleString("en-US");

export function shortWallet(w: string): string {
  return w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w;
}

/** A base58 Solana address by shape (the route decodes it). */
export function looksLikeSolanaWallet(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
}

/* ── The burn, read from the chain's own fields ───────────────────────── */

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * The allocation's fate in one line. O11: both settle paths BURN — an unmet
 * threshold burns the whole extra mint at the window's close (supply is the
 * billion again); a met one burns whatever was not claimed once the 7-day
 * grace after it ends (programs/sigma-launchpad/src/marketing/math.rs
 * `settle_allowed`). Curated latches its zero threshold on the first publish,
 * so an unpublished Curated allocation is the unmet path.
 *
 * EARNING COUNTS AT A SNAPSHOT, NOT BEFORE IT. The threshold latches only on
 * a PUBLISHED snapshot (`threshold_met |= participant_count >=
 * threshold_wallets`), so "unless N wallets have earned by then" promised a
 * rescue the chain does not give: a wallet that earns after the last
 * snapshot before claim_end is never counted. The cadence is fixed now — one
 * X pull a day per tag (X_AUTHORIZATION_SPEC §5.3) and each hashtag
 * campaign publishes right after its tag's pull (§3.10 #20) — so the line
 * names that last daily snapshot as the deadline (integration, 2026-10-17).
 * A publish can still be deferred (the founder's mode not saved on chain, a
 * pull that did not finish); the Meter beside this line says so by name.
 */
export function burnStatus(
  d: Pick<PreLaunchDetailVM["campaign"], "settled" | "thresholdMet" | "claimEnd" | "thresholdWallets" | "mode">,
  nowMs: number
): { tone: "done" | "warn" | "info"; text: string } {
  if (d.settled === null || d.thresholdMet === null) {
    return { tone: "info", text: "Couldn't read the allocation on chain — its burn status is unknown right now." };
  }
  if (d.settled) {
    return d.thresholdMet
      ? { tone: "done", text: "Settled — whatever wasn't claimed was burned." }
      : { tone: "done", text: `Burned — supply is back to ${SUPPLY_TOKENS_LABEL}.` };
  }
  if (!d.claimEnd) return { tone: "info", text: "The allocation's window isn't on chain yet." };
  const end = Date.parse(d.claimEnd);
  const graceEnd = end + CLAIM_GRACE_SECS * 1000;
  if (!d.thresholdMet) {
    if (nowMs >= end) {
      return { tone: "warn", text: "The window closed short, so the whole allocation burns — the burn is sent automatically." };
    }
    return {
      tone: "warn",
      text:
        d.mode === "CURATED"
          ? `Burns at ${formatWhen(d.claimEnd)} unless your slices are published by then.`
          : `Burns at ${formatWhen(d.claimEnd)} unless ${d.thresholdWallets} wallets have earned by the last daily snapshot before then.`,
    };
  }
  if (nowMs >= graceEnd) {
    return { tone: "info", text: "Claims are over — what wasn't claimed burns now; the burn is sent automatically." };
  }
  return {
    tone: "info",
    text: `Claims stay open until ${formatWhen(new Date(graceEnd).toISOString())}; whatever isn't claimed burns then.`,
  };
}

/* ── Refusals, in plain words ─────────────────────────────────────────── */

/**
 * Every code the Pre-launch routes answer with (§3.5), worded for the founder.
 * The client-side refusals of useSigma's writes are already sentences
 * (describeTxError's SELF_DESCRIBING set) and are not repeated here. Null for
 * a code this table does not know — the caller then shows the route's own
 * reason, or the code itself, rather than a guess.
 *
 * `mode` is the list's mode where the caller knows it. One code means two
 * things: NOT_A_PARTICIPANT is the Open removal of a wallet nobody scored or
 * listed, AND a Curated slice edit or removal of a wallet that holds no
 * slice. The Open sentence would tell a curated founder about a hashtag it
 * does not have, so for Curated this answers null and the route's own
 * sentence ("That wallet holds no slice here.") is shown.
 */
export function preLaunchRefusalCopy(code: string | null | undefined, mode?: PreLaunchMode | null): string | null {
  switch (code) {
    case "UNAUTHORIZED":
      return "Sign in again to manage this list.";
    case "BAD_MINT":
      return "That isn't a coin address Sigma recognises.";
    case "NOT_CREATOR":
      return "Only the account that launched this coin can manage its pre-launch marketing.";
    case "NOT_FOUND":
      return "Sigma has no record of this launch.";
    case "SOLANA_ONLY":
      return "Pre-launch marketing lists are Solana-only for now.";
    case "NOT_MIGRATED":
      return "Pre-launch marketing lists aren't available here yet — the database update they need hasn't been applied.";
    case "CHAIN_UNREADABLE":
      return "Couldn't read the allocation on chain right now — try again in a moment.";
    case "NOT_PUBLISHED":
      return "No slices have been published on chain yet.";
    case "SNAPSHOT_VERSION_TAKEN":
      return "Sigma already recorded a different set of slices for that publish. Reload — the page re-checks the chain.";
    case "NO_CAMPAIGN":
      return "No pre-launch marketing campaign is registered for this coin.";
    case "WINDOW_CLOSED":
      return "The window has closed — the list and the slices are frozen with the final snapshot.";
    case "RATE_LIMITED":
      return "Too many changes in a minute — wait a moment and try again.";
    // An older server's refusal: an Open list could only be pruned.
    case "OPEN_MODE_REMOVE_ONLY":
      return "The list runs Open: the hashtag is the only way in — you can remove wallets, not add them.";
    // The participant routes act on the one wallet given (review [9],
    // 2026-10-17): an Open removal must name a participant — the board's
    // scorer wallet, a staged row or a member on chain — else this.
    case "NOT_A_PARTICIPANT":
      return mode === "CURATED"
        ? null
        : "That wallet isn't on this campaign's board or list.";
    // An Undo of a wallet that is not removed (here or on chain) — a second
    // tab already undid it, or the row was never removed.
    case "NOT_REMOVED":
      return "That wallet isn't removed, so there's nothing to undo. Refresh to see the list as it stands.";
    case "MODE_LOCKED":
      return "A founder-curated allocation has no open/whitelist switch — it was fixed when the coin was created.";
    // An older server's refusal of an EMPTY intent flip (the route now starts
    // the whitelist empty — seeded: 0 — for the founder to build). The
    // chain's own refusal of an empty switch is useSigma's, worded there.
    case "WHITELIST_EMPTY":
      return "Sigma wouldn't start an empty whitelist — no wallet has earned under the hashtag yet, so the list stays Open for now.";
    case "SLICE_REQUIRED":
      return "Give the wallet a slice — the share of supply it receives.";
    case "SLICES_EXCEED":
      return "Those slices add up to more than the allocation (claims already paid count too, and are never taken back). Lower a slice.";
    case "SLICE_BELOW_CLAIMED":
      return "That wallet has already claimed more than this — its slice can't go below what it claimed, and it can't be removed.";
    case "FOUNDER_CANNOT_PARTICIPATE":
      return "Your own wallets can't be on your list — the founder never claims from its own allocation.";
    case "NO_WALLET_ON_CHAIN":
      return "That account has no Solana wallet on Sigma yet, so there's nothing to approve. Ask them to set one up, or paste a wallet.";
    case "BAD_WALLET":
    case "INVALID_WALLET":
      return "That isn't a Solana wallet address.";
    case "CURATED_ROOT_MISMATCH":
      return "The slices on chain don't match the slices saved here. Reload — the page checks the chain again — and publish once more if it still differs.";
    case "HASHTAG_TAKEN":
    case "TAKEN":
      return "Another campaign already uses that hashtag — pick another one.";
    case "TICKER_TAKEN":
      return "Another coin already ran a pre-launch campaign for this ticker, and a ticker can carry only one — this allocation can't be registered.";
    case "INVALID_HASHTAG":
    case "FORMAT":
      return "That hashtag isn't one X recognises — use letters, numbers and underscores, with at least one letter.";
    case "ALREADY_REGISTERED":
      return "A campaign is already registered for this coin — reload to see it.";
    case "NO_ALLOCATION":
      return "This coin has no pre-launch marketing allocation on chain.";
    default:
      return null;
  }
}

/** "7 days" / "36 hours" — the window as the composer states it. */
export function windowLabel(seconds: number): string {
  if (seconds <= 0) return "—";
  if (seconds % 86_400 === 0) {
    const d = seconds / 86_400;
    return `${d} ${d === 1 ? "day" : "days"}`;
  }
  const h = Math.round(seconds / 3_600);
  return `${h} ${h === 1 ? "hour" : "hours"}`;
}
