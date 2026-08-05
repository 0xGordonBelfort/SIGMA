"use client";

// useSuperChatSlides — the host's "Super Chat Screen Slides" switch.
//
// ⚠️ WHAT IT DOES **NOT** DO. It does not disable Super Chats. The founder was
// explicit: "This does not disable super chats themselves, only the on-screen
// animation." So with this OFF a Super Chat still arrives, still awards, still
// gets filed, and is still visible everywhere it normally lands:
//   • the content drawer's Super Chats pager (receivedSuperChats) — unchanged;
//   • Read Super Chats Aloud (Max AI) — unchanged;
//   • Show Super Chats as Overlay (the typewriter banner) — unchanged, and it
//     is a SEPARATE Max AI toggle, so a host can run overlays with slides off;
//   • the sender's own diamond celebration (SuperChatCelebration), the composer
//     (SuperChatEntry), the expanded modal (SuperChatModal) and the LiveActionBar
//     Σ entry point — all untouched.
// The ONLY thing suppressed is SuperChatSlideIn: the 52px green bar that slides
// across the top of the video and shrinks into the drawer.
//
// KNOCK-ON, DELIBERATE. Two surfaces currently duck out of the way *for the
// slide*: the Video + Chart tile chrome (`superChatActive`) and the draggable
// pinned/Super Chat overlay bubbles (`hidden`). With slides off there is nothing
// to duck for, so they must NOT fade — otherwise the room would still visibly
// react to an animation that is not playing. Those two props are therefore fed
// the gated flag, not the raw `incomingSuperChat`. The typewriter overlay keeps
// its own independent claim on both.
//
// DEFAULT: ON — the founder describes ON as "they appear as normal".
//
// HOST-ONLY: the switch lives inside the ⋯ menu's Max AI section, which is
// already gated on `isCreator`, so it inherits that gate rather than adding a
// second, weaker one.
//
// Storage key: "sigma:superchat-slides". Value: "1" | "0".

import { createBooleanPrefStore } from "./booleanPrefStore";

export const useSuperChatSlides = createBooleanPrefStore({
  storageKey: "sigma:superchat-slides",
  defaultEnabled: true,
});
