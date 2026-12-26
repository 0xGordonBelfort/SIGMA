// The dashboard's Pre-launch tab — the routes it calls, behind one interface,
// with a DEMO twin so /dashboard-preview can be reviewed without a session.
//
// The route contract is docs/pre-launch-marketing-2026-10-17.md §3.5 (built by
// the server part): creator-only, 401 / 400 BAD_MINT / 403 NOT_CREATOR / 404 /
// 409 NO_CAMPAIGN, Solana only, writes 409 WINDOW_CLOSED from claim_end.
// Every write here is STAGING — a MarketingParticipant row or the campaign's
// intent. Nothing on chain moves through this file: the member writes, the
// mode switch and the curated publish are the founder's own signatures
// (useSigma), built from what the page displays.
//
// After every write the caller re-reads the GET. The route's write responses
// are not parsed for state on purpose: one reader (`parsePreLaunchDetail`), one
// truth, and a write that answered oddly cannot leave the page showing
// something the server does not hold.

import type { PreLaunchDetailVM, PreLaunchMemberStatus, PreLaunchRowVM } from "@/lib/dashboard/types";
import type { MarketingSlice } from "@/lib/solana/launchSplit";
import { asWhitelist, enforcedMode, expectedGateVersion, memberWritesOnScreen, parsePreLaunchDetail, pendingFor } from "@/lib/dashboard/preLaunch";

export type PreLaunchLoad =
  | { kind: "ok"; detail: PreLaunchDetailVM }
  | { kind: "no-campaign" }
  | { kind: "error"; code: string; message: string | null; status: number };

export type PreLaunchWrite =
  | { ok: true }
  | { ok: false; code: string; message: string | null; status: number };

/** The three writes only the founder's wallet can make. */
export interface PreLaunchSigns {
  members(writes: readonly { wallet: string; status: PreLaunchMemberStatus }[]): Promise<{ written: number; signatures: number }>;
  mode(mode: "OPEN" | "WHITELIST", expectedVersion: number): Promise<void>;
  /** Answers with the publish's signature. */
  slices(slices: readonly MarketingSlice[]): Promise<string>;
}

export interface PreLaunchApi {
  /** True for the fixture twin: nothing is fetched and nothing can be signed. */
  readonly demo: boolean;
  /** The fixture twin answering in the chain's place, so that a sample list can
   *  be walked to its end with nothing sent. The phone's drawer asks for it;
   *  the desktop's section keeps every signature off on a demo. */
  readonly rehearsal?: PreLaunchSigns;
  load(): Promise<PreLaunchLoad>;
  /** PATCH …/pre-launch { mode } — the founder's INTENT. */
  setIntent(mode: "OPEN" | "WHITELIST"): Promise<PreLaunchWrite>;
  /** POST …/participants { userId? | wallet?, sliceBps? }. `who` is for the
   *  fixture twin alone, which has nobody to look a picked account up in. */
  add(
    body: { userId?: string; wallet?: string; sliceBps?: number },
    who?: { username: string; avatarUrl: string | null }
  ): Promise<PreLaunchWrite>;
  /** DELETE …/participants/[wallet] → REMOVED. */
  remove(wallet: string): Promise<PreLaunchWrite>;
  /** PATCH …/participants/[wallet] { sliceBps } | { status: "CLEARED" }. */
  patch(wallet: string, body: { sliceBps: number } | { status: "CLEARED" }): Promise<PreLaunchWrite>;
  /** POST …/pre-launch/register { hashtag } — recovery for an on-chain
   *  allocation with no campaign, until claim_end. `null` for a
   *  founder-curated allocation: the route reads the shape from the chain and
   *  registers it CURATED with no hashtag (founder §5.11, built 2026-10-17);
   *  its slices are then added and published on the dashboard. */
  register(hashtag: string | null): Promise<PreLaunchWrite>;
  /** POST …/pre-launch/curated/record { signature } — idempotent; the GET runs
   *  the same reconcile, so a failure here loses nothing on chain. */
  recordCurated(signature: string): Promise<PreLaunchWrite>;
}

