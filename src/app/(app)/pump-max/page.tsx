// Pump.Max — Sigma's bonding-curve token launcher.
//
// Two tabs at the top:
//   • Max Feed — TikTok-style vertical feed of live launches (default)
//   • Create   — the launch form (CreateForm.tsx)
//
// The Max Feed tab hides the hero header so the snap-scroll surface
// gets the full available viewport. Create keeps the hero visible.

import Link from "next/link";
import { Flame, Rocket } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { DEMO_MODE } from "@/lib/demoMode";
import { FAKE_PUMP_MAX } from "@/lib/fake-pump-max";
import {
  PUMP_MAX,
  launchCardToPumpMaxEntry,
  type PumpMaxFeedEntry,
} from "@/lib/pump-max";
import { CreateForm } from "./CreateForm";
import { MaxFeed } from "./MaxFeed";
import { PumpMaxDisclaimer } from "./PumpMaxDisclaimer";

export const metadata = {
  title: "Pump.Max — Launch a token · Sigma",
};

export const dynamic = "force-dynamic";

type Tab = "feed" | "create";
const VALID_TABS: Tab[] = ["feed", "create"];

export default async function PumpMaxPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const sp = await searchParams;
  // Max Feed is the default — landing on /pump-max drops you straight
  // into the swipeable feed of live launches.
  const raw = (sp?.tab ?? "feed").toLowerCase() as Tab;
  const tab: Tab = VALID_TABS.includes(raw) ? raw : "feed";
  const isFeed = tab === "feed";

  // Feed tab — full-bleed, no hero, no tab strip. The MaxFeed
  // component manages its own viewport take-over (mobile: fixed
  // full-bleed; desktop: phone-shaped column). A floating "+ Create"
  // FAB inside the feed handles entry into the Create flow.
  if (isFeed) {
    // Real PUMP_MAX launches — same query the /launchpad presale tab
    // runs (PENDING surfaces the creator's own row optimistically
    // while the indexer confirms), serialized through the shared
    // card serializer and adapted into the Pump.Max card shape.
    // Query failures degrade to an empty feed, never a throw.
    let entries: PumpMaxFeedEntry[] = [];
    try {
      const rows = await prisma.tokenLaunch.findMany({
        where: {
          kind: "PUMP_MAX",
          status: { in: ["PENDING", "LIVE"] },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      entries = rows.map(serializeForCard).map(launchCardToPumpMaxEntry);
    } catch (e) {
      console.warn(
        "[/pump-max] query failed:",
        e instanceof Error ? e.message : e
      );
    }
    // Demo seeding — fixtures append AFTER real rows (same pattern as
    // FeedTabs) and disappear entirely when the kill switch is off.
    if (DEMO_MODE) {
      entries = [...entries, ...FAKE_PUMP_MAX];
    }
    return (
      <>
        <PumpMaxDisclaimer />
        <MaxFeed launches={entries} />
      </>
    );
  }

  // Create tab — keeps the full hero + tab chrome since this is a
  // form surface, not a media surface. Tab strip lets the user jump
  // back to the feed without using the back button.
  return (
    <div className="space-y-6">
      <PumpMaxDisclaimer />

      <header>
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center"
            aria-hidden
          >
            {/* Rocket — matches the green Rocket FAB on each
                feed card so the "create / launch" affordance is
                visually consistent across the Pump.Max surfaces. */}
            <Rocket size={18} strokeWidth={2.5} className="text-white" />
          </span>
          <span
            className="text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-full border border-green-400 text-green-400"
            style={{
              textShadow: "0 0 6px rgba(74, 222, 128, 0.85)",
              boxShadow: "0 0 6px rgba(74, 222, 128, 0.45)",
            }}
          >
            Beta
          </span>
        </div>
        <h1 className="text-2xl lg:text-3xl font-extrabold tracking-tight">
          Pump.Max
        </h1>
        <p className="text-sm text-ink-300 mt-2 max-w-prose">
          Launch a fair-curve token in two minutes. {PUMP_MAX.MAX_RAISE_SOL}{" "}
          SOL hard cap, {PUMP_MAX.MAX_BUY_PER_USER_SOL} SOL max per wallet,
          and a{" "}
          <span className="text-white font-semibold">
            {PUMP_MAX.HAIRCUT_CAP_PCT}% "Never Down More"
          </span>{" "}
          drawdown floor for every buyer.
        </p>
      </header>

      <nav
        className="grid grid-cols-2 border-b border-ink-600"
        aria-label="Pump.Max sections"
      >
        <TabLink
          label="Max Feed"
          icon={<Rocket size={14} />}
          target="feed"
          active={false}
        />
        <TabLink label="Create" icon={<Flame size={14} />} target="create" active />
      </nav>

      <CreateForm />
    </div>
  );
}

function TabLink({
  label,
  icon,
  target,
  active,
}: {
  label: string;
  icon: React.ReactNode;
  target: Tab;
  active: boolean;
}) {
  return (
    <Link
      href={`/pump-max?tab=${target}`}
      className={
        "flex items-center justify-center gap-1.5 py-3 text-sm transition border-b-2 -mb-px " +
        (active
          ? "border-white text-white font-bold"
          : "border-transparent text-ink-300 hover:text-white")
      }
    >
      {icon}
      {label}
    </Link>
  );
}
