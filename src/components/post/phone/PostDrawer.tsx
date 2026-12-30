"use client";

// The phone's Create Post: a drawer of the same glass as Create Thesis (token/phone/ThesisDrawer).
// Founder, 2026-12-30: "can you redesign the creat[e] post modal, I feel like we can make it
// bette[r]". CreatePostModal has everything it does (drafts, uploads, the way back that never
// loses a post); this is how it looks under 1024px.
//
// The words come first: the reader's picture, a box with no frame around it, the keyboard up as it
// opens. Under them the pictures, in a row that can be swiped. Then one slide. What is left of the
// 500 letters is a ring that fills, with a figure only near its end.
//
// And, from the founder's words of the same day (PostParts): one of the reader's own positions,
// which makes the post a thesis, and "$TICKER", which tags a chart.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronLeft, ImagePlus, TrendingUp, X } from "lucide-react";
import { useIdleWarm, warmableLazy } from "@/components/dock/warmableLazy";
import { LayerRoot } from "@/components/profile/phone/layerRoot";
import { theReader } from "@/components/profile/phone/reader";
import { tagBeing, withSign, withTag, type Written } from "@/components/token/phone/cashtag";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import page from "@/components/token/phone/phoneToken.module.css";
import t from "@/components/token/phone/phoneTrade.module.css";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { PickSheet } from "@/components/token/phone/TabSheets";
import { useSeen } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import s from "./postDrawer.module.css";
import type { HeldPick } from "./sendHeld";

const parts = () => import("./PostParts");
const PickPosition = warmableLazy(parts, (m) => m.PickPosition);
const PositionIn = warmableLazy(parts, (m) => m.PositionIn);
const TagList = warmableLazy(parts, (m) => m.TagList);

/** The count is written out from here. */
const NEAR = 20;

export type Reach = "EVERYONE" | "SUBSCRIBERS";

