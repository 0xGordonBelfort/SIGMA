// Square rounded-corner avatars — Sigma's signature look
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
      style={{ width: size, height: size, borderRadius: Math.max(8, size * 0.18) }}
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
