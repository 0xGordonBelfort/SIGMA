"use client";

// What the two round buttons of the phone's bottom bar open: a drawer each (BottomMobileNav).
//
// Founder, 2026-12-30: "I want to simplify/ modify the Dex button. Hit the sigma dex button and
// a drawer pops up with DEX, Marketplace, Liquidity Pools. Same thing with the plus butto[n]. In
// the right, make it a drawer that has create token, create thesis, create post and Go Live."
//
// Until then the Sigma button opened the page it showed, held it opened a stack of five round
// buttons, and the plus had a stack of its own. Perps and thesis markets, which were in the
// first, are tabs of the DEX, and Swap stands beside the pools.

import { useRouter } from "next/navigation";
import { Droplet, Rocket } from "lucide-react";
import { ThesisMarketGlyph } from "@/components/icons/ThesisMarketGlyph";
import f from "@/components/profile/phone/funds.module.css";
import { Way } from "@/components/profile/phone/Way";
import { useThesisCompose } from "@/components/thesis/ThesisComposeContext";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { DEX_HOME_EVENT, DEX_VIEW_EVENT, askHomeView, type DexView } from "./dexView";
import { DEX_ON_PHONE } from "./phoneDex";
import s from "./bottomNav.module.css";

export type NavDrawer = "dex" | "create";

export function NavDrawers({ open, onCompose, onClose }: { open: NavDrawer; onCompose: () => void; onClose: () => void }) {
  const router = useRouter();
  const thesis = useThesisCompose();
  /** The page may be up already, on another of its tabs: it hears where it is to go. */
  const page = (view: DexView, href: string) => {
    window.dispatchEvent(new CustomEvent<DexView>(DEX_VIEW_EVENT, { detail: view }));
    router.push(href);
  };
  const dex = () => {
    askHomeView("dex");
    // A homepage that is up turns to it by itself.
    if (window.dispatchEvent(new Event(DEX_HOME_EVENT, { cancelable: true }))) router.push(DEX_ON_PHONE);
  };
  const then = (go: () => void) => () => {
    onClose();
    go();
  };
  return (
    <>
      {open === "dex" ? (
        <ChartSheet title="Sigma" onClose={onClose} wide>
          <div className={f.ways}>
            <Way mark={<SigmaMark size={27} />} name="DEX" onClick={then(dex)} />
            <Way mark={<span className={s.gem}><DiamondGlyph size={21} glow={false} /></span>} name="Marketplace" onClick={then(() => page("market", "/diamonds"))} />
            <Way mark={<Droplet size={21} strokeWidth={1.9} className={s.drop} />} name="Liquidity Pools" onClick={then(() => page("swap", "/swap"))} />
          </div>
        </ChartSheet>
      ) : (
        <ChartSheet title="Create" onClose={onClose} wide>
          <div className={f.ways}>
            <Way mark={<Rocket size={21} strokeWidth={1.9} />} name="Create Token" onClick={then(() => router.push("/create"))} />
            {thesis ? <Way mark={<ThesisMarketGlyph size={21} strokeWidth={1.9} />} name="Create Thesis" onClick={then(() => thesis.openThesis())} /> : null}
            <Way mark={<Pencil />} name="Create Post" onClick={then(onCompose)} />
            <Way mark={<Mic />} name="Go Live" onClick={then(() => router.push("/streams/new"))} />
          </div>
        </ChartSheet>
      )}
      <ScrollLock />
    </>
  );
}

function Pencil() {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 20h4L19.2 8.8a2.1 2.1 0 0 0-3-3L5 17z" />
      <path d="M14.5 7.5l2 2" />
    </svg>
  );
}

function Mic() {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21M9 21h6" />
    </svg>
  );
}
