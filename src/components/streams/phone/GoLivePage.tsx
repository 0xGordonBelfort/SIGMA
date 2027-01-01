"use client";

// The phone's Go Live page: the graphic people see in the feed, a title, a few words, the coin
// it is about, when it starts, and whether it is recorded. The rest is in Advanced options.
//
// It stands in the create page's frame (create/phone/PhoneCreate), asks what the desktop's form
// asks (../NewStreamComposer), and sends the same request (useGoLive).
//
// One slide at the foot does it, and nothing comes after it (founder, 2026-12-29). Until it is
// ready, a tap on it says what is missing and goes there.

import { useCallback, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { CalendarClock, ChartCandlestick, Check, ChevronLeft, ImagePlus, Loader2, SlidersHorizontal, X } from "lucide-react";
import { PICTURES, usePicture } from "@/components/create/phone/picture";
import { useIdleWarm, warmableLazy } from "@/components/dock/warmableLazy";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { inFull } from "@/components/liveroom/phone/inFull";
import c from "@/components/rewards/phone/controls.module.css";
import r from "@/components/rewards/phone/rewards.module.css";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useRead } from "@/components/token/phone/useRead";
import { ArtImg } from "@/components/ui/ArtImg";
import { cn } from "@/lib/utils";
import { creatorWalletOf } from "../goLive";
import { MoreDrawer, StartsDrawer } from "./GoLiveDrawers";
import { Line, RecordMark, Words } from "./GoLiveParts";
import { MOST, calledOf, moreWords, slotWords, wants, type Coin } from "./goLiveRules";
import { useGoLive, type Host } from "./useGoLive";
import s from "./goLive.module.css";

/** The app's own search for a token. Late: it reads every list there is to search. */
const search = warmableLazy(
  () => import("@/components/token/phone/LinkToken"),
  (m) => m.LinkTokenSheet
);

const SENT_TO = "/api/upload/stream-bg";

