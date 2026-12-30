"use client";

// The Position screen: one holder's position as a card to share. Opened by
// "Share" in the holder's drawer (HolderDrawer.tsx).
//
// Founder, 2026-12-23, with FOMO's own screen for reference: "the shareable
// link for said PNL position and we want to mimic these exactly but the PNL
// will say sigma with our logo instead of fomo. All the button[s] and share
// li[nk]s should work as well." And, of the drawer's row that opens it: "PNL
// box needs to say 'share' with the share arrow icon just like the reference
// screen shot and that's what le[a]ds to the larger PNL card."
//
// Top to bottom, as the reference has it (holderDrawer.module.css has the
// measurements): the way out and "Position"; the card; Replay trade and its
// line; three switches for what the card shows; Share, Copy link, Copy image.
//
// ── THE CARD IS DRAWN TWICE, FROM ONE SET OF MEASUREMENTS ──
// What is LOOKED AT is PositionCardView: letters and shapes, as sharp as the
// phone can draw them (it has his words on that). What is HANDED OVER is the
// same card as a PNG, drawn by positionCard.ts on a canvas nobody sees
// (usePositionPicture), because a picture is the one thing a share sheet and
// a clipboard take.
//
// ── ONE SCREEN, NO SCROLLING ──
// Founder, 2026-12-23: "it all ha[s] to fit in one screen view, no scrolling
// down to see the other buttons". The reference is a native app with the
// whole screen; this is a page in a browser, which keeps part of the screen
// for its own bars. So the screen is laid out to the height it actually has:
// with room to spare, every gap is the reference's own; with less, the gaps
// close up together, each down to a least it may not pass; and only when even
// those do not fit does the card itself get narrower. Nothing is ever below
// the fold.
//
// ── WHAT EACH CONTROL DOES ──
//   Replay trade   draws the card's chart again from its start, each buy and
//                  sell landing as the line reaches it and the gain counted
//                  as it stood at that moment (holderPosition.positionAt). A
//                  tap while it runs ends it.
//   PnL ($)        hides the dollars: the gain reads as its percent alone and
//                  "Invested" leaves the card
//   Buy/Sell       hides the trades' marks on the chart
//   Ref code       hides the sharer's referral line, and leaves their code
//                  off the link too
//   Timeline       from a position's drawer (profile/phone/PositionDrawer):
//                  the card on the reader's own timeline
//   Share          the phone's own share sheet, with the card as a picture
//                  and the link; where a phone will not share a picture, the
//                  link alone; where it has no share sheet, the link is copied
//   Copy link      copies the link. A real holder's leads to the page of
//                  their position (app/position/[mint]/[owner]), drawn the
//                  way the card was left here: with its dollars hidden if
//                  they were hidden, and so on. A sample holder (the viewer's
//                  Demo switch) is nobody's position, so that link is the
//                  token's.
//   Copy image     copies the card as a picture; where a page has no picture
//                  clipboard (one not served securely has none), the picture
//                  is downloaded instead, and the toast says which happened
//
// ── THE REFERRAL LINE ──
// The code on the card is the SHARER's own, as the reference's is.
// EVERY ACCOUNT HAS ONE. Founder, 2026-12-23, asked whether every account
// should get a referral code on its card or only the accounts the referral
// programme has unlocked (Matrix or a Delta badge): "Yes every account gets a
// referral code".
//   what is printed   the sharer's @handle. Sign-up takes a handle as a code
//                     (lib/referral.ts resolveReferrer, used by the sign-up
//                     bootstrap), and a handle can be read off a picture.
//   what the link     the account's own referral code (GET
//   carries           /api/wallet/referrals-summary), which never changes;
//                     until that answer is in, or where it is not, the
//                     handle. Both reach sign-up the same way and credit the
//                     same person.
// AND EVERY ACCOUNT IS PAID. He then settled the programme itself, the same
// day: "Referrals will go to anyone signed up, we had other thoughts on this
// but referrals will be for everyone moving forward." So the rule that once
// kept the programme to holders of Matrix or a Delta seat is gone everywhere
// (lib/referralProgram.ts has it): the summary route hands every account its
// code, and a sign-up through it is recorded and earns.
// An account with no handle yet (sign-up not finished) has no line and no
// "Ref code" switch.
// The small print's words are the founder's (positionCard.REFERRAL_LINE has
// them, and what the code gives a referred account today, which is less).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Copy, Eye, EyeOff, Link2, Pause, Play, Share, SquarePen, X } from "lucide-react";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { copyText } from "./copyText";
import h from "./holderDrawer.module.css";
import { cardDate, positionAt, valueAt, type HolderFill, type HolderPosition } from "./holderPosition";
import { usdCompact, usdPrice } from "./phoneTokenMath";
import { CARD_H, CARD_W, type PositionCardInput } from "./positionCard";
import { PositionCardView } from "./PositionCardView";
import { usePositionPicture } from "./usePositionPicture";

