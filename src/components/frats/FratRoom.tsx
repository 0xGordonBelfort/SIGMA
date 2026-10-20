"use client";

// FratRoom — the full-screen Telegram-style room behind /sq/[id]
// (founder 2026-08-18). Same engine and full feature set as the community
// rooms (pins, reactions, hearts, admin tools, threading, live pin) with
// one frat-only power: + → Link a Token. Linking pins the token in the
// chat (a normal pin-stack member) and loads its chart + leaderboard in
// the docking station — the graduation precursor ("later a Frat
// graduates into a Syndicate when they launch a token").
//
// ACCESS mirrors SyndicateRoom: members only — your own frats always;
// the demo cohort opens under DEMO_MODE / next dev. The real rooms API
// must re-run the same membership check server-side.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Diamond, Lock, MessageCircle, Users } from "lucide-react";
import { DEMO_MODE } from "@/lib/demoMode";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { ChatRoom, type RoomPanelMode } from "@/components/chat/ChatRoom";
import {
  RoomLeaderboardPanel,
  type RoomActivityRow,
} from "@/components/chat/RoomLeaderboardPanel";
import { TokenPickerPanel, type PickedToken } from "@/components/chat/TokenPickerPanel";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { mulberry32, seedFrom } from "@/lib/communities/demo";
import { formatCompact, formatUsdCompact } from "@/lib/communities/format";
import { formatCount } from "@/lib/streams/format";
import {
  DEMO_MARKET_ROWS,
  demoFairLaunches,
  demoMintForTicker,
} from "@/lib/launchpad/demoLaunches";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import {
  demoFrats,
  fratFromSyndicate,
  type FratMemberVM,
  type FratVM,
} from "@/lib/frats/demo";
import { demoSyndicates } from "@/lib/syndicates/demo";
import { loadLocalSyndicates } from "@/lib/syndicates/store";
import { MembersPanel } from "@/components/frats/MembersPanel";
import {
  fetchServerFrat,
  loadFratLink,
  loadFratMembers,
  loadLocalFrats,
  saveFratLink,
  saveFratMembers,
} from "@/lib/frats/store";
import { ensureRoomTokenPin, type ChatAuthorVM } from "@/lib/chat/store";

const BACK_HREF = "/communities?tab=frats";

// Resolution through the demo table follows the viewer's demo switch: a
// link written while the switch was on must degrade to the honest
// short-mint rendering once it is off — never invented metadata. Plain
// `next dev` without the beta flag keeps the local table (a build constant,
// not the switch).
const ROW_BY_MINT = new Map(
  DEMO_MARKET_ROWS.map((r) => [demoMintForTicker(r.ticker), r])
);
const DEV_ROWS = !DEMO_MODE && process.env.NODE_ENV === "development";
function demoRowFor(mint: string | null, demo: boolean) {
  if (!mint) return undefined;
  if (!demo && !DEV_ROWS) return undefined;
  return ROW_BY_MINT.get(mint);
}

/** Dock content for a frat: token picker > chart/leaderboard (when a
 *  token is linked) > nothing. Same clear-content-not-station rule as the
 *  other rooms. */
