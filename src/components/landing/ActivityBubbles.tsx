import Image from "next/image";
import type { CSSProperties } from "react";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import styles from "./landing.module.css";

// Floating social-proof notifications for the landing hero. Confined to two
// zones — one cycling slot in the top-left, three drifting across the bottom
// (under the signup card) — so they never cover the headline or buttons.
//
// Pure CSS animation (no client JS) — this stays a server component. The
// avatar is the shared default profile image for now; swap to per-user images
// once real data is wired.

type Accent = "green" | "gold" | "value";
type Segment = { text: string; accent?: Accent };

const ACCENT: Record<Accent, string> = {
  green: "#86efac", // green-300 — products (predictions, memes)
  gold: "#fcd34d", // amber-300 — Gold Diamonds
  value: "#e6edf0", // near-white — SOL amounts
};

interface Bubble {
  handle: string;
  goldCheck?: boolean;
  delta?: boolean;
  message: Segment[];
  pos: CSSProperties;
  delay: string;
}

const BUBBLES: Bubble[] = [
  {
    handle: "@maya",
    goldCheck: true,
    delta: true,
    message: [{ text: "just pulled a " }, { text: "Gold Diamond", accent: "gold" }],
    pos: { top: 20, left: 24 },
    delay: "0s",
  },
  {
    handle: "@sol_sara",
    goldCheck: true,
    message: [{ text: "just created a " }, { text: "prediction market", accent: "green" }],
    pos: { top: 20, left: 24 },
    delay: "-7.5s",
  },
  {
    handle: "@0xkai",
    goldCheck: true,
    delta: true,
    message: [{ text: "just sold a Diamond for " }, { text: "647 SOL", accent: "value" }],
    pos: { bottom: 12, left: 22 },
    delay: "-3s",
  },
  {
    handle: "@degenz",
    message: [{ text: "just traded a " }, { text: "meme", accent: "green" }],
    pos: { bottom: 12, left: 235 },
    delay: "-6s",
  },
  {
    handle: "@juno_eth",
    goldCheck: true,
    message: [{ text: "just sold a Diamond for " }, { text: "312 SOL", accent: "value" }],
    pos: { bottom: 12, right: 22 },
    delay: "-10.5s",
  },
];

export function ActivityBubbles() {
  return (
    <>
      {BUBBLES.map((b, i) => (
        <div
          key={i}
          aria-hidden
          className={styles.bubble}
          style={{ position: "absolute", zIndex: 5, animationDelay: b.delay, ...b.pos }}
        >
          <div className="inline-flex items-center gap-[9px] whitespace-nowrap rounded-[13px] border border-[#303035] bg-[#1a1a1e]/90 py-[7px] pl-[7px] pr-[13px] shadow-[0_12px_28px_-12px_rgba(0,0,0,0.75)] backdrop-blur-sm">
            <Image
              src="/Anchor.jpg"
              alt=""
              width={30}
              height={30}
              className="h-[30px] w-[30px] shrink-0 rounded-[9px] object-cover"
            />
            <span className="flex flex-col leading-[1.3]">
              <span className="flex items-center gap-1 text-[12.5px] font-bold text-white">
                {b.handle}
                {b.goldCheck && <VerifiedCheck size={14} />}
                {b.delta && <SigmaBadge size={14} />}
              </span>
              <span className="text-[11.5px] font-normal text-[#8B98A5]">
                {b.message.map((s, j) => (
                  <span key={j} style={s.accent ? { color: ACCENT[s.accent] } : undefined}>
                    {s.text}
                  </span>
                ))}
              </span>
            </span>
          </div>
        </div>
      ))}
    </>
  );
}