export interface PostDrawerProps {
  title: string;
  ask: string;
  body: string;
  most: number;
  onBody: (words: string) => void;
  media: readonly { preview: string; kind: "image" | "video" }[];
  mostMedia: number;
  onPick: (files: FileList | null) => void;
  onDrop: (at: number) => void;
  /** What it quotes, as the timeline will show it. */
  quoted?: ReactNode;
  /** The reader's own position in it: it is a thesis then. */
  held: HeldPick | null;
  /** Absent where there can be none: a post that quotes something. */
  onHeld?: (held: HeldPick | null) => void;
  /** Null where everybody is the only choice. */
  reach: Reach | null;
  onReach: (to: Reach) => void;
  /** Something is written, or attached. */
  dirty: boolean;
  ready: boolean;
  posting: boolean;
  saving: boolean;
  said: string | null;
  onPost: () => void;
  /** Closing it with something written asks first. */
  asking: boolean;
  onKeep: () => void;
  onDraft: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function PostDrawer(d: PostDrawerProps) {
  const router = useRouter();
  const [pick, setPick] = useState(false);
  const [holding, setHolding] = useState(false);
  const [caret, setCaret] = useState(0);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useIdleWarm([PickPosition.warm, PositionIn.warm, TagList.warm]);
  const { room, top } = useSeen();
  const me = theReader();
  const left = d.most - d.body.length;
  const tag = tagBeing(d.body, caret);
  /** Something stands right under the words. */
  const brief = tag !== null || d.held !== null;
  // The box grows with its words.
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [d.body, brief]);
  /** Words that are put in for the reader, with the box in hand to go on in. */
  const write = (w: Written) => {
    if (w.text.length > d.most) return;
    flushSync(() => {
      d.onBody(w.text);
      setCaret(w.caret);
    });
    box.current?.focus();
    box.current?.setSelectionRange(w.caret, w.caret);
  };
  return createPortal(
    <div ref={setRoot} className={s.root} style={{ bottom: room, top }}>
      <div className={s.scrim} onClick={d.onClose} aria-hidden="true" />
      <section className={cn(t.glass, s.sheet)} role="dialog" aria-modal="true" aria-label={d.title}>
        <div className={t.glassHandle} aria-hidden="true" />
        <div className={s.head}>
          <button type="button" aria-label="Close" onClick={d.onClose} className={s.back}>
            <ChevronLeft size={20} strokeWidth={2.4} aria-hidden="true" />
          </button>
          <h2>{d.title}</h2>
          {d.reach !== null ? (
            <button type="button" className={s.reach} aria-haspopup="dialog" onClick={() => setPick(true)}>
              {d.reach === "EVERYONE" ? "Everyone" : "Subscribers"}
              <ChevronDown size={14} strokeWidth={2.4} aria-hidden="true" />
            </button>
          ) : null}
          {!d.dirty && !d.quoted ? (
            <button
              type="button"
              className={s.drafts}
              onClick={() => {
                d.onClose();
                // Once its own mark on the way back is gone (CreatePostModal).
                window.setTimeout(() => router.push("/drafts"), 80);
              }}
            >
              Drafts
            </button>
          ) : null}
        </div>

        <div className={s.scroll}>
          <div className={s.write}>
            <Avatar src={me?.avatarUrl} alt={me?.username ?? ""} size={40} />
            <textarea
              ref={box}
              autoFocus
              rows={brief ? 1 : 3}
              maxLength={d.most}
              value={d.body}
              onChange={(e) => {
                d.onBody(e.target.value);
                setCaret(e.target.selectionStart);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              placeholder={d.ask}
              aria-label={d.title}
              className={cn(s.words, brief && s.brief)}
            />
          </div>
          {tag ? <TagList.Component typed={tag.typed} onPick={(ticker) => write(withTag(d.body, tag.at, caret, ticker))} /> : null}
          {d.held && d.onHeld ? <PositionIn.Component position={d.held.position} onOut={() => d.onHeld?.(null)} /> : null}
          {d.quoted ? <div className={s.quoted}>{d.quoted}</div> : null}
          {d.media.length > 0 ? (
            <ul className={cn(s.media, d.media.length === 1 && s.mediaOne)}>
              {d.media.map((m, at) => (
                <li key={m.preview}>
                  {m.kind === "video" ? (
                    <video src={m.preview} controls playsInline muted />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.preview} alt="" />
                  )}
                  <button type="button" aria-label="Remove" onClick={() => d.onDrop(at)}>
                    <X size={15} strokeWidth={2.6} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {d.said ? (
          <p role="alert" className={s.said}>
            {d.said}
          </p>
        ) : null}
        <div className={s.tools}>
          <button type="button" className={s.pictures} aria-label="Add a photo or a video" disabled={d.media.length >= d.mostMedia} onClick={() => files.current?.click()}>
            <ImagePlus size={23} strokeWidth={1.9} aria-hidden="true" />
          </button>
          {d.onHeld ? (
            // A thesis is everybody's to read.
            <button type="button" className={s.add} aria-haspopup="dialog" disabled={d.reach === "SUBSCRIBERS"} onClick={() => setHolding(true)}>
              <TrendingUp size={15} strokeWidth={2.3} aria-hidden="true" />
              Position
            </button>
          ) : null}
          <button type="button" className={s.add} onClick={() => write(withSign(d.body, box.current?.selectionStart ?? d.body.length))}>
            <span className={s.sign} aria-hidden="true">
              $
            </span>
            Tag a chart
          </button>
          <input
            ref={files}
            type="file"
            accept="image/*,video/*"
            multiple
            hidden
            onChange={(e) => {
              d.onPick(e.target.files);
              e.target.value = "";
            }}
          />
          {d.body ? <Ring share={d.body.length / d.most} left={left <= NEAR ? left : null} /> : null}
        </div>
        <SlideToConfirm
          label={d.posting ? "Posting\u2026" : d.ready ? "Slide to post" : "Post"}
          side="buy"
          ready={d.ready && !d.saving}
          busy={d.posting}
          onConfirm={d.onPost}
          onBlockedTap={() => box.current?.focus()}
        />
      </section>
      {pick ? (
        <PickSheet<Reach>
          title="Who sees it"
          options={[
            { key: "EVERYONE", label: "Everyone" },
            { key: "SUBSCRIBERS", label: "Subscribers" },
          ]}
          value={d.reach ?? "EVERYONE"}
          onPick={d.onReach}
          onClose={() => setPick(false)}
        />
      ) : null}
      {holding && root ? (
        <LayerRoot value={root}>
          <PickPosition.Component
            onPick={(held) => {
              d.onHeld?.(held);
              setHolding(false);
            }}
            onClose={() => setHolding(false)}
          />
        </LayerRoot>
      ) : null}
      {d.asking ? (
        <ChartSheet title="Keep this post?" onClose={d.onKeep}>
          <button type="button" className={page.cardRow} disabled={d.saving} onClick={d.onDraft}>
            <span className={page.rowLabel} style={{ marginLeft: 0 }}>
              {d.saving ? "Saving\u2026" : "Save to drafts"}
            </span>
          </button>
          <button type="button" className={page.cardRow} disabled={d.saving} onClick={d.onDelete}>
            <span className={page.rowLabel} style={{ marginLeft: 0, color: "#fb7185" }}>
              Delete
            </span>
          </button>
          {d.said ? <p className={s.said}>{d.said}</p> : null}
        </ChartSheet>
      ) : null}
      <ScrollLock />
    </div>,
    document.body
  );
}

const R = 10;
const ROUND = 2 * Math.PI * R;

/** How much of the room for words is used. */
function Ring({ share, left }: { share: number; left: number | null }) {
  return (
    <span className={cn(s.ring, left !== null && s.ringNear)}>
      {left}
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r={R} fill="none" stroke="#262a26" strokeWidth="2.4" />
        <circle
          cx="12"
          cy="12"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray={`${ROUND * Math.min(1, share)} ${ROUND}`}
          transform="rotate(-90 12 12)"
        />
      </svg>
    </span>
  );
}
