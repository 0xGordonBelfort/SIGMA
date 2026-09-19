"use client";

// LiveSpacesBench — the review shell around the REAL Live Room v2.
//
// It mounts `NewLiveRoomPreview` (the exact component LiveRoomController
// mounts app-wide) and drives it with different props so a reviewer can see
// what each viewer role genuinely gets. There is no re-implementation and no
// styling fork: everything inside the phone frame is the production room.
//
// TWO BENCH VIEWS:
//
//   ROLE VIEWS  — the room mounted `embedded` (the production mount shape: the
//                 dock / modal / bubble all mount it this way, and its own dev
//                 toggle bar is suppressed), with `roomMeta.viewerIsHost`
//                 driving the room's real host predicate. This is the same prop
//                 path LiveRoomController uses in production, so the host view
//                 here is the production host view and the audience view is the
//                 production deny-by-default view.
//
//                 LINK STATE now runs through a real prop: `tokenState` seeds
//                 (and re-syncs) the room's `attachedToken` / `graduated`. It
//                 is ROOM CONTENT, not a permission — see the note on the prop
//                 in NewLiveRoomPreview. Because of it, every combination of
//                 {host, co-host, speaker, audience} × {not linked, bonding,
//                 graduated} is now reachable in the production mount shape.
//
//   TOKEN VIEWS — the room mounted standalone (`embedded={false}`), which is
//                 the room's OWN design-review mode: it renders its real
//                 No Token / Bonding Curve / Graduated switch, its Host /
//                 Audience switch, the Tag cycler and the Incoming SC button
//                 above the frame. Kept because that bar is a genuine part of
//                 the room and reviewers use it — but it is no longer the ONLY
//                 way to reach the linked states.
//
// OVERLAYS. The founder iterates on overlays here, so the rail carries a real
// Overlay Presets editor. It writes the SAME localStorage store the
// create-a-space form writes (`useCustomOverlays`), which is what the room's
// ⋯ → Overlays menu reads. The bench deliberately does NOT set the room's
// active overlay itself: applying one stays the host-gated ⋯ → Overlays menu
// inside the room, so nothing here can hand an audience member a host control.

import { useEffect, useMemo, useState } from "react";
import {
  NewLiveRoomPreview,
  type LiveRoomTokenState,
  type PreviewCurrentUser,
} from "@/components/liveroom/NewLiveRoomPreview";
import { DEMO_MODE } from "@/lib/demoMode";
import {
  MAX_OVERLAYS,
  OVERLAY_RECOMMENDED,
  useCustomOverlays,
} from "@/lib/liveroom/useCustomOverlays";
import {
  GATE_ROWS,
  ROLE_LABEL,
  unmetIntent,
  type BenchRole,
} from "./gatingMatrix";
import {
  BENCH_JOINED_ROOM_LISTENERS,
  BENCH_JOINED_ROOM_TITLE,
  BENCH_OWN_ROOM_LISTENERS,
  BENCH_OWN_ROOM_TITLE,
  joinedRoomHostUsername,
} from "./benchFixtures";
import { SAMPLE_OVERLAYS } from "./overlayFixtures";

type BenchView = "roles" | "token";

const ROLES: BenchRole[] = ["host", "cohost", "speaker", "audience"];

const LINK_STATES: { id: LiveRoomTokenState; label: string; sub: string }[] = [
  { id: "none", label: "Not linked", sub: 'tokenState="none"' },
  { id: "bonding", label: "Bonding curve", sub: 'tokenState="bonding"' },
  { id: "graduated", label: "Graduated", sub: 'tokenState="graduated"' },
];

const LINK_LABEL: Record<LiveRoomTokenState, string> = {
  none: "ROOM NOT LINKED TO A TOKEN",
  bonding: "LINKED · BONDING CURVE",
  graduated: "LINKED · GRADUATED",
};

