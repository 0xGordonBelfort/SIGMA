# Sigma App — Full Scope Breakdown

A social + live-streaming platform on Next.js 15 / React 19, audio-first with Twitter-style social posts and a branded AI co-pilot ("Max AI") that joins live rooms as a co-host. This doc is a handoff inventory: every feature, every mechanic, what's currently in progress, what's missing.

---

## 1. Tech Stack

- **Framework**: Next.js 15 (App Router) + React 19, TypeScript strict mode
- **Database**: PostgreSQL via Prisma
- **Realtime**: Supabase Realtime broadcast channels
- **Live audio/video**: LiveKit
- **Auth**: Privy (via `PrivyAppProvider`)
- **LLM**: Anthropic Claude (default `claude-sonnet-4-6`) via REST `/v1/messages`
- **TTS**: ElevenLabs (server proxy), with `window.speechSynthesis` fallback
- **STT**: Browser-native Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`)
- **Payments**: Stripe (subscriptions); on-chain receive addresses for Solana + Ethereum
- **Styling**: Tailwind CSS + a custom `ink` color scale (top opaque shade is `#000000` at `ink-900`; `ink-950` is NOT defined — using it silently no-ops)
- **Utilities**: `cn()` for class merging, `usePersistedState<T>(key, initial)` for localStorage-backed primitive state, `useDraggableOverlay(storageKey)` for drag-with-persistence
- **NOT under version control**: `.git` directory does not exist in the project root — there is no commit history to fall back on. Adding `git init` + a baseline commit is recommended ASAP.

---

## 2. Live Streaming / Spaces (the core product)

### Stream lifecycle
- States: `SCHEDULED` → `LIVE` → `ENDED`
- Stream model carries: `id`, `title`, `backgroundUrl`, `creatorId`, `roomName`, `status`, `recordingEnabled`, `recordingUrl`, `coPilotEnabled`, `coPilotContext`, `pinnedState` (JSON), `charityWalletAddress`
- LiveKit room name persists across the lifecycle so reconnects rejoin the same room
- Recording can be enabled per-stream; resulting `recordingUrl` is stored and surfaced on the post

### Roster + permissions
- **Creator** — single owner of the room (`creatorId`)
- **Co-host** — promoted via stage controls; gets the Σ Delta chip
- **Speaker** — temporary stage member (came up from audience)
- **Listener** — audience; uses the 1:1 private Max chat path
- Hosts table has `userId`, `role`, `joinedAt`, `leftAt`
- Stage-gate function: creator OR a host-roster member with `leftAt === null`

### Roster lifecycle
- Audience can submit `HAND` requests (just raise hand) or `SPEAK` requests (asking up to mic)
- Pending invites (`PendingInvite[]`) — host can invite specific users to stage
- Speak requests (`SpeakRequest[]`) — audience-initiated
- `SpeakRequestStatus` enum (one known pre-existing TS issue: `"APPROVED"` literal vs the enum filter type in `/api/streams/[id]/token/route.ts`)

### View modes (set by creator)
- **AUDIO** — pure audio-first space, only hosts visible
- **PODCAST** — audience grid prominent
- **TRADE** — TradingView-style chart with token info, candlestick rendering

### Live room UI components
- `StreamRoom` (top-level) — wraps `<LiveKitRoom>` + `<RoomAudioRenderer>` + `<AudioSpaceLayout>`
- `AudioSpaceLayout` — owns view-mode state, pinned-state, badges, host roster, overlay coordination
- `MobileLiveLayout` — the actual mobile-phone-style rendering (used in mobile AND inside the desktop modal frame)
- `LiveStreamShell` — page-level chrome wrapper
- `DesktopLiveRoomModal` — phone-frame modal at `520×min(960px, 96vh)`, uses `transform: translateZ(0)` + `contain: layout style paint` to create a containing block for `position: fixed` descendants
- `BottomMobileNav` — hover/tap feedback, hides Σ when chat/presale drawer open

