"use client";

// Renders the REAL semi-expanded views inside a verbatim replica of
// AppShell's dock-shell in override mode, wrapped in the same
// `DockTakeoverFrame bare` recipe useOpenTokenSemi uses — the dock's own
// mount, not a lookalike. Three variants (founder 2026-08-22), one toggle:
//   Token       — DockTokenSemiView → DockTokenSemiRedesign (🔒 locked)
//   Prediction  — DockMarketSemiRedesign (the same shared blocks)
//   Pre-sale    — DockTokenSemiView with presale (the same component
//                 in its pre-sale mode)
//
// ⚠️ Judge FINAL behavior in the real dock: preview routes have disagreed
// with the dock before (the /liveroom-v2-preview parallax lesson).

import { useMemo, useState } from "react";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { DockMarketSemiRedesign } from "@/components/dock/DockMarketSemiRedesign";
import { TV2_DEMO_ADS } from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { DockTakeoverFrame } from "@/components/dock/useDockOrModal";
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { fakeLaunchToTv2Token } from "@/components/launchpad/fakeLaunchToTv2Token";
import { demoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
import { DEMO_MODE } from "@/lib/demoMode";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import {
  LiveRoomProvider,
  LiveRoomHost,
} from "@/components/liveroom/LiveRoomController";
import { cn } from "@/lib/utils";

// Fixture rows ship without banner art, but the redesign's headline feature
// IS the profile-style banner — so the preview stamps a deterministic banner
// per ticker. PREVIEW-ONLY: nothing upstream reads these copies.
const previewBanner = (seed: string) =>
  `https://picsum.photos/seed/${seed}-banner/960/320`;

type Kind = "token" | "prediction" | "presale";
const KINDS: { key: Kind; label: string }[] = [
  { key: "token", label: "Token" },
  { key: "prediction", label: "Prediction" },
  { key: "presale", label: "Pre-sale" },
];

export function DockSemiPreviewClient() {
  const [kind, setKind] = useState<Kind>("token");

  const tokenCandidates = useMemo(() => {
    const live = FAKE_SIGMA_LAUNCHES.filter((l) => l.phase !== "presale").slice(
      0,
      4
    );
    // ATH showcase (founder 2026-08-20: "show me the flip") — the first row
    // presented AS GRADUATED, so the bonding bar wears its gold all-time-high
    // face and the rest of the modal renders the graduated state.
    const grad = live[0]
      ? [{ ...live[0], isLive: false, phase: "graduated" as const }]
      : [];
    return [...live, ...grad];
  }, []);
  const presaleCandidates = useMemo(
    () => FAKE_SIGMA_LAUNCHES.filter((l) => l.phase === "presale"),
    []
  );
  // The /open route's own DEMO_MODE cohort — FIVE picked to cover the chat
  // branching (founder 2026-08-23): @kirawave founds Night Shift (plain
  // join wall), @ariascout founds the subscriber-GATED Scout's Circle,
  // @junodelta founds Galley Club, @leofounder + @tobimakes are fratless →
  // the plain comment section.
  const marketCandidates = useMemo(() => {
    // Preview route: the build flag stands in for the viewer's demo switch.
    const all = demoPredictionMarkets(DEMO_MODE);
    const want = [
      "solana-etf-approved",
      "fed-cuts-september",
      "eth-flips-2t",
      "memecoin-supercycle",
      "wif-new-ath",
    ];
    const picked = want
      .map((slug) => all.find((m) => m.slug === slug))
      .filter((m): m is NonNullable<typeof m> => m != null);
    return picked.length >= 3 ? picked : all.slice(0, 5);
  }, []);

  const [tokenIdx, setTokenIdx] = useState(0);
  const [presaleIdx, setPresaleIdx] = useState(0);
  const [marketIdx, setMarketIdx] = useState(0);

  const launch =
    kind === "presale"
      ? presaleCandidates[presaleIdx] ?? presaleCandidates[0]
      : tokenCandidates[tokenIdx] ?? tokenCandidates[0];
  const token = useMemo(() => {
    if (!launch) return null;
    const withBanner: FakeSigmaLaunch = {
      ...launch,
      bannerUrl: launch.bannerUrl ?? previewBanner(launch.ticker.toLowerCase()),
      bannerMediaType: launch.bannerMediaType ?? "image",
    };
    return fakeLaunchToTv2Token(withBanner);
  }, [launch]);
  const market = marketCandidates[marketIdx] ?? marketCandidates[0] ?? null;

  const pickerClass = (active: boolean) =>
    cn(
      "rounded-lg border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition",
      active
        ? "border-green-400/60 bg-green-500/10 text-green-300"
        : "border-ink-700 bg-ink-800 text-ink-300 hover:text-white"
    );

  return (
    // LiveRoomProvider + Host: the LIVE pill's openRoom needs the app's
    // room controller. No dock slot registers in this sandbox, so the
    // controller's own fallback presents the room as the MODAL surface —
    // fine for judging the pill; judge the true dock flip in the real app.
    <LiveRoomProvider>
      <main
        className="min-h-screen w-full flex flex-col items-center justify-center gap-3 py-8 px-4"
        style={{ background: "#0b0b0b" }}
      >
        {/* Variant toggle — Token | Prediction | Pre-sale. */}
        <div
          className="flex items-center gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1"
          data-testid="dock-semi-kind-toggle"
        >
          {KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              onClick={() => setKind(k.key)}
              aria-pressed={kind === k.key}
              data-testid={`dock-semi-kind-${k.key}`}
              className={cn(
                "h-8 rounded-lg px-4 text-[12px] font-extrabold uppercase tracking-wide transition",
                kind === k.key
                  ? "bg-green-500 text-black"
                  : "text-ink-300 hover:bg-white/[0.05] hover:text-white"
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
        {/* Subject picker — iterate the header against different art/name widths. */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {kind === "token" &&
            tokenCandidates.map((l, i) => (
              <button
                key={`${l.mint}-${l.phase}`}
                type="button"
                onClick={() => setTokenIdx(i)}
                className={pickerClass(i === tokenIdx)}
              >
                ${l.ticker}
                {l.phase === "graduated" ? " · ATH" : ""}
              </button>
            ))}
          {kind === "presale" &&
            presaleCandidates.map((l, i) => (
              <button
                key={l.mint}
                type="button"
                onClick={() => setPresaleIdx(i)}
                className={pickerClass(i === presaleIdx)}
              >
                ${l.ticker}
                {l.isLive ? " · LIVE" : ""}
              </button>
            ))}
          {kind === "prediction" &&
            marketCandidates.map((m, i) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMarketIdx(i)}
                className={pickerClass(i === marketIdx)}
                title={m.question}
              >
                {m.displayNumber ?? m.category}
              </button>
            ))}
        </div>
        {/* Verbatim dock-shell replica (AppShell dock column, override mode). */}
        <div
          data-testid="dock-shell"
          className="h-[min(910px,calc(100vh-92px))] w-[520px] rounded-[16px] border border-ink-700 bg-ink-900/80 shadow-[0_28px_70px_-30px_rgba(0,0,0,0.9)] backdrop-blur-sm px-3 py-0 overflow-hidden"
        >
          <div data-testid="dock-semi-view" className="h-full min-h-0">
            <DiamondRewardsProvider>
              {kind === "prediction" && market ? (
                <DockTakeoverFrame
                  key={`market-${market.id}`}
                  label="Thesis market"
                  bare
                  seamless
                  onClose={() => {}}
                >
                  <DockMarketSemiRedesign
                    market={market}
                    // The banner is an AD SLOT — the trade view's own demo
                    // creatives (TV2_DEMO_ADS), exactly what Tv2AdPanel rotates.
                    ads={TV2_DEMO_ADS}
                    onExpand={() => {}}
                    onClose={() => {}}
                  />
                </DockTakeoverFrame>
              ) : token && launch ? (
                <DockTakeoverFrame
                  key={`${kind}-${launch.mint}-${launch.phase}`}
                  label={kind === "presale" ? "Pre-sale" : "Creator token"}
                  bare
                  seamless
                  onClose={() => {}}
                >
                  <DockTokenSemiView
                    token={token}
                    presale={kind === "presale"}
                    onExpand={() => {}}
                    onClose={() => {}}
                  />
                </DockTakeoverFrame>
              ) : null}
            </DiamondRewardsProvider>
          </div>
        </div>
        <LiveRoomHost currentUser={null} />
      </main>
    </LiveRoomProvider>
  );
}
