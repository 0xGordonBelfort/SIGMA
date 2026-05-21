"use client";

// ElectionMapPanel — clean, premium interactive world map for the
// Geopolitics tab. Visual goal: minimal, expensive, Polymarket-
// caliber — deep-dark canvas, calm Sigma-green active countries,
// and zero decorative chrome (no particles, scanlines, or grid
// overlay).
//
// Wired surfaces in the parent layout:
//   - `onSelect(code, name)` fires whenever the user picks a
//     country (via map click or "Jump to country" dropdown). The
//     parent uses this to populate the cue-card grid BELOW the map
//     with that country's markets.
//   - `onMarketPick(market, code, name)` fires when the user
//     clicks a market card inside the right-edge slide-out panel.
//     The parent uses this to pin that market to the right rail
//     (chart + trade + chat + engagement row).
//
// Data flow:
//   - `marketsByCountry` (optional) — ISO-3166 numeric → list of
//     markets shown in the slide-out panel + the parent's grid.
//     Defaults to DEMO_MARKETS_BY_COUNTRY (exported below so the
//     parent layout can drive the cue-card grid from the same
//     source until the real `countryIso` column lands).
//   - `countryMarkets` (optional) — ISO-3166 numeric → summary
//     stats used to paint the map and drive the active counter.

import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Globe,
  Heart,
  Home,
  Minus,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  ComposableMap,
  Geographies,
  Geography,
  Sphere,
  ZoomableGroup,
} from "react-simple-maps";
import { cn } from "@/lib/utils";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";

/* ── Public types ────────────────────────────────────────────── */

export interface CountryMarketStats {
  marketCount: number;
  volumeUsdc: number;
}

export interface MapCountryMarket {
  id: string;
  slug: string;
  question: string;
  closesAt: string;
  volumeUsdc: string;
  /** Social engagement — drives the heart counter on the cue card
   *  (and the badge on the side-panel mini card). Defaults to 0
   *  when omitted so the card row stays visually consistent. */
  heartCount?: number;
  /** Diamond reward override. When null/undefined,
   *  resolveDiamondReward derives a deterministic value from the
   *  market id so the chip is never blank. */
  diamondReward?: number | null;
  outcomes: Array<{ label: string; currentPrice: string }>;
}

export interface ElectionMapPanelProps {
  countryMarkets?: Record<string, CountryMarketStats>;
  marketsByCountry?: Record<string, MapCountryMarket[]>;
  /** Controlled selection — ISO-3166 numeric code of the currently-
   *  highlighted country. The map ALWAYS reflects this prop, so
   *  the parent can drive the selection programmatically (e.g.,
   *  auto-select US on first Geopolitics-tab entry) and have the
   *  map's highlight + slide-out panel update in lockstep. */
  selectedCountryCode?: string | null;
  /** Fires when a country is picked (map click OR jump-to dropdown).
   *  Parent uses this to repopulate the cue-card grid + clear any
   *  prior pin. */
  onSelect?: (countryCode: string, countryName: string) => void;
  /** Fires when the user closes the slide-out panel. Parent clears
   *  `selectedCountryCode` to null. */
  onClearSelection?: () => void;
  /** Fires when the user clicks a market card inside the slide-out
   *  panel. Parent pins that market to the right rail. */
  onMarketPick?: (
    market: MapCountryMarket,
    countryCode: string,
    countryName: string
  ) => void;
  /** Optional id of the currently right-rail-pinned market. Used to
   *  highlight that card inside the slide-out panel so the user can
   *  see what's pinned without leaving the map context. */
  pinnedMarketId?: string | null;
  title?: string;
}

/* ── Demo data ───────────────────────────────────────────────── */

const DEMO_COUNTRY_MARKETS: Record<string, CountryMarketStats> = {
  "840": { marketCount: 12, volumeUsdc: 4_280_000 },
  "826": { marketCount: 5, volumeUsdc: 1_240_000 },
  "250": { marketCount: 4, volumeUsdc: 920_000 },
  "276": { marketCount: 4, volumeUsdc: 760_000 },
  "643": { marketCount: 6, volumeUsdc: 1_540_000 },
  "156": { marketCount: 5, volumeUsdc: 1_180_000 },
  "356": { marketCount: 4, volumeUsdc: 680_000 },
  "076": { marketCount: 4, volumeUsdc: 520_000 },
  "124": { marketCount: 3, volumeUsdc: 360_000 },
  "036": { marketCount: 3, volumeUsdc: 310_000 },
  "392": { marketCount: 3, volumeUsdc: 410_000 },
  "410": { marketCount: 3, volumeUsdc: 290_000 },
  "376": { marketCount: 4, volumeUsdc: 540_000 },
  "364": { marketCount: 3, volumeUsdc: 380_000 },
  "792": { marketCount: 3, volumeUsdc: 320_000 },
  "484": { marketCount: 3, volumeUsdc: 290_000 },
  "032": { marketCount: 3, volumeUsdc: 260_000 },
  "710": { marketCount: 2, volumeUsdc: 180_000 },
  "566": { marketCount: 2, volumeUsdc: 160_000 },
  "804": { marketCount: 4, volumeUsdc: 580_000 },
  "616": { marketCount: 3, volumeUsdc: 240_000 },
  "380": { marketCount: 3, volumeUsdc: 220_000 },
  "724": { marketCount: 2, volumeUsdc: 170_000 },
  "528": { marketCount: 2, volumeUsdc: 160_000 },
  "752": { marketCount: 2, volumeUsdc: 140_000 },
  "608": { marketCount: 2, volumeUsdc: 150_000 },
  "360": { marketCount: 2, volumeUsdc: 180_000 },
  "682": { marketCount: 2, volumeUsdc: 220_000 },
  "818": { marketCount: 2, volumeUsdc: 130_000 },
  "554": { marketCount: 1, volumeUsdc: 80_000 },
};

/** Multi-market demo set per country. Heart counts populated so the
 *  cue cards (built from these by the parent layout) and the side-
 *  panel mini cards show real engagement signal. Exported so the
 *  parent layout can also build cue cards from the same source. */
