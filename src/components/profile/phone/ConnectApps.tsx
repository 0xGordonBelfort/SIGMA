"use client";

// Connect apps, from the cash card's "…" (the founder, 2026-12-26: "add a
// connect apps button in there that lets the user connect their X auth for API
// purposes if they haven't, and their Robinhood equities API, and their ChatGPT,
// Grok or Claude").
//
// The apps, the lock and the keys are the welcome tour's (tour/ConnectedApps):
// X is anybody's; ChatGPT, Grok and Claude unlock with MAXX AI, as the server
// decides it; a locked one is its mark and its name, greyed; and every one of
// them says "Connect" until it is connected (the founder, 2026-12-21: "The label
// describes the action, not the build status"). Robinhood stands first, and only
// while its link is switched on (lib/equities/linkSwitch): off since 2027-01-01.
//
// ⚠️ This deployment has no ChatGPT client and no Robinhood client yet. A tap on
// either says that it can't be connected now, and changes nothing. A practice run
// (token/phone/practice) draws every one connecting, and sends nothing anywhere.

import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ClipboardPaste, Loader2 } from "lucide-react";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { noticeFor } from "@/components/marketing/xConnectNotice";
import { Foot, type Said, type Slide } from "@/components/rewards/phone/DrawerParts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { useRead } from "@/components/token/phone/useRead";
import { REMOVE_FAILED, parseState, removeKey, saveErrorText, saveKey } from "@/lib/connected-apps/client";
import {
  APP_LABEL,
  APP_LOGO,
  CONNECTED_APPS_URL,
  FALLBACK_STATE,
  isKeyProvider,
  looksLikeProviderKey,
  normalizeKey,
  type ConnectedAppId,
  type KeyProvider,
} from "@/lib/connected-apps/providers";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import { cn } from "@/lib/utils";
import f from "./funds.module.css";
import { XMark } from "./marks";

const MaxSubscribeDrawer = dynamic(() => import("@/components/feed/home/MaxSubscribeDrawer").then((m) => m.MaxSubscribeDrawer), { ssr: false });

type AppId = ConnectedAppId | "robinhood";
const APPS: readonly AppId[] = equitiesLinkOn() ? ["robinhood", "x", "chatgpt", "grok", "claude"] : ["x", "chatgpt", "grok", "claude"];
const NAME: Record<AppId, string> = { ...APP_LABEL, robinhood: "Robinhood" };
/** The ones that come with MAXX AI. */
const withMaxx = (app: AppId) => app === "chatgpt" || app === "grok" || app === "claude";

/** Connected, and as whom: "@max", or the last four of a key. */
type Link = { as: string | null } | null;

type Step = { at: "list" } | { at: "app"; app: AppId } | { at: "key"; app: KeyProvider };

/** What came back with the reader from X (`?x=`, app/api/x/callback). */
export interface XReturn {
  code: string;
  reason: string | null;
}

const nap = () => new Promise<void>((r) => window.setTimeout(r, 900));
const ending = (hint: string | null) => (hint ? `•••• ${hint}` : null);
const cannot = (app: AppId) => `Can’t connect ${NAME[app]} right now.`;

function Mark({ app }: { app: AppId }) {
  return (
    <span className={cn(f.tile, f.appTile)} aria-hidden="true">
      {app === "x" ? <XMark size={18} /> : app === "robinhood" ? <ChainPlate chain="robinhood" size={42} className="!rounded-[8px]" /> : <Image src={APP_LOGO[app].src} alt="" width={APP_LOGO[app].w} height={APP_LOGO[app].h} unoptimized />}
    </span>
  );
}

/** A Grok or Claude API key: pasted, checked with its maker by the server, and
 *  stored encrypted there. It is read out of the box once, on the slide, and the
 *  box is emptied at once: it is never in this page's state. */
