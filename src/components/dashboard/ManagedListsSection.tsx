"use client";

// ManagedListsSection — the creator's managed lists: Pre-launch · NFTs ·
// Pre-sales, Pre-launch first and default.
//
// Founder, 2026-10-17: "The dashboard's existing managed-whitelist box gets a
// Pre-Launch tab placed first — order is Pre-Launch, NFTs, Pre-Sales. Inside
// Pre-Launch, each contract the creator owns gets its own sub-section for
// adding and removing participant wallets. If a creator has multiple
// contracts, each has a separate list." (docs/pre-launch-marketing-2026-10-17
// .md §3.6; "each contract" is read as each launch with a campaign, §3.10 #5.)
//
// WHY THIS LEFT THE DEMO BAND. The box used to be ManageWhitelist inside
// CreatorRevenueSections, a NEXT_PUBLIC_DEMO_MODE-only band — so in
// production it never rendered at all, and its own header said it must move
// out "the moment it is real". The Pre-launch tab is real (its routes write
// staging rows and the founder signs the chain writes), so the box is now its
// own section under the hub on /dashboard and in /portfolio's Creator mode.
//
// ⚠️ AND THE DEMO SAMPLE DID NOT COME WITH IT (review spec#15). Out of the
// band nothing gated DEMO_WHITELISTS any more, so every production creator
// would have seen "Nebula Networks" and "Green Candle Club" as their own. The
// NFTs and Pre-sales tabs now show the creator's REAL pre-sales (and no
// collections — CreatorLaunchVM carries none, so that tab says so) or the
// empty line; the sample renders only under the demo switch. Neither tab persists
// anything yet, and each says so: "Lists here are not saved yet".

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { ListChecks, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { getConnection } from "@/lib/solanaConfig";
import {
  decodeMarketingAllocationAccount,
  deriveMarketingAllocation,
  isSigmaConfigured,
  SIGMA_PROGRAM_ID,
} from "@/lib/solana/programs";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { preLaunchDemoDetail } from "@/lib/dashboard/demo";
import { demoPreLaunchApi, preLaunchApiFor, type PreLaunchApi } from "@/lib/dashboard/preLaunchClient";
import { PreLaunchCampaignSection, type PreLaunchSummary } from "./PreLaunchCampaignSection";
import { AccountPicker } from "./AccountPicker";

// The flat-charcoal plate — literal hex for the reason CreatorRevenueSections
// records: the -preview routes do not mount TwoToneTheme, so an ink token
// renders a step lighter on exactly the pages used for design review.
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";
const ROW_HOVER = "rounded-lg transition-colors duration-150 hover:bg-[#1e221e]";

type Scope = "prelaunch" | "collection" | "presale";
const SCOPES: readonly (readonly [Scope, string])[] = [
  ["prelaunch", "Pre-launch"],
  ["collection", "NFTs"],
  // The Pre-sales TAB follows the surface flag (beta item 19); the list
  // tooling and the whitelist logic behind it are untouched.
  ...(PRESALES_SURFACED ? ([["presale", "Pre-sales"]] as const) : []),
];

function PreviewChip() {
  return (
    <span data-demo-chip="" className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
      Preview data
    </span>
  );
}

/** An allocation found on chain for a launch with no campaign row — the
 *  composer's "it can still be registered under a different hashtag from your
 *  dashboard until the window closes" is this, and so is its founder-curated
 *  "register it from your dashboard, add the slices and publish" (no hashtag;
 *  `curated` here, read from the chain, picks the form). */
type Discovered = PreLaunchSummary & { status: "UNREGISTERED" };

/** The allocations on chain of these coins, by mint. */
export async function findAllocations(mints: readonly PublicKey[]): Promise<Record<string, Discovered>> {
  const found: Record<string, Discovered> = {};
  for (let i = 0; i < mints.length; i += 100) {
    const chunk = mints.slice(i, i + 100);
    const infos = await getConnection().getMultipleAccountsInfo(
      chunk.map((m) => deriveMarketingAllocation(m)[0]),
      "confirmed"
    );
    infos.forEach((info, j) => {
      if (!info || !info.owner.equals(SIGMA_PROGRAM_ID)) return;
      const a = decodeMarketingAllocationAccount(info.data);
      if (!a) return;
      found[chunk[j]!.toBase58()] = {
        allocationBps: a.allocationBps,
        windowSeconds: a.windowSeconds,
        thresholdWallets: a.thresholdWallets,
        claimEnd: new Date(Number(a.claimEnd) * 1000).toISOString(),
        status: "UNREGISTERED",
        curated: a.curated,
      };
    });
  }
  return found;
}

/** What the page load knows of a launch's campaign; null when it has none. */
export function campaignSummary(l: CreatorLaunchVM): PreLaunchSummary | null {
  if (!l.preLaunch) return null;
  const { allocationBps, windowSeconds, thresholdWallets, claimEnd, status } = l.preLaunch;
  return { allocationBps, windowSeconds, thresholdWallets, claimEnd, status, curated: null };
}

/** One launch's list: the routes, or the fixture's twin on a demo. */
export function listApi(mint: string, demo: boolean): PreLaunchApi {
  const fixture = preLaunchDemoDetail(mint, demo);
  return fixture ? demoPreLaunchApi(fixture) : preLaunchApiFor(mint);
}

export function ManagedListsSection({
  launches,
  demo,
}: {
  launches: CreatorLaunchVM[];
  /** The hub's own demo flag (DashboardData.demo): fixture launches, so the
   *  Pre-launch tab reads the fixture campaigns and nothing is signed. */
  demo: boolean;
}) {
  const [scope, setScope] = useState<Scope>("prelaunch");

  const solana = launches.filter((l) => l.chain === "solana");
  const robinhoodCampaigns = launches.filter((l) => l.chain !== "solana" && l.preLaunch).length;

  /* ── Allocations on chain with no campaign (recovery) ──
     One getMultipleAccountsInfo over the allocation PDAs of the creator's
     Solana launches that have no campaign row. Only a launch whose create
     minted an allocation has one, so this finds exactly the coins whose
     registration failed after the mint. */
  const [discovered, setDiscovered] = useState<Record<string, Discovered>>({});
  const [discoverFailed, setDiscoverFailed] = useState(false);
  const candidateKey = demo
    ? ""
    : solana
        .filter((l) => !l.preLaunch)
        .map((l) => l.mint)
        .join(",");
  useEffect(() => {
    if (!candidateKey || !isSigmaConfigured()) return;
    let alive = true;
    const mints = candidateKey.split(",").flatMap((m) => {
      try {
        return [new PublicKey(m)];
      } catch {
        return [];
      }
    });
    (async () => {
      try {
        const found = await findAllocations(mints);
        if (alive) setDiscovered(found);
      } catch {
        if (alive) setDiscoverFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [candidateKey]);

  const sections = useMemo(() => {
    const out: { launch: CreatorLaunchVM; summary: PreLaunchSummary }[] = [];
    for (const l of solana) {
      const summary = campaignSummary(l) ?? discovered[l.mint];
      if (summary) out.push({ launch: l, summary });
    }
    return out;
    // `solana` is derived from `launches` each render; key on the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launches, discovered]);

  /* One api per launch, STABLE across renders: the section's re-read is keyed
     on it, and the demo twin holds the fixture's staged edits. */
  const apiKey = sections.map((s) => s.launch.mint).join(",");
  const apis = useMemo(() => {
    const m = new Map<string, PreLaunchApi>();
    for (const mint of apiKey ? apiKey.split(",") : []) m.set(mint, listApi(mint, demo));
    return m;
  }, [apiKey, demo]);

  return (
    <section className="mx-auto mt-6 max-w-[1280px] pt-5">
      <div data-panel-part="title" className="mb-3 flex flex-wrap items-center gap-2.5">
        <span className="text-ink-400">
          <ListChecks size={18} />
        </span>
        <h3 className="text-lg font-bold text-white">Managed lists</h3>
        {demo ? <PreviewChip /> : null}
      </div>
      <div className={cn(CARD, "p-5")}>
        <div
          data-panel-part="tabs"
          role="tablist"
          aria-label="Managed lists"
          className="mb-4 inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#1e221e] p-1"
        >
          {SCOPES.map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={scope === k}
              onClick={() => setScope(k)}
              className={cn(
                "h-8 rounded-lg px-3 text-[12.5px] font-bold transition-colors",
                scope === k ? "bg-[#151815] text-white" : "text-ink-400 hover:text-white"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {scope === "prelaunch" ? (
          <div className="space-y-2">
            <p data-panel-part="words" className="text-[12px] leading-relaxed text-ink-400">
              One list per coin with pre-launch marketing. Open and Whitelist switch here at any time; a
              founder-curated allocation is fixed slices you publish yourself.
            </p>
            {sections.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#2b302b] px-3 py-4 text-[12.5px] text-ink-400">
                None of your coins has pre-launch marketing yet. It&rsquo;s step 3 when you create a coin on
                Solana.
              </p>
            ) : (
              sections.map((s, i) => (
                <PreLaunchCampaignSection
                  key={s.launch.mint}
                  launch={s.launch}
                  summary={s.summary}
                  api={apis.get(s.launch.mint) ?? preLaunchApiFor(s.launch.mint)}
                  defaultOpen={demo && i === 0}
                />
              ))
            )}
            {discoverFailed ? (
              <p className="text-[11px] text-ink-500">
                Couldn&rsquo;t check your other coins on chain for an allocation that was never registered — refresh
                to try again.
              </p>
            ) : null}
            {robinhoodCampaigns > 0 ? (
              <p className="text-[11px] text-ink-500">
                Pre-launch marketing on Robinhood isn&rsquo;t managed here — it&rsquo;s Solana-only for now.
              </p>
            ) : null}
          </div>
        ) : (
          <GrindListTab key={scope} scope={scope} launches={launches} />
        )}
      </div>
    </section>
  );
}

/* ══ NFTs / Pre-sales — the session-local lists, real rows only ═══════════
 *
 * The creator's PRIVATE control over a grind whitelist (founder 2026-10-13):
 * manual picks take spots before the leaderboard does, and order is priority.
 * ⚠️ NOTHING HERE PERSISTS — there is no whitelist table for these two kinds
 * yet (X_AUTHORIZATION_SPEC.md §7), so edits live for the session and the tab
 * says so. */

type ManagedLaunch = { mint: string; name: string; symbol: string; kind: "presale" | "collection" };

/** Shape-only sample — the viewer's demo switch only, and only for a scope the
 *  host has no real rows for. Never reaches a production creator. */
const DEMO_WHITELISTS: ManagedLaunch[] = [
  { mint: "demo-nebl", name: "Nebula Networks", symbol: "NEBL", kind: "presale" },
  { mint: "demo-pyr", name: "Pyrite Finance", symbol: "PYR", kind: "presale" },
  { mint: "demo-netz", name: "Netizens", symbol: "NTZN", kind: "collection" },
  { mint: "demo-gcc", name: "Green Candle Club", symbol: "GCC", kind: "collection" },
];

function GrindListTab({ scope, launches }: { scope: "presale" | "collection"; launches: CreatorLaunchVM[] }) {
  const demo = useDemoMode();
  // Only a PRE-SALE has whitelist spots — filtered on `kind` (fixed at
  // creation), not `phase`. COLLECTIONS ARE NOT IN CreatorLaunchVM, so the
  // NFTs tab has no real rows to list until the loader reads Collection rows.
  const real: ManagedLaunch[] =
    scope === "presale"
      ? launches
          .filter((l) => l.kind === "PUMP_MAX")
          .map((l) => ({ mint: l.mint, name: l.name, symbol: l.ticker, kind: "presale" as const }))
      : [];
  const sample = demo && real.length === 0 ? DEMO_WHITELISTS.filter((l) => l.kind === scope) : [];
  const rows = real.length > 0 ? real : sample;
  // ⚠️ EDITS ONLY ON THE SAMPLE. Nothing here persists (no whitelist table for
  // these kinds yet), so on a REAL pre-sale an add / reorder / remove looked
  // like it worked and vanished on reload. Real rows are read-only until a
  // whitelist store exists; the labelled demo sample keeps the interaction.
  const editable = sample.length > 0;

  const [openMint, setOpenMint] = useState<string | null>(null);
  const [curated, setCurated] = useState<Record<string, string[]>>({});
  const [adding, setAdding] = useState(false);
  const open = rows.find((l) => l.mint === openMint) ?? null;
  const list = openMint ? (curated[openMint] ?? []) : [];

  const addUser = (username: string) => {
    if (!openMint || list.includes(username)) return;
    setCurated({ ...curated, [openMint]: [...list, username] });
  };
  const remove = (h: string) => {
    if (!openMint) return;
    setCurated({ ...curated, [openMint]: list.filter((x) => x !== h) });
  };
  /** Reorder by one place. Order is the creator's priority. */
  const move = (h: string, dir: -1 | 1) => {
    if (!openMint) return;
    const i = list.indexOf(h);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setCurated({ ...curated, [openMint]: next });
  };

  const footer = (
    <p className="mt-3 border-t border-[#232723] pt-2.5 text-[11.5px] leading-snug text-ink-500">
      {editable
        ? "Sample lists — edits here are not saved. "
        : "Curated picks can\u2019t be added yet \u2014 "}
      there&rsquo;s no whitelist to write to for{" "}
      {scope === "presale" ? "pre-sales" : "NFT collections"} so far. The grind side is unaffected: holders tag
      your hashtag on X and the leaderboard is pulled every 24 hours.
    </p>
  );

  if (rows.length === 0) {
    return (
      <div>
        <p className="text-[13px] text-ink-400">
          {scope === "presale"
            ? "No pre-sales with a grind whitelist yet."
            : "Your NFT collections aren't read into the dashboard yet, so there's nothing to list here."}
        </p>
        {footer}
      </div>
    );
  }

  return (
    <div>
      {sample.length > 0 ? (
        <div className="mb-2">
          <PreviewChip />
        </div>
      ) : null}
      {!open ? (
        <div className="space-y-1">
          {rows.map((l) => (
            <button
              key={l.mint}
              type="button"
              onClick={() => setOpenMint(l.mint)}
              className={cn(ROW_HOVER, "flex w-full items-center gap-3 px-2 py-2 text-left")}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-bold text-white">{l.name}</span>
                <span className="block truncate text-[11.5px] text-ink-400">
                  ${l.symbol} · {l.kind === "collection" ? "Collection" : "Pre-sale"}
                </span>
              </span>
              <span className="shrink-0 text-right text-[12px] tabular-nums text-ink-400">
                {(curated[l.mint] ?? []).length} curated
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div>
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <div className="text-[13.5px] font-bold text-white">{open.name}</div>
              <div className="text-[11.5px] text-ink-400">
                Curated picks are absolute — they take spots before the leaderboard does. Order is priority.
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpenMint(null);
                setAdding(false);
              }}
              className="shrink-0 text-sm font-semibold text-ink-400 transition-colors hover:text-white"
            >
              ← All
            </button>
          </div>
          <div className="mb-3">
            {!editable ? (
              <button
                type="button"
                disabled
                title="Curated lists can't be saved yet"
                className="inline-flex h-9 cursor-not-allowed items-center gap-1.5 rounded-xl border border-[#2b302b] bg-[#1e221e] px-3 text-[12.5px] font-bold text-white opacity-50"
              >
                <UserPlus size={14} /> Add accounts · not available yet
              </button>
            ) : adding ? (
              <AccountPicker
                isAdded={(u) => list.includes(u.username)}
                onPick={(u) => addUser(u.username)}
                onDone={() => setAdding(false)}
              />
            ) : (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2b302b] bg-[#1e221e] px-3 text-[12.5px] font-bold text-white transition-colors hover:border-[#3a413a]"
              >
                <UserPlus size={14} /> Add accounts
              </button>
            )}
          </div>
          {list.length === 0 ? (
            <p className="text-[12.5px] text-ink-400">No curated picks. Every spot fills from the leaderboard.</p>
          ) : (
            <div className="space-y-1">
              {list.map((h, i) => (
                <div key={h} className={cn(ROW_HOVER, "flex items-center gap-2 px-2 py-1.5")}>
                  <span className="w-5 shrink-0 text-[11.5px] tabular-nums text-ink-500">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">@{h}</span>
                  <button
                    type="button"
                    onClick={() => move(h, -1)}
                    disabled={i === 0}
                    aria-label={`Move @${h} up`}
                    className="shrink-0 px-1 text-ink-400 transition-colors hover:text-white disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(h, 1)}
                    disabled={i === list.length - 1}
                    aria-label={`Move @${h} down`}
                    className="shrink-0 px-1 text-ink-400 transition-colors hover:text-white disabled:opacity-30"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(h)}
                    aria-label={`Remove @${h}`}
                    className="shrink-0 px-1 text-ink-400 transition-colors hover:text-rose-300"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {footer}
    </div>
  );
}
