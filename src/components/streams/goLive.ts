// What a live room is set up with, and what "Go live" sends. Both of its pages use it, the
// desktop's form (NewStreamComposer) and the phone's (phone/GoLivePage): one builder, so the
// same answers make the same room whichever page they were given on.

import { fromKeys } from "./ScheduleWheel";

export type RecordOption = "LIVE_ONLY" | "LIVE_AND_RECORD";
export type Mode = "NOW" | "SCHEDULE";

/** Media mode every Live Space is created with.
 *
 *  The host-facing "Audio space / Video space" picker is gone: the Live
 *  Spaces layout lets a host turn their camera on or off at will once
 *  inside the room, so choosing up front no longer decides anything.
 *
 *  VIDEO is the ONLY default that keeps that promise. `toggleCam` in
 *  src/components/liveroom/hooks/useRoomConnection.ts early-returns
 *  unless `mode === "VIDEO"` ("audio rooms have no camera leg"), so an
 *  AUDIO default would ship a permanently dead camera button in every
 *  room. It also matches the Stream.mode column's own schema default
 *  (@default(VIDEO)).
 *
 *  The POST /api/streams contract is untouched — the route still
 *  validates `mode: z.enum(["VIDEO", "AUDIO"])` and we keep sending the
 *  field; only the value we send is now fixed. A host who never opens
 *  their camera simply runs a voice-only room. */
const SPACE_MEDIA_MODE = "VIDEO" as const;

/** Where Super Chat USDC lands. "MINE" routes to the user's saved
 *  Solana wallet; "CHARITY" routes to a separately-entered address
 *  the host designates as their charity / cause wallet. The two
 *  options are mutually exclusive — a stream picks one. */
export type WalletChoice = "MINE" | "CHARITY";

/** Single-select privacy mode. Replaces the two parallel toggles
 *  (Request Access + Token Gate) with one radio group so the user
 *  can't end up in a confusing "both on" state.
 *    • PUBLIC          — open to everyone (default).
 *    • REQUEST_ACCESS  — listeners send a join request, host approves.
 *    • TOKEN_GATE      — viewers must hold a configured Solana mint.
 *    • REFERRAL_ONLY   — only users who joined via the host's
 *                        referral link can enter (UI captures intent;
 *                        backend gate is on the wiring roadmap). */
export type Privacy =
  | "PUBLIC"
  | "REQUEST_ACCESS"
  | "TOKEN_GATE"
  | "REFERRAL_ONLY"
  | "SUBSCRIBERS";

export type TokenGateChain =
  | "SOLANA_NFT"
  | "SOLANA_SPL"
  | "BTC_INSCRIPTION"
  | "DOGE_INSCRIPTION"
  | "ERC20";

/** Can this mint be sent as `tagMint`?
 *
 *  This MUST mirror the route's OPERATIVE guard, not its schema bound. The
 *  zod field is the looser `z.string().min(32).max(64)`, but the handler then
 *  runs `looksLikeMint` — base58, 32-44 — and SILENTLY DISCARDS anything that
 *  fails it (src/app/api/streams/route.ts:21-23, 167-170), forcing the space
 *  back to COMMUNITY. Checking only the schema bound let 45+ char fixture
 *  mints through the client and straight into that silent drop: the host saw
 *  a linked ticker and a green Creator badge, then got an untagged Community
 *  space with no explanation. Same regex, one source of truth. */
const TAGGABLE_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isTaggableMint(mint: string | null | undefined): boolean {
  return TAGGABLE_MINT_RE.test((mint ?? "").trim());
}

/** Pull a creator wallet out of a launch-shaped object.
 *  • fixtures: explicit optional `creatorWallet`.
 *  • real rows (serializeForCard): `creator` IS `row.creatorAddress ?? "anon"`,
 *    so accept it only when it actually looks like an address (fixtures put a
 *    @handle in the same field). */
export function creatorWalletOf(l: {
  creatorWallet?: string | null;
  creator?: string | null;
}): string | null {
  if (typeof l.creatorWallet === "string" && l.creatorWallet.trim())
    return l.creatorWallet.trim();
  const c = typeof l.creator === "string" ? l.creator.trim() : "";
  return isTaggableMint(c) ? c : null;
}

// Default scheduled time = tomorrow at 9 AM in the viewer's local zone.
export function defaultScheduleLocal(): { date: string; time: string } {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return { date: `${yyyy}-${mm}-${dd}`, time: "09:00" };
}

/** One human-readable line for a `scheduleDate` / `scheduleTime` pair, e.g.
 *  "Tue, Aug 4, 9:00 AM". Empty string when the pair is unset or malformed —
 *  callers render their own placeholder rather than an "Invalid Date".
 *
 *  Goes through ScheduleWheel's `fromKeys` (numeric Date constructor) on
 *  purpose: `new Date("2026-08-04")` is parsed as UTC midnight by spec, so
 *  formatting the string form would show the previous day to anyone west of
 *  Greenwich. */