async function readError(res: Response): Promise<{ code: string; message: string | null }> {
  const body = (await res.json().catch(() => null)) as
    | { code?: unknown; error?: unknown; reason?: unknown; message?: unknown }
    | null;
  const code =
    typeof body?.code === "string"
      ? body.code
      : typeof body?.error === "string" && /^[A-Z_]+$/.test(body.error)
        ? body.error
        : res.status === 401
          ? "UNAUTHORIZED"
          : res.status === 403
            ? "NOT_CREATOR"
            : res.status === 404
              ? "NOT_FOUND"
              : res.status === 429
                ? "RATE_LIMITED"
                : `HTTP_${res.status}`;
  const message =
    typeof body?.reason === "string"
      ? body.reason
      : typeof body?.message === "string"
        ? body.message
        : typeof body?.error === "string" && !/^[A-Z_]+$/.test(body.error)
          ? body.error
          : null;
  return { code, message };
}

/** The real thing: the §3.5 routes. */
export function preLaunchApiFor(mint: string): PreLaunchApi {
  const base = `/api/launchpad/${encodeURIComponent(mint)}/pre-launch`;
  const send = async (url: string, init: RequestInit): Promise<PreLaunchWrite> => {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: init.body ? { "content-type": "application/json" } : undefined,
      });
    } catch (e) {
      return { ok: false, code: "NETWORK", message: (e as Error).message, status: 0 };
    }
    if (res.ok) return { ok: true };
    return { ok: false, status: res.status, ...(await readError(res)) };
  };
  return {
    demo: false,
    async load() {
      let res: Response;
      try {
        res = await fetch(base, { cache: "no-store", credentials: "same-origin" });
      } catch (e) {
        return { kind: "error", code: "NETWORK", message: (e as Error).message, status: 0 };
      }
      if (!res.ok) {
        const err = await readError(res);
        if (res.status === 409 && err.code === "NO_CAMPAIGN") return { kind: "no-campaign" };
        return { kind: "error", status: res.status, ...err };
      }
      const detail = parsePreLaunchDetail(await res.json().catch(() => null));
      return detail
        ? { kind: "ok", detail }
        : { kind: "error", code: "BAD_RESPONSE", message: null, status: res.status };
    },
    setIntent: (mode) => send(base, { method: "PATCH", body: JSON.stringify({ mode }) }),
    add: (body) => send(`${base}/participants`, { method: "POST", body: JSON.stringify(body) }),
    remove: (wallet) => send(`${base}/participants/${encodeURIComponent(wallet)}`, { method: "DELETE" }),
    patch: (wallet, body) =>
      send(`${base}/participants/${encodeURIComponent(wallet)}`, { method: "PATCH", body: JSON.stringify(body) }),
    register: (hashtag) =>
      send(`${base}/register`, { method: "POST", body: JSON.stringify(hashtag === null ? {} : { hashtag }) }),
    recordCurated: (signature) => send(`${base}/curated/record`, { method: "POST", body: JSON.stringify({ signature }) }),
  };
}

/**
 * Open to Whitelist in one go, for a page that saves nothing before its slide
 * (the phone's; founder, 2026-12-25: "that way no one accidentally saves
 * changes they don't want").
 *
 * The intent goes first, because the route stages the approvals with it; then
 * the founder signs the list, and the switch. `shown` is the list as it was
 * drawn (asWhitelist): somebody who earned since is staged and not signed for.
 *
 * Between the intent and the switch the daily run publishes nothing (poll.ts
 * gateDrift), so a list is never left there: whatever stops this puts the
 * intent back, unless the chain says the switch landed after all.
 */
