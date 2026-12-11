// Brand-accurate-but-simplified wallet logos rendered as inline SVG so we
// don't ship raster images. Phantom = ghost on purple gradient; MetaMask =
// stylized orange fox-head silhouette.

interface LogoProps {
  size?: number;
  className?: string;
}

export function PhantomLogo({ size = 24, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Phantom"
      role="img"
    >
      <defs>
        <linearGradient id="phantomBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#534BB1" />
          <stop offset="100%" stopColor="#3B2D8B" />
        </linearGradient>
      </defs>
      {/* Rounded square purple background */}
      <rect width="64" height="64" rx="14" fill="url(#phantomBg)" />
      {/* Ghost body — semicircle dome with three rounded scallops at the bottom */}
      <path
        d="M14 32
           a18 18 0 1 1 36 0
           v14
           q-3 -4 -6 0
           q-3 4 -6 0
           q-3 -4 -6 0
           q-3 4 -6 0
           q-3 -4 -6 0
           Z"
        fill="#FFFFFF"
      />
      {/* Eyes */}
      <ellipse cx="26" cy="30" rx="2.6" ry="3.6" fill="#534BB1" />
      <ellipse cx="38" cy="30" rx="2.6" ry="3.6" fill="#534BB1" />
    </svg>
  );
}

export function MetaMaskLogo({ size = 24, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="MetaMask"
      role="img"
    >
      {/* Rounded square dark background — keeps the fox readable on any surface */}
      <rect width="64" height="64" rx="14" fill="#1A1A1A" />
      {/* Fox face — built from rough triangles in MetaMask brand colors */}
      {/* Outer ears */}
      <polygon points="14,16 22,30 18,16" fill="#E2761B" />
      <polygon points="50,16 42,30 46,16" fill="#E2761B" />
      {/* Forehead band */}
      <polygon points="22,30 32,22 42,30 38,40 26,40" fill="#E4761B" />
      {/* Cheeks */}
      <polygon points="22,30 26,40 22,46 16,40" fill="#F6851B" />
      <polygon points="42,30 38,40 42,46 48,40" fill="#F6851B" />
      {/* Eyes */}
      <rect x="24" y="32" width="5" height="3" rx="1" fill="#FFFFFF" />
      <rect x="35" y="32" width="5" height="3" rx="1" fill="#FFFFFF" />
      {/* Snout */}
      <polygon points="26,40 38,40 36,46 28,46" fill="#FFFFFF" />
      {/* Mouth tip */}
      <polygon points="28,46 36,46 32,50" fill="#763D16" />
    </svg>
  );
}

export function BackpackLogo({ size = 24, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Backpack"
      role="img"
    >
      {/* Rounded square dark background, like the MetaMask mark */}
      <rect width="64" height="64" rx="14" fill="#1A1A1A" />
      {/* Carry handle */}
      <path
        d="M25 17 a7 7 0 0 1 14 0 v3 h-4 v-3 a3 3 0 0 0 -6 0 v3 h-4 Z"
        fill="#E33E3F"
      />
      {/* Pack body */}
      <rect x="16" y="20" width="32" height="32" rx="9" fill="#E33E3F" />
      {/* Front pocket */}
      <rect x="22" y="36" width="20" height="10" rx="3" fill="#1A1A1A" opacity="0.35" />
    </svg>
  );
}

// Chain logos (Solana / Ethereum / Bitcoin / Dogecoin) live in
// `./ChainLogos.tsx` — that's the canonical source for the wallet
// dropdown + anywhere else the app needs a chain mark. This file
// stays focused on the Phantom / MetaMask wallet-software brand
// marks used in connect / pay flows.