### Audio + camera
- LiveKitRoom configured with `audio={false}` and `video={false}` on join (hosts come in muted; they enable in the action bar)
- Per-host camera toggle in audio-mode → the host's tile expands to a video feed
- `RoomAudioRenderer` handles output routing

### Audience grid
- `MaxCoHostTile` at head of grid when `coPilotEnabled` (purple orb tile, taps to open drawer)
- Listener tiles
- 4-5 char @handle truncation on tiles

---

## 3. Pinned State / Overlays System

### `PinnedStateSnapshot` schema (lib/pinned-state.ts)
- `pinnedTickers[]`
- `currentlyPinned` (subset of tickers visible right now)
- `videoOverlay` (in-video overlay)
- `tradeModeToken` (TRADE-mode token)
- `pinnedMaxResponses[]`
- Server uses `parsePinnedState` to coerce null/malformed columns into the empty shape

### Overlays (all draggable, all persist position via localStorage)
- **Pinned post overlay** — full + minimized states, drag-aware
- **Presale overlay** — full + minimized, auto-collapses when ticker pill is top
- **Live trades overlay** — tower-style bubble
- **Ticker chart pill** — bottom mode (compact), top mode (collapsible half-bubble); auto-drops to bottom when banner-zone overlays go full
- **Max AI question thread overlay** — corner bubble that taps to expand into the full pinned-card
- **Pinned tickers** — taller than super chats, distinct chrome
- **`MaxCopilotVideoOverlay`** — corner orb in STAGE mode, pulses on speak
- **`ClipRecordingIndicator`** — bottom-left, nudged right 12px / up 5px

### Drag system
- `useDraggableOverlay(storageKey)` — pointer-events-based drag with tap-vs-drag threshold + localStorage persistence
- Per-mode drag offsets: `presaleFullDrag` / `presaleMinDrag`, `postFullDrag` / `postMinDrag`, `chartPillBottomDrag` / `chartPillTopFullDrag` / `chartPillTopMinDrag`
- Mode states (full vs minimized) persisted via `usePersistedState<T>`
- Auto-coordination: ticker awareness of presale / max card / post mode

### Pinned Max responses
- `PinnedMaxResponse` schema + Zod
- `PinnedMaxResponseCard` (carousel slot in pin row)
- `PinnedMaxResponseExpandModal`
- Drawer `onPinMaxResponse` → forwards to `AudioSpaceLayout`'s broadcaster via a ref bridge

---

## 4. Chat Systems (THREE distinct surfaces)

### A) Live room chat (`ChatDrawer`)
- Wired to real chat API + realtime
- Renders Max in chat rows with orb + badges (gold check + Σ chip)
- Pure-black tile background, bright orb
- Author rendered via shared `AuthorAvatar` that branches on `isSystemAI`
- `@maxai` handle visible in subtle gray
- Δ badges at 16px platform standard

### B) Listener Max chat (`MaxCoPilotDrawer`)
- 1:1 private chat between a listener and Max
- Slides up from bottom (40% top inset, like ChatDrawer / PresalePanel)
- Branded thinking indicator, awakening orb intro (12s with 6s linear crossfade — currently)
- Click-to-skip awakening, sharp 40px header orb
- 3-dot menu on each Max bubble (Pin, Copy)
- "Pin response" forwards through `pinMaxResponseHandlerRef` to `AudioSpaceLayout`
- Bubbleless layout, solid orb tile, drops bg-black tile
- Per-message fade-in
- Quicker intro + Max response prewarm