export function LiveSpacesBench({
  currentUser,
}: {
  currentUser: PreviewCurrentUser;
}) {
  const [view, setView] = useState<BenchView>("roles");
  const [role, setRole] = useState<BenchRole>("host");
  const [linkState, setLinkState] = useState<LiveRoomTokenState>("none");
  // Bumped by the rail's "Fire incoming Super Chat" button → the room fires one
  // inbound Super Chat, which is what drives the Super Chat overlay banner.
  const [superChatPing, setSuperChatPing] = useState(0);

  // The joined room's host must not be the viewer, or the room's identity
  // match (hostUsername === currentUser.username) would promote the viewer to
  // host and the three non-host views would silently become host views.
  const otherHost = joinedRoomHostUsername(currentUser.username);

  // The room's own host predicate: `viewerIsRoomHost` is true only when the
  // opener said so. Co-host / speaker / audience all omit it — which is
  // exactly what the component grants those roles today.
  const roomProps = useMemo(() => {
    if (role === "host") {
      return {
        meta: {
          title: BENCH_OWN_ROOM_TITLE,
          hostName: currentUser.displayName ?? currentUser.username,
          hostUsername: currentUser.username,
          hostUserId: currentUser.id,
          hostAvatarUrl: currentUser.avatarUrl,
          listenerCount: BENCH_OWN_ROOM_LISTENERS,
          viewerIsHost: true,
        },
      };
    }
    return {
      meta: {
        title: BENCH_JOINED_ROOM_TITLE,
        hostName: "Aurelia",
        hostUsername: otherHost,
        hostAvatarUrl: null,
        listenerCount: BENCH_JOINED_ROOM_LISTENERS,
        // viewerIsHost deliberately omitted — deny by default.
      },
    };
  }, [role, currentUser, otherHost]);

  const unmet = unmetIntent(role);

  return (
    <main className="min-h-screen w-full bg-[#0b0b0b] text-ink-100">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-6 px-4 py-6 xl:flex-row xl:items-start">
        {/* ── Control + report rail ───────────────────────────────────── */}
        <aside className="w-full shrink-0 xl:w-[420px]">
          <h1 className="text-[19px] font-extrabold tracking-tight text-white">
            Live Spaces — design, overlay &amp; role-gating bench
          </h1>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
            Mounts the real <Code>NewLiveRoomPreview</Code> — the same component{" "}
            <Code>LiveRoomController</Code> mounts app-wide. Dev-only route
            (hard 404 outside <Code>next dev</Code>), so it renders on{" "}
            <b className="text-ink-200">:3050 and :3060 alike</b> — both servers
            run this same code.
          </p>

          {/* Bench view switcher */}
          <div className="mt-5">
            <RailLabel>Bench view</RailLabel>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <Seg
                active={view === "roles"}
                onClick={() => setView("roles")}
                label="Role views"
                sub="embedded — the app mount"
              />
              <Seg
                active={view === "token"}
                onClick={() => setView("token")}
                label="Token views"
                sub="standalone — room's own bar"
              />
            </div>
          </div>

          {view === "roles" ? (
            <>
              <div className="mt-4">
                <RailLabel>Viewer role</RailLabel>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {ROLES.map((r) => (
                    <Seg
                      key={r}
                      active={role === r}
                      onClick={() => setRole(r)}
                      label={ROLE_LABEL[r]}
                      sub={
                        r === "host"
                          ? "viewerIsHost: true"
                          : "viewerIsHost omitted"
                      }
                    />
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
                  Each button remounts the room with different props. Host
                  passes <Code>roomMeta.viewerIsHost = true</Code>; the other
                  three omit it, which is the room&rsquo;s deny-by-default
                  path.
                </p>
              </div>

              {/* THE NEW SEAM — link state, in the production mount shape. */}
              <div className="mt-4">
                <RailLabel>Link state</RailLabel>
                <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                  {LINK_STATES.map((s) => (
                    <Seg
                      key={s.id}
                      active={linkState === s.id}
                      onClick={() => setLinkState(s.id)}
                      label={s.label}
                      sub={s.sub}
                    />
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
                  Drives the room&rsquo;s real <Code>attachedToken</Code> /{" "}
                  <Code>graduated</Code> state through the{" "}
                  <Code>tokenState</Code> prop &mdash; live, without a remount,
                  so an overlay you picked survives the flip. Every role × every
                  link state is reachable here.
                </p>
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-500">
                  It is room CONTENT, not a grant: linking in-room is still{" "}
                  <Code>canLinkToken={"{isHost}"}</Code> and ⋯ &rarr; Remove
                  Token is still <Code>isCreator</Code>-gated. Watch the audience
                  view &mdash; it renders the token top bar (correct: the room
                  IS linked) with no Remove Token and no Link Token.
                </p>
              </div>

              {/* The finding. This is the whole point of the role toggles. */}
              {role !== "host" && (
                <Panel tone={role === "audience" ? "ok" : "warn"}>
                  <PanelTitle>
                    {role === "audience"
                      ? "Audience view — correct by construction"
                      : `${ROLE_LABEL[role]} view = the audience view`}
                  </PanelTitle>
                  {role === "audience" ? (
                    <p>
                      Every broadcast and moderation control is withheld. This
                      is the founder rule holding:{" "}
                      <i>the audience must never get broadcast controls.</i>
                    </p>
                  ) : (
                    <>
                      <p>
                        The room has <b>no {ROLE_LABEL[role].toLowerCase()}{" "}
                        viewer role</b>. Its only viewer-role state is{" "}
                        <Code>
                          useState&lt;&quot;host&quot; | &quot;audience&quot;&gt;
                        </Code>{" "}
                        and every gate below reads{" "}
                        <Code>isHost = role === &quot;host&quot;</Code>. So a{" "}
                        {ROLE_LABEL[role].toLowerCase()} is rendered the
                        audience surface — this frame is genuinely what they
                        get today, not a stand-in.
                      </p>
                      <p className="mt-2">
                        Direction matters: they are{" "}
                        <b>under-privileged, not over-privileged</b>, so the
                        audience-gating rule is not violated. But{" "}
                        {unmet.length} control
                        {unmet.length === 1 ? "" : "s"} the room&rsquo;s own
                        comments say a {ROLE_LABEL[role].toLowerCase()} should
                        have are withheld:
                      </p>
                      <ul className="mt-1.5 space-y-0.5">
                        {unmet.map((r) => (
                          <li key={r.control} className="flex gap-1.5">
                            <span className="text-ink-500">·</span>
                            <span>{r.control}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </Panel>
              )}
            </>
          ) : (
            <Panel tone="info">
              <PanelTitle>Token views = the room&rsquo;s own bar</PanelTitle>
              <p>
                Standalone (<Code>embedded=false</Code>) the room renders its own
                review bar above the frame &rarr;{" "}
                <b className="text-ink-200">
                  Host / Audience · No Token · Bonding Curve · Graduated · Tag ·
                  Incoming SC
                </b>
                . That bar is production code, so it stays here.
              </p>
              <p className="mt-2">
                It is no longer the only seam, though: standalone forces{" "}
                <Code>viewerIsRoomHost = !embedded</Code> &rarr; true, so this
                mount can never show a REAL joined-room audience. For{" "}
                <b className="text-ink-200">audience × linked token</b> in the
                shape the dock and modal actually mount, use{" "}
                <b className="text-ink-200">Role views</b> and its Link state
                switch.
              </p>
            </Panel>
          )}

          {/* ── Overlay bench ─────────────────────────────────────────── */}
          <OverlayBench
            onFireSuperChat={() => setSuperChatPing((n) => n + 1)}
            canFire={view === "roles"}
          />

          {/* Fixture provenance — stated on the surface, not just in a report. */}
          <Panel tone="info">
            <PanelTitle>Fixtures</PanelTitle>
            <p>
              Room title, host identity and listener counts are supplied{" "}
              <b>directly as props</b> by this dev-only route (the{" "}
              <Code>/preview</Code> pattern) — never through{" "}
              <Code>NEXT_PUBLIC_DEMO_MODE</Code>.
            </p>
            <p className="mt-2">
              <b className="text-ink-200">
                NEXT_PUBLIC_DEMO_MODE is currently{" "}
                {DEMO_MODE ? "ON" : "OFF"}.
              </b>{" "}
              {DEMO_MODE
                ? "The room's seeded stage (co-host Devon, speaker Ivy, three listeners, two pending requests) is rendering, and an incoming Super Chat auto-fires every 13s."
                : "The room's own stage furniture — co-host Devon, speaker Ivy, the three listeners and the pending speak-requests — lives inside NewLiveRoomPreview behind that flag with no prop seam, so the grid renders empty here. That is the room's real empty state; flipping the one env var populates it. The Fire button above works either way."}
            </p>
          </Panel>

          {/* The matrix */}
          <div className="mt-5">
            <RailLabel>
              Gating matrix — {GATE_ROWS.length} controls × 4 roles
            </RailLabel>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
              ✓ = renders · &mdash; = withheld. Every predicate is transcribed
              from the room&rsquo;s own source. A ⚠ marks a control the
              room&rsquo;s comments intend for that role but the code withholds.
            </p>
            <div className="mt-2 overflow-x-auto rounded-lg border border-ink-700">
              <table className="w-full min-w-[380px] border-collapse text-left">
                <thead>
                  <tr className="bg-ink-900">
                    <th className="px-2 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-ink-400">
                      Control
                    </th>
                    {ROLES.map((r) => (
                      <th
                        key={r}
                        className={
                          "px-1 py-1.5 text-center text-[10px] font-extrabold uppercase tracking-wider " +
                          (view === "roles" && role === r
                            ? "bg-green-500/15 text-green-300"
                            : "text-ink-400")
                        }
                      >
                        {ROLE_LABEL[r].slice(0, 4)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {GATE_ROWS.map((row) => (
                    <tr
                      key={row.control}
                      className="border-t border-ink-800 align-top"
                    >
                      <td className="px-2 py-1.5">
                        <div className="text-[11.5px] font-semibold leading-snug text-ink-100">
                          {row.control}
                        </div>
                        <div className="mt-0.5 font-mono text-[9.5px] leading-snug text-green-300/70">
                          {row.predicate}
                        </div>
                        <div className="font-mono text-[9px] leading-snug text-ink-500">
                          {row.source}
                        </div>
                        {row.note && (
                          <div className="mt-1 text-[10px] leading-snug text-ink-400">
                            {row.note}
                          </div>
                        )}
                      </td>
                      {ROLES.map((r) => {
                        const granted = row.grants[r];
                        const intended = row.intent.includes(r);
                        return (
                          <td
                            key={r}
                            className={
                              "px-1 py-1.5 text-center " +
                              (view === "roles" && role === r
                                ? "bg-green-500/10"
                                : "")
                            }
                          >
                            {granted ? (
                              <span
                                className="text-[13px] font-black text-green-400"
                                title="renders for this role"
                              >
                                ✓
                              </span>
                            ) : intended ? (
                              <span
                                className="text-[13px] font-black text-amber-400/80"
                                title="the room's own comments intend this role to have it, but the code withholds it"
                              >
                                ⚠
                              </span>
                            ) : (
                              <span
                                className="text-[13px] font-black text-ink-600"
                                title="withheld"
                              >
                                &mdash;
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </aside>

        {/* ── The real room ───────────────────────────────────────────── */}
        <section className="flex min-w-0 flex-1 flex-col items-center">
          <div className="mb-3 w-full max-w-[560px] rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-green-300">
              {view === "roles"
                ? `${ROLE_LABEL[role]} · ${LINK_LABEL[linkState]}`
                : "Standalone mount · the room's own review bar is live below"}
            </div>
            <div className="mt-0.5 font-mono text-[10px] leading-snug text-ink-400">
              {view === "roles"
                ? `<NewLiveRoomPreview embedded roomId={null} tokenState="${linkState}" roomMeta={{ …${
                    role === "host" ? ", viewerIsHost: true" : " /* no viewerIsHost */"
                  } }} />`
                : "<NewLiveRoomPreview /> — embedded=false, so the room renders its own Host/Audience + token switches"}
            </div>
          </div>

          {view === "roles" ? (
            // Fixed 520×880 box: `embedded` hands sizing to the surface, which
            // is exactly how the dock and the modal mount it. The key is keyed
            // on ROLE only — link state now flows through a live prop, so
            // flipping it keeps the mount (and any overlay you picked) alive.
            <div
              key={`role-${role}`}
              className="w-full max-w-[520px] overflow-hidden"
              style={{ height: "min(880px, 88vh)" }}
            >
              <NewLiveRoomPreview
                currentUser={currentUser}
                embedded
                // null on purpose: a bench roomId would make the room POST
                // /api/streams/<id>/token for a stream row that does not
                // exist, and the room would show its "Audio couldn't connect"
                // banner. With no id the connection stays idle
                // (`enabled: embedded && Boolean(roomId)`).
                roomId={null}
                roomMeta={roomProps.meta}
                tokenState={linkState}
                superChatPing={superChatPing}
              />
            </div>
          ) : (
            <div key="standalone" className="w-full">
              <NewLiveRoomPreview currentUser={currentUser} />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/* ── Overlay bench ─────────────────────────────────────────────────────── */

// The overlay workbench: fills / edits / clears the SHARED preset store the
// room's ⋯ → Overlays menu reads, and fires the inbound event that drives the
// Super Chat overlay banner. It never sets the room's ACTIVE overlay — that
// stays the host-gated in-room menu, so this panel cannot become a way for an
// audience member to gain a broadcast control.
function OverlayBench({
  onFireSuperChat,
  canFire,
}: {
  onFireSuperChat: () => void;
  canFire: boolean;
}) {
  const { overlays: savedOverlays, add, remove, rename, clear } =
    useCustomOverlays();
  const [url, setUrl] = useState("");
  // useCustomOverlays reads localStorage in its LAZY INITIALIZER, so the first
  // client render already knows the saved presets while the server render saw
  // none. Rendering that list straight away is a hydration mismatch (Next's dev
  // overlay flags it as an error). Gate every store-derived bit behind a
  // post-mount flag: server + first client render agree on "empty", then the
  // real list syncs in. Same SSR-safe shape the room uses for its own
  // localStorage-backed Max AI toggles.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const overlays = mounted ? savedOverlays : [];
  const isFull = overlays.length >= MAX_OVERLAYS;

  const loadSamples = () => {
    // Top up to MAX_OVERLAYS without duplicating anything already saved.
    const have = new Set(overlays.map((o) => o.url));
    SAMPLE_OVERLAYS.filter((s) => !have.has(s.url)).forEach((s) =>
      add(s.url, s.name)
    );
  };

  return (
    <div className="mt-5 rounded-lg border border-green-400/30 bg-green-500/[0.06] px-3 py-2.5">
      <div className="text-[11px] font-extrabold uppercase tracking-wider text-green-300">
        Overlay bench
      </div>

      <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-200">
        Five overlay surfaces live in this room. Two need setup before they can
        be seen at all — this panel is that setup.
      </p>

      {/* 1 — branded overlay presets */}
      <div className="mt-3 border-t border-white/10 pt-2.5">
        <div className="text-[10px] font-extrabold uppercase tracking-wider text-ink-300">
          1 · Branded overlay presets{" "}
          <span className="text-ink-500">
            ({overlays.length}/{MAX_OVERLAYS})
          </span>
        </div>
        <p className="mt-1 text-[10.5px] leading-relaxed text-ink-400">
          Writes the same <Code>sigma:custom-overlays</Code> store a space&rsquo;s{" "}
          <b className="text-ink-200">Advanced → Custom Overlays</b> writes, which
          is what ⋯ &rarr; <b className="text-ink-200">Overlays</b> reads. With
          the store empty every Preset slot renders <i>empty</i> and no
          overlay can be applied at all — that was the real blocker to reviewing
          overlays here.
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <MiniBtn onClick={loadSamples} disabled={isFull}>
            Load sample overlays
          </MiniBtn>
          <MiniBtn onClick={clear} disabled={overlays.length === 0}>
            Clear all
          </MiniBtn>
        </div>

        {overlays.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {overlays.map((o, i) => (
              <li
                key={o.id}
                className="flex items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900/70 p-1.5"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={o.url}
                  alt=""
                  className="h-9 w-16 shrink-0 rounded border border-ink-700 bg-ink-950 object-cover"
                />
                <input
                  value={o.name}
                  onChange={(e) => rename(o.id, e.target.value)}
                  placeholder={`Preset ${i + 1}`}
                  aria-label={`Rename preset ${i + 1}`}
                  className="min-w-0 flex-1 rounded border border-ink-700 bg-ink-950 px-1.5 py-1 text-[11px] text-ink-100 outline-none focus:border-green-400/60"
                />
                <button
                  type="button"
                  onClick={() => remove(o.id)}
                  aria-label={`Remove preset ${i + 1}`}
                  className="shrink-0 rounded border border-ink-700 px-1.5 py-1 text-[10px] font-bold text-ink-300 transition hover:border-rose-400/60 hover:text-rose-300"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-2 flex gap-1.5">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste an image URL or data: URI"
            aria-label="Overlay image URL"
            className="min-w-0 flex-1 rounded border border-ink-700 bg-ink-950 px-1.5 py-1 text-[11px] text-ink-100 outline-none focus:border-green-400/60"
          />
          <MiniBtn
            onClick={() => {
              const v = url.trim();
              // add()'s return value IS trustworthy now — useCustomOverlays
              // became ref-backed (commit()), so it no longer resolves inside a
              // setState updater and no longer hands `null` back on success.
              // Guarding on `isFull` first is still the cheaper check: it skips
              // the call entirely once every slot is taken.
              if (!v || isFull) return;
              add(v);
              setUrl("");
            }}
            disabled={isFull || !url.trim()}
          >
            Add
          </MiniBtn>
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-ink-500">
          {OVERLAY_RECOMMENDED.hint} Apply one in-room via{" "}
          <b className="text-ink-300">⋯ → Overlays → Preset N</b> —{" "}
          <b className="text-ink-300">host only</b>, and only visible in the{" "}
          <b className="text-ink-300">Video</b> content mode (⋯ &rarr; Advanced
          &rarr; Video). The bench never sets the active overlay itself, so an
          audience mount cannot be handed one from out here.
        </p>
      </div>

      {/* 2 — the Super Chat overlay banner */}
      <div className="mt-3 border-t border-white/10 pt-2.5">
        <div className="text-[10px] font-extrabold uppercase tracking-wider text-ink-300">
          2 · Super Chat overlay banner
        </div>
        <p className="mt-1 text-[10.5px] leading-relaxed text-ink-400">
          Turn it on in-room at{" "}
          <b className="text-ink-200">
            ⋯ → Max AI → Show Super Chats as Overlay
          </b>{" "}
          (host only, persisted in localStorage), then fire one. Embedded mounts
          suppress the room&rsquo;s own &ldquo;Incoming SC&rdquo; button, so
          this is the seam for it.
        </p>
        <div className="mt-2">
          <MiniBtn onClick={onFireSuperChat} disabled={!canFire}>
            Fire incoming Super Chat
          </MiniBtn>
        </div>
        {!canFire && (
          <p className="mt-1.5 text-[10px] leading-relaxed text-ink-500">
            Token views mounts standalone — use the room&rsquo;s own{" "}
            <b className="text-ink-300">Incoming SC →</b> button above the frame.
          </p>
        )}
      </div>

      {/* 3 — the three that need no setup */}
      <div className="mt-3 border-t border-white/10 pt-2.5">
        <div className="text-[10px] font-extrabold uppercase tracking-wider text-ink-300">
          3 · Already reachable in-room
        </div>
        <ul className="mt-1 space-y-1 text-[10.5px] leading-relaxed text-ink-400">
          <li>
            <b className="text-ink-200">Fast Chat overlay</b> — enter fullscreen
            from the video panel, then the ⌨ toggle (host-gated,{" "}
            <Code>canToggleFastChat={"{isHost}"}</Code>).
          </li>
          <li>
            <b className="text-ink-200">Pinned card bubbles</b> — pull the
            content drawer down, a card&rsquo;s ⋯ &rarr; Overlay (host-gated,{" "}
            <Code>canBroadcast={"{canPin}"}</Code>). Drag / minimize once placed.
          </li>
          <li>
            <b className="text-ink-200">Reactions overlay</b> — the ♥ in the
            bottom action bar. Ungated, every role.
          </li>
        </ul>
      </div>
    </div>
  );
}

/* ── small rail primitives ─────────────────────────────────────────────── */

function MiniBtn({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        "rounded-md border px-2 py-1 text-[11px] font-bold transition " +
        (disabled
          ? "cursor-not-allowed border-ink-800 bg-ink-900 text-ink-600"
          : "border-green-400/50 bg-green-500/10 text-green-200 hover:border-green-400 hover:bg-green-500/20")
      }
    >
      {children}
    </button>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded bg-ink-800 px-1 py-px font-mono text-[10.5px] text-green-300/90">
      {children}
    </code>
  );
}

function RailLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
      {children}
    </div>
  );
}

function Seg({
  active,
  onClick,
  label,
  sub,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  sub: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        "rounded-lg border px-2.5 py-1.5 text-left transition " +
        (active
          ? "border-green-400/60 bg-green-500/15 text-white"
          : "border-ink-700 bg-ink-900 text-ink-300 hover:border-ink-600 hover:text-white")
      }
    >
      <span className="block text-[12.5px] font-extrabold leading-tight">
        {label}
      </span>
      <span className="mt-0.5 block font-mono text-[9px] leading-tight text-ink-500">
        {sub}
      </span>
    </button>
  );
}

function Panel({
  tone,
  children,
}: {
  tone: "warn" | "ok" | "info";
  children: React.ReactNode;
}) {
  const cls =
    tone === "warn"
      ? "border-amber-400/40 bg-amber-500/10"
      : tone === "ok"
        ? "border-green-400/40 bg-green-500/10"
        : "border-ink-700 bg-ink-900/60";
  return (
    <div
      className={`mt-4 rounded-lg border px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-200 ${cls}`}
    >
      {children}
    </div>
  );
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-1 text-[11px] font-extrabold uppercase tracking-wider text-white">
      {children}
    </div>
  );
}
