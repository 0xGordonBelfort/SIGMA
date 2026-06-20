# Vault NFT reveal videos

Drop the three animated tier videos here. When a player wins a tier in **The Vault**
(the Scan Chamber on `/diamonds`), the matching video plays — muted and looping — in
place of the placeholder diamond. "Nothing" and reduced-motion keep the placeholder.

## Expected files

Drop in **either** WebM or MP4 — the player tries `.webm` first, then `.mp4`, and
falls back to the placeholder diamond if neither is present:

```
gold.webm   or  gold.mp4
blue.webm   or  blue.mp4
green.webm  or  green.mp4
```

No code changes are needed when you add the files — the paths are already wired in
`src/lib/diamonds/tiers.ts` (the `video` field per tier: `/diamonds/vault/{tier}`).

The chamber keeps showing the placeholder diamond until a clip can actually play, so a
file that is missing, still loading, blocked from autoplaying, or present-but-undecodable
(corrupt or an unsupported codec) degrades gracefully to the placeholder — never a blank.

## Tips

- For best cross-browser coverage, ship **both** `.webm` (VP9/AV1 — supports
  transparency) **and** `.mp4` (H.264 — required for Safari, which can't decode most
  WebM). Shipping both also avoids a harmless 404 probe for the missing format.
- Transparent backgrounds are fine — they composite over the chamber's dark green glow.
- Square (1:1) renders fit the chamber best; non-square clips are letterboxed
  (`object-contain`, never cropped).
- Keep them short and light — a 2–4s seamless loop, ideally under ~2 MB each.
