"use client";

// XConnectButton — the X tile in the profile action row.
//
// Four states, decided by who is looking and whether an X account is linked:
//   owner,   not linked → tile opens XConnectModal (idle tone)
//   owner,   linked     → held green; click opens a small menu (@handle → x.com,
//                         Disconnect)
//   visitor, linked     → plain <a> to https://x.com/<handle> (idle tone)
//   visitor, not linked → nothing (a dead tile is worse than no tile)
//
// The tile classes are the DM button's, character for character, so the row
// reads as one family. The owner's linked state is re-read from /api/x/me on
// mount: the server-rendered prop is what the page knew at request time, and
// the user may have just come back from the OAuth callback.
//
// The ?x= result the callback appends is shown as an inline role="alert" line
// — the dmError grammar (mt-3, 12.5px, red for failures). It is positioned
// under the tile from inside this component because the row is owned by
// ProfileHeader and only the tile itself is mounted there.

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ExternalLink, Loader2, Unlink, X as XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { XLogo } from "./XLogo";
import { XConnectModal } from "./XConnectModal";

/** Mirrors GET /api/x/me (spec §6). Redeclared, not imported — the house rule
 *  that no client bundle reaches into a route module. */
interface XMeResponse {
  connected: boolean;
  handle: string | null;
  xUserId: string | null;
  linkedAt: string | null;
  wallet: string | null;
  /** Whether the deployment holds X app credentials. Optional: an older
   *  server omits it, and absence must not read as "not available". */
  configured?: boolean;
}

const TILE_BASE = "h-8 w-8 rounded-lg border inline-flex items-center justify-center transition";
const TILE_IDLE =
  "border-white/10 bg-white/[0.06] text-white hover:bg-white/10 " +
  "active:border-green-300 active:bg-green-400/20 active:text-green-300";
const TILE_HELD = "border-green-300 bg-green-400/20 text-green-300";

export type Notice = { tone: "ok" | "error"; text: string };

/** The callback's ?x= codes, in the user's terms. Unknown codes show nothing
 *  rather than a guessed sentence. Exported so the leaderboard panel — the
 *  other page the callback can land on — reads the same three codes the same
 *  way instead of keeping a second copy. */
export function noticeFor(code: string, handle: string | null, reason?: string | null): Notice | null {
  // The callback's companion `x_reason` (pre-launch marketing build,
  // 2026-10-17): XAccountLink's binding is forever (X_AUTHORIZATION_SPEC
  // §3.5), so an account bound to one X account cannot switch to another —
  // say that, rather than the generic "try again" a retry can never fix.
  if (code === "error" && reason === "bound_to_other_x") {
    return {
      tone: "error",
      text: "This Sigma account is already bound to a different X account, and an account can't switch X accounts.",
    };
  }
  switch (code) {
    case "connected":
      return { tone: "ok", text: handle ? `X connected — @${handle}.` : "X connected." };
    case "already_linked":
      return { tone: "error", text: "That X account is already linked to another Sigma account." };
    case "error":
      return { tone: "error", text: "Couldn't connect X. Try again." };
    default:
      return null;
  }
}

