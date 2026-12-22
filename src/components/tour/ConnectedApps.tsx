"use client";

// Slide 4, Connected apps (founder, 2026-12-21: the welcome tour's slide
// directly after the MAXX AI subscribe-or-skip slide). Four tiles, two to a
// row, in the Platforms step's tile look, each mark in the MAXX AI rows'
// PUNCH_TILE:
//   · X, always live: the app's existing X data authorization, a full-page
//     trip through GET /api/x/connect that comes back to /feed with ?x=. The
//     resume point written on the way out (onAway) reopens the tour here, and
//     TourEntry hands the result in (xReturn).
//   · ChatGPT, Grok and Claude, the MAXX AI harness: unlocked only for a Max
//     AI subscriber, as the server decides it (src/lib/connected-apps/
//     access.ts; every write asks again), never from anything the browser
//     holds. Until checkout exists only admins unlock. Locked, they are
//     greyed (the mark, the name and "Connect"; no lock, no label: founder,
//     2026-12-21), and one prompt under the grid leads back to the plan.
//
// Every tile reads "Connect" until it is connected (founder, 2026-12-21:
// "The label describes the action, not the build status"). A flow that
// cannot finish says so as an error state after the tap, never as a badge:
//   · ChatGPT: its OAuth is not wired yet (OpenAI has not registered Sigma's
//     Sign in with ChatGPT client, and taking an OpenAI key here would break
//     OpenAI's terms), so the tap answers in place, as X does on a
//     deployment without an X app. The OAuth start goes in connectChatGpt.
//   · Grok and Claude: the tap opens the API key sheet (KeyModal), also
//     where keys cannot be saved yet (no table, no encryption key): the
//     sheet's Save then answers with that error.
//
// The page hands in what the server knew. The slide asks again on mount
// (GET /api/me/connected-apps) and keeps what it has unless the answer is ok
// and in the contract's shape (signed out, as in the dev preview, it is 401).
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { STEP_ERROR_CLASS } from "@/components/signin/tokens";
import { noticeFor } from "@/components/marketing/xConnectNotice";
import { Spinner, XGlyph } from "@/components/onboarding/steps/icons";
import type { XResult } from "@/components/onboarding/steps/steps";
import {
  APP_LABEL,
  APP_LOGO,
  CONNECTED_APPS_URL,
  KEY_PROVIDERS,
  NO_KEY,
  type ConnectedAppId,
  type ConnectedAppsState,
  type KeyProvider,
  type KeyStatus,
  type KeyStorage,
} from "@/lib/connected-apps/providers";
import s from "./tour.module.css";
import { MAXX_SUBSCRIBE_HREF } from "./MaxxBenefits";
import { KeyModal, isKeyStatus } from "./KeyModal";

/** The X link, coming back to Home, where the tour picks up on this slide. */
const X_CONNECT_HREF = `/api/x/connect?next=${encodeURIComponent("/feed")}`;
const X_UNAVAILABLE = "X linking isn\u2019t available on this deployment yet.";
/** ChatGPT's OAuth is not wired yet: the tap's error state, in X's words. */
const CHATGPT_UNAVAILABLE = "ChatGPT linking isn\u2019t available on this deployment yet.";

const STORAGE_VALUES: ReadonlySet<string> = new Set<KeyStorage>(["ready", "not_migrated", "no_key"]);

