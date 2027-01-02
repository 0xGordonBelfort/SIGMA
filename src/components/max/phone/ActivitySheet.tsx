"use client";

// What a model did: everything that was said yes to, newest first.

import { useCallback, useEffect, useState } from "react";
import { ago } from "@/components/alerts/phone/alerts";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { EmptyList } from "@/components/ui/EmptyList";
import type { Activity, ModelId } from "@/lib/max/agent/types";
import { cn } from "@/lib/utils";
import { chartOn } from "./chartOn";
import { CoinRow } from "./CoinRow";
import m from "./max.module.css";
import { ModelMark } from "./ModelMark";
import { outcomeOf } from "./turn";
import { activityOf } from "./useMax";

export function ActivitySheet({ model, onChart, onBack, onClose }: { model: ModelId; onChart: (on: ChartOf) => void; onBack: () => void; onClose: () => void }) {
  const [all, setAll] = useState<Activity["actions"] | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const again = useCallback(() => {
    setAll(null);
    setRound((n) => n + 1);
  }, []);
  useEffect(() => {
    let here = true;
    activityOf(model).then(
      (got) => here && setAll(got),
      () => here && setAll("failed")
    );
    return () => {
      here = false;
    };
  }, [model, round]);
  const now = Date.now();
  return (
    <ChartSheet title="Activity" onBack={onBack} onClose={onClose} wide>
      {all === null ? (
        <WaitingRows rows={4} />
      ) : all === "failed" ? (
        <ReadAgain onAgain={again} />
      ) : all.length === 0 ? (
        <EmptyList words="Nothing yet" />
      ) : (
        <div>
          {all.map((a) => {
            const on = a.coin ? chartOn({ ...a.coin, name: a.coin.symbol }) : null;
            const at = Date.parse(a.at);
            return (
              <div key={a.id} className={cn(a.state === "failed" && m.past)}>
                <CoinRow
                  on={on}
                  mark={<ModelMark model={a.model} />}
                  name={a.title}
                  under={a.state === "working" ? "On its way" : outcomeOf(a)}
                  right={<span className={m.when}>{Number.isFinite(at) ? ago(at, now) : null}</span>}
                  onChart={onChart}
                />
              </div>
            );
          })}
        </div>
      )}
    </ChartSheet>
  );
}