export const DEMO_MARKETS_BY_COUNTRY: Record<string, MapCountryMarket[]> = {
  "840": [
    {
      id: "demo-us-1",
      slug: "us-midterms-2026",
      question: "Balance of Power: 2026 Midterms",
      closesAt: "2026-11-03T23:59:00Z",
      volumeUsdc: "7000000",
      heartCount: 4280,
      outcomes: [
        { label: "Democrats Sweep", currentPrice: "0.47" },
        { label: "D Senate, R House", currentPrice: "0.32" },
        { label: "R Sweep", currentPrice: "0.21" },
      ],
    },
    {
      id: "demo-us-2",
      slug: "house-2026",
      question: "Which party wins the House in 2026?",
      closesAt: "2026-11-03T23:59:00Z",
      volumeUsdc: "6000000",
      heartCount: 3120,
      outcomes: [
        { label: "Democratic Party", currentPrice: "0.80" },
        { label: "Republican Party", currentPrice: "0.20" },
      ],
    },
    {
      id: "demo-us-3",
      slug: "senate-2026",
      question: "Which party wins the Senate in 2026?",
      closesAt: "2026-11-03T23:59:00Z",
      volumeUsdc: "4500000",
      heartCount: 2640,
      outcomes: [
        { label: "Republican Party", currentPrice: "0.52" },
        { label: "Democratic Party", currentPrice: "0.48" },
      ],
    },
    {
      id: "demo-us-4",
      slug: "presidential-approval-2026",
      question: "Presidential approval > 50% on Dec 31?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "2200000",
      heartCount: 1450,
      outcomes: [
        { label: "Yes", currentPrice: "0.34" },
        { label: "No", currentPrice: "0.66" },
      ],
    },
    {
      id: "demo-us-5",
      slug: "scotus-2026",
      question: "SCOTUS vacancy before 2026 elections?",
      closesAt: "2026-11-03T23:59:00Z",
      volumeUsdc: "1100000",
      heartCount: 780,
      outcomes: [
        { label: "Yes", currentPrice: "0.18" },
        { label: "No", currentPrice: "0.82" },
      ],
    },
  ],
  "826": [
    {
      id: "demo-uk-1",
      slug: "uk-next-pm",
      question: "Next UK Prime Minister?",
      closesAt: "2027-01-15T23:59:00Z",
      volumeUsdc: "2400000",
      heartCount: 1820,
      outcomes: [
        { label: "Starmer continues", currentPrice: "0.55" },
        { label: "Reform leader", currentPrice: "0.25" },
        { label: "Conservative leader", currentPrice: "0.20" },
      ],
    },
    {
      id: "demo-uk-2",
      slug: "uk-general-election-year",
      question: "Year of next UK general election?",
      closesAt: "2029-12-31T23:59:00Z",
      volumeUsdc: "1100000",
      heartCount: 540,
      outcomes: [
        { label: "2028 or earlier", currentPrice: "0.42" },
        { label: "2029", currentPrice: "0.58" },
      ],
    },
    {
      id: "demo-uk-3",
      slug: "scotland-independence-referendum",
      question: "Scotland holds independence vote by 2030?",
      closesAt: "2030-01-01T23:59:00Z",
      volumeUsdc: "640000",
      heartCount: 420,
      outcomes: [
        { label: "Yes", currentPrice: "0.22" },
        { label: "No", currentPrice: "0.78" },
      ],
    },
  ],
  "250": [
    {
      id: "demo-fr-1",
      slug: "fr-next-president",
      question: "Next French President?",
      closesAt: "2027-05-07T23:59:00Z",
      volumeUsdc: "1800000",
      heartCount: 1340,
      outcomes: [
        { label: "Marine Le Pen", currentPrice: "0.32" },
        { label: "Édouard Philippe", currentPrice: "0.22" },
        { label: "Jordan Bardella", currentPrice: "0.18" },
        { label: "Other", currentPrice: "0.28" },
      ],
    },
    {
      id: "demo-fr-2",
      slug: "fr-government-collapse",
      question: "French government collapses before 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "520000",
      heartCount: 320,
      outcomes: [
        { label: "Yes", currentPrice: "0.41" },
        { label: "No", currentPrice: "0.59" },
      ],
    },
  ],
  "276": [
    {
      id: "demo-de-1",
      slug: "de-next-chancellor",
      question: "Next German Chancellor?",
      closesAt: "2029-09-01T23:59:00Z",
      volumeUsdc: "1200000",
      heartCount: 860,
      outcomes: [
        { label: "Friedrich Merz continues", currentPrice: "0.52" },
        { label: "SPD candidate", currentPrice: "0.18" },
        { label: "AfD-supported candidate", currentPrice: "0.08" },
        { label: "Other", currentPrice: "0.22" },
      ],
    },
    {
      id: "demo-de-2",
      slug: "de-afd-share",
      question: "AfD vote share > 25% at next federal vote?",
      closesAt: "2029-09-01T23:59:00Z",
      volumeUsdc: "440000",
      heartCount: 290,
      outcomes: [
        { label: "Yes", currentPrice: "0.46" },
        { label: "No", currentPrice: "0.54" },
      ],
    },
  ],
  "643": [
    {
      id: "demo-ru-1",
      slug: "ru-duma-2026",
      question: "Which party gains most seats in Russian Duma?",
      closesAt: "2026-09-20T23:59:00Z",
      volumeUsdc: "3200000",
      heartCount: 2010,
      outcomes: [
        { label: "United Russia", currentPrice: "0.60" },
        { label: "New People", currentPrice: "0.31" },
        { label: "Other", currentPrice: "0.09" },
      ],
    },
    {
      id: "demo-ru-2",
      slug: "ru-duma-winner",
      question: "Russia Parliamentary Election Winner",
      closesAt: "2026-09-20T23:59:00Z",
      volumeUsdc: "1000000",
      heartCount: 540,
      outcomes: [
        { label: "United Russia", currentPrice: "0.96" },
        { label: "New People", currentPrice: "0.02" },
      ],
    },
    {
      id: "demo-ru-3",
      slug: "ru-putin-step-down",
      question: "Putin steps down before 2030?",
      closesAt: "2030-01-01T23:59:00Z",
      volumeUsdc: "1900000",
      heartCount: 1480,
      outcomes: [
        { label: "Yes", currentPrice: "0.18" },
        { label: "No", currentPrice: "0.82" },
      ],
    },
    {
      id: "demo-ru-4",
      slug: "ru-ceasefire-ukraine",
      question: "Ceasefire with Ukraine signed by year-end?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "2200000",
      heartCount: 1820,
      outcomes: [
        { label: "Yes", currentPrice: "0.28" },
        { label: "No", currentPrice: "0.72" },
      ],
    },
  ],
  "156": [
    {
      id: "demo-cn-1",
      slug: "cn-taiwan-action",
      question: "Major PLA action toward Taiwan by 2027?",
      closesAt: "2027-12-31T23:59:00Z",
      volumeUsdc: "2400000",
      heartCount: 1920,
      outcomes: [
        { label: "Yes", currentPrice: "0.14" },
        { label: "No", currentPrice: "0.86" },
      ],
    },
    {
      id: "demo-cn-2",
      slug: "cn-gdp-growth-2026",
      question: "China GDP growth > 5% in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "1800000",
      heartCount: 980,
      outcomes: [
        { label: "Yes", currentPrice: "0.42" },
        { label: "No", currentPrice: "0.58" },
      ],
    },
    {
      id: "demo-cn-3",
      slug: "cn-xi-successor-named",
      question: "Xi successor publicly named by 2027?",
      closesAt: "2027-12-31T23:59:00Z",
      volumeUsdc: "640000",
      heartCount: 410,
      outcomes: [
        { label: "Yes", currentPrice: "0.08" },
        { label: "No", currentPrice: "0.92" },
      ],
    },
  ],
  "356": [
    {
      id: "demo-in-1",
      slug: "in-state-elections-2027",
      question: "BJP wins majority of 2027 state elections?",
      closesAt: "2027-12-31T23:59:00Z",
      volumeUsdc: "1100000",
      heartCount: 620,
      outcomes: [
        { label: "Yes", currentPrice: "0.58" },
        { label: "No", currentPrice: "0.42" },
      ],
    },
    {
      id: "demo-in-2",
      slug: "in-modi-third-full-term",
      question: "Modi completes 2024-2029 term?",
      closesAt: "2029-06-01T23:59:00Z",
      volumeUsdc: "780000",
      heartCount: 480,
      outcomes: [
        { label: "Yes", currentPrice: "0.88" },
        { label: "No", currentPrice: "0.12" },
      ],
    },
  ],
  "076": [
    {
      id: "demo-br-1",
      slug: "br-next-president",
      question: "Next Brazilian President?",
      closesAt: "2026-10-04T23:59:00Z",
      volumeUsdc: "1400000",
      heartCount: 910,
      outcomes: [
        { label: "Lula re-election", currentPrice: "0.38" },
        { label: "Tarcísio de Freitas", currentPrice: "0.28" },
        { label: "Bolsonaro-aligned", currentPrice: "0.22" },
        { label: "Other", currentPrice: "0.12" },
      ],
    },
    {
      id: "demo-br-2",
      slug: "br-bolsonaro-conviction",
      question: "Bolsonaro convicted in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "440000",
      heartCount: 380,
      outcomes: [
        { label: "Yes", currentPrice: "0.55" },
        { label: "No", currentPrice: "0.45" },
      ],
    },
  ],
  "124": [
    {
      id: "demo-ca-1",
      slug: "ca-next-pm",
      question: "Next Canadian Prime Minister?",
      closesAt: "2028-10-20T23:59:00Z",
      volumeUsdc: "720000",
      heartCount: 460,
      outcomes: [
        { label: "Mark Carney continues", currentPrice: "0.46" },
        { label: "Pierre Poilievre", currentPrice: "0.40" },
        { label: "Other", currentPrice: "0.14" },
      ],
    },
    {
      id: "demo-ca-2",
      slug: "ca-tariffs-resolved",
      question: "US-Canada tariff dispute resolved by year-end?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "360000",
      heartCount: 290,
      outcomes: [
        { label: "Yes", currentPrice: "0.41" },
        { label: "No", currentPrice: "0.59" },
      ],
    },
  ],
  "036": [
    {
      id: "demo-au-1",
      slug: "au-next-pm",
      question: "Next Australian Prime Minister?",
      closesAt: "2028-05-01T23:59:00Z",
      volumeUsdc: "440000",
      heartCount: 320,
      outcomes: [
        { label: "Albanese continues", currentPrice: "0.62" },
        { label: "Coalition leader", currentPrice: "0.30" },
        { label: "Other", currentPrice: "0.08" },
      ],
    },
  ],
  "392": [
    {
      id: "demo-jp-1",
      slug: "jp-next-pm",
      question: "Next Japanese Prime Minister?",
      closesAt: "2027-09-01T23:59:00Z",
      volumeUsdc: "560000",
      heartCount: 390,
      outcomes: [
        { label: "Current LDP leader continues", currentPrice: "0.55" },
        { label: "Opposition coalition", currentPrice: "0.20" },
        { label: "Other LDP leader", currentPrice: "0.25" },
      ],
    },
    {
      id: "demo-jp-2",
      slug: "jp-defense-budget",
      question: "Japan defense spending hits 2% of GDP by 2027?",
      closesAt: "2027-03-31T23:59:00Z",
      volumeUsdc: "320000",
      heartCount: 220,
      outcomes: [
        { label: "Yes", currentPrice: "0.68" },
        { label: "No", currentPrice: "0.32" },
      ],
    },
  ],
  "410": [
    {
      id: "demo-kr-1",
      slug: "kr-next-president",
      question: "Next South Korean President?",
      closesAt: "2027-03-09T23:59:00Z",
      volumeUsdc: "480000",
      heartCount: 340,
      outcomes: [
        { label: "Lee Jae-myung continues", currentPrice: "0.42" },
        { label: "PPP candidate", currentPrice: "0.36" },
        { label: "Other", currentPrice: "0.22" },
      ],
    },
  ],
  "376": [
    {
      id: "demo-il-1",
      slug: "il-next-pm",
      question: "Next Israeli Prime Minister?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "920000",
      heartCount: 760,
      outcomes: [
        { label: "Netanyahu continues", currentPrice: "0.36" },
        { label: "Benny Gantz", currentPrice: "0.28" },
        { label: "Yair Lapid", currentPrice: "0.20" },
        { label: "Other", currentPrice: "0.16" },
      ],
    },
    {
      id: "demo-il-2",
      slug: "il-gaza-ceasefire",
      question: "Permanent Gaza ceasefire by year-end?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "880000",
      heartCount: 920,
      outcomes: [
        { label: "Yes", currentPrice: "0.34" },
        { label: "No", currentPrice: "0.66" },
      ],
    },
    {
      id: "demo-il-3",
      slug: "il-snap-election",
      question: "Snap Knesset election called in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "320000",
      heartCount: 380,
      outcomes: [
        { label: "Yes", currentPrice: "0.52" },
        { label: "No", currentPrice: "0.48" },
      ],
    },
  ],
  "364": [
    {
      id: "demo-ir-1",
      slug: "ir-supreme-leader",
      question: "Iran's Supreme Leader changes in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "640000",
      heartCount: 540,
      outcomes: [
        { label: "Yes", currentPrice: "0.14" },
        { label: "No", currentPrice: "0.86" },
      ],
    },
    {
      id: "demo-ir-2",
      slug: "ir-nuclear-deal",
      question: "New nuclear deal signed by 2027?",
      closesAt: "2027-12-31T23:59:00Z",
      volumeUsdc: "780000",
      heartCount: 680,
      outcomes: [
        { label: "Yes", currentPrice: "0.22" },
        { label: "No", currentPrice: "0.78" },
      ],
    },
  ],
  "792": [
    {
      id: "demo-tr-1",
      slug: "tr-next-president",
      question: "Next Turkish President?",
      closesAt: "2028-05-14T23:59:00Z",
      volumeUsdc: "440000",
      heartCount: 320,
      outcomes: [
        { label: "Erdoğan-aligned", currentPrice: "0.48" },
        { label: "CHP candidate", currentPrice: "0.42" },
        { label: "Other", currentPrice: "0.10" },
      ],
    },
  ],
  "484": [
    {
      id: "demo-mx-1",
      slug: "mx-cartel-listing",
      question: "More cartels designated FTO by US in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "360000",
      heartCount: 280,
      outcomes: [
        { label: "Yes", currentPrice: "0.62" },
        { label: "No", currentPrice: "0.38" },
      ],
    },
    {
      id: "demo-mx-2",
      slug: "mx-approval",
      question: "Sheinbaum approval > 60% on Dec 31?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "280000",
      heartCount: 210,
      outcomes: [
        { label: "Yes", currentPrice: "0.46" },
        { label: "No", currentPrice: "0.54" },
      ],
    },
  ],
  "032": [
    {
      id: "demo-ar-1",
      slug: "ar-milei-confidence",
      question: "Milei completes 2027 term?",
      closesAt: "2027-12-10T23:59:00Z",
      volumeUsdc: "320000",
      heartCount: 240,
      outcomes: [
        { label: "Yes", currentPrice: "0.71" },
        { label: "No", currentPrice: "0.29" },
      ],
    },
    {
      id: "demo-ar-2",
      slug: "ar-inflation",
      question: "Argentina YoY inflation < 30% by Dec 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "240000",
      heartCount: 180,
      outcomes: [
        { label: "Yes", currentPrice: "0.56" },
        { label: "No", currentPrice: "0.44" },
      ],
    },
  ],
  "710": [
    {
      id: "demo-za-1",
      slug: "za-coalition",
      question: "ANC-DA coalition survives 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "180000",
      heartCount: 140,
      outcomes: [
        { label: "Yes", currentPrice: "0.61" },
        { label: "No", currentPrice: "0.39" },
      ],
    },
  ],
  "566": [
    {
      id: "demo-ng-1",
      slug: "ng-2027-president",
      question: "Next Nigerian President?",
      closesAt: "2027-02-25T23:59:00Z",
      volumeUsdc: "260000",
      heartCount: 220,
      outcomes: [
        { label: "Tinubu re-election", currentPrice: "0.44" },
        { label: "Peter Obi", currentPrice: "0.34" },
        { label: "Atiku Abubakar", currentPrice: "0.16" },
        { label: "Other", currentPrice: "0.06" },
      ],
    },
  ],
  "804": [
    {
      id: "demo-ua-1",
      slug: "ua-ceasefire",
      question: "Permanent Russia-Ukraine ceasefire in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "1400000",
      heartCount: 1620,
      outcomes: [
        { label: "Yes", currentPrice: "0.31" },
        { label: "No", currentPrice: "0.69" },
      ],
    },
    {
      id: "demo-ua-2",
      slug: "ua-zelensky-stays",
      question: "Zelensky remains President at year-end?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "640000",
      heartCount: 720,
      outcomes: [
        { label: "Yes", currentPrice: "0.83" },
        { label: "No", currentPrice: "0.17" },
      ],
    },
    {
      id: "demo-ua-3",
      slug: "ua-nato-membership",
      question: "Ukraine receives NATO invitation by 2027?",
      closesAt: "2027-12-31T23:59:00Z",
      volumeUsdc: "880000",
      heartCount: 1020,
      outcomes: [
        { label: "Yes", currentPrice: "0.16" },
        { label: "No", currentPrice: "0.84" },
      ],
    },
  ],
  "616": [
    {
      id: "demo-pl-1",
      slug: "pl-next-pm",
      question: "Next Polish Prime Minister?",
      closesAt: "2027-11-01T23:59:00Z",
      volumeUsdc: "320000",
      heartCount: 240,
      outcomes: [
        { label: "Tusk continues", currentPrice: "0.42" },
        { label: "PiS-aligned", currentPrice: "0.36" },
        { label: "Other", currentPrice: "0.22" },
      ],
    },
    {
      id: "demo-pl-2",
      slug: "pl-defense-spending",
      question: "Poland defense spending > 5% of GDP in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "180000",
      heartCount: 160,
      outcomes: [
        { label: "Yes", currentPrice: "0.72" },
        { label: "No", currentPrice: "0.28" },
      ],
    },
  ],
  "380": [
    {
      id: "demo-it-1",
      slug: "it-next-pm",
      question: "Next Italian Prime Minister?",
      closesAt: "2027-10-01T23:59:00Z",
      volumeUsdc: "280000",
      heartCount: 220,
      outcomes: [
        { label: "Meloni continues", currentPrice: "0.66" },
        { label: "Salvini-aligned", currentPrice: "0.14" },
        { label: "Centrist coalition", currentPrice: "0.20" },
      ],
    },
  ],
  "724": [
    {
      id: "demo-es-1",
      slug: "es-snap-election",
      question: "Snap Spanish general election in 2026?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "200000",
      heartCount: 160,
      outcomes: [
        { label: "Yes", currentPrice: "0.36" },
        { label: "No", currentPrice: "0.64" },
      ],
    },
  ],
  "528": [
    {
      id: "demo-nl-1",
      slug: "nl-next-pm",
      question: "Next Dutch Prime Minister?",
      closesAt: "2027-11-01T23:59:00Z",
      volumeUsdc: "180000",
      heartCount: 140,
      outcomes: [
        { label: "PVV-led coalition", currentPrice: "0.32" },
        { label: "Centrist coalition", currentPrice: "0.48" },
        { label: "Other", currentPrice: "0.20" },
      ],
    },
  ],
  "752": [
    {
      id: "demo-se-1",
      slug: "se-next-pm",
      question: "Next Swedish Prime Minister?",
      closesAt: "2026-09-13T23:59:00Z",
      volumeUsdc: "140000",
      heartCount: 110,
      outcomes: [
        { label: "Kristersson continues", currentPrice: "0.41" },
        { label: "Social Democrat", currentPrice: "0.45" },
        { label: "Other", currentPrice: "0.14" },
      ],
    },
  ],
  "608": [
    {
      id: "demo-ph-1",
      slug: "ph-vp-impeach",
      question: "Sara Duterte impeached by year-end?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "150000",
      heartCount: 130,
      outcomes: [
        { label: "Yes", currentPrice: "0.38" },
        { label: "No", currentPrice: "0.62" },
      ],
    },
  ],
  "360": [
    {
      id: "demo-id-1",
      slug: "id-prabowo-approval",
      question: "Prabowo approval > 65% on Dec 31?",
      closesAt: "2026-12-31T23:59:00Z",
      volumeUsdc: "180000",
      heartCount: 150,
      outcomes: [
        { label: "Yes", currentPrice: "0.54" },
        { label: "No", currentPrice: "0.46" },
      ],
    },
  ],
  "682": [
    {
      id: "demo-sa-1",
      slug: "sa-israel-normalization",
      question: "Saudi-Israel normalization signed by 2027?",
      closesAt: "2027-12-31T23:59:00Z",
      volumeUsdc: "220000",
      heartCount: 180,
      outcomes: [
        { label: "Yes", currentPrice: "0.22" },
        { label: "No", currentPrice: "0.78" },
      ],
    },
  ],
  "818": [
    {
      id: "demo-eg-1",
      slug: "eg-sisi-extends",
      question: "Sisi extends term beyond 2030?",
      closesAt: "2030-01-01T23:59:00Z",
      volumeUsdc: "130000",
      heartCount: 110,
      outcomes: [
        { label: "Yes", currentPrice: "0.61" },
        { label: "No", currentPrice: "0.39" },
      ],
    },
  ],
  "554": [
    {
      id: "demo-nz-1",
      slug: "nz-next-pm",
      question: "Next NZ Prime Minister?",
      closesAt: "2026-10-31T23:59:00Z",
      volumeUsdc: "80000",
      heartCount: 60,
      outcomes: [
        { label: "Luxon continues", currentPrice: "0.52" },
        { label: "Labour leader", currentPrice: "0.36" },
        { label: "Other", currentPrice: "0.12" },
      ],
    },
  ],
};

