"use client";

// Max-as-Co-Host speaker tile.
//
// Renders inside the live-space audience grid (alongside the regular
// `SpacesTile` for human hosts/listeners) when the space's creator
// turned on "Enable Co-Pilot (Max AI)" at create time. Visually, Max
// reads as a normal speaker tile — same outer shape, same handle row,
// same role label — so he sits in the 4-column grid at the same
// visual weight as a human speaker. The premium identity treatment
// is layered on top:
//
//   • PFP — the glowing particle ORB (the canvas-driven `<MaxOrb />`,
//     the same visual `<MaxShellOrb />` floats top-right beside the
//     Docking Station). Item 14 had swapped this cell to the flat Σ
//     mark; the founder reverted that for the live surfaces, so the
//     orb is back HERE while `<MaxAvatar />` remains Max's avatar in
//     chat, the nav and everywhere else. The avatar carries NO
//     floating corner badges — the gold check and the Σ chip live
//     inline on the handle row below.
//   • Handle row — `<MaxIdentityName />` ("Max AI" with "AI" in
//     Sigma-green), followed inline on the SAME LINE by the gold
//     `<VerifiedCheck />` and a small Σ "Delta" badge chip. This
//     mirrors how a human `SpacesTile` lays out @handle + BadgeRow
//     so the gold check and the Σ marker read as Max's profile
//     badges rather than floating decorations on the avatar.
//   • Role label — "Co-Host" in the same matrix-green tracker
//     styling all on-stage roles use elsewhere on the grid.
//
// The component is purely presentational. The decision about whether
// to render it (and where to slot it in the speakers row) belongs to
// the parent — see SpacesView in MobileLiveLayout, which now places
// Max in the Co-host slot (after the Host) rather than at the head
// of the grid.

import { useRouter } from "next/navigation";
import { MaxOrb } from "@/components/max/MaxOrb";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";

interface MaxCoHostTileProps {
  /** True when Max's mic is "on" — drives the green Mic glyph in the
   *  role-label row, mirroring SpacesTile's behavior. Defaults true
   *  since Max is always ready to chime in once the space is live. */
  micOn?: boolean;
  /** Tap handler — opens whatever surface the parent wants (typically
   *  the global Max AI modal so the user can ask Max something
   *  directly from inside the live room). Falls back to no-op when
   *  the parent doesn't wire one. */
  onTap?: () => void;
}

