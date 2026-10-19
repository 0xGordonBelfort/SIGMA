"use client";

// Tv2AdPanel — the top-right panel (#1).
//   • DEFAULT: an ad carousel that rotates the founder-uploaded media (videos +
//     images). Videos autoplay muted and advance when they end; images dwell,
//     then it wraps around and loops. Dots let you jump.
//   • LIVE OVERRIDE: if the token's creator is currently in a Live Space with a
//     VIDEO stream, the ad is replaced by the creator's live camera feed via the
//     app's real HostCameraPreview (LiveKit). Driven by useLiveRooms(mint,
//     creator) — creatorLive + the creator's room with media === "video".
// On this mock preview the placeholder mint isn't live, so the carousel shows;
// the override activates for a real token whose creator is live on camera.

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Radio } from "lucide-react";
import { useLiveRooms, type LiveRoom } from "@/components/launchpad/useLiveRooms";
import { useIsTokenCreator } from "./useIsTokenCreator";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";

const HostCameraPreview = dynamic(
  () =>
    import("@/components/post/HostCameraPreview").then((m) => ({
      default: m.HostCameraPreview,
    })),
  { ssr: false }
);

const AD_CARD = "rounded-2xl border border-[#232723] bg-[#151815]";
function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export interface AdMedia {
  type: "video" | "image";
  src: string;
  poster?: string;
  title: string;
  sponsor: string;
}

/** Rotating founder-media carousel (the default state). `goLiveHref`, when set
 *  (viewer IS the token creator), shows a "Go Live" chip that opens the Create
 *  Live Space flow pre-tagged to this token + creator wallet. */