export function XConnectButton({
  isOwner,
  username,
  xHandle,
}: {
  isOwner: boolean;
  username: string;
  xHandle: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [handle, setHandle] = useState<string | null>(xHandle);
  const [modalOpen, setModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Only /api/x/me's explicit `false` turns this off: the modal must not tell
  // the owner linking is unavailable because a read failed.
  const [configured, setConfigured] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);

  // Owner: refresh the linked state from the server. A failed read keeps the
  // prop-derived state — it is what the page knew, and it is not invented.
  useEffect(() => {
    if (!isOwner) return;
    const ac = new AbortController();
    fetch("/api/x/me", { cache: "no-store", signal: ac.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as Partial<XMeResponse>) : null))
      .then((d) => {
        if (!d || ac.signal.aborted) return;
        setHandle(d.connected && typeof d.handle === "string" ? d.handle : null);
        setConfigured(d.configured !== false);
      })
      .catch(() => {
        /* keep the server-rendered state */
      });
    return () => ac.abort();
  }, [isOwner]);

  // ?x=<result> from the OAuth callback. Read from window rather than
  // useSearchParams so this leaf never forces a Suspense boundary on the
  // profile page; the param is then removed from the URL so a reload does
  // not replay the notice.
  useEffect(() => {
    if (!isOwner || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("x");
    if (!code) return;
    const n = noticeFor(code, xHandle, params.get("x_reason"));
    if (n) setNotice(n);
    params.delete("x");
    // The callback's companion reason code travels with `x`; leaving it
    // behind would make the next connect carry a stale reason.
    params.delete("x_reason");
    const qs = params.toString();
    router.replace(`${pathname ?? window.location.pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner]);

  // Once /api/x/me answers, upgrade a bare "X connected." to name the handle.
  useEffect(() => {
    setNotice((n) => (n && n.tone === "ok" && handle ? { tone: "ok", text: `X connected — @${handle}.` } : n));
  }, [handle]);

  // Click-outside / Esc closes the menu (WalletMenu's recipe).
  useEffect(() => {
    if (!menuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const disconnect = useCallback(async () => {
    setDisconnecting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/x/disconnect", { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setHandle(null);
      setMenuOpen(false);
      setNotice({ tone: "ok", text: "X disconnected." });
    } catch {
      setNotice({ tone: "error", text: "Couldn't disconnect X. Try again." });
    } finally {
      setDisconnecting(false);
    }
  }, []);

  /* ── Visitor ─────────────────────────────────────────────────────── */
  if (!isOwner) {
    if (!handle) return null;
    return (
      <a
        href={`https://x.com/${encodeURIComponent(handle)}`}
        target="_blank"
        rel="noreferrer"
        title={`@${handle} on X`}
        aria-label={`@${username} on X: @${handle}`}
        className={cn(TILE_BASE, TILE_IDLE)}
      >
        <XLogo size={14} />
      </a>
    );
  }

  /* ── Owner ───────────────────────────────────────────────────────── */
  const linked = handle !== null;
  const engaged = linked || modalOpen || menuOpen;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => (linked ? setMenuOpen((v) => !v) : setModalOpen(true))}
        title={linked ? `X: @${handle}` : configured ? "Connect X" : "X linking isn't available yet"}
        aria-label={linked ? `X connected as @${handle}` : "Connect X"}
        aria-haspopup={linked ? "menu" : "dialog"}
        aria-expanded={linked ? menuOpen : modalOpen}
        className={cn(TILE_BASE, engaged ? TILE_HELD : TILE_IDLE)}
      >
        <XLogo size={14} />
      </button>

      {menuOpen && linked && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1 w-56 rounded-2xl border border-ink-600 bg-ink-800 py-1 shadow-2xl"
        >
          <a
            href={`https://x.com/${encodeURIComponent(handle)}`}
            target="_blank"
            rel="noreferrer"
            role="menuitem"
            onClick={() => setMenuOpen(false)}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-ink-700"
          >
            <XLogo size={13} className="shrink-0 text-white" />
            <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-white">@{handle}</span>
            <ExternalLink size={12} className="shrink-0 text-ink-400" />
          </a>
          <div className="my-1 border-t border-ink-700" />
          <button
            type="button"
            role="menuitem"
            onClick={() => void disconnect()}
            disabled={disconnecting}
            className="inline-flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-ink-300 transition hover:bg-ink-700 hover:text-red-400 disabled:opacity-60"
          >
            {disconnecting ? <Loader2 size={12} className="animate-spin" /> : <Unlink size={12} />}
            Disconnect
          </button>
        </div>
      )}

      {notice && (
        <p
          role="alert"
          className={cn(
            "absolute left-0 top-full z-30 mt-3 inline-flex max-w-[min(80vw,420px)] items-center gap-2 whitespace-nowrap rounded-lg border bg-ink-900 px-2.5 py-1.5 text-[12.5px] shadow-2xl",
            notice.tone === "error" ? "border-red-500/40 text-red-400" : "border-green-400/40 text-green-300"
          )}
        >
          <span className="truncate">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            <XIcon size={11} />
          </button>
        </p>
      )}

      <XConnectModal open={modalOpen} onClose={() => setModalOpen(false)} configured={configured} />
    </div>
  );
}
