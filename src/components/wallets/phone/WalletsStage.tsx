"use client";

// Where the drawing stands (app/wallets-preview): a timeline with a private
// trade on it, and the button that opens the wallets.

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ChevronLeft, Wallet } from "lucide-react";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { Pills } from "@/components/rewards/phone/parts";
import s from "@/components/rewards/phone/rewards.module.css";
import { SeenByAnybody, SeenByASubscriber } from "./PrivateTrade";
import { WalletsDrawing, type WalletView } from "./Wallets";
import w from "./wallets.module.css";

const VIEWS: readonly WalletView[] = ["list", "new", "main", "bot", "private"];

export function WalletsStage() {
  const params = useSearchParams();
  const asked = VIEWS.find((v) => v === params.get("open")) ?? null;
  const [open, setOpen] = useState<WalletView | null>(asked);
  const [who, setWho] = useState<"in" | "out">(params.get("as") === "everyone" ? "out" : "in");
  return (
    <div className={s.root}>
      <PhoneGround />
      <header className={s.top}>
        <button type="button" className={s.round} aria-label="Back" onClick={() => window.history.back()}>
          <ChevronLeft size={21} strokeWidth={2.4} />
        </button>
        <button type="button" className={s.round} aria-label="Wallets" aria-haspopup="dialog" onClick={() => setOpen("list")}>
          <Wallet size={17} strokeWidth={2.1} />
        </button>
      </header>
      <div className={s.scroll}>
        <div className={w.stageTop}>
          <Pills
            label="Who is looking"
            options={[
              { key: "in", label: "A subscriber" },
              { key: "out", label: "Everyone else" },
            ]}
            value={who}
            onPick={setWho}
          />
        </div>
        <div className={w.stage}>{who === "in" ? <SeenByASubscriber /> : <SeenByAnybody />}</div>
      </div>
      {open ? <WalletsDrawing first={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
