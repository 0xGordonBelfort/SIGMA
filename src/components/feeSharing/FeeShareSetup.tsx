"use client";

// FeeShareSetup — "Share your fees": the one screen that hands a Solana
// coin's creator fees to a share list and locks it, and the one place a
// locked list is read back and paid out.
//
// WHERE IT RENDERS. Right after a launch confirms (CreateConsole, with a
// Skip) and on the creator dashboard in the launch's manage view — the Big
// Red tab that My launches' gear opens — for a creator who skipped, and for
// the permissionless Distribute (founder, 2026-11-16: reached through My
// launches, not a tab of its own). Same component, same chain read; the two
// mounts differ only in the props below.
//
// EVERYTHING ON THIS SCREEN IS THE CHAIN'S. useSigma.readFeeSharing reads the
// config, the market, Big Red's state, the split record, the pair probe and
// both venue vaults in one batch; the state shown — not eligible (and why),
// open, set up but unlocked, locked — is decided from that read and nothing
// else. There is no database row behind it and no fixture: with `preview`
// (the dashboard's demo data) or a fixture mint it says so and reads nothing.
//
// NO ACTION SAYS IT WORKED UNLESS IT DID (scripts/verify-honest-actions.ts).
// A success line is written only after the transaction has confirmed AND the
// config has been read back from the chain in the state the action was meant
// to leave it in. A confirmed transaction whose read-back failed says exactly
// that. A declined signature returns to the form with every row as typed.
// A DISTRIBUTION says what it PAID — the amount and the wallet count from the
// confirmed transaction's own balance changes, and what the config still
// holds for wallets it could not pay — never a bare "distributed"; one that
// would pay nobody is refused by the hook before the wallet prompts.
//
// AN ADDRESS NO KEY SIGNS FOR NEEDS A TICK. A program-derived address may be
// a multisig vault (spendable by its members; the chain accepts it) or an
// address nobody can ever move SOL out of, and nothing here can tell which.
// Such a row is refused until the creator ticks a plainly worded
// acknowledgement under it; changing the address clears the tick.
//
// ONE TRANSACTION, AT MOST SEVEN WALLETS (founder, 2026-11-15). The handover
// and the list go out together — useSigma.lockFeeShares sends the create and
// the lock as one transaction, or the lock alone when a config already sits
// unlocked on chain. There is no "set up first, lock later" step on this
// screen and no way to send the handover without its list. Seven is what
// always fits that one transaction (MAX_CONFIGURABLE_SHAREHOLDERS); the rows
// stop there, and a longer pasted list is refused in a sentence, whole — it
// is never trimmed and never split in two. The program itself accepts ten;
// a list of eight to ten is simply not configurable here.
//
// THE LOCK IS TWO PRESSES. The list can be written once and never again, and
// the handover behind it cannot be undone, so the first press only arms the
// button and puts the consequences in words; the second sends. Any edit to
// the list disarms it.
//
// SHARES ARE TYPED AS A PERCENTAGE, STORED AS WHOLE BASIS POINTS. Two decimal
// places of a percent is one basis point, so nothing typed can round; the
// basis-point figure is shown beside every row and in the running total,
// which is green only when it is exactly the whole.
//
// AMOUNTS ARE REAL SOL. The balances are lamports read off the vaults and the
// config — the fee balance itself, not a display conversion — and are
// labelled SOL through the same formatter the fee-vault card uses.
//
// LAYOUT: one vocabulary per surface (`surface`, below) — the create
// console's own, and the creator dashboard's — picked once; nothing else
// reads the prop. The dashboard's also carries five of that surface's own
// habits (optional keys the console's does not set, so the console renders
// as it always has). Fills and borders are literal hex in both (this also
// renders on routes that do not mount the two-tone theme). No scroll region
// of its own (the console's fixed pane and the dashboard both own theirs),
// and no breakpoint classes — the rows are one flex line that narrows.

