"use client";

// The token profile's body below the identity block (/c/[mint]/profile),
// founder 2026-10-23 beta pass, items 8–10:
//
//   8  tabs: Posts · Holders · Thesis · Dev wallet · Swaps, in that order.
//      Posts first as the marketing surface. Holders shows who has bought
//      in. Thesis is the dev's own conviction write-up. Dev wallet shows the
//      dev's holdings. Swaps is the live trade feed. No Positions, Call Outs
//      or Launches tabs on a token page — those are a trader's, not a
//      token's.
//   9  the + beside the art links the token's BACKEND CHAT (/c/<mint>), not
//      a community pin (that + is the user profile's)
//  10  tapping the chart opens the semi-expanded trading dock for a quick
//      trade (useOpenTokenSemi — the platform's creator-token click)
//
// The tab tiles are the user profile's exact chrome (ProfileTabs' tileClass
// / labelClass, pinned byte-identical by scripts/verify-token-profile.ts) so
// a token page and a trader page read as one family. Every list is real
// data through the Tv2 hooks the full trading view already uses; demo
// stand-ins inside those hooks follow the viewer's demo switch, never the
// build flag.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Copy, Check, ExternalLink, Loader2, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import type { LinkedStream } from "@/components/post/PostCard";
import type { ShapedPost } from "@/lib/posts";
import { LaunchMiniChart } from "@/components/launchpad/LaunchMiniChart";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import {
  useTv2Callouts,
  useTv2Holders,
  useTv2Trades,
  type Tv2HolderRow,
} from "@/components/launchpad/tradeViewV2/useTv2Tables";
// The strip's one scale factor (design × k), shared with the user
// profile's strips so a token page and a trader page land on the same k.
import { useStripScale, stripStyle } from "@/app/(app)/profile/[username]/ProfileTabs";

export type TokenProfileTab = "posts" | "holders" | "thesis" | "devwallet" | "swaps";

/** Render order, left to right. Posts leads: the marketing surface. */
export const TOKEN_PROFILE_TABS: { id: TokenProfileTab; label: string }[] = [
  { id: "posts", label: "Posts" },
  { id: "holders", label: "Holders" },
  { id: "thesis", label: "Thesis" },
  { id: "devwallet", label: "Dev wallet" },
  { id: "swaps", label: "Swaps" },
];

/** ProfileTabs' tile chrome, verbatim (pinned by the gate). */
const tileClass = (isActive: boolean) =>
  cn(
    "group flex items-center justify-center border min-h-[40px] text-center transition-all duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
    isActive
      ? "border-green-400/40 bg-ink-800 -translate-y-px"
      : "border-ink-700/70 bg-ink-950 hover:border-green-400/40 hover:bg-ink-800 hover:-translate-y-px"
  );
const labelClass = (isActive: boolean) =>
  cn(
    "w-full truncate font-semibold uppercase tracking-wider transition-colors",
    isActive ? "text-white" : "text-ink-400 group-hover:text-green-300"
  );

/** ShapedPost → PostCardData: the profile page's exact narrowing. */
function toPostCardData(p: ShapedPost): PostCardData {
  return {
    ...p,
    stream: p.stream
      ? { ...p.stream, status: p.stream.status as LinkedStream["status"] }
      : null,
    quotedPost: p.quotedPost ? toPostCardData(p.quotedPost) : null,
  } as PostCardData;
}

function shortAddr(a: string, head = 4, tail = 4) {
  return a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-6 py-12 text-center text-[13px] text-ink-400">{children}</div>;
}

function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <Loader2 size={18} className="animate-spin text-ink-400" />
    </div>
  );
}

/* ── the + (backend chat) ─────────────────────────────────────────────── */

export function TokenChatPlus({ mint, chatOn }: { mint: string; chatOn: boolean }) {
  if (!chatOn) return null;
  return (
    <Link
      href={`/c/${mint}`}
      aria-label="Open the token's backend chat"
      title="Backend chat"
      data-testid="token-profile-chat-plus"
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-green-400/50 bg-green-400/10 text-green-400 transition hover:bg-green-400/20"
    >
      <Plus size={18} />
    </Link>
  );
}

/* ── the chart (quick trade) ──────────────────────────────────────────── */