function KeyStep({ app, drawn, onBack, onClose, onDone }: { app: KeyProvider; drawn: boolean; onBack: () => void; onClose: () => void; onDone: (link: Link) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const [has, setHas] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const keyboard = useKeyboardRoom();
  const paste = async () => {
    try {
      const got = (await navigator.clipboard.readText()).trim();
      if (!got || !box.current) return;
      box.current.value = got;
      setHas(true);
      setSaid(null);
    } catch {
      // The reader said no to the phone's question, or the page has no
      // clipboard: the box is there to paste in.
    }
  };
  const go = async () => {
    const raw = box.current?.value ?? "";
    if (box.current) box.current.value = "";
    setHas(false);
    setSaid(null);
    if (drawn) {
      setBusy(true);
      await nap();
      return onDone({ as: ending(raw.trim().slice(-4) || null) });
    }
    const pasted = normalizeKey(raw);
    if (!pasted) return setSaid({ kind: "err", text: saveErrorText(app, "BAD_REQUEST") });
    if (!looksLikeProviderKey(app, pasted)) return setSaid({ kind: "err", text: saveErrorText(app, "WRONG_PROVIDER") });
    setBusy(true);
    const answer = await saveKey(app, pasted);
    if (answer.status) return onDone({ as: ending(answer.status.hint) });
    setBusy(false);
    const closed = answer.error === "NOT_CONFIGURED" || answer.error === "NOT_MIGRATED";
    setSaid({ kind: "err", text: closed ? cannot(app) : saveErrorText(app, answer.error, answer.retryAfterSeconds) });
  };
  const slide: Slide = { id: "key", label: busy ? "Checking…" : has ? `Slide to connect ${NAME[app]}` : "Paste your key", tone: "green", ready: has && !busy, busy, go: () => void go() };
  return (
    <ChartSheet title={`Connect ${NAME[app]}`} under={app === "grok" ? "An API key from the xAI Console." : "An API key from the Claude Console."} onBack={onBack} onClose={onClose} wide>
      <div className={f.where} style={{ paddingBottom: keyboard > 0 ? keyboard : undefined }}>
        <div className={cn(f.box, f.boxOne)}>
          <input
            ref={box}
            type="password"
            aria-label={`${NAME[app]} API key`}
            placeholder={app === "grok" ? "xai-…" : "sk-ant-api…"}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            readOnly={busy}
            onChange={(e) => {
              setHas(e.currentTarget.value.trim() !== "");
              setSaid(null);
            }}
          />
          <button type="button" className={f.paste} disabled={busy} onClick={() => void paste()}>
            <ClipboardPaste size={15} strokeWidth={2.3} aria-hidden="true" />
            Paste
          </button>
        </div>
        <Foot said={said} slide={slide} />
      </div>
    </ChartSheet>
  );
}

/** One that is connected: as whom, and the slide that ends it. */
function AppStep({ app, link, drawn, onBack, onClose, onReplace, onEnded }: { app: AppId; link: NonNullable<Link>; drawn: boolean; onBack: () => void; onClose: () => void; onReplace?: () => void; onEnded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const go = async () => {
    setBusy(true);
    setSaid(null);
    const gone = drawn
      ? await nap().then(() => true)
      : isKeyProvider(app)
        ? await removeKey(app)
        : await fetch("/api/x/disconnect", { method: "DELETE" }).then(
            (r) => r.ok,
            () => false
          );
    if (gone) return onEnded();
    setBusy(false);
    setSaid({ kind: "err", text: isKeyProvider(app) ? REMOVE_FAILED : `Couldn’t disconnect ${NAME[app]}. Try again.` });
  };
  return (
    <ChartSheet title={NAME[app]} under={link.as ? `Connected · ${link.as}` : "Connected"} onBack={onBack} onClose={onClose} wide>
      <div className={f.where}>
        {onReplace ? (
          <button type="button" className={cn(f.copy, f.quiet)} disabled={busy} onClick={onReplace}>
            Replace the key
          </button>
        ) : null}
        <Foot said={said} slide={{ id: "end", label: busy ? "Disconnecting…" : "Slide to disconnect", tone: "rose", ready: !busy, busy, go: () => void go() }} />
      </div>
    </ChartSheet>
  );
}

export function ConnectApps({ username, xHandle, back, first, onLinked, onBack, onClose }: { username: string; /** The X account linked to them, as the page knows it. */ xHandle: string | null; back: XReturn | null; /** The one it was opened for: straight to its key, and back from there. */ first?: KeyProvider; /** What was connected here just now. */ onLinked?: (app: AppId) => void; /** What it was opened from. None where it stands by itself. */ onBack?: () => void; onClose: () => void }) {
  const [drawn] = useState(practiceOn);
  const [step, setStep] = useState<Step>(first ? { at: "key", app: first } : { at: "list" });
  const read = useRead<unknown>(drawn ? null : CONNECTED_APPS_URL);
  const state = parseState(read.data) ?? FALLBACK_STATE;
  // What was done here outranks an answer that was already on its way.
  const [done, setDone] = useState<Partial<Record<AppId, Link>>>({});
  const [busy, setBusy] = useState<AppId | null>(null);
  const [said, setSaid] = useState<string | null>(() => (back && back.code !== "connected" ? (noticeFor(back.code, null, back.reason)?.text ?? null) : null));
  const [offer, setOffer] = useState(false);
  const unlocked = drawn || state.unlocked;
  const list = () => setStep({ at: "list" });

  // Back from X's own page with the browser's arrow: the page is as it was left,
  // and nothing is on its way any more.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const linkOf = (app: AppId): Link => {
    const here = done[app];
    if (here !== undefined) return here;
    if (drawn) return null;
    if (app === "x") return state.x.connected ? { as: xHandle ? `@${xHandle}` : null } : null;
    if (isKeyProvider(app)) return state.keys[app].connected ? { as: ending(state.keys[app].hint) } : null;
    return null;
  };
  const put = (app: AppId, link: Link) => {
    setDone((was) => ({ ...was, [app]: link }));
    list();
  };

  const tap = async (app: AppId) => {
    setSaid(null);
    if (linkOf(app)) return setStep({ at: "app", app });
    if (isKeyProvider(app)) return setStep({ at: "key", app });
    if (drawn) {
      setBusy(app);
      await nap();
      setBusy(null);
      setDone((was) => ({ ...was, [app]: { as: app === "x" ? `@${username}` : null } }));
      return onLinked?.(app);
    }
    if (app === "x" && state.x.configured) {
      setBusy(app);
      // Its answer comes back to this drawer (PhoneProfile reads ?page and ?x).
      window.location.assign(`/api/x/connect?next=${encodeURIComponent(`/profile/${username}?page=apps`)}`);
      return;
    }
    setSaid(cannot(app));
  };

  if (step.at === "key") {
    const { app } = step;
    const only = app === first;
    return <KeyStep key={app} app={app} drawn={drawn} onBack={only && onBack ? onBack : list} onClose={onClose} onDone={(link) => (only && onLinked ? onLinked(app) : put(app, link))} />;
  }
  const link = step.at === "app" ? linkOf(step.app) : null;
  if (step.at === "app" && link) {
    const { app } = step;
    return <AppStep key={app} app={app} link={link} drawn={drawn} onBack={list} onClose={onClose} onReplace={isKeyProvider(app) ? () => setStep({ at: "key", app }) : undefined} onEnded={() => put(app, null)} />;
  }
  return (
    <>
      <ChartSheet title="Connect apps" onBack={onBack} onClose={onClose} wide>
        <div className={f.apps}>
          {APPS.map((app) => {
            const on = linkOf(app);
            const off = withMaxx(app) && !unlocked;
            const act: ReactNode = on ? (
              <span className={f.appOn}>
                <Check size={15} strokeWidth={2.8} aria-hidden="true" />
                Connected
              </span>
            ) : (
              <span className={f.appAct}>{busy === app ? <Loader2 size={15} className="animate-spin" aria-label="Connecting" /> : "Connect"}</span>
            );
            return (
              <button key={app} type="button" className={cn(f.app, off && f.appOff)} disabled={off || busy !== null} onClick={() => void tap(app)}>
                <Mark app={app} />
                <span className={f.words}>
                  <span className={f.name}>{NAME[app]}</span>
                  {on?.as ? <span className={f.under}>{on.as}</span> : null}
                </span>
                {act}
              </button>
            );
          })}
          {said ? (
            <p role="alert" className={f.appSaid}>
              {said}
            </p>
          ) : null}
          {unlocked || read.loading ? null : (
            <button type="button" className={f.copy} onClick={() => setOffer(true)}>
              Unlock with MAXX AI
            </button>
          )}
        </div>
      </ChartSheet>
      {offer ? <MaxSubscribeDrawer from="dashboard" onClose={() => setOffer(false)} /> : null}
    </>
  );
}
