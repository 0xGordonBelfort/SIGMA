"use client";

// MarketChatAccess — ONE truth for "what does the chat icon open?" for
// CREATOR-FRONTED subjects (founder 2026-08-23) — prediction markets AND
// pre-sales share the exact branching, via the subject-generic
// CreatorChatBody/CreatorChatSheet (the market-typed wrappers below
// delegate to them; the pre-sale modal + Discover cards mount them with
// the launch's own subject):
//
//   creator HAS a Frat  → that Frat's LIVE chat (the real ChatRoom engine,
//                         the same room /sq mounts) behind a JOIN wall —
//                         and behind the founder's SUBSCRIBE paywall first
//                         when the frat is subscriberGated.
//   creator has NO Frat → the subject's plain COMMENT section — the same
//                         ChatRoom engine on the subject's comments key
//                         (`m-<marketId>` for markets, `p-<mint>` for a
//                         pre-sale), so the timeline and the modal
//                         read/write ONE room and stay in sync.
//
// Honesty, kept current — the three claims that used to sit here were all
// overtaken by shipped work:
//   • The frats API EXISTS (src/app/api/frats). Frat membership on this
//     surface is still resolved locally; the subscriber grant likewise, and
//     the wall still says nothing is charged.
//   • Comments ARE server-persisted, by src/app/api/rooms/[roomKey]/messages.
//     The chat store's local layer is now the FALLBACK, not the mechanism.
//   • A pre-sale's comments key is `p-<mint>`, not `c-<mint>`. It pointed at
//     the launch's token-gated community room, which 403'd every pre-sale
//     buyer — their purchase is escrowed, so they hold none of the token —
//     and ChatRoom reads a 403 as "no backend" and drops to device-local
//     storage. Everyone typed into their own browser and the "ONE room" above
//     was false wherever it mattered most.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Lock, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { ChatRoom } from "@/components/chat/ChatRoom";
import type { ChatAuthorVM } from "@/lib/chat/store";
import { fratFoundedBy, type FratVM } from "@/lib/frats/demo";
import { PERSONAS, getPersonaByHandle } from "@/lib/mock-content";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";

/** The frat this creator FOUNDED, or null — the branching key. Frats
 *  resolve from the demo cohort, so only a viewer whose demo switch is on
 *  gets the frat branch; switch-off always lands on the comments room. */
export function useCreatorFrat(
  handle: string | null | undefined
): FratVM | null {
  const demo = useDemoMode();
  return useMemo(
    () => (handle ? fratFoundedBy(handle, demo) : null),
    [handle, demo]
  );
}

/* ── The frat branch: join wall (+ subscribe paywall) over the REAL room ── */

