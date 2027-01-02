"use client";

// May a stock be bought from where this person is? Asked only while the region switch
// is on, and once for a whole visit. The server decides again on the order itself:
// this only lets the button say it before an amount is typed.

import { useEffect, useState } from "react";
import { STOCKS_REGION_GATE } from "./region";

let asked: Promise<boolean> | null = null;

function ask(): Promise<boolean> {
  return (asked ??= fetch("/api/stocks/pools/region")
    .then(async (res) => ((await res.json()) as { allowed?: boolean }).allowed !== false)
    .catch(() => {
      // No answer is not a refusal: the order is still asked about. The next stock asks again.
      asked = null;
      return true;
    }));
}

export function useStocksHere(): boolean {
  const [here, setHere] = useState(true);
  useEffect(() => {
    if (STOCKS_REGION_GATE === "off") return;
    let on = true;
    void ask().then((allowed) => {
      if (on) setHere(allowed);
    });
    return () => {
      on = false;
    };
  }, []);
  return here;
}
