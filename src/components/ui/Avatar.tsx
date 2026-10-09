// Square rounded-corner avatars — Sigma's signature look.
//
// RADIUS RATIO 0.12 (was 0.18, founder 2026-10-08): the square graphics
// read too rounded against the reference art. Same ~0.65 the whole corner
// scale took in tailwind.config.ts, so a classed tile and a computed one
// still agree at the same size.
import Image from "next/image";
import { cn } from "@/lib/utils";

interface AvatarProps {
  src?: string | null;
  alt: string;
  size?: number;
  className?: string;
}

export function Avatar({ src, alt, size = 40, className }: AvatarProps) {
  return (
    <div
      className={cn(
        "avatar-square bg-ink-700 flex items-center justify-center overflow-hidden",
        className
      )}
      style={{ width: size, height: size, borderRadius: Math.max(5, size * 0.12) }}
    >
      {src ? (
        <Image
          src={src}
          alt={alt}
          width={size}
          height={size}
          className="object-cover w-full h-full"
        />
      ) : (
        <span className="text-white font-bold" style={{ fontSize: size * 0.4 }}>
          {alt.slice(0, 1).toUpperCase()}
        </span>
      )}
    </div>
  );
}
