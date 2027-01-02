"use client";

// The small drawer behind the three dots of a frat's room and of its page: where else it leads, and
// for a member the way out of it. Leaving is one slide, and nothing comes after it.

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LogOut } from "lucide-react";
import f from "@/components/profile/phone/funds.module.css";
import { usePortalRoot } from "@/components/profile/phone/layerRoot";
import { Way } from "@/components/profile/phone/Way";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { cn } from "@/lib/utils";
import { mayLeave } from "./frat";
import s from "./frats.module.css";
import type { TheFrat } from "./useFrat";

export interface MenuWay {
  name: string;
  /** 20 px. */
  icon: ReactNode;
  onPick: () => void;
}

export function FratMenu({ the, ways = [], onLeft, onClose }: { the: TheFrat; ways?: readonly MenuWay[]; /** They are out of it. */ onLeft: () => void; onClose: () => void }) {
  const root = usePortalRoot();
  const [leaving, setLeaving] = useState<"asked" | "going" | null>(null);
  const [no, setNo] = useState<string | null>(null);
  const name = the.frat?.name ?? "";
  const go = async () => {
    setLeaving("going");
    setNo(null);
    const refused = await the.leave();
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
              <p className={cn(s.need, s.no)} role="alert">
                {no}
              </p>
            ) : null}
            <SlideToConfirm label={leaving === "going" ? "Leaving\u2026" : "Slide to leave"} side="sell" ready busy={leaving === "going"} onConfirm={() => void go()} />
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
            {mayLeave(the.role) ? <Way mark={<LogOut size={20} strokeWidth={2} />} name="Leave" onClick={() => setLeaving("asked")} /> : null}
          </div>
        </ChartSheet>
      )}
      <ScrollLock />
    </>,
    root
  );
}