/* ── Lookups ─────────────────────────────────────────────────── */

/** ISO-3166 numeric → display name. Exported so the parent layout
 *  can build country headers without a separate lookup module. */
export const COUNTRY_NAMES: Record<string, string> = {
  "840": "United States",
  "826": "United Kingdom",
  "250": "France",
  "276": "Germany",
  "643": "Russia",
  "156": "China",
  "356": "India",
  "076": "Brazil",
  "124": "Canada",
  "036": "Australia",
  "392": "Japan",
  "410": "South Korea",
  "376": "Israel",
  "364": "Iran",
  "792": "Turkey",
  "484": "Mexico",
  "032": "Argentina",
  "710": "South Africa",
  "566": "Nigeria",
  "804": "Ukraine",
  "616": "Poland",
  "380": "Italy",
  "724": "Spain",
  "528": "Netherlands",
  "752": "Sweden",
  "608": "Philippines",
  "360": "Indonesia",
  "682": "Saudi Arabia",
  "818": "Egypt",
  "554": "New Zealand",
};

const COUNTRY_CENTROIDS: Record<string, [number, number]> = {
  "840": [-98, 39],
  "826": [-2, 54],
  "250": [2, 47],
  "276": [10, 51],
  "643": [105, 60],
  "156": [104, 35],
  "356": [78, 22],
  "076": [-53, -10],
  "124": [-110, 60],
  "036": [134, -25],
  "392": [138, 36],
  "410": [128, 37],
  "376": [35, 31],
  "364": [54, 32],
  "792": [35, 39],
  "484": [-102, 23],
  "032": [-64, -38],
  "710": [25, -30],
  "566": [8, 9],
  "804": [32, 49],
  "616": [19, 52],
  "380": [12, 42],
  "724": [-4, 40],
  "528": [5, 52],
  "752": [16, 62],
  "608": [122, 13],
  "360": [120, -2],
  "682": [45, 24],
  "818": [30, 27],
  "554": [172, -41],
};