function FratChatGate({ frat }: { frat: FratVM }) {
  const founder = frat.members.find((m) => m.founder) ?? frat.members[0];
  const gated = !!frat.subscriberGated;
  const [joined, setJoined] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  useEffect(() => {
    try {
      setJoined(localStorage.getItem(`sigma:frat-joined:${frat.id}`) != null);
      setSubscribed(localStorage.getItem(`sigma:frat-sub:${frat.id}`) != null);
    } catch {
      /* localStorage unavailable */
    }
  }, [frat.id]);
  const subscribe = useCallback(() => {
    // Demo grant — no charge, said plainly (on a phone it reads as any other
    // subscription: these frats are the demo cohort's alone). The real
    // creator-subs checkout slots in here once frats carry a live paywall
    // product.
    setSubscribed(true);
    try {
      localStorage.setItem(`sigma:frat-sub:${frat.id}`, "1");
    } catch {
      // localStorage unavailable: the grant lasts for this visit.
    }
    flashItemToast(
      phoneLayoutNow() ? `Subscribed to @${founder.handle}.` : `Subscribed to @${founder.handle} — demo, nothing charged.`
    );
  }, [frat.id, founder.handle]);
  const join = useCallback(() => {
    if (gated && !subscribed) {
      flashItemToast(`Subscribe to @${founder.handle} first.`);
      return false;
    }
    setJoined(true);
    try {
      localStorage.setItem(`sigma:frat-joined:${frat.id}`, "1");
    } catch {
      // localStorage unavailable: the join lasts for this visit.
    }
    flashItemToast(`Joined ${frat.name}`);
    return true;
  }, [frat.id, frat.name, gated, subscribed, founder.handle]);

  // The /sq room-key rule verbatim (FratRoom): syn-* keeps its s- key.
  const roomKey = frat.id.startsWith("syn-") ? `s-${frat.id}` : `sq-${frat.id}`;
  const cast = useMemo<ChatAuthorVM[]>(
    () =>
      frat.members.slice(0, 6).map((m) => ({
        handle: m.handle,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
      })),
    [frat.members]
  );
  const unlocked = joined && (!gated || subscribed);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-testid="market-chat-frat">
      <ChatRoom
        key={roomKey}
        roomKey={roomKey}
        roomName={frat.name}
        cast={cast}
        // useCreatorFrat resolves from the demo cohort alone, which has no
        // server frats: the room is the local layer at once.
        backendless
        joinGate={{ joined: unlocked, busy: false, onJoin: async () => join() }}
      />
      {!unlocked && (
        <div
          className="absolute inset-0 z-40 overflow-hidden"
          data-testid="market-chat-frat-wall"
          onClick={(e) => e.stopPropagation()}
        >
          {/* The token chat drawer's lock grammar, verbatim. */}
          <div
            aria-hidden
            className="absolute inset-0 scale-110 bg-gradient-to-br from-green-500/15 via-ink-800 to-ink-950 blur-2xl"
          />
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" />
          <div className="relative flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-green-400/50 bg-green-400/10 text-green-300">
              <Lock size={17} />
            </span>
            <div className="text-[14px] font-extrabold text-white">
              This is @{founder.handle}&apos;s Frat
            </div>
            <p className="max-w-[34ch] text-[12px] font-semibold text-ink-300">
              {frat.name} — {frat.tagline}.{" "}
              {gated
                ? "Subscribe to the founder, then join to enter the live chat."
                : "Join to enter the live chat."}
            </p>
            <div className="flex w-full max-w-[250px] flex-col gap-1.5">
              {gated && (
                <div className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-left">
                  <span
                    className={cn(
                      "inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full",
                      subscribed
                        ? "bg-green-500/20 text-green-300"
                        : "bg-white/10 text-ink-400"
                    )}
                  >
                    <Check size={11} strokeWidth={3} />
                  </span>
                  <span className="min-w-0 flex-1 text-[11px] font-bold leading-tight text-white">
                    Subscribe to @{founder.handle}
                    <span className="block text-[9.5px] font-semibold text-ink-400">
                      {subscribed ? "Requirement met" : "This Frat is subscriber-only"}
                    </span>
                  </span>
                  {!subscribed && (
                    <button
                      type="button"
                      onClick={subscribe}
                      data-testid="market-chat-frat-subscribe"
                      className="inline-flex h-7 shrink-0 items-center rounded-lg bg-green-500 px-2.5 text-[11px] font-bold text-black transition hover:bg-green-400"
                    >
                      Subscribe
                    </button>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => void join()}
                disabled={gated && !subscribed}
                data-testid="market-chat-frat-join"
                className={cn(
                  "inline-flex h-9 w-full items-center justify-center rounded-lg text-[12px] font-bold transition",
                  gated && !subscribed
                    ? "cursor-not-allowed bg-ink-700 text-ink-500"
                    : "bg-green-500 text-black hover:bg-green-400"
                )}
              >
                Join {frat.name}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── The generic subject: everything the branching needs ──────────────── */

/** What CreatorChatBody/Sheet need to know about ANY creator-fronted
 *  subject (market, pre-sale, …). The chat store keys rooms by
 *  commentsRoomKey, so two surfaces passing the same key genuinely sync. */
export interface CreatorChatSubject {
  /** The FRAT branch key — the founder's handle (null → comments). */
  creatorHandle: string | null;
  creatorAvatarUrl?: string | null;
  /** Comments room key — `m-<marketId>` for markets, `p-<mint>` for a
   *  pre-sale. Every surface passing the SAME key reads one room, which is the
   *  point of the field.
   *
   *  ⚠️ NOT `c-<mint>`. This said so for both producers, and it was the
   *  instruction that produced the bug: c-<mint> is the launch's token-gated
   *  COMMUNITY room, which 403s every pre-sale buyer (their purchase is
   *  escrowed, so they hold none of the token) and drops ChatRoom onto
   *  device-local storage with nothing surfaced. Worse, one dock binding fed
   *  both this field and the gated community ChatRoom mount, so "fixing" it in
   *  place removed that room's server-side gate. Two rooms, two keys. */
  commentsRoomKey: string;
  /** Room name shown by ChatRoom's chrome. Default "Comments". */
  commentsRoomName?: string;
  /** The sheet's fallback title when the creator has no frat — the
   *  market question / the launch name. */
  sheetTitle: string;
}

const marketChatSubject = (m: LivePredictionCardData): CreatorChatSubject => ({
  creatorHandle: m.createdBy?.username ?? null,
  creatorAvatarUrl: m.createdBy?.avatarUrl ?? null,
  commentsRoomKey: `m-${m.id}`,
  sheetTitle: m.question,
});

/* ── The comment branch: ONE room per subject, every surface in sync ───── */

function CommentsRoom({ subject }: { subject: CreatorChatSubject }) {
  // DELIBERATE: no joinGate — comments are open (the prediction grammar,
  // founder-approved). The server agrees now rather than only the client:
  // the rooms API treats `m-` and `p-` keys as open to any signed-in user,
  // which is what makes this mount honest. It used to mount a pre-sale on
  // `c-<mint>`, the token-gated COMMUNITY room, so "the comments door is
  // simply the ungated one" was true of this component and false of the
  // server — everyone but the launch creator got 403 and silently wrote to
  // their own device.
  const creator = subject.creatorHandle;
  // The community chat's cast recipe: creator voice first, then personas.
  const cast = useMemo<ChatAuthorVM[]>(() => {
    const persona = creator ? getPersonaByHandle(creator) : null;
    return [
      {
        handle: creator ?? "creator",
        displayName: creator ? `@${creator}` : "Creator",
        avatarUrl: persona?.avatarUrl ?? subject.creatorAvatarUrl ?? null,
      },
      ...PERSONAS.filter((p) => p.username !== creator)
        .slice(0, 5)
        .map((p) => ({
          handle: p.username,
          displayName: p.displayName,
          avatarUrl: p.avatarUrl,
        })),
    ];
  }, [creator, subject.creatorAvatarUrl]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="market-chat-comments">
      <ChatRoom
        key={subject.commentsRoomKey}
        roomKey={subject.commentsRoomKey}
        roomName={subject.commentsRoomName ?? "Comments"}
        cast={cast}
      />
    </div>
  );
}

/* ── The branched body + the timeline's sheet ──────────────────────────── */

/** What the chat icon opens for ANY creator-fronted subject — the
 *  branching in one place: frat wall/live chat, else the comments room. */
export function CreatorChatBody({ subject }: { subject: CreatorChatSubject }) {
  const frat = useCreatorFrat(subject.creatorHandle);
  return frat ? <FratChatGate frat={frat} /> : <CommentsRoom subject={subject} />;
}

/** Market-typed wrapper — the original API, byte-identical behavior. */
export function MarketChatBody({ market }: { market: LivePredictionCardData }) {
  return <CreatorChatBody subject={marketChatSubject(market)} />;
}

/** The timeline / For You / profile bubbles' 💬 target: a centered sheet
 *  hosting the SAME branched body the semi-expanded modal's drawer mounts
 *  (it replaced the ExpandedMarketModal open — markets have no fully
 *  expanded view under the 2026-08-23 modal rules; pre-sale Discover
 *  cards mount it too — pre-sales have no full modal either). */
export function CreatorChatSheet({
  subject,
  onClose,
}: {
  subject: CreatorChatSubject;
  onClose: () => void;
}) {
  const frat = useCreatorFrat(subject.creatorHandle);
  const founder = frat?.members.find((m) => m.founder);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[220] flex items-center justify-center p-4" data-testid="market-chat-sheet">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
        tabIndex={-1}
      />
      <div className="relative flex h-[min(640px,85vh)] w-[420px] max-w-full flex-col overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-900/95 shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)]">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-800/60 px-3 py-2">
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[13px] font-extrabold text-white">
              {frat ? frat.name : subject.sheetTitle}
            </div>
            <div className="truncate text-[10.5px] font-bold text-ink-400">
              {frat ? (
                <>
                  Frat chat
                  {founder ? (
                    <>
                      {" · "}
                      <span className="text-amber-300">@{founder.handle}</span>
                    </>
                  ) : null}
                </>
              ) : (
                "Comments"
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat"
            title="Close"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        </div>
        <CreatorChatBody subject={subject} />
      </div>
    </div>,
    document.body
  );
}

/** Market-typed wrapper — the original API, byte-identical behavior. */
export function MarketChatSheet({
  market,
  onClose,
}: {
  market: LivePredictionCardData;
  onClose: () => void;
}) {
  return <CreatorChatSheet subject={marketChatSubject(market)} onClose={onClose} />;
}