### C) Shared stage chat (`MaxStageChatDrawer`) — **MOST RECENT WORK**
- For host + cohosts + speakers in a multi-party room
- Endpoint: `POST /api/streams/{id}/max-stage-chat`
- Realtime channel: `stream:{id}:max-stage`
- Sender identity (name + role) server-resolved every POST
- Max addresses speaker by name via `MaxSenderContext` block in system prompt
- Realtime subscription runs while component is **mounted** (not gated on `open`) — messages persist when drawer is closed and the host re-opens it
- 50vh default / 25vh minimized
- Mic + STT (44px button, 1.4× original size) — top-right
- Dropdown caret menu on the left with three rows: Private toggle, MAX voice toggle, Minimize button
- Private mode — broadcasts message in blue, skips LLM call (back-channel for stage)
- Voice toggle — flips ElevenLabs TTS playback for replies
- Composing indicator (server-broadcast) — animated dots at message-list tail
- `SpeakingRow` — local STT indicator that fires the moment the user starts speaking, with avatar + live interim transcript + animated dots
- `BadgeRow` integration for sender's org-affiliate badges
- viaSTT mic glyph on dictated messages
- Rate limit (8 msg / 60s) + dedupe (4s) in-memory bucket per `${streamId}:${userId}`
- Two-tier LLM fallback: `askMax` → `routeReply` (keyword router) → last-resort string
- Swipe-down-to-close gesture (90px threshold, pointer capture, `touch-none` on swipe zone)
- Click-outside-to-close via fixed scrim
- ESC-to-close
- Body-scroll lock while open
- Composer with text input + send button
- `usePortalRoot` mounts drawer INSIDE the live-room phone-frame on desktop
- **CURRENT STATE: User reports drawer is broken. Last user instruction was DO NOT TOUCH until they share a known-good version** — see Section 11 below.

### Mentions
- `mentionDetector` (pure function) detects `@maxai` in chat
- `respondToMention` orchestrator
- Wired into chat POST route
- Switched chat-row author to `AuthorAvatar` so Max + humans render through one path

---

## 5. Max AI (Co-Pilot) — the centerpiece

### Identity
- User row with `isSystemAI: true` flag (Prisma migration L1.1, seeded L1.2)
- `MAX_AI_USER_ID` constant (L1.4)
- Renders as: animated `MaxOrb` + two-tone "MAX AI" name + gold `VerifiedCheck` + Σ Δ chip + `@maxai` handle
- `MaxIdentityName` component for the two-tone name
- Lowercase `@maxai` handle is consistent across drawer + live chat

### Visuals
- `MaxOrb` — animated glowing particle/ring (canvas-driven `ParticleLayer`)
- 12s awakening with linear crossfade (in MaxCoPilotDrawer)
- `breathing` + `glow` props on orb
- `MaxAwakeningPrewarm` — prewarms the orb to eliminate ~2s stutter
- `MaxCopilotVideoOverlay` — small corner orb (66×66px) shown in STAGE mode; pulses when Max is speaking

### LLM pipeline (`src/lib/max/llm.ts`)
- `askMax(input)` — calls Anthropic Messages API directly via `fetch`
- Default model `claude-sonnet-4-6` (overridable via `ANTHROPIC_MAX_MODEL` env)
- System prompt = `MAX_PERSONA` + `buildLoreSystemBlock(lore)` + optional space context + optional sender block + operating rules
- `MaxSenderContext` — `{ userId, username, displayName?, role }` injects "you are talking to X (role)" line for stage chat
- 18s request timeout via `AbortController`
- `AnthropicNotConfiguredError` sentinel when API key missing
- History merger: strips leading assistant turns, alternates roles, ensures user-first
- Env vars: `ANTHROPIC_API_KEY`, `ANTHROPIC_MAX_MODEL`, `ANTHROPIC_MAX_MAX_TOKENS` (default 1024), `ANTHROPIC_MAX_TEMPERATURE` (default 0.7), `ANTHROPIC_MAX_TIMEOUT_MS` (default 18000)

### Router fallback (`src/lib/max/router.ts`)
- `routeReply(message, { spaceContext, lore })` — keyword-based pattern matcher
- Consumes the SAME lore as the LLM so admin facts surface in shell mode
- Runs whenever `askMax` throws (no key, timeout, 4xx, etc.)
- Both chat routes (`/api/max/chat` and `/api/streams/{id}/max-stage-chat`) use this fallback