const ISO_NUMERIC_TO_ALPHA2: Record<string, string> = {
  "840": "US", "826": "GB", "250": "FR", "276": "DE", "643": "RU",
  "156": "CN", "356": "IN", "076": "BR", "124": "CA", "036": "AU",
  "392": "JP", "410": "KR", "376": "IL", "364": "IR", "792": "TR",
  "484": "MX", "032": "AR", "710": "ZA", "566": "NG", "804": "UA",
  "616": "PL", "380": "IT", "724": "ES", "528": "NL", "752": "SE",
  "608": "PH", "360": "ID", "682": "SA", "818": "EG", "554": "NZ",
};

/* ── Constants ───────────────────────────────────────────────── */

const GEO_URL =
  "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json";

const ANTARCTICA_ID = "010";

const DEFAULT_CENTER: [number, number] = [-98, 39];
const DEFAULT_ZOOM = 3;
const MIN_ZOOM = 1;
const MAX_ZOOM = 32;

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function buildMonthOptions(): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [
    { id: "all", label: "All Months" },
  ];
  const now = new Date();
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    out.push({
      id: `${d.getFullYear()}-${d.getMonth() + 1}`,
      label: `${MONTH_LABELS[d.getMonth()]} ${d.getFullYear()}`,
    });
  }
  return out;
}

