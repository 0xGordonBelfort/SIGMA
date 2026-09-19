// ocvChannels — the four Sigma overlay channels (OCV 1..4) and their colours.
//
// ⚠️ SCAFFOLD. This module carries LABELS AND COLOURS ONLY. There is no
// switching logic, no overlay asset and no room state here, on purpose: the
// four channels are a UI placeholder for Sigma-designed overlays that do not
// exist yet. Both surfaces that render them only flash the house toast.
//
// WHY IT IS SHARED. The channels appear in two places that must match visually:
//   • the chat drawer's Requests panel — the four "OCV 1..4" buttons, which are
//     now the WHOLE Broadcast row (the old Camera / Screen Share / Split View
//     source chips are gone) and only render when the host has switched Sigma
//     overlays on in ⋯ → Overlays;
//   • the room's ⋯ → Overlays page — Preset 1..4 rows.
// Importing the SAME array in both means the pairing cannot drift: change a
// colour here and both sides move together. Nothing derives a Tailwind class
// by string concatenation (Tailwind only sees literals), so every class a
// surface needs is spelled out below.
//
// ONE CHANNEL PER PRESET, EXACTLY. The Overlays page has MAX_OVERLAYS = 4
// preset slots and there are 4 channels, so every slot is paired and none is
// left neutral. (It used to be 5 slots / 4 channels, with Preset 5 deliberately
// unpaired; that asymmetry is gone — see useCustomOverlays for what happens to
// a 5th overlay saved under the old cap.)
//
// THE BUTTON SURFACE IS NOT COLOURED. A drawer button is a BLACK GRADIENT with
// a neutral hairline border; the channel colour appears on exactly two things —
// the dot and the label text. So the record below carries `text` + `dot` (the
// coloured parts) and `ring` (the Overlays row thumbnail), and no tinted
// background or coloured border: those would put the colour on the surface.

/** Tailwind's yellow-400 / green-400 / orange-400 / blue-400 — the same
 *  400-weight accents the room already uses (green-400 is the Overlays
 *  check-mark, amber/rose/pink-300 the other room accents). */
export interface OcvChannel {
  /** Stable id, also the localStorage-free key used for React lists. */
  id: string;
  /** Compact label — the founder's wording, used verbatim on the buttons. */
  label: string;
  /** Long-form name for tooltips / aria-labels. */
  title: string;
  /** Colour name, for copy ("OCV 1 — yellow"). */
  colorName: string;
  /** The literal hex, so a reviewer can check the computed rgb() by eye. */
  hex: string;
  /** Text colour class — the button label and the Overlays row tag. One of the
   *  only two places the channel colour is allowed to land. */
  text: string;
  /** Solid dot background — the shared visual anchor on BOTH surfaces, and the
   *  other allowed place for the colour. */
  dot: string;
  /** Ring around the Overlays row thumbnail. */
  ring: string;
}

export const OCV_CHANNELS: OcvChannel[] = [
  {
    id: "ocv1",
    label: "OCV 1",
    title: "Sigma overlay channel 1 (yellow)",
    colorName: "yellow",
    hex: "#FACC15",
    text: "text-yellow-400",
    dot: "bg-yellow-400",
    ring: "ring-yellow-400/60",
  },
  {
    id: "ocv2",
    label: "OCV 2",
    title: "Sigma overlay channel 2 (green)",
    colorName: "green",
    hex: "#4ADE80",
    text: "text-green-400",
    dot: "bg-green-400",
    ring: "ring-green-400/60",
  },
  {
    id: "ocv3",
    label: "OCV 3",
    title: "Sigma overlay channel 3 (orange)",
    colorName: "orange",
    hex: "#FB923C",
    text: "text-orange-400",
    dot: "bg-orange-400",
    ring: "ring-orange-400/60",
  },
  {
    id: "ocv4",
    label: "OCV 4",
    title: "Sigma overlay channel 4 (blue)",
    colorName: "blue",
    hex: "#60A5FA",
    text: "text-blue-400",
    dot: "bg-blue-400",
    ring: "ring-blue-400/60",
  },
];

/** The black-gradient fill every OCV button shares.
 *
 *  NOT A NEW RECIPE — this originated as the room's "gradient black" fill,
 *  copied from the video-stage name pills (VideoStageGrid) so the OCV row would
 *  read as house chrome rather than a second visual language. It is applied as
 *  an inline `backgroundImage` (the same way VideoStageGrid and the drawer scrim
 *  apply theirs) so the computed value is exactly this string.
 *
 *  ⚠️ THE TWO LITERALS HAVE SINCE DIVERGED, DELIBERATELY. The founder asked for
 *  the video-stage HANDLE BUBBLES to drop 30% in alpha so faces read through
 *  them (VideoStageGrid is now 0.41 → 0.62). These BUTTONS sit on the drawer's
 *  flat panel, not over a face — there is nothing to see through, and dimming
 *  them would only wash out the channel colour they exist to carry. So this
 *  keeps the ORIGINAL 0.58 → 0.88 on purpose. Do not "resync" the two strings:
 *  they answer to different backgrounds now. */
export const OCV_SURFACE_GRADIENT =
  "linear-gradient(155deg, rgba(0,0,0,0.58) 0%, rgba(0,0,0,0.88) 100%)";

/** Everything about an OCV button that is NOT the channel colour: geometry,
 *  type scale and a NEUTRAL hairline border (white/10 — the same hairline the
 *  drawer's own section dividers use). Kept here beside the colours so the two
 *  halves of the recipe cannot drift apart. */
export const OCV_BUTTON_BASE =
  "flex-1 min-w-0 h-8 px-2 rounded-md border border-white/10 text-[11px] font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition hover:border-white/25";

/** The channel paired with Overlays preset slot `i` (0-based). Every slot is
 *  paired now that there are four of each, but the null case is kept so a
 *  future extra slot degrades to "no channel" instead of crashing. */
export function ocvChannelForPreset(index: number): OcvChannel | null {
  return OCV_CHANNELS[index] ?? null;
}

/** The single honest sentence every OCV control says when tapped. */
export function ocvScaffoldHint(c: OcvChannel): string {
  return `${c.label} — Sigma overlay channel placeholder (${c.colorName}). No overlay is switched; nothing is wired yet.`;
}
