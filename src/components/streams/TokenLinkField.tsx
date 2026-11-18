"use client";

/* ── TokenLinkField ────────────────────────────────────────────────────────
 * The Go Live composer's "link a ticker" row.
 *
 * HARD LAYOUT CONTRACT — this component must never change the height of the
 * form it sits in:
 *
 *   • The row is a FIXED 40px (h-10) in BOTH states. Empty (search input) and
 *     filled (token chip + Creator/Community badge) are the same box — the row
 *     MORPHS IN PLACE. Selecting a token must not append a second block.
 *   • The results list is ABSOLUTELY POSITIONED (top-full, z-50) so typing
 *     overlays the form instead of growing it. Its max-height is deliberately
 *     small enough that, at the row's position in the collapsed composer, the
 *     panel's bottom edge still lands inside the dock's scroll container — an
 *     absolutely-positioned descendant DOES contribute to an ancestor's
 *     scrollHeight once it spills past the content box.
 *
 * Any user can link any token at any stage (bonding curve or graduated); the
 * field is never gated on creator status. What IS gated is the CLAIM: the
 * Creator badge only becomes selectable when one of the viewer's wallets
 * matches the token's creator wallet — and even then the claim is only a
 * preview. POST /api/streams re-verifies it server-side (isAgentCreator)
 * before it will store spaceType = CREATOR.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { BadgeCheck, Loader2, Search, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";

/** Base58 Solana mint shape — the same guard /api/launchpad/[mint] applies to
 *  its path param, so we never spend a request on something it will 400. */
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** The token this space is tagged to. A superset of the old URL-param trio
 *  (mint/handle/ticker) so the launchpad pre-fill path keeps working. */
export interface LinkedToken {
  mint: string;
  ticker: string;
  name: string;
  /** Creator @handle when we have one (launchpad pre-fill, fixture rows). */
  handle: string;
  imageUrl: string | null;
  emoji: string;
  phase: "presale" | "live" | "graduated" | null;
  /** The token's creator WALLET, when known — the value compared against the
   *  viewer's wallets to decide Creator vs Community. Fixture rows carry it
   *  explicitly; serializeForCard rows put the creator address in `creator`. */
  creatorWallet: string | null;
}

/** Pull a creator wallet out of a launch-shaped object.
 *  • fixtures: explicit optional `creatorWallet`.
 *  • real rows (serializeForCard): `creator` IS `row.creatorAddress ?? "anon"`,
 *    so accept it only when it actually looks like an address (fixtures put a
 *    @handle in the same field). */
function creatorWalletOf(l: {
  creatorWallet?: string | null;
  creator?: string | null;
}): string | null {
  if (typeof l.creatorWallet === "string" && l.creatorWallet.trim())
    return l.creatorWallet.trim();
  const c = typeof l.creator === "string" ? l.creator.trim() : "";
  return MINT_RE.test(c) ? c : null;
}

/** Shape of the one field we read off GET /api/launchpad/[mint]. Kept
 *  structural on purpose so this client component never imports the
 *  Prisma-typed serializer. */
interface ApiLaunch {
  mint?: unknown;
  ticker?: unknown;
  name?: unknown;
  emoji?: unknown;
  imageUrl?: unknown;
  creator?: unknown;
  phase?: unknown;
}

function fromApi(raw: ApiLaunch): LinkedToken | null {
  const mint = typeof raw?.mint === "string" ? raw.mint : null;
  if (!mint) return null;
  const ticker = typeof raw.ticker === "string" ? raw.ticker : mint.slice(0, 4);
  const creator = typeof raw.creator === "string" ? raw.creator : null;
  const phase = raw.phase;
  return {
    mint,
    ticker,
    name: typeof raw.name === "string" ? raw.name : ticker,
    handle: creator && !MINT_RE.test(creator) ? creator : "",
    imageUrl: typeof raw.imageUrl === "string" ? raw.imageUrl : null,
    emoji: typeof raw.emoji === "string" ? raw.emoji : "",
    phase:
      phase === "presale" || phase === "live" || phase === "graduated"
        ? phase
        : null,
    creatorWallet: creatorWalletOf({ creator }),
  };
}

