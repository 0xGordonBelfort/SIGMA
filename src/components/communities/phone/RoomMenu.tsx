"use client";

// The small drawer behind the three dots of a coin's room, as a frat's has one (frats/phone/
// FratMenu): where else it leads, and for who is in it the way out. Leaving is one slide, and
// nothing comes after it.

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LogOut } from "lucide-react";
import need from "@/components/frats/phone/frats.module.css";
import f from "@/components/profile/phone/funds.module.css";
import { usePortalRoot } from "@/components/profile/phone/layerRoot";
import { Way } from "@/components/profile/phone/Way";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { cn } from "@/lib/utils";

export interface RoomWay {
  name: string;
  /** 20 px. */
  icon: ReactNode;
  onPick: () => void;
}

export function RoomMenu({
  name,
  ways,
  leave,
  onLeft,
  onClose,
}: {
  name: string;
  ways: readonly RoomWay[];
  /** Null once they are out of it, else why they are not. Absent: they are not in it. */
  leave?: () => Promise<string | null>;
  onLeft: () => void;
  onClose: () => void;
}) {
  const root = usePortalRoot();
  const [leaving, setLeaving] = useState<"asked" | "going" | null>(null);
  const [no, setNo] = useState<string | null>(null);
  const go = async () => {
    setLeaving("going");
    setNo(null);
    const refused = (await leave?.()) ?? null;
    if (refused === null) return onLeft();
    setLeaving("asked");
    setNo(refused);
  };
  return createPortal(
    <>
      {leaving ? (
        <ChartSheet title={`Leave ${name}`} onClose={onClose} onBack={() => setLeaving(null)} wide>
          <div>
            {no ? (
              <p className={cn(need.need, need.no)} role="alert">
                {no}
              </p>
            ) : null}
            <SlideToConfirm label={leaving === "going" ? "Leaving…" : "Slide to leave"} side="sell" ready busy={leaving === "going"} onConfirm={() => void go()} />
          </div>
        </ChartSheet>
      ) : (
        <ChartSheet title={name} onClose={onClose} wide>
          <div className={f.ways}>
            {ways.map((w) => (
              <Way
                key={w.name}
                mark={w.icon}
                name={w.name}
                onClick={() => {
                  onClose();
                  w.onPick();
                }}
              />
            ))}
            {leave ? <Way mark={<LogOut size={20} strokeWidth={2} />} name="Leave" onClick={() => setLeaving("asked")} /> : null}
          </div>
        </ChartSheet>
      )}
      <ScrollLock />
    </>,
    root
  );
}