export function TokenProfileChart({ mint, ticker }: { mint: string; ticker: string }) {
  const { openTokenSemi, portal } = useOpenTokenSemi();
  const [launch, setLaunch] = useState<FakeSigmaLaunch | null>(null);
  // The semi ticket wants the launch card the board carries; the same
  // lookup CommunityPage runs for its Chart tab.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/launchpad/${encodeURIComponent(mint)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { launch?: FakeSigmaLaunch } | null) => {
        if (!cancelled && b?.launch) setLaunch(b.launch);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mint]);
  const open = () => {
    if (launch) openTokenSemi(launch);
  };
  // LaunchMiniChart renders its own <button> (its onExpand is the tap), so
  // the frame is a plain div — a button around it would nest buttons and
  // break hydration.
  return (
    <div className="mt-4">
      <div
        data-testid="token-profile-chart"
        aria-label={`$${ticker} price — tap the chart to quick-trade`}
        className="rounded-2xl border border-ink-700/70 bg-ink-950 p-3 transition hover:border-green-400/40"
      >
        <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wide text-ink-500">
          <span>Price</span>
          <span className="text-green-300/90">{launch ? "Tap to quick-trade" : ""}</span>
        </div>
        <LaunchMiniChart mint={mint} height={150} onExpand={open} />
      </div>
      {portal}
    </div>
  );
}

/* ── the tabs ─────────────────────────────────────────────────────────── */

