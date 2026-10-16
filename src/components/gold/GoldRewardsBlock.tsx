"use client";

// GoldRewardsBlock — the token page's "Rewards to holders" block for a Gold
// launch (docs/TOKEN_CONTRACTS_SPEC.md §1.2): total reflected so far, the
// creator's hour, holders enrolled, the viewer's claimable, and the two real
// buttons — Enroll (opt in, D4) and Claim — signed by the connected wallet.
//
// Mounted in TokenTradingView as one import and one JSX block, like the
// PaperHandsTaxLine in SimpleSwapPanel. Renders NOTHING for a market that is
// not Gold (the chain says so: no GoldConfig at ["gold", mint]) and nothing on
// Robinhood (the EVM twin reads its own contract), so the mount can be
// unconditional and no surface has to carry a second copy of "is this Gold".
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

import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Coins, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { badgeChainFrom, goldHourFeeLabelFor } from "@/lib/launchpad/badges";
import {
  creatorFeeLabelFor,
  holdersFeeLabelFor,
  toFeeChain,
  tradeFeeLabelFor,
  type LaunchSplitBps,
} from "@/lib/launchpad/fees";
import { buildClaimInstruction, buildEnrollInstruction, isGoldHour, secondsUntilGoldHour } from "@/lib/gold/encode";
import { isGoldProgramConfigured } from "@/lib/gold/pda";
import { readGoldRewards, type GoldRewardsSnapshot } from "@/lib/gold/read";
import { formatSol, goldConnection, sendGoldTx } from "@/lib/gold/send";

const fmtH = (h: number) => `${String(h).padStart(2, "0")}:00`;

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
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"enroll" | "claim" | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));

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
      setReadError(null);
    } catch (e) {
      setReadError((e as Error).message);
      setSnap(null);
    }
  }, [configured, solana, mint, viewer]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A wall clock for the hour countdown only; every money figure is a chain
  // read. Ticks once a minute.
  useEffect(() => {
    const id = setInterval(() => setNowSecs(Math.floor(Date.now() / 1000)), 60_000);
    return () => clearInterval(id);
  }, []);

  if (!solana) return null;
  if (!configured) {
    return (
      <div className="rounded-xl border border-ink-800 bg-ink-800/60 px-3 py-2 text-[11px] leading-relaxed text-ink-400">
        <Info size={12} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
        Gold rewards aren&apos;t readable in this environment: NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID is not set.
      </div>
    );
  }
  if (snap === undefined && !readError) return null; // loading: no placeholder figure
  if (readError) {
    return (
      <div className="rounded-xl border border-ink-800 bg-ink-800/60 px-3 py-2 text-[11px] leading-relaxed text-ink-400">
        <Info size={12} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
        Couldn&apos;t read the Gold rewards for this market right now ({readError}).
      </div>
    );
  }
  if (!snap) return null; // not a Gold market

  const { config, holder, claimable, totalReflected, waiting } = snap;
  const inHour = isGoldHour(nowSecs, config.hourUtc);
  const untilSecs = secondsUntilGoldHour(nowSecs, config.hourUtc);
  const untilLabel = untilSecs === 0 ? "now" : `in ${Math.floor(untilSecs / 3600)}h ${Math.floor((untilSecs % 3600) / 60)}m`;
  // The block's own mark: Coins, amber — the Gold vault's hue. (Gold is no
  // longer a contract badge of its own since the pivot — it is the holders
  // destination of every split — so the glyph is drawn here, not read off
  // CONTRACT_GLYPHS.)
  const glyph = { icon: Coins, label: "Gold", cls: "text-amber-300", glow: "rgba(251,191,36,0.55)" };
  const Glyph = glyph.icon;
  // The figures the copy prints, from the row's split: the holders share and
  // the hour's price on a split launch; the whole creator leg and the legacy
  // hour on a pre-pivot Gold launch.
  const feeChain = toFeeChain(chain);
  const badgeChain = badgeChainFrom(chain);
  const reflectedLabel = split ? holdersFeeLabelFor(feeChain, split) : creatorFeeLabelFor(feeChain);
  const totalLabel = tradeFeeLabelFor(feeChain);
  const hourLabel = goldHourFeeLabelFor(badgeChain, split ?? null);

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
      className="rounded-xl border border-amber-400/20 bg-ink-800 px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Glyph size={16} className={glyph.cls} />
        <h3 className="text-[13px] font-bold text-white">Rewards to holders</h3>
        <span className="text-[11px] text-ink-500">· ${ticker} is a Gold launch</span>
        <span
          className={cn(
            "ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
            inHour ? "bg-amber-400/15 text-amber-300" : "bg-ink-900 text-ink-400"
          )}
        >
          {inHour
            ? `Creator's hour · until ${fmtH((config.hourUtc + 1) % 24)} UTC`
            : `Creator's hour ${fmtH(config.hourUtc)}–${fmtH((config.hourUtc + 1) % 24)} UTC · ${untilLabel}`}
        </span>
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

      <p className="mt-3 text-[11px] leading-relaxed text-ink-400">
        {split ? (
          <>
            The holders share of every creator fee on ${ticker} — {reflectedLabel} of the {totalLabel} total —
            reflects to enrolled holders, pro-rata by balance, in SOL. During the creator&apos;s hour that share
            isn&apos;t charged at all: traders pay {hourLabel}, the team wallet and the dev are paid as usual, and
            nobody receives the difference.
          </>
        ) : (
          <>
            Every creator fee on ${ticker} — the {reflectedLabel} leg of the {totalLabel} total — reflects to enrolled
            holders, pro-rata by balance, in SOL. During the creator&apos;s hour that leg isn&apos;t charged at all:
            traders pay {hourLabel} and nobody receives the difference.
          </>
        )}{" "}
        Enrolling is opt-in and starts your
        tracking from your current balance: once anyone is enrolled, you earn only from what lands
        after you join. Fees that land while no enrolled wallet holds a balance wait in the vault
        and go, in full, to the first enrolled wallet that does.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {viewer && !holder ? (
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

function Stat({ label, value, accent, sub }: { label: string; value: string; accent?: boolean; sub?: string }) {
  return (
    <div className="rounded-lg bg-ink-900/70 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-ink-500">{label}</div>
      <div className={cn("mt-0.5 text-[14px] font-bold tabular-nums", accent ? "text-amber-300" : "text-white")}>{value}</div>
      {sub ? <div className="mt-0.5 text-[10px] leading-snug text-ink-500">{sub}</div> : null}
    </div>
  );
}