export function MaxCoHostTile({
  micOn = true,
  onTap,
}: MaxCoHostTileProps) {
  const router = useRouter();

  // Two click targets to match SpacesTile's split-gesture behavior:
  //   • Avatar tap → opens the Max AI modal (parent-wired).
  //   • Handle row tap → navigates to /max (the future Max profile
  //     page). Until that page exists we route the same gesture to
  //     the avatar handler so the click never feels "dead".
  function fireAvatarTap() {
    if (onTap) onTap();
  }
  function fireHandleTap() {
    // Future: a /max profile page (similar to /profile/[username]).
    // For now, route the handle tap through the same modal opener
    // the avatar uses so neither gesture goes nowhere.
    if (onTap) onTap();
    else router.push("/");
  }

  return (
    <div className="flex flex-col items-center gap-2.5 select-none relative">
      {/* PFP — same square envelope as the other speaker tiles
          (rounded-xl over black so Max sits in the grid at the
          same outer footprint), with the orb centered inside.
          `overflow-hidden` keeps the orb's halo contained inside
          the cell so it can't spill into neighboring tiles on
          tight grids. */}
      <div
        role="button"
        tabIndex={0}
        onClick={fireAvatarTap}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fireAvatarTap();
          }
        }}
        aria-label="Maxx AI — Co-Pilot"
        // Border + glow chrome MATCHES the human cohost treatment in
        // audio mode (see SpacesTile in MobileLiveLayout for the
        // human-side render where `role === "cohost" | "host" |
        // "speaker"` produces this exact ring + boxShadow pair).
        // Without it, Max's tile sits in the grid without the
        // green outline every other on-stage speaker has and
        // visually reads as a different kind of cell. With it, Max
        // gets the same "I'm on stage" affordance the audience uses
        // to identify speakers.
        //
        //   • ring-2 ring-green-500/70 → 2px Tailwind ring at 70%
        //     green-500 alpha
        //   • boxShadow → two-layer soft green halo (8px / 16px
        //     spread) matching SpacesTile's exact rgba values
        className={
          "relative w-full aspect-square rounded-xl overflow-hidden bg-black cursor-pointer flex items-center justify-center " +
          // Green ring + glow is the "speaking" signal — shown ONLY when Max's
          // mic is on (unmuted). Max is unmuted by default so he normally
          // carries it; a muted Max drops to a quiet white hairline like a
          // muted human speaker.
          (micOn ? "ring-2 ring-green-500/70" : "ring-1 ring-white/15")
        }
        style={
          micOn
            ? {
                boxShadow:
                  "0 0 8px rgba(74, 222, 128, 0.45), 0 0 16px rgba(74, 222, 128, 0.22)",
              }
            : undefined
        }
      >
        {/* THE ORB — restored (founder revert of item 14 for the live
            surfaces). This is the same canvas visual `<MaxShellOrb />`
            floats top-right beside the Docking Station, so Max reads as
            one presence across the shell and the room instead of two
            different identities. `breathing` keeps a subtle
            living-presence pulse even when Max isn't talking; `glow`
            boosts the outer halo so the tile reads as the premium
            "Sigma Co-Host" slot. Fixed 72px — small enough for a tight
            ~80px cell on a 360px phone, with the bg-black around it
            filling any remaining cell area.

            NO corner-floating badges on the avatar — the gold check and
            Σ "Delta" marker live INLINE on the handle row below,
            mirroring how a human `SpacesTile` puts BadgeRow next to the
            @handle text. Keeps the orb visually clean.

            Brightness + saturate filter mirrors the chat row's Max-only
            treatment so the two surfaces read at the same vividness —
            it rescues the particle canvas's washed-out trail pixels, so
            it comes BACK with the orb. Inline style rather than a
            Tailwind utility so the build can't silently drop the rule.

            NOTE: `<MaxAvatar />` (the square-rounded Σ mark) is
            deliberately still the avatar everywhere else Max appears —
            chat, nav, the composer, AuthorAvatar. The founder's revert
            named the Live Spaces modal and the live room, and this tile
            is the single cell all three of those surfaces mount
            (SpeakerGrid, DesktopLiveRoomModal, MobileLiveLayout). */}
        <span
          className="inline-flex items-center justify-center"
          style={{
            filter: "brightness(1.55) saturate(1.55) contrast(1.1)",
          }}
        >
          <MaxOrb size={72} glow breathing />
        </span>
      </div>

      {/* Handle + role label — wrapped in a single button mirroring
          SpacesTile's split-gesture pattern. Hover/focus surfaces the
          underline so the affordance reads even though Max isn't a
          regular @user link. */}
      <button
        type="button"
        onClick={fireHandleTap}
        className="flex flex-col items-center w-full px-0.5 cursor-pointer focus:outline-none focus-visible:underline hover:underline"
        aria-label="Maxx AI — Sigma's Co-Pilot"
      >
        {/* Name + badges row — single horizontal line, all three
            elements share the same baseline:
              [ Max AI ]  [ gold check ]  [ Σ Delta chip ]
            `gap-1` matches the tighter spacing BadgeRow uses
            between badges next to a @handle on the human
            SpacesTile so the row reads as one consistent pattern
            across human-and-AI tiles. */}
        <div className="flex items-center justify-center gap-1 w-full">
          <MaxIdentityName
            glow
            className="text-[12px] font-extrabold text-white truncate min-w-0 leading-tight"
          />
          {/* Gold verification check — inline with the name (was
              previously absolutely positioned in the avatar's top-
              right corner, which read as a "floating sticker"
              instead of a profile badge). Drop-shadow is dropped
              because we're sitting on the page background, not
              against the orb's halo, so the shield doesn't need
              extra contrast. */}
          <VerifiedCheck
            size={16}
            title="Sigma — verified Co-Pilot"
          />
          {/* Σ "Delta" badge at the platform-standard 16px — same
              size used in the drawer's chat row, the live-chat
              FakeChatList row, and the participant-list treatment.
              Same shape language as the org BadgeRow's avatar
              tiles (rounded square, ring-1, green glow) so Max's
              Δ sits in the same family as paying-member badges. */}
          <span
            aria-label="Sigma"
            title="Sigma"
            className="shrink-0 inline-flex items-center justify-center bg-black ring-1 ring-green-400 text-green-300 leading-none"
            style={{
              width: 16,
              height: 16,
              borderRadius: 3,
              boxShadow:
                "0 0 5px rgba(74, 222, 128, 0.5), inset 0 0 3px rgba(74, 222, 128, 0.2)",
            }}
          >
            <SigmaMark
              size={12}
              fill="transparent"
              stroke="transparent"
              glyphFill="currentColor"
              title="Sigma"
            />
          </span>
        </div>

        {/* Role label row — matrix-green "Co-Pilot", CENTERED under the orb.
            No mic icon and no text glow (color only); the green tile glow
            above is the sole speaking indicator. */}
        <div className="flex items-center justify-center mt-1">
          <span className="text-[9px] uppercase tracking-widest font-extrabold leading-none text-green-400">
            {/* Max AI's role label is "Co-Pilot" — distinct from
                human "Co-host" labels in the same grid. Same size,
                same font, same green-tracker styling (the
                `uppercase` class renders this as "COPILOT" at
                runtime). Human cohost tiles continue to render
                "Co-host" via SpacesTile's role-label branch
                downstream. */}
            Co-Pilot
          </span>
        </div>
      </button>
    </div>
  );
}
