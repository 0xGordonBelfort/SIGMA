"use client";

// /create-preview — every create surface in the app, as one tabbable set.
//
// A no-auth design/QA sandbox in the established *-preview convention. Each
// tab opens the REAL component with the REAL logic behind it (same modal, same
// API calls, same validation) — nothing here is a mock of a create flow.
//
// HONESTY RULES FOR THIS PAGE, because a QA harness that overstates what it is
// showing is worse than no harness:
//   • A tab that mounts the real component says MOUNTED.
//   • A tab whose surface cannot be mounted standalone (it needs the app shell,
//     a wallet, or a subject to act on) says so and deep-links to the real
//     surface instead of faking one.
//   • /audit is NOT a create surface. It is a read-only findings viewer and is
//     labelled that way rather than being padded into the set.

import { useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";

import { CreateConsole } from "@/components/create/CreateConsole";
import { CreateCollectionModal } from "@/components/collections/CreateCollectionModal";
import { CreateAuctionModal } from "@/components/auctions/CreateAuctionModal";
import { PostBountyModal } from "@/components/bagwork/PostBountyModal";
import { DiamondListModal } from "@/components/diamonds/DiamondListModal";
import { CreatePredictionComposer } from "@/components/prediction-markets/CreatePredictionComposer";
import { LaunchCreateInline } from "@/components/launchpad/LaunchCreateInline";

type Mode = "mounted" | "link";

type Surface = {
  key: string;
  label: string;
  blurb: string;
  mode: Mode;
  /** For `link` surfaces: where the real thing lives, and why it isn't mounted. */
  href?: string;
  why?: string;
  group: "Asked for" | "Marketplace" | "Also found";
};

const SURFACES: Surface[] = [
  { key: "console", label: "Create Console (merged)", group: "Asked for", mode: "mounted",
    blurb: "NEW, and now the ONLY entry the left nav's Create Token opens: Coins / NFTs / Hybrids (404) as one center-page console, chain-gated. The two rows below are the surfaces it replaced — kept here because they are still reachable at /launchpad?create=coin and /diamonds?create=collection." },
  { key: "token", label: "Create Token", group: "Asked for", mode: "mounted",
    blurb: "Launchpad bonding-curve composer (FAIR_LAUNCH). Full form; submit needs a connected Sigma wallet. SUPERSEDED as the nav entry by the console above." },
  { key: "presale", label: "Create Presale", group: "Asked for", mode: "mounted",
    blurb: "The same composer in PUMP_MAX mode — presale is a kind, not a separate surface." },
  { key: "prediction", label: "Create Thesis Market", group: "Asked for", mode: "mounted",
    blurb: "On-chain parimutuel escrow composer. This is the path a real user's create reaches." },
  { key: "collection", label: "Create NFT Collection", group: "Asked for", mode: "mounted",
    blurb: "NEW. Writes a real Collection row via POST /api/collections. On-chain leg is flag-gated and off." },
  { key: "bounty", label: "Create Bounty", group: "Asked for", mode: "mounted",
    blurb: "Bag Work three-step wizard. Step 3 escrows on-chain and needs a wallet." },
  { key: "audit", label: "Create Audit", group: "Asked for", mode: "link", href: "/audit",
    blurb: "NOT a create surface — a read-only findings viewer, dev-only, no write path anywhere.",
    why: "There is nothing to create. Listed here only because it was on the brief." },

  { key: "listing", label: "Create Listing", group: "Marketplace", mode: "mounted",
    blurb: "Diamond collectible listing. Reached from the marketplace + menu." },
  { key: "auction", label: "Create Auction", group: "Marketplace", mode: "mounted",
    blurb: "Timed bidding board. Reached from the marketplace + menu." },

  { key: "post", label: "Create Post", group: "Also found", mode: "link", href: "/feed",
    blurb: "Global composer. Accrues +3 points — one of only three creates that accrue anything.",
    why: "Mounts through the app-shell quote/compose context, which does not exist outside the shell." },
  { key: "clip", label: "Create Clip", group: "Also found", mode: "link", href: "/clip-studio-preview",
    blurb: "Clip Studio editor. Has its own preview route.",
    why: "Needs a source video and the studio's own route." },
  { key: "callout", label: "Create Callout", group: "Also found", mode: "link", href: "/launchpad?create=callout",
    blurb: "A price call on a token. Money-adjacent: mints 100 points at create.",
    why: "Needs a subject token picked on the Terminal board — there is no subject-less composer." },
  { key: "frat", label: "Create Frat", group: "Also found", mode: "link", href: "/launchpad?tab=creator&section=frats",
    blurb: "Team registration + payout gate.", why: "Lives in the docking station panel on the DEX's Creators tab (the communities hub)." },
  { key: "org", label: "Create Org", group: "Also found", mode: "link", href: "/orgs/new",
    blurb: "Paid. Creates PENDING_PAYMENT, then a Stripe or USDC checkout.", why: "Its own route." },
  { key: "stream", label: "Create Stream", group: "Also found", mode: "link", href: "/streams/new",
    blurb: "Live room. Creates a DB row plus a LiveKit room.", why: "Its own route." },
  { key: "alert", label: "Create Alert", group: "Also found", mode: "link", href: "/launchpad",
    blurb: "Price / market-cap / 24h-change threshold.", why: "Opens from the bell in the Terminal top bar." },
  { key: "boost", label: "Purchase DEX Boost", group: "Also found", mode: "link", href: "/launchpad",
    blurb: "Spends real lamports. Was fail-open when the USD rate was down.", why: "Opens from a token row on the DEX board." },
  { key: "superchat", label: "Send Super Chat", group: "Also found", mode: "link", href: "/streams",
    blurb: "The cleanest money surface in the app — USD end to end.", why: "Needs a live stream to send into." },
  { key: "withdraw", label: "Create Withdrawal", group: "Also found", mode: "link", href: "/portfolio",
    blurb: "The only genuinely multi-chain, genuinely mainnet create.", why: "Opens from the wallet panel." },
];

const GROUPS = ["Asked for", "Marketplace", "Also found"] as const;

export function CreateSurfacesPreview() {
  const [active, setActive] = useState<string>("collection");
  const [open, setOpen] = useState<string | null>(null);
  const current = SURFACES.find((s) => s.key === active)!;

  return (
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 text-white">
        <header className="border-b border-ink-700 px-6 py-5">
          <h1 className="text-[19px] font-bold tracking-tight">Create surfaces</h1>
          <p className="mt-1 text-[13px] text-ink-400">
            Every create flow in the app, each opening the real component with real
            logic behind it. Dev-only, no auth.
          </p>
        </header>

        <div className="flex flex-col gap-6 px-6 py-6 lg:flex-row">
          <nav className="flex shrink-0 flex-col gap-5 lg:w-[280px]">
            {GROUPS.map((g) => (
              <div key={g}>
                <h2 className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.11em] text-ink-500">
                  {g}
                </h2>
                <div className="flex flex-col gap-1">
                  {SURFACES.filter((s) => s.group === g).map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => { setActive(s.key); setOpen(null); }}
                      className={cn(
                        "flex items-center gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold transition-colors",
                        active === s.key
                          ? "bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/40"
                          : "text-ink-300 hover:bg-white/[0.06] hover:text-white"
                      )}
                    >
                      <span className="flex-1">{s.label}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide",
                          s.mode === "mounted"
                            ? "bg-green-400/15 text-green-300"
                            : "bg-white/[0.07] text-ink-400"
                        )}
                      >
                        {s.mode === "mounted" ? "Mounted" : "Link"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </nav>

          <section className="min-w-0 flex-1 rounded-2xl border border-ink-700 bg-ink-800 p-6">
            <h2 className="text-[17px] font-bold tracking-tight">{current.label}</h2>
            <p className="mt-1.5 max-w-[62ch] text-[13.5px] leading-relaxed text-ink-300">
              {current.blurb}
            </p>
            {current.why && (
              <p className="mt-2 max-w-[62ch] text-[12.5px] leading-relaxed text-ink-500">
                Not mounted here: {current.why}
              </p>
            )}

            <div className="mt-5 flex flex-wrap gap-2">
              {current.mode === "mounted" ? (
                <button
                  type="button"
                  onClick={() => setOpen(current.key)}
                  className="inline-flex h-10 items-center rounded-xl bg-green-500 px-4 text-[13px] font-extrabold text-black transition hover:bg-green-400"
                >
                  Open {current.label}
                </button>
              ) : (
                <Link
                  href={current.href ?? "/"}
                  className="inline-flex h-10 items-center rounded-xl border border-ink-600 px-4 text-[13px] font-bold text-ink-200 transition hover:text-white"
                >
                  Go to the real surface →
                </Link>
              )}
            </div>

            {/* ── mounted surfaces ── */}
            {open === "console" && (
              <div className="fixed inset-0 z-[200] overflow-y-auto bg-[#0e100e] p-6">
                <button
                  type="button"
                  onClick={() => setOpen(null)}
                  className="mb-4 inline-flex h-9 items-center rounded-xl border border-ink-600 px-3 text-[12.5px] font-bold text-ink-300 hover:text-white"
                >
                  ← Close
                </button>
                {/* `embedded` only suppresses the page ground — this harness
                    paints its own above. The console keeps its own column. */}
                <CreateConsole embedded />
              </div>
            )}
            {open === "collection" && (
              <CreateCollectionModal onClose={() => setOpen(null)} />
            )}
            {open === "auction" && (
              <CreateAuctionModal canLoot viewerId={null} onClose={() => setOpen(null)} onCreated={() => {}} />
            )}
            {open === "bounty" && (
              <PostBountyModal onClose={() => setOpen(null)} onCreated={() => {}} />
            )}
            {open === "listing" && (
              <DiamondListModal open onClose={() => setOpen(null)} />
            )}
            {open === "prediction" && (
              <CreatePredictionComposer open onClose={() => setOpen(null)} />
            )}
            {(open === "token" || open === "presale") && (
              <div className="fixed inset-0 z-[200] overflow-y-auto bg-ink-900 p-6">
                <button
                  type="button"
                  onClick={() => setOpen(null)}
                  className="mb-4 inline-flex h-9 items-center rounded-xl border border-ink-600 px-3 text-[12.5px] font-bold text-ink-300 hover:text-white"
                >
                  ← Close
                </button>
                <LaunchCreateInline
                  kind={open === "presale" ? "PUMP_MAX" : "FAIR_LAUNCH"}
                  onClose={() => setOpen(null)}
                  onSubmit={() => {}}
                />
              </div>
            )}
          </section>
        </div>
      </div>
    </DiamondRewardsProvider>
  );
}