/** Convert a per-market hex into a deterministic small int. Used to
 *  pull a stable diamond reward + display number for demo markets
 *  in the side panel mini card. Kept inline so the side panel
 *  doesn't import the LivePredictionCard resolver chain (which
 *  would pull in the full card component into the map bundle). */
function deterministicHash(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}
function demoDiamondReward(id: string): number {
  // 5..50 in steps of 5 so the chip reads cleanly.
  return 5 + (deterministicHash(id) % 10) * 5;
}

/* ── Component ───────────────────────────────────────────────── */

export function ElectionMapPanel({
  countryMarkets,
  marketsByCountry,
  selectedCountryCode,
  onSelect,
  onClearSelection,
  onMarketPick,
  pinnedMarketId,
  title = "Election Odds",
}: ElectionMapPanelProps) {
  const byCountry = countryMarkets ?? DEMO_COUNTRY_MARKETS;
  const cardsByCountry = marketsByCountry ?? DEMO_MARKETS_BY_COUNTRY;
  const monthOptions = useMemo(() => buildMonthOptions(), []);

  const [view, setView] = useState<{
    center: [number, number];
    zoom: number;
  }>({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });

  const [hovered, setHovered] = useState<{
    code: string;
    name: string;
    stats?: CountryMarketStats;
    x: number;
    y: number;
  } | null>(null);

  // Country selection is fully driven by the parent via the
  // `selectedCountryCode` prop. Derive the {code, name} shape the
  // map components want from the prop on every render — no
  // internal state to drift out of sync.
  const selected = useMemo(() => {
    if (!selectedCountryCode) return null;
    return {
      code: selectedCountryCode,
      name: COUNTRY_NAMES[selectedCountryCode] ?? selectedCountryCode,
    };
  }, [selectedCountryCode]);

  const [activeMonth, setActiveMonth] = useState<string>("all");
  const [emptyToast, setEmptyToast] = useState<string | null>(null);

  const activeCountryCount = Object.keys(byCountry).length;
  const totalMarketCount = useMemo(
    () => Object.values(byCountry).reduce((s, c) => s + c.marketCount, 0),
    [byCountry]
  );

  const jumpOptions = useMemo(() => {
    return Object.keys(byCountry)
      .filter((code) => COUNTRY_CENTROIDS[code])
      .map((code) => ({
        code,
        name: COUNTRY_NAMES[code] ?? code,
        marketCount: byCountry[code].marketCount,
      }))
      .sort((a, b) => b.marketCount - a.marketCount);
  }, [byCountry]);

  const mapWrapRef = useRef<HTMLDivElement>(null);

  function zoomIn() {
    setView((v) => ({ ...v, zoom: Math.min(MAX_ZOOM, v.zoom * 1.5) }));
  }
  function zoomOut() {
    setView((v) => ({ ...v, zoom: Math.max(MIN_ZOOM, v.zoom / 1.5) }));
  }
  function resetView() {
    setView({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });
  }

  function jumpToCountry(code: string) {
    const center = COUNTRY_CENTROIDS[code];
    if (!center) return;
    const name = COUNTRY_NAMES[code] ?? code;
    // Zoom + center to country; let parent drive the highlight via
    // selectedCountryCode prop.
    setView({ center, zoom: 6 });
    onSelect?.(code, name);
  }

  function handleCountryClick(
    code: string,
    name: string,
    event: React.MouseEvent
  ) {
    event.stopPropagation();
    const stats = byCountry[code];
    if (!stats) {
      setEmptyToast(`No open markets in ${name} yet.`);
      window.setTimeout(() => setEmptyToast(null), 1800);
      return;
    }
    onSelect?.(code, name);
  }

  function handleCountryHover(
    code: string,
    name: string,
    event: React.MouseEvent
  ) {
    const rect = mapWrapRef.current?.getBoundingClientRect();
    setHovered({
      code,
      name,
      stats: byCountry[code],
      x: rect ? event.clientX - rect.left : 0,
      y: rect ? event.clientY - rect.top : 0,
    });
  }

  function handleMarketPick(market: MapCountryMarket) {
    if (!selected) return;
    onMarketPick?.(market, selected.code, selected.name);
  }

  const selectedMarkets = selected
    ? cardsByCountry[selected.code] ?? []
    : [];

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0a0d14] overflow-hidden">
      {/* Header */}
      <PanelHeader
        title={title}
        activeCountries={activeCountryCount}
        activeMarkets={totalMarketCount}
      />

      {/* Toolbar */}
      <div className="px-4 pb-3 pt-1 flex items-center gap-2">
        <MonthDropdown
          options={monthOptions}
          active={activeMonth}
          onChange={setActiveMonth}
        />
        <div className="flex-1" />
        <JumpToCountryDropdown
          options={jumpOptions}
          onPick={jumpToCountry}
        />
      </div>

      {/* Map canvas — `isolate` is critical here. Without it, the
          side panel's z-30 escapes this container and stacks
          against the sticky page header (z-20) at the top of the
          page; as the user scrolls down, the panel ends up
          rendering OVER the header. `isolate` creates a local
          stacking context so the panel's z-index only competes
          with the other map-canvas children (zoom controls z-10,
          hover tooltip z-20). The canvas itself stacks against the
          page header in normal document flow — header wins, as it
          should. */}
      <div
        ref={mapWrapRef}
        className="relative isolate w-full h-[460px] sm:h-[520px] overflow-hidden select-none"
        onMouseLeave={() => setHovered(null)}
        style={{
          background:
            "radial-gradient(ellipse 80% 50% at 50% 0%, rgba(80, 110, 150, 0.10) 0%, rgba(10, 13, 20, 1) 60%, #07090f 100%)",
        }}
      >
        <ComposableMap
          projection="geoEqualEarth"
          width={820}
          height={520}
          style={{ width: "100%", height: "100%", cursor: "grab" }}
        >
          <ZoomableGroup
            center={view.center}
            zoom={view.zoom}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            onMoveEnd={({ coordinates, zoom }) =>
              setView({ center: coordinates, zoom })
            }
          >
            <Sphere
              id="map-sphere"
              stroke="rgba(255, 255, 255, 0.04)"
              strokeWidth={0.5}
              fill="transparent"
            />
            <MapGeographies
              byCountry={byCountry}
              selectedCode={selected?.code ?? null}
              onCountryClick={handleCountryClick}
              onCountryHover={handleCountryHover}
            />
          </ZoomableGroup>
        </ComposableMap>

        {/* Zoom controls */}
        <div className="absolute top-3 right-3 flex flex-col gap-1.5 z-10">
          <ZoomButton
            ariaLabel="Zoom in"
            onClick={zoomIn}
            disabled={view.zoom >= MAX_ZOOM}
          >
            <Plus size={14} />
          </ZoomButton>
          <ZoomButton
            ariaLabel="Zoom out"
            onClick={zoomOut}
            disabled={view.zoom <= MIN_ZOOM}
          >
            <Minus size={14} />
          </ZoomButton>
          <ZoomButton ariaLabel="Reset view" onClick={resetView}>
            <Home size={13} />
          </ZoomButton>
        </div>

        {/* Zoom-level readout */}
        <div className="absolute bottom-3 left-3 px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-md border border-white/10 text-[10px] uppercase font-bold tracking-wider text-ink-300 tabular-nums pointer-events-none z-10">
          {view.zoom.toFixed(1)}×
        </div>

        {/* Cursor-pinned hover tooltip */}
        {hovered && !selected && (
          <div
            className="absolute z-20 px-2.5 py-1.5 rounded-lg bg-black/85 backdrop-blur-md border border-white/15 shadow-2xl pointer-events-none"
            style={{
              left: clamp(hovered.x + 14, 8, 720),
              top: clamp(hovered.y - 48, 8, 440),
            }}
          >
            <div className="flex items-center gap-2">
              <span className="text-base leading-none">
                {flagFromIsoNumeric(hovered.code)}
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-extrabold text-white leading-tight">
                  {hovered.name}
                </div>
                {hovered.stats ? (
                  <div className="text-[10px] text-green-300 tabular-nums leading-tight mt-0.5">
                    {hovered.stats.marketCount} markets · $
                    {formatVolume(hovered.stats.volumeUsdc)} vol.
                  </div>
                ) : (
                  <div className="text-[10px] text-ink-400 leading-tight mt-0.5">
                    No open markets
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {emptyToast && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-full bg-black/90 backdrop-blur-md border border-white/15 shadow-2xl text-[11px] text-ink-200 inline-flex items-center gap-1.5 animate-sigma-fade-in">
            <X size={11} className="text-ink-400" />
            {emptyToast}
          </div>
        )}

        {selected && (
          <CountryDetailPanel
            code={selected.code}
            name={selected.name}
            markets={selectedMarkets}
            pinnedMarketId={pinnedMarketId ?? null}
            onClose={() => onClearSelection?.()}
            onMarketPick={handleMarketPick}
          />
        )}
      </div>

      {/* Footer legend */}
      <div className="px-3 py-2 border-t border-white/10 bg-black/30 flex items-center justify-between gap-3 text-[10px] text-ink-400">
        <div className="inline-flex items-center gap-3">
          <Swatch color="rgba(34, 197, 94, 0.7)" label="Active markets" />
          <Swatch color="#161b26" label="No markets yet" />
        </div>
        <span className="text-ink-500 tabular-nums hidden sm:inline">
          Drag · scroll · click a country
        </span>
      </div>
    </div>
  );
}

/* ── Geographies (memoized) ──────────────────────────────────── */

interface MapGeographiesProps {
  byCountry: Record<string, CountryMarketStats>;
  selectedCode: string | null;
  onCountryClick: (
    code: string,
    name: string,
    event: React.MouseEvent
  ) => void;
  onCountryHover: (
    code: string,
    name: string,
    event: React.MouseEvent
  ) => void;
}

const MapGeographies = memo(function MapGeographies({
  byCountry,
  selectedCode,
  onCountryClick,
  onCountryHover,
}: MapGeographiesProps) {
  return (
    <Geographies geography={GEO_URL}>
      {({ geographies }) =>
        geographies
          .filter((geo) => String(geo.id) !== ANTARCTICA_ID)
          .map((geo) => {
            const code = String(geo.id);
            const stats = byCountry[code];
            const active = !!stats;
            const isSelected = selectedCode === code;
            const name =
              (geo.properties as { name?: string }).name ?? code;
            return (
              <Geography
                key={geo.rsmKey}
                geography={geo}
                onMouseEnter={(e) => onCountryHover(code, name, e)}
                onMouseMove={(e) => onCountryHover(code, name, e)}
                onClick={(e) => onCountryClick(code, name, e)}
                style={{
                  default: {
                    // Sigma primary green (matches the Diamond Reward
                    // palette across the app). Selected gets a brighter
                    // shade; inactive countries use near-flat dark
                    // ink so they recede behind the active set.
                    fill: isSelected
                      ? "rgba(34, 197, 94, 0.92)"
                      : active
                        ? "rgba(34, 197, 94, 0.55)"
                        : "#161b26",
                    stroke: active
                      ? "rgba(134, 239, 172, 0.45)"
                      : "rgba(255, 255, 255, 0.06)",
                    strokeWidth: active ? 0.4 : 0.3,
                    outline: "none",
                    cursor: active ? "pointer" : "grab",
                    filter: isSelected
                      ? "drop-shadow(0 0 6px rgba(34, 197, 94, 0.55))"
                      : active
                        ? "drop-shadow(0 0 3px rgba(34, 197, 94, 0.3))"
                        : "none",
                    transition:
                      "fill 180ms ease, stroke 180ms ease, filter 180ms ease",
                  },
                  hover: {
                    fill: active
                      ? "rgba(34, 197, 94, 0.85)"
                      : "rgba(255, 255, 255, 0.06)",
                    stroke: active
                      ? "rgba(220, 252, 231, 0.9)"
                      : "rgba(255, 255, 255, 0.18)",
                    strokeWidth: 0.5,
                    outline: "none",
                    cursor: active ? "pointer" : "grab",
                    filter: active
                      ? "drop-shadow(0 0 5px rgba(34, 197, 94, 0.5))"
                      : "none",
                    transition:
                      "fill 120ms ease, stroke 120ms ease, filter 120ms ease",
                  },
                  pressed: {
                    fill: active
                      ? "rgba(22, 163, 74, 1)"
                      : "rgba(255, 255, 255, 0.1)",
                    stroke: "rgba(255, 255, 255, 0.9)",
                    strokeWidth: 0.6,
                    outline: "none",
                  },
                }}
              />
            );
          })
      }
    </Geographies>
  );
});

/* ── Header ──────────────────────────────────────────────────── */

function PanelHeader({
  title,
  activeCountries,
  activeMarkets,
}: {
  title: string;
  activeCountries: number;
  activeMarkets: number;
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setCollapsed((v) => !v)}
      aria-expanded={!collapsed}
      className="w-full flex items-center justify-between gap-2 px-4 py-3 hover:bg-white/[0.02] transition-colors border-b border-white/10"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Globe size={14} className="text-ink-200 shrink-0" />
        <span className="text-[15px] font-extrabold text-white truncate tracking-tight">
          {title}
        </span>
        <span className="text-[10px] uppercase font-bold tracking-wider text-green-300 tabular-nums shrink-0 px-2 py-0.5 rounded-full border border-green-400/30 bg-green-500/10">
          {activeCountries} · {activeMarkets}m
        </span>
      </div>
      <ChevronDown
        size={14}
        className={cn(
          "text-ink-400 shrink-0 transition-transform duration-200",
          collapsed && "-rotate-90"
        )}
      />
    </button>
  );
}

