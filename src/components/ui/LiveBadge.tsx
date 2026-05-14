// Sigma's LIVE indicator: hollow green border, glowing green text, and a
// blinking glowing green dot. Used in the live strip, stream cards, stream
// rooms — anywhere we surface a "currently live" state.
//
// Usage: <LiveBadge /> or <LiveBadge size="sm" />
import { cn } from "@/lib/utils";

interface LiveBadgeProps {
  size?: "sm" | "md";
  className?: string;
}

export function LiveBadge({ size = "sm", className }: LiveBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border bg-transparent uppercase font-bold tracking-wide",
        "border-green-400 text-green-400",
        size === "sm" ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-xs",
        className
      )}
      style={{
        textShadow: "0 0 6px rgba(74, 222, 128, 0.8)",
        boxShadow:
          "0 0 6px rgba(74, 222, 128, 0.45), inset 0 0 4px rgba(74, 222, 128, 0.25)",
      }}
    >
      <span
        className="rounded-full bg-green-400 animate-pulse"
        style={{
          width: size === "sm" ? 6 : 8,
          height: size === "sm" ? 6 : 8,
          boxShadow:
            "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
        }}
      />
      Live
    </span>
  );
}