function useFratDock(
  s: FratVM | null,
  linkedMint: string | null,
  pickerOpen: boolean,
  onPick: (t: PickedToken) => void,
  onPickerClose: () => void,
  membersUx: {
    open: boolean;
    isAdmin: boolean;
    /** Server frat with payouts ON (FratProfile's short-circuit). */
    payoutsOn: boolean;
    error: string | null;
    onChange: (next: FratMemberVM[]) => void;
    onClose: () => void;
  },
  /** The viewer's demo switch — display lookups only (the demo table and
   *  the demo launch registry), never access. */
  demo: boolean
) {
  const { setDockExtended, setDockOverride, providerPresent } = useDockUx();
  const wideDesktop = useWideDesktop();
  // The dock can only HOST content when it's wide enough AND a provider
  // exists (benches have none) — below that, the picker gets a centered
  // sheet and Chart routes to the token page instead.
  const canDock = wideDesktop && providerPresent;
  const router = useRouter();
  const [panelMode, setPanelMode] = useState<RoomPanelMode>("chat");
  useEffect(() => {
    if (!s || !canDock) return;
    if (pickerOpen) {
      setDockExtended(true);
      setDockOverride(
        <TokenPickerPanel
          key={`picker-${s.id}`}
          onPick={onPick}
          onClose={onPickerClose}
        />
      );
      return () => setDockOverride(null);
    }
    if (membersUx.open) {
      setDockExtended(true);
      setDockOverride(
        <MembersPanel
          key={`members-${s.id}`}
          fratName={s.name}
          members={s.members}
          isAdmin={membersUx.isAdmin}
          payoutsOn={membersUx.payoutsOn}
          onChange={membersUx.onChange}
          onClose={membersUx.onClose}
          errorText={membersUx.error}
        />
      );
      return () => setDockOverride(null);
    }
    if (panelMode === "chat" || !linkedMint) {
      // Clear the CONTENT only — the station stays as the user left it.
      setDockOverride(null);
      return;
    }
    setDockExtended(true);
    const row = demoRowFor(linkedMint, demo);
    if (panelMode === "leaderboard") {
      if (!row) {
        // Switch-off: no demo table to fabricate holders/activity from —
        // degrade like the chart branch instead of inventing data.
        setDockOverride(null);
        setPanelMode("chat");
        return;
      }
      const ticker = row.ticker;
      const rnd = mulberry32(seedFrom(`sq-holders-${linkedMint}`));
      const rows = s.members
        .map((m) => ({
          handle: m.handle,
          displayName: m.displayName,
          avatarUrl: m.avatarUrl,
        }))
        .map((r, i) => {
          const pct =
            i === 0 ? 8 + rnd() * 5 : Math.max(0.3, (8 - i) * (0.5 + rnd() * 0.5));
          return {
            ...r,
            value: `${pct.toFixed(1)}%`,
            // Founder 2026-08-18: the actual amount held under the %, not
            // the word "held" (demo 1B-supply convention: pct × 10M).
            valueSub: formatCompact(pct * 10_000_000),
          };
        });
      const actRnd = mulberry32(seedFrom(`sq-activity-${linkedMint}`));
      const actCast = s.members.map((m) => m.handle);
      const buysSells: RoomActivityRow[] = Array.from({ length: 7 }, (_, i) => {
        const buy = actRnd() > 0.4;
        return {
          id: `bs-${i}`,
          kind: buy ? ("buy" as const) : ("sell" as const),
          handle: actCast[Math.floor(actRnd() * actCast.length)],
          headline: `${(2 + actRnd() * 40).toFixed(1)}K $${ticker} · $${Math.round(30 + actRnd() * 600)}`,
          time: `${Math.round(1 + i * 4 + actRnd() * 5)}m ago`,
        };
      });
      const calls: RoomActivityRow[] = Array.from({ length: 4 }, (_, i) => ({
        id: `call-${i}`,
        kind: "call" as const,
        handle: actCast[Math.floor(actRnd() * actCast.length)],
        headline: `called $${ticker} @ ${formatUsdCompact((row?.marketCapUsd ?? 1_000_000) * (0.5 + actRnd() * 0.6))} MC`,
        time: `${Math.round(6 + i * 30 + actRnd() * 15)}m ago`,
      }));
      setDockOverride(
        <RoomLeaderboardPanel
          key={`lb-${s.id}-${linkedMint}`}
          title={`${s.name} leaderboard`}
          subtitle={`top $${ticker} holders`}
          rows={rows}
          onClose={() => setPanelMode("chat")}
          activity={{ buysSells, calls }}
          composeCall={{
            ticker,
            name: row?.name ?? s.name,
            imageUrl: null,
            viewerHandle: null,
          }}
          devWallet={{
            contractAddress: linkedMint,
            address: `${linkedMint.slice(0, 4)}…${linkedMint.slice(-4)}`,
            href: `https://solscan.io/token/${linkedMint}`,
            holds: `holds ${(2 + rnd() * 6).toFixed(1)}%`,
          }}
        />
      );
      return () => setDockOverride(null);
    }
    // chart
    const launch = demoFairLaunches(demo).find((l) => l.mint === linkedMint);
    if (!launch) {
      // Flag-off dev: the picker's dev-gated rows have no launch entry —
      // don't leave the Chart tab active over a dead dock.
      setDockOverride(null);
      setPanelMode("chat");
      return;
    }
    const entry = terminalEntryFromLaunch(launch, demo, "new");
    setDockOverride(
      <DockTokenSemiView
        key={linkedMint}
        token={entryToTv2Token(entry)}
        onExpand={() =>
          router.push(`/launchpad?tab=dex&v2=${linkedMint}`, { scroll: false })
        }
        onClose={() => setPanelMode("chat")}
      />
    );
    return () => setDockOverride(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.id, s?.members, canDock, panelMode, linkedMint, pickerOpen, membersUx.open, membersUx.payoutsOn, membersUx.error, demo]);
  return { panelMode, setPanelMode, canDock };
}

export function FratRoom({
  id,
  fixture,
}: {
  id: string;
  /** Dev-only /sq-preview override — flag-off design bench resolves the
   *  demo cohort without touching NEXT_PUBLIC_DEMO_MODE. */
  fixture?: FratVM[];
}) {
  // Resolve AFTER mount — localStorage is client-only.
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "missing" }
    | {
        status: "ready";
        s: FratVM;
        member: boolean;
        admin: boolean;
        /** Resolved from GET /api/frats/[id] — roster edits and token
         *  links must ALSO sync through the PATCH endpoints. */
        server: boolean;
        /** The roster as SEEDED (pre-overlay) — chat history seeds from
         *  this so a Manage-Members edit never re-rolls who said what. */
        seedCast: FratVM["members"];
        /** The signed-in viewer's @handle (server path only) — threaded
         *  into ChatRoom so the viewer's own persisted messages read as
         *  `mine` on reload/other devices. */
        viewerHandle?: string | null;
        /** The signed-in viewer's user id (server path only) — who to take
         *  off the shown roster when the room says the viewer was removed
         *  (ChatRoom's onMembershipLost). */
        viewerId?: string | null;
        /** Server frats only: the viewer IS Frat.creatorId — the one caller
         *  PATCH /api/frats/[id]/link accepts (403 NOT_ADMIN for anyone
         *  else). Never the dev/beta grant that `admin` carries: that grant
         *  is visual, and the server refuses it. */
        creator?: boolean;
        /** The frat has NO server backend: a demo-cohort / bench fixture, or
         *  one only this browser created (isLocal). Its room is the local
         *  layer from the first frame (ChatRoom's backendless). NOT a local
         *  MIRROR of a server frat — that resolves here when /api/frats/[id]
         *  failed for a moment, and its room must still ask the server. */
        backendless?: boolean;
      }
  >({ status: "loading" });
  const [linkedMint, setLinkedMint] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  // The viewer's demo switch. CONTENT only: the demo cohort, the demo-table
  // token pin and the demo live pin (frat liveness is demo-only in
  // lib/frats/demo.ts; its pin opens a space-<handle> demo room). Membership
  // stays on the build flag: it is access, not content.
  const demoOn = useDemoMode();

  useEffect(() => {
    let alive = true;

    // Client-side fallback — the pre-API resolution: frat stores + the
    // former Syndicates cohort/localStorage, adapted (unified category,
    // founder 2026-08-18). The cohort resolves only with the viewer's demo
    // switch on (switch-off, a cohort id is "Frat not found"); a frat that
    // does resolve keeps its DEMO_MODE/dev membership exactly as before.
    const resolveClient = () => {
      const locals = [
        ...loadLocalFrats(),
        ...loadLocalSyndicates().map(fratFromSyndicate),
      ];
      const all = [
        ...locals,
        ...(fixture ?? [
          ...demoFrats(demoOn),
          ...demoSyndicates(demoOn).map(fratFromSyndicate),
        ]),
      ];
      let s = all.find((x) => x.id === id);
      if (!s) {
        setState({ status: "missing" });
        return;
      }
      // A local row without isLocal is a server frat's offline mirror
      // (CreateDockPanel) — it has a backend; everything else here has none.
      const backendless = s.isLocal === true || !locals.includes(s);
      // Admin roster edits overlay the seeded members (Manage Members) —
      // but chat history keeps seeding from the ORIGINAL roster.
      const seedCast = s.members;
      const overlay = loadFratMembers(s.id);
      if (overlay) s = { ...s, members: overlay };
      const member =
        s.isLocal === true ||
        DEMO_MODE ||
        process.env.NODE_ENV === "development";
      setState({ status: "ready", s, member, admin: member, server: false, seedCast, backendless });
      // Link overlay: the store beats the seeded value (demo frats can
      // link/unlink in-browser too).
      setLinkedMint(loadFratLink(s.id) ?? s.linkedMint ?? null);
    };

    // Server-first (founder vision 2026-08-27): /api/frats/[id] is the
    // source of truth; demo-cohort and local-only ids 404 there and fall
    // through to the client resolution above.
    void fetchServerFrat(id).then(async (server) => {
      if (!alive) return;
      if (!server) {
        resolveClient();
        return;
      }
      // Viewer identity the way client components already read it
      // (NewMessageModal's /api/me recipe); signed-out/offline → null.
      let viewerHandle: string | null = null;
      let viewerId: string | null = null;
      try {
        const res = await fetch("/api/me", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as {
            user?: { username?: unknown; id?: unknown };
          } | null;
          const u = data?.user?.username;
          viewerHandle = typeof u === "string" ? u.toLowerCase() : null;
          const uid = data?.user?.id;
          viewerId = typeof uid === "string" ? uid : null;
        }
      } catch {
        /* membership falls back to the demo/dev grants below. */
      }
      if (!alive) return;
      const seedCast = server.members;
      const overlay = loadFratMembers(server.id);
      const s = overlay ? { ...server, members: overlay } : server;
      // ── IDENTITY IS THE USER ID; THE HANDLE IS ONLY A FALLBACK ──
      // FratMember.handle is written once at roster time and never rewritten,
      // and creatorHandle is the FOUNDER row's copy of it. Deriving ownership
      // from that string meant a founder who renamed themselves in settings —
      // a supported, unrestricted action — silently and permanently lost their
      // own frat: `member` false hits the members-only wall before the room
      // even renders, while the SERVER still treats them as creator
      // (frat.creatorId) and happily accepts their mutations. Renamed ordinary
      // members hit the same wall.
      //
      // The handle comparison stays as a FALLBACK, for rows the server could
      // not resolve to an account (demo cast, teammates named before they
      // signed up) and for the client-only demo frats, which carry no ids.
      const isCreator =
        (viewerId !== null && viewerId === (server.creatorId || null)) ||
        (viewerHandle !== null &&
          viewerHandle === (server.creatorHandle ?? "").toLowerCase());
      const inRoster =
        (viewerId !== null &&
          s.members.some((m) => m.userId !== null && m.userId === viewerId)) ||
        (viewerHandle !== null &&
          s.members.some((m) => m.handle.toLowerCase() === viewerHandle));
      // DEMO_MODE/dev keep the benches walkable, same grant as ever.
      const devGrant =
        DEMO_MODE || process.env.NODE_ENV === "development";
      setState({
        status: "ready",
        s,
        member: isCreator || inRoster || devGrant,
        admin: isCreator || devGrant,
        server: true,
        seedCast,
        viewerHandle,
        viewerId,
        // The id half of isCreator, exactly the route's own check
        // (frat.creatorId === user.id) — the handle fallback can drift.
        creator: viewerId !== null && viewerId === (server.creatorId || null),
      });
      setLinkedMint(loadFratLink(s.id) ?? s.linkedMint ?? null);
    });

    return () => {
      alive = false;
    };
  }, [id, fixture, demoOn]);

  // Former-syndicate crews shipped to beta with chat under `s-<id>` —
  // keep that key so their history follows them into the unified room.
  const roomKey = id.startsWith("syn-") ? `s-${id}` : `sq-${id}`;
  const announceRef = useRef<((text: string) => void) | null>(null);

  // Lightweight action toast — ChatRoom's in-room strip recipe.
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  };
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  const onPick = (t: PickedToken) => {
    const prevMint = linkedMint;
    const announce = () =>
      announceRef.current?.(`@you linked $${t.ticker} to the frat`);
    saveFratLink(id, t.mint);
    // Fresh stamp + unhide so the just-linked token heads the pin stack.
    ensureRoomTokenPin(roomKey, true);
    setLinkedMint(t.mint);
    setPickerOpen(false);
    setPanelMode("chart");
    // Server frats ALSO sync the link — the localStorage write above is
    // the optimistic layer; a refused PATCH reverts it honestly. The
    // "@you linked" line is the success, so on a server frat it is written
    // only once the PATCH answers ok: it is a stored room line, and posting
    // it first left "linked" in the history after every refusal.
    if (state.status === "ready" && state.server) {
      void fetch(`/api/frats/${encodeURIComponent(id)}/link`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mint: t.mint }),
      })
        .then(async (res) => {
          if (res.ok) {
            announce();
            return;
          }
          const data = (await res.json().catch(() => null)) as {
            error?: unknown;
          } | null;
          throw new Error(typeof data?.error === "string" ? data.error : String(res.status));
        })
        .catch((e: Error) => {
          saveFratLink(id, prevMint);
          setLinkedMint(prevMint);
          setPanelMode("chat");
          // A refusal is not a blip: "try again" would never succeed.
          showToast(
            e.message === "NOT_ADMIN"
              ? "Only the frat's founder can link a token."
              : e.message === "UNAUTHORIZED"
                ? "Sign in to link a token."
                : `$${t.ticker} didn't link — try again`
          );
        });
      return;
    }
    announce();
  };

  // Admin roster edits persist to the overlay and update the live room
  // (header count + panel) in place. Server frats sync through PATCH
  // /api/frats/[id]/members on top — overlay stays as the optimistic
  // layer and reverts (with an inline error) when the server refuses.
  const onMembersChange = (next: FratMemberVM[]) => {
    const prev = state.status === "ready" ? state.s.members : null;
    saveFratMembers(id, next);
    setState((p) =>
      p.status === "ready" ? { ...p, s: { ...p.s, members: next } } : p
    );
    if (state.status !== "ready" || !state.server) return;
    setMembersError(null);
    void fetch(`/api/frats/${encodeURIComponent(id)}/members`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      // FOUNDER rows are excluded: the server keeps that row itself and skips
      // only the founder's CURRENT username, so echoing a renamed founder's
      // FROZEN roster handle back made the rebuild try to recreate it as a
      // MEMBER row and 500 on @@unique([fratId, handle]) — every roster save
      // failing for exactly the person R108 handed the Manage button to.
      body: JSON.stringify({
        members: next.filter((m) => !m.founder).map((m) => m.handle),
      }),
    })
      .then(async (res) => {
        if (res.ok) return;
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error ?? "SYNC_FAILED");
      })
      .catch((e: Error) => {
        if (prev) {
          saveFratMembers(id, prev);
          setState((p) =>
            p.status === "ready" ? { ...p, s: { ...p.s, members: prev } } : p
          );
        }
        setMembersError(
          e.message === "PAYOUTS_NEEDS_3_VERIFIED"
            ? "Payouts are on — the roster must keep 3+ Verified members."
            : e.message === "NOT_ADMIN"
              ? "Only the frat's founder can edit the roster."
              : "Roster change didn't save — try again."
        );
      });
  };

  const roomIsAdmin = state.status === "ready" && state.admin;
  // A server frat with payouts ON passed the server's 3-Verified gate at
  // registration (and the server still enforces it on roster edits) — the
  // Manage banner trusts that, as FratProfile does, instead of the demo cast.
  const payoutsOn =
    state.status === "ready" && state.server && state.s.payoutsEnabled === true;

  const { panelMode, setPanelMode, canDock } = useFratDock(
    state.status === "ready" && state.member ? state.s : null,
    linkedMint,
    pickerOpen,
    onPick,
    () => setPickerOpen(false),
    {
      open: membersOpen,
      isAdmin: roomIsAdmin,
      payoutsOn,
      error: membersError,
      onChange: onMembersChange,
      onClose: () => setMembersOpen(false),
    },
    demoOn
  );

  const isAdmin = roomIsAdmin;
  const [roomHearts, setRoomHearts] = useState(0);
  const [roomDiamonds, setRoomDiamonds] = useState(0);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const { openRoom } = useLiveRoom();

  const linkedRow = demoRowFor(linkedMint, demoOn) ?? null;
  const roomRouter = useRouter();
  const tokenPin = useMemo(() => {
    if (!linkedMint) return undefined;
    return {
      label: linkedRow ? `$${linkedRow.ticker} · ${linkedRow.name}` : `${linkedMint.slice(0, 4)}…${linkedMint.slice(-4)}`,
      sub: linkedRow ? `${formatUsdCompact(linkedRow.marketCapUsd)} MC` : undefined,
      glyph: linkedRow?.emoji ?? null,
      // What the pin's ⋮ share actions resolve — they appear only when this
      // answers a REAL launch (never a fixture: the picker's demo rows get
      // none), see ChatRoom's tokenItems.
      mint: linkedMint,
      // Without a dock to host the chart, Chart goes to the REAL token
      // page — never a silent no-op.
      onOpen: () =>
        canDock
          ? setPanelMode("chart")
          : roomRouter.push(`/launchpad?tab=dex&v2=${linkedMint}`, {
              scroll: false,
            }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedMint, linkedRow, canDock]);

  if (state.status === "loading") {
    return <div className="min-h-[40vh]" aria-busy="true" />;
  }

  if (state.status === "missing") {
    return (
      <div className="mx-auto max-w-md pt-10 text-center">
        <span className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/10">
          <MessageCircle size={22} />
        </span>
        <h1 className="text-lg font-bold text-white">Frat not found</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-ink-400">
          This frat isn&apos;t on the board (or was created in a different
          browser).
        </p>
        <Link
          href={BACK_HREF}
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-green-300 transition hover:text-green-200"
        >
          <ArrowLeft size={15} /> Back to Frats
        </Link>
      </div>
    );
  }

  const { s, member } = state;

  if (!member) {
    return (
      <div className="mx-auto max-w-md pt-10 text-center">
        <span className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/10">
          <Lock size={22} />
        </span>
        <h1 className="text-lg font-bold text-white">{s.name} is members-only</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-ink-400">
          Only the {s.members.length} members of this Frat can enter its
          chat.
        </p>
        <Link
          href={BACK_HREF}
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-green-300 transition hover:text-green-200"
        >
          <ArrowLeft size={15} /> Back to Frats
        </Link>
      </div>
    );
  }

  const cast: ChatAuthorVM[] = state.seedCast.map((m) => ({
    handle: m.handle,
    displayName: m.displayName,
    avatarUrl: m.avatarUrl,
  }));

  const founder = s.members[0];
  const liveListeners =
    140 + Math.floor(mulberry32(seedFrom(`sq-live-${s.id}`))() * 900);

  return (
    // The Messages shell's full-height recipe (see /messages/layout.tsx).
    <div className="-mx-4 flex h-[calc(100dvh-4rem)] flex-col overflow-hidden pb-[calc(4.25rem+env(safe-area-inset-bottom))] lg:-mb-6 lg:-mt-4 lg:h-[calc(100vh-60px)] lg:pb-0">
      <header className="mx-3 mt-2 flex h-[60px] shrink-0 items-center gap-3 rounded-2xl border border-ink-700/70 bg-ink-900/85 px-3 backdrop-blur-md">
        <Link
          href={BACK_HREF}
          aria-label="Back to Frats"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white"
        >
          <ArrowLeft size={17} />
        </Link>
        <span className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700">
          <CommunityArt
            ticker={s.artSeed}
            motif={s.motif}
            hue={s.hue}
            imageUrl={s.imageUrl ?? null}
            tag="room"
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-bold text-white">
            {s.name}
          </div>
          {isAdmin ? (
            <button
              type="button"
              onClick={() => {
                setMembersError(null);
                setMembersOpen(true);
              }}
              aria-label="Manage registered members"
              className="mt-px flex items-center gap-1 text-[11.5px] tabular-nums text-ink-400 transition hover:text-green-300"
            >
              <Users size={11} /> {formatCount(s.members.length)} members
              <span className="font-bold text-green-300/90">· Manage</span>
            </button>
          ) : (
            <div className="mt-px flex items-center gap-1 text-[11.5px] tabular-nums text-ink-400">
              <Users size={11} /> {formatCount(s.members.length)} members
            </div>
          )}
        </div>
        <span
          ref={diamondRef}
          className="hidden shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900/70 px-2 py-1 sm:inline-flex"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-rose-300">
            ♥ {formatCount(roomHearts)}
          </span>
          <span className="text-ink-700">·</span>
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300">
            <Diamond size={11} strokeWidth={2.5} /> {formatCount(roomDiamonds)}
          </span>
        </span>
      </header>

      <ChatRoom
        roomKey={roomKey}
        roomName={s.name}
        cast={cast}
        viewerHandle={state.status === "ready" ? (state.viewerHandle ?? null) : null}
        backendless={state.status === "ready" && state.backendless === true}
        isAdmin={isAdmin}
        panelTabs={{
          // Chart/Leaderboard only exist once a token is linked; the +
          // button (Link a Token / View Profile) renders regardless.
          options: linkedMint && canDock ? ["chart", "leaderboard"] : [],
          active: panelMode,
          onSelect: setPanelMode,
        }}
        // Link a Token only where the link can land: a local/demo frat links
        // in-browser; a server frat's PATCH accepts its creator alone.
        onLinkToken={
          !state.server || state.creator ? () => setPickerOpen(true) : undefined
        }
        onViewProfile={() => roomRouter.push(`/sq/${id}/profile`)}
        tokenPin={tokenPin}
        announceRef={announceRef}
        // The owner kicked or banned the viewer (the server took the roster
        // row): the header's roster stops counting them. The room itself
        // shows the final "removed" / "banned" state.
        onMembershipLost={() =>
          setState((p) => {
            if (p.status !== "ready" || !p.server) return p;
            const isViewer = (m: FratVM["members"][number]) =>
              p.viewerId && m.userId
                ? m.userId === p.viewerId
                : !!p.viewerHandle && m.handle.toLowerCase() === p.viewerHandle;
            const members = p.s.members.filter((m) => m.founder || !isViewer(m));
            return members.length === p.s.members.length
              ? p
              : { ...p, s: { ...p.s, members } };
          })
        }
        livePin={
          demoOn && s.isLive && founder
            ? {
                label: `@${founder.handle} is live — ${s.name} space`,
                listeners: liveListeners,
                // Mock-room convention (space-<handle>) until real
                // streamIds thread through (LiveSpaceCard's rule).
                onJoin: () => openRoom(`space-${founder.handle}`),
              }
            : undefined
        }
        engagementTargets={{ diamondRef }}
        onEngagement={(h, d) => {
          setRoomHearts(h);
          setRoomDiamonds(d);
        }}
      />

      {/* Link-a-Token fallback — same sheet recipe as the Create flow:
          when the dock can't host the picker (narrow viewport or no
          provider), the SAME panel renders centered, so the menu item is
          never a silent no-op. */}
      {membersOpen && !canDock && (
        <div className="fixed inset-0 z-[120] grid place-items-center px-4 py-6">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMembersOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Registered members"
            className="relative h-[min(88vh,640px)] w-full max-w-md"
          >
            <MembersPanel
              fratName={s.name}
              members={s.members}
              isAdmin={isAdmin}
              payoutsOn={payoutsOn}
              onChange={onMembersChange}
              onClose={() => setMembersOpen(false)}
              errorText={membersError}
            />
          </div>
        </div>
      )}
      {pickerOpen && !canDock && (
        <div className="fixed inset-0 z-[120] grid place-items-center px-4 py-6">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setPickerOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Link a Token"
            className="relative h-[min(88vh,640px)] w-full max-w-md"
          >
            <TokenPickerPanel
              onPick={onPick}
              onClose={() => setPickerOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Action toast — ChatRoom's strip recipe, floated over the room
          (link-sync reverts announce here so a failure is never silent). */}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[130] flex justify-center">
          <span className="animate-sigma-pop-in rounded-xl border border-ink-600 bg-ink-800 px-4 py-2 text-[12.5px] font-semibold text-white shadow-2xl">
            {toast}
          </span>
        </div>
      )}
    </div>
  );
}
