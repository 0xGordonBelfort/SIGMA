// Gold verification checkmark — displayed for the founder and for paid
// organizations (the X-style "gold for orgs" treatment).
//
// Design notes:
//   - Symmetric 12-lobe scalloped shield path (the classic "verified" silhouette)
//   - Solid gold gradient (top-down) for depth without losing contrast at small sizes
//   - White checkmark with rounded caps + heavy stroke for legibility at 12–14px
//   - shapeRendering="geometricPrecision" to keep edges crisp on retina
//   - useId() for the gradient ID so multiple instances on the same page
//     each get a guaranteed-unique reference. The previous shared
//     `sigma-gold-${size}` id collided whenever two badges of the same
//     size rendered together, and the duplicate-id resolution in some
//     browsers caused the gradient to not paint — leaving the shield
//     silhouette filled with the path's default (which read as a
//     plain dark/gray check).
//   - Fallback solid `#F0B41C` fill on the path itself so even if a
//     browser fails to resolve the gradient reference, the shield
//     stays gold instead of falling back to currentColor / black.
"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

interface VerifiedCheckProps {
  size?: number;
  className?: string;
  /** Tooltip / accessible label */
  title?: string;
}

export function VerifiedCheck({
  size = 16,
  className,
  title = "Verified",
}: VerifiedCheckProps) {
  // Per-instance gradient id — collision-free across SSR + client
  // hydration thanks to React's useId. Sanitized with a prefix so
  // it always begins with a letter (CSS selectors and SVG id refs
  // both prefer a leading letter).
  const reactId = useId();
  const gradId = `sigma-gold-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <span
      className={cn("inline-flex items-center justify-center align-middle", className)}
      style={{ width: size, height: size, lineHeight: 0 }}
      title={title}
      aria-label={title}
    >
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        xmlns="http://www.w3.org/2000/svg"
        shapeRendering="geometricPrecision"
        aria-hidden
        // `display: block` kills the default inline-baseline gap and
        // prevents the SVG from inheriting any unwanted color from a
        // text-color parent before the gradient takes over.
        style={{ display: "block", color: "#F0B41C" }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFD24A" />
            <stop offset="55%" stopColor="#F0B41C" />
            <stop offset="100%" stopColor="#C8870A" />
          </linearGradient>
        </defs>
        {/* Scalloped shield — solid gold fill as the visible base
            (so the badge is gold even if the gradient ref fails),
            with the gradient layered on top via a second draw. */}
        <path
          fill="#F0B41C"
          d="M22.5 12c0-1.58-.88-2.95-2.15-3.6.15-.43.24-.9.24-1.4 0-2.21-1.71-4-3.82-4-.47 0-.92.08-1.34.25C14.82 1.92 13.51 1 12 1s-2.82.92-3.44 2.25C8.14 3.08 7.69 3 7.22 3 5.11 3 3.4 4.79 3.4 7c0 .5.08.97.24 1.4C2.38 9.05 1.5 10.42 1.5 12s.88 2.95 2.15 3.6c-.15.43-.24.9-.24 1.4 0 2.21 1.71 4 3.82 4 .47 0 .92-.08 1.34-.25C9.18 22.08 10.49 23 12 23s2.82-.92 3.44-2.25c.42.17.87.25 1.34.25 2.11 0 3.82-1.79 3.82-4 0-.5-.08-.97-.24-1.4 1.27-.65 2.15-2.02 2.15-3.6z"
        />
        <path
          fill={`url(#${gradId})`}
          d="M22.5 12c0-1.58-.88-2.95-2.15-3.6.15-.43.24-.9.24-1.4 0-2.21-1.71-4-3.82-4-.47 0-.92.08-1.34.25C14.82 1.92 13.51 1 12 1s-2.82.92-3.44 2.25C8.14 3.08 7.69 3 7.22 3 5.11 3 3.4 4.79 3.4 7c0 .5.08.97.24 1.4C2.38 9.05 1.5 10.42 1.5 12s.88 2.95 2.15 3.6c-.15.43-.24.9-.24 1.4 0 2.21 1.71 4 3.82 4 .47 0 .92-.08 1.34-.25C9.18 22.08 10.49 23 12 23s2.82-.92 3.44-2.25c.42.17.87.25 1.34.25 2.11 0 3.82-1.79 3.82-4 0-.5-.08-.97-.24-1.4 1.27-.65 2.15-2.02 2.15-3.6z"
        />
        {/* Bold white checkmark with rounded caps for crisp readability */}
        <path
          d="M7.7 12.4 L10.6 15.3 L16.4 8.9"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
