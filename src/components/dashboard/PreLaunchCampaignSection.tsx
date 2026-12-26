"use client";

// PreLaunchCampaignSection — one launch's pre-launch marketing list, inside the
// Managed lists box's Pre-launch tab.
//
// Founder, 2026-10-17: "Inside Pre-Launch, each contract the creator owns gets
// its own sub-section for adding and removing participant wallets. If a
// creator has multiple contracts, each has a separate list." … "Open and
// private are switchable from the dashboard at any time. In public mode you
// can only remove wallets, never add — the hashtag is the only entry. In
// private mode, adding wallets is how the list gets built." … "Founder-curated
// skips both the threshold and the open-private toggle since it's a direct
// allocation." Built to docs/pre-launch-marketing-2026-10-17.md §3.6 (revision
// 2): there is no prepare/confirm — the page builds every on-chain write from
// what it DISPLAYS and the founder signs it.
//
// TWO KINDS OF WRITE, NEVER CONFUSED.
//   • Staging (the §3.5 routes, src/lib/dashboard/preLaunchClient.ts): the
//     campaign's intended mode, MarketingParticipant rows, the slices. The
//     server's record; it pays nobody.
//   • The chain (useSigma — the founder's signature): set_marketing_member,
//     set_marketing_mode (compare-and-swap on the gate version) and
//     publish_curated_snapshot. The chain is the authority on who can claim.
// After every write the page re-reads the GET, so what it shows is always the
// server's staging beside the chain's state — and the gap between them is the
// "N changes not saved on chain" line.
//
// ⚠️ NOTHING IS SIGNED BUT WHAT IS ON SCREEN. "Save on chain" carries the
// server's pendingMemberWrites INTERSECTED with the rows this list renders
// (memberWritesOnScreen), each with the status its row shows — a server that
// named an extra wallet cannot get it into the founder's transaction (§3.3
// Trust). While the list runs Open no approval is ever signed: "in public mode
// you can only remove wallets, never add".

import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Flame,
  Info,
  Lock,
  Undo2,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TokenArt } from "@/components/ui/TokenArt";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { describeTxError } from "@/lib/solana/describeTxError";
import { curatedSlicesRefusal, type MarketingSlice } from "@/lib/solana/launchSplit";
import { displayHashtag, inspectHashtag } from "@/lib/marketing/hashtag";
import { MAX_SNAPSHOT_LEAVES, MEMBER_WRITES_PER_TX } from "@/lib/marketing/constants";
import type {
  CreatorLaunchVM,
  PreLaunchDetailVM,
  PreLaunchRowVM,
} from "@/lib/dashboard/types";
import { turnOnWhitelist, type PreLaunchApi, type PreLaunchLoad, type PreLaunchSigns, type PreLaunchWrite } from "@/lib/dashboard/preLaunchClient";
import {
  SUPPLY_TOKENS_LABEL,
  approvedAfter,
  bpsPct,
  burnStatus,
  claimedFloorBps,
  enforcedMode,
  expectedGateVersion,
  formatWhen,
  looksLikeSolanaWallet,
  memberWritesOnScreen,
  percentToBps,
  preLaunchRefusalCopy,
  shortWallet,
  sliceUnits,
  windowLabel,
} from "@/lib/dashboard/preLaunch";
import { AccountPicker, SquareAvatar, type SearchUser } from "./AccountPicker";

/** What the page load already knows, before the GET — enough for the header. */
export interface PreLaunchSummary {
  allocationBps: number;
  windowSeconds: number;
  thresholdWallets: number;
  claimEnd: string | null;
  /** UNREGISTERED: an allocation found on chain with no campaign row. */
  status: "REGISTERED" | "FUNDED" | "CLOSED" | "UNREGISTERED";
  /** Known only for an allocation read from the chain (threshold 0 ⇔ curated). */
  curated: boolean | null;
}

