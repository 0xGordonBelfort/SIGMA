import Link from "next/link";
import { ArrowLeft, Lock, Users } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { formatTokenAmount } from "@/lib/communities/format";

// Per-community view at /c/[mint]. Presentational: the TOKEN-GATE decision is
// made SERVER-SIDE in the page (against the authenticated session's wallet,
// never a client-supplied address) and passed in as `allowed`, so gated
// content is never rendered for — or shipped to — non-holders. Holders see the
// community content; everyone else sees the gate wall (token address +
// required amount + their balance). Product-layer gate: when the real gated
// content (chat, leaderboards) is built it must likewise be served only behind
// this server check.
export function CommunityPage({
  name,
  ticker,
  imageUrl,
  gateMint,
  minHoldRaw,
  memberCount,
  allowed,
  hasWallet,
  balanceRaw,
}: {
  name: string;
  ticker: string;
  imageUrl: string | null;
  gateMint: string;
  minHoldRaw: string;
  memberCount: number;
  allowed: boolean;
  hasWallet: boolean;
  balanceRaw: string;
}) {
  // `hasThreshold` keys off minHoldRaw (display), not the enforced floor, so a
  // 0-threshold community shows the friendly "any amount" copy while the gate
  // still requires a positive balance (see checkCommunityGate).
  const hasThreshold = minHoldRaw !== "0";
  const requirement = hasThreshold
    ? `Hold ≥ ${formatTokenAmount(minHoldRaw)} $${ticker}`
    : `Hold any amount of $${ticker}`;
  const short = (s: string) =>
    s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;

  const backLink = (
    <Link
      href="/communities"
      className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-400 transition hover:text-white"
    >
      <ArrowLeft size={16} /> All communities
    </Link>
  );

  const header = (
    <div className="mb-6 flex items-center gap-3">
      <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-ink-900 text-ink-400 ring-1 ring-inset ring-white/10">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt=""
            aria-hidden
            className="h-full w-full object-cover"
          />
        ) : (
          <Users size={22} />
        )}
      </span>
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-extrabold leading-tight text-white">
          {name} <span className="font-semibold text-ink-400">${ticker}</span>
        </h1>
        <p className="text-sm text-ink-400">
          Community · {memberCount.toLocaleString()} member
          {memberCount === 1 ? "" : "s"}
        </p>
      </div>
    </div>
  );

  // ── Holder → community content (placeholder until the real build) ──
  if (allowed) {
    return (
      <div className="mx-auto max-w-[1600px]">
        {backLink}
        {header}
        <Card className="p-8 text-center">
          <Users size={32} className="mx-auto mb-3 text-ink-400" />
          <h2 className="mb-1 font-semibold text-white">
            Welcome to the {name} community
          </h2>
          <p className="mx-auto max-w-sm text-sm text-ink-400">
            You&apos;re verified as a ${ticker} holder. Token-gated chat, holder
            leaderboards, and creator updates will live here.
          </p>
        </Card>
      </div>
    );
  }

  // ── Non-holder → token-gate wall ──
  return (
    <div className="mx-auto max-w-[1600px]">
      {backLink}
      {header}
      <Card className="mx-auto max-w-md p-8 text-center">
        <span className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-900 text-ink-300 ring-1 ring-inset ring-white/10">
          <Lock size={22} />
        </span>
        <h2 className="mb-1 text-lg font-bold text-white">
          This community is token-gated
        </h2>
        <p className="mx-auto mb-5 max-w-sm text-sm text-ink-400">
          {hasWallet
            ? `You don’t hold enough $${ticker} to enter the ${name} community yet.`
            : `Connect a wallet that holds $${ticker} to enter the ${name} community.`}
        </p>
        <dl className="space-y-2.5 rounded-xl border border-ink-700 bg-ink-900/60 p-4 text-left text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-400">Required</dt>
            <dd className="font-semibold text-white">{requirement}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-400">Token address</dt>
            <dd className="font-mono text-ink-300" title={gateMint}>
              {short(gateMint)}
            </dd>
          </div>
          {hasWallet && (
            <div className="flex items-center justify-between gap-3 border-t border-ink-700/70 pt-2.5">
              <dt className="text-ink-400">You hold</dt>
              <dd className="font-semibold text-white">
                {formatTokenAmount(balanceRaw)} ${ticker}
              </dd>
            </div>
          )}
        </dl>
      </Card>
    </div>
  );
}