function AdCarousel({ media, goLiveHref }: { media: AdMedia[]; goLiveHref?: string | null }) {
  const [idx, setIdx] = useState(0);
  const cur = media[idx] ?? media[0];
  const advance = () => setIdx((i) => (i + 1) % media.length);
  useEffect(() => {
    if (!cur || media.length <= 1) return;
    // Images dwell ~5.5s; videos advance on "ended" but cap at 22s as a fallback.
    const ms = cur.type === "image" ? 5500 : 22000;
    const t = window.setTimeout(advance, ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, media.length]);

  // NO MEDIA — every real token. TradeViewV2 passes TV2_DEMO_ADS only for the
  // demo mint and `[]` for everything else, so this branch is what the route
  // this panel was built for actually renders. It used to return a bare
  // ~163px bordered box: no copy, and — because it returned BEFORE the
  // carousel's chrome — no Go Live chip either, so the creator-only entry
  // point never mounted on a real token. Say what the box is, and keep the
  // chip.
  if (!cur)
    return (
      <div
        className={cx(
          AD_CARD,
          "relative flex h-full min-h-[130px] items-center justify-center p-3"
        )}
      >
        {goLiveHref && (
          <a
            href={goLiveHref}
            className="absolute right-3 top-3 z-10 flex items-center gap-1.5 rounded-md bg-red-600/90 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white backdrop-blur-sm transition hover:bg-red-500"
          >
            <Radio size={10} /> Go Live
          </a>
        )}
        <span className="text-center text-[11.5px] font-medium text-[#5f665f]">
          No sponsored placements for this token yet.
        </span>
      </div>
    );
  return (
    <div className={cx(AD_CARD, "group relative h-full min-h-[130px] overflow-hidden p-0")}>
      {cur.type === "video" ? (
        <video
          key={cur.src}
          src={cur.src}
          poster={cur.poster}
          autoPlay
          muted
          playsInline
          onEnded={advance}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={cur.src}
          src={cur.src}
          alt=""
          className="absolute inset-0 h-full w-full object-cover transition duration-[6000ms] ease-out group-hover:scale-[1.04]"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
      <span className="absolute left-3 top-3 rounded-md bg-black/55 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-white/85 backdrop-blur-sm">
        Ad
      </span>
      {/* Creator-only: verified via the user's Privy wallet(s). Opens the Create
          Live Space flow pre-tagged so "I am the Creator" is auto-linked (#1). */}
      {goLiveHref && (
        <a
          href={goLiveHref}
          className="absolute right-3 top-3 z-10 flex items-center gap-1.5 rounded-md bg-red-600/90 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white backdrop-blur-sm transition hover:bg-red-500"
        >
          <Radio size={10} /> Go Live
        </a>
      )}
      <div className="absolute inset-x-3.5 bottom-3">
        <div className="max-w-[78%] text-[14px] font-bold leading-tight text-white">
          {cur.title}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-white/70">
          <span>Sponsored</span>
          <span className="h-1 w-1 rounded-full bg-white/40" />
          <span>{cur.sponsor}</span>
        </div>
      </div>
      {media.length > 1 && (
        <div className="absolute bottom-3 right-3 flex items-center gap-1">
          {media.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Show ad ${i + 1}`}
              onClick={() => setIdx(i)}
              className={cx(
                "h-1.5 rounded-full transition-all",
                i === idx ? "w-4 bg-white" : "w-1.5 bg-white/40 hover:bg-white/70"
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The creator's LIVE video feed, replacing the ad. */
function LiveOverride({ room }: { room: LiveRoom }) {
  const hostName = room.host.displayName ?? room.host.username ?? "Creator";
  const { openRoom } = useLiveRoom();
  return (
    <div className={cx(AD_CARD, "relative h-full min-h-[130px] overflow-hidden p-0")}>
      {/* blurred host avatar behind the camera — shows until the LiveKit track attaches */}
      {room.host.avatarUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={room.host.avatarUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full scale-110 object-cover blur-md"
        />
      )}
      {room.roomName && (
        <div className="absolute inset-0">
          <HostCameraPreview
            streamId={room.streamId}
            roomName={room.roomName}
            initialHostIdentity={null}
            initialHostCameraOn
            enabled
          />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
      <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-md bg-red-600/90 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white backdrop-blur-sm">
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-70" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
        </span>
        Live
      </span>
      {/* Opens the v2 room over this view. A plain link here was a full page
          load into the standalone room route, dropping the trade view and
          every bit of in-memory state. hostUserId lets the creator, watching
          their own token, land in their room as its host. */}
      <button
        type="button"
        onClick={() =>
          openRoom(room.streamId, {
            surface: "modal",
            meta: {
              title: room.title,
              hostUserId: room.host.id,
              hostUsername: room.host.username ?? undefined,
              hostName,
              hostAvatarUrl: room.host.avatarUrl,
              listenerCount: room.listeners,
            },
          })
        }
        className="absolute inset-x-3.5 bottom-3 flex items-center gap-2 text-left"
      >
        {room.host.avatarUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={room.host.avatarUrl}
            alt=""
            className="h-8 w-8 shrink-0 rounded-lg object-cover ring-1 ring-white/20"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-bold text-white">{hostName} is live</div>
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/70">
            <Radio size={11} className="text-green-300" /> {room.listeners} watching · Tap to
            watch
          </div>
        </div>
      </button>
    </div>
  );
}

export default function Tv2AdPanel({
  mint,
  creator,
  creatorWallet,
  ticker,
  adMedia,
}: {
  mint: string;
  creator: string;
  creatorWallet: string;
  ticker: string;
  adMedia: AdMedia[];
}) {
  const live = useLiveRooms(mint, creator);
  // Is the SIGNED-IN user the token creator (any of their Privy/connected wallets)?
  const isCreator = useIsTokenCreator(creatorWallet);
  const creatorRoom = live.rooms.find((r) => r.streamId === live.creatorStreamId);
  // Live-creator override: the creator is live AND their space is a VIDEO stream.
  if (live.creatorLive && creatorRoom && creatorRoom.media === "video") {
    return <LiveOverride room={creatorRoom} />;
  }
  const goLiveHref = isCreator
    ? `/streams/new?tagMint=${encodeURIComponent(mint)}&tagHandle=${encodeURIComponent(
        creator
      )}&tagTicker=${encodeURIComponent(ticker)}&creatorWallet=${encodeURIComponent(
        creatorWallet
      )}`
    : null;
  return <AdCarousel media={adMedia} goLiveHref={goLiveHref} />;
}
