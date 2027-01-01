"use client";

// Development only: what ClaimPane holds for a wallet with a part, with no wallet and no chain.

import { useState } from "react";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";

export function PracticeClaim() {
  const [is, setIs] = useState<"ready" | "going" | "claimed">("ready");
  if (is === "claimed") return <p>Claimed.</p>;
  return (
    <div className="[--slide-end:10px] [--slide-words:15px]">
      <SlideToConfirm
        label={is === "going" ? "Claiming…" : "Slide to claim 12,400"}
        side="buy"
        ready
        busy={is === "going"}
        onConfirm={() => {
          setIs("going");
          setTimeout(() => setIs("claimed"), 600);
        }}
      />
    </div>
  );
}
