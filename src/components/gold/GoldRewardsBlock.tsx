"use client";

// GoldRewardsBlock — the token page's "Rewards to holders" block for a Gold
// launch (docs/TOKEN_CONTRACTS_SPEC.md §1.2): total reflected so far, the
// creator's hour, holders enrolled, the viewer's claimable, and the two real
// buttons — Enroll (opt in, D4) and Claim — signed by the connected wallet.
//
// Mounted in TokenTradingView as one import and one JSX block, like the
// PaperHandsTaxLine in SimpleSwapPanel. Renders NOTHING for a market that is
// not Gold (the chain says so: no GoldConfig at ["gold", mint]); on Robinhood
// it hands off to RobinhoodGoldRewards below, which reads the SigmaGoldToken
// itself (a plain ERC-20 has no `goldHourUtc`, so it renders nothing there
// either). The mount can be unconditional and no surface has to carry a
// second copy of "is this Gold".
//
// Honest by construction. Every figure is read from the chain in ONE batched
// read (src/lib/gold/read.ts) and the claimable is the program's own
// arithmetic (encode.ts claimableLamports, floored as math.rs floors), so the
// number shown is the number `claim` pays. With the program id unset the
// block says so in one line rather than inventing a figure. The copy states
// the reflection as a share of the creator leg, PART of the 1.3% total —
// never as an addition to it — and it is SPLIT-AWARE (fee-split pivot,
// 2026-10-11): on a split launch the HOLDERS share of the leg reflects and
// the hour waives that share only (team and dev are paid in the hour); on a
// pre-pivot Gold launch (no split) the whole leg reflects and the hour waives
// it all. Every figure is a fees.ts label built from the row's split, never
// typed.
//
// HANDED OVER (fee sharing, 2026-11-15). Once the creator hands the whole
// creator leg to a fee sharing list, nothing new reflects to holders —
// so the split paragraph goes and the block says so. Enroll goes too (a new
// enrolment can never earn) unless fees are still WAITING in the vault for
// the first enrolled wallet. The stats and Claim stay: what already
// reflected is still owed.
//
// THE HOUR STILL RUNS on a handed-over coin (founder, 2026-11-15, second
// round): inside it the chain waives the WHOLE creator fee — the trader keeps
// it and the sharing list is paid nothing for those trades. So the hour chip
// stays (it is this market's own GoldConfig.hour_utc, the value the trade
// reads) and the sentence prices the hour at the total less the whole leg
// (`tierCreatorLegWaivedFeeLabel`), not at the split's holders-only figure. A
// config with no hour (255) shows no chip and says the total never changes.

import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Coins, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import {
  badgeChainFrom,
  goldHourFeeLabelFor,
  handedOverNoHourInfo,
} from "@/lib/launchpad/badges";
import { useHandedOver } from "@/lib/feeSharing/useHandedOver";
import {
  creatorFeeLabelFor,
  holdersFeeLabelFor,
  tierCreatorFeeLabel,
  tierCreatorLegWaivedFeeLabel,
  tierGoldHourTradeFeeLabel,
  tierHoldersFeeLabel,
  tierTradeFeeLabel,
  toFeeChain,
  tradeFeeLabelFor,
  type LaunchSplitBps,
} from "@/lib/launchpad/fees";
import { useLaunchFeeTier } from "@/lib/launchpad/useLaunchFeeTier";
import { MAX_HOUR_UTC, buildClaimInstruction, buildEnrollInstruction, hasGoldHour, isGoldHour, secondsUntilGoldHour } from "@/lib/gold/encode";
import { isGoldProgramConfigured } from "@/lib/gold/pda";
import { readGoldRewards, type GoldRewardsSnapshot } from "@/lib/gold/read";
import { formatSol, goldConnection, sendGoldTx } from "@/lib/gold/send";
import { useEvmClaims, type EvmGoldRead } from "@/lib/evm/useEvmClaims";

const fmtH = (h: number) => `${String(h).padStart(2, "0")}:00`;
/** How often the hour chip re-checks the clock — the same 15 s as
 *  useHandover's quote, so the chip and the fee row flip together. */