export interface ConnectedAppsProps {
  headingId: string;
  headingRef: Ref<HTMLHeadingElement>;
  /** What the server decided (the page's answer, or the last one seen). */
  state: ConnectedAppsState;
  /** The X round trip's result, when the tour reopened from it. */
  xReturn: XResult | null;
  /** Leaving for the MAXX AI plan or for X: remember to pick up here. */
  onAway: () => void;
  /** The slide's latest state, so the tour can hand it back when the slide
   *  is shown again (it is unmounted on the other slides). */
  onStateChange?: (state: ConnectedAppsState) => void;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** GET /api/me/connected-apps's answer, rebuilt from the contract's fields
 *  only, or null when it is not in that shape. */
function parseState(v: unknown): ConnectedAppsState | null {
  if (!isRecord(v)) return null;
  const { unlocked, x, storage, keys } = v;
  if (typeof unlocked !== "boolean" || !isRecord(x) || !isRecord(keys)) return null;
  const { configured, connected } = x;
  if (typeof configured !== "boolean" || typeof connected !== "boolean") return null;
  if (typeof storage !== "string" || !STORAGE_VALUES.has(storage)) return null;
  const { grok, claude } = keys;
  if (!isKeyStatus(grok) || !isKeyStatus(claude)) return null;
  return {
    unlocked,
    x: { configured, connected },
    storage: storage as KeyStorage,
    keys: {
      grok: { connected: grok.connected, hint: grok.hint },
      claude: { connected: claude.connected, hint: claude.hint },
    },
  };
}

/** The X round trip's failure in the app's own words (XConnectButton). A
 *  success shows nothing extra: the tile says Connected once the server does. */
function xReturnText(result: XResult | null): string | null {
  if (!result || result.code === "connected") return null;
  return noticeFor(result.code, null, result.reason)?.text ?? null;
}

/** An app's mark in the 34px PUNCH_TILE (the spinner while X is opening). */
function Mark({ id, dim, busy }: { id: ConnectedAppId; dim?: boolean; busy?: boolean }) {
  return (
    <span className={cn(s.tile, dim && s.appDim)} aria-hidden="true">
      {busy ? (
        <Spinner size={16} />
      ) : id === "x" ? (
        <XGlyph />
      ) : (
        <Image
          src={APP_LOGO[id].src}
          alt=""
          width={APP_LOGO[id].w}
          height={APP_LOGO[id].h}
          unoptimized
          className={s.appMark}
        />
      )}
    </span>
  );
}

/** A tile's inside: the mark, the app's name, its status. */
function TileBody({
  id,
  status,
  dim,
  busy,
}: {
  id: ConnectedAppId;
  status: ReactNode;
  dim?: boolean;
  busy?: boolean;
}) {
  return (
    <>
      <Mark id={id} dim={dim} busy={busy} />
      <span className={s.appText}>
        <span className={cn(s.appName, dim && s.appDim)}>{APP_LABEL[id]}</span>
        {status}
      </span>
    </>
  );
}

function Status({ on, wrap, children }: { on?: boolean; wrap?: boolean; children: ReactNode }) {
  return <span className={cn(s.appStatus, on && s.appOn, wrap && s.appWrap)}>{children}</span>;
}

/** Locked by MAXX AI: the same "Connect" as every tile, greyed with the mark
 *  and the name, with no lock and no label (founder, 2026-12-21: "Grayed-out
 *  tiles show only the platform icon and name"). The one prompt under the
 *  grid says what unlocks them; a screen reader also hears "locked". */
const LOCKED_STATUS = (
  <span className={cn(s.appStatus, s.appDim)}>
    Connect
    <span className="sr-only"> (locked)</span>
  </span>
);

/** "Connected ••••abcd": the key's last four, never the key. */
function keyStatus(key: KeyStatus): ReactNode {
  if (!key.connected) return <Status>Connect</Status>;
  return (
    <Status on wrap>
      Connected
      {key.hint ? (
        <>
          {" "}
          <span className={s.appKeep}>
            <span aria-hidden="true">••••</span>
            <span className="sr-only">key ending in </span>
            {key.hint}
          </span>
        </>
      ) : null}
    </Status>
  );
}

export function ConnectedApps({
  headingId,
  headingRef,
  state,
  xReturn,
  onAway,
  onStateChange,
}: ConnectedAppsProps) {
  const [apps, setApps] = useState<ConnectedAppsState>(state);
  const [modal, setModal] = useState<KeyProvider | null>(null);
  // The slide's one error line: X's round trip or its tap, or ChatGPT's tap.
  const [tileError, setTileError] = useState<string | null>(() => xReturnText(xReturn));
  const [leaving, setLeaving] = useState(false);
  // Keys saved or removed here: a server answer already on its way when that
  // happened must not put the old key back.
  const written = useRef(new Set<KeyProvider>());
  const tiles = useRef<Record<KeyProvider, HTMLButtonElement | null>>({ grok: null, claude: null });
  // The tile whose sheet just closed, to take focus back.
  const refocus = useRef<KeyProvider | null>(null);

  // Ask the server again: the page's answer can be older than this visit.
  useEffect(() => {
    const ac = new AbortController();
    fetch(CONNECTED_APPS_URL, {
      cache: "no-store",
      credentials: "same-origin",
      headers: { accept: "application/json" },
      signal: ac.signal,
    })
      .then(async (res) => (res.ok ? parseState(await res.json()) : null))
      .then((fresh) => {
        if (!fresh || ac.signal.aborted) return;
        setApps((prev) => ({
          ...fresh,
          keys: {
            grok: written.current.has("grok") ? prev.keys.grok : fresh.keys.grok,
            claude: written.current.has("claude") ? prev.keys.claude : fresh.keys.claude,
          },
        }));
      })
      .catch(() => {
        // Keep what the page knew.
      });
    return () => ac.abort();
  }, []);

  useEffect(() => {
    onStateChange?.(apps);
  }, [apps, onStateChange]);

  // Back from X (or the plan) can restore Home from the back-forward cache
  // mid-spinner: un-stick the X tile.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setLeaving(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // A sheet closed: focus goes back to its tile (the sheet has already
  // closed by now: its own effect runs first).
  useEffect(() => {
    if (modal !== null) return;
    const p = refocus.current;
    refocus.current = null;
    if (p) tiles.current[p]?.focus();
  }, [modal]);

  function connectX() {
    if (leaving) return;
    if (!apps.x.configured) {
      setTileError(X_UNAVAILABLE);
      return;
    }
    setTileError(null);
    setLeaving(true);
    onAway();
    window.location.assign(X_CONNECT_HREF);
  }

  // ChatGPT's Connect starts its flow. The OAuth start (Sign in with ChatGPT:
  // the authorize redirect, like X's) goes here once OpenAI registers Sigma's
  // client; until then the flow fails at its first step and says so in place.
  function connectChatGpt() {
    if (leaving) return;
    setTileError(CHATGPT_UNAVAILABLE);
  }

  function closeSheet(p: KeyProvider) {
    refocus.current = p;
    setModal((m) => (m === p ? null : m));
  }

  function keyChanged(p: KeyProvider, next: KeyStatus) {
    written.current.add(p);
    setApps((prev) => ({ ...prev, keys: { ...prev.keys, [p]: next } }));
    closeSheet(p);
  }

  const locked = !apps.unlocked;

  return (
    <>
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className={s.h2}>
        Connected apps
      </h2>
      <div className={s.apps}>
        {apps.x.connected ? (
          <div className={s.app}>
            <TileBody id="x" status={<Status on>Connected</Status>} />
          </div>
        ) : (
          <button type="button" className={s.app} onClick={connectX} aria-busy={leaving || undefined}>
            <TileBody
              id="x"
              busy={leaving}
              status={<Status>Connect</Status>}
            />
          </button>
        )}
        {locked ? (
          <div className={s.app} aria-disabled="true">
            <TileBody id="chatgpt" dim status={LOCKED_STATUS} />
          </div>
        ) : (
          <button type="button" className={s.app} onClick={connectChatGpt}>
            <TileBody id="chatgpt" status={<Status>Connect</Status>} />
          </button>
        )}
        {KEY_PROVIDERS.map((p) => {
          if (locked) {
            return (
              <div key={p} className={s.app} aria-disabled="true">
                <TileBody id={p} dim status={LOCKED_STATUS} />
              </div>
            );
          }
          // Opens the key sheet whatever storage says: where a key cannot be
          // saved yet, the sheet's Save answers with that error.
          return (
            <button
              key={p}
              ref={(el) => {
                tiles.current[p] = el;
              }}
              type="button"
              className={s.app}
              aria-haspopup="dialog"
              onClick={() => setModal(p)}
            >
              <TileBody id={p} status={keyStatus(apps.keys[p])} />
            </button>
          );
        })}
      </div>
      {tileError ? (
        // The sign-in steps' error line, as the key sheet on this slide uses.
        <p role="alert" className={STEP_ERROR_CLASS}>
          {tileError}
        </p>
      ) : null}
      {locked ? (
        // onNavigate, not onClick (MaxxBenefits' Subscribe): the resume point
        // is written only for a trip in this tab, which comes back.
        <Link href={MAXX_SUBSCRIBE_HREF} className={s.appsUnlock} onNavigate={onAway}>
          <Lock size={18} aria-hidden="true" />
          Unlock with MAXX AI
        </Link>
      ) : null}
      {KEY_PROVIDERS.map((p) => (
        <KeyModal
          key={p}
          provider={p}
          status={apps.keys[p]}
          open={modal === p}
          onClose={() => closeSheet(p)}
          onSaved={(next) => keyChanged(p, next)}
          onRemoved={() => keyChanged(p, NO_KEY)}
        />
      ))}
    </>
  );
}