### Lore system (`src/lib/max/lore.ts`)
- `MaxLoreEntry` — admin-curated knowledge entries
- `getActiveLore()` — fetches active entries (cached in-process)
- `buildLoreSystemBlock(lore)` — renders the entries into the system prompt
- Operating rules: stay in character, use lore as ground truth, don't fabricate, replies tight by default (1–3 sentences), don't re-introduce self
- Lore editor: `MaxAILoreModal` — bottom-anchored sheet, portals to document.body, max 1000 chars, 32px MaxOrb in header + "Set Max AI Lore" with AI in green

### Voice (`src/components/max/maxVoice.ts`)
- Two-tier: ElevenLabs first (via `/api/max/speak` server proxy), `window.speechSynthesis` fallback
- ElevenLabs API key SERVER-ONLY (never reaches browser)
- Web Audio API plays decoded MP3 → AudioBuffer → BufferSourceNode → GainNode → destination
- `VOICE_GAIN = 2.5` (+8 dB), `VOICE_RAMP_SEC = 0.03` (30ms ease-in to avoid raspy leading consonant)
- Decoded-audio cache by cleaned text → instant replay
- In-flight fetch dedupe by cleaned text → concurrent prewarm + speak share one request
- `cancelSpeech()` — idempotent stop with synthetic onEnd
- `prewarmSpeech(text)` — fire-and-forget decode for zero-latency playback later
- Build ID logged on import for stale-cache debugging
- British-male voice preference for browser fallback

### Bot lifecycle (`src/lib/max/bot-lifecycle.ts`)
- Auto-join Max as a LiveKit participant when stream goes LIVE
- Auto-leave on ENDED
- Reconciliation on Node server boot (handles missed events)
- HTTP control routes for the Max-bot Node service
- MP3 → PCM Opus pipeline for streaming Max's voice into the room
- Status: bot subscribes to room audio (diagnostic-only currently — actual response synthesis from inside the room is still being wired)

### Co-Pilot toggle
- Stream flag `coPilotEnabled` (set at create time or mid-stream)
- Stream flag `coPilotContext` (host-seeded intent blurb, max 500 chars)
- 3-dot menu in live room → "Set Max AI Lore" opens lore editor drawer
- Realtime cross-tab sync via `stream:{id}:copilot` channel

---

## 6. Auth & User Identity

- Privy-backed auth (`PrivyAppProvider.tsx`) — one pre-existing TS issue: `Cannot find namespace 'JSX'`
- `requireUser()` server helper in `lib/auth.ts`
- `User` model: `id`, `username`, `displayName`, `avatarUrl`, `email`, `isSystemAI`, badges relation
- Founder email special-cased — adds gold-check badge

---

## 7. Badges & Verification

- `BadgeKind` = `"ORG" | "FOUNDER"`
- `UserBadge` = `{ kind?, orgSlug, orgName, badgeUrl, goldCheck? }`
- `BadgeIcon` (single) + `BadgeRow` (max=3, gap-0.5)
- `getBadgesForUsers(userIds)` server helper → `Map<userId, UserBadge[]>`
- Triggers: founder email → gold check; active `OrganizationMember` + active `Organization` → org badge
- Rendered everywhere identity appears: ProfileHeader, MobileLiveLayout tiles, chat rows, audience grid, MaxStageChatDrawer
- Gold `VerifiedCheck` component (16px standard)
- Σ Delta chip via `SigmaMark` for cohosts
- Two-tone "MAX AI" name for Max

---

## 8. Posts / Social Graph

