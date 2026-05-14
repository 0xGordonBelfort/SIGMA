import { cn } from "@/lib/utils";

export function Card({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-ink-600 bg-ink-800/40 backdrop-blur-sm",
        className
      )}
      {...props}
    />
  );
}
