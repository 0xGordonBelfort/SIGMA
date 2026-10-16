/** The X (formerly Twitter) brand logo. lucide ships the legacy bird and its
 *  plain `X` is a close/cross glyph, not the brand mark — so we draw the
 *  current X ourselves. Inherits color via currentColor.
 *
 *  Lives in icons/ because the profile header's X-authorization button uses
 *  it too, and it was born inside TerminalTokenRow (a ~1900-line component
 *  with the whole terminal row graph behind it). That file re-exports this
 *  one, so every existing call site is unchanged.
 */
export function XLogo({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      focusable="false"
    >
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