import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { AlertTriangle, Check, Info, Loader2, Lock, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { describeTxError } from "@/lib/solana/describeTxError";
import { NoWalletError, NotConfiguredError, TxError, useSigma } from "@/lib/solana/useSigma";
import {
  FEE_SHARING_UNAVAILABLE_COPY,
  MAX_CONFIGURABLE_SHAREHOLDERS,
  SHARE_BPS_TOTAL,
  SHARE_PROGRAM_CONTROLLED_ACK_LABEL,
  describeFeeSharingCreateBlocker,
  forbiddenShareholderAddresses,
  formatFeeSol,
  isOffCurveAddress,
  shareListTooLongSentence,
  validateShareList,
  type DistributionOutcome,
  type FeeSharingView,
  type ShareListInput,
  type ShareListRefusal,
} from "@/lib/feeSharing";

export interface FeeShareSetupProps {
  /** The coin's mint, base58. A string so a caller need not import web3.js. */
  mint: string;
  /** Shown as `$TICKER` in the copy; the copy says "this coin" without it. */
  ticker?: string | null;
  /** One line above the title — the create console's "your coin is live". */
  intro?: string;
  /** The caller's data is demo data: nothing is read and nothing is signable. */
  preview?: boolean;
  /** Present → a Skip is offered. Skipping writes nothing. */
  onSkip?: () => void;
  /** Present → a Continue is offered wherever there is nothing left to do
   *  here (locked, or not eligible). */
  onDone?: () => void;
  /** Label for `onDone`'s button. */
  doneLabel?: string;
  /** Called after an action confirmed and the chain was read back — for a
   *  neighbour whose own read depends on this state (the Big Red card). */
  onChainChange?: () => void;
  /** Which surface's vocabulary to wear: the create console's (the default)
   *  or the creator dashboard's. It picks one VOCABULARY entry and nothing
   *  else. */
  surface?: FeeShareSurface;
  className?: string;
}

/* ── Vocabulary ───────────────────────────────────────────────────────────
 * One object per surface, the same keys in both. CONSOLE is CreateConsole's
 * vocabulary by value (it exports none of it) and is what this screen has
 * always worn there. DASHBOARD is the creator dashboard's (DashboardPanels):
 * its card, its tiles, its note box, its pills, its h-9 buttons, its ink
 * greys — with every fill and border written as the literal hex the two-tone
 * theme paints, as the dashboard's own CARD does. Wallet addresses stay
 * monospace on both: a creator checks them character by character. */

export type FeeShareSurface = "console" | "dashboard";

const CONSOLE_INPUT =
  "w-full rounded-xl border border-[#232723] bg-[#1e221e] px-3 py-2.5 text-[14.5px] text-white placeholder:text-[#5c635c] focus:border-green-400/50 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60";
const DASHBOARD_INPUT =
  "w-full rounded-lg border border-[#232723] bg-[#0e100e] px-2 py-1.5 text-[14px] text-white placeholder:text-ink-600 outline-none focus:border-green-400/50 disabled:cursor-not-allowed disabled:opacity-60";
const DASHBOARD_NOTE = "rounded-xl border border-[#232723] bg-[#0e100e] p-3 text-[11px] leading-relaxed text-ink-400";
const DASHBOARD_NOTE_ICON = <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />;
const DASHBOARD_NEUTRAL = "bg-[#0e100e] text-ink-300 ring-1 ring-inset ring-white/5";

interface Vocabulary {
  card: string;
  panel: string;
  title: string;
  pill: string;
  refresh: string;
  lede: string;
  notice: string;
  noticeOk: string;
  noticeErr: string;
  noticeInfo: string;
  muted: string;
  err: string;
  panelTitle: string;
  body: string;
  label: string;
  figure: string;
  dl: string;
  dt: string;
  dd: string;
  fine: string;
  finePlain: string;
  hint: string;
  row: string;
  index: string;
  indexForm: string;
  addressText: string;
  sub: string;
  subNum: string;
  rowValue: string;
  total: string;
  totalExact: string;
  totalOpen: string;
  inputAddress: string;
  inputShare: string;
  suffix: string;
  readback: string;
  remove: string;
  ack: string;
  ackLead: React.ReactNode;
  ackBox: string;
  armed: string;
  armedHead: string;
  armedIcon: React.ReactNode;
  armedList: string;
  add: string;
  btn: string;
  btnOn: string;
  btnOff: string;
  /** The unarmed half of a two-press action: charcoal, like the room's End. */
  btnCharcoal: string;
  btnQuiet: string;
  /* ── The dashboard's own habits. OPTIONAL, and unset on the console, so
   * that surface renders exactly as before. Each copies a line the dashboard
   * already has (DashboardPanels unless noted). ── */
  /** Refresh's label while a read is in flight — Big Red's
   *  `{loading ? "Reading…" : "Refresh"}`. */
  refreshBusy?: string;
  /** The dashboard says "your Sigma wallet" wherever it asks for one
   *  (FeeVaultClaimCard, Big Red's button titles). */
  connect?: string;
  connectToDistribute?: string;
  /** "The honest reason when disabled", as the button's `title`
   *  (ActionButton) — the sentence already printed beside the button. */
  reasonAsTitle?: boolean;
  /** Icons in the dashboard's action buttons are 15 (Top up's Plus). */
  addIconSize?: number;
}

const VOCABULARY: Record<FeeShareSurface, Vocabulary> = {
  console: {
    card: "rounded-2xl border border-[#232723] bg-[#151815] p-3.5",
    panel: "rounded-xl border border-[#232723] bg-[#131613] p-3",
    title: "text-[22px] font-black tracking-[0.04em] text-white",
    pill: "inline-flex items-center gap-1 rounded-md bg-[#1e221e] px-1.5 py-px text-[11.5px] font-bold uppercase tracking-wider text-green-400",
    refresh: "ml-auto rounded-lg border border-[#232723] px-2 py-0.5 text-[11.5px] font-bold uppercase tracking-wider text-[#8a938a] hover:text-white disabled:opacity-50",
    lede: "mt-1 text-[14px] leading-snug text-[#8a938a]",
    notice: "mt-2.5 flex items-start gap-1.5 text-[12.5px] leading-snug",
    noticeOk: "text-green-400",
    noticeErr: "text-rose-300",
    noticeInfo: "text-[#c7cec7]",
    muted: "text-[13px] text-[#8a938a]",
    err: "text-[12.5px] leading-snug text-rose-300",
    panelTitle: "text-[13.5px] font-bold text-white",
    body: "text-[13px] leading-relaxed text-[#c7cec7]",
    label: "text-[12px] font-bold uppercase tracking-[0.12em] text-[#8a938a]",
    figure: "mt-0.5 text-[22px] font-black tabular-nums text-white",
    dl: "grid grid-cols-[auto_auto] gap-x-3 text-[12.5px] tabular-nums",
    dt: "text-[#8a938a]",
    dd: "text-right text-[#c7cec7]",
    fine: "text-[12.5px] leading-snug text-[#6f776f]",
    finePlain: "text-[12.5px] leading-snug text-[#c7cec7]",
    hint: "text-[12.5px] leading-snug text-[#8a938a]",
    row: "flex items-center gap-3 rounded-xl border border-[#232723] bg-[#131613] px-3 py-2 max-[480px]:flex-wrap max-[480px]:gap-x-3 max-[480px]:gap-y-1",
    index: "text-[12px] tabular-nums text-[#6f776f]",
    indexForm: "w-4 shrink-0 pt-3 text-[12px] tabular-nums text-[#6f776f]",
    addressText: "text-[13.5px] text-white",
    sub: "text-[12px] text-[#6f776f]",
    subNum: "text-[12px] tabular-nums text-[#6f776f]",
    rowValue: "text-[13.5px] font-bold tabular-nums text-white",
    total: "text-[12.5px] font-bold tabular-nums",
    totalExact: "text-green-400",
    totalOpen: "text-[#c7cec7]",
    inputAddress: cn(CONSOLE_INPUT, "font-mono text-[13.5px]"),
    inputShare: cn(CONSOLE_INPUT, "pr-7 text-right tabular-nums"),
    suffix: "pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-[#8a938a]",
    readback: "mt-1 hidden break-all font-mono text-[12px] leading-snug text-[#c7cec7] max-[480px]:block",
    remove: "mt-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8a938a] transition-colors hover:bg-[#1e221e] hover:text-white disabled:cursor-not-allowed disabled:opacity-30",
    ack: "ml-6 mt-1.5 flex cursor-pointer items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[12.5px] leading-snug text-amber-100",
    ackLead: null,
    ackBox: "mt-0.5 h-4 w-4 shrink-0 accent-amber-400",
    armed: "mt-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-3",
    armedHead: "flex items-start gap-1.5 text-[13px] font-extrabold text-amber-100",
    armedIcon: <AlertTriangle size={13} className="mt-0.5 shrink-0" />,
    armedList: "mt-1.5 list-disc space-y-1 pl-5 text-[12.5px] leading-snug text-amber-200",
    add: "inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#232723] bg-[#1e221e] px-3 text-[13px] font-bold text-white transition-colors hover:border-green-400/50 disabled:cursor-not-allowed disabled:text-[#5c635c]",
    btn: "inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-[14px] font-extrabold tracking-tight transition-all duration-150 ease-out will-change-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
    btnOn: "bg-green-500 text-black hover:-translate-y-0.5 hover:bg-green-400 active:translate-y-0 active:scale-[0.97]",
    btnOff: "cursor-not-allowed bg-[#1e221e] text-[#5c635c]",
    btnCharcoal: "border border-[#343a34] bg-[#1e221e] text-white hover:border-green-400/60",
    btnQuiet:
      "inline-flex h-11 items-center justify-center rounded-xl px-4 text-[14px] font-bold text-[#8a938a] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-50",
  },
  dashboard: {
    card: "rounded-2xl border border-[#232723] bg-[#151815] p-5",
    panel: "rounded-xl bg-[#0e100e] p-3",
    title: "text-lg font-bold text-white",
    pill: "inline-flex items-center gap-1 rounded-lg bg-green-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-green-400",
    refresh: "ml-auto rounded-lg border border-[#232723] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-400 hover:text-white disabled:opacity-50",
    lede: "mt-1 text-[13px] leading-relaxed text-ink-400",
    notice: "mt-3 flex items-start gap-1.5 rounded-xl px-3 py-2 text-[12px]",
    noticeOk: "bg-green-400/10 text-green-300",
    noticeErr: "bg-rose-500/10 text-rose-300",
    noticeInfo: "bg-[#0e100e] text-ink-400",
    muted: "text-[13px] text-ink-400",
    err: "text-[12px] leading-relaxed text-rose-300",
    panelTitle: "text-[13px] font-bold text-white",
    body: "text-[13px] leading-relaxed text-ink-400",
    label: "text-[10px] font-bold uppercase tracking-wider text-ink-500",
    figure: "mt-1 text-[18px] font-extrabold tabular-nums text-white",
    dl: "grid grid-cols-[auto_auto] gap-x-3 text-[12px] tabular-nums",
    dt: "text-ink-500",
    dd: "text-right text-ink-300",
    fine: "text-[11px] leading-relaxed text-ink-500",
    finePlain: "text-[11px] leading-relaxed text-ink-400",
    hint: "text-[11px] leading-relaxed text-ink-400",
    row: "flex items-center gap-3 rounded-xl bg-[#0e100e] p-3 max-[480px]:flex-wrap max-[480px]:gap-x-3 max-[480px]:gap-y-1",
    index: "text-[12px] tabular-nums text-ink-500",
    indexForm: "w-4 shrink-0 pt-2 text-[12px] tabular-nums text-ink-500",
    addressText: "text-[13px] text-white",
    sub: "text-[11px] text-ink-500",
    subNum: "text-[11px] tabular-nums text-ink-500",
    rowValue: "text-[14px] font-bold tabular-nums text-white",
    total: "text-[12px] font-bold tabular-nums",
    totalExact: "text-green-400",
    totalOpen: "text-ink-300",
    inputAddress: cn(DASHBOARD_INPUT, "font-mono text-[13px]"),
    inputShare: cn(DASHBOARD_INPUT, "pr-7 text-right tabular-nums"),
    suffix: "pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[13px] text-ink-500",
    readback: "mt-1 hidden break-all font-mono text-[12px] leading-snug text-ink-300 max-[480px]:block",
    remove: "mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-ink-400 transition-colors hover:bg-[#1e221e] hover:text-white disabled:cursor-not-allowed disabled:opacity-50",
    ack: cn("ml-6 mt-1.5 flex cursor-pointer items-start gap-2", DASHBOARD_NOTE),
    ackLead: DASHBOARD_NOTE_ICON,
    ackBox: "mt-0.5 h-4 w-4 shrink-0 accent-green-400",
    armed: cn("mt-4", DASHBOARD_NOTE),
    armedHead: "flex items-start gap-2 text-[13px] font-bold text-white",
    armedIcon: DASHBOARD_NOTE_ICON,
    armedList: "mt-1.5 list-disc space-y-1 pl-5",
    add: cn("inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[13px] font-bold transition-colors enabled:hover:bg-[#1e221e] enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-50", DASHBOARD_NEUTRAL),
    btn: "inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
    btnOn: "bg-green-400 text-green-950 hover:bg-green-300",
    btnOff: DASHBOARD_NEUTRAL,
    btnCharcoal: cn(DASHBOARD_NEUTRAL, "hover:bg-[#1e221e] hover:text-white"),
    btnQuiet:
      "inline-flex h-9 items-center justify-center rounded-xl px-3 text-[13px] font-bold text-ink-400 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-50",
    refreshBusy: "Reading…",
    connect: "Connect your Sigma wallet",
    connectToDistribute: "Connect your Sigma wallet to distribute",
    reasonAsTitle: true,
    addIconSize: 15,
  },
};

/* ── Figures ──────────────────────────────────────────────────────────── */

const WHOLE_PERCENT = SHARE_BPS_TOTAL / 100;
/** Whole basis points as a percentage, always to the basis point. */
const pctText = (bps: number) => `${(bps / 100).toFixed(2)}%`;

/** What may sit in a share field while it is being typed. */
const SHARE_TYPING = /^\d{0,3}(\.\d{0,2})?$/;
/** What a share field must hold to be a share. */
const SHARE_TYPED = /^(\d{1,3}(\.\d{0,2})?|\.\d{1,2})$/;

/** A typed percentage as whole basis points; NaN when it is not a share, so
 *  the list's own rule (validateShareList) is what refuses it. */
function typedShareBps(typed: string): number {
  const t = typed.trim();
  if (!SHARE_TYPED.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

const shortAddress = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
const shortSig = (s: string) => `${s.slice(0, 8)}…`;

interface Row {
  id: number;
  address: string;
  /** The share as typed, a percentage. */
  share: string;
  /** The creator ticked the program-controlled-account acknowledgement for
   *  THIS address (ShareListInput.programControlled). Cleared by any edit to
   *  the address. */
  ack?: boolean;
}

type Action = "lock" | "distribute";

/** Every Solana-address-shaped token in a pasted block, in order. One token
 *  is an ordinary paste into one field; several are a pasted LIST. */
const PASTED_ADDRESS = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;
type Notice = { tone: "ok" | "err" | "info"; text: string };

/** The sentence for a failed action. Wallet and program refusals come from
 *  the shared table; this screen's own pre-checks are written for the reader
 *  already. Anything else gets a plain line — never a raw exception. */
function errorText(e: unknown): string {
  if (e instanceof TxError) return describeTxError(e);
  if (e instanceof NoWalletError) return "Connect your Sigma wallet first.";
  if (e instanceof NotConfiguredError) return "The Sigma launchpad is not configured in this environment, so nothing can be signed here.";
  return "Something went wrong before anything was sent. Try again.";
}

const isDeclined = (e: unknown) => e instanceof TxError && e.code === "SIGN_REJECTED";

/** The screen's one-line description — the sentence under its title. */
function FeeShareLede({ ticker }: { ticker?: string | null }) {
  const coin = ticker ? `$${ticker}` : "this coin";
  return (
    <>
      Split {coin}&rsquo;s creator fees between up to {MAX_CONFIGURABLE_SHAREHOLDERS} wallets, in one transaction.
      The list is written once, on chain, and locked for good.
    </>
  );
}

export function FeeShareSetup({
  mint,
  ticker,
  intro,
  preview,
  onSkip,
  onDone,
  doneLabel = "Continue",
  onChainChange,
  surface = "console",
  className,
}: FeeShareSetupProps) {
  const V = VOCABULARY[surface];
  const { readFeeSharing, lockFeeShares, distributeCreatorFees, walletAddress, connect } = useSigma();

  // A fixture mint is not on any chain; a string that is not an address has
  // nothing to read either. Both render the unavailable line, never a form.
  const mintPk = useMemo(() => {
    if (isFixtureMint(mint)) return null;
    try {
      return new PublicKey(mint);
    } catch {
      return null;
    }
  }, [mint]);
  const coin = ticker ? `$${ticker}` : "this coin";

  const [view, setView] = useState<FeeSharingView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Null until the creator edits: the list then follows the chain's default
   *  (the creator alone, the whole) without an effect copying it into state. */
  const [rows, setRows] = useState<Row[] | null>(null);
  const [nextId, setNextId] = useState(1);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState<{ action: Action; stage: "signing" | "reading" } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [left, setLeft] = useState(false);
  /** A press of Refresh is in flight, on a surface whose vocabulary has a
   *  word for it. */
  const [rereading, setRereading] = useState(false);

  const refresh = useCallback(async (): Promise<FeeSharingView | null> => {
    if (preview || !mintPk) return null;
    try {
      const v = await readFeeSharing(mintPk);
      setView(v);
      setLoadError(null);
      return v;
    } catch (e) {
      setLoadError(errorText(e));
      return null;
    }
  }, [preview, mintPk, readFeeSharing]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /* ── The list ───────────────────────────────────────────────────────── */

  // Before any edit: the wallet the chain pays today, holding the whole —
  // the config's admin once it exists, the market's creator before.
  const defaultOwner = view?.config?.admin.toBase58() ?? view?.marketCreator?.toBase58() ?? walletAddress ?? "";
  const list: Row[] = useMemo(
    () => rows ?? [{ id: 0, address: defaultOwner, share: String(WHOLE_PERCENT) }],
    [rows, defaultOwner]
  );
  const inputs: ShareListInput[] = useMemo(
    () => list.map((r) => ({ address: r.address.trim(), shareBps: typedShareBps(r.share), programControlled: r.ack === true })),
    [list]
  );
  const forbidden = useMemo(() => {
    // Derivable only once the program id is set; without it the screen is in
    // its "not configured" state and never validates a list.
    if (!mintPk || !view?.addresses) return [];
    try {
      return forbiddenShareholderAddresses(mintPk);
    } catch {
      return [];
    }
  }, [mintPk, view?.addresses]);
  const checked = useMemo(() => validateShareList(inputs, { forbidden }), [inputs, forbidden]);
  const refusals: ShareListRefusal[] = checked.ok ? [] : checked.refusals;
  const total = checked.totalBps;
  const exact = total === SHARE_BPS_TOTAL;

  const edit = (next: Row[]) => {
    setRows(next);
    // The confirmation was for the list as it stood.
    setArmed(false);
    setNotice(null);
  };
  const setRow = (id: number, patch: Partial<Row>) =>
    edit(
      list.map((r) =>
        r.id === id
          ? // The acknowledgement was given for the address as it stood.
            { ...r, ...patch, ack: patch.address !== undefined && patch.address !== r.address ? false : (patch.ack ?? r.ack) }
          : r
      )
    );
  const addRow = () => {
    if (list.length >= MAX_CONFIGURABLE_SHAREHOLDERS) return;
    edit([...list, { id: nextId, address: "", share: "" }]);
    setNextId(nextId + 1);
  };
  /** A paste into an address field. One address (or anything that is not a
   *  list of addresses) is left to the field. Several addresses are a pasted
   *  LIST: they fill this row and new rows after it, shares left to type —
   *  unless the list would then be longer than the cap, in which case NOTHING
   *  is changed and the creator is told why. Never trimmed to fit: dropping
   *  the last wallets of a list that is about to be locked for good is not a
   *  thing to do quietly. */
  const pasteAddresses = (id: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").match(PASTED_ADDRESS) ?? [];
    if (pasted.length < 2) return;
    e.preventDefault();
    const at = list.findIndex((r) => r.id === id);
    if (at < 0) return;
    const count = list.length - 1 + pasted.length;
    if (count > MAX_CONFIGURABLE_SHAREHOLDERS) {
      setArmed(false);
      setNotice({ tone: "err", text: `${shareListTooLongSentence(count)} Nothing was added.` });
      return;
    }
    const added: Row[] = pasted.map((address, i) =>
      i === 0 ? { ...list[at], address, ack: false } : { id: nextId + i - 1, address, share: "" }
    );
    edit([...list.slice(0, at), ...added, ...list.slice(at + 1)]);
    setNextId(nextId + pasted.length - 1);
  };
  const removeRow = (id: number) => edit(list.filter((r) => r.id !== id));

  /* ── Who may act ────────────────────────────────────────────────────── */

  const config = view?.config ?? null;
  const locked = !!view?.locked;
  const blocker = view && !config ? (view.createBlockers[0] ?? null) : null;
  // No config: only the market's creator. Set up but unlocked: only the
  // wallet that set it up. Both are the programs' rules, read before a prompt.
  const writer = config ? config.admin.toBase58() : (view?.marketCreator?.toBase58() ?? null);
  const isWriter = !!walletAddress && walletAddress === writer;
  // The one action: a valid list, locked — together with the handover when
  // no config exists yet. Nothing is offered for a list the rule refuses.
  const canLock = !busy && !left && isWriter && checked.ok;
  /** A connected wallet that is not the one the programs let write. */
  const notWriter = !!view && !locked && !blocker && !!walletAddress && !isWriter;

  /* ── Actions ────────────────────────────────────────────────────────── */

  const fail = (e: unknown) => {
    if (isDeclined(e)) {
      setNotice({ tone: "info", text: "Signature declined — nothing was sent, and your list is as you left it." });
    } else {
      setNotice({ tone: "err", text: errorText(e) });
    }
  };

  const run = async (action: Action) => {
    if (!mintPk || busy) return;
    setArmed(false);
    setNotice(null);
    setBusy({ action, stage: "signing" });
    try {
      let outcome: DistributionOutcome | null = null;
      let r: { signature: string };
      if (action === "lock") {
        // ONE transaction: the handover and the list together when no config
        // exists, the list alone when one sits unlocked on chain.
        r = await lockFeeShares(mintPk, inputs);
      } else {
        const d = await distributeCreatorFees(mintPk);
        r = d;
        outcome = d.outcome;
      }
      // The transaction confirmed. What is SAID depends on what the chain
      // now reads — the config in the state this action was meant to leave.
      setBusy({ action, stage: "reading" });
      const after = await refresh();
      onChainChange?.();
      const landed = action === "lock" ? !!after?.locked : after !== null;
      if (!landed) {
        setNotice({
          tone: "info",
          text: `The transaction confirmed (${shortSig(r.signature)}), but the fee sharing config could not be read back from the chain yet. Refresh before relying on it.`,
        });
      } else if (action === "lock") {
        setNotice({ tone: "ok", text: `Share list locked on chain · ${shortSig(r.signature)}` });
      } else {
        // What is said is what MOVED: the amount and wallet count from the
        // confirmed transaction, and what the config now holds back, from the
        // read-back. Never "distributed" on the strength of a confirmation.
        const held = after?.balances?.owed ?? 0n;
        const sig = shortSig(r.signature);
        if (outcome && outcome.paid === 0n) {
          setNotice({
            tone: "info",
            text:
              `The transaction confirmed (${sig}), but no wallet could be paid by it.` +
              (held > 0n ? ` ${formatFeeSol(held)} stays held for the wallets it belongs to.` : ""),
          });
        } else if (outcome && held > 0n) {
          setNotice({
            tone: "info",
            text: `Paid ${formatFeeSol(outcome.paid)} to ${outcome.paidWallets} of ${outcome.wallets} wallets · ${sig}. ${formatFeeSol(held)} is held for wallets that cannot receive it yet.`,
          });
        } else if (outcome) {
          setNotice({
            tone: "ok",
            text: `Paid ${formatFeeSol(outcome.paid)} to ${outcome.paidWallets === 1 ? "1 wallet" : `${outcome.paidWallets} wallets`} · ${sig}`,
          });
        } else if (held > 0n) {
          setNotice({
            tone: "info",
            text: `The distribution confirmed (${sig}), but the amounts it paid could not be read back yet. ${formatFeeSol(held)} is held for wallets that could not receive it.`,
          });
        } else {
          setNotice({
            tone: "info",
            text: `The distribution confirmed (${sig}) and nothing is held back for any wallet. The amounts it paid could not be read back yet.`,
          });
        }
      }
    } catch (e) {
      // "Nothing payable" from the hook names the wallets. When the amount it
      // judged was only rounding dust (the chain moved since this screen read
      // it), no wallet is at fault: say the amount is too small to split.
      if (action === "distribute" && e instanceof TxError && e.code === "FEE_SHARING_NOTHING_PAYABLE") {
        const now = await refresh();
        if (now?.balances?.belowSplit && now.balances.owed === 0n) {
          setNotice({
            tone: "info",
            text: `Nothing to distribute yet — the ${formatFeeSol(now.balances.distributable)} here is rounding too small to split into any share. Nothing was sent.`,
          });
          return;
        }
      }
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const press = () => {
    if (armed) void run("lock");
    else {
      setNotice(null);
      setArmed(true);
    }
  };

  const reread = async () => {
    // Only a surface that says "Reading…" tracks the press; the console's
    // Refresh is the plain re-read it has always been.
    if (!V.refreshBusy) return void refresh();
    setRereading(true);
    try {
      await refresh();
    } finally {
      setRereading(false);
    }
  };

  const leave = (fn: (() => void) | undefined) => {
    if (!fn || busy) return;
    setLeft(true);
    fn();
  };

  /* ── Render ─────────────────────────────────────────────────────────── */

  const lockedPill = locked ? (
    <span className={V.pill}>
      <Lock size={11} /> Locked
    </span>
  ) : null;
  const refreshButton =
    view && !preview ? (
      <button
        type="button"
        onClick={() => void reread()}
        disabled={!!busy || rereading}
        title="Re-read the fee sharing config and both fee vaults from the chain"
        className={V.refresh}
      >
        {V.refreshBusy && (rereading || busy?.stage === "reading") ? V.refreshBusy : "Refresh"}
      </button>
    ) : null;

  const header = (showLede: boolean) => (
    <div>
      {intro ? <p className="mb-1.5 text-[13px] font-bold text-green-400">{intro}</p> : null}
      <div className="flex items-center gap-2">
        <h2 className={V.title}>Share your fees</h2>
        {lockedPill}
        {refreshButton}
      </div>
      {/* The invitation only where it can be acted on (the form) or is
          describing what was done (the locked list) — never above a refusal. */}
      {showLede ? (
        <p className={V.lede}>
          <FeeShareLede ticker={ticker} />
        </p>
      ) : null}
    </div>
  );

  const noticeLine = notice ? (
    <p
      role={notice.tone === "err" ? "alert" : "status"}
      className={cn(
        V.notice,
        notice.tone === "ok" ? V.noticeOk : notice.tone === "err" ? V.noticeErr : V.noticeInfo
      )}
    >
      {notice.tone === "ok" ? (
        <Check size={12} className="mt-px shrink-0" />
      ) : notice.tone === "err" ? (
        <AlertTriangle size={12} className="mt-px shrink-0" />
      ) : null}
      {notice.text}
    </p>
  ) : null;

  const exits =
    onSkip || onDone ? (
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {onDone && (locked || blocker || notWriter || (!view && (preview || !mintPk || loadError))) ? (
          <button type="button" disabled={!!busy || left} onClick={() => leave(onDone)} className={cn(V.btn, busy || left ? V.btnOff : V.btnOn)}>
            {left ? <Loader2 size={15} className="animate-spin" /> : null}
            {doneLabel}
          </button>
        ) : null}
        {onSkip && !locked && !blocker && view && !notWriter ? (
          <>
            <button type="button" disabled={!!busy || left} onClick={() => leave(onSkip)} className={V.btnQuiet}>
              {left ? <Loader2 size={15} className="mr-2 animate-spin" /> : null}
              Skip for now
            </button>
            <span className={V.fine}>
              {config
                ? "Skipping leaves the list unlocked: every creator fee keeps going to the wallet that set this up until a list is locked."
                : "Skipping writes nothing. Your fees keep following the split you set at launch, and you can do this later from your dashboard."}
            </span>
          </>
        ) : null}
      </div>
    ) : null;

  const shell = (body: React.ReactNode, showLede = false) => (
    <section className={cn(V.card, className)} aria-label="Share your fees">
      {header(showLede)}
      {body}
      {exits}
    </section>
  );

  if (preview) {
    return shell(<p className={cn("mt-3", V.muted)}>Preview data — a demo launch has no fee sharing config on chain, so there is nothing to read or sign.</p>);
  }
  if (!mintPk) {
    return shell(<p className={cn("mt-3", V.muted)}>Fee sharing is a Solana contract, and this launch&rsquo;s mint is not a Solana address on this cluster.</p>);
  }
  if (!view) {
    return shell(
      loadError ? (
        <div className="mt-3">
          <p role="alert" className={cn("flex items-start gap-1.5", V.err)}>
            <AlertTriangle size={12} className="mt-px shrink-0" />
            Could not read fee sharing from the chain. {loadError}
          </p>
          <button type="button" onClick={() => void refresh()} className={cn(V.btnQuiet, "mt-1 px-0")}>
            Try again
          </button>
        </div>
      ) : (
        <p role="status" className={cn("mt-3 inline-flex items-center gap-1.5", V.muted)}>
          <Loader2 size={13} className="animate-spin" /> Reading fee sharing from the chain…
        </p>
      )
    );
  }

  /* ── The program is not here: one plain line, nothing about why ─────── */
  if (blocker === "NOT_CONFIGURED") {
    return shell(<p className={cn("mt-3", V.muted)}>{FEE_SHARING_UNAVAILABLE_COPY}</p>);
  }

  /* ── Not eligible: the chain's reason, nothing to sign ──────────────── */
  if (blocker) {
    return shell(
      <div className={cn(V.panel, "mt-3")}>
        <div className={V.panelTitle}>Fee sharing is not available for {coin}</div>
        <p className={cn("mt-1", V.body)}>{describeFeeSharingCreateBlocker(blocker)}</p>
      </div>
    );
  }

  /* ── A config exists: what it holds, and the permissionless payout ──── */
  const balances = view.balances;
  // Nothing above the floors and nothing held back: the call would land, pay
  // nobody and cost the caller the network fee (the hook refuses it too).
  //
  // "Nothing" includes rounding dust: an amount so small that every
  // shareholder's floored share of it is 0 lamports (the program's own
  // `share_of`). A round always leaves up to (shareholders − 1) such lamports
  // behind, and dividing them would pay nobody — that is "too small to
  // split", never a fault of any wallet.
  const noNewMoney = !!balances && (balances.distributable === 0n || balances.belowSplit);
  const nothingToPay = !balances || (noNewMoney && balances.owed === 0n);
  // Nothing new, but an amount is held for a wallet a past distribution could
  // not pay. The press is the only way to pay it once that wallet can be
  // credited, so it stays available — labelled for what it does. The hook
  // reads the wallets first and refuses, before the prompt, a press that
  // would pay nobody.
  const onlyHeld = !!balances && noNewMoney && balances.owed > 0n;
  /** Lamports of rounding dust shown as such, not as money to distribute. */
  const dust = balances?.belowSplit ? balances.distributable : 0n;
  const payout =
    config && balances ? (
      <div className={cn(V.panel, "mt-3")}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div>
            <div className={V.label}>Ready to distribute</div>
            <div className={V.figure}>{formatFeeSol(balances.distributable - dust)}</div>
          </div>
          <dl className={V.dl}>
            <dt className={V.dt}>Bonding-curve fees</dt>
            <dd className={V.dd}>{formatFeeSol(balances.launchpadVault)}</dd>
            <dt className={V.dt}>Pool fees</dt>
            <dd className={V.dd}>{formatFeeSol(balances.dexVault)}</dd>
            <dt className={V.dt}>Already collected</dt>
            <dd className={V.dd}>{formatFeeSol(balances.config)}</dd>
            {balances.owed > 0n ? (
              <>
                <dt className={V.dt}>Held for unpaid wallets</dt>
                <dd className={V.dd}>{formatFeeSol(balances.owed)}</dd>
              </>
            ) : null}
          </dl>
        </div>
        <p className={cn("mt-2", V.fine)}>
          Real SOL, read on chain. Anyone can distribute: it collects both venues&rsquo; fees and pays every wallet its
          share in one transaction, and the caller pays only the cost of sending it (the network fee, plus any
          priority fee or tip their own trade settings add). A wallet that cannot be paid yet keeps its amount held
          for it — nobody else can take it.
        </p>
        {dust > 0n ? (
          <p className={cn("mt-1.5", V.finePlain)}>
            {dust === 1n ? "1 lamport" : `${dust.toLocaleString("en-US")} lamports`} of rounding{" "}
            {dust === 1n ? "stays" : "stay"} with this list — too little to split into{" "}
            {config.shareholders.length === 1 ? "its share" : `${config.shareholders.length} shares`}. It is paid out with
            the next fees that accrue.
          </p>
        ) : null}
        {onlyHeld ? (
          <p className={cn("mt-1.5", V.finePlain)}>
            No new fees have accrued. {formatFeeSol(balances.owed)} is held for{" "}
            {config.owed.filter((o) => o > 0n).length === 1 ? "a wallet" : "wallets"} that could not be paid — an empty
            wallet, or one that is no longer an ordinary account. It is paid the next time a distribution runs and that
            wallet can receive it; until then a retry is refused before anything is signed.
          </p>
        ) : null}
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          {walletAddress ? (
            <button
              type="button"
              disabled={nothingToPay || !!busy || left}
              onClick={() => void run("distribute")}
              className={cn(V.btn, nothingToPay || busy || left ? V.btnOff : V.btnOn)}
            >
              {busy?.action === "distribute" ? <Loader2 size={15} className="animate-spin" /> : null}
              {busy?.action === "distribute"
                ? busy.stage === "signing"
                  ? "Confirm in your wallet…"
                  : "Reading the chain…"
                : nothingToPay
                  ? "Nothing to distribute yet"
                  : onlyHeld
                    ? "Retry held payouts"
                    : "Distribute now"}
            </button>
          ) : (
            <button type="button" onClick={() => void connect().catch(() => undefined)} className={cn(V.btn, V.btnCharcoal)}>
              {V.connectToDistribute ?? "Connect wallet to distribute"}
            </button>
          )}
        </div>
      </div>
    ) : null;

  /* ── Locked: read-only, for good ────────────────────────────────────── */
  if (locked && config) {
    return shell(
      <>
        <p className={cn("mt-3", V.body)}>
          This list is locked on chain and can never be changed. Every creator fee {coin} earns is paid to these
          wallets in these shares. If {coin} has a creator&rsquo;s hour, no creator fee is charged during it, so
          nothing accrues here for trades made in that hour.
        </p>
        <ul className="mt-2.5 space-y-1.5">
          {config.shareholders.map((s, i) => {
            const address = s.address.toBase58();
            const owed = config.owed[i] ?? 0n;
            return (
              // The address is printed WHOLE, wrapping where it must (break-all,
              // never truncate): this list is irreversible, and a reader has
              // to be able to check every character. On a phone the share
              // drops under the address — the same row, stacked.
              <li key={address} className={V.row}>
                <span className={cn("w-4 shrink-0", V.index, "max-[480px]:self-start max-[480px]:pt-0.5")}>{i + 1}</span>
                <span className="min-w-0 flex-1 max-[480px]:basis-[calc(100%-1.75rem)]">
                  <span className={cn("block break-all font-mono", V.addressText)} title={address}>
                    {address}
                  </span>
                  <span className={cn("block", V.sub)}>
                    {address === walletAddress ? "Your wallet · " : ""}
                    {owed > 0n ? `${formatFeeSol(owed)} held for this wallet — paid on the next distribution it can receive` : "Nothing owed"}
                  </span>
                </span>
                <span className="shrink-0 text-right max-[480px]:ml-7 max-[480px]:flex max-[480px]:items-baseline max-[480px]:gap-2 max-[480px]:text-left">
                  <span className={cn("block", V.rowValue)}>{pctText(s.shareBps)}</span>
                  <span className={cn("block", V.subNum)}>of creator fee</span>
                </span>
              </li>
            );
          })}
        </ul>
        {payout}
        {noticeLine}
      </>,
      true
    );
  }

  /* ── Not this wallet's to write: say whose it is, offer no form ─────── */
  if (notWriter) {
    return shell(
      <>
        <div className={cn(V.panel, "mt-3")}>
          <div className={V.panelTitle}>Fee sharing for {coin} is not yours to set up from this wallet</div>
          <p className={cn("mt-1", V.body)}>
            {config
              ? "Only the wallet that set up fee sharing for this launch can write its share list. Until it does, every creator fee is paid to that wallet."
              : "Only the token's creator can share its creator fees. Connect the wallet that launched it."}
          </p>
        </div>
        {config ? payout : null}
        {noticeLine}
      </>
    );
  }

  /* ── The form: no config yet, or set up and waiting for its one write ─ */
  const rowFaults = (i: number, row: Row) =>
    refusals.filter(
      (r) =>
        r.index === i &&
        // An untouched field is not a mistake yet; the Lock button's own line
        // says what is still missing. Once the shares already add up to the
        // whole, though, an empty field IS what blocks the lock ("Fix the rows
        // above") — so it is marked, never left blank under a green total.
        (exact || (r.code === "SHARE_BPS_INVALID" ? row.share !== "" : row.address.trim() !== ""))
    );
  const listFaults = refusals.filter((r) => r.index === undefined);
  /** A row whose address no private key signs for, and which is not one the
   *  program refuses outright: the acknowledgement is offered under it. */
  const needsAck = (row: Row) => {
    const a = row.address.trim();
    return a !== "" && !forbidden.includes(a) && isOffCurveAddress(a);
  };
  const ackedCount = list.filter((r) => r.ack === true && needsAck(r)).length;
  const editable = !busy && !left;
  /** Why the list cannot be locked as it stands — the line beside the
   *  button, and its `title` where the surface gives a disabled button one.
   *  Null while it can be locked, and while something is in flight. */
  const lockRefusal =
    walletAddress && !checked.ok && !busy
      ? exact
        ? "Fix the rows above to lock."
        : "The shares must add up to exactly the whole before the list can be locked."
      : null;

  return shell(
    <>
      {config ? (
        <p className={cn("mt-3", V.body)}>
          Fee sharing is set up for {coin}, and its list has not been locked yet. Until it is, every creator fee is
          paid to <span className="font-mono text-white" title={config.admin.toBase58()}>{shortAddress(config.admin.toBase58())}</span>.
          The list can be written exactly once.
        </p>
      ) : null}

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className={V.label}>
          Shareholders · {list.length} of {MAX_CONFIGURABLE_SHAREHOLDERS}
        </div>
        <div
          aria-live="polite"
          className={cn("shrink-0 whitespace-nowrap", V.total, exact ? V.totalExact : V.totalOpen)}
          title="Shares are percentages of this coin's creator fee, not of trade volume, and must add up to exactly 100%"
        >
          {pctText(total)} / {WHOLE_PERCENT}%
        </div>
      </div>

      <ul className="mt-1.5 space-y-2">
        {list.map((row, i) => {
          const faults = rowFaults(i, row);
          const bps = typedShareBps(row.share);
          return (
            <li key={row.id}>
              {/* On a phone the address takes the row and the share drops
                  under it (a wrap of the same row, not another layout), and
                  the typed address is read back in full beneath its field:
                  an input cannot wrap, and this list is irreversible. */}
              <div className="flex items-start gap-2 max-[480px]:flex-wrap">
                <span className={V.indexForm}>{i + 1}</span>
                <div className="min-w-0 flex-1 max-[480px]:basis-[calc(100%-1.5rem)]">
                  <input
                    aria-label={`Shareholder ${i + 1} wallet address`}
                    className={V.inputAddress}
                    value={row.address}
                    onChange={(e) => setRow(row.id, { address: e.target.value })}
                    onPaste={(e) => pasteAddresses(row.id, e)}
                    placeholder="Wallet address"
                    spellCheck={false}
                    autoComplete="off"
                    disabled={!editable}
                  />
                  {row.address.trim() !== "" ? (
                    <div
                      data-share-address-readback
                      className={V.readback}
                    >
                      {row.address.trim()}
                    </div>
                  ) : null}
                  {row.address.trim() !== "" && row.address.trim() === walletAddress ? (
                    <div className={cn("mt-1", V.sub)}>Your wallet</div>
                  ) : null}
                </div>
                <div className="w-[104px] shrink-0 max-[480px]:ml-6">
                  <div className="relative">
                    <input
                      aria-label={`Shareholder ${i + 1} share, percent`}
                      className={V.inputShare}
                      value={row.share}
                      onChange={(e) => {
                        if (SHARE_TYPING.test(e.target.value)) setRow(row.id, { share: e.target.value });
                      }}
                      placeholder="0.00"
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={!editable}
                    />
                    <span className={V.suffix}>%</span>
                  </div>
                  <div className={cn("mt-1 text-right", V.subNum)}>
                    {Number.isNaN(bps) ? "— of fee" : `${pctText(bps)} of fee`}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Remove shareholder ${i + 1}`}
                  onClick={() => removeRow(row.id)}
                  disabled={!editable || list.length <= 1}
                  className={V.remove}
                >
                  <X size={15} />
                </button>
              </div>
              {faults.map((f) => (
                <p key={f.code} role="alert" className={cn("ml-6 mt-1 flex items-start gap-1.5", V.err)}>
                  <AlertTriangle size={12} className="mt-px shrink-0" />
                  {f.message}
                </p>
              ))}
              {needsAck(row) ? (
                <label className={V.ack}>
                  {V.ackLead}
                  <input
                    type="checkbox"
                    className={V.ackBox}
                    checked={row.ack === true}
                    onChange={(e) => setRow(row.id, { ack: e.target.checked })}
                    disabled={!editable}
                  />
                  <span>{SHARE_PROGRAM_CONTROLLED_ACK_LABEL}</span>
                </label>
              ) : null}
            </li>
          );
        })}
      </ul>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={addRow}
          disabled={!editable || list.length >= MAX_CONFIGURABLE_SHAREHOLDERS}
          className={V.add}
        >
          <Plus size={V.addIconSize ?? 14} /> Add wallet
        </button>
        {list.length >= MAX_CONFIGURABLE_SHAREHOLDERS && !listFaults.some((f) => f.code === "SHARE_COUNT") ? (
          <span className={V.hint}>
            {MAX_CONFIGURABLE_SHAREHOLDERS} wallets is the most a share list can hold.
          </span>
        ) : null}
        {listFaults.map((f) => (
          <span key={f.code} className={V.hint}>
            {f.message}
          </span>
        ))}
      </div>

      <p className={cn("mt-2.5", V.fine)}>
        Every wallet must already exist and hold some SOL — a share cannot be given to an empty address, a token
        account or a program. Every wallet in the list is checked on chain before anything is signed.
        {!config && view.createCostLamports > 0n
          ? ` Setting this up deposits about ${formatFeeSol(view.createCostLamports)} of account rent from your wallet, on top of the network fee.`
          : ""}
      </p>

      {armed ? (
        <div role="alert" className={V.armed}>
          <p className={V.armedHead}>
            {V.armedIcon}
            This cannot be undone.
          </p>
          <ul className={V.armedList}>
            <li>
              Once locked, this list can never be changed. No wallet can be added, removed or given a different
              share — not by you, and not by Sigma.
            </li>
            <li>
              It replaces the team, dev and holders split for {coin}. Every creator fee this coin earns, on the
              bonding curve and after it graduates, is paid to {list.length === 1 ? "this wallet" : `these ${list.length} wallets`} in the shares above.
            </li>
            <li>
              If {coin} has a creator&rsquo;s hour, the creator fee is not charged during it: traders keep it, and
              the list is paid nothing for trades made in that hour. That hour stays where it is set: it can no
              longer be moved once the creator fees are handed over. Holders stop earning new rewards either way.
            </li>
            <li>Big Red can never be turned on for {coin} afterwards.</li>
            <li>A wrong address cannot be corrected. Check every one.</li>
            {!config ? (
              <li>
                One transaction does both: it hands the creator fees over and locks this list. If any part of it
                is refused, nothing changes.
              </li>
            ) : null}
            {ackedCount > 0 ? (
              <li>
                {ackedCount === 1 ? "One address is" : `${ackedCount} addresses are`} not an ordinary wallet: you
                confirmed {ackedCount === 1 ? "it is a program-controlled account" : "they are program-controlled accounts"},
                such as a multisig vault. Sigma has not verified that anyone can move SOL out of{" "}
                {ackedCount === 1 ? "it" : "them"}; if nobody can, that share is lost for good.
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        {!walletAddress ? (
          <button type="button" onClick={() => void connect().catch(() => undefined)} className={cn(V.btn, V.btnCharcoal)}>
            {V.connect ?? "Connect wallet"}
          </button>
        ) : (
          <button
            type="button"
            disabled={!canLock}
            onClick={press}
            aria-pressed={armed}
            title={V.reasonAsTitle && lockRefusal ? lockRefusal : undefined}
            className={cn(V.btn, !canLock ? V.btnOff : armed ? V.btnOn : V.btnCharcoal)}
          >
            {busy && busy.action !== "distribute" ? <Loader2 size={15} className="animate-spin" /> : <Lock size={15} />}
            {busy && busy.action !== "distribute"
              ? busy.stage === "signing"
                ? "Confirm in your wallet…"
                : "Reading the chain…"
              : armed
                ? "Confirm — lock forever"
                : "Lock shares"}
          </button>
        )}
        {armed ? (
          <button type="button" onClick={() => setArmed(false)} className={V.btnQuiet}>
            Cancel
          </button>
        ) : null}
        {lockRefusal ? <span className={V.fine}>{lockRefusal}</span> : null}
      </div>

      {noticeLine}
      {/* Set up but unlocked: fees already flow through the config, so the
          permissionless payout is live here too. */}
      {config ? payout : null}
    </>,
    true
  );
}