export async function turnOnWhitelist({ api, signs, shown }: { api: PreLaunchApi; signs: PreLaunchSigns; shown: readonly PreLaunchRowVM[] }): Promise<PreLaunchWrite> {
  const staged = await api.setIntent("WHITELIST");
  if (!staged.ok) return staged;
  try {
    const now = await api.load();
    if (now.kind !== "ok") throw new Error("Couldn't read the list again, so it stays open. Try again in a moment.");
    const { writes } = memberWritesOnScreen(now.detail, shown, { allowApprovals: true });
    if (writes.length > 0) await signs.members(writes);
    if (enforcedMode(now.detail) !== "WHITELIST") await signs.mode("WHITELIST", expectedGateVersion(now.detail));
  } catch (e) {
    const at = await api.load();
    if (at.kind === "ok" && enforcedMode(at.detail) === "WHITELIST") return { ok: true };
    await api.setIntent("OPEN");
    throw e;
  }
  return { ok: true };
}

/* ── The demo twin (DEMO_MODE fixtures only) ──────────────────────────────
 * Staging edits apply to an in-memory copy so the founder can review every
 * flow on /dashboard-preview — the seeded review, the pending-changes bar,
 * a slice edit — and nothing persists or is signed. The section disables
 * every signature on a demo api. */

/** A made-up wallet for an account put on a sample's list, the same one every
 *  time. */
function sampleWallet(userId: string): string {
  const letters = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let h = 2166136261;
  let out = "";
  for (let i = 0; i < 44; i += 1) {
    h = Math.imul(h ^ userId.charCodeAt(i % userId.length) ^ i, 16777619);
    out += letters[(h >>> 16) % letters.length];
  }
  return out;
}

