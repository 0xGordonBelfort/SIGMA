"use client";

// Auctions — the Diamond Marketplace Auctions tab (v1 scaffold: hero, filter
// toolbar, live card grid on demo rows). Bagwork's visual language on the
// marketplace's tier palette. Creation is SUBSCRIBER-GATED (same gate as
// posting bounties); loot boxes are PLATFORM-ONLY drops. Real bidding,
// realtime channels, the detail route and the Create Auction ceremony land
// in the next passes — card actions surface an honest flash until then.

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, Plus, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { demoAuctions } from "@/lib/auctions/demo";
import { endingSoon, formatBid } from "@/lib/auctions/format";
import type { AuctionVM } from "@/lib/auctions/types";
import { AuctionCard } from "./AuctionCard";
import { LootBoxCard } from "./LootBoxCard";

type Filter = "all" | "nft" | "loot" | "ending";

function StatBox({ label, value, money = false }: { label: string; value: string; money?: boolean }) {
  return (
    <div className="flex min-w-[104px] flex-col gap-1 rounded-xl border border-ink-700/80 bg-black/45 px-4 py-2.5 backdrop-blur-sm transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 hover:border-white/20">
      <span
        className={cn(
          "font-mono text-[17px] font-extrabold leading-none tabular-nums",
          money ? "text-green-300" : "text-white"
        )}
        style={money ? { textShadow: "0 0 10px rgba(74,222,128,0.45)" } : undefined}
      >
        {value}
      </span>
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-ink-500">{label}</span>
    </div>
  );
}

export function AuctionsView({ canCreate }: { canCreate: boolean }) {
  const [rows] = useState<AuctionVM[]>(() => demoAuctions());
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [flash, setFlash] = useState<string | null>(null);

  function say(msg: string) {
    setFlash(msg);
    window.setTimeout(() => setFlash(null), 2400);
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((a) => {
      if (filter === "nft" && a.kind !== "NFT") return false;
      if (filter === "loot" && a.kind !== "LOOT_BOX") return false;
      if (filter === "ending" && !endingSoon(a.endsAt)) return false;
      if (q && !`${a.title} ${a.seller.username}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filter, search]);

  const liveCount = rows.length;
  const endingCount = rows.filter((a) => endingSoon(a.endsAt)).length;
  const lootCount = rows.filter((a) => a.kind === "LOOT_BOX").length;
  const volumeSol = rows
    .filter((a) => a.currency === "SOL")
    .reduce((s, a) => s + a.currentBid, 0);

  const onBid = (a: AuctionVM) =>
    say(a.demo ? "Sample auction — live bidding wires up in the next pass." : "Bidding opens in the next pass.");

  const counts: Record<Filter, number> = {
    all: rows.length,
    nft: rows.length - lootCount,
    loot: lootCount,
    ending: endingCount,
  };

  return (
    <div className="space-y-4">
      {/* ── Sub-hero: CRT title + value-first stat boxes (BagWorkHero grammar) ── */}
      <section className="relative overflow-hidden rounded-3xl border border-ink-800 bg-black px-6 py-5">
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "radial-gradient(72% 130% at 82% 45%, rgba(74,222,128,0.14), transparent 60%)" }}
        />
        <div
          aria-hidden
          className="absolute inset-0 opacity-40"
          style={{ background: "repeating-linear-gradient(rgba(0,0,0,0) 0 2px, rgba(0,0,0,0.28) 2px 3px)" }}
        />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 to-transparent" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-green-400/[0.08] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.26em] text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.25)] backdrop-blur-md">
              ◆ Auction house
            </span>
            <h2
              className="font-mono text-3xl font-extrabold uppercase leading-[0.9] tracking-[0.05em] lg:text-5xl"
              style={{
                color: "#c7f9d8",
                textShadow: "0 0 7px rgba(74,222,128,0.72), 0 0 22px rgba(74,222,128,0.4), 3px 3px 0 #0a3d21",
              }}
            >
              Auctions
              <span className="bw-cursor">_</span>
            </h2>
            <p className="mt-2 max-w-[46ch] text-[13px] text-ink-400">
              Bid on Solana NFTs and Σ loot boxes. Highest bid when the clock dies takes it — snipes extend the timer.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <StatBox label="Live now" value={String(liveCount)} />
            <StatBox label="Ending < 1h" value={String(endingCount)} />
            <StatBox label="24h volume" value={`◎ ${formatBid(volumeSol, "SOL")}`} money />
            <StatBox label="Loot boxes" value={String(lootCount)} />
          </div>
        </div>
      </section>

      {/* ── Toolbar: filters + search + gated create ── */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1" role="tablist">
          {(
            [
              { key: "all", label: "All" },
              { key: "nft", label: "NFTs" },
              { key: "loot", label: "Loot boxes" },
              { key: "ending", label: "Ending soon" },
            ] as { key: Filter; label: string }[]
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "h-9 rounded-xl px-3.5 text-[13px] font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                filter === f.key
                  ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              {f.label}
              <span className="ml-1.5 tabular-nums opacity-55">{counts[f.key]}</span>
            </button>
          ))}
        </div>

        <div className="flex h-11 w-56 items-center gap-2 rounded-2xl border border-ink-700 bg-ink-800 px-3.5 transition-colors focus-within:border-white/25 sm:w-72">
          <Search size={15} className="shrink-0 text-ink-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search auctions…"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>

        {canCreate ? (
          <button
            type="button"
            onClick={() => say("Create Auction — the 3-step ceremony lands in the next pass.")}
            className="ml-auto inline-flex h-11 items-center gap-1.5 rounded-2xl bg-green-500 px-4 text-sm font-extrabold uppercase tracking-wide text-black transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
          >
            <Plus size={16} strokeWidth={3} />
            Create auction
          </button>
        ) : (
          <Link
            href="/subscribe"
            title="Creating auctions needs an active subscription"
            className="ml-auto inline-flex h-11 items-center gap-1.5 rounded-2xl bg-ink-800 px-4 text-sm font-bold text-ink-300 ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 hover:text-white"
          >
            <Lock size={14} />
            Subscribe to create
          </Link>
        )}
      </div>

      {/* ── Grid ── */}
      {filtered.length > 0 ? (
        <div className="grid gap-x-4 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
          {filtered.map((a) =>
            a.kind === "LOOT_BOX" ? (
              <LootBoxCard key={a.id} auction={a} onBid={onBid} />
            ) : (
              <AuctionCard key={a.id} auction={a} onBid={onBid} />
            )
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center">
          <p className="text-[13px] font-semibold text-ink-400">No auctions match — clear the filters.</p>
        </div>
      )}

      {/* flash — bagwork toast grammar */}
      {flash ? (
        <div className="pointer-events-none fixed left-1/2 top-4 z-[90] -translate-x-1/2" role="status">
          <div className="rounded-full bg-green-500/15 px-4 py-2 text-[13px] font-bold text-green-200 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.8)] ring-1 ring-inset ring-green-400/40 backdrop-blur-md">
            {flash}
          </div>
        </div>
      ) : null}

      {/* CRT cursor blink (scoped) */}
      <style>{`
        .bw-cursor{animation:auctBlink 1.05s steps(1) infinite}
        @keyframes auctBlink{50%{opacity:0}}
        @media (prefers-reduced-motion: reduce){.bw-cursor{animation:none}}
      `}</style>
    </div>
  );
}
