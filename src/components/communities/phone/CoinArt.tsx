import { CommunityArt } from "@/components/communities/CommunityArt";
import { demoExtrasFor } from "@/lib/communities/demo";
import s from "./community.module.css";

/** A coin's picture, and where it has none the one the desktop paints for it. */
export function CoinArt({ ticker, imageUrl, size }: { ticker: string; imageUrl: string | null; size: number }) {
  const { motif, hue } = demoExtrasFor(ticker);
  return (
    <span className={s.art} style={{ width: size, height: size, borderRadius: Math.round(size * 0.26) }} aria-hidden="true">
      <CommunityArt ticker={ticker} motif={motif} hue={hue} imageUrl={imageUrl} tag="tile" loading="eager" />
    </span>
  );
}