const PHASE_LABEL: Record<string, string> = {
  presale: "Presale",
  live: "Bonding",
  graduated: "Graduated",
};

/* The search input's placeholder, longest first. The full line is ~334 px at
 * 13 px and the input is only ~174–244 px wide on a phone, so it was cut
 * mid-word. Same field, same type size — the input measures itself and shows
 * the longest phrasing that fits (the copy shortens; the layout does not). */
const PLACEHOLDERS = [
  "Link a ticker — search $TICKER, name, or paste a mint",
  "Search $TICKER, name, or paste a mint",
  "Search $TICKER or paste a mint",
  "$TICKER or mint",
] as const;

function useFittingPlaceholder(
  inputRef: RefObject<HTMLInputElement | null>,
  mounted: boolean,
): string {
  const [text, setText] = useState<string>(PLACEHOLDERS[0]);
  useEffect(() => {
    const el = inputRef.current;
    if (!mounted || !el) return;
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    const compute = () => {
      const cs = getComputedStyle(el);
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const avail = el.clientWidth;
      if (!avail) return;
      const fit =
        PLACEHOLDERS.find((p) => ctx.measureText(p).width <= avail) ??
        PLACEHOLDERS[PLACEHOLDERS.length - 1];
      setText(fit);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [inputRef, mounted]);
  return text;
}

export function TokenLinkField({
  value,
  onChange,
  isCreatorViewer,
  spaceType,
  onSpaceTypeChange,
}: {
  value: LinkedToken | null;
  onChange: (t: LinkedToken | null) => void;
  /** Does one of the viewer's wallets match `value.creatorWallet`? */
  isCreatorViewer: boolean;
  spaceType: "CREATOR" | "COMMUNITY";
  onSpaceTypeChange: (t: "CREATOR" | "COMMUNITY") => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [universe, setUniverse] = useState<LinkedToken[] | null>(null);
  const [remote, setRemote] = useState<LinkedToken | null>(null);
  const [resolving, setResolving] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const placeholder = useFittingPlaceholder(inputRef, !value);

  /* The searchable universe is built LAZILY, on first focus, so the composer
     never pays for a fetch on mount just because the Go Live panel opened.

     REAL LAUNCHES ONLY, whatever the viewer's demo switch: the pick is
     POSTed as the space's tagMint and persisted on a Stream row every
     visitor sees, so no viewer's fixture boards may feed it (a shared
     artifact never carries one viewer's fixtures). The universe is the
     serializeForCard rows the launch boards read (/api/launchpad/live, top
     100 by volume). Only base58 mints are kept — POST /api/streams drops any
     other tag, so an EVM row could never be linked from here. A quieter
     launch outside that page is still one paste away (the resolver below). */
  const universeLoading = useRef(false);
  const loadUniverse = useCallback(() => {
    // One build at a time: a re-focus while the list is still loading must
    // not start a second fetch.
    if (universe || universeLoading.current) return;
    universeLoading.current = true;
    let cancelled = false;
    void (async () => {
      const byMint = new Map<string, LinkedToken>();
      try {
        const res = await fetch("/api/launchpad/live", { cache: "no-store" });
        const data = res.ok ? await res.json().catch(() => null) : null;
        const rows: ApiLaunch[] = Array.isArray(data?.launches) ? data.launches : [];
        for (const raw of rows) {
          const t = fromApi(raw);
          if (t && MINT_RE.test(t.mint) && !byMint.has(t.mint)) byMint.set(t.mint, t);
        }
      } catch {
        // No real list: search comes back empty, and a pasted mint still
        // resolves through /api/launchpad/[mint].
      }
      universeLoading.current = false;
      if (!cancelled) setUniverse([...byMint.values()]);
    })();
    return () => {
      cancelled = true;
    };
  }, [universe]);

  const trimmed = query.trim();
  const needle = trimmed.replace(/^\$/, "").toLowerCase();

  const matches = useMemo(() => {
    if (!needle || !universe) return [];
    const scored: { t: LinkedToken; score: number }[] = [];
    for (const t of universe) {
      const tk = t.ticker.toLowerCase();
      const nm = t.name.toLowerCase();
      let score = -1;
      if (tk === needle) score = 0;
      else if (tk.startsWith(needle)) score = 1;
      else if (nm.startsWith(needle)) score = 2;
      else if (tk.includes(needle)) score = 3;
      else if (nm.includes(needle)) score = 4;
      else if (t.mint.toLowerCase().startsWith(needle)) score = 5;
      if (score >= 0) scored.push({ t, score });
    }
    scored.sort((a, b) => a.score - b.score || a.t.ticker.localeCompare(b.t.ticker));
    return scored.slice(0, 25).map((s) => s.t);
  }, [needle, universe]);

  /* Raw-mint paste → resolve a token the local universe has never heard of
     through GET /api/launchpad/[mint], whose 400/404/500 all land as a quiet
     inline message, never a throw. No fixture lookup: the pick is persisted
     (see the universe note above). */
  useEffect(() => {
    setRemoteError(null);
    if (!MINT_RE.test(trimmed) || matches.some((m) => m.mint === trimmed)) {
      setRemote(null);
      setResolving(false);
      return;
    }
    let cancelled = false;
    setResolving(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(
            `/api/launchpad/${encodeURIComponent(trimmed)}`,
            { cache: "no-store" }
          );
          if (cancelled) return;
          if (!res.ok) {
            setRemote(null);
            setRemoteError(
              res.status === 404
                ? "No token found for that mint."
                : "Couldn't look up that mint right now."
            );
            return;
          }
          const data = await res.json().catch(() => null);
          if (cancelled) return;
          // A demo fixture (the route marks it) is never linkable: the pick is
          // persisted as the Stream's tagMint and shown to every viewer.
          const hit =
            data?.launch && data?.fixture !== true ? fromApi(data.launch as ApiLaunch) : null;
          setRemote(hit);
          if (!hit) setRemoteError("No token found for that mint.");
        } catch {
          if (!cancelled) {
            setRemote(null);
            setRemoteError("Couldn't look up that mint right now.");
          }
        } finally {
          if (!cancelled) setResolving(false);
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, matches]);

  const results = useMemo(() => {
    if (!remote) return matches;
    return [remote, ...matches.filter((m) => m.mint !== remote.mint)];
  }, [remote, matches]);

  function select(t: LinkedToken) {
    onChange(t);
    setQuery("");
    setOpen(false);
    setRemote(null);
    inputRef.current?.blur();
  }

  /* ── Filled: the SAME 40px row, morphed in place ───────────────────── */
  if (value) {
    const creatorClaim = spaceType === "CREATOR" && isCreatorViewer;
    return (
      <div className="flex h-10 items-center gap-2 rounded-xl border border-green-400/40 bg-green-500/10 px-2 pr-1.5">
        <TokenGlyph token={value} />
        <span className="shrink-0 text-[13px] font-extrabold leading-none text-white">
          ${value.ticker}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] leading-none text-ink-400">
          {value.name}
          {value.phase ? ` · ${PHASE_LABEL[value.phase]}` : ""}
        </span>
        <button
          type="button"
          disabled={!isCreatorViewer}
          onClick={() =>
            onSpaceTypeChange(creatorClaim ? "COMMUNITY" : "CREATOR")
          }
          title={
            isCreatorViewer
              ? creatorClaim
                ? "You're the token creator — tap to host as a Community space instead."
                : `Tap to host as $${value.ticker}'s Creator Live.`
              : `Only $${value.ticker}'s creator can start a Creator Live — this opens as a Community space.`
          }
          className={cn(
            "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-bold leading-none transition",
            creatorClaim
              ? "border-green-400/60 bg-green-500/20 text-green-200"
              : "border-blue-400/50 bg-blue-500/15 text-blue-200",
            isCreatorViewer ? "hover:brightness-125" : "cursor-default"
          )}
        >
          {creatorClaim ? <BadgeCheck size={11} /> : <Users size={11} />}
          {creatorClaim ? "Creator" : "Community"}
        </button>
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label="Unlink token"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
        >
          <X size={13} />
        </button>
      </div>
    );
  }

  /* ── Empty: search input + ABSOLUTE results overlay ────────────────── */
  const showPanel = open && (!!needle || resolving);
  return (
    <div className="relative">
      <div
        className={cn(
          "flex h-10 items-center gap-2 rounded-xl border bg-ink-800 px-3 transition",
          open ? "border-white" : "border-ink-600"
        )}
      >
        <Search size={14} className="shrink-0 text-ink-400" />
        <input
          ref={inputRef}
          value={query}
          aria-label="Link a ticker to this space"
          onFocus={() => {
            setOpen(true);
            loadUniverse();
          }}
          onBlur={() => setOpen(false)}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setQuery("");
              inputRef.current?.blur();
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (results[0]) select(results[0]);
            }
          }}
          placeholder={placeholder}
          // h-full: the input fills the 40 px row (it was a 20 px strip in
          // the middle) so the whole bar is the tap target — no visual change.
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-ink-400"
        />
        {resolving ? (
          <Loader2 size={13} className="shrink-0 animate-spin text-ink-400" />
        ) : (
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-ink-500">
            Optional
          </span>
        )}
      </div>

      {showPanel && (
        <div
          /* Absolute + z-50: typing overlays the form. max-h is capped so the
             panel's bottom stays inside the dock's scroll container. */
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[188px] overflow-y-auto overscroll-contain rounded-xl border border-ink-600 bg-ink-900 shadow-2xl shadow-black/60"
          onMouseDown={(e) => e.preventDefault()}
        >
          {results.length === 0 ? (
            <div className="px-3 py-3 text-[12px] text-ink-400">
              {resolving
                ? "Looking up that mint…"
                : (remoteError ??
                  (universe
                    ? "No token matches that."
                    : "Loading the token list…"))}
            </div>
          ) : (
            results.map((t) => {
              // A fixture row whose mint is synthetic ("trumpsigmadex") can
              // never be tagged: POST /api/streams runs the same base58 32-44
              // guard and silently drops the tag, so letting this be picked
              // would show a green "linked" chip and then create an UNTAGGED
              // space with no feedback. Offer it, but plainly unpickable.
              const taggable = MINT_RE.test(t.mint);
              return (
              <button
                key={t.mint}
                type="button"
                disabled={!taggable}
                aria-disabled={!taggable}
                title={
                  taggable
                    ? undefined
                    : `$${t.ticker} has no on-chain mint yet — it can't be linked to a space.`
                }
                onClick={() => taggable && select(t)}
                className={cn(
                  "flex w-full items-center gap-2 px-2 py-1.5 text-left transition",
                  taggable
                    ? "hover:bg-ink-800"
                    : "cursor-not-allowed opacity-40"
                )}
              >
                <TokenGlyph token={t} />
                <span className="shrink-0 text-[12.5px] font-extrabold leading-none text-white">
                  ${t.ticker}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] leading-none text-ink-400">
                  {t.name}
                </span>
                {!taggable && (
                  <span className="shrink-0 rounded-full bg-ink-700 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-ink-400">
                    No mint
                  </span>
                )}
                {t.phase && (PRESALES_SURFACED || t.phase !== "presale") && (
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide",
                      t.phase === "graduated"
                        ? "bg-green-500/15 text-green-300"
                        : t.phase === "presale"
                          ? "bg-yellow-500/15 text-yellow-300"
                          : "bg-blue-500/15 text-blue-300"
                    )}
                  >
                    {PHASE_LABEL[t.phase]}
                  </span>
                )}
              </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/** 22px token glyph — artwork when we have it, emoji/initial otherwise. */
function TokenGlyph({ token }: { token: LinkedToken }) {
  if (token.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={token.imageUrl}
        alt=""
        className="h-[22px] w-[22px] shrink-0 rounded-avatar object-cover"
      />
    );
  }
  return (
    <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-ink-700 text-[11px] leading-none">
      {token.emoji || token.ticker.slice(0, 1).toUpperCase()}
    </span>
  );
}
