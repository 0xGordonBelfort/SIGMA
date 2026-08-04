// ocvChannels — the four Sigma overlay channels (OCV 1..4) and their colours.
//
// ⚠️ SCAFFOLD. This module carries LABELS AND COLOURS ONLY. There is no
// switching logic, no overlay asset and no room state here, on purpose: the
// four channels are a UI placeholder for Sigma-designed overlays that do not
// exist yet. Both surfaces that render them only flash the house toast.
//
// WHY IT IS SHARED. The channels appear in two places that must match visually:
//   • the chat drawer's Requests panel — the four "OCV 1..4" buttons;
//   • the room's ⋯ → Overlays page — Preset 1..4 rows.
// Importing the SAME array in both means the pairing cannot drift: change a
// colour here and both sides move together. Nothing derives a Tailwind class
// by string concatenation (Tailwind only sees literals), so every class a
// surface needs is spelled out below.
//
// PRESET 5 IS DELIBERATELY UNPAIRED. The Overlays page has MAX_OVERLAYS = 5
// preset slots and there are 4 channels, so Preset 5 stays NEUTRAL (no colour,
// no tag) — it is the host's own uploaded overlay slot, not a Sigma channel.
// Colouring it would imply an "OCV 5" button that does not exist.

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
  /** Text colour class (button label + the Overlays row tag). */
  text: string;
  /** Border class for the drawer button. */
  border: string;
  /** Tinted background for the drawer button. */
  bg: string;
  /** Hover background for the drawer button. */
  hover: string;
  /** Solid dot background — the shared visual anchor on BOTH surfaces. */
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
    border: "border-yellow-400/50",
    bg: "bg-yellow-400/10",
    hover: "hover:bg-yellow-400/20",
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
    border: "border-green-400/50",
    bg: "bg-green-400/10",
    hover: "hover:bg-green-400/20",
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
    border: "border-orange-400/50",
    bg: "bg-orange-400/10",
    hover: "hover:bg-orange-400/20",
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
    border: "border-blue-400/50",
    bg: "bg-blue-400/10",
    hover: "hover:bg-blue-400/20",
    dot: "bg-blue-400",
    ring: "ring-blue-400/60",
  },
];

/** The channel paired with Overlays preset slot `i` (0-based), or null for a
 *  slot with no channel (Preset 5). */
export function ocvChannelForPreset(index: number): OcvChannel | null {
  return OCV_CHANNELS[index] ?? null;
}

/** The single honest sentence every OCV control says when tapped. */
export function ocvScaffoldHint(c: OcvChannel): string {
  return `${c.label} — Sigma overlay channel placeholder (${c.colorName}). No overlay is switched; nothing is wired yet.`;
}