- Post model (with optional `streamId` linkage so live posts can link back to the recording)
- `PostCard` shared component
- Profile pages (`/profile/[username]`)
- Likes, replies, reposts, quotes, mentions
- `AuthorAvatar` branches on `isSystemAI`
- Notifications:
  - Types: `LIKE`, `REPLY`, `REPOST`, `QUOTE`, `MENTION`, `FOLLOW_LIVE`, `NEW_FOLLOWER`, `REMINDER_POST`, `SUBSCRIPTION_PAYMENT_FAILED`, `SUBSCRIPTION_RENEWAL_DUE`
  - Preference mapping in `lib/notifications.ts` (one pre-existing TS error: SUBSCRIPTION_PAYMENT_FAILED + SUBSCRIPTION_RENEWAL_DUE not in the map)

---

## 9. Organizations & Affiliations

- `Organization` model with `status: ACTIVE`
- `OrganizationMember` table — paid affiliations
- Both records must be `ACTIVE` to surface the badge
- Org-aware ticker pills, badges, etc.

---

## 10. Monetization & Payments

- **Stripe**: subscriptions, payment-failed + renewal-due notifications (`stripe.ts`). One pre-existing TS error: API version mismatch (`"2024-09-30.acacia"` vs `"2025-02-24.acacia"`).
- **Super Chats**: animated entrance, Σ shape + bg contrast, charity wallet as a Super Chat target
- **On-chain receive addresses**:
  - Solana wallet on host profile
  - Ethereum address on host profile
  - Charity wallet per stream
- **Affiliate referral codes** — `hostReferralCode` on stream creator profile
- Spam-mode emoji toggle in PlusMenu

---

## 11. Trading View / TRADE Mode

- TRADE view mode in `MobileLiveLayout`
- `CandlestickChart` component with `generateCandles` helper
- Token info display (ticker, price, change %)
- Ticker chart pill (top/bottom, full/minimized, drag-aware, stack-aware with presale)
- Live trades overlay (tower-style bubble)
- Presale-aware repositioning

---

## 12. Presale Mode

- Presale panel (`PresalePanel`) — slides up like ChatDrawer
- Presale overlay (full + minimized) — drag-aware
- Multi-presale pinning supported
- Presale 3-dot menu in top-right (moved from bottom-right)
- Auto-coordination with ticker pill positioning

---

## 13. Clip Recording

- `CreateClipModal` — start/stop/save
- `ClipRecordingIndicator` — bottom-left animated indicator (`sigma-clip-wave` keyframes in globals.css)
- "Record clip" button in live room action bar

---

## 14. Speech / Voice (full pipeline)

### Output (Max → user)
- `speakText(text, events)` — primary entry point
- Cleans text (strips markdown, code blocks, links)
- ElevenLabs server proxy at `/api/max/speak` (server-only API key)
- Browser TTS fallback with British-male voice preference, rate 0.92
- Web Audio playback chain with gain ramp
- `cancelSpeech()`, `prewarmSpeech(text)`, `isVoiceAvailable()`

### Input (user → Max via STT)
- `useStageVoice` hook (`src/lib/max/useStageVoice.ts`)
- Requests `navigator.mediaDevices.getUserMedia({ audio: true })` BEFORE SpeechRecognition for reliable permission prompt
- `permissionGrantedRef` caches grant for session
- rAF-batched interim transcript updates (no glitchy flicker)
- `humanizeRecognitionError` + `humanizeGetUserMediaError` for friendly messages
- Returns `{ supported, listening, requesting, interimTranscript, error, start, stop, toggle, clearError }`
- Posts final transcripts to `/api/streams/{id}/max-stage-chat` with `body, viaSTT: true, private`
- `getPrivate` callback snapshots private-mode at POST time

### Title-row mic button
- Video-side mic next to 3-dots when `coPilotEnabled && isHost && stageVoice.supported`
- One-tap voice → Max, no drawer needed
- Both audio + video modes (not just STAGE)

---

## 15. Mobile / Desktop UX

