"use client";

// The Sigma button, in the filter button's place while a live room is on: "so the
// audience can switch between the live room 3 tabs options and the dex tabs options"
// (founder, 2026-12-27).

import h from "@/components/feed/home/home.module.css";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { showUnder, type Under } from "./openRoom";

export function RoomFlip({ to }: { to: Under }) {
  return (
    <button type="button" className={h.tool} aria-label={to === "dex" ? "Show the DEX" : "Show the live room"} onClick={() => showUnder(to)}>
      <SigmaMark size={27} />
    </button>
  );
}
