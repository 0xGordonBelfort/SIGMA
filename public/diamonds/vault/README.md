# Vault NFT reveal videos

`gold.mp4`, `blue.mp4`, `green.mp4` — the per-tier reveal clips for **The Vault**
(the Scan Chamber on `/diamonds`). When a player wins a tier, the matching clip plays
(muted, looping) in place of the placeholder diamond. "Nothing" and reduced-motion keep
the placeholder.

These are **H.264 .mp4, square 600×600, no audio, ~0.4–0.8 MB each**. The gem is
**centered and normalized to the same size across all three tiers** (the source masters
framed each gem at a different zoom). Each is a faceted gem on a black background, which
blends into the chamber's dark surface, so the clip reads as just the gem + its glow.

## Replacing a clip

Just overwrite the file — no code changes needed (paths are wired in
`src/lib/diamonds/tiers.ts`, the `video` field: `/diamonds/vault/{tier}`). The player
tries `.mp4` then `.webm`, and the chamber keeps the placeholder diamond until a clip can
actually play — so a missing, still-loading, autoplay-blocked, or undecodable file
degrades gracefully to the placeholder, never a blank.

When making new clips, match the shipped ones for consistency:

- **Codec: H.264 (`.mp4`).** ⚠️ Do NOT ship HEVC/H.265 — Chrome, Firefox, and most
  Android can't decode it (only Safari can). The masters here were HEVC and had to be
  transcoded. (A VP9 `.webm` also works and is tried as a fallback, but for these
  black-background clips H.264 came out smaller, so we ship mp4 only.)
- **Square (1:1), gem centered, same on-screen size across tiers** — only the color
  should differ. Dark/black background blends into the chamber.
- No audio; a short seamless loop; keep each well under ~1 MB.

### Normalize + encode recipe (ffmpeg)

Measure each gem's box with `cropdetect`, then scale so the gem is a uniform width and
crop a square centered on it:

```
ffmpeg -i master.mov -vf cropdetect=24:2:0 -f null -        # → crop=W:H:X:Y per tier
ffmpeg -i master.mov -an \
  -vf "scale=iw*S:ih*S,crop=600:600:X0:Y0,format=yuv420p" \
  -c:v libx264 -crf 32 -preset slow -pix_fmt yuv420p -movflags +faststart  out.mp4
```

where `S = 430 / gemWidth`, and `X0,Y0` center the 600×600 crop on the scaled gem.
