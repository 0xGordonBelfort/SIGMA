"use client";

// The way out of a live room.
//
// Founder, 2026-12-27: "Make the leave X double tap. So it's black on first look. Tap once arms it
// to red, tap again to end space". The host's ends the room, as the desktop's End does
// (chrome/LiveTopBar, whose four seconds these are); anybody else's takes only them out.

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import nav from "@/components/nav/bottomNav.module.css";
import { cn } from "@/lib/utils";
import { leave } from "./leave";
import s from "./phoneRoom.module.css";

/** Nobody has tapped again: it goes back to black. */
const ARMED_MS = 4_000;

export function LeaveCross({ ends, className }: { /** The room ends with it. */ ends: boolean; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), ARMED_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);
  const what = ends ? "End the live room" : "Leave the live room";
  return (
    <button
      type="button"
      className={cn(nav.glass, s.tool, armed && s.armed, className)}
      aria-label={armed ? `${what}: tap again` : what}
      onClick={() => {
        setArmed(!armed);
        if (armed) leave(ends);
      }}
    >
      <X size={19} strokeWidth={2.6} aria-hidden="true" />
    </button>
  );
}
