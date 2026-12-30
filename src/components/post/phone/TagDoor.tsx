"use client";

// From a "$TICKER" in somebody's words to its chart, over whatever they are read on.

import { useEffect, useState } from "react";
import { chartOfTag } from "@/components/token/phone/tagIndex";
import { useTags } from "@/components/token/phone/useTags";
import { toast } from "@/lib/ui/toast";
import { Door, warmDoor } from "./door";
import type { DoorAsk } from "./ThesisDoor";

export function TagDoor({ ticker, onGone }: { ticker: string; onGone: () => void }) {
  const { find, settled, failed } = useTags();
  const [ask, setAsk] = useState<DoorAsk | null>(null);
  useEffect(() => {
    warmDoor(false);
    warmDoor(true);
  }, []);
  // Once every list is in: the coin of that name on one of them is not the one before that.
  const ready = ask === null && (settled || failed);
  useEffect(() => {
    if (!ready) return;
    const on = find(ticker);
    if (on) return setAsk(chartOfTag(on));
    toast(failed ? "Couldn't open the chart. Try again." : `There's no chart for $${ticker}.`);
    onGone();
  }, [ready, failed, find, ticker, onGone]);
  return ask ? <Door.Component ask={ask} onGone={onGone} /> : null;
}
