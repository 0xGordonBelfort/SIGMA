# Live Room v2 (`NewLiveRoom`)

Clean rebuild of the live room. Replaces the 16.4k-line `MobileLiveLayout`
monolith with a properly layered structure. **STATUS: SKELETON** — every file
compiles and states its contract; bodies land per the fill-in order below,
after the visual design session.

## The one rule

**Engines are wrapped, never re-implemented.** Every behavior hook under
`hooks/` adapts an EXISTING, battle-tested subsystem (LiveKit room, the fixed
raise-hand lifecycle, real TradeSheet, super-chats, pinned state). If a hook
body ever grows program logic of its own — signing, pricing, lifecycle rules —
that's a smell: the logic belongs in the shared lib it wraps.

## Layers

```
NewLiveRoom.tsx            root — providers → RoomShell → regions (thin, no logic)
├─ RoomContext.tsx         server-loaded room data + viewer role, one provider
├─ types.ts                shared types (RoomData mirrors StreamRoom's props)
├─ hooks/                  BEHAVIOR — each wraps an existing engine
│   useRoomConnection      LiveKit token + connect     (/api/streams/[id]/token)
│   useStage               participants → tile model   (livekit-client tracks)
│   useRaiseHand           SpeakRequest lifecycle      (requests routes + broadcasts)
│   useRoomChat            messages list/send          (existing chat API + channel)
│   usePinnedContent       live PinnedStateSnapshot    (src/lib/pinned-state.ts)
│   useRoomTrade           tradable token + trade flow (useTokenTrade + real feed)
├─ shell/                  FRAME — 520px phone frame, region slots, top/bottom bars
├─ stage/                  VIEW — tiles, video, reactions overlay
├─ pinned/                 VIEW — pinned rail + card variants
├─ chat/                   VIEW — message list + composer
├─ drawers/                VIEW — one-at-a-time drawer manager (role-aware)
└─ money/                  VIEW — super-chat entry (mounts existing SuperChatComposer)
```

Views are deliberately thin so the visual design can change without touching
behavior. The drawer manager is the role-awareness point: which drawers exist
for audience vs host is a single table in `DrawerHost`.

## Switchover plan

`NewLiveRoom` accepts the same data shape `StreamRoom` receives from
`loadStreamRoomData`, so `/streams/[id]` flips with a one-line swap when v2 is
ready. The old room stays untouched and routable until then. Nothing in this
directory imports from `MobileLiveLayout` — shared pieces get EXTRACTED to
neutral modules first (e.g. TradeSheet → `src/components/trade/TradeSheet.tsx`).

## Fill-in order (after design sign-off)

1. shell + RoomContext + useRoomConnection (a room that connects and renders bars)
2. stage (tiles from real LiveKit tracks) + reactions
3. chat (real channel) + drawers scaffold
4. raise-hand (audience button + host queue drawer)
5. pinned rail + card variants
6. trade drawer (TradeSheet extraction) + super-chat entry
7. switchover flag on /streams/[id], old-room retirement plan