export function TokenProfileTabs({
  mint,
  ticker,
  creatorAddress,
  creatorHandle,
  description,
}: {
  mint: string;
  ticker: string;
  /** The dev wallet — TokenLaunch.creatorAddress. */
  creatorAddress: string | null;
  /** The dev's Sigma handle when the launch has one. */
  creatorHandle: string | null;
  /** The launch's description — the dev's write-up at launch. */
  description: string | null;
}) {
  const [tab, setTab] = useState<TokenProfileTab>("posts");
  const [stripRef, k] = useStripScale();
  const st = stripStyle(k);
  return (
    <div className="mt-4">
      {/* The gap classes are the design (8px at sm:+); st.grid's inline gap
          (8 × k) is what renders. */}
      <div ref={stripRef} className="grid grid-cols-5 gap-1.5 sm:gap-2" role="tablist" aria-label="Token profile sections" style={st.grid}>
        {TOKEN_PROFILE_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            data-testid={`token-profile-tab-${t.id}`}
            className={tileClass(tab === t.id)}
            style={st.tile}
          >
            <span className={labelClass(tab === t.id)} style={st.label}>
              {t.label}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-3">
        {tab === "posts" && <PostsTab mint={mint} ticker={ticker} />}
        {tab === "holders" && <HoldersTab mint={mint} />}
        {tab === "thesis" && (
          <ThesisTab mint={mint} creatorHandle={creatorHandle} description={description} />
        )}
        {tab === "devwallet" && (
          <DevWalletTab mint={mint} creatorAddress={creatorAddress} creatorHandle={creatorHandle} />
        )}
        {tab === "swaps" && <SwapsTab mint={mint} />}
      </div>
    </div>
  );
}

/* ── Posts ────────────────────────────────────────────────────────────── */

function PostsTab({ mint, ticker }: { mint: string; ticker: string }) {
  const [posts, setPosts] = useState<PostCardData[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/posts?launchMint=${encodeURIComponent(mint)}&limit=30`)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d: { posts?: ShapedPost[] }) => {
        if (!cancelled) setPosts((d.posts ?? []).map(toPostCardData));
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [mint]);
  if (error) return <Empty>Couldn&apos;t load posts.</Empty>;
  if (!posts) return <Spinner />;
  if (posts.length === 0) return <Empty>No posts about ${ticker} yet.</Empty>;
  return (
    <div className="-mx-4">
      {posts.map((p) => (
        <PostCard key={p.id} post={p} />
      ))}
    </div>
  );
}

/* ── Holders ──────────────────────────────────────────────────────────── */

function HolderIdentity({ h }: { h: Tv2HolderRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar
        src={h.avatarUrl}
        alt={h.handle ?? h.wallet}
        size={32}
        profileHandle={h.handle}
        className="!rounded-lg"
      />
      <div className="min-w-0 leading-tight">
        <div className="flex items-center gap-1.5 truncate text-[13px] font-bold text-white">
          {h.handle ? (
            <Link href={`/profile/${h.handle}`} className="truncate hover:underline">
              @{h.handle}
            </Link>
          ) : (
            <span className="truncate font-mono text-[12px]">{h.wallet}</span>
          )}
          {h.isDev && (
            <span className="rounded-md bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-300 ring-1 ring-inset ring-amber-400/30">
              Dev
            </span>
          )}
        </div>
        {h.handle && <div className="truncate font-mono text-[10.5px] text-ink-500">{h.wallet}</div>}
      </div>
    </div>
  );
}

function HoldersTab({ mint }: { mint: string }) {
  const { rows, loading, error, sample, top10Pct } = useTv2Holders(mint);
  if (loading) return <Spinner />;
  if (error && rows.length === 0) return <Empty>Couldn&apos;t read holders.</Empty>;
  if (rows.length === 0) return <Empty>No holders yet.</Empty>;
  return (
    <div className="rounded-2xl border border-ink-700/70 bg-ink-950">
      <div className="flex items-center justify-between border-b border-ink-800 px-3 py-2 text-[10.5px] font-bold uppercase tracking-wide text-ink-500">
        <span>Holder</span>
        <span className="flex items-center gap-4">
          {top10Pct != null && <span>Top 10 · {top10Pct.toFixed(1)}%</span>}
          <span>Supply</span>
        </span>
      </div>
      {rows.map((h) => (
        <div key={h.key} className="flex items-center justify-between gap-3 border-b border-ink-800/70 px-3 py-2 last:border-b-0" data-testid="token-profile-holder-row">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="w-5 shrink-0 text-right text-[10px] font-extrabold tabular-nums text-ink-500">{h.rank}</span>
            <HolderIdentity h={h} />
          </div>
          <div className="shrink-0 text-right leading-tight">
            <div className="text-[13px] font-extrabold tabular-nums text-white">{h.supply}</div>
            <div className="text-[10.5px] tabular-nums text-ink-500">{h.balance}</div>
          </div>
        </div>
      ))}
      {sample && (
        <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-500">Demo data</div>
      )}
    </div>
  );
}

/* ── Thesis ───────────────────────────────────────────────────────────── */

function ThesisTab({
  mint,
  creatorHandle,
  description,
}: {
  mint: string;
  creatorHandle: string | null;
  description: string | null;
}) {
  const { rows, loading } = useTv2Callouts(mint);
  // The dev's own conviction: the write-up at launch, plus every callout the
  // dev posted on their token with a note. Nobody else's calls land here.
  const devCalls = useMemo(
    () =>
      creatorHandle
        ? rows.filter((r) => r.handle?.toLowerCase() === creatorHandle.toLowerCase() && r.note)
        : [],
    [rows, creatorHandle]
  );
  const nothing = !description && devCalls.length === 0;
  if (loading && nothing) return <Spinner />;
  if (nothing) return <Empty>The dev hasn&apos;t written a thesis yet.</Empty>;
  return (
    <div className="space-y-3">
      {description && (
        <div className="rounded-2xl border border-ink-700/70 bg-ink-950 px-4 py-3" data-testid="token-profile-thesis">
          <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wide text-ink-500">
            {creatorHandle ? `@${creatorHandle}'s thesis` : "The dev's thesis"}
          </div>
          <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink-100">{description}</p>
        </div>
      )}
      {devCalls.map((c) => (
        <div key={c.key} className="rounded-2xl border border-ink-700/70 bg-ink-950 px-4 py-3">
          <div className="mb-1 flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wide text-ink-500">
            <span>Called at {c.price ?? "—"}</span>
            <span>{c.time}</span>
          </div>
          <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink-100">{c.note}</p>
        </div>
      ))}
    </div>
  );
}

/* ── Dev wallet ───────────────────────────────────────────────────────── */

