// Maps a /streams view-model card into the inputs LaunchDetailModal needs, so a
// card or hero click can open the canonical live room (the Trading View / Full
// Video / Voice Chat modal that carries the bonding-curve + launchpad UI).
//
// Token streams pass their real mint/ticker/market-cap so the Trading View
// chart + swap + bonding bar key on the real token. Token-less content streams
// get a minimal synthesized FakeSigmaLaunch (the modal's launch-dependent
// surfaces all render safely on zeros — ATH/sparkline/format helpers guard
// empty/zero) and open in Video/Voice with Trading View hidden.
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { DetailViewMode } from "@/components/launchpad/LaunchDetailModal";
import type { LiveStreamCardVM } from "@/lib/streams/liveTypes";

/** A stream surfaces a tradable token → Trading View is available for it. */
export function streamHasToken(s: LiveStreamCardVM): boolean {
  return s.token != null;
}

/** Which view the live room opens in:
 *   • token present AND creator enabled Show-Trading-View-by-default → "trading"
 *   • otherwise VIDEO → "video", AUDIO → "voice".
 * Even a token stream opens in video/voice when the creator opted out, so a
 * normal content stream (podcast, etc.) never forces Trading View on viewers. */
export function initialModeFor(s: LiveStreamCardVM): DetailViewMode {
  if (streamHasToken(s) && s.showTradingViewDefault) return "trading";
  return s.mode === "VIDEO" ? "video" : "voice";
}

/** Build the FakeSigmaLaunch LaunchDetailModal renders from a stream card. */
export function streamToLaunch(s: LiveStreamCardVM): FakeSigmaLaunch {
  const token = s.token;
  const ticker = token?.ticker ?? s.host.username.slice(0, 6).toUpperCase();
  return {
    mint: token?.mint ?? `stream:${s.id}`,
    ticker,
    name: token?.name ?? s.title,
    emoji: s.mode === "VIDEO" ? "🎥" : "🎙️",
    // The face shown in the live frame: real token art → host PFP → cover graphic.
    imageUrl: token?.imageUrl ?? s.host.avatarUrl ?? s.backgroundUrl ?? null,
    tagline: "",
    creator: s.host.username,
    kind: "fair",
    phase: "live",
    // Token-less streams carry zero economics — every consumer guards zeros.
    priceUsd: 0,
    change24h: 0,
    marketCapUsd: token?.marketCapUsd ?? 0,
    volumeUsd24h: 0,
    holders: 0,
    raisedSol: null,
    graduationSol: 85, // Solana GRADUATION_SOL_THRESHOLD; 116 was never either chain's figure
    chartSeries: [],
    launchedAt: s.startedAt ?? new Date().toISOString(),
    isLive: s.isLive !== false,
    liveMode: s.mode === "VIDEO" ? "video" : "audio",
    // Point the modal's SuperChat / host actions at the real stream room.
    activeStreamId: s.id,
  };
}