export interface PositionShareProps {
  /** "@rowdy", or their wallet, shortened. */
  name: string;
  avatarUrl: string | null;
  /** "PLAY" and "Playmint". */
  ticker: string;
  tokenName: string;
  tokenImage: string | null;
  position: HolderPosition;
  capUsd: number | null;
  priceUsd: number | null;
  /** A stock: the card's entry and current are the price of a share. */
  perShare?: boolean;
  /** Their trades, oldest first. */
  fills: readonly HolderFill[];
  /** The chart's line over the window the drawer stood on. */
  points: readonly { t: number; c: number }[];
  /** Where the link leads, before any referral code. */
  link: string;
  /** The link is the position's own page, which draws the card the way it
   *  was left here: it carries the switches that are off. */
  linkTakesLook: boolean;
  /** What the dollars put in are called: a perp's are its size. */
  cost?: string;
  /** It has ended, and when. */
  closedAt?: number;
  /** Nothing to replay: what it was worth along the way is not known. */
  still?: boolean;
  /** Puts the card on the timeline: gets it as a picture, as it stands. */
  onTimeline?: (picture: Blob) => void;
  onClose: () => void;
}

/** How long a replay takes. */
const REPLAY_MS = 4200;

// ── The screen's heights (see "One screen, no scrolling") ──
// Each gap as the reference has it, and the least it may close to. The same
// figures are the gaps' own in holderDrawer.module.css.
const GAPS = { top: [65, 12], card: [14, 8], replay: [18, 10], line: [14, 8], looks: [27, 12], acts: [47, 14], foot: [24, 8] } as const;
/** The title, the Replay row, its line, the switches, the three buttons. */
const ROWS = { title: 22, replay: 24, line: 3, looks: 32, acts: 76 } as const;
/** The widest the screen's column is drawn. */
const COLUMN_MAX = 430;