- **Mobile-first**: full-bleed at `/streams/[id]`, sized to `100dvh - 3.5rem`
- **Desktop**: phone-frame modal overlay at `520 × min(960px, 96vh)`
- `PortalRootProvider` exposes the phone-frame ref; descendants use `usePortalRoot()` to scope their portals INSIDE the frame instead of escaping to `document.body`
- `transform: translateZ(0)` + `contain: layout style paint` on the frame creates a containing block, so `position: fixed` children resolve relative to the frame
- `forceMobileChrome` flag for desktop-modal context
- Safe-area-inset-bottom on drawers
- Top-right audio↔video toggle in FixedTitleRow

---

## 16. Realtime / Broadcast Channels

- `stream:{id}:max-stage` — shared stage chat (user messages, max replies, composing, composing_done)
- `stream:{id}:copilot` — Co-Pilot enabled toggle + lore changes cross-tab sync
- `stream:{id}:layout` — pinned-state broadcast (tickers, presale, overlay, trade-token)
- `stream:{id}:chat` — live room chat (assumed; check `ChatDrawer`)
- `stream:{id}:reactions` — reaction emoji broadcast

---

## 17. Test & Dev Surfaces

- `/streams/test-audio-space` — self-healing dev playground
- `TestAudioSpaceRoom` component
- Self-heal helper creates the Stream row if missing
- Test Max Voice button (REMOVED in latest pass — task #114)
- Max-bot env vars documented for testing (task #59)

---

## 18. CSS Animations (globals.css)

- `sigma-float-up` — float animation
- `sigma-room-heart` — heart icon animation
- `sigma-fade-in` — generic fade
- `max-think` — thinking indicator
- `max-breathe` — orb breathing
- `max-status-pulse` — status pulse
- `max-message-in` — chat bubble entrance (260ms, cubic-bezier)
- `max-card-in` — pinned card entrance (380ms)
- `max-disc-breathe` — disc breathing (older form, may be unused)
- `max-awaken-greeting-in` / `max-awaken-chrome-in` — awakening sequence
- `max-voice-pulse` / `max-voice-ripple` — speaking visuals
- `max-stage-dot` — stage-chat composing dots (0.9s, scale + opacity, compositor-friendly)
- `sigma-tile-emoji-pop` — reaction tile pop
- `sigma-celebrate-glow` / `celebrate-center` / `celebrate-bar` / `celebrate-diamond` — celebration suite
- `sigma-clip-wave` — clip recording indicator

---

## 19. Currently In Progress / Broken

### MaxStageChatDrawer (BROKEN — DO NOT TOUCH WITHOUT EXPLICIT APPROVAL)
- Most recent iterations: header opacity, header padding rebalance, composer flush within modal, mic button sizing, swap mic ↔ menu positions, modal-frame containment
- User reports the drawer "is completely broken" after the header opacity + spacing changes
- User explicitly requested a `git checkout` revert — NOT POSSIBLE because the project isn't under git
- Three options offered to user:
  1. They restore from IDE/Time-Machine history
  2. They paste a known-good version
  3. Reconstruct from memory (risky)
- Status: **awaiting user direction** — file is currently in a mixed state with overflow-hidden removed, bg-ink-700 removed, but bg-ink-800 on header bar still applied
- Per the user's last message: "Do not make any styling changes after the revert until I explicitly approve them one at a time"

### Stage chat features (built but unverified post-break)
- Two-tier LLM fallback (askMax → routeReply → last-resort)
- Local-speaking SpeakingRow with interim transcript
- BadgeRow integration for senders
- Animation polish (compositor-friendly dots)
- Click-outside / swipe-down / ESC close gestures

---

## 20. Known Gaps & Tech Debt

### Critical
- **No git repo**: `.git` directory does not exist. There is no version-control safety net. Should run `git init` + baseline commit ASAP.
- **MaxStageChatDrawer broken**: see Section 19. User has explicitly halted patches.
- **Stage chat persistence (V1 is transient)**: no `MaxStageMessage` table — late joiners only see messages broadcast AFTER they subscribed. Documented at top of `/api/streams/{id}/max-stage-chat/route.ts`.
- **In-memory rate limiter**: resets on cold start. Redis-backed limiter is the next iteration.

### Pre-existing TypeScript errors (not introduced by recent work)
- `src/app/(app)/posts/[id]/page.tsx:85` — `ShapedPost` stream.status (string) vs `LinkedStream.status` (enum)
- `src/app/(app)/posts/[id]/page.tsx:100` — same root cause
- `src/app/(app)/profile/[username]/page.tsx:259, 293` — same
- `src/app/api/streams/[id]/token/route.ts:49` — `"APPROVED"` literal vs `SpeakRequestStatus` filter type
- `src/lib/notifications.ts:30` — SUBSCRIPTION_PAYMENT_FAILED + SUBSCRIPTION_RENEWAL_DUE missing from `Record<NotificationType, keyof PrefShape | null>` map
- `src/lib/privy/PrivyAppProvider.tsx:57` — `Cannot find namespace 'JSX'`
- `src/lib/stripe.ts:5` — API version mismatch (`"2024-09-30.acacia"` should be `"2025-02-24.acacia"`)
- `src/lib/supabase/middleware.ts:23-28` — implicit any types
- `src/lib/supabase/server.ts:28-30` — implicit any types

### Tooling
- **ESLint config missing**: ESLint 9.x requires `eslint.config.(js|mjs|cjs)`. The project has the old `.eslintrc.*` style — running `eslint` fails. Need to migrate to flat config or downgrade.

### Max-bot voice path
- L3 task is "subscribes to room audio (diagnostic only)" — Max bot can hear the room but doesn't yet speak back via LiveKit in real-time. The TTS pipeline + voice synthesis exist; binding them to the LiveKit publisher is the remaining wire.

### Other gaps to consider
- No `MaxStageMessage` history table (already noted)
- No analytics / metrics surface for Max chat usage
- No moderation tooling for stage chat (just rate-limit + dedupe — no profanity / abuse filter)
- No tests covering the new stage chat flow (drawer + route + STT)
- Stage chat history hydration on drawer mount is not implemented (the subscription buffers from mount onward, but if the page itself reloads, history is gone)

---

## 21. Important Files (cheat sheet)

### Stage chat (most recent work)
- `src/components/max/MaxStageChatDrawer.tsx` — the drawer UI (CURRENTLY BROKEN)
- `src/app/api/streams/[id]/max-stage-chat/route.ts` — POST endpoint
- `src/lib/max/useStageVoice.ts` — STT hook
- `src/lib/max/llm.ts` — askMax + AnthropicNotConfiguredError + buildMaxSystemPrompt
- `src/lib/max/router.ts` — routeReply keyword fallback
- `src/lib/max/lore.ts` — getActiveLore + buildLoreSystemBlock
- `src/lib/max/bot-lifecycle.ts` — Max-bot LiveKit join/leave orchestration

### Voice
- `src/components/max/maxVoice.ts` — speakText, cancelSpeech, prewarmSpeech
- `/api/max/speak` — ElevenLabs server proxy

### Live room
- `src/components/stream/StreamRoom.tsx` — LiveKitRoom wrapper, drawer mount point
- `src/components/stream/AudioSpaceLayout.tsx` — main layout, pinned state, host roster
- `src/components/stream/MobileLiveLayout.tsx` — the actual mobile-style rendering (~13K lines)
- `src/components/stream/LiveStreamShell.tsx` — page chrome
- `src/components/nav/DesktopLiveRoomModal.tsx` — desktop phone-frame modal
- `src/components/nav/PortalRootContext.tsx` — modal-scoped portal target

### Max UI components
- `src/components/max/MaxOrb.tsx` + `ParticleLayer.tsx`
- `src/components/max/MaxIdentityName.tsx`
- `src/components/max/MaxCopilotVideoOverlay.tsx`
- `src/components/max/MaxCoPilotDrawer.tsx` (listener path)
- `src/components/max/MaxAILoreModal.tsx`
- `src/components/max/MaxAIModal.tsx` (sidebar full-screen)
- `src/components/max/MaxCoHostTile.tsx` (audience grid tile)
- `src/components/max/MaxAwakeningPrewarm.tsx`

### Badges
- `src/components/org/BadgeIcon.tsx` — BadgeIcon + BadgeRow + UserBadge type
- `src/lib/badges.ts` — getBadgesForUsers
- `src/components/verification/VerifiedCheck.tsx`
- `src/components/ui/SigmaMark.tsx`

### Pinned state
- `src/lib/pinned-state.ts` — PinnedStateSnapshot + parsePinnedState

### Page entries
- `src/app/(app)/streams/[id]/page.tsx` — live room page
- `src/app/(app)/streams/test-audio-space/TestAudioSpaceRoom.tsx` — dev playground

### Globals
- `src/app/globals.css` — all keyframe animations
- `tailwind.config.ts` — ink color scale stops at 900 (`#000000`)

---

## 22. Environment Variables

### Required for full functionality
- `ANTHROPIC_API_KEY` — Max LLM
- `ELEVENLABS_API_KEY` — Max TTS
- `DATABASE_URL` — Postgres via Prisma
- `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` — Supabase Realtime
- `NEXT_PUBLIC_LIVEKIT_URL` + `LIVEKIT_API_KEY` + `LIVEKIT_API_SECRET`
- `NEXT_PUBLIC_PRIVY_APP_ID` — auth
- `STRIPE_SECRET_KEY` — payments

### Optional / overrides
- `ANTHROPIC_MAX_MODEL` (default `claude-sonnet-4-6`)
- `ANTHROPIC_MAX_MAX_TOKENS` (default 1024)
- `ANTHROPIC_MAX_TEMPERATURE` (default 0.7)
- `ANTHROPIC_MAX_TIMEOUT_MS` (default 18000)
- `FOUNDER_EMAIL` — special-cased for gold badge

---

## 23. Handoff Recommendations for the Next Agent

1. **Get the project under git immediately**: `cd "/Users/maxgains/Documents/Claude/Projects/sigma app 1" && git init && git add . && git commit -m "Baseline before further changes"`. The lack of version control is the highest-risk issue right now.

2. **Do not touch `MaxStageChatDrawer.tsx`** until the user explicitly provides the known-good version. The user has halted further patches.

3. **Run typecheck** before any changes: `npx tsc --noEmit`. There are ~10 pre-existing errors that should NOT be confused with regressions from new work — keep a baseline diff.

4. **ESLint is broken** — flat-config migration needed before lint can run.

5. **Stage chat persistence** is the highest-value next feature (after the drawer is restored). Schema: `MaxStageMessage { id, streamId, senderId, kind, body, viaSTT, private, createdAt }`. Drop into the route's POST flow + hydrate on drawer mount.

6. **Max-bot voice in LiveKit** — the bot can hear (L3) but doesn't speak yet. Wire the MP3 → PCM Opus pipeline (L2.3) into a LiveKit publisher inside the bot Node service.

7. **Codebase conventions**:
   - TypeScript strict — no `any`, no implicit
   - Tailwind for styling, custom `cn()` from `@/lib/utils` for merge
   - Inline `<style>` blocks discouraged — prefer globals.css keyframes (compositor-friendly props)
   - Drawers portal via `usePortalRoot()` to scope inside the desktop modal
   - Identity-row pattern across the app: `[avatar] [display name] [VerifiedCheck if host] [Σ chip if cohost] [BadgeRow] [@handle] [role/STT chips]`
   - Realtime broadcasts use `supabaseAdmin.channel(name).send({ type: "broadcast", event, payload })` on the server
   - Endpoints return `{ ok, ... }` or `{ error, ... }` with HTTP status

---

End of doc.
