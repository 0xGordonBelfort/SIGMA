// Inline parachute icon — drawn directly so we don't depend on a particular
// lucide-react release shipping ParachuteBox/Parachute. Kept stroked, white,
// and minimal to match the rest of the Sigma B&W aesthetic.
interface ParachuteIconProps {
  size?: number;
  className?: string;
  strokeWidth?: number;
}

export function ParachuteIcon({
  size = 48,
  className,
  strokeWidth = 1.6,
}: ParachuteIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-label="Airdrop"
      role="img"
    >
      {/* Canopy — semi-circle dome */}
      <path d="M4 22 A20 20 0 0 1 44 22" />
      {/* Vertical seam */}
      <path d="M24 4 L24 22" />
      {/* Two interior canopy seams */}
      <path d="M14 6.6 L18 22" />
      <path d="M34 6.6 L30 22" />
      {/* Bottom edge of canopy — three scallops */}
      <path d="M4 22 Q14 27 24 22 Q34 27 44 22" />
      {/* Suspension lines down to the payload box */}
      <path d="M4 22 L20 38" />
      <path d="M18 22 L22 38" />
      <path d="M30 22 L26 38" />
      <path d="M44 22 L28 38" />
      {/* Payload box */}
      <rect x="20" y="38" width="8" height="6" rx="1" />
    </svg>
  );
}