const CARD_INNER = "rounded-xl border border-[#232723] bg-[#111311]";
const ROW = "flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors duration-150 hover:bg-[#1e221e]";
const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2b302b] bg-[#1e221e] px-2.5 text-[12px] font-bold text-white transition-colors hover:border-[#3a413a] disabled:cursor-not-allowed disabled:opacity-40";
const BTN_PRIMARY =
  "inline-flex h-8 items-center gap-1.5 rounded-lg bg-green-400 px-3 text-[12px] font-bold text-green-950 transition-colors hover:bg-green-300 disabled:cursor-not-allowed disabled:opacity-40";
const LINK_BTN =
  "shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] font-bold text-ink-400 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-40";

const STATUS_LABEL: Record<PreLaunchSummary["status"], string> = {
  REGISTERED: "Awaiting chain",
  FUNDED: "On chain",
  CLOSED: "Closed",
  UNREGISTERED: "Not registered",
};

/** What a step came back with. `short` is the phone's own wording of it, null
 *  where its drawer shows the thing itself and says nothing. */
export type Notice = { kind: "ok" | "err" | "info"; text: string; short?: string | null } | null;
type MemberWrite = { wallet: string; status: "APPROVED" | "REMOVED" | "CLEARED" };
const NOT_A_MINT: Notice = { kind: "err", text: "This launch's address is not a Solana mint." };

/** A chain write's failure, in the founder's words. The pre-prompt refusals
 *  of useSigma are sentences already (describeTxError's SELF_DESCRIBING set);
 *  a member run that stopped part-way keeps its "N of M were saved" lead. */
function describeChainError(e: unknown): string {
  if (e instanceof NoWalletError) return "Connect your wallet to sign.";
  if (e instanceof TxError || (e && typeof e === "object" && "code" in e && "message" in e)) {
    const err = e as TxError;
    const text = describeTxError(err);
    const partial = /^(\d+ of \d+ changes were saved on chain before this one failed)/.exec(err.message);
    return partial && !text.startsWith(partial[1]) ? `${partial[1]}. ${text}` : text;
  }
  return e instanceof Error ? e.message : String(e);
}

function isStale(e: unknown): boolean {
  const err = e as Partial<TxError> | null;
  return err?.code === "GATE_STALE" || err?.programError?.name === "MarketingGateStale";
}

/** `mode` lets a code that means two things read right for this list
 *  (NOT_A_PARTICIPANT — preLaunchRefusalCopy). */
function routeError(r: Extract<PreLaunchWrite, { ok: false }>, mode?: PreLaunchDetailVM["campaign"]["mode"]): string {
  return preLaunchRefusalCopy(r.code, mode) ?? r.message ?? `That didn't save (${r.code}).`;
}

/* ══ The engine ═════════════════════════════════════════════════════════
 * What a list holds, why its founder cannot change or sign it right now, and
 * the one runner every change goes through. This section draws it for a desktop
 * and components/rewards/phone/PreLaunch.tsx for a phone; nothing about who may
 * do what is decided in either drawing. */

export function usePreLaunchList({
  mint,
  api,
  open,
  initialLoad = null,
  rehearse = false,
}: {
  mint: string;
  api: PreLaunchApi;
  /** The list is on screen: read it. */
  open: boolean;
  initialLoad?: PreLaunchLoad | null;
  /** A sample answers its own signatures (PreLaunchApi.rehearsal). */
  rehearse?: boolean;
}) {
  const sigma = useSigma();
  const [load, setLoad] = useState<PreLaunchLoad | null>(initialLoad);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const reload = useCallback(async (): Promise<PreLaunchDetailVM | null> => {
    setLoading(true);
    try {
      const next = await api.load();
      setLoad(next);
      return next.kind === "ok" ? next.detail : null;
    } catch (e) {
      // Never leave `load` null on a throw: the read-on-expand effect would
      // fire again at once, forever.
      setLoad({ kind: "error", code: "UNKNOWN", message: (e as Error).message, status: 0 });
      return null;
    } finally {
      setLoading(false);
    }
  }, [api]);

  // Read on expand, never before: the GET reads the chain, and a creator with
  // ten launches should not pay ten chain reads to see a list of names.
  useEffect(() => {
    if (open && load === null && !loading) void reload();
  }, [open, load, loading, reload]);

  const detail = load?.kind === "ok" ? load.detail : null;
  const c = detail?.campaign ?? null;
  const nowMs = Date.now();
  const closed = !!c?.claimEnd && nowMs >= Date.parse(c.claimEnd);
  const frozen = closed || c?.settled === true;
  const rehearsal = rehearse ? (api.rehearsal ?? null) : null;

  /** Why the founder cannot sign right now, or null. Checked BEFORE every
   *  signature — the program accepts only allocation.founder. */
  const signBlock: string | null = !c
    ? "Still reading the list."
    : api.demo && !rehearsal
      ? "Preview data — nothing on chain to sign."
      : c.settled
        ? "This allocation has been settled — nothing more can change."
        : closed
          ? "The window has closed — the list and the slices are frozen with the final snapshot."
          : rehearsal
            ? null
            : !c.founderWallet
              ? "The allocation isn't readable on chain yet, so there's no founder wallet to sign with. Refresh in a moment."
              : sigma.walletAddress !== c.founderWallet
                ? `Connect ${shortWallet(c.founderWallet)} to save on chain.`
                : null;
  const stageBlock: string | null = !c
    ? "Still reading the list."
    : c.settled
      ? "This allocation has been settled — nothing more can change."
      : closed
        ? "The window has closed — the list and the slices are frozen with the final snapshot."
        : null;

  const mintPk = useMemo(() => {
    try {
      return new PublicKey(mint);
    } catch {
      return null;
    }
  }, [mint]);

  /** The founder's signatures; null for an address that is no Solana mint. */
  const signs = useMemo<PreLaunchSigns | null>(() => {
    if (rehearsal) return rehearsal;
    if (!mintPk) return null;
    return {
      members: async (writes) => {
        const r = await sigma.setMarketingMembers(mintPk, [...writes]);
        return { written: r.written, signatures: r.signatures.length };
      },
      mode: async (mode, expectedVersion) => {
        await sigma.setMarketingMode(mintPk, { expectedVersion, mode });
      },
      slices: async (slices) => (await sigma.publishCuratedSnapshot(mintPk, [...slices])).signature,
    };
  }, [rehearsal, mintPk, sigma]);

  /** Run one step; every path ends in a re-read. */
  const run = useCallback(
    async (key: string, fn: () => Promise<Notice | void>) => {
      setBusy(key);
      setNotice(null);
      try {
        const n = await fn();
        if (n) setNotice(n);
      } catch (e) {
        if (isStale(e)) {
          setNotice({
            kind: "err",
            text: "The list's mode changed on chain since this page loaded. It has been re-read — check it and choose again.",
          });
        } else {
          setNotice({ kind: "err", text: describeChainError(e) });
        }
      } finally {
        setBusy(null);
        await reload();
      }
    },
    [reload]
  );

  /** Sign member writes the founder is looking at. */
  const signMembers = useCallback(
    async (writes: MemberWrite[]): Promise<Notice> => {
      if (writes.length === 0) return null;
      if (signBlock) return { kind: "info", text: `Saved here, not on chain yet. ${signBlock}`, short: signBlock };
      if (!signs) return NOT_A_MINT;
      const r = await signs.members(writes);
      return {
        kind: "ok",
        text: `Saved on chain — ${r.written} ${r.written === 1 ? "change" : "changes"} in ${r.signatures} ${
          r.signatures === 1 ? "signature" : "signatures"
        }.`,
        short: "Saved",
      };
    },
    [signBlock, signs]
  );

  return { load, loading, detail, busy, notice, setNotice, nowMs, frozen, signBlock, stageBlock, signs, run, reload, signMembers };
}

export type PreLaunchList = ReturnType<typeof usePreLaunchList>;
/** A list once it has been read, and the server's side of it. */
export type ReadList = Pick<PreLaunchList, "run" | "reload" | "signBlock" | "signs" | "signMembers"> & {
  detail: PreLaunchDetailVM;
  api: PreLaunchApi;
};

/** What can be done to an Open or Whitelist list as a whole, from what the list
 *  shows now. */
export function campaignSteps({ detail, api, run, reload, signBlock, signs }: ReadList) {
  const c = detail.campaign;
  const intent = c.mode;
  const enforced = enforcedMode(detail);

  /* ── Open → Whitelist, step 2: write the reviewed list, then flip. ── */
  const saveAndSwitchToWhitelist = () =>
    run("switch", async () => {
      if (signBlock) return { kind: "info", text: signBlock };
      if (!signs) return NOT_A_MINT;
      const { writes } = memberWritesOnScreen(detail, detail.rows, { allowApprovals: true });
      if (writes.length > 0) await signs.members(writes);
      await signs.mode("WHITELIST", expectedGateVersion(detail));
      return { kind: "ok", text: "Whitelist is on — from now the chain pays only the wallets approved here.", short: "Whitelist is on" };
    });

  /* ── Whitelist → Open: the chain first (when it enforces a whitelist), then
     the intent, so the page never claims Open while the chain says otherwise. */
  const switchToOpen = () =>
    run("switch", async () => {
      if (enforced === "WHITELIST") {
        if (signBlock) return { kind: "info", text: signBlock };
        if (!signs) return NOT_A_MINT;
        await signs.mode("OPEN", expectedGateVersion(detail));
      }
      const r = await api.setIntent("OPEN");
      if (!r.ok) return { kind: "err", text: routeError(r, intent) };
      return { kind: "ok", text: "The list runs Open — anyone tagging the hashtag who connects X can earn.", short: "Open to everyone" };
    });

  /* ── Open → Whitelist, step 1: the intent; the server seeds the current Open
     leaves as APPROVED for the founder to review (review spec#5). ── */
  const startWhitelist = () =>
    run("intent", async () => {
      // The intent alone stops the Open snapshots (the poll publishes only
      // when intent and gate agree), and only the founder's signature can
      // finish the switch — so a founder who cannot sign is told first, and
      // the list stays Open rather than stalling half-switched.
      if (signBlock && !api.demo) {
        return {
          kind: "info",
          text: `${signBlock} Switching to Whitelist ends with your signature, so the list stays Open until you can sign.`,
          short: signBlock,
        };
      }
      const r = await api.setIntent("WHITELIST");
      if (!r.ok) return { kind: "err", text: routeError(r, intent) };
      // AN EMPTY START IS A START (review fix, 2026-10-17: "switchable from
      // the dashboard at any time"). With nobody earned yet the server seeds
      // nothing (seeded: 0, drift GATE_NOT_ON_CHAIN) and the list below opens
      // empty with its add controls — the founder builds it, then saves it on
      // chain; the chain switch itself waits for one approved wallet
      // (useSigma.setMarketingMode refuses an empty whitelist before the
      // prompt). Read back rather than parsed from the write (one reader).
      const fresh = await reload();
      const seeded = fresh ? fresh.rows.filter((x) => x.desired === "APPROVED").length : null;
      return {
        kind: "info",
        text:
          seeded === 0
            ? "Whitelist chosen. Nobody has earned under the hashtag yet, so the list starts empty — add at least one wallet, then save on chain. Until then the chain runs it Open and nothing is published."
            : "Review the list below — it starts from the wallets that earned under the hashtag. Nothing changes on chain until you save it.",
        short: null,
      };
    });

  /* ── Open → Whitelist, both steps in one, for a drawing that saves nothing
     before its slide: `detail` is the list as it would start (asWhitelist). ── */
  const startAndSwitchToWhitelist = () =>
    run("switch", async () => {
      if (signBlock) return { kind: "info", text: signBlock };
      if (!signs) return NOT_A_MINT;
      const r = await turnOnWhitelist({ api, signs, shown: detail.rows });
      if (!r.ok) return { kind: "err", text: routeError(r, "OPEN") };
      return { kind: "ok", text: "Whitelist is on — from now the chain pays only the wallets approved here.", short: "Whitelist is on" };
    });

  const keepIntent = (mode: "OPEN" | "WHITELIST") =>
    run("intent", async () => {
      const r = await api.setIntent(mode);
      if (!r.ok) return { kind: "err", text: routeError(r, intent) };
    });

  const switchChainTo = (mode: "OPEN" | "WHITELIST") =>
    mode === "WHITELIST"
      ? saveAndSwitchToWhitelist()
      : run("switch", async () => {
          if (signBlock) return { kind: "info", text: signBlock };
          if (!signs) return NOT_A_MINT;
          await signs.mode("OPEN", expectedGateVersion(detail));
          return { kind: "ok", text: "The chain now runs this list Open, matching your choice.", short: "Open to everyone" };
        });

  const pending =
    intent === "CURATED"
      ? { writes: [], withheld: [] }
      : memberWritesOnScreen(detail, detail.rows, { allowApprovals: intent === "WHITELIST" });
  const signatures = Math.ceil(pending.writes.length / MEMBER_WRITES_PER_TX);
  // The wallets a whitelist switch would stand on. Zero → the chain refuses it,
  // so the banner asks for a wallet instead.
  const approvable = approvedAfter(detail, pending.writes);

  return {
    intent,
    enforced,
    saveAndSwitchToWhitelist,
    startAndSwitchToWhitelist,
    switchToOpen,
    startWhitelist,
    keepIntent,
    switchChainTo,
    pending,
    signatures,
    approvable,
  };
}

/** A change to one wallet of an Open or Whitelist list. */
export function memberSteps({ detail, run, reload, signMembers }: ReadList) {
  const intent = detail.campaign.mode;

  /** Open: a removal (or its undo) is staged, then signed at once for the
   *  wallets it touched — "member REMOVED on chain — immediate". */
  const stageThenSign = (key: string, row: PreLaunchRowVM, stage: () => Promise<PreLaunchWrite>) =>
    run(key, async () => {
      const r = await stage();
      if (!r.ok) return { kind: "err", text: routeError(r, intent) };
      const fresh = await reload();
      if (!fresh) return null;
      const touched = new Set(
        fresh.rows.filter((x) => (row.userId ? x.userId === row.userId : x.wallet === row.wallet)).map((x) => x.wallet)
      );
      const { writes } = memberWritesOnScreen(fresh, fresh.rows, { allowApprovals: false, only: touched });
      return signMembers(writes);
    });

  const stageOnly = (key: string, stage: () => Promise<PreLaunchWrite>, okText?: string) =>
    run(key, async () => {
      const r = await stage();
      if (!r.ok) return { kind: "err", text: routeError(r, intent) };
      return okText ? { kind: "info", text: okText, short: null } : null;
    });

  return { stageThenSign, stageOnly };
}

/** A founder-curated allocation as it stands: who holds a slice, what is given
 *  out, and whether it could be published as it is. */
export function curatedPlan(detail: PreLaunchDetailVM) {
  const c = detail.campaign;
  const slices = detail.rows.filter((r) => r.desired === "APPROVED" && (r.sliceBps ?? 0) > 0);
  // Wallets that claimed and hold no slice on this list: what they took is
  // sunk (no clawback) and counts against the allocation, so they are shown.
  const claimedNoSlice = detail.rows.filter(
    (r) => !slices.includes(r) && claimedFloorBps(r.claimedRaw, c.allocationBps) > 0
  );
  const total = slices.reduce((n, r) => n + (r.sliceBps ?? 0), 0);
  const marketingSlices: MarketingSlice[] = slices.map((r) => ({
    wallet: r.wallet,
    points: r.sliceBps ?? 0,
    ...(r.username ? { handle: r.username } : {}),
  }));
  // The pipeline's own rule, client-side, before any prompt (planCuratedPublish
  // re-runs it with what has been claimed when the founder signs).
  const shapeRefusal = curatedSlicesRefusal("solana", c.allocationBps, marketingSlices, c.founderWallet);
  const cur = c.curated;
  const neverPublished = !cur || cur.publishedVersion === 0;
  const unpublished = neverPublished || cur.unpublished;
  return { slices, claimedNoSlice, total, marketingSlices, shapeRefusal, neverPublished, unpublished };
}

/** A change to one slice, and the publish. */
export function curatedSteps({ api, run, signBlock, signs }: ReadList, plan: ReturnType<typeof curatedPlan>) {
  const { slices, marketingSlices, shapeRefusal } = plan;
  const stage = (key: string, fn: () => Promise<PreLaunchWrite>, okText?: string) =>
    run(key, async () => {
      const r = await fn();
      if (!r.ok) return { kind: "err", text: routeError(r, "CURATED") };
      return okText ? { kind: "info", text: okText, short: null } : null;
    });

  const publish = () =>
    run("publish", async () => {
      if (signBlock) return { kind: "info", text: signBlock };
      if (!signs) return NOT_A_MINT;
      if (shapeRefusal) return { kind: "err", text: shapeRefusal };
      const signature = await signs.slices(marketingSlices);
      const rec = await api.recordCurated(signature);
      return rec.ok
        ? {
            kind: "ok",
            // Where they claim, named (review fix, 2026-10-17): the coin's
            // community page shows the claim to a wallet with a slice, and
            // so does the /communities engagement board with this campaign
            // picked. Before those existed nobody could, and this line said
            // they could.
            text: `Slices published on chain — ${slices.length} ${slices.length === 1 ? "wallet" : "wallets"} can claim from the coin's community page.`,
            short: "Published",
          }
        : {
            kind: "info",
            text: "Slices published on chain. Sigma's copy didn't record yet — this list re-checks the chain when it reloads, so nothing is lost.",
            short: "Published",
          };
    });

  return { stage, publish };
}

/* ══ The section ═══════════════════════════════════════════════════════ */

export function PreLaunchCampaignSection({
  launch,
  summary,
  api,
  defaultOpen = false,
  initialLoad = null,
}: {
  launch: Pick<CreatorLaunchVM, "mint" | "ticker" | "name" | "logoUrl">;
  summary: PreLaunchSummary;
  api: PreLaunchApi;
  defaultOpen?: boolean;
  /** A GET body the caller already holds (a render harness; a future server
   *  prefetch) — skips the first read. ManagedListsSection passes none: the
   *  body prints local times, so it renders on the client only. */
  initialLoad?: PreLaunchLoad | null;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const list = usePreLaunchList({ mint: launch.mint, api, open, initialLoad });
  const { load, loading, detail, reload, setNotice } = list;
  const c = detail?.campaign ?? null;

  /* ── The header (always) ── */
  const pct = bpsPct(c?.allocationBps ?? summary.allocationBps);
  const status = c?.status ?? summary.status;
  const header = (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      aria-expanded={open}
      className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-[#1e221e]"
    >
      <TokenArt ticker={launch.ticker} logoUrl={launch.logoUrl} size={32} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="truncate text-[13.5px] font-bold text-white">{launch.name}</span>
          <span className="text-[11.5px] text-ink-400">${launch.ticker}</span>
          {c?.hashtag ? <span className="text-[11.5px] font-semibold text-sky-300">{displayHashtag(c.hashtag)}</span> : null}
        </span>
        <span className="block truncate text-[11.5px] text-ink-400">
          {pct} extra supply · window {windowLabel(c?.windowSeconds ?? summary.windowSeconds)}
          {c ? ` · ${c.mode === "CURATED" ? "Founder-curated" : c.mode === "WHITELIST" ? "Whitelist" : "Open"}` : ""}
        </span>
      </span>
      <span
        className={cn(
          "shrink-0 rounded-md px-1.5 py-px text-[10px] font-bold uppercase tracking-wider",
          status === "UNREGISTERED"
            ? "bg-amber-400/10 text-amber-300"
            : status === "CLOSED"
              ? "bg-ink-900 text-ink-500"
              : "bg-green-400/10 text-green-300"
        )}
      >
        {STATUS_LABEL[status]}
      </span>
      <ChevronDown size={15} className={cn("shrink-0 text-ink-500 transition-transform", open && "rotate-180")} />
    </button>
  );

  return (
    <div className={cn(CARD_INNER, "p-1.5")}>
      {header}
      {!open ? null : (
        <div className="px-2 pb-2 pt-1">
          {load === null || (loading && !detail && load?.kind !== "no-campaign") ? (
            <p className="py-3 text-[12.5px] text-ink-400">Reading the list and the chain…</p>
          ) : load.kind === "no-campaign" ? (
            <RegisterCampaign
              launch={launch}
              summary={summary}
              api={api}
              onDone={async (n) => {
                // The re-read swaps this form for the campaign's body, so the
                // registration's notice is handed to the body to show.
                const d = await reload();
                setNotice(n);
                return d;
              }}
            />
          ) : load.kind === "error" ? (
            <div className="flex flex-wrap items-center gap-2 py-3 text-[12.5px] text-rose-300">
              <AlertTriangle size={14} />
              <span>
                {preLaunchRefusalCopy(load.code) ??
                  (load.status === 0
                    ? "Couldn't reach Sigma — check your connection."
                    : `Couldn't load this list (${load.code}).`)}
              </span>
              <button type="button" className={LINK_BTN} onClick={() => void reload()}>
                Retry
              </button>
            </div>
          ) : detail && c ? (
            <CampaignBody {...list} detail={detail} api={api} confirmOpen={confirmOpen} setConfirmOpen={setConfirmOpen} />
          ) : null}
        </div>
      )}
    </div>
  );
}

/* ══ The body ══════════════════════════════════════════════════════════ */

type BodyProps = Omit<PreLaunchList, "detail"> & {
  detail: PreLaunchDetailVM;
  api: PreLaunchApi;
  confirmOpen: boolean;
  setConfirmOpen: (v: boolean) => void;
};

function CampaignBody(props: BodyProps) {
  const { detail, busy, notice, signBlock, stageBlock, run, signMembers } = props;
  const c = detail.campaign;
  const burn = burnStatus(c, props.nowMs);
  const { intent, enforced, startWhitelist, keepIntent, switchChainTo, pending, signatures, approvable, ...steps } = campaignSteps(props);
  const switchToOpen = () => {
    props.setConfirmOpen(false);
    void steps.switchToOpen();
  };

  return (
    <div className="space-y-3">
      {/* ── Mode ── */}
      {intent === "CURATED" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-violet-400/10 px-2 py-1 text-[12px] font-bold text-violet-200">
            <Lock size={12} /> Founder-curated — direct allocation
          </span>
          <span className="text-[11.5px] text-ink-400">
            You assign each wallet its slice directly — no farming, no points, no threshold.
          </span>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#1e221e] p-1" role="group" aria-label="Who can take part">
              {(["OPEN", "WHITELIST"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={intent === m}
                  disabled={busy !== null || props.frozen || intent === m}
                  onClick={() => (m === "WHITELIST" ? startWhitelist() : props.setConfirmOpen(true))}
                  className={cn(
                    "h-7 rounded-lg px-3 text-[12px] font-bold transition-colors disabled:cursor-default",
                    intent === m ? "bg-[#151815] text-white" : "text-ink-400 hover:text-white disabled:opacity-40"
                  )}
                >
                  {m === "OPEN" ? "Open" : "Whitelist"}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-ink-500">
              On chain: {enforced === "WHITELIST" ? "Whitelist" : "Open"}
              {c.gate ? ` · version ${c.gate.version}` : ""}
            </span>
          </div>
          <p className="text-[12px] leading-relaxed text-ink-400">
            {intent === "OPEN"
              ? "The hashtag is the only way in — you can remove wallets, not add them."
              : "Only wallets you approve here can claim, and the chain enforces it. Approved wallets still earn by posting the hashtag — adding wallets is how the list gets built."}
          </p>
          {props.confirmOpen ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#2b302b] bg-[#1a1d1a] p-2.5 text-[12px] text-ink-300">
              <span className="min-w-0 flex-1">
                Switch to Open? Anyone tagging the hashtag who connects X can earn again.
                {enforced === "WHITELIST" ? " This asks for one signature." : ""}
              </span>
              <button type="button" className={BTN_PRIMARY} disabled={busy !== null} onClick={switchToOpen}>
                {busy === "switch" ? "Switching…" : "Switch to Open"}
              </button>
              <button type="button" className={LINK_BTN} onClick={() => props.setConfirmOpen(false)}>
                Cancel
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* Frozen from claim_end: the list and the slices go with the final
          snapshot, so every control below is off and says why once, here. */}
      {stageBlock ? (
        <p className="flex items-start gap-1.5 text-[11.5px] text-ink-400">
          <Lock size={12} className="mt-0.5 shrink-0" /> {stageBlock}
        </p>
      ) : null}

      {/* ── Drift: intent and the chain disagree, so nothing is published. ── */}
      {intent !== "CURATED" && (c.drift || intent !== enforced) ? (
        <DriftBanner
          intent={intent}
          enforced={enforced}
          code={c.drift}
          busy={busy}
          signBlock={signBlock}
          frozen={props.frozen}
          pendingCount={pending.writes.length}
          approvable={approvable}
          onSwitchChain={switchChainTo}
          onKeepIntent={keepIntent}
        />
      ) : null}

      {/* ── Meter (Open / Whitelist) ── */}
      {intent !== "CURATED" ? <Meter c={c} intent={intent} /> : null}

      {/* ── Burn status, from the chain's own fields ── */}
      <div
        className={cn(
          "flex items-start gap-2 rounded-lg px-2.5 py-2 text-[12px] leading-snug",
          burn.tone === "warn"
            ? "bg-amber-400/10 text-amber-200"
            : burn.tone === "done"
              ? "bg-ink-900 text-ink-300"
              : "bg-[#1a1d1a] text-ink-300"
        )}
      >
        <Flame size={13} className="mt-0.5 shrink-0" />
        <span>{burn.text}</span>
      </div>

      {notice ? (
        <div
          role="status"
          className={cn(
            "rounded-lg px-2.5 py-2 text-[12px] leading-snug",
            notice.kind === "ok"
              ? "bg-green-400/10 text-green-300"
              : notice.kind === "err"
                ? "bg-rose-500/10 text-rose-300"
                : "bg-sky-400/10 text-sky-200"
          )}
        >
          {notice.text}
        </div>
      ) : null}

      {/* ── The list ── */}
      {intent === "CURATED" ? (
        <CuratedList {...props} />
      ) : (
        <MemberList {...props} intent={intent} />
      )}

      {/* ── Changes staged here, not on chain yet (Open / Whitelist) ── */}
      {intent !== "CURATED" && (pending.writes.length > 0 || pending.withheld.length > 0) ? (
        <div className="rounded-lg border border-amber-400/25 bg-amber-400/5 p-2.5">
          {pending.writes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 text-[12px] font-semibold text-amber-100">
                {pending.writes.length} {pending.writes.length === 1 ? "change" : "changes"} not saved on chain
                <span className="block text-[11px] font-normal text-amber-200/80">
                  {signBlock ??
                    `Signs exactly the wallets marked above — ${signatures} ${signatures === 1 ? "signature" : "signatures"}, up to ${MEMBER_WRITES_PER_TX} wallets each.`}
                </span>
              </span>
              <button
                type="button"
                className={BTN_PRIMARY}
                disabled={busy !== null || signBlock !== null}
                title={signBlock ?? undefined}
                onClick={() => run("save", () => signMembers(pending.writes))}
              >
                <Wallet size={13} /> {busy === "save" ? "Saving…" : "Save on chain"}
              </button>
            </div>
          ) : null}
          {pending.withheld.length > 0 ? (
            <p className="mt-1 text-[11px] leading-snug text-amber-200/80">
              {pending.withheld.length} staged {pending.withheld.length === 1 ? "change is" : "changes are"} not
              signed from here: {Array.from(new Set(pending.withheld.map((w) => w.why))).join("; ")}.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 text-[10.5px] text-ink-600">
        <span>
          {c.claimEnd
            ? `Window ${props.frozen ? "closed" : "closes"} ${formatWhen(c.claimEnd)}`
            : "Window not on chain yet"}
        </span>
        <button type="button" className={LINK_BTN} disabled={props.loading || busy !== null} onClick={() => void props.reload()}>
          {props.loading ? "Reading…" : "Refresh"}
        </button>
      </div>
    </div>
  );
}

/* ── Drift ─────────────────────────────────────────────────────────────── */

function DriftBanner({
  intent,
  enforced,
  code,
  busy,
  signBlock,
  frozen,
  pendingCount,
  approvable,
  onSwitchChain,
  onKeepIntent,
}: {
  intent: "OPEN" | "WHITELIST";
  enforced: "OPEN" | "WHITELIST";
  code: PreLaunchDetailVM["campaign"]["drift"];
  busy: string | null;
  signBlock: string | null;
  frozen: boolean;
  pendingCount: number;
  /** Approved on chain + approvals staged here — 0 means nobody to switch to. */
  approvable: number;
  onSwitchChain: (m: "OPEN" | "WHITELIST") => void;
  onKeepIntent: (m: "OPEN" | "WHITELIST") => void;
}) {
  const disabled = busy !== null || frozen;
  if (intent === enforced) {
    // The server named a drift the two reads no longer show — a race between
    // the poll and this page. A re-read settles it.
    return (
      <div className="flex items-start gap-2 rounded-lg bg-amber-400/10 px-2.5 py-2 text-[12px] text-amber-200">
        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
        <span>
          Sigma and the chain {code === "GATE_NOT_ON_CHAIN" ? "haven't caught up on" : "disagree about"} this
          list&rsquo;s mode, so nothing is published for now. Refresh to re-read both.
        </span>
      </div>
    );
  }
  const toWhitelist = intent === "WHITELIST";
  // An empty whitelist is a list to build, not an error (review fix,
  // 2026-10-17): the add controls are right below, and the switch waits for
  // one approved wallet — the chain refuses an empty whitelist.
  const emptyList = toWhitelist && approvable === 0;
  const switchBlock = emptyList ? "Add at least one wallet, then save on chain." : signBlock;
  return (
    <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-2.5 text-[12px] leading-relaxed text-amber-100">
      <div className="flex items-start gap-2">
        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
        <span>
          {emptyList
            ? "You chose Whitelist, but nobody is on the list yet, so the chain still runs it Open and nothing is published. Add at least one wallet, then save on chain."
            : toWhitelist
              ? `You chose Whitelist, but the chain still runs this list Open, so nothing is published until the two agree. Review the list below, then save it on chain${
                  pendingCount > 0 ? ` — ${pendingCount} ${pendingCount === 1 ? "wallet" : "wallets"} to write, then one signature to switch` : " and switch"
                }.`
              : "The chain enforces a whitelist, but you chose Open, so nothing is published until the two agree."}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 pl-5">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={disabled || switchBlock !== null}
          title={switchBlock ?? undefined}
          onClick={() => onSwitchChain(intent)}
        >
          {busy === "switch" ? "Signing…" : toWhitelist ? "Save list and switch on chain" : "Switch the chain to Open"}
        </button>
        <button type="button" className={BTN} disabled={disabled} onClick={() => onKeepIntent(enforced)}>
          {toWhitelist ? "Go back to Open" : "Keep Whitelist"}
        </button>
        {switchBlock && !emptyList ? <span className="text-[11px] text-amber-200/80">{switchBlock}</span> : null}
      </div>
    </div>
  );
}

/* ── Meter ─────────────────────────────────────────────────────────────── */

function Meter({ c, intent }: { c: PreLaunchDetailVM["campaign"]; intent: "OPEN" | "WHITELIST" }) {
  const n = c.wouldBeLeaves;
  const t = c.thresholdWallets;
  const width = n === null || t <= 0 ? 0 : Math.min(100, (n / t) * 100);
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]">
        <span className="font-semibold tabular-nums text-white">
          {n === null ? "—" : n.toLocaleString("en-US")} of {t} wallets
          {/* A would-be count (the next snapshot's), never what the chain
              counted — the label on the right is the chain's. */}
          <span className="font-normal text-ink-400"> would qualify at the next snapshot</span>
          {c.thresholdMet === false ? <span className="font-normal text-amber-300"> — else it burns</span> : null}
        </span>
        <span className="text-[11px] text-ink-500">
          {intent === "WHITELIST" && c.gate ? `Approved on chain: ${c.gate.approvedCount} · ` : ""}
          {c.thresholdMet === true ? (
            <span className="text-green-300">Threshold met on chain — it stays met</span>
          ) : c.thresholdMet === null ? (
            "Couldn't read the threshold from the chain"
          ) : (
            "Not met yet"
          )}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-sm bg-[#1e221e]">
        <div
          className={cn("h-full", c.thresholdMet ? "bg-green-400" : "bg-amber-400")}
          style={{ width: `${c.thresholdMet ? 100 : width}%` }}
        />
      </div>
      {(c.wouldBeCut ?? 0) > 0 ? (
        <p className="mt-1.5 text-[11.5px] leading-snug text-ink-400">
          {c.wouldBeCut} more {c.wouldBeCut === 1 ? "wallet has" : "wallets have"} earned but fall past the{" "}
          {MAX_SNAPSHOT_LEAVES.toLocaleString("en-US")}-wallet limit one snapshot can pay, so the top{" "}
          {MAX_SNAPSHOT_LEAVES.toLocaleString("en-US")} by points are paid.
        </p>
      ) : null}
      {c.thresholdMet === false ? (
        <p className="mt-1.5 text-[11.5px] leading-snug text-amber-200/90">
          {/* The chain counts only what a PUBLISHED snapshot asserts, so a
              would-be count at or past the threshold is not yet "met" — a
              deferred publish (the mode not yet saved on chain, an incomplete
              X pull) counts nothing (review fix, 2026-10-17). */}
          {n !== null && n >= t
            ? `Enough wallets would qualify, but the chain hasn't counted them — it counts only a published snapshot. If none is published with ${t} wallets before the window closes, the whole allocation burns and supply is back to ${SUPPLY_TOKENS_LABEL}.`
            : `Fewer than ${t} wallets would qualify so far. If the window closes like this, the whole allocation burns and supply is back to ${SUPPLY_TOKENS_LABEL}.`}
          {c.drift || (intent === "WHITELIST" && c.gate?.mode !== "WHITELIST")
            ? " Nothing is published while your choice and the chain disagree (above)."
            : ""}
          {intent === "WHITELIST" ? " Only approved wallets that earn count — approving a wallet alone doesn't." : ""}
        </p>
      ) : null}
    </div>
  );
}

/* ── Open / Whitelist rows ─────────────────────────────────────────────── */

/** A row's name: the @handle the server attached, else the short wallet — and
 *  nothing said about an account (integration, 2026-10-17). Since the
 *  participant routes stopped revealing owners (review [9]), a row without a
 *  username is a pasted wallet, an on-chain-only member or a claimant whose
 *  owner is deliberately not looked up; "No Sigma account" was a claim this
 *  page cannot make. */
export function rowName(r: PreLaunchRowVM): string {
  return r.username ? `@${r.username}` : shortWallet(r.wallet);
}

/** The line under a row's name, joined with " · ". The short wallet leads only
 *  when the name is a handle — a wallet-named row is not told its own address
 *  twice. */
function rowDetail(r: PreLaunchRowVM, ...parts: (string | null | false | undefined)[]): string {
  return [r.username ? shortWallet(r.wallet) : null, ...parts].filter(Boolean).join(" · ");
}

function MemberList(props: BodyProps & { intent: "OPEN" | "WHITELIST" }) {
  const { detail, api, busy, run, stageBlock, intent } = props;
  const { stageThenSign, stageOnly } = memberSteps(props);
  const [adding, setAdding] = useState(false);
  const [walletDraft, setWalletDraft] = useState("");
  const rows = detail.rows;
  const isOpen = intent === "OPEN";

  const addWallet = () => {
    const w = walletDraft.trim();
    if (!looksLikeSolanaWallet(w)) {
      void run("add", async () => ({ kind: "err", text: "That isn't a Solana wallet address." }));
      return;
    }
    setWalletDraft("");
    void stageOnly("add", () => api.add({ wallet: w }), "Added here — save the list on chain to approve it.");
  };

  return (
    <div>
      {!isOpen ? (
        <div className="mb-2 space-y-2">
          {adding ? (
            <AccountPicker
              busy={busy !== null || stageBlock !== null}
              isAdded={(u: SearchUser) => rows.some((r) => r.userId === u.id && r.desired === "APPROVED")}
              onPick={(u) =>
                void stageOnly("add", () => api.add({ userId: u.id }), `@${u.username} added here — save the list on chain to approve them.`)
              }
              onDone={() => setAdding(false)}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={BTN} disabled={busy !== null || stageBlock !== null} onClick={() => setAdding(true)}>
                <UserPlus size={13} /> Add by @handle
              </button>
              <span className="text-[11px] text-ink-500">or</span>
              <input
                value={walletDraft}
                onChange={(e) => setWalletDraft(e.target.value)}
                placeholder="Paste a Solana wallet"
                aria-label="Paste a Solana wallet to approve"
                disabled={busy !== null || stageBlock !== null}
                className="h-8 min-w-0 flex-1 rounded-lg border border-[#232723] bg-[#151815] px-2.5 text-[12px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none disabled:opacity-40"
              />
              <button type="button" className={BTN} disabled={busy !== null || stageBlock !== null || !walletDraft.trim()} onClick={addWallet}>
                Add
              </button>
            </div>
          )}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="py-2 text-[12.5px] leading-relaxed text-ink-400">
          {isOpen
            ? "No posts scored yet. Sigma's X pull isn't counting posts right now, so nobody shows here until it runs — tagging alone doesn't register anyone; they connect X on Sigma."
            : "No wallets on this whitelist yet. Add at least one wallet, then save on chain — by @handle or a pasted wallet. Nothing is paid until you do."}
        </p>
      ) : (
        <div className="max-h-[420px] space-y-0.5 overflow-y-auto pr-1">
          {rows.map((r) => {
            const removed = r.desired === "REMOVED" || (r.desired === null && r.onchain === "REMOVED");
            const onchain = r.onchain ?? "CLEARED";
            const savedState =
              r.desired && r.desired !== onchain
                ? r.desired === "APPROVED"
                  ? "approval not saved on chain"
                  : r.desired === "REMOVED"
                    ? "removal not saved on chain"
                    : "undo not saved on chain"
                : onchain === "APPROVED"
                  ? "approved on chain"
                  : onchain === "REMOVED"
                    ? "removed on chain"
                    : null;
            return (
              <div key={r.wallet} className={ROW}>
                <SquareAvatar url={r.avatarUrl} name={r.username ?? "?"} />
                <span className={cn("min-w-0 flex-1", removed && "opacity-50")}>
                  <span
                    title={r.wallet}
                    className={cn("block truncate text-[13px] font-semibold text-white", removed && "line-through")}
                  >
                    {rowName(r)}
                  </span>
                  <span className="block truncate text-[11px] tabular-nums text-ink-500">
                    {rowDetail(r, r.points !== null && `${r.points.toLocaleString("en-US")} pts`, savedState)}
                  </span>
                </span>
                {removed ? (
                  isOpen ? (
                    <button
                      type="button"
                      className={LINK_BTN}
                      disabled={busy !== null || stageBlock !== null}
                      onClick={() => stageThenSign(`undo:${r.wallet}`, r, () => api.patch(r.wallet, { status: "CLEARED" }))}
                    >
                      <span className="inline-flex items-center gap-1">
                        <Undo2 size={12} /> {busy === `undo:${r.wallet}` ? "Undoing…" : "Undo"}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={LINK_BTN}
                      disabled={busy !== null || stageBlock !== null}
                      onClick={() => stageOnly(`add:${r.wallet}`, () => api.add({ wallet: r.wallet }))}
                    >
                      Add back
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    aria-label={`Remove ${rowName(r)}`}
                    className={cn(LINK_BTN, "hover:text-rose-300")}
                    disabled={busy !== null || stageBlock !== null}
                    onClick={() =>
                      isOpen
                        ? stageThenSign(`remove:${r.wallet}`, r, () => api.remove(r.wallet))
                        : stageOnly(`remove:${r.wallet}`, () => api.remove(r.wallet))
                    }
                  >
                    <span className="inline-flex items-center gap-1">
                      <X size={12} /> {busy === `remove:${r.wallet}` ? "Removing…" : "Remove"}
                    </span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Founder-curated slices ────────────────────────────────────────────── */

function CuratedList(props: BodyProps) {
  const { detail, api, busy, run, signBlock, stageBlock } = props;
  const c = detail.campaign;
  const [adding, setAdding] = useState(false);
  const [walletDraft, setWalletDraft] = useState("");
  const [sliceDraft, setSliceDraft] = useState("");
  const [editing, setEditing] = useState<{ wallet: string; draft: string } | null>(null);
  const plan = curatedPlan(detail);
  const { slices, claimedNoSlice, total, shapeRefusal, neverPublished, unpublished } = plan;
  const { stage, publish } = curatedSteps(props, plan);
  const cur = c.curated;
  const draftBps = percentToBps(sliceDraft);

  const addWith = (body: { userId?: string; wallet?: string }) => {
    if (draftBps === null) {
      void run("add", async () => ({ kind: "err", text: "Enter the slice first — the share of supply, like 0.5 for half a percent." }));
      return;
    }
    void stage("add", () => api.add({ ...body, sliceBps: draftBps }), "Slice added here — publish your slices to make it claimable.");
  };

  return (
    <div className="space-y-2">
      {/* Unpublished slices pay nobody — and an unpublished allocation is the
          unmet path, which burns at the window's close. */}
      {unpublished ? (
        <div className="flex items-start gap-2 rounded-lg bg-amber-400/10 px-2.5 py-2 text-[12px] leading-snug text-amber-200">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>
            {neverPublished
              ? `Your slices aren't published on chain, so nobody can claim yet. Unpublished${
                  c.claimEnd ? ` at ${formatWhen(c.claimEnd)}` : " when the window closes"
                }, the whole allocation burns.`
              : `Your changes aren't published — wallets can claim only the published slices. Publish before ${
                  c.claimEnd ? formatWhen(c.claimEnd) : "the window closes"
                }.`}
          </span>
        </div>
      ) : null}

      {slices.length === 0 ? (
        <p className="py-1 text-[12.5px] text-ink-400">No slices yet. Add a wallet and the share of supply it receives.</p>
      ) : (
        <div className="max-h-[420px] space-y-0.5 overflow-y-auto pr-1">
          {slices.map((r) => {
            const floor = claimedFloorBps(r.claimedRaw, c.allocationBps);
            const isEditing = editing?.wallet === r.wallet;
            const editBps = isEditing ? percentToBps(editing.draft) : null;
            const belowFloor = editBps !== null && editBps < floor;
            return (
              <div key={r.wallet} className={cn(ROW, "flex-wrap")}>
                <SquareAvatar url={r.avatarUrl} name={r.username ?? "?"} />
                <span className="min-w-0 flex-1">
                  <span title={r.wallet} className="block truncate text-[13px] font-semibold text-white">
                    {rowName(r)}
                  </span>
                  <span className="block truncate text-[11px] tabular-nums text-ink-500">
                    {rowDetail(r, sliceUnits(r.sliceBps ?? 0, c.allocationBps), floor > 0 && `claimed ${bpsPct(floor)} of supply`)}
                  </span>
                </span>
                {isEditing ? (
                  <span className="flex items-center gap-1.5">
                    <input
                      autoFocus
                      value={editing.draft}
                      onChange={(e) => setEditing({ wallet: r.wallet, draft: e.target.value })}
                      aria-label={`Slice for ${rowName(r)}, percent of supply`}
                      inputMode="decimal"
                      className="h-7 w-20 rounded-md border border-[#232723] bg-[#151815] px-2 text-right text-[12px] tabular-nums text-white focus:border-green-400/50 focus:outline-none"
                    />
                    <span className="text-[11px] text-ink-500">% of supply</span>
                    <button
                      type="button"
                      className={LINK_BTN}
                      disabled={busy !== null || editBps === null || belowFloor}
                      title={belowFloor ? `It has already claimed ${bpsPct(floor)} of supply — the slice can't go below that.` : undefined}
                      onClick={() => {
                        const bps = editBps;
                        setEditing(null);
                        if (bps !== null) void stage(`edit:${r.wallet}`, () => api.patch(r.wallet, { sliceBps: bps }));
                      }}
                    >
                      <Check size={12} />
                    </button>
                    <button type="button" className={LINK_BTN} onClick={() => setEditing(null)}>
                      <X size={12} />
                    </button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      className={LINK_BTN}
                      disabled={busy !== null || stageBlock !== null}
                      onClick={() => setEditing({ wallet: r.wallet, draft: String((r.sliceBps ?? 0) / 100) })}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={cn(LINK_BTN, "hover:text-rose-300")}
                      disabled={busy !== null || stageBlock !== null || floor > 0}
                      title={floor > 0 ? "This wallet has claimed — its slice can only stay at or above what it took." : undefined}
                      onClick={() => stage(`remove:${r.wallet}`, () => api.remove(r.wallet))}
                    >
                      Remove
                    </button>
                  </span>
                )}
                {belowFloor ? (
                  <span className="basis-full pl-9 text-[11px] text-rose-300">
                    It has already claimed {bpsPct(floor)} of supply — the slice can&rsquo;t go below that.
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {claimedNoSlice.length > 0 ? (
        <div className="space-y-0.5">
          {claimedNoSlice.map((r) => (
            <div key={r.wallet} className={cn(ROW, "opacity-70")}>
              <SquareAvatar url={r.avatarUrl} name={r.username ?? "?"} />
              <span className="min-w-0 flex-1">
                <span title={r.wallet} className="block truncate text-[13px] font-semibold text-white">
                  {rowName(r)}
                </span>
                <span className="block truncate text-[11px] tabular-nums text-ink-500">
                  {rowDetail(
                    r,
                    "no slice",
                    `claimed ${bpsPct(claimedFloorBps(r.claimedRaw, c.allocationBps))} of supply, which still counts against the allocation`
                  )}
                </span>
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <p className="text-[11.5px] text-ink-400">
        Slices total {bpsPct(total)} of supply; the rest of the {bpsPct(c.allocationBps)} allocation burns at settle.
      </p>

      {/* Add a slice: the share first, then who. */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={sliceDraft}
          onChange={(e) => setSliceDraft(e.target.value)}
          placeholder="Slice"
          inputMode="decimal"
          aria-label="New slice, percent of supply"
          disabled={busy !== null || stageBlock !== null}
          className="h-8 w-20 rounded-lg border border-[#232723] bg-[#151815] px-2.5 text-right text-[12px] tabular-nums text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none disabled:opacity-40"
        />
        <span className="text-[11px] text-ink-500">% of supply, to</span>
        {adding ? null : (
          <>
            <button type="button" className={BTN} disabled={busy !== null || stageBlock !== null} onClick={() => setAdding(true)}>
              <UserPlus size={13} /> @handle
            </button>
            <input
              value={walletDraft}
              onChange={(e) => setWalletDraft(e.target.value)}
              placeholder="or paste a Solana wallet"
              aria-label="Paste a Solana wallet for the new slice"
              disabled={busy !== null || stageBlock !== null}
              className="h-8 min-w-0 flex-1 rounded-lg border border-[#232723] bg-[#151815] px-2.5 text-[12px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none disabled:opacity-40"
            />
            <button
              type="button"
              className={BTN}
              disabled={busy !== null || stageBlock !== null || !walletDraft.trim()}
              onClick={() => {
                const w = walletDraft.trim();
                if (!looksLikeSolanaWallet(w)) {
                  void run("add", async () => ({ kind: "err", text: "That isn't a Solana wallet address." }));
                  return;
                }
                setWalletDraft("");
                addWith({ wallet: w });
              }}
            >
              Add
            </button>
          </>
        )}
      </div>
      {sliceDraft.trim() && draftBps === null ? (
        <p className="text-[11px] text-rose-300">A slice is a share of supply of at least 0.01, in up to two decimals.</p>
      ) : null}
      {adding ? (
        <AccountPicker
          busy={busy !== null || stageBlock !== null}
          isAdded={(u) => slices.some((r) => r.userId === u.id)}
          onPick={(u) => addWith({ userId: u.id })}
          onDone={() => setAdding(false)}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-[#232723] pt-2.5">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={busy !== null || signBlock !== null || !unpublished || shapeRefusal !== null}
          title={signBlock ?? shapeRefusal ?? (!unpublished ? "These slices are already published." : undefined)}
          onClick={publish}
        >
          <Wallet size={13} /> {busy === "publish" ? "Publishing…" : "Publish slices"}
        </button>
        <span className="min-w-0 flex-1 text-[11px] leading-snug text-ink-500">
          {signBlock ??
            shapeRefusal ??
            (unpublished
              ? "Built in this browser from the slices above; you sign it. Then each wallet can claim its slice in full from the coin's community page."
              : `Published${cur ? ` (version ${cur.publishedVersion})` : ""} — what's above is what the chain pays.`)}
        </span>
      </div>
    </div>
  );
}

/* ── No campaign: register one for an allocation already on chain ──────── */

interface RegistrationProps {
  launch: Pick<CreatorLaunchVM, "ticker">;
  summary: PreLaunchSummary;
  api: PreLaunchApi;
  /** Re-read after a registration; the notice is shown by the body that
   *  replaces this form (this component unmounts on the re-read). */
  onDone: (notice: Notice) => Promise<PreLaunchDetailVM | null>;
}

function RegisterCampaign(props: RegistrationProps) {
  const { launch, summary, api } = props;
  const { curated, draft, setDraft, verdict, tag, closed, live, deadline, busy, notice, submit } = useRegistration(props);

  if (closed) {
    return (
      <p className="py-2 text-[12.5px] leading-relaxed text-ink-400">
        {curated
          ? "This coin’s founder-curated allocation was never registered, and its window has closed — no slices were published from Sigma, so it burns."
          : "This coin’s pre-launch marketing allocation was never registered, and its window has closed — nothing farmed it, so it burns."}
      </p>
    );
  }

  const unavailable = live?.status === "unavailable";
  const noticeLine = notice ? (
    <p className={cn("text-[12px]", notice.kind === "err" ? "text-rose-300" : "text-green-300")}>{notice.text}</p>
  ) : null;

  if (curated) {
    return (
      <div className="space-y-2 py-1">
        <p className="text-[12.5px] leading-relaxed text-ink-300">
          This coin has a founder-curated {bpsPct(summary.allocationBps)} pre-launch marketing allocation on chain, but
          no campaign is registered for it, so its slices can&rsquo;t be managed here yet. Register it &mdash; no
          hashtag, since nobody farms a direct allocation &mdash; then add the slices and publish them{deadline}, or
          the allocation burns.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={BTN_PRIMARY}
            disabled={busy || api.demo || unavailable}
            title={api.demo ? "Preview data — nothing to register." : undefined}
            onClick={() => void submit()}
          >
            {busy ? "Registering…" : "Register campaign"}
          </button>
          <span className="min-w-0 flex-1 text-[11px] leading-snug">
            {live?.status === "checking" ? (
              <span className="text-ink-500">Checking ${launch.ticker}&hellip;</span>
            ) : live?.status === "unavailable" ? (
              <span className="text-rose-300">
                {preLaunchRefusalCopy(live.code) ?? live.reason ?? "This ticker can’t be registered."}
              </span>
            ) : live?.status === "error" ? (
              <span className="text-ink-500">Couldn&rsquo;t check the ticker &mdash; it is checked again when you register.</span>
            ) : null}
          </span>
        </div>
        {noticeLine}
        <p className="flex items-start gap-1.5 text-[11px] text-ink-500">
          <Info size={12} className="mt-0.5 shrink-0" /> The allocation itself doesn&rsquo;t change &mdash; registering
          only lets you add, publish and manage its slices here.
        </p>
      </div>
    );
  }

  const tickerTaken = live?.status === "unavailable" && live.code === "TICKER_TAKEN";
  return (
    <div className="space-y-2 py-1">
      <p className="text-[12.5px] leading-relaxed text-ink-300">
        This coin has a {bpsPct(summary.allocationBps)} pre-launch marketing allocation on chain, but no campaign is
        registered for it, so nobody can farm it. Register it under a hashtag
        {deadline} — otherwise the
        allocation burns.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[12.5px] text-ink-500">#</span>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="hashtag"
            aria-label="Campaign hashtag"
            disabled={busy}
            className="h-8 w-full rounded-lg border border-[#232723] bg-[#151815] pl-6 pr-2.5 text-[12.5px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
          />
        </div>
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={busy || !tag || api.demo || tickerTaken || unavailable}
          title={api.demo ? "Preview data — nothing to register." : undefined}
          onClick={() => void submit()}
        >
          {busy ? "Registering…" : "Register campaign"}
        </button>
      </div>
      <p className="text-[11px] leading-snug">
        {!draft.trim() ? (
          <span className="text-ink-500">People post with it on X and connect X on Sigma to be counted.</span>
        ) : !verdict.ok ? (
          <span className="text-rose-300">{verdict.reason}</span>
        ) : live?.status === "checking" ? (
          <span className="text-ink-500">Checking {displayHashtag(verdict.tag)}…</span>
        ) : live?.status === "available" ? (
          <span className="text-green-300">{displayHashtag(verdict.tag)} is free.</span>
        ) : live?.status === "unavailable" ? (
          <span className="text-rose-300">{preLaunchRefusalCopy(live.code) ?? live.reason ?? "That hashtag isn't available."}</span>
        ) : live?.status === "error" ? (
          <span className="text-ink-500">Couldn&rsquo;t check availability — it is checked again when you register.</span>
        ) : null}
      </p>
      {noticeLine}
      <p className="flex items-start gap-1.5 text-[11px] text-ink-500">
        <Info size={12} className="mt-0.5 shrink-0" /> The allocation itself doesn&rsquo;t change — registering only
        lets the hashtag farm it.
      </p>
    </div>
  );
}

/** The registration behind the form above, and behind the phone's. */
export function useRegistration({ launch, summary, api, onDone }: RegistrationProps) {
  // FOUNDER-CURATED REGISTERS TOO (founder §5.11, built 2026-10-17). The
  // register route reads the allocation's shape from the chain and registers
  // a curated one as CURATED with no hashtag — nobody farms a direct
  // allocation. The re-read then opens this section on the empty slice table
  // and Publish slices, where the founder adds the slices and signs. The
  // ticker index applies in every mode (§4), so the live check still runs for
  // it, ticker-only.
  const curated = summary.curated === true;
  const [draft, setDraft] = useState("");
  const [check, setCheck] = useState<
    | { key: string; status: "checking" | "available" }
    | { key: string; status: "unavailable"; code: string; reason?: string }
    | { key: string; status: "error" }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const verdict = inspectHashtag(draft);
  const tag = !curated && draft.trim() ? (verdict.ok ? verdict.tag : null) : null;
  const closed = !!summary.claimEnd && Date.now() >= Date.parse(summary.claimEnd);
  const ticker = launch.ticker.toUpperCase();
  const key = closed ? null : curated ? `${ticker}|` : tag ? `${ticker}|${tag}` : null;

  // The composer's live check, against the same route (GET
  // /api/marketing/hashtag/check, tag optional) — debounced, stamped with the
  // key it answers.
  useEffect(() => {
    if (!key || api.demo) {
      setCheck(null);
      return;
    }
    const [tk, t] = key.split("|");
    let alive = true;
    setCheck({ key, status: "checking" });
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ ticker: tk! });
      if (t) qs.set("tag", t);
      fetch(`/api/marketing/hashtag/check?${qs.toString()}`, { cache: "no-store", credentials: "same-origin" })
        .then(async (r) => {
          const body = (await r.json().catch(() => null)) as { available?: boolean; code?: string; reason?: string } | null;
          if (!alive) return;
          if (body?.available === true) setCheck({ key, status: "available" });
          else if (body?.available === false && body.code) setCheck({ key, status: "unavailable", code: body.code, reason: body.reason });
          else setCheck({ key, status: "error" });
        })
        .catch(() => {
          if (alive) setCheck({ key, status: "error" });
        });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, api.demo]);
  const live = check && check.key === key ? check : null;
  const deadline = summary.claimEnd ? ` before ${formatWhen(summary.claimEnd)}` : " before the window closes";

  const submit = async () => {
    const hashtag = curated ? null : tag;
    if (!curated && !hashtag) return;
    setBusy(true);
    setNotice(null);
    const r = await api.register(hashtag);
    setBusy(false);
    if (!r.ok) {
      setNotice({ kind: "err", text: routeError(r) });
      return;
    }
    await onDone({
      kind: "ok",
      short: null,
      text: curated
        ? `Registered. Add the slices below and publish them${deadline}, or the allocation burns.`
        : `Registered under ${displayHashtag(hashtag!)}.`,
    });
  };

  return { curated, draft, setDraft, verdict, tag, closed, live, deadline, busy, notice, submit };
}
