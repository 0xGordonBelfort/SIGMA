"use client";

// Client half of /creator-subs-preview — the phase-3 state gallery:
//   1. Settings card (CreatorSubsCard) in its four states
//   2. The subscribe checkout modal (open one state at a time)
//   3. A gated post (locked wall) vs the subscribed view (pill)
//   4. The subscribers-only live-room lock overlay
// All REAL components with demo/mock props; nothing mutates.
import { useState } from "react";
import { CreatorSubsCard } from "@/app/(app)/settings/CreatorSubsCard";
import {
  CreatorSubscribeModal,
  type CreatorSubscribeDemo,
} from "@/components/creator-subs/CreatorSubscribeModal";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import { SubscriberGateOverlay } from "@/components/streams/LiveKitAudioWrapper";

const AUTHOR = {
  id: "u-creator",
  username: "degenqueen",
  displayName: "Degen Queen",
  avatarUrl: null,
};

const BASE_POST: PostCardData = {
  id: "post-1",
  body: "Alpha drop: the next three launches I'm aping into, with entries + exits. Full breakdown below 🧵",
  type: "PHOTO",
  createdAt: new Date(Date.now() - 2 * 3600e3).toISOString(),
  author: AUTHOR,
  media: [
    {
      id: "m1",
      url: "",
      thumbnailUrl: null,
      kind: "image",
      width: 1200,
      height: 675,
    },
  ],
  counts: { likes: 128, comments: 34, bookmarks: 22, reposts: 9 },
  viewer: { liked: false, bookmarked: false, reposted: false },
};

const GATED_POST: PostCardData = {
  ...BASE_POST,
  body: null, // redacted server-side
  audience: "SUBSCRIBERS",
  gated: true,
  gate: { priceUsd: 5 },
};

const SUBSCRIBED_POST: PostCardData = {
  ...BASE_POST,
  id: "post-2",
  audience: "SUBSCRIBERS",
  gated: false,
  media: [],
};

const SETTINGS_STATES = [
  {
    label: "Not entitled (no badge)",
    demo: {
      migrated: true,
      entitled: false,
      enabled: false,
      priceUsd: null,
      subscriberCount: 0,
      estMonthlyNetUsd: 0,
    },
  },
  {
    label: "Entitled · off",
    demo: {
      migrated: true,
      entitled: true,
      enabled: false,
      priceUsd: 5,
      subscriberCount: 0,
      estMonthlyNetUsd: 0,
    },
  },
  {
    label: "Enabled · 41 subscribers",
    demo: {
      migrated: true,
      entitled: true,
      enabled: true,
      priceUsd: 5,
      subscriberCount: 41,
      estMonthlyNetUsd: 190.65, // 41 × $4.65 (93% of $5)
    },
  },
  {
    label: "Pre-migration (coming online soon)",
    demo: {
      migrated: false,
      entitled: true,
      enabled: false,
      priceUsd: null,
      subscriberCount: 0,
      estMonthlyNetUsd: 0,
    },
  },
];

const MODAL_STATES: { label: string; demo: CreatorSubscribeDemo }[] = [
  { label: "Idle (new sub)", demo: { state: "idle", priceUsd: 5 } },
  { label: "Renewal", demo: { state: "idle", priceUsd: 5, renewal: true } },
  { label: "Success", demo: { state: "success", priceUsd: 5 } },
];

export function CreatorSubsPreviewClient() {
  const [openModal, setOpenModal] = useState<number | null>(null);

  return (
    <div className="min-h-screen bg-black px-6 py-8 space-y-10">
      <div>
        <h1 className="text-xl font-extrabold text-white mb-1">
          Creator subscriptions — state gallery
        </h1>
        <p className="text-[12px] text-ink-400">
          Real components, demo data, nothing mutates. Fee math shown is
          server-quoted (93/7 at 700 bps).
        </p>
      </div>

      {/* 1 · Settings card states */}
      <section>
        <h2 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-400 mb-3">
          Settings card
        </h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl">
          {SETTINGS_STATES.map(({ label, demo }) => (
            <div key={label}>
              <div className="text-[11px] font-bold uppercase tracking-wider text-ink-500 mb-1.5">
                {label}
              </div>
              <CreatorSubsCard demo={demo} />
            </div>
          ))}
        </div>
      </section>

      {/* 2 · Subscribe modal states (one at a time — it's a portal) */}
      <section>
        <h2 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-400 mb-3">
          Subscribe checkout modal
        </h2>
        <div className="flex gap-2">
          {MODAL_STATES.map((s, i) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setOpenModal(i)}
              className="h-9 px-3.5 rounded-lg border border-ink-600 text-[12px] font-bold text-white hover:bg-white/[0.06] transition"
            >
              Open: {s.label}
            </button>
          ))}
        </div>
        {openModal != null && (
          <CreatorSubscribeModal
            creator={{ username: "degenqueen", displayName: "Degen Queen" }}
            open
            onClose={() => setOpenModal(null)}
            demo={MODAL_STATES[openModal].demo}
          />
        )}
      </section>

      {/* 3 · Gated vs subscribed post */}
      <section>
        <h2 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-400 mb-3">
          Subscriber-only post — locked vs subscribed view
        </h2>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 max-w-5xl">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-ink-500 mb-1.5">
              Non-subscriber (redacted + lock wall)
            </div>
            <div className="rounded-2xl border border-ink-700 bg-ink-900/40">
              <PostCard post={GATED_POST} />
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-ink-500 mb-1.5">
              Subscriber / author (readable + pill)
            </div>
            <div className="rounded-2xl border border-ink-700 bg-ink-900/40">
              <PostCard post={SUBSCRIBED_POST} />
            </div>
          </div>
        </div>
      </section>

      {/* 4 · Subscribers-only live-room overlay */}
      <section>
        <h2 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-400 mb-3">
          Subscribers-only live room (join gate)
        </h2>
        <div className="relative w-full max-w-[520px] h-[280px] rounded-2xl overflow-hidden border border-ink-700">
          {/* Mock room cover under the REAL overlay */}
          <div className="absolute inset-0 bg-gradient-to-br from-green-900/60 via-ink-900 to-black" />
          <div className="absolute bottom-3 left-4 text-[13px] font-bold text-white/70">
            Degen Queen&apos;s Alpha Room · LIVE
          </div>
          <SubscriberGateOverlay
            username="degenqueen"
            priceUsd={5}
            onSubscribeClick={() => setOpenModal(0)}
          />
        </div>
      </section>
    </div>
  );
}