export function PositionShare({
  name,
  avatarUrl,
  ticker,
  tokenName,
  tokenImage,
  position,
  capUsd,
  priceUsd,
  perShare = false,
  fills,
  points,
  link,
  linkTakesLook,
  cost,
  closedAt,
  still = false,
  onTimeline,
  onClose,
}: PositionShareProps) {
  const [usd, setUsd] = useState(true);
  const [marks, setMarks] = useState(true);
  const [refOn, setRefOn] = useState(true);
  const [progress, setProgress] = useState(1);
  const [playing, setPlaying] = useState(false);
  // The sharer's handle (undefined until it has been asked for; null when
  // there is none to read) and the referral programme's own code for them.
  const [handle, setHandle] = useState<string | null | undefined>(undefined);
  const [programmeCode, setProgrammeCode] = useState<string | null>(null);
  const raf = useRef<number | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const footGap = useRef<HTMLDivElement | null>(null);

  // The sharer's own referral code (see "The referral line").
  useEffect(() => {
    let live = true;
    (async () => {
      let name: string | null = null;
      try {
        const me = await fetch("/api/me");
        const username = me.ok ? ((await me.json()) as { user?: { username?: unknown } }).user?.username : null;
        if (typeof username === "string" && username) name = username;
      } catch {
        // No handle read.
      }
      if (live) setHandle(name);
    })();
    (async () => {
      try {
        const res = await fetch("/api/wallet/referrals-summary");
        const code = res.ok ? ((await res.json()) as { code?: unknown }).code : null;
        if (live && typeof code === "string" && code) setProgrammeCode(code);
      } catch {
        // The handle is carried.
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  // What the card prints and what the link carries. The handle is printed;
  // the programme's code, where there is one, is carried. Nothing shows until
  // the handle has been asked for, so the long code is never flashed in its
  // place; with no handle at all, the programme's code does both.
  const ref = useMemo(
    () =>
      handle
        ? { code: programmeCode ?? handle, shown: handle }
        : handle === null && programmeCode
          ? { code: programmeCode, shown: programmeCode }
          : null,
    [handle, programmeCode]
  );

  const input = useMemo<PositionCardInput>(
    () => ({
      name,
      avatarUrl,
      open: closedAt === undefined,
      // The day the position was opened; with no trade on record, today. One
      // that has ended has the day it did.
      dateText: cardDate(closedAt ?? (fills.length > 0 ? fills[0].at : Date.now())),
      tokenName,
      tokenImage,
      points,
      marks: fills.map((f) => ({ t: f.at, side: f.side })),
      gainUsd: position.gainUsd,
      gainPct: position.gainPct,
      investedUsd: position.investedUsd,
      cost,
      entryWords: perShare ? usdPrice(position.entryUsd) : usdCompact(position.entryCapUsd, 1),
      currentWords: perShare ? usdPrice(priceUsd) : usdCompact(capUsd, 1),
      refCode: ref?.shown ?? null,
    }),
    [name, avatarUrl, fills, tokenName, tokenImage, points, position, capUsd, priceUsd, perShare, ref, cost, closedAt]
  );
  const canReplay = !still && points.length >= 2 && fills.length > 0;
  // The card as a picture, taken at the tap (usePositionPicture has how it is
  // always ready).
  const picture = usePositionPicture(input, usd, marks, refOn);

  // Fit the screen to the height it has (see "One screen, no scrolling"): how
  // wide the card may be, and where the way out stands once the title has
  // moved up beside it.
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const fit = () => {
      const h = node.clientHeight;
      const column = Math.min(node.clientWidth, COLUMN_MAX);
      const cardH = ((column - 32) * CARD_H) / CARD_W;
      const gaps = (Object.keys(GAPS) as (keyof typeof GAPS)[]).filter((k) => canReplay || (k !== "replay" && k !== "line"));
      const rows = ROWS.title + ROWS.looks + ROWS.acts + (canReplay ? ROWS.replay + ROWS.line : 0);
      // The foot's gap also keeps clear of the phone's own home bar.
      const footLeast = footGap.current ? parseFloat(window.getComputedStyle(footGap.current).minHeight) || GAPS.foot[1] : GAPS.foot[1];
      const natural = rows + cardH + gaps.reduce((sum, k) => sum + GAPS[k][0], 0);
      const least = rows + cardH + gaps.reduce((sum, k) => sum + GAPS[k][1], 0) - GAPS.foot[1] + footLeast;
      const tight = natural > least ? Math.max(0, Math.min(1, (natural - h) / (natural - least))) : 0;
      // With every gap at its least and still no room, the card gives way.
      const room = h - (least - cardH);
      node.style.setProperty("--share-card", `${Math.round(Math.max(140, Math.min(column - 32, (room * CARD_W) / CARD_H)))}px`);
      node.style.setProperty("--share-x", `${13 - 5 * tight}px`);
    };
    fit();
    // Every way the room can change: the screen itself, and a phone browser
    // showing or hiding its own bars (which moves the visible height alone).
    const ro = new ResizeObserver(fit);
    ro.observe(node);
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
    };
  }, [canReplay]);
  // What the card shows: the three switches, and where a replay stands with
  // the gain as it stood at that moment.
  const look = useMemo(() => {
    let frame = null;
    if (progress < 1 && points.length >= 2) {
      const t = points[0].t + (points[points.length - 1].t - points[0].t) * progress;
      frame = positionAt(fills, t, valueAt(points, t), capUsd, priceUsd);
    }
    return { usd, marks, ref: refOn, progress, frame };
  }, [usd, marks, refOn, progress, points, fills, capUsd, priceUsd]);

  const stop = useCallback(() => {
    if (raf.current != null) window.cancelAnimationFrame(raf.current);
    raf.current = null;
    setPlaying(false);
    setProgress(1);
  }, []);
  useEffect(() => stop, [stop]);
  const replay = () => {
    if (playing) {
      stop();
      return;
    }
    const started = window.performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - started) / REPLAY_MS);
      if (p >= 1) {
        stop();
        return;
      }
      setProgress(p);
      raf.current = window.requestAnimationFrame(step);
    };
    setPlaying(true);
    setProgress(0);
    raf.current = window.requestAnimationFrame(step);
  };

  const url = useMemo(() => {
    try {
      const u = new URL(link);
      if (linkTakesLook) {
        if (!usd) u.searchParams.set("usd", "0");
        if (!marks) u.searchParams.set("marks", "0");
      }
      if (ref && refOn) u.searchParams.set("ref", ref.code);
      return u.toString();
    } catch {
      return link;
    }
  }, [link, linkTakesLook, usd, marks, ref, refOn]);
  const words = `${name}'s ${ticker} position on Sigma`;
  const fileName = `sigma-${ticker.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "position"}.png`;

  const share = async () => {
    const blob = picture.take();
    const file = blob ? new File([blob], fileName, { type: "image/png" }) : null;
    try {
      if (file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: `${words}\n${url}` });
        return;
      }
      if (typeof navigator.share === "function") {
        await navigator.share({ title: words, url });
        return;
      }
    } catch (e) {
      // The reader closed the sheet: nothing more to do.
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
    toast((await copyText(url)) ? "Link copied" : "Couldn't copy the link");
  };

  const copyLink = async () => {
    toast((await copyText(url)) ? "Link copied" : "Couldn't copy the link");
  };

  const copyImage = async () => {
    const blob = picture.take();
    if (!blob) {
      toast("Couldn't make the picture");
      return;
    }
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast("Image copied");
        return;
      }
    } catch {
      // Refused: save it instead.
    }
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 4000);
    toast("Downloading the image");
  };

  const looks: { key: string; label: string; on: boolean; set: (v: boolean) => void }[] = [
    { key: "usd", label: "PnL ($)", on: usd, set: setUsd },
    { key: "marks", label: "Buy/Sell", on: marks, set: setMarks },
  ];
  if (ref) looks.push({ key: "ref", label: "Ref code", on: refOn, set: setRefOn });

  return (
    <div ref={root} className={h.shareRoot} role="dialog" aria-modal="true" aria-label={`${name}'s position card`}>
      <div className={h.shareColumn}>
        <button type="button" className={h.shareClose} aria-label="Close" onClick={onClose}>
          <X size={22} strokeWidth={2.2} />
        </button>
        <div className={h.gapTop} />
        <h2 className={h.shareTitle}>Position</h2>
        <div className={h.gapCard} />
        <div className={h.shareCard}>
          <PositionCardView
            input={input}
            look={look}
            label={`${words}${position.gainPct != null ? `: ${position.gainPct >= 0 ? "up" : "down"} ${Math.abs(position.gainPct).toFixed(2)}%` : ""}`}
          />
        </div>
        {canReplay ? (
          <>
            <div className={h.gapReplay} />
            <button type="button" className={h.replay} aria-pressed={playing} onClick={replay}>
              {playing ? <Pause size={20} strokeWidth={0} fill="currentColor" /> : <Play size={20} strokeWidth={0} fill="currentColor" />}
              Replay trade
            </button>
            <div className={h.gapLine} />
            <div className={h.replayLine} aria-hidden="true">
              <div className={h.replayFill} style={{ transform: `scaleX(${playing ? progress : 0})` }} />
            </div>
          </>
        ) : null}
        <div className={h.gapLooks} />
        <div className={h.looks}>
          {looks.map((l) => (
            <button key={l.key} type="button" className={cn(h.look, !l.on && h.lookOff)} aria-pressed={l.on} onClick={() => l.set(!l.on)}>
              {l.on ? <Eye size={16} strokeWidth={2} /> : <EyeOff size={16} strokeWidth={2} />}
              {l.label}
            </button>
          ))}
        </div>
        <div className={h.gapActs} />
        <div className={h.acts}>
          {onTimeline ? (
            <button
              type="button"
              className={h.act}
              onClick={() => {
                const card = picture.take();
                if (card) onTimeline(card);
                else toast("Couldn't make the picture");
              }}
            >
              <span className={h.actDisc}>
                <SquarePen size={20} strokeWidth={2.2} />
              </span>
              Timeline
            </button>
          ) : null}
          <button type="button" className={h.act} onClick={() => void share()}>
            <span className={h.actDisc}>
              <Share size={21} strokeWidth={2.2} />
            </span>
            Share
          </button>
          <button type="button" className={h.act} onClick={() => void copyLink()}>
            <span className={h.actDisc}>
              <Link2 size={22} strokeWidth={2.2} />
            </span>
            Copy link
          </button>
          <button type="button" className={h.act} onClick={() => void copyImage()}>
            <span className={h.actDisc}>
              <Copy size={20} strokeWidth={2.2} />
            </span>
            Copy image
          </button>
        </div>
        <div ref={footGap} className={h.gapFoot} />
      </div>
    </div>
  );
}
