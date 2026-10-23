import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import Image from "next/image";
import type { CSSProperties } from "react";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { getPersonaByHandle, type MockPersona } from "@/lib/mock-content";
import styles from "./landing.module.css";

// Floating social-proof notifications for the landing hero. Confined to four
// zones — one cycling slot in the top-left, three drifting across the bottom
// (under the signup card) — so they never cover the headline or buttons.
//
// Pure CSS animation (no client JS) — this stays a server component.
//
// ONE CAST, ONE STORY. Every handle, avatar and badge here is pulled from the
// canonical PERSONAS in src/lib/mock-content.ts, and every event names a
// canonical FAKE_SIGMA_LAUNCHES ticker. The front door is the first thing the
// audience reads: a name here that appears nowhere else in the app (or worse,
// the same person under a second handle) is what makes a demo feel fake. Do
// not hand-write a handle in this file — add the persona to mock-content and
// reference it by its canonical username.
//
// THE DEMO SWITCH IS A REQUIRED PROP. This whole module is fixture content —
// invented Diamond pulls, invented SOL amounts. With `demo` false the landing
// renders its hero and signup card with no fabricated activity at all. Its
// surfaces (landing, login, signup, onboarding) sit outside the (app) layout
// and are reached by signed-out visitors, who are never admins and so never
// carry the switch: they pass `demo={false}` explicitly. Never useDemoMode()
// here — outside the (app) provider it falls back to the build flag.

type Accent = "green" | "gold" | "value";
type Segment = { text: string; accent?: Accent };

const ACCENT: Record<Accent, string> = {
  green: "#86efac", // green-300 — products (tokens, predictions, spaces)
  gold: "#fcd34d", // amber-300 — Gold Diamonds / Vault
  value: "#e6edf0", // near-white — SOL amounts
};

interface Bubble {
  /** Canonical persona username (no @) — resolved against PERSONAS. */
  persona: string;
  message: Segment[];
  pos: CSSProperties;
  /** Seconds into the 30s loop at which this bubble appears. */
  at: number;
}

/* ── Zones ────────────────────────────────────────────────────────────
   Four fixed anchors. Entries sharing a zone are spaced 10s apart so two
   never stack on the same coordinates (each bubble is on screen ~3.3s). */
const TOP_LEFT: CSSProperties = { top: 20, left: 24 };
const BOTTOM_LEFT: CSSProperties = { bottom: 12, left: 22 };
const BOTTOM_MID: CSSProperties = { bottom: 12, left: 235 };
const BOTTOM_RIGHT: CSSProperties = { bottom: 12, right: 22 };

/* Twelve events on a 30s loop (one every 2.5s). The previous five-item list
   repeated every 15s, which is very visible when the landing is held on
   screen while someone talks over it. */
const BUBBLES: Bubble[] = [
  {
    persona: "shippingdaily", // Maya
    message: [{ text: "just pulled a " }, { text: "Gold Diamond", accent: "gold" }],
    pos: TOP_LEFT,
    at: 0,
  },
  {
    persona: "kirawave", // Kira
    message: [{ text: "just aped into " }, { text: "$MICHI", accent: "green" }],
    pos: BOTTOM_LEFT,
    at: 2.5,
  },
  {
    persona: "tobimakes", // Tobi
    message: [{ text: "just sold a Diamond for " }, { text: "$97K", accent: "value" }],
    pos: BOTTOM_MID,
    at: 5,
  },
  {
    persona: "junodelta", // Juno
    message: [{ text: "just created a " }, { text: "thesis market", accent: "green" }],
    pos: BOTTOM_RIGHT,
    at: 7.5,
  },
  {
    persona: "ariascout", // Aria
    message: [{ text: "just bought " }, { text: "$WIF", accent: "green" }],
    pos: TOP_LEFT,
    at: 10,
  },
  {
    persona: "leofounder", // Leo
    message: [{ text: "just funded a bounty for " }, { text: "$6K", accent: "value" }],
    pos: BOTTOM_LEFT,
    at: 12.5,
  },
  {
    persona: "ronanmint", // Ronan
    message: [{ text: "just won a " }, { text: "Vault drop", accent: "gold" }],
    pos: BOTTOM_MID,
    at: 15,
  },
  {
    persona: "ashbuilds", // Ash
    message: [{ text: "just went live in a " }, { text: "Space", accent: "green" }],
    pos: BOTTOM_RIGHT,
    at: 17.5,
  },
  {
    persona: "tobimakes", // Tobi
    message: [{ text: "just aped into " }, { text: "$BONK", accent: "green" }],
    pos: TOP_LEFT,
    at: 20,
  },
  {
    persona: "kirawave", // Kira
    message: [{ text: "just sold a Diamond for " }, { text: "$47K", accent: "value" }],
    pos: BOTTOM_LEFT,
    at: 22.5,
  },
  {
    persona: "junodelta", // Juno
    message: [{ text: "just bought " }, { text: "$GOAT", accent: "green" }],
    pos: BOTTOM_MID,
    at: 25,
  },
  {
    persona: "shippingdaily", // Maya
    message: [{ text: "just joined the " }, { text: PRESALES_SURFACED ? "$RAKEN presale" : "$RAKEN launch", accent: "green" }],
    pos: BOTTOM_RIGHT,
    at: 27.5,
  },
];

/** Gold check = any badge that carries one (FOUNDER). Σ marker = any org
 *  affiliation (Delta Labs, Pump Collective). Data-driven so a badge change in
 *  mock-content.ts can't leave the landing showing a stale verification. */
function badgesOf(p: MockPersona) {
  return {
    goldCheck: p.badges.some((b) => b.goldCheck),
    sigma: p.badges.some((b) => b.kind === "ORG"),
  };
}

export function ActivityBubbles({ demo }: { demo: boolean }) {
  if (!demo) return null;

  return (
    <>
      {BUBBLES.map((b, i) => {
        const persona = getPersonaByHandle(b.persona);
        // A typo'd handle silently drops the bubble rather than rendering an
        // @handle that exists nowhere else in the demo.
        if (!persona) return null;
        const { goldCheck, sigma } = badgesOf(persona);

        return (
          <div
            key={i}
            aria-hidden
            className={styles.bubble}
            style={{ position: "absolute", zIndex: 5, animationDelay: `${b.at}s`, ...b.pos }}
          >
            <div className="inline-flex items-center gap-[9px] whitespace-nowrap rounded-[8px] border border-[#303035] bg-[#1a1a1e]/90 py-[7px] pl-[7px] pr-[13px] shadow-[0_12px_28px_-12px_rgba(0,0,0,0.75)] backdrop-blur-sm">
              <Image
                src={persona.avatarUrl}
                alt=""
                width={30}
                height={30}
                className="h-[30px] w-[30px] shrink-0 rounded-[6px] bg-[#26262c] object-cover"
              />
              <span className="flex flex-col leading-[1.3]">
                <span className="flex items-center gap-1 text-[12.5px] font-bold text-white">
                  @{persona.username}
                  {goldCheck && <VerifiedCheck size={14} />}
                  {sigma && <SigmaBadge size={14} />}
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
        );
      })}
    </>
  );
}
