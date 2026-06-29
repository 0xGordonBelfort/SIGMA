"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Info,
  LayoutGrid,
  Lock,
  MessageSquare,
  ShieldCheck,
  Trophy,
  Users,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";
import { formatTokenAmount } from "@/lib/communities/format";

// Per-community view at /c/[mint]. The TOKEN-GATE decision is made SERVER-SIDE
// in the page (against the authenticated session's wallet) and passed in as
// `allowed`; this component only renders the result. Non-holders get the gate
// wall; holders get the community hub (banner + tabs). The hub is layout/shell
// only — when the real gated DATA (chat messages, leaderboard rows) is wired
// up it must be fetched from endpoints that re-run this server gate, never
// shipped to the client and hidden behind a tab.

type TabKey = "overview" | "chat" | "leaderboard" | "about";

const TABS: {
  key: TabKey;
  label: string;
  icon: typeof LayoutGrid;
  soon?: boolean;
}[] = [
  { key: "overview", label: "Overview", icon: LayoutGrid },
  { key: "chat", label: "Chat", icon: MessageSquare, soon: true },
  { key: "leaderboard", label: "Leaderboard", icon: Trophy, soon: true },
  { key: "about", label: "About", icon: Info },
];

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
  const [tab, setTab] = useState<TabKey>("overview");

  // `hasThreshold` keys off minHoldRaw (display), not the enforced floor, so a
  // 0-threshold community shows "any amount" while the gate still requires a
  // positive balance (see checkCommunityGate).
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

  // ── Non-holder → token-gate wall ──
  if (!allowed) {
    return (
      <div className="mx-auto max-w-[1600px]">
        {backLink}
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

  // ── Holder → community hub ──
  return (
    <div className="mx-auto max-w-[1600px]">
      {backLink}

      {/* Banner + identity */}
      <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800">
        <div className="relative h-32 sm:h-40">
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl}
              alt=""
              aria-hidden
              className="h-full w-full scale-110 object-cover blur-xl"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-green-500/30 via-emerald-700/15 to-ink-900" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-ink-800 via-ink-800/40 to-transparent" />
        </div>

        <div className="px-4 pb-4 sm:px-6">
          <div className="-mt-10 flex flex-wrap items-end gap-4">
            <span className="inline-flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-ink-900 text-ink-400 ring-4 ring-ink-800">
              {imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrl}
                  alt=""
                  aria-hidden
                  className="h-full w-full object-cover"
                />
              ) : (
                <Users size={32} />
              )}
            </span>

            <div className="min-w-0 flex-1 pb-1">
              <h1 className="truncate text-2xl font-extrabold leading-tight text-white">
                {name}{" "}
                <span className="font-semibold text-ink-400">${ticker}</span>
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-400">
                <span className="inline-flex items-center gap-1.5">
                  <Users size={15} className="text-green-300" />
                  <span className="font-semibold text-white">
                    {memberCount.toLocaleString()}
                  </span>{" "}
                  member{memberCount === 1 ? "" : "s"}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock size={14} /> {requirement}
                </span>
              </div>
            </div>

            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-green-500/15 px-3 py-1.5 text-xs font-bold text-green-300 ring-1 ring-inset ring-green-400/20">
              <ShieldCheck size={14} /> Holder
            </span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-6 overflow-x-auto">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = t.key === tab;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-pressed={active}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-bold transition",
                  active
                    ? "bg-ink-700 text-white"
                    : "text-ink-400 hover:bg-ink-800 hover:text-white"
                )}
              >
                <Icon size={16} />
                {t.label}
                {t.soon && (
                  <span className="rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold text-ink-400">
                    Soon
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Panels */}
      <div className="mt-6">
        {tab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <StatTile label="Members" value={memberCount.toLocaleString()} />
              <StatTile
                label={`Your $${ticker}`}
                value={formatTokenAmount(balanceRaw)}
                accent
              />
              <StatTile label="Access" value="Holder ✓" accent />
            </div>

            <Card className="p-6">
              <h3 className="mb-1 font-bold text-white">
                Welcome to the {name} community
              </h3>
              <p className="text-sm text-ink-400">
                This is the home for ${ticker} holders — pinned creator updates,
                token-gated chat, and a holder leaderboard. The feed lands here
                soon.
              </p>
            </Card>

            <div className="rounded-2xl border border-dashed border-ink-700 bg-ink-900/30 px-6 py-12 text-center text-sm text-ink-400">
              Community feed coming soon.
            </div>
          </div>
        )}

        {tab === "chat" && (
          <ComingSoon
            icon={MessageSquare}
            title="Token-gated chat"
            body={`Real-time chat for $${ticker} holders will live here.`}
          />
        )}

        {tab === "leaderboard" && (
          <ComingSoon
            icon={Trophy}
            title="Holder leaderboard"
            body="Top holders and the most active members will be ranked here."
          />
        )}

        {tab === "about" && (
          <Card className="p-6">
            <h3 className="mb-3 font-bold text-white">About this community</h3>
            <dl className="space-y-3 text-sm">
              <AboutRow label="Token address">
                <span className="font-mono text-ink-300" title={gateMint}>
                  {short(gateMint)}
                </span>
              </AboutRow>
              <AboutRow label="Entry requirement">{requirement}</AboutRow>
              <AboutRow label="Members">
                {memberCount.toLocaleString()}
              </AboutRow>
            </dl>
          </Card>
        )}
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-800 p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-ink-400">
        {label}
      </div>
      <div
        className={cn(
          "mt-1 truncate text-xl font-extrabold",
          accent ? "text-green-300" : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

function ComingSoon({
  icon: Icon,
  title,
  body,
}: {
  icon: typeof MessageSquare;
  title: string;
  body: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center">
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/10">
        <Icon size={22} />
      </span>
      <h3 className="text-base font-bold text-white">{title}</h3>
      <p className="max-w-sm text-sm text-ink-400">{body}</p>
      <span className="mt-1 rounded-full bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-ink-400">
        Coming soon
      </span>
    </div>
  );
}

function AboutRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-ink-700/60 pb-3 last:border-0 last:pb-0">
      <dt className="text-ink-400">{label}</dt>
      <dd className="font-semibold text-white">{children}</dd>
    </div>
  );
}
