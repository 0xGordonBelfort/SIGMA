"use client";

// A collection's page that the server could not read: its Back, and another try.

import { ChevronLeft } from "lucide-react";
import look from "@/components/token/phone/phoneToken.module.css";
import { ReadAgain } from "@/components/token/phone/TabParts";

export function Lost({ onAgain, onClose }: { onAgain: () => void; onClose: () => void }) {
  return (
    <div className={look.root}>
      <div className={look.scroll}>
        <div className={look.top} style={{ height: "auto" }}>
          <div className={look.bar}>
            <button type="button" className={look.back} aria-label="Back" onClick={onClose}>
              <ChevronLeft size={22} strokeWidth={2.6} />
            </button>
          </div>
        </div>
        <ReadAgain onAgain={onAgain} />
      </div>
    </div>
  );
}
