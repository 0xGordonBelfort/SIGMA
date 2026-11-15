"use client";

import { POOL_OPEN_AUTHORITY_ONLY, poolCanBeOpened } from "@/lib/evm/evmGraduation";
import type { EvmTrade } from "@/lib/evm/useEvmTrade";

/**
 * The "open the pool" prompt on a sold-out Robinhood token.
 *
 * A bonding curve that sells out locks until two calls land on the launchpad:
 * graduate, then migrate (which deploys and seeds the pool). Founder decision
 * 2026-11-15: no Sigma keeper sends them. The wallet whose buy sold the curve
 * out sends them as a follow-up, and this prompt gives every other visitor
 * the same button, because otherwise a token whose last buyer closed the tab
 * would sit locked with nobody able to tell why.
 *
 * It renders ONLY while the venue is "graduating" and a pool is still there to
 * be opened; on a curve, on a pool, while loading, and on a market that was
 * swept as stalled (no pool is coming) it renders nothing, so the ticket can
 * mount it unconditionally.
 *
 * On a deployment whose migrate is still gated to Sigma's key (any curve
 * deployed before PR 71) the button is withheld and the line says so: a
 * stranger's transaction would only revert there, and a button that can never
 * work is worse than none.
 */

type Props = {
  /** The useEvmTrade() return value (or just these fields of it). */
  evm: Pick<EvmTrade, "venue" | "graduation" | "openPool" | "openPoolStatus" | "walletAddress" | "walletStatus">;
  className?: string;
};

const NOTICE =
  "rounded-lg border border-[#2c312c] bg-[#161916] px-2.5 py-1.5 text-[10px] font-bold text-[#c9d1c9]";
const ERROR = "rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] font-bold text-rose-200";

export function EvmOpenPoolPrompt({ evm, className }: Props) {
  const { venue, graduation, openPoolStatus: status } = evm;
  if (venue?.kind !== "graduating" || !graduation || !poolCanBeOpened(graduation)) return null;

  const busy = status.phase === "graduate" || status.phase === "migrate";
  const failed = status.phase === "error";
  // Either the poll's probe or a refused attempt can establish that this
  // deployment only lets Sigma migrate; both mean the same thing here.
  const authorityOnly =
    graduation.authorityOnly === true || (failed && status.errorCode === POOL_OPEN_AUTHORITY_ONLY);
  const steps = graduation.graduated ? "one transaction" : "two transactions";
  // Founder decision 2026-11-15: whoever opens the pool pays for it. These
  // two calls are sent unsponsored even while Sigma is sponsoring trades
  // (useEvmTrade sends them with sponsor: false), so the fee is always named.
  const fee = "It costs a network fee, paid from your Sigma wallet.";

  const line = authorityOnly
    ? "This token sold out its bonding curve. This deployment of the launchpad still needs Sigma to open the pool, so there is nothing for you to send. Trading resumes once the pool is live."
    : status.phase === "done"
      ? "The pool is open. Loading it…"
      : `This token sold out its bonding curve, and it can't trade until its pool is opened. Anyone can open it: ${steps} on the launchpad. ${fee}`;

  const busyText = !busy
    ? null
    : `${status.auto ? "Your buy sold out the curve, so your wallet is opening the pool. " : ""}${
        status.phase === "graduate"
          ? "Graduating the curve (first of two transactions)…"
          : "Deploying and seeding the pool…"
      }`;

  const noWallet = evm.walletAddress === null;
  const label = noWallet
    ? evm.walletStatus === "signed-out"
      ? "Sign in to open the pool"
      : evm.walletStatus === "unavailable"
        ? "Wallet unavailable"
        : "Setting up your wallet…"
    : busy
      ? "Opening the pool…"
      : failed
        ? "Try again"
        : "Open the pool";
  const showButton = !authorityOnly && status.phase !== "done";

  return (
    <div data-testid="tv2-evm-open-pool" data-phase={status.phase} className={className ?? "mt-2"}>
      <div className={NOTICE}>
        <div data-testid="tv2-evm-open-pool-line">{line}</div>
        {busyText && (
          <div data-testid="tv2-evm-open-pool-step" className="mt-1 text-[#8b938b]">
            {busyText}
          </div>
        )}
        {showButton && (
          <button
            type="button"
            data-testid="tv2-evm-open-pool-button"
            disabled={busy || noWallet}
            onClick={() => {
              // The failure is already on openPoolStatus (rendered below), so
              // the rejection is swallowed here rather than left unhandled.
              evm.openPool().catch(() => {});
            }}
            className={`mt-1.5 h-8 w-full rounded-lg text-[11px] font-bold transition ${
              busy
                ? "cursor-wait bg-[#232723] text-[#8b938b]"
                : noWallet
                  ? "cursor-not-allowed bg-[#232723] text-[#8b938b]"
                  : "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
            }`}
          >
            {label}
          </button>
        )}
      </div>
      {failed && !authorityOnly && status.error && (
        <div data-testid="tv2-evm-open-pool-error" className={`mt-2 ${ERROR}`}>
          {status.auto ? "Your buy went through. Opening the pool afterwards didn't: " : ""}
          {status.error}
        </div>
      )}
    </div>
  );
}

export default EvmOpenPoolPrompt;