export function formatSlot(
  date: string,
  time: string,
  opts?: Intl.DateTimeFormatOptions
): string {
  const d = fromKeys(date, time);
  if (!d) return "";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...opts,
  }).format(d);
}

/** What the host answered, as the page holds it. */
export interface GoLiveAnswers {
  title: string;
  description: string;
  backgroundUrl: string | undefined;
  recordOption: RecordOption;
  /** Post the room's card with the create call itself. */
  shareToTimeline: boolean;
  superChatsEnabled: boolean;
  walletChoice: WalletChoice;
  charityWallet: string;
  privacy: Privacy;
  tokenGateChain: TokenGateChain;
  tokenGateMint: string;
  tokenGateMinAmount: string;
  coPilotEnabled: boolean;
  coPilotContext: string;
  /** When it starts. Without it, it starts now. */
  scheduledFor: string | undefined;
  taggedToken: { mint: string; ticker: string } | null;
  spaceType: "CREATOR" | "COMMUNITY";
  showTradingViewDefault: boolean;
}

/** The body of POST /api/streams. */
export function goLiveBody(a: GoLiveAnswers) {
  // Resolve Super Chats wallet.
  //   • MINE — leave the override null so the API falls back to
  //     the creator's saved walletAddress at receive time.
  //   • CHARITY with an address — send it as both the Super Chats
  //     override AND the room's charity wallet (so the host info
  //     dropdown shows it as a tipping target too).
  //   • CHARITY left BLANK — identical to MINE: both fields stay null,
  //     i.e. "no override". The charity address is optional, so a blank
  //     one is a valid answer, never an error and never a blocked
  //     submit. Trimmed first, so whitespace counts as blank.
  const charity =
    a.superChatsEnabled && a.walletChoice === "CHARITY"
      ? a.charityWallet.trim() || null
      : null;
  const tokenGateEnabled = a.privacy === "TOKEN_GATE";
  return {
    // Trimmed: the server's z.string().min(1) happily accepts a title of
    // pure spaces, which the CTA's own `!title.trim()` guard already
    // refuses — sending the raw value made the two disagree.
    title: a.title.trim(),
    description: a.description,
    // Always VIDEO — see SPACE_MEDIA_MODE. The field is still sent so
    // the API contract (z.enum(["VIDEO","AUDIO"])) is unchanged.
    mode: SPACE_MEDIA_MODE,
    backgroundUrl: a.backgroundUrl,
    recordingEnabled: a.recordOption === "LIVE_AND_RECORD",
    charityWalletAddress: charity,
    shareToTimeline: a.shareToTimeline,
    requestAccessRequired: a.privacy === "REQUEST_ACCESS",
    superChatsEnabled: a.superChatsEnabled,
    superChatReceiverWallet: charity,
    subscriberGateEnabled: a.privacy === "SUBSCRIBERS",
    tokenGateEnabled,
    tokenGateChain: tokenGateEnabled ? a.tokenGateChain : null,
    tokenGateMint: tokenGateEnabled ? a.tokenGateMint.trim() || null : null,
    tokenGateMinAmount:
      tokenGateEnabled && a.tokenGateChain === "SOLANA_SPL"
        ? Number(a.tokenGateMinAmount) || null
        : null,
    // Max AI Co-Pilot — sent regardless of toggle so the API can
    // explicitly receive `false` (and clear any stale context).
    // Context is only meaningful when the toggle is on; the API
    // route additionally normalizes empty/whitespace to null.
    coPilotEnabled: a.coPilotEnabled,
    coPilotContext: a.coPilotEnabled ? a.coPilotContext.trim() || null : null,
    goLive: !a.scheduledFor,
    ...(a.scheduledFor ? { scheduledFor: a.scheduledFor } : {}),
    // Live Spaces tagging — surface this room under the token's Live
    // Spaces. The server re-validates CREATOR against the connected wallet.
    //
    // Length-gated on purpose: the route's schema is
    // `tagMint: z.string().min(32).max(64)`, so a fixture-only synthetic
    // mint (the screener mints some as "<ticker>sigmadex") would fail
    // VALIDATION and 400 the whole create. The server already discards
    // any tagMint that fails its own looksLikeMint guard, so omitting an
    // untaggable mint loses nothing and keeps the space creatable.
    ...(a.taggedToken && isTaggableMint(a.taggedToken.mint)
      ? {
          spaceType: a.spaceType,
          tagMint: a.taggedToken.mint,
          tagTicker: a.taggedToken.ticker,
          // Only meaningful with a tagged token: open the room in Trading
          // View by default vs as a normal video/audio content stream.
          showTradingViewDefault: a.showTradingViewDefault,
        }
      : {}),
  };
}