/* ── Month dropdown ──────────────────────────────────────────── */

function MonthDropdown({
  options,
  active,
  onChange,
}: {
  options: Array<{ id: string; label: string }>;
  active: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const activeLabel =
    options.find((o) => o.id === active)?.label ?? "All Months";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          // Smooth hover: lift -1px, brighten the bg + border, ease
          // for 150ms. The lift disappears when the dropdown is
          // open (the button reads as "pressed in" while the menu
          // is up).
          "inline-flex items-center gap-1.5 px-3 h-8 rounded-lg text-[11px] font-extrabold border transition-all duration-150",
          open
            ? "bg-white/10 border-white/30 text-white"
            : "bg-black/30 border-white/10 text-ink-200 hover:bg-white/5 hover:border-white/30 hover:text-white hover:-translate-y-px hover:shadow-[0_6px_14px_-6px_rgba(255,255,255,0.18)]"
        )}
      >
        <span className="tabular-nums">{activeLabel}</span>
        <ChevronDown
          size={12}
          className={cn("transition-transform duration-200", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Filter by month"
          className="absolute z-50 left-0 top-full mt-1.5 w-44 rounded-xl border border-white/15 bg-black/95 backdrop-blur-md shadow-2xl py-1 max-h-72 overflow-y-auto"
        >
          {options.map((o) => {
            const selected = o.id === active;
            return (
              <button
                key={o.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full text-left px-3 py-1.5 text-[11px] inline-flex items-center justify-between gap-2 transition-colors",
                  selected
                    ? "bg-white/10 text-white"
                    : "text-ink-200 hover:bg-white/5 hover:text-white"
                )}
              >
                <span>{o.label}</span>
                {selected && (
                  <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Jump-to-country dropdown ─────────────────────────────────── */

function JumpToCountryDropdown({
  options,
  onPick,
}: {
  options: Array<{ code: string; name: string; marketCount: number }>;
  onPick: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.name.toLowerCase().includes(q));
  }, [options, query]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          // Same hover idiom as the Month dropdown above — lift,
          // brighten, faint white-tinted glow. `group` enables the
          // Globe icon's `group-hover:text-white` color shift.
          "group inline-flex items-center gap-1.5 px-3 h-8 rounded-lg text-[11px] font-extrabold border transition-all duration-150",
          open
            ? "bg-white/10 border-white/30 text-white"
            : "bg-black/30 border-white/10 text-ink-200 hover:bg-white/5 hover:border-white/30 hover:text-white hover:-translate-y-px hover:shadow-[0_6px_14px_-6px_rgba(255,255,255,0.18)]"
        )}
      >
        <Globe
          size={11}
          className={cn(
            "transition-colors",
            open ? "text-green-300" : "text-ink-300 group-hover:text-white"
          )}
        />
        <span>Jump to country</span>
        <ChevronDown
          size={12}
          className={cn("transition-transform duration-200", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Jump to country"
          className="absolute z-50 right-0 top-full mt-1.5 w-64 rounded-xl border border-white/15 bg-black/95 backdrop-blur-md shadow-2xl flex flex-col"
        >
          <div className="px-2 py-1.5 border-b border-white/10 flex items-center gap-1.5">
            <Search size={11} className="text-ink-500 shrink-0" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search countries…"
              className="flex-1 bg-transparent text-[11px] text-white placeholder:text-ink-500 focus:outline-none"
            />
          </div>
          <div className="max-h-72 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-[11px] text-ink-400 text-center">
                No matches.
              </div>
            ) : (
              filtered.map((o) => (
                <button
                  key={o.code}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onPick(o.code);
                    setOpen(false);
                    setQuery("");
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] inline-flex items-center justify-between gap-2 text-ink-200 hover:bg-white/5 hover:text-white transition-colors"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span className="text-base leading-none shrink-0">
                      {flagFromIsoNumeric(o.code)}
                    </span>
                    <span className="truncate font-bold">{o.name}</span>
                  </span>
                  <span className="shrink-0 text-[9px] uppercase font-extrabold tracking-wider text-green-300/80 tabular-nums">
                    {o.marketCount}m
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Zoom button ─────────────────────────────────────────────── */

function ZoomButton({
  children,
  ariaLabel,
  onClick,
  disabled = false,
}: {
  children: React.ReactNode;
  ariaLabel: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      title={ariaLabel}
      className={cn(
        // Smooth, tactile zoom button. Hover lifts -1px, brightens
        // border + background, and drops a faint green glow so the
        // button feels live. Active press scales down to 0.92 for
        // the click-ack.
        "h-8 w-8 rounded-lg inline-flex items-center justify-center bg-black/65 backdrop-blur-md border border-white/15 text-white shadow-lg transition-all duration-150",
        disabled
          ? "opacity-40 cursor-not-allowed"
          : "hover:bg-black/80 hover:border-white/35 hover:text-white hover:-translate-y-px hover:shadow-[0_6px_14px_-4px_rgba(34,197,94,0.4)] active:scale-[0.92] active:translate-y-0"
      )}
    >
      {children}
    </button>
  );
}

/* ── Side panel ──────────────────────────────────────────────── */

function CountryDetailPanel({
  code,
  name,
  markets,
  pinnedMarketId,
  onClose,
  onMarketPick,
}: {
  code: string;
  name: string;
  markets: MapCountryMarket[];
  pinnedMarketId: string | null;
  onClose: () => void;
  onMarketPick: (market: MapCountryMarket) => void;
}) {
  const dateRange = useMemo(() => {
    if (markets.length === 0) return "No active markets";
    const dates = markets.map((m) => new Date(m.closesAt).getTime());
    const min = new Date(Math.min(...dates));
    const max = new Date(Math.max(...dates));
    const fmt = (d: Date) =>
      d.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    return dates.length === 1 || min.getTime() === max.getTime()
      ? fmt(min)
      : `${fmt(min)} – ${fmt(max)}`;
  }, [markets]);

  return (
    // Panel container — semi-transparent (`/90`) over a strong
    // backdrop-blur so the map below reads as a soft frosted layer
    // behind the panel rather than a hard cut. The previous fully-
    // opaque revision lost that premium glass feel; the SELECTED
    // card inside the panel now carries its own solid background
    // (see CountryMarketCard's inline `style` below) so it stays
    // fully visible even though the panel itself is translucent.
    <div className="absolute top-0 right-0 bottom-0 w-full sm:w-[340px] bg-[#0a0d14]/90 backdrop-blur-md border-l border-white/10 shadow-2xl z-30 flex flex-col animate-sigma-slide-in-right">
      <div className="shrink-0 px-4 py-3 border-b border-white/10 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl leading-none">
              {flagFromIsoNumeric(code)}
            </span>
            <div className="min-w-0">
              <h3 className="text-[16px] font-extrabold text-white leading-tight truncate">
                {name}
              </h3>
              <div className="text-[11px] text-green-300 tabular-nums leading-tight mt-0.5">
                {dateRange}
              </div>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close country panel"
          // Smooth round-button hover — slight scale-up + brighter
          // background + brighter border. Scale fits a round button
          // better than the lift used on the rectangular buttons.
          className="shrink-0 h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/10 text-ink-300 hover:bg-white/15 hover:border-white/30 hover:text-white hover:scale-105 active:scale-95 transition-all duration-150"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5">
        {markets.length === 0 ? (
          <div className="text-center py-10 text-[12px] text-ink-400">
            No active markets yet.
          </div>
        ) : (
          markets.map((m) => (
            <CountryMarketCard
              key={m.id}
              market={m}
              pinned={pinnedMarketId === m.id}
              onClick={() => onMarketPick(m)}
            />
          ))
        )}
      </div>
    </div>
  );
}

/* ── Mini market card ────────────────────────────────────────── */

function CountryMarketCard({
  market,
  pinned,
  onClick,
}: {
  market: MapCountryMarket;
  pinned: boolean;
  onClick: () => void;
}) {
  const sortedOutcomes = useMemo(
    () =>
      [...market.outcomes].sort(
        (a, b) => Number(b.currentPrice) - Number(a.currentPrice)
      ),
    [market.outcomes]
  );
  const closesAt = useMemo(
    () =>
      new Date(market.closesAt).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
    [market.closesAt]
  );
  const diamondReward = market.diamondReward ?? demoDiamondReward(market.id);
  const heartCount = market.heartCount ?? 0;
  const heartDisplay =
    heartCount >= 1_000
      ? `${(heartCount / 1_000).toFixed(1)}k`
      : String(heartCount);
  const leaderPct = sortedOutcomes[0]
    ? Math.round(Number(sortedOutcomes[0].currentPrice) * 100)
    : 0;
  // Show top 3 outcomes max — keeps the card height predictable so
  // a panel of 5+ cards reads as a clean stack instead of a varying
  // skyline. Long tails fold into a "+N more" hint.
  const visible = sortedOutcomes.slice(0, 3);
  const overflow = sortedOutcomes.length - visible.length;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pinned}
      className={cn(
        // Restored to the earlier subtler treatment that read as
        // "premium" — Tailwind only, no inline-style gradient, no
        // ring chrome. The panel itself is semi-transparent +
        // backdrop-blurred, and the pinned card layers a soft
        // 8% green tint over that so the active selection feels
        // highlighted without going opaque/heavy.
        "group w-full text-left rounded-xl border p-3 space-y-2.5 transition-all duration-200 active:scale-[0.99]",
        pinned
          ? // Pinned: soft green tint + medium-weight green border +
            // gentle outer bloom. Visually distinct but stays in
            // the same lightness family as the surrounding cards.
            "border-green-400/55 bg-green-500/[0.08] shadow-[0_4px_16px_-8px_rgba(34,197,94,0.4)]"
          : // Unpinned: lift + brighten + faint white-tinted glow.
            // Keeps green exclusively for the pinned state so the
            // active card stays the strongest visual emphasis.
            "border-white/10 bg-black/30 hover:border-white/30 hover:bg-black/50 hover:-translate-y-px hover:shadow-[0_10px_24px_-12px_rgba(255,255,255,0.22)]"
      )}
    >
      {/* Title row — question (extra-bold) + closes-on date */}
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[13px] font-extrabold text-white leading-snug min-w-0 tracking-tight">
          {market.question}
        </h4>
        <span className="shrink-0 text-[9px] uppercase font-bold tracking-wider text-ink-400 tabular-nums">
          {closesAt}
        </span>
      </div>

      {/* Outcomes — leader colored Sigma green, others muted.
          Polymarket-style hierarchy: one outcome is the story,
          everything else is supporting detail. */}
      <div className="space-y-1">
        {visible.map((o, i) => {
          const pct = Math.round(Number(o.currentPrice) * 100);
          const isLeader = i === 0;
          return (
            <div
              key={`${market.id}-${o.label}-${i}`}
              className="flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full shrink-0",
                    isLeader ? "bg-green-400" : "bg-white/20"
                  )}
                />
                <span
                  className={cn(
                    "truncate text-[11px]",
                    isLeader ? "text-white font-bold" : "text-ink-300"
                  )}
                >
                  {o.label}
                </span>
              </div>
              <span
                className={cn(
                  "shrink-0 text-[12px] font-extrabold tabular-nums",
                  isLeader ? "text-green-300" : "text-ink-400"
                )}
              >
                {pct}%
              </span>
            </div>
          );
        })}
        {overflow > 0 && (
          <div className="text-[10px] text-ink-500 pl-3">
            +{overflow} more
          </div>
        )}
      </div>

      {/* Lead bar — visual anchor showing the top outcome's
          probability as a horizontal fill. Subtle (0.7 opacity)
          so it complements rather than competes with the
          percentage text above. */}
      <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
        <div
          className="h-full bg-green-500/70 rounded-full transition-[width] duration-300"
          style={{ width: `${leaderPct}%` }}
        />
      </div>

      {/* Bottom row — volume on the left, diamond reward + heart
          counter on the right. Chip styling deliberately mirrors
          the cue card's top-chrome diamond chip + bottom-right
          heart counter, so the panel cards and the main grid feel
          like one family. */}
      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/5">
        <span className="text-[10px] text-ink-500 tabular-nums font-bold">
          ${formatVolume(Number(market.volumeUsdc))} vol.
        </span>
        <div className="inline-flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/60 border border-green-400/45 text-green-300 tabular-nums"
            title={`Earn ${diamondReward} diamonds for betting on this market`}
            style={{ textShadow: "0 0 4px rgba(74, 222, 128, 0.55)" }}
          >
            <DiamondGlyph size={10} className="text-green-300 shrink-0" />
            <span className="text-[10px] font-extrabold leading-none">
              +{diamondReward}
            </span>
          </span>
          <span
            className="inline-flex items-center gap-1 text-ink-300"
            title={`${heartCount} hearts`}
          >
            <Heart size={11} strokeWidth={2} />
            <span className="text-[10px] font-bold tabular-nums">
              {heartDisplay}
            </span>
          </span>
        </div>
      </div>
    </button>
  );
}

/* ── Helpers ─────────────────────────────────────────────────── */

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden
        className="inline-block w-3 h-3 rounded-sm border border-white/10"
        style={{ background: color }}
      />
      <span>{label}</span>
    </span>
  );
}

function formatVolume(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toFixed(0);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function flagFromIsoNumeric(num: string): string {
  const alpha2 = ISO_NUMERIC_TO_ALPHA2[num];
  if (!alpha2) return "🌐";
  const codePoints = alpha2
    .toUpperCase()
    .split("")
    .map((c) => 0x1f1e6 + (c.charCodeAt(0) - 65));
  return String.fromCodePoint(...codePoints);
}