export function GoLivePage({ host }: { host: Host | null }) {
  const router = useRouter();
  const back = useCallback(() => {
    if (window.history.length > 1) router.back();
    else router.push("/feed");
  }, [router]);
  const { form, set, mine, practice, said, say, busy, done, go } = useGoLive(host, back);
  const [open, setOpen] = useState<"coin" | "starts" | "more" | null>(null);
  const shut = useCallback(() => setOpen(null), []);
  useIdleWarm([search.warm]);
  const subscribers = useRead<{ enabled?: boolean }>("/api/creator-subs/settings").data?.enabled === true;

  // ── The graphic ──
  const file = useRef<HTMLInputElement>(null);
  const keep = useCallback((picture: string | null) => set({ picture }), [set]);
  const graphic = usePicture(form.picture, keep, practice, SENT_TO);
  const [off, setOff] = useState(false);
  const shown = off ? null : graphic.shown;
  const face = inFull(host?.avatarUrl ?? null);

  // ── What the slide waits for ──
  const title = useRef<HTMLTextAreaElement>(null);
  const waiting = () => wants(form, graphic.sending, Date.now());
  const want = waiting();
  const ready = !done && want === null;
  /** What was said of it, for the drawer that stands over the line by the slide. */
  const wanted = (at: "starts" | "more") => (said && want?.at === at ? want.words : null);
  const tell = () => {
    const now = waiting();
    if (now) say({ kind: "info", text: now.words });
    return now;
  };
  /** Inside the tap: a phone brings its keyboard up for nothing later. */
  const lead = () => {
    if (busy || done) return;
    const at = tell()?.at;
    if (at === "title") title.current?.focus();
    else if (at) setOpen(at);
  };

  const { coin, later } = form;
  const pick = (next: Coin) => {
    set({ coin: next });
    shut();
  };

  return (
    <div className={r.root}>
      <PhoneGround />
      <header className={r.top}>
        <button type="button" className={cn(r.round, s.back)} aria-label="Back" onClick={back}>
          <ChevronLeft size={21} strokeWidth={2.4} />
        </button>
      </header>
      <div className={cn(r.scroll, s.page)} inert={busy || done !== null}>
        <h1 className={s.head}>Go live</h1>
        <div className={s.graphic}>
          <button type="button" className={s.pick} aria-label={shown ? "Change the graphic" : "Add a graphic"} onClick={() => file.current?.click()}>
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shown} alt="" />
            ) : face ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className={s.face} src={face} alt="" />
            ) : null}
            {shown ? null : (
              <span className={cn(s.ask, face && s.askOver)}>
                <ImagePlus size={17} strokeWidth={2} aria-hidden="true" /> Add a graphic
              </span>
            )}
            {graphic.sending ? (
              <span className={s.sending}>
                <Loader2 size={20} className="animate-spin" aria-label="Sending" />
              </span>
            ) : null}
          </button>
          {shown && !graphic.sending ? (
            <button
              type="button"
              className={s.takeOff}
              aria-label="Take the graphic off"
              onClick={() => {
                keep(null);
                setOff(true);
              }}
            >
              <X size={17} strokeWidth={2.4} aria-hidden="true" />
            </button>
          ) : null}
          {/* The phone's own photo picker. */}
          <input
            ref={file}
            type="file"
            accept={PICTURES}
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              // The same picture can be picked again.
              e.target.value = "";
              if (!picked) return;
              setOff(false);
              graphic.take(picked);
            }}
          />
        </div>
        {graphic.failed ? (
          <p role="status" className={s.wrong}>
            That picture didn&apos;t go through. Pick it again, under 8 MB
          </p>
        ) : null}

        <Words label="Title" className={s.title} value={form.title} maxLength={MOST.title} rows={1} oneLine box={title} onChange={(words) => set({ title: words })} />
        <Words label="What it's about" placeholder="What's it about?" className={s.about} value={form.about} maxLength={MOST.about} rows={2} onChange={(about) => set({ about })} />

        <div className={r.rows}>
          <Line
            mark={coin ? coin.imageUrl ? <ArtImg src={coin.imageUrl} /> : coin.ticker.slice(0, 1).toUpperCase() : <ChartCandlestick size={19} strokeWidth={2} />}
            bare={Boolean(coin?.imageUrl)}
            name={coin ? calledOf(coin) : "Link a token"}
            under={coin ? [coin.name === coin.ticker ? null : coin.name, mine ? "Creator" : null].filter(Boolean).join(" · ") : undefined}
            drop={coin ? { label: `Take ${calledOf(coin)} off`, go: () => set({ coin: null, openOnChart: false }) } : undefined}
            // Inside the tap: the search's box has the reader in it, with the keyboard up.
            onClick={() => flushSync(() => setOpen("coin"))}
          />
          <Line mark={<CalendarClock size={19} strokeWidth={2} />} name="Starts" under={later ? slotWords(form) : "Right away"} onClick={() => setOpen("starts")} />
          <Line mark={<RecordMark />} name="Record it" on={form.record} onClick={() => set({ record: !form.record })} />
          <Line mark={<SlidersHorizontal size={19} strokeWidth={2} />} name="Advanced options" under={moreWords(form)} onClick={() => setOpen("more")} />
        </div>
      </div>

      <div className={s.foot}>
        {said ? (
          <p role="status" className={cn(c.said, said.kind === "err" && c.bad)}>
            {said.text}
          </p>
        ) : null}
        {done ? (
          <p role="status" className={s.gone}>
            <Check size={19} strokeWidth={2.8} aria-hidden="true" />
            {done}
          </p>
        ) : (
          <div className={cn(c.slide, s.slide)} onClick={ready ? undefined : lead}>
            <SlideToConfirm
              label={busy ? (later ? "Scheduling\u2026" : "Going live\u2026") : later ? "Slide to schedule" : "Slide to go live"}
              side="buy"
              ready={ready}
              busy={busy}
              onBlockedTap={tell}
              // Asked again as it is let go: a time that was still to come may have passed.
              onConfirm={() => (waiting() ? lead() : void go())}
            />
          </div>
        )}
      </div>

      {open === "starts" ? <StartsDrawer form={form} set={set} want={wanted("starts")} onClose={shut} /> : null}
      {open === "more" ? <MoreDrawer form={form} set={set} want={wanted("more")} subscribers={subscribers} onClose={shut} /> : null}
      {open === "coin"
        ? createPortal(
            <>
              <search.Component
                linked={coin?.token ?? null}
                // No NFT collections: the room's Chart tab is a chart to trade on.
                market
                real
                onPick={(found) => {
                  const { launch, opts } = found.open();
                  const { symbol, name, imageUrl, chain, tokenAddress } = found.row;
                  pick({ ticker: symbol, name, imageUrl, maker: creatorWalletOf(launch), token: { chain, address: tokenAddress }, page: { launch, opts } });
                }}
                onAsset={(asset) => pick({ ticker: asset.ticker, name: asset.name, imageUrl: asset.imageUrl, maker: null, token: null, page: { coin: asset.key } })}
                onClose={shut}
              />
              <ScrollLock />
            </>,
            document.body
          )
        : null}
    </div>
  );
}
