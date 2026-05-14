"use client";

import { Video, Mic } from "lucide-react";
import { cn } from "@/lib/utils";

export function ModeToggle({
  mode,
  onChange,
  disabled,
}: {
  mode: "video" | "audio";
  onChange: (m: "video" | "audio") => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex bg-ink-800 border border-ink-600 rounded-full p-1">
      <button
        onClick={() => onChange("video")}
        disabled={disabled}
        className={cn(
          "h-8 px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition",
          mode === "video"
            ? "bg-white text-black"
            : "text-ink-300 hover:text-white"
        )}
      >
        <Video size={14} /> Video
      </button>
      <button
        onClick={() => onChange("audio")}
        disabled={disabled}
        className={cn(
          "h-8 px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition",
          mode === "audio"
            ? "bg-white text-black"
            : "text-ink-300 hover:text-white"
        )}
      >
        <Mic size={14} /> Audio
      </button>
    </div>
  );
}