function DevWalletTab({
  mint,
  creatorAddress,
  creatorHandle,
}: {
  mint: string;
  creatorAddress: string | null;
  creatorHandle: string | null;
}) {
  const { rows, loading } = useTv2Holders(mint);
  const [copied, setCopied] = useState(false);
  const dev = useMemo(() => rows.find((r) => r.isDev) ?? null, [rows]);
  if (!creatorAddress) return <Empty>No dev wallet is recorded for this launch.</Empty>;
  async function copy() {
    try {
      await navigator.clipboard.writeText(creatorAddress!);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <div className="rounded-2xl border border-ink-700/70 bg-ink-950 px-4 py-3" data-testid="token-profile-devwallet">
      <div className="text-[10.5px] font-bold uppercase tracking-wide text-ink-500">Dev wallet</div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <span className="font-mono text-[13px] text-white">{shortAddr(creatorAddress, 6, 6)}</span>
        {creatorHandle && (
          <Link href={`/profile/${creatorHandle}`} className="text-[12.5px] font-semibold text-green-300 hover:underline">
            @{creatorHandle}
          </Link>
        )}
        <button
          type="button"
          onClick={copy}
          aria-label="Copy dev wallet"
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900 px-2 text-[11px] font-bold text-ink-200 transition hover:border-green-400/40 hover:text-white"
        >
          {copied ? <Check size={12} className="text-green-300" /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
        </button>
        <a
          href={`https://solscan.io/account/${creatorAddress}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900 px-2 text-[11px] font-bold text-ink-200 transition hover:border-green-400/40 hover:text-white"
        >
          Solscan <ExternalLink size={11} />
        </a>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-ink-700 bg-ink-900/60 px-3 py-2.5">
          <div className="text-[15px] font-extrabold tabular-nums text-white">
            {loading && !dev ? "…" : dev ? dev.supply : "—"}
          </div>
          <div className="mt-0.5 text-[10.5px] font-bold uppercase tracking-wide text-ink-500">Of supply held</div>
        </div>
        <div className="rounded-xl border border-ink-700 bg-ink-900/60 px-3 py-2.5">
          <div className="text-[15px] font-extrabold tabular-nums text-white">
            {loading && !dev ? "…" : dev ? dev.balance : "—"}
          </div>
          <div className="mt-0.5 text-[10.5px] font-bold uppercase tracking-wide text-ink-500">Tokens</div>
        </div>
      </div>
      {!loading && !dev && (
        <p className="mt-2 text-[12px] text-ink-500">The dev wallet is not among the top holders right now.</p>
      )}
    </div>
  );
}

/* ── Swaps ────────────────────────────────────────────────────────────── */

function SwapsTab({ mint }: { mint: string }) {
  const { rows, loading, error, sample } = useTv2Trades(mint, "24h", 50);
  if (loading) return <Spinner />;
  if (error && rows.length === 0) return <Empty>Couldn&apos;t read swaps.</Empty>;
  if (rows.length === 0) return <Empty>No swaps in the last 24 hours.</Empty>;
  return (
    <div className="rounded-2xl border border-ink-700/70 bg-ink-950" data-testid="token-profile-swaps">
      <div className="flex items-center justify-between border-b border-ink-800 px-3 py-2 text-[10.5px] font-bold uppercase tracking-wide text-ink-500">
        <span>Swap</span>
        <span>Amount</span>
      </div>
      {rows.map((t) => (
        <div key={t.key} className="flex items-center justify-between gap-3 border-b border-ink-800/70 px-3 py-2 last:border-b-0">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "w-10 shrink-0 rounded-md px-1.5 py-0.5 text-center text-[10px] font-black uppercase",
                t.side === "BUY" ? "bg-green-500/15 text-green-300" : "bg-rose-500/15 text-rose-300"
              )}
            >
              {t.side}
            </span>
            <Avatar src={t.avatarUrl} alt={t.handle ?? t.wallet} size={28} profileHandle={t.handle} className="!rounded-lg" />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[13px] font-bold text-white">
                {t.handle ? `@${t.handle}` : <span className="font-mono text-[12px]">{t.wallet}</span>}
              </div>
              <div className="text-[10.5px] text-ink-500">
                {t.time} · {t.venue === "curve" ? "curve" : "DEX"}
              </div>
            </div>
          </div>
          <div className="shrink-0 text-right leading-tight">
            <div className="text-[13px] font-extrabold tabular-nums text-white">{t.amount}</div>
            <div className="text-[10.5px] tabular-nums text-ink-500">{t.usd ?? "—"}</div>
          </div>
        </div>
      ))}
      {sample && (
        <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-500">Demo data</div>
      )}
    </div>
  );
}