const CLOCK_TICK_MS = 15_000;
/** The countdown to the hour, rounded UP to the minute so the last minute
 *  reads "in <1m", never "in 0h 0m" (which looks like the hour is now).
 *  Shared with the dashboard's Gold panel and the EVM block: one rule for
 *  every "in …" countdown to a creator's hour. Only for a real hour (0..23)
 *  — check hasGoldHour first. */
export const untilLabelFor = (untilSecs: number) => {
  if (untilSecs === 0) return "now";
  if (untilSecs < 60) return "in <1m";
  const mins = Math.ceil(untilSecs / 60);
  return `in ${Math.floor(mins / 60)}h ${mins % 60}m`;
};

export function GoldRewardsBlock({
  mint,
  ticker,
  chain,
  split,
}: {
  mint: string;
  ticker: string;
  /** The launch's chain; undefined on fixtures means Solana. */
  chain?: string;
  /** The launch's locked fee split (the resolver's `split`), when the surface
   *  has it. Decides what the copy says reflects — the holders share, or the
   *  whole leg on a pre-pivot Gold launch (null / absent). */
  split?: LaunchSplitBps | null;
}) {
  const wallet = useSigmaWallet();
  const viewer = wallet.address ?? null;
  const configured = isGoldProgramConfigured();
  const solana = chain === undefined || chain === "solana";
  // undefined = loading; null = not a Gold market (or unreadable)
  const [snap, setSnap] = useState<GoldRewardsSnapshot | null | undefined>(undefined);
  // The read failed: the detail goes to the console, the user sees one plain
  // line with a retry (never the RPC / decoder's own message).
  const [readError, setReadError] = useState(false);
  const [busy, setBusy] = useState<"enroll" | "claim" | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));
  const tier = useLaunchFeeTier(mint, toFeeChain(chain));
  // Asked only once the chain says this IS a Gold market — the one case in
  // which the block prints a split or an hour that a handover would falsify.
  const handedOver = useHandedOver(solana && snap ? mint : null);

  const refresh = useCallback(async () => {
    if (!configured || !solana) {
      setSnap(null);
      return;
    }
    let mintPk: PublicKey;
    try {
      mintPk = new PublicKey(mint);
    } catch {
      setSnap(null);
      return;
    }
    try {
      const s = await readGoldRewards(goldConnection(), mintPk, viewer ? new PublicKey(viewer) : null);
      setSnap(s);
      setReadError(false);
    } catch (e) {
      console.warn("[GoldRewardsBlock] Gold rewards read failed", e);
      setReadError(true);
      setSnap(null);
    }
  }, [configured, solana, mint, viewer]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A wall clock for the hour countdown only; every money figure is a chain
  // read. Ticks every 15 s, like useHandover.
  useEffect(() => {
    const id = setInterval(() => setNowSecs(Math.floor(Date.now() / 1000)), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  if (!solana) {
    return chain === "robinhood" ? <RobinhoodGoldRewards mint={mint} ticker={ticker} split={split ?? null} /> : null;
  }
  if (!configured) {
    return (
      <div className="rounded-xl border border-[#232723] bg-[#151815] px-3 py-2 text-[11px] leading-relaxed text-ink-400">
        <Info size={12} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
        Gold rewards aren&apos;t readable in this environment: NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID is not set.
      </div>
    );
  }
  if (snap === undefined && !readError) return null; // loading: no placeholder figure
  if (readError) {
    return (
      <div className="rounded-xl border border-[#232723] bg-[#151815] px-3 py-2 text-[11px] leading-relaxed text-ink-400">
        <Info size={12} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
        Couldn&apos;t read the Gold rewards for this market right now — the network didn&apos;t answer.{" "}
        <button
          type="button"
          onClick={() => void refresh()}
          className="font-semibold text-ink-300 underline-offset-2 transition hover:text-white hover:underline"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!snap) return null; // not a Gold market

  const { config, holder, claimable, totalReflected, waiting } = snap;
  // A split with a holders share of 0 (a Big Red launch, say) reflects
  // nothing to holders, ever — its GoldConfig is only the composite hook's.
  // No block, unless something already sits in the vault for holders.
  if (split?.holdersBps === 0 && totalReflected === 0n && waiting === 0n && !(holder && claimable > 0n)) return null;
  // Rendered for a holders-0 split only to let what is already there be
  // claimed: never called a Gold launch, never priced as a holders share.
  const noHoldersShare = split?.holdersBps === 0;
  const inHour = isGoldHour(nowSecs, config.hourUtc);
  // The block's own mark: Coins, amber — the Gold vault's hue. (Gold is no
  // longer a contract badge of its own since the pivot — it is the holders
  // destination of every split — so the glyph is drawn here, not read off
  // CONTRACT_GLYPHS.)
  const glyph = { icon: Coins, label: "Gold", cls: "text-amber-300", glow: "rgba(251,191,36,0.55)" };
  const Glyph = glyph.icon;
  // The figures the copy prints, from the row's split: the holders share and
  // the hour's price on a split launch; the whole creator leg and the legacy
  // hour on a pre-pivot Gold launch.
  // Priced at the tier the coin TRADES at (useLaunchFeeTier): on a large pool
  // the total is 0.30% and the creator leg 0.05%, not the bonding figures.
  const reflectedLabel = split ? tierHoldersFeeLabel(tier, split) : tierCreatorFeeLabel(tier);
  const totalLabel = tierTradeFeeLabel(tier);
  const hourLabel = split ? tierGoldHourTradeFeeLabel(tier, split) : tierCreatorLegWaivedFeeLabel(tier);
  // Does the coin have an hour at all (255 on chain is "no hour": never
  // printed as a time, never counted down to, never a waiver), and what a
  // trade costs inside a handed-over coin's hour — the total less the WHOLE
  // creator leg.
  // (The same test as hasGoldHour, spelled out: verify-gold pins it here.)
  const hasHour = Number.isInteger(config.hourUtc) && config.hourUtc >= 0 && config.hourUtc <= MAX_HOUR_UTC;
  const untilLabel = hasHour ? untilLabelFor(secondsUntilGoldHour(nowSecs, config.hourUtc)) : "";
  const handedOverHourLabel = tierCreatorLegWaivedFeeLabel(tier);

  const act = async (kind: "enroll" | "claim") => {
    if (!viewer) return;
    setBusy(kind);
    setNote(null);
    try {
      const mintPk = new PublicKey(mint);
      const walletPk = new PublicKey(viewer);
      let ix;
      if (kind === "enroll") {
        // The wallet's ATA, if it exists — enroll tracks its balance from
        // here; a wallet holding nothing yet enrolls at zero.
        const ataPk = getAssociatedTokenAddressSync(mintPk, walletPk, false, TOKEN_2022_PROGRAM_ID);
        const info = await goldConnection().getAccountInfo(ataPk, "confirmed");
        ix = buildEnrollInstruction({ mint: mintPk, wallet: walletPk, holderToken: info ? ataPk : null });
      } else {
        ix = buildClaimInstruction({ mint: mintPk, wallet: walletPk });
      }
      const sig = await sendGoldTx([ix], viewer);
      setNote({
        tone: "ok",
        text: kind === "enroll" ? `Enrolled — you earn from here on. (${sig.slice(0, 8)}…)` : `Claimed ${formatSol(claimable)}. (${sig.slice(0, 8)}…)`,
      });
      await refresh();
    } catch (e) {
      setNote({ tone: "err", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-label="Rewards to holders"
      className="rounded-xl border border-amber-400/20 bg-[#151815] px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Glyph size={16} className={glyph.cls} />
        <h3 className="text-[13px] font-bold text-white">Rewards to holders</h3>
        {noHoldersShare ? null : <span className="text-[11px] text-ink-500">· ${ticker} is a Gold launch</span>}
        {handedOver && !hasHour ? (
          <span className="ml-auto rounded-md bg-[#0e100e] px-1.5 py-0.5 text-[11px] font-bold text-ink-400">
            No new rewards · creator fees are shared
          </span>
        ) : handedOver ? (
          <span
            className={cn(
              "ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
              inHour ? "bg-amber-400/15 text-amber-300" : "bg-[#0e100e] text-ink-400"
            )}
          >
            {inHour
              ? `No new rewards · creator's hour, creator fee waived · until ${fmtH((config.hourUtc + 1) % 24)} UTC`
              : `No new rewards · creator's hour ${fmtH(config.hourUtc)}–${fmtH((config.hourUtc + 1) % 24)} UTC · ${untilLabel}`}
          </span>
        ) : noHoldersShare ? (
          <span className="ml-auto rounded-md bg-[#0e100e] px-1.5 py-0.5 text-[11px] font-bold text-ink-400">
            No holders share
          </span>
        ) : !hasHour ? (
          <span className="ml-auto rounded-md bg-[#0e100e] px-1.5 py-0.5 text-[11px] font-bold text-ink-400">
            No creator&apos;s hour
          </span>
        ) : (
          <span
            className={cn(
              "ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
              inHour ? "bg-amber-400/15 text-amber-300" : "bg-[#0e100e] text-ink-400"
            )}
          >
            {inHour
              ? `Creator's hour · until ${fmtH((config.hourUtc + 1) % 24)} UTC`
              : `Creator's hour ${fmtH(config.hourUtc)}–${fmtH((config.hourUtc + 1) % 24)} UTC · ${untilLabel}`}
          </span>
        )}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {/* Fees that land while no enrolled wallet holds a balance are NOT
            reflected to anyone yet — the program lets them wait (math.rs
            sync) and the first eligible wallet takes them whole. Shown as
            their own line, never folded into "reflected": beside
            "Holders enrolled: 0" that figure would be a lie. */}
        <Stat
          label="Reflected to holders so far"
          value={formatSol(totalReflected)}
          sub={waiting > 0n ? `${formatSol(waiting)} waiting — goes to the first enrolled wallet with a balance` : undefined}
        />
        <Stat label="Holders enrolled" value={config.holders.toLocaleString("en-US")} />
        <Stat
          label="Your claimable"
          value={viewer ? (holder ? formatSol(claimable) : "Not enrolled") : "Connect a wallet"}
          accent={!!holder && claimable > 0n}
        />
      </div>

      {noHoldersShare && !handedOver ? (
        <p className="mt-3 text-[11px] leading-relaxed text-ink-400">
          ${ticker}&apos;s fee split sends nothing to holders, so nothing new reflects to them. An enrolled wallet can
          still claim what it was already owed.
          {waiting > 0n
            ? ` The ${formatSol(waiting)} still waiting goes to the first enrolled wallet with a balance.`
            : holder
              ? ""
              : " Enrolling now earns nothing."}
        </p>
      ) : handedOver ? (
        <p className="mt-3 text-[11px] leading-relaxed text-ink-400">
          {hasHour ? (
            <>
              The creator handed ${ticker}&apos;s whole creator fee to a fee sharing list. The team wallet and
              holders are no longer paid from new trades. During the creator&apos;s hour the creator fee isn&apos;t
              charged at all: traders pay {handedOverHourLabel} instead of {totalLabel}, and nobody receives the
              difference — not the list, and not holders.
            </>
          ) : (
            handedOverNoHourInfo(totalLabel)
          )}{" "}
          Nothing new reflects to ${ticker} holders from here on; an enrolled wallet can still claim what it was
          already owed.
          {waiting > 0n
            ? ` The ${formatSol(waiting)} still waiting goes to the first enrolled wallet with a balance.`
            : holder
              ? ""
              : " Enrolling now earns nothing."}
        </p>
      ) : (
      <p className="mt-3 text-[11px] leading-relaxed text-ink-400">
        {split ? (
          <>
            The holders share of every creator fee on ${ticker} — {reflectedLabel} of the {totalLabel} total —
            reflects to enrolled holders, pro-rata by balance, in SOL.{" "}
            {hasHour ? (
              <>
                During the creator&apos;s hour that share isn&apos;t charged at all: traders pay {hourLabel}, the team
                wallet and the dev are paid as usual, and nobody receives the difference.
              </>
            ) : (
              <>${ticker} has no creator&apos;s hour, so traders pay the {totalLabel} total at every hour.</>
            )}
          </>
        ) : (
          <>
            Every creator fee on ${ticker} — the {reflectedLabel} leg of the {totalLabel} total — reflects to enrolled
            holders, pro-rata by balance, in SOL.{" "}
            {hasHour ? (
              <>
                During the creator&apos;s hour that leg isn&apos;t charged at all: traders pay {hourLabel} and nobody
                receives the difference.
              </>
            ) : (
              <>${ticker} has no creator&apos;s hour, so traders pay the {totalLabel} total at every hour.</>
            )}
          </>
        )}{" "}
        Enrolling is opt-in and starts your
        tracking from your current balance: once anyone is enrolled, you earn only from what lands
        after you join. Fees that land while no enrolled wallet holds a balance wait in the vault
        and go, in full, to the first enrolled wallet that does.
      </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {viewer && !holder && (!(handedOver || noHoldersShare) || waiting > 0n) ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => act("enroll")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-400/15 px-3 text-[12px] font-bold text-amber-300 ring-1 ring-inset ring-amber-400/40 transition hover:bg-amber-400/25 disabled:opacity-50"
          >
            <Coins size={14} /> {busy === "enroll" ? "Enrolling…" : "Enroll"}
          </button>
        ) : null}
        {viewer && holder ? (
          <button
            type="button"
            disabled={busy !== null || claimable === 0n}
            onClick={() => act("claim")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-400/15 px-3 text-[12px] font-bold text-amber-300 ring-1 ring-inset ring-amber-400/40 transition hover:bg-amber-400/25 disabled:opacity-50"
          >
            <Coins size={14} /> {busy === "claim" ? "Claiming…" : claimable === 0n ? "Nothing to claim yet" : `Claim ${formatSol(claimable)}`}
          </button>
        ) : null}
        {note ? (
          <span className={cn("text-[11px]", note.tone === "ok" ? "text-green-400" : "text-rose-400")}>{note.text}</span>
        ) : null}
      </div>
    </section>
  );
}

/** Wei → a short ETH figure. */
function formatEth(wei: bigint): string {
  const n = Number(wei) / 1e18;
  return `${n.toLocaleString("en-US", { maximumFractionDigits: n >= 1 ? 4 : 6 })} ETH`;
}

/**
 * The Robinhood twin: SigmaGoldToken pays holders through its own `claim()`
 * (pulls the venues' holders share first, then pays the caller in ETH). No
 * enrolment on this chain — every holder accrues by balance. Signed from the
 * viewer's embedded EVM wallet, the one in-app buys land in.
 */
function RobinhoodGoldRewards({ mint, ticker, split }: { mint: string; ticker: string; split: LaunchSplitBps | null }) {
  const claims = useEvmClaims();
  const { readGold, claimGold, walletAddress } = claims;
  const token = /^0x[0-9a-fA-F]{40}$/.test(mint) ? (mint as `0x${string}`) : null;
  // undefined = loading; null = not a Gold token (or unreadable)
  const [gold, setGold] = useState<EvmGoldRead | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));

  const refresh = useCallback(async () => {
    if (!token || !claims.available) {
      setGold(null);
      return;
    }
    try {
      setGold(await readGold(token, walletAddress));
    } catch {
      setGold(null);
    }
  }, [token, claims.available, readGold, walletAddress]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const id = setInterval(() => setNowSecs(Math.floor(Date.now() / 1000)), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  if (!gold || !token) return null;
  // A holders share of 0 reflects nothing to holders: no block.
  if (split?.holdersBps === 0 && gold.claimableWei === 0n && gold.yourFreshWei === 0n) return null;

  const noHoldersShare = split?.holdersBps === 0;
  const inHour = isGoldHour(nowSecs, gold.hourUtc);
  const hasHour = hasGoldHour(gold.hourUtc);
  const untilLabel = hasHour ? untilLabelFor(secondsUntilGoldHour(nowSecs, gold.hourUtc)) : "";
  const reflectedLabel = split ? holdersFeeLabelFor("robinhood", split) : creatorFeeLabelFor("robinhood");
  const hourLabel = goldHourFeeLabelFor(badgeChainFrom("robinhood"), split);
  // `unpulled()` is NOT money still to be distributed: sync() (EVM-4) counts
  // `balance + unpulled()` as income at the top of every transfer, so after
  // any trade it is already inside claimable(). Gating on it enabled a claim
  // that reverts NothingToClaim (e.g. the latest buyer, checkpointed at 0).
  // Only what the next sync() would still fold — `fresh`, the same formula as
  // EvmGoldRewardsBlock — can add to a claim, and only the viewer's pro-rata
  // slice of it.
  const hasFreshShare = gold.yourFreshWei > 0n;
  const canClaim = gold.claimableWei > 0n || hasFreshShare;

  const claim = async () => {
    setBusy(true);
    setNote(null);
    try {
      const { txHash } = await claimGold(token);
      setNote({ tone: "ok", text: `Claimed to your wallet. (${txHash.slice(0, 10)}…)` });
      await refresh();
    } catch (e) {
      setNote({ tone: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Rewards to holders" className="rounded-xl border border-amber-400/20 bg-[#151815] px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Coins size={16} className="text-amber-300" />
        <h3 className="text-[13px] font-bold text-white">Rewards to holders</h3>
        {noHoldersShare ? null : <span className="text-[11px] text-ink-500">· ${ticker} is a Gold launch</span>}
        {noHoldersShare ? (
          <span className="ml-auto rounded-md bg-[#0e100e] px-1.5 py-0.5 text-[11px] font-bold text-ink-400">
            No holders share
          </span>
        ) : hasHour ? (
          <span
            className={cn(
              "ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
              inHour ? "bg-amber-400/15 text-amber-300" : "bg-[#0e100e] text-ink-400"
            )}
          >
            {inHour
              ? `Creator's hour · until ${fmtH((gold.hourUtc + 1) % 24)} UTC`
              : `Creator's hour ${fmtH(gold.hourUtc)}–${fmtH((gold.hourUtc + 1) % 24)} UTC · ${untilLabel}`}
          </span>
        ) : (
          <span className="ml-auto rounded-md bg-[#0e100e] px-1.5 py-0.5 text-[11px] font-bold text-ink-400">
            No creator&apos;s hour
          </span>
        )}
      </div>

      <div className={cn("mt-3 grid gap-2", !noHoldersShare && "sm:grid-cols-2")}>
        <Stat
          label="Your claimable"
          value={walletAddress ? formatEth(gold.claimableWei) : "Connect a wallet"}
          sub={hasFreshShare ? `plus about ${formatEth(gold.yourFreshWei)} — your share of ${formatEth(gold.freshWei)} not yet reflected, added when you claim` : undefined}
          accent={gold.claimableWei > 0n}
        />
        {/* A holders share of 0 sends nothing new to holders: no "not yet
            reflected" figure beside a sentence saying nothing reflects. */}
        {noHoldersShare ? null : (
          <Stat
            label="Not yet reflected"
            value={formatEth(gold.freshWei)}
            sub="Fee income the next trade or claim adds to holders' balances"
          />
        )}
      </div>

      {noHoldersShare ? (
        <p className="mt-3 text-[11px] leading-relaxed text-ink-400">
          ${ticker}&apos;s fee split sends nothing to holders, so nothing new reflects to them. What a wallet was
          already owed can still be claimed.
        </p>
      ) : (
      <p className="mt-3 text-[11px] leading-relaxed text-ink-400">
        {split ? "The holders share" : "The creator leg"} of every fee on ${ticker} — {reflectedLabel} of the{" "}
        {tradeFeeLabelFor("robinhood")} total — reflects to holders, pro-rata by balance, in ETH.{" "}
        {hasHour ? (
          <>
            During the creator&apos;s hour it isn&apos;t charged at all: traders pay {hourLabel}, and nobody receives
            the difference.
          </>
        ) : (
          <>${ticker} has no creator&apos;s hour, so traders pay the {tradeFeeLabelFor("robinhood")} total at every hour.</>
        )}
      </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {walletAddress ? (
          <button
            type="button"
            disabled={busy || !canClaim}
            onClick={() => void claim()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-400/15 px-3 text-[12px] font-bold text-amber-300 ring-1 ring-inset ring-amber-400/40 transition hover:bg-amber-400/25 disabled:opacity-50"
          >
            <Coins size={14} />{" "}
            {busy ? "Claiming…" : !canClaim ? "Nothing to claim yet" : "Claim"}
          </button>
        ) : null}
        {note ? <span className={cn("text-[11px]", note.tone === "ok" ? "text-green-400" : "text-rose-400")}>{note.text}</span> : null}
      </div>
    </section>
  );
}

function Stat({ label, value, accent, sub }: { label: string; value: string; accent?: boolean; sub?: string }) {
  return (
    <div className="rounded-lg bg-[#0e100e] px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-ink-500">{label}</div>
      <div className={cn("mt-0.5 text-[14px] font-bold tabular-nums", accent ? "text-amber-300" : "text-white")}>{value}</div>
      {sub ? <div className="mt-0.5 text-[10px] leading-snug text-ink-500">{sub}</div> : null}
    </div>
  );
}
