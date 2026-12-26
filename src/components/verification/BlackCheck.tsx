/** MAXX AI's badge: a black seal with a white outline and a white check.
 *
 *  Founder, 2026-12-25: "18$ matrix badge. 49$ Maxx ai … we give them black
 *  check white outline, white check. And make the gold [tier] a VC round
 *  affiliate badge. Something we can expand later."
 *
 *  The gold check's own silhouette (VerifiedCheck), drawn in by half its outline
 *  so the two stand the same size beside a name. */
export function BlackCheck({ size = 16, title = "MAXX AI" }: { size?: number; /** Empty where the words beside it already say it. */ title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className="inline-block shrink-0 align-middle"
      shapeRendering="geometricPrecision"
      role={title ? "img" : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <path
        transform="translate(12 12) scale(0.925) translate(-12 -12)"
        d="M22.5 12c0-1.58-.88-2.95-2.15-3.6.15-.43.24-.9.24-1.4 0-2.21-1.71-4-3.82-4-.47 0-.92.08-1.34.25C14.82 1.92 13.51 1 12 1s-2.82.92-3.44 2.25C8.14 3.08 7.69 3 7.22 3 5.11 3 3.4 4.79 3.4 7c0 .5.08.97.24 1.4C2.38 9.05 1.5 10.42 1.5 12s.88 2.95 2.15 3.6c-.15.43-.24.9-.24 1.4 0 2.21 1.71 4 3.82 4 .47 0 .92-.08 1.34-.25C9.18 22.08 10.49 23 12 23s2.82-.92 3.44-2.25c.42.17.87.25 1.34.25 2.11 0 3.82-1.79 3.82-4 0-.5-.08-.97-.24-1.4 1.27-.65 2.15-2.02 2.15-3.6z"
        fill="#000"
        stroke="#fff"
        strokeWidth={1.7}
        strokeLinejoin="round"
      />
      <path d="M7.9 12.35 10.65 15.1 16.2 9.05" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
