"use client";

// LiveSpacesBench — the review shell around the REAL Live Room v2.
//
// It mounts `NewLiveRoomPreview` (the exact component LiveRoomController
// mounts app-wide) and remounts it with different props so a reviewer can see
// what each viewer role genuinely gets. There is no re-implementation and no
// styling fork: everything inside the phone frame is the production room.
//
// TWO BENCH VIEWS, because the room exposes its two dimensions through two
// different seams:
//
//   ROLE VIEWS  — the room mounted `embedded` (its own dev toggle bar is
//                 suppressed in that mode), with `roomMeta.viewerIsHost`
//                 driving the room's real host predicate. This is the same
//                 prop path LiveRoomController uses in production, so the
//                 host view here is the production host view and the
//                 audience view is the production deny-by-default view.
//
//   TOKEN VIEWS — the room mounted standalone (`embedded={false}`), which is
//                 the room's OWN design-review mode: it renders its real
//                 No Token / Bonding Curve / Graduated switch (and its real
//                 Host / Audience switch) above the frame. Those buttons are
//                 the only genuine way to set `attachedToken`, which is
//                 component-internal state with no prop seam — so the bench
//                 hands that dimension to the room's own control rather than
//                 shipping a button that cannot do what it says.

import { useMemo, useState } from "react";
import {
  NewLiveRoomPreview,
  type PreviewCurrentUser,
} from "@/components/liveroom/NewLiveRoomPreview";
import { DEMO_MODE } from "@/lib/demoMode";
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

type BenchView = "roles" | "token";

const ROLES: BenchRole[] = ["host", "cohost", "speaker", "audience"];

export function LiveSpacesBench({
  currentUser,
}: {
  currentUser: PreviewCurrentUser;
}) {
  const [view, setView] = useState<BenchView>("roles");
  const [role, setRole] = useState<BenchRole>("host");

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
            Live Spaces — design &amp; role-gating bench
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
                sub="not-linked room"
              />
              <Seg
                active={view === "token"}
                onClick={() => setView("token")}
                label="Token views"
                sub="linked ⇄ not-linked"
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
                  path (<Code>NewLiveRoomPreview.tsx:308</Code>).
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
                        (<Code>NewLiveRoomPreview.tsx:347</Code>) and every gate
                        below reads <Code>isHost = role === &quot;host&quot;</Code>{" "}
                        (<Code>:746</Code>). So a{" "}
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
              <PanelTitle>Token views use the room&rsquo;s own switch</PanelTitle>
              <p>
                <Code>attachedToken</Code> is component-internal state that
                starts <Code>null</Code> (
                <Code>NewLiveRoomPreview.tsx:445</Code>) and has{" "}
                <b>no prop seam</b>. The genuine controls are the room&rsquo;s
                own review buttons directly above the frame &rarr;{" "}
                <b className="text-ink-200">
                  No Token · Bonding Curve · Graduated
                </b>
                , plus its <b className="text-ink-200">Host / Audience</b>{" "}
                switch. The bench does not mirror them, because a mirrored
                button could not actually set that state.
              </p>
              <p className="mt-2">
                In-room, the only real way to link is{" "}
                <b className="text-ink-200">Decks &rarr; + &rarr; Link Token</b>,
                which is host-gated (<Code>canLinkToken={"{isHost}"}</Code>) —
                so the not-linked room stays not-linked for every non-host.
              </p>
              <div className="mt-3 space-y-1.5 border-t border-white/10 pt-2.5">
                <TokenDelta
                  label="NOT LINKED (the real empty state)"
                  lines={[
                    "Top bar identity → host avatar + @handle (HostIdentity), LiveTopBar.tsx:253",
                    "No bonding-curve / ATH bar at all — the whole row is {token && …}, LiveTopBar.tsx:342",
                    "⋯ → Remove Token absent (hasToken false), LiveTopBar.tsx:1071",
                    "Chart + Video/Chart modes have no chart — activeChart = null, NewLiveRoomPreview.tsx:1147",
                  ]}
                />
                <TokenDelta
                  label="LINKED"
                  lines={[
                    "Top bar identity → token avatar + $TICKER + who-tagged-it badge, LiveTopBar.tsx:243",
                    "Bonding-curve bar (Bonding Curve) or ATH bar (Graduated), LiveTopBar.tsx:342",
                    "⋯ → Remove Token appears — host only",
                    "Chart modes render the token's chart",
                  ]}
                />
              </div>
            </Panel>
          )}

          {/* Fixture provenance — stated on the surface, not just in a report. */}
          <Panel tone="info">
            <PanelTitle>Fixtures</PanelTitle>
            <p>
              Room title, host identity and listener counts are supplied{" "}
              <b>directly as props</b> by this dev-only route (the{" "}
              <Code>/preview</Code> pattern) — never through{" "}
              <Code>NEXT_PUBLIC_DEMO_MODE</Code>, which stays at 0.
            </p>
            <p className="mt-2">
              <b className="text-ink-200">
                NEXT_PUBLIC_DEMO_MODE is currently{" "}
                {DEMO_MODE ? "ON" : "OFF"}.
              </b>{" "}
              {DEMO_MODE
                ? "The room's seeded stage (co-host Devon, speaker Ivy, three listeners, two pending requests) is rendering."
                : "The room's own stage furniture — co-host Devon, speaker Ivy, the three listeners and the pending speak-requests — lives inside NewLiveRoomPreview behind that flag with no prop seam, so the grid renders empty here. That is the room's real empty state; flipping the one env var populates it."}
            </p>
          </Panel>

          {/* The matrix */}
          <div className="mt-5">
            <RailLabel>
              Gating matrix — {GATE_ROWS.length} controls × 4 roles
            </RailLabel>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
              ✓ = renders · &mdash; = withheld. Every predicate is transcribed
              from the room&rsquo;s own source. An outlined ✓ marks a control
              the room&rsquo;s comments intend for that role but the code
              withholds.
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
                ? `${ROLE_LABEL[role]} · room not linked to a token`
                : "Standalone mount · the room's own review bar is live below"}
            </div>
            <div className="mt-0.5 font-mono text-[10px] leading-snug text-ink-400">
              {view === "roles"
                ? `<NewLiveRoomPreview embedded roomId={null} roomMeta={{ …${
                    role === "host" ? ", viewerIsHost: true" : " /* no viewerIsHost */"
                  } }} />`
                : "<NewLiveRoomPreview /> — embedded=false, so the room renders its own Host/Audience + token switches"}
            </div>
          </div>

          {view === "roles" ? (
            // Fixed 520×880 box: `embedded` hands sizing to the surface, which
            // is exactly how the dock and the modal mount it.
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

/* ── small rail primitives ─────────────────────────────────────────────── */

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

function TokenDelta({ label, lines }: { label: string; lines: string[] }) {
  return (
    <div>
      <div className="text-[10px] font-extrabold uppercase tracking-wider text-green-300">
        {label}
      </div>
      <ul className="mt-0.5 space-y-0.5">
        {lines.map((l) => (
          <li key={l} className="flex gap-1.5 text-[10.5px] text-ink-300">
            <span className="text-ink-500">·</span>
            <span>{l}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
