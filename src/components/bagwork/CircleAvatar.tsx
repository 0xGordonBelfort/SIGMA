// Bag Work — circular profile picture. The shared <Avatar> primitive is a
// rounded *square* via an inline borderRadius that Tailwind's `rounded-full`
// can't override (documented in CreateClipModal), so — following that same
// precedent — we render the image directly for a clean circle. The no-image
// fallback is a transparent circle (ring + initial), never a solid block.
import Image from "next/image";
import { cn } from "@/lib/utils";

export function CircleAvatar({
  src,
  alt,
  size = 34,
  className,
}: {
  src?: string | null;
  alt: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center overflow-hidden bg-transparent ring-1 ring-ink-700",
        className
      )}
      style={{ width: size, height: size, borderRadius: 9999 }}
    >
      {src ? (
        <Image src={src} alt={alt} width={size} height={size} className="h-full w-full object-cover" />
      ) : (
        <span className="font-bold text-ink-300" style={{ fontSize: size * 0.4 }}>
          {alt.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