export function demoPreLaunchApi(initial: PreLaunchDetailVM): PreLaunchApi {
  let d: PreLaunchDetailVM = structuredClone(initial);
  const commit = (all: PreLaunchRowVM[], campaign: Partial<PreLaunchDetailVM["campaign"]> = {}) => {
    // The GET's own rule: added and taken off again is nobody's row.
    const rows = all.filter((r) => r.desired !== "CLEARED" || !!r.points || (r.onchain ?? "CLEARED") !== "CLEARED");
    const next = { ...d.campaign, ...campaign };
    // A staged slice edit is a draft until the founder publishes it.
    if (next.mode === "CURATED" && next.curated) next.curated = { ...next.curated, unpublished: true };
    d = { ...d, campaign: next, rows, pendingMemberWrites: next.mode === "CURATED" ? [] : pendingFor(rows, next.mode) };
  };
  const ok: PreLaunchWrite = { ok: true };
  const no = (code: string): PreLaunchWrite => ({ ok: false, code, message: null, status: 409 });
  return {
    demo: true,
    async load() {
      return { kind: "ok", detail: structuredClone(d) };
    },
    async setIntent(mode) {
      if (d.campaign.mode === "CURATED") return no("MODE_LOCKED");
      // The route's own answer, mirrored (PATCH …/pre-launch): it never
      // refuses an empty whitelist any more (review [12], 2026-10-17 — "Open
      // and private are switchable from the dashboard at any time"), and the
      // drift it reports is poll.ts gateDrift(intent, gate) — whitelist chosen
      // while the chain runs Open is GATE_NOT_ON_CHAIN, Open chosen while the
      // chain enforces a whitelist is GATE_MODE_DRIFT, agreement is null.
      const enforced = d.campaign.gate?.mode ?? "OPEN";
      const drift =
        mode === "WHITELIST" && enforced !== "WHITELIST"
          ? ("GATE_NOT_ON_CHAIN" as const)
          : mode === "OPEN" && enforced !== "OPEN"
            ? ("GATE_MODE_DRIFT" as const)
            : null;
      if (mode === "WHITELIST" && d.campaign.mode === "OPEN") {
        // The route seeds the current Open leaves as APPROVED for review,
        // unless the founder already staged them (a removed row stays
        // removed) — and with nobody earned yet it seeds nothing (seeded: 0)
        // and still commits the flip, for the founder to build the list.
        commit(asWhitelist(d).rows, { mode, drift });
        return ok;
      }
      commit(d.rows, { mode, drift });
      return ok;
    },
    async add(body, who) {
      if (d.campaign.mode === "CURATED" && !body.sliceBps) return no("SLICE_REQUIRED");
      const wallet = body.wallet ?? sampleWallet(body.userId ?? "x");
      if (d.rows.some((r) => r.wallet === wallet && r.desired === "APPROVED")) return ok;
      const row: PreLaunchRowVM = {
        wallet,
        userId: body.userId ?? null,
        username: who?.username ?? (body.userId ? body.userId.replace(/^demo-/, "") : null),
        avatarUrl: who?.avatarUrl ?? null,
        points: d.campaign.mode === "CURATED" ? null : (d.rows.find((r) => r.wallet === wallet)?.points ?? 0),
        desired: "APPROVED",
        onchain: d.rows.find((r) => r.wallet === wallet)?.onchain ?? null,
        sliceBps: body.sliceBps ?? null,
        claimedRaw: null,
        source: "list",
      };
      commit([...d.rows.filter((r) => r.wallet !== wallet), row]);
      return ok;
    },
    async remove(wallet) {
      const row = d.rows.find((r) => r.wallet === wallet);
      if (!row) return no("NOT_FOUND");
      if (d.campaign.mode === "CURATED" && row.claimedRaw && row.claimedRaw !== "0") return no("SLICE_BELOW_CLAIMED");
      commit(
        d.campaign.mode === "CURATED"
          ? d.rows.map((r) => (r.wallet === wallet ? { ...r, desired: "REMOVED" as const, sliceBps: null } : r))
          : d.rows.map((r) =>
              r.wallet === wallet ? { ...r, desired: r.desired === "APPROVED" && (r.onchain ?? "CLEARED") === "CLEARED" && !r.points ? ("CLEARED" as const) : ("REMOVED" as const) } : r
            )
      );
      return ok;
    },
    async patch(wallet, body) {
      commit(
        d.rows.map((r) =>
          r.wallet !== wallet ? r : "sliceBps" in body ? { ...r, sliceBps: body.sliceBps } : { ...r, desired: "CLEARED" as const }
        )
      );
      return ok;
    },
    async register() {
      return no("ALREADY_REGISTERED");
    },
    async recordCurated() {
      return ok;
    },
    rehearsal: {
      async members(writes) {
        await asLongAsAChain();
        const to = new Map(writes.map((w) => [w.wallet, w.status]));
        const rows = d.rows.map((r) => {
          const status = to.get(r.wallet);
          return status ? { ...r, onchain: status === "CLEARED" ? null : status } : r;
        });
        const gate = d.campaign.gate;
        // The planner's rule (poll.planModeLeaves): a wallet with nothing earned
        // is paid nothing, on the list or not.
        const inNow = rows.filter((r) => (r.points ?? 0) > 0 && (gate?.mode === "WHITELIST" ? r.onchain === "APPROVED" : r.onchain !== "REMOVED")).length;
        commit(rows, { wouldBeLeaves: inNow, ...(gate ? { gate: { ...gate, approvedCount: approvedOn(rows) } } : {}) });
        return { written: to.size, signatures: 1 };
      },
      async mode(mode) {
        await asLongAsAChain();
        commit(d.rows, {
          gate: { mode, approvedCount: approvedOn(d.rows), version: (d.campaign.gate?.version ?? 0) + 1 },
          drift: d.campaign.mode === mode ? null : "GATE_MODE_DRIFT",
        });
      },
      async slices() {
        await asLongAsAChain();
        const cur = d.campaign.curated;
        d = { ...d, campaign: { ...d.campaign, curated: { publishedRoot: null, draftRoot: null, ...cur, publishedVersion: (cur?.publishedVersion ?? 0) + 1, unpublished: false } } };
        return "sample";
      },
    },
  };
}

/** About what a signature takes. */
const asLongAsAChain = () => new Promise<void>((done) => setTimeout(done, 900));
const approvedOn = (rows: readonly PreLaunchRowVM[]) => rows.filter((r) => r.onchain === "APPROVED").length;
