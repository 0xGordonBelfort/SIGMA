"use client";

// Client shell for /trenches-preview — mounts the REAL TerminalBoard
// (tab="multidex", i.e. the Trenches tab) with a deterministic 14-token
// mock dataset injected via the board's columnsOverride seam. The rows
// are the REAL TerminalTokenRow, untouched — this page exists to inspect
// the CURRENT quick-trade card design with fully legible data.
//
// The dataset covers the states the card renders: fresh launches
// (minutes old), mid-curve risers, graduated majors, mixed up/down 24h
// moves, LIVE video + voice broadcasts, real-image AND emoji art, varied
// mcap/volume/holders. All derived metrics (5m vol, insiders, top-10
// split, dev wallet, features, sparkline) come from the board's own
// terminalEntryFromLaunch() so every field the card consumes is
// populated exactly the way the real data layer populates it.
//
// Auth-needing actions surface as toasts here (open → TokenTradingView
// push, Fast Buy → quick-buy); the row's internal affordances (hover
// popovers, hearts via the DiamondRewards bus, menus) run for real.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Zap } from "lucide-react";
import { TerminalBoard } from "@/components/launchpad/TerminalBoard";
import {
  terminalEntryFromLaunch,
  type TerminalBucket,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Real, public token graphics already used by dev-DB rows — two cards
// carry images so the art box is reviewed in both modes (img + emoji).
const IMG_A =
  "https://sigmastudios.s3.us-east-2.amazonaws.com/avatars/cmotgil5s01umsxd10c6y2w4x/1778035803309.jpeg";
const IMG_B =
  "https://sigmastudios.s3.us-east-2.amazonaws.com/avatars/cmohmfwo80000k25wvsqidt2i/1777368497730.jpeg";

interface MockSpec {
  mint: string; // base58-looking, ends in "sigma" like production mints
  ticker: string;
  name: string;
  emoji: string;
  creator: string;
  bucket: TerminalBucket;
  mc: number;
  chg: number;
  volMult: number; // 24h volume as a fraction of mcap
  holders: number;
  ageMs: number;
  imageUrl?: string;
  isLive?: boolean;
  liveMode?: "video" | "audio";
}

const SPECS: MockSpec[] = [
  // ── NEW — minutes old, small caps, violent moves ──────────────────
  { mint: "9tYeUvHkQm4RfXw2AJcLbN8sDpGz5uEiK3oWsigma", ticker: "YEET",   name: "Yeet Protocol",   emoji: "🚀", creator: "yeetlord",   bucket: "new", mc: 84_000,  chg: 312.5,  volMult: 1.4,  holders: 320,    ageMs: 4.5 * MIN },
  { mint: "4kPmT7RfW2aJcYbN8sLdHqGz5uEiK9oXA1vQsigma", ticker: "GLIZZY", name: "Glizzy World",    emoji: "🌭", creator: "glizzygang", bucket: "new", mc: 156_000, chg: 91.7,   volMult: 0.9,  holders: 610,    ageMs: 26.4 * MIN, isLive: true, liveMode: "video" },
  { mint: "7wQx3vKmT9RfB2aJcYbN4sLdHqGz8uEiK5oAsigma", ticker: "FOMO",   name: "Pure FOMO",       emoji: "🌋", creator: "fomofuel",   bucket: "new", mc: 310_000, chg: 228.4,  volMult: 1.1,  holders: 1_150,  ageMs: 73.2 * MIN },
  { mint: "2aJcYbN8sLdHqGz5uEiK4oXA1vQx9kPmT7Rsigma",  ticker: "NAP",    name: "Power Nap",       emoji: "😴", creator: "sleepycap",  bucket: "new", mc: 21_000,  chg: -42.1,  volMult: 0.6,  holders: 84,     ageMs: 11.6 * MIN },
  { mint: "8sLdHqGz5uEiK4oXA1vQx9kPmT7RfW2aJcYsigma",  ticker: "RATIO",  name: "Ratio King",      emoji: "⚖️", creator: "ratiokid",   bucket: "new", mc: 45_000,  chg: 12.9,   volMult: 0.8,  holders: 205,    ageMs: 48.8 * MIN },
  // ── RISING (mid curve) — hours old, momentum names ────────────────
  { mint: "5uEiK4oXA1vQx9kPmT7RfW2aJcYbN8sLdHqsigma",  ticker: "SNIPE",  name: "Snipe City",      emoji: "🎯", creator: "snipecity",  bucket: "mid", mc: 6_400_000, chg: 88.3,  volMult: 0.7, holders: 8_400,  ageMs: 7.2 * HOUR, imageUrl: IMG_A, isLive: true, liveMode: "video" },
  { mint: "3vQx9kPmT7RfW2aJcYbN8sLdHqGz5uEiK4osigma",  ticker: "DRIP",   name: "Drip God",        emoji: "💧", creator: "dripgod",    bucket: "mid", mc: 1_400_000, chg: 156.9, volMult: 1.2, holders: 3_900,  ageMs: 4.8 * HOUR, isLive: true, liveMode: "audio" },
  { mint: "6oXA1vQx9kPmT7RfW2aJcYbN8sLdHqGz5uEsigma",  ticker: "TURBO",  name: "Turbo Turtle",    emoji: "🐢", creator: "turboshell", bucket: "mid", mc: 9_800_000, chg: 5.2,   volMult: 0.4, holders: 12_600, ageMs: 26.1 * HOUR },
  { mint: "1vQx9kPmT7RfW2aJcYbN8sLdHqGz5uEiK4oXsigma", ticker: "VIBES",  name: "Good Vibes Only", emoji: "🌴", creator: "vibecheck",  bucket: "mid", mc: 2_100_000, chg: -12.6, volMult: 0.5, holders: 5_200,  ageMs: 13.4 * HOUR },
  { mint: "0kPmT7RfW2aJcYbN8sLdHqGz5uEiK4oXA1vQsigma", ticker: "OWL",    name: "Night Owl",       emoji: "🦉", creator: "nightowl",   bucket: "mid", mc: 3_700_000, chg: -31.4, volMult: 0.6, holders: 6_800,  ageMs: 19.7 * HOUR },
  // ── GRADUATED — days old, majors, calmer moves ────────────────────
  { mint: "eW2aJcYbN8sLdHqGz5uEiK4oXA1vQx9kPmT7sigma", ticker: "MOG",    name: "Mog Supreme",      emoji: "😹", creator: "mogsupreme", bucket: "graduated", mc: 1_200_000_000, chg: 47.1,  volMult: 0.25, holders: 214_000, ageMs: 18 * DAY, imageUrl: IMG_B, isLive: true, liveMode: "video" },
  { mint: "cYbN8sLdHqGz5uEiK4oXA1vQx9kPmT7RfW2asigma", ticker: "PEPE2",  name: "Pepe Reborn",      emoji: "🐸", creator: "pepereborn", bucket: "graduated", mc: 340_000_000,   chg: 12.4,  volMult: 0.18, holders: 96_000,  ageMs: 9 * DAY },
  { mint: "bN8sLdHqGz5uEiK4oXA1vQx9kPmT7RfW2aJcsigma", ticker: "DOGE2",  name: "Doge Millennium",  emoji: "🐕", creator: "dogemill",   bucket: "graduated", mc: 87_000_000,    chg: -6.8,  volMult: 0.12, holders: 41_000,  ageMs: 13 * DAY },
  { mint: "dHqGz5uEiK4oXA1vQx9kPmT7RfW2aJcYbN8ssigma", ticker: "LUNA9",  name: "Luna Nine",        emoji: "🌙", creator: "lunanine",   bucket: "graduated", mc: 41_000_000,    chg: -18.2, volMult: 0.09, holders: 28_500,  ageMs: 20 * DAY },
];

function specToLaunch(s: MockSpec, now: number): FakeSigmaLaunch {
  return {
    mint: s.mint,
    ticker: s.ticker,
    name: s.name,
    emoji: s.emoji,
    imageUrl: s.imageUrl ?? null,
    tagline: `${s.name} — deterministic review token.`,
    creator: s.creator,
    kind: "fair",
    phase: s.bucket === "graduated" ? "graduated" : "live",
    priceUsd: Math.max(0.000004, s.mc / 1_000_000_000),
    change24h: s.chg,
    marketCapUsd: s.mc,
    volumeUsd24h: Math.round(s.mc * s.volMult),
    holders: s.holders,
    raisedSol: null,
    graduationSol: 116,
    chartSeries: [],
    launchedAt: new Date(now - s.ageMs).toISOString(),
    socials: { twitter: `https://twitter.com/${s.creator}` },
    isLive: s.isLive,
    liveMode: s.liveMode,
  };
}

export function TrenchesPreviewClient() {
  // One timestamp per mount so ages are stable within a render pass.
  const [now] = useState(() => Date.now());

  const columns = useMemo(() => {
    const cols: Record<TerminalBucket, TerminalEntry[]> = {
      new: [],
      mid: [],
      graduated: [],
    };
    for (const s of SPECS) {
      cols[s.bucket].push(
        // The board's own derivation layer — fills every metric the card
        // consumes (5m vol, trades, insiders, top-10 split, dev wallet,
        // features, sparkline) deterministically from the mint.
        terminalEntryFromLaunch(specToLaunch(s, now), s.bucket)
      );
    }
    return cols;
  }, [now]);

  // House bottom-center toast (auth-needing actions land here).
  const [toast, setToast] = useState<ReactNode | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );
  const showToast = (node: ReactNode) => {
    setToast(node);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  };

  return (
    <DiamondRewardsProvider>
      <div className="flex h-screen min-h-0 flex-col bg-ink-900 px-4 pb-4">
        <header className="flex flex-wrap items-end justify-between gap-3 py-4">
          <div>
            <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
              <span
                className="text-green-400"
                style={{ textShadow: "0 0 10px rgba(74,222,128,0.55)" }}
              >
                Σ
              </span>
              SIGMA TERMINAL · TRENCHES — CURRENT DESIGN
            </div>
            <p className="mt-1.5 text-[12.5px] text-ink-400">
              The REAL quick-trade board (TerminalBoard → TerminalTokenRow),
              unmodified, over a deterministic 14-token review dataset.
              Open/Fast-Buy toast here; hovers, hearts and menus are live.
            </p>
          </div>
        </header>

        <div className="min-h-0 flex-1">
          <TerminalBoard
            tab="multidex"
            searchQuery=""
            columnsOverride={columns}
            onOpen={(entry) =>
              showToast(
                <span>
                  <span className="text-green-300">→</span> Opens{" "}
                  <b>${entry.launch.ticker}</b> in the expanded TokenTradingView
                  (auth-gated — /launchpad?token=…)
                </span>
              )
            }
            onFastBuy={(entry, solAmount) =>
              showToast(
                <span className="inline-flex items-center gap-1.5">
                  <Zap size={13} className="text-green-300" />
                  Fast Buy — <b>{solAmount} SOL</b> of{" "}
                  <b>${entry.launch.ticker}</b> (stubbed in this preview)
                </span>
              )
            }
          />
        </div>

        {mounted &&
          toast != null &&
          createPortal(
            <div
              className="pointer-events-none fixed inset-x-0 bottom-6 z-[600] flex justify-center px-4"
              role="status"
            >
              <div className="animate-sigma-fade-in flex max-w-[88vw] items-center gap-2 rounded-xl border border-ink-600 bg-ink-800 px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-2xl">
                {toast}
              </div>
            </div>,
            document.body
          )}
      </div>
    </DiamondRewardsProvider>
  );
}
