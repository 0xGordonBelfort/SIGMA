"use client";

import { useState } from "react";
import { useHomeRow, type HomePills, type HomeRowState } from "@/components/feed/home/HomeRow";

/** The row of pills, on the one the address or a button asked for until another is
 *  picked. What was asked for is not kept. */
export function useRowAt<K extends string>(kept: string, pills: HomePills<K>, first: K | null): HomeRowState<K> {
  const row = useHomeRow(kept, pills);
  const [asked, setAsked] = useState(first);
  if (asked === null) return row;
  return {
    pill: asked,
    starred: false,
    pick: (next) => {
      setAsked(null);
      row.pick(next);
    },
    star: () => {
      setAsked(null);
      row.star();
    },
  };
}
