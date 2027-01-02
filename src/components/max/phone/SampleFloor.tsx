"use client";

// DEVELOPMENT ONLY: a sample collection in the practice run (practice.ts). Nothing real has a floor
// yet, on any network, so its picture and its chart are the marketplace's own samples.

import { useState } from "react";
import { floorOf, type Floor } from "@/components/diamonds/phone/floorSamples";
import { ArtTile } from "@/components/diamonds/phone/parts";
import { sampleCollections } from "@/components/diamonds/phone/samples";
import type { Collection } from "@/components/diamonds/phone/types";
import { useFloorChart } from "@/components/diamonds/phone/useFloorChart";
import type { ChartWindow } from "@/lib/marketTokens/candleSizes";
import type { Shown } from "@/lib/max/agent/types";
import { ChartCard } from "./ShowView";

const NO_SIZES = {};

const sample = (slug: string): Collection | null => sampleCollections(Date.now()).find((one) => one.slug === slug) ?? null;

export function SampleArt({ slug, size }: { slug: string; size: number }) {
  const [one] = useState(() => sample(slug));
  return one ? <ArtTile face={one.face} size={size} /> : null;
}

function Chart({ of, floor, window, onOpen }: { of: Shown; floor: Floor; window: ChartWindow; onOpen: () => void }) {
  const chart = useFloorChart(floor, floor.usd, NO_SIZES, window);
  return <ChartCard of={of} art={<SampleArt slug={of.address} size={40} />} drawn={{ ...chart, onRange: chart.setRange, live: chart.range === "live", priceUsd: floor.usd, capUsd: null, inPrice: true }} onOpen={onOpen} />;
}

export function FloorShow({ of, window, onOpen }: { of: Shown; window: ChartWindow; onOpen: () => void }) {
  const [floor] = useState(() => {
    const one = sample(of.address);
    return one && floorOf(one);
  });
  return floor ? <Chart of={of} floor={floor} window={window} onOpen={onOpen} /> : null;
}
