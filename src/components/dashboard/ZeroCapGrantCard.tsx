"use client";

// ZeroCapGrantCard — the creator's Zero Capital grant on the dashboard
// (docs/zero-capital-launch-2026-11-06.md §8 F2, and founder change 2 of
// 2026-11-06: the sustained-FDV hold). The one place the arm and the claim
// live in the app. The composer's card tells the creator to claim the grant
// "from your dashboard when it unlocks"; before this file nothing on
// /dashboard mentioned the grant, so a creator following that sentence found
// no control and no way to move the grant out of the sigma_zerocap vault.
//
// FOUR STATES, FROM THE CHAIN. The lock is the program's rule — the curve's
// FDV (mint.supply × market.virtual_sol / market.virtual_token) at or above
// the unlock STAMPED ON THE GRANT, held for the stamped window since an
// un-challenged `arm`, or the market has left Active — so the card reads the
// grant row, the Market, the mint AND THE CLOCK SYSVAR exactly as `claim`
// does and runs the same arithmetic (src/lib/zerocap/pda.ts mirrors
// math.rs). Locked (FDV below the unlock, nothing armed) → Armed (a hold is
// running; the countdown and the reset level are shown) → Claimable →
// Claimed. "Armed" is read off the GRANT ROW (`armed_at != 0`), not off the
// claim-side state machine: `unlock_state` answers Locked before it looks at
// `armed_at`, so an armed grant that has dipped below the unlock but not
// below the challenge level — the state the band exists to allow, and the
// one ordinary sells put an honestly hovering launch in — is still a running
// hold on chain (nothing but a successful challenge clears `armed_at`), and a
// card that read it as Locked would drop the countdown, hide what resets it
// and offer an Arm the program refuses (AlreadyArmed). The database's
// `zeroCapClaimedAt` / `zeroCapArmedAt` are mirrors the indexer fills; the
// chain's row is the authority and is what decides here.
//
// `now` IS THE CHAIN'S, NOT THE BROWSER'S. The window is measured in the
// validator's unix_timestamp (Clock::get), which drifts from wall time by
// seconds; a Date.now() countdown would enable the claim before the chain
// agrees, or after. The Clock sysvar's unix_timestamp (readBigInt64LE at
// offset 32, tests/gold.ts chainNow) is read with every refresh and is the
// only `now` the state machine sees.
//
// ANYONE MAY ARM. The program's arm is permissionless (a stranger's clock
// only ever helps the creator, since claim re-reads the price), so the Arm
// button is offered to any connected wallet; "Armed" is shown whoever armed
// it. Challenge is the crank's instruction and is never offered here — but
// the card says what resets the hold, because an honestly hovering launch is
// reset by ordinary sells too.
//
// Rendered under My launches (DashboardPanels.TokensPanel), once per launch
// whose row carries `zeroCapGrant`. Solana only, like the contract.

import { useCallback, useEffect, useState } from "react";
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getMint } from "@solana/spl-token";
import { Coins, Lock, Timer } from "lucide-react";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { useSigma } from "@/lib/solana/useSigma";
import { deriveSigmaMarket } from "@/lib/solana/programs";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { describeTxError } from "@/lib/solana/describeTxError";
import { formatSol, goldConnection } from "@/lib/gold/send";
import {
  decodeZeroCapGrantAccount,
  isZerocapProgramConfigured,
  zerocapChallengeLevel,
  zerocapFdvLamports,
  zerocapGrantPda,
  zerocapUnlockState,
  type ZeroCapGrantSnapshot,
  type ZerocapUnlockState,
} from "@/lib/zerocap/pda";
import { GRANT_SHARE_COPY, GRANT_TOKENS_DISPLAY, ZEROCAP_HOLD_COPY } from "@/lib/zerocap/constants";
import { cn } from "@/lib/utils";

// The flat-charcoal plate, byte-identical to DashboardPanels' CARD.
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";

/** What the chain says about the grant right now. */
interface GrantRead {
  grant: ZeroCapGrantSnapshot;
  /** The curve's FDV as `claim` computes it; null when the market is unreadable. */
  fdvLamports: bigint | null;
  /** mint.supply — the grant's real share is shown off it, because "3% of
   *  supply" is exact of curve + grant and a marketing bucket dilutes both. */
  mintSupply: bigint | null;
  marketStatus: "active" | "graduated" | null;
  /** The validator's unix_timestamp at the read. */
  chainNow: bigint;
  /** math::unlock_state for this read; null when the market is unreadable. */
  unlock: ZerocapUnlockState | null;
}

type State =
  | { kind: "loading" }
  | { kind: "unavailable"; why: string }
  | { kind: "ready"; read: GrantRead };

