"use client";

// The wallets that Maxx's models trade with, on the Wallet page: the rows of his own list
// (max/phone/ModelsSheet), and a tap opens the same card, with the money in it and the ways in and
// out. Fetched only for an account that has him.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { ModelMark } from "@/components/max/phone/ModelMark";
import { ModelsSheet } from "@/components/max/phone/ModelsSheet";
import { shortUsd } from "@/components/max/phone/turn";
import { opened, readModels, setHands, useMax } from "@/components/max/phone/useMax";
import { Door, warmDoor } from "@/components/post/phone/door";
import type { Held } from "@/components/profile/phone/book";
import { cardOf } from "@/components/profile/phone/chartOf";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { APP_LABEL } from "@/lib/connected-apps/providers";
import { useHands } from "@/lib/max/agent/hands";
import type { ModelCard, ModelId } from "@/lib/max/agent/types";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { Group } from "./SettingsFrame";
import s from "./settings.module.css";

function Row({ card: { model, connected, wallet, rules, paused }, onOpen }: { card: ModelCard; onOpen: () => void }) {
  const under = !wallet ? null : !connected ? "Not connected" : paused ? "Paused" : rules ? `${shortUsd(rules.positionUsd)} a position · ${shortUsd(rules.dayLossUsd)} a day` : null;
  return (
    <button type="button" className={cn(s.row, s.model)} aria-haspopup="dialog" onClick={onOpen}>
      <span className={cn(s.mark, s.tile, s.logo)} aria-hidden="true">
        <ModelMark model={model} />
      </span>
      <span className={s.pickWords}>
        <span className={cn(s.pickName, "block")}>{APP_LABEL[model]}</span>
        {under ? <span className={s.pickUnder}>{under}</span> : null}
      </span>
      <span className={cn(s.holds, !wallet && s.begins)}>{wallet ? (wallet.usd === null ? "—" : money(wallet.usd)) : connected ? "Set up" : "Connect"}</span>
      <ChevronRight className={s.chevron} size={18} aria-hidden="true" />
    </button>
  );
}

/** One model's card, as his drawer opens it: what is on its way there is asked after while it is up. */
function Opened({ model, onClose }: { model: ModelId; onClose: () => void }) {
  const [chart, setChart] = useState<Held | null>(null);
  useEffect(() => opened(), []);
  const openChart = useCallback((on: Held) => {
    warmDoor(on.assetClass === "PERP");
    setChart(on);
  }, []);
  const door = useMemo(() => (chart ? cardOf(chart) : null), [chart]);
  return (
    <>
      <ModelsSheet first={model} hidden={chart !== null} onChart={openChart} onClose={onClose} />
      {door ? <Door.Component ask={door} onGone={() => setChart(null)} /> : null}
      <ScrollLock />
    </>
  );
}

export function ModelWallets() {
  const hands = useHands();
  const { models } = useMax();
  const [open, setOpen] = useState<ModelId | null>(null);
  const close = useCallback(() => setOpen(null), []);
  useEffect(() => setHands(hands), [hands]);
  useEffect(() => void readModels(), []);
  // Nothing stands here until they are read: a page that is there already doesn't wait for them.
  if (!models) return null;
  return (
    <>
      <Group name="Maxx AI">
        {models.models.map((card) => (
          <Row key={card.model} card={card} onOpen={() => setOpen(card.model)} />
        ))}
      </Group>
      {open ? <Opened model={open} onClose={close} /> : null}
    </>
  );
}
