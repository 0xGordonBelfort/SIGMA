"use client";

// The big LIVE space card used on the /streams Live tab.
//
// Pulled out of /streams/page.tsx (which is a server component) so
// it can read the MiniLive context and open the centered desktop
// live-room modal on click — same affordance the profile rail's
// `ProfileRailLiveCard` already uses. The modal can only resolve the
// mock/fake demo space pools, so real DB streams navigate to
// `/streams/{id}` instead.
//
// Visual chrome (LIVE pill, listener pill + audience stack, title,
// host row) lives inside this component — verbatim copy of what
// the previous inline article rendered, just with a hover white
// border that matches the rest of the app's cue-card hover state.

import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { Headphones } from "lucide-react";
import { useMiniLive } from "@/components/nav/MiniLiveContext";
import { isKnownDemoSpaceId } from "@/components/nav/DesktopLiveRoomModal";

interface AudiencePerson {
  id: string;
  username: string;
  avatarUrl: string | null;
}

interface Props {
  spaceId: string;
  title: string;
  backgroundUrl: string | null;
  primaryHost: { username: string; avatarUrl: string | null };
  listenerCount: number;
  audienceSample: AudiencePerson[];
}

export function LiveStreamCardLarge({
  spaceId,
  title,
  backgroundUrl,
  primaryHost,
  listenerCount,
  audienceSample,
}: Props) {
  const { setModalSpaceId } = useMiniLive();
  const router = useRouter();

  return (
    <button
      type="button"
      onClick={() => {
        if (isKnownDemoSpaceId(spaceId)) {
          setModalSpaceId(spaceId);
        } else {
          router.push(`/streams/${spaceId}`);
        }
      }}
      className="group block min-w-0 w-full text-left"
      aria-label={`Open ${title} — start listening`}
    >
      <article
        // `min-w-0` defends against grid items' default
        // `min-width: auto` so the card can't grow past its
        // column on mobile — without it the
        // `aspect-[16/9] + min-h-[280px]` combo can make the
        // card compute an intrinsic width from the height,
        // which then bleeds off the right edge.
        // Hover treatment:
        //   - 2px transparent border by default → flips to
        //     `border-white` on hover. Matches the cue-card
        //     hover style on every other surface (profile
        //     rail, /feed Live tab, Pump.Max sidebar).
        //   - Subtle scale + shadow lift kept from the prior
        //     inline article for the satisfying button feel.
        className="
          relative w-full aspect-[16/9] min-h-[280px]
          rounded-2xl overflow-hidden bg-black
          border-2 border-transparent
          transition-all duration-300 ease-out
          group-hover:border-white
          group-hover:scale-[1.01]
          group-hover:shadow-[0_0_60px_rgba(255,255,255,0.08),0_20px_50px_-15px_rgba(0,0,0,0.7)]
        "
        style={
          backgroundUrl
            ? {
                backgroundImage: `url(${backgroundUrl})`,
                backgroundSize: "cover",
                backgroundPosition: "center",
              }
            : undefined
        }
      >
        {/* Dark gradient — feather light at top so the LIVE pill
            keeps presence, heavy at the bottom where the dense
            title + host row live. */}
        <div
          className={
            backgroundUrl
              ? "absolute inset-0 bg-gradient-to-b from-black/40 via-black/30 to-black/90 pointer-events-none"
              : "absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900 pointer-events-none"
          }
        />

        {/* TOP ROW — LIVE pill (L) + listener pill + audience
            stack (R). Glassy backdrop-blur chips so they read on
            any photographic background. */}
        <div className="relative z-10 flex items-start justify-between gap-3 p-5 lg:p-6">
          <span
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-[11px] font-extrabold tracking-widest"
            style={{
              boxShadow:
                "0 0 10px rgba(74, 222, 128, 0.55), 0 0 18px rgba(74, 222, 128, 0.3)",
            }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
              style={{
                boxShadow:
                  "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
              }}
            />
            LIVE
          </span>
          <div className="shrink-0 flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-xs font-bold tabular-nums"
              title={`${listenerCount} ${listenerCount === 1 ? "listener" : "listeners"}`}
            >
              <Headphones size={13} />
              {listenerCount.toLocaleString()}
            </span>
            {audienceSample.length > 0 && (
              <div className="flex -space-x-2">
                {audienceSample.slice(0, 5).map((a, idx) => (
                  <Avatar
                    key={a.id}
                    src={a.avatarUrl}
                    alt={a.username}
                    size={28}
                    className={
                      "ring-2 ring-black" +
                      (idx >= 3 ? " hidden lg:block" : "")
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* BOTTOM BLOCK — anchored to the bottom edge so the
            title + host row sit where the gradient is heaviest. */}
        <div className="absolute inset-x-0 bottom-0 z-10 p-5 lg:p-6 space-y-4">
          <h3 className="text-2xl lg:text-3xl font-extrabold text-white leading-tight line-clamp-2 drop-shadow">
            {title}
          </h3>

          <div className="flex items-center gap-3 min-w-0">
            <Avatar
              src={primaryHost.avatarUrl}
              alt={primaryHost.username}
              size={44}
              className="ring-2 ring-black shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-white truncate drop-shadow">
                @{primaryHost.username}
              </div>
              <div className="text-[10px] uppercase tracking-widest font-extrabold text-ink-300">
                Host
              </div>
            </div>
          </div>
        </div>
      </article>
    </button>
  );
}