async function readGrant(mint: PublicKey): Promise<State> {
  const connection = goldConnection();
  const [grantInfo, marketInfo, mintInfo, clockInfo] = await Promise.all([
    connection.getAccountInfo(zerocapGrantPda(mint), "confirmed"),
    connection.getAccountInfo(deriveSigmaMarket(mint)[0], "confirmed"),
    getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID).catch(() => null),
    connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed"),
  ]);
  if (!grantInfo) {
    return { kind: "unavailable", why: "No grant row on chain for this mint — the record says Zero Capital, the chain does not. Nothing to claim." };
  }
  const grant = decodeZeroCapGrantAccount(grantInfo.data);
  if (!grant) return { kind: "unavailable", why: "The grant row on chain has an unexpected shape; the claim is not offered until it decodes." };
  if (!clockInfo || clockInfo.data.length < 40) {
    return { kind: "unavailable", why: "The chain's clock could not be read, so the hold's window cannot be measured here." };
  }
  const chainNow = Buffer.from(clockInfo.data.buffer, clockInfo.data.byteOffset, clockInfo.data.byteLength).readBigInt64LE(32);
  const market = marketInfo ? decodeMarketAccount(marketInfo.data) : null;
  const fdvLamports =
    market && mintInfo ? zerocapFdvLamports(mintInfo.supply, market.virtualSol, market.virtualToken) : null;
  const marketStatus = market?.status ?? null;
  const unlock =
    fdvLamports !== null && marketStatus !== null
      ? zerocapUnlockState(
          fdvLamports,
          grant.unlockFdvLamports,
          marketStatus === "graduated" ? 1 : 0,
          grant.armedAt,
          chainNow,
          grant.unlockWindowSeconds
        )
      : null;
  return { kind: "ready", read: { grant, fdvLamports, mintSupply: mintInfo?.supply ?? null, marketStatus, chainNow, unlock } };
}

function formatUtc(unix: bigint): string {
  return new Date(Number(unix) * 1000).toLocaleString("en-US", { timeZone: "UTC", hour12: false }) + " UTC";
}

/** grant / mint.supply in percent to two decimals — "3.00" with no marketing
 *  bucket, "2.51" at the slider's end. Integer arithmetic until the last
 *  division, so the figure is the chain's ratio and not a float's. ROUNDED
 *  to the nearest hundredth of a percent, not floored: the grant is 3% of the
 *  final supply floored at the ninth decimal (2.999999999%), and a floor here
 *  printed "2.99% of supply" beside copy that says 3% (2026-11-06, caught by
 *  tests/zerocap-marketing.ts (f)). */
export function formatShare(amount: bigint, supply: bigint): string {
  const hundredths = (amount * 10_000n + supply / 2n) / supply;
  return (Number(hundredths) / 100).toFixed(2);
}

function formatRemaining(seconds: bigint): string {
  const s = Number(seconds < 0n ? 0n : seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${r}s` : `${r}s`;
}

/** The grant's engine: the chain's own four accounts, read again while a hold
 *  runs, and the two presses. The card below draws it for a desktop and
 *  components/rewards/phone/Grant.tsx for a phone. */
export function useZeroCapGrant(launch: CreatorLaunchVM, preview?: boolean) {
  const sigma = useSigma();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState<"arm" | "claim" | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string; did?: "arm" | "claim" } | null>(null);
  const solana = launch.chain === "solana";
  const configured = isZerocapProgramConfigured();

  const refresh = useCallback(async () => {
    if (!solana || !configured || preview) return;
    let mintPk: PublicKey;
    try {
      mintPk = new PublicKey(launch.mint);
    } catch {
      setState({ kind: "unavailable", why: "This launch's mint is not a Solana address." });
      return;
    }
    try {
      setState(await readGrant(mintPk));
    } catch (e) {
      setState({ kind: "unavailable", why: `Could not read the grant from the chain: ${e instanceof Error ? e.message : String(e)}` });
    }
  }, [launch.mint, solana, configured, preview]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While a hold runs, re-read on a cadence so the countdown and the button
  // follow the chain's clock rather than a browser timer; the re-read is the
  // only thing that can flip Armed → Claimable. Keyed on the grant row's
  // `armed_at`, so the hold keeps refreshing through a dip below the unlock.
  const holdRunning =
    state.kind === "ready" &&
    state.read.grant.claimedAt === 0n &&
    state.read.grant.armedAt !== 0n &&
    state.read.unlock !== "unlocked";
  useEffect(() => {
    if (!holdRunning) return;
    const id = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(id);
  }, [holdRunning, refresh]);

  const send = async (which: "arm" | "claim") => {
    setBusy(which);
    setNotice(null);
    try {
      const mint = new PublicKey(launch.mint);
      const r = which === "arm" ? await sigma.armZerocap(mint) : await sigma.claimZerocap(mint);
      setNotice({
        tone: "ok",
        did: which,
        text:
          which === "arm"
            ? `Hold armed — the window is running · ${r.signature.slice(0, 8)}…`
            : `Grant claimed to your wallet · ${r.signature.slice(0, 8)}…`,
      });
      await refresh();
    } catch (e) {
      setNotice({ tone: "err", text: describeTxError(e as Parameters<typeof describeTxError>[0]) });
    } finally {
      setBusy(null);
    }
  };

  const read = state.kind === "ready" ? state.read : null;
  const claimed = read ? read.grant.claimedAt !== 0n : false;
  const isCreator = !!read && !!sigma.walletAddress && read.grant.creator.toBase58() === sigma.walletAddress;
  const unlocked = read?.unlock === "unlocked";
  // Below the unlock while the hold runs: the window keeps counting, the
  // claim needs the level back at the instant of the call, and only a sell
  // under the challenge level resets it. Said in words, since Locked's amber
  // would read as "the hold was lost".
  const dipped = holdRunning && read?.unlock === "locked";
  const canArm = !!read && !claimed && read.unlock === "not_armed" && !!sigma.walletAddress && busy === null;
  const canClaim = !!read && !claimed && unlocked && isCreator && busy === null;
  const level = read ? zerocapChallengeLevel(read.grant.unlockFdvLamports, read.grant.challengeBandBps) : 0n;
  const windowEndsAt = read ? read.grant.armedAt + read.grant.unlockWindowSeconds : 0n;
  return {
    solana,
    configured,
    walletAddress: sigma.walletAddress,
    state,
    read,
    busy,
    notice,
    refresh,
    send,
    claimed,
    isCreator,
    unlocked,
    holdRunning,
    dipped,
    canArm,
    canClaim,
    level,
    windowEndsAt,
  };
}

export function ZeroCapGrantCard({ launch, preview }: { launch: CreatorLaunchVM; preview?: boolean }) {
  const { solana, configured, walletAddress, state, read, busy, notice, refresh, send, claimed, isCreator, unlocked, holdRunning, dipped, canArm, canClaim, level, windowEndsAt } =
    useZeroCapGrant(launch, preview);

  const status = !read
    ? null
    : claimed
      ? { label: "Claimed", tone: "text-ink-300" }
      : unlocked
        ? { label: "Claimable", tone: "text-emerald-300" }
        : holdRunning
          ? { label: "Armed", tone: "text-sky-300" }
          : { label: "Locked", tone: "text-amber-300" };

  const claimTitle = !walletAddress
    ? "Connect your Sigma wallet"
    : !read
      ? "Reading the grant from the chain"
      : claimed
        ? "Already claimed — the vault is empty"
        : !isCreator
          ? "Only the grant's creator can claim it"
          : dipped
            ? "Armed, but below the unlock right now — the claim needs the curve's FDV at or above the unlock at the moment you claim; the hold stands until a sell takes it under the challenge level"
            : read.unlock === "locked"
              ? "Locked: the curve's market cap is below the unlock stamped on the grant and the market is still bonding"
            : read.unlock === "not_armed"
              ? "The curve is at the unlock — arm the hold first, then hold the level for the window"
              : read.unlock === "window_not_elapsed"
                ? "Armed: the window has not elapsed yet"
                : "claim — moves the whole vault to your wallet in one hooked transfer";

  return (
    <div className={cn(CARD, "mt-3 p-5")}>
      <div className="flex flex-wrap items-center gap-2.5">
        <span data-panel-part="title" className="text-emerald-300">
          <Coins size={16} />
        </span>
        <h3 data-panel-part="title" className="text-[15px] font-bold text-white">Zero Capital grant</h3>
        <span data-panel-part="title" className="text-[12px] text-ink-500">· ${launch.ticker}</span>
        {status ? (
          <span className={cn("rounded-md bg-ink-900 px-1.5 py-px text-[10px] font-bold uppercase tracking-wider", status.tone)}>
            {status.label}
          </span>
        ) : null}
        {!preview && solana && configured ? (
          <button
            type="button"
            onClick={() => void refresh()}
            className="ml-auto rounded-lg border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-400 hover:text-white"
            title="Re-read the grant, the market, the mint and the chain's clock"
          >
            Refresh
          </button>
        ) : null}
      </div>

      <p data-panel-part="words" className="mt-2 max-w-xl text-[13px] leading-relaxed text-ink-400">
        {GRANT_TOKENS_DISPLAY} tokens ({GRANT_SHARE_COPY}) were minted into a locked vault for you at creation.{" "}
        {ZEROCAP_HOLD_COPY} Graduation unlocks it regardless; the chain tests all of that at the moment you claim.
      </p>

      {preview ? (
        <p className="mt-3 text-[12px] text-ink-500">Preview data — no grant to read.</p>
      ) : !solana ? (
        <p className="mt-3 text-[12px] text-ink-500">Zero Capital is a Solana contract.</p>
      ) : !configured ? (
        <p className="mt-3 text-[12px] text-ink-500">The sigma-zerocap program is not configured on this cluster, so the grant cannot be read here.</p>
      ) : state.kind === "loading" ? (
        <p className="mt-3 text-[12px] text-ink-500">Reading the grant…</p>
      ) : state.kind === "unavailable" ? (
        <p className="mt-3 text-[12px] text-amber-300/90">{state.why}</p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
            <div>
              <dt className="text-ink-500">In the vault</dt>
              <dd className="font-semibold tabular-nums text-white">
                {claimed ? "0" : (Number(read!.grant.amount) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} tokens
                {read!.mintSupply !== null && read!.mintSupply > 0n ? (
                  <span className="ml-1 font-normal text-ink-500">· {formatShare(read!.grant.amount, read!.mintSupply)}% of supply</span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">Unlock (stamped)</dt>
              <dd className="font-semibold tabular-nums text-white">{formatSol(read!.grant.unlockFdvLamports, 2)} FDV</dd>
            </div>
            <div>
              <dt className="text-ink-500">Curve FDV now</dt>
              <dd className="font-semibold tabular-nums text-white">
                {read!.fdvLamports !== null ? formatSol(read!.fdvLamports, 2) : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">Market</dt>
              <dd className="font-semibold text-white">
                {read!.marketStatus === "graduated" ? "Graduated" : read!.marketStatus === "active" ? "Bonding" : "—"}
              </dd>
            </div>
          </dl>

          {holdRunning ? (
            <p className="mt-3 flex items-start gap-2 text-[12px] leading-relaxed text-sky-200/90">
              <Timer size={14} className="mt-0.5 shrink-0" />
              <span>
                Armed at {formatSol(read!.grant.armedFdvLamports, 2)} FDV ({formatUtc(read!.grant.armedAt)}); claimable after{" "}
                {formatUtc(windowEndsAt)} — {formatRemaining(windowEndsAt - read!.chainNow)} left on the chain&rsquo;s clock. A sell below{" "}
                {formatSol(level, 2)} FDV resets the hold.
                {dipped ? (
                  <>
                    {" "}
                    Below the unlock right now — the claim needs {formatSol(read!.grant.unlockFdvLamports, 2)} FDV or more at the moment you claim;
                    the hold stands until a sell takes it under {formatSol(level, 2)}.
                  </>
                ) : null}
              </span>
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!claimed && !holdRunning && (read!.unlock === "not_armed" || read!.unlock === "locked") ? (
              <button
                type="button"
                onClick={() => void send("arm")}
                disabled={!canArm}
                title={
                  !walletAddress
                    ? "Connect a wallet — anyone may arm the hold"
                    : read!.unlock === "locked"
                      ? "The curve's FDV is below the unlock; nothing to arm yet"
                      : "arm — starts the window; the level must hold until it elapses"
                }
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-xl px-4 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  canArm ? "bg-sky-500/20 text-sky-200 hover:bg-sky-500/30" : "bg-ink-900 text-ink-500"
                )}
              >
                <Timer size={15} />
                {busy === "arm" ? "Arming…" : "Arm"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void send("claim")}
              disabled={!canClaim}
              title={claimTitle}
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-xl px-4 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                canClaim ? "bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30" : "bg-ink-900 text-ink-500"
              )}
            >
              {unlocked || claimed ? <Coins size={15} /> : <Lock size={15} />}
              {busy === "claim" ? "Claiming…" : claimed ? "Claimed" : unlocked ? "Claim grant" : "Locked"}
            </button>
            {!claimed && !holdRunning && read!.unlock === "locked" ? (
              <span className="text-[12px] text-ink-500">
                Unlocks when the curve&rsquo;s FDV reaches {formatSol(read!.grant.unlockFdvLamports, 2)} and holds it for{" "}
                {formatRemaining(read!.grant.unlockWindowSeconds)} after an arm, or at graduation.
              </span>
            ) : null}
          </div>
          {notice ? (
            <p className={cn("mt-3 text-[12px]", notice.tone === "ok" ? "text-emerald-300" : "text-amber-300/90")}>{notice.text}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
