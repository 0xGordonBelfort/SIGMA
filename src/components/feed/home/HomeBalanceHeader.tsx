"use client";

// HomeBalanceHeader — the top of the phone homepage. Nothing stands above it:
// the page's phone strip (mark, tabs, beta controls) was removed the same day
// ("the second Sigma symbol" in his words was that strip's mark; this section's
// mark is the one that stayed).
//
// Founder 2026-12-22, three inserts:
//   "balance section with the Sigma logo with eyes, deposit button, and
//    account balance number like FOMO's header."
//   "Below the Sigma logo in the top left, add the account balance in FOMO's
//    format — dollar amount with the cents portion grayed out, then a second
//    line underneath in small gray text reading 24h followed by the green
//    positive or red negative percentage change. Match the FOMO screenshot
//    exactly."
// FOMO's arrangement, measured off his screenshot (home.module.css carries the
// numbers): the mark top-left, the figure under it with its cents a step back,
// the 24h line under that, and Deposit at the right of the two lines.
//
// ── THE MARK ──
// The one Sigma logo (ui/SigmaMark), bare: no tile, ring, outline or tint, and
// nothing drawn on it (founder 2026-12-20: "Use only the new four-block mark …
// everywhere the Sigma logo appears"). "With eyes" was read as his word for
// the mark; no eyes are drawn, and he has been told.
//
// ── THE FIGURE: EVERYTHING THE ACCOUNT HOLDS, BETA FUNDS INCLUDED ──
// Founder 2026-12-22: "Show the real beta funds in the Max account … roughly
// forty-eight dollars, plus whatever beta users received from the airdrop. A
// price displays for all accounts."
//
// Three parts, added up:
//   1. the Sigma Wallet's SOL at the live price;
//   2. the USD ledger's available balance;
//   3. the account's BETA FUNDS: the value of its perps account on the test
//      network (useTestFunds). The airdrop paid the testers there, and it is
//      the "roughly forty-eight dollars" of the Max account.
// Parts 1 and 2 are the figure the platform's top bar shows in its wallet
// bubble (chrome/SigmaTopBar.tsx, WalletDropdown). Part 3 is this header's
// alone, so on a phone the homepage reads HIGHER than that bubble by exactly
// the test funds.
//
// DECIDED: THE TOTAL, NOT THE TEST FUNDS ALONE. The day this was built the Max
// account was $10.04 of SOL + $5.63 + $47.60, about $63, where he had said
// forty-eight. Shown that, and asked whether the header should count only the
// test funds, he answered: "Keep the total." Do not cut it back to one part.
//
// The bubble's rule still holds, stated there at length: EVERY PART KNOWN, OR
// AN EM DASH. A failed read is not a zero balance, and neither is a wallet
// that has not answered — a confident partial figure is how a user concludes
// their money is gone.
//
// "A price displays for all accounts": so a part that an account simply does
// not HAVE is a known zero, never an unknown that blanks the rest.
//   • no Sigma Wallet on the profile (the session read answered and named no
//     address, and Privy holds none): the SOL part is zero;
//   • an empty wallet: zero without waiting for a price;
//   • no perps account, or perps not switched on in this build: the test
//     funds are zero (useTestFunds).
// An account with nothing anywhere therefore reads "$0.00", and an account
// holding only the airdrop reads the airdrop. The em dash is left for a read
// that is still in flight or has failed.
//
// ── THE 24h LINE HAS NO REAL SOURCE YET, AND SAYS SO ──
// Nothing in the app records what an account was worth yesterday: there is no
// daily value history, and the Portfolio page states the same gap ("no real
// change feed exists yet", PortfolioView) and hides its own 24h pill on the
// real path for it. He asked for this line by name, so it is drawn — "24h",
// then an em dash where the move would be. Never a zero and never a guess: a
// +0.00% beside real money is a claim. The day a value history exists, this is
// the one line to feed.
//
// It reads "24h" first and the move second, as his insert words it; FOMO's own
// line is the other way round and in dollars ("+$0.02 24h").
//
// ── SAMPLE FIGURES, ONLY UNDER THE VIEWER'S DEMO SWITCH ──
// The Portfolio page's sample (lib/portfolio/demo): with the demo switch on
// AND no real figure to show, the header shows the sample's liquid dollars and
// its 24h move. A real figure always wins over the sample, and the sample's
// 24h move is never paired with real dollars. With the switch off there is no
// sample: the figure is the account's own or an em dash.
//
// "No real figure" means the reads have had their time and one of them did
// not answer (SAMPLE_GRACE_MS). It never means "still loading": the real
// figure now arrives for nearly every account, a second or so after the page,
// and a sample drawn in that second would flash thirty-two thousand dollars
// at someone before their own forty-eight replaced it.
//
// ⚠️ UNTAGGED, AND FOR EVERYONE — BOTH BY THE FOUNDER'S WORD. This first
// shipped under the Portfolio page's "Preview data" tag (its rule: fixture
// money never renders without its label). He had it taken off the same day —
// "Remove the PREVIEW DATA badge from the top of the mobile frame" — and the
// Max AI orb stands in that spot. So on this header, and only here, sample
// dollars carry no label. The demo switch is NOT an admin's alone: on a beta
// build every signed-in viewer has it ((app)/layout.tsx, founder 2026-10-24),
// off by default. Told that a member who turns Demo content on and has no
// readable balance sees sample dollars with nothing marking them, and asked
// whether to keep that for admins only, he answered: "Sample balance is
// visible to everyone, not admins only." Do not narrow it to admins.
//
// ── THE MAX AI ORB ──
// "On that same line, put the E Sigma symbol on the left and the Max AI orb
// on the right, above the Deposit button." It is the app's own orb
// (max/MaxOrb), the one the desktop shell floats top-right (max/MaxShellOrb,
// hidden under `lg`). What a tap opens, by his word the same day: "a direct
// voice and text chat with Max AI — no wheel, no mode picker. If the user
// isn't subscribed, the orb instead opens the bottom-up subscribe drawer with
// the forty-nine dollar a month offer, same content as the sign-in flow."
//   subscribed      the Max AI window (max/MaxAIModal). It opens straight on
//                   the conversation: it has no wheel and no mode picker (the
//                   old awakening sequence was removed from it long ago). You
//                   type to Max; his replies can be read aloud from the
//                   speaker button in its header. There is no microphone
//                   input in Max yet, and this adds none.
//   not subscribed  MaxSubscribeDrawer: the welcome tour's own MAXX AI offer.
//
// ⚠️ "SUBSCRIBED" IS THE SERVER'S ANSWER, AND TODAY IT MEANS "AN ADMIN".
// `maxUnlocked` is getMaxAiAccess (lib/connected-apps/access), asked on the
// server by the feed page and handed down: the one rule the Connected Apps
// slide already uses. No MAXX AI subscription exists in the database yet, so
// that rule unlocks admins only, and it starts unlocking subscribers the day
// checkout ships with no change here. Two consequences to know:
//   • until then every member who is not an admin gets the offer from this orb;
//   • the orb is the ONLY door that asks. The navigation's Max row, the
//     desktop orb and the chat's own route still open Max for everyone, as
//     they always have. Closing those is a decision for him, not for this
//     header.
//
// A development build can look at either side whatever the account is:
// `?maxOrb=offer` or `?maxOrb=chat` on the page's address (the Perps page's
// `?perpsMobile=1` is the precedent). It exists because a local preview's
// account is whatever the dev session gives it, and both sides have to be
// reviewed. It is compiled out of every other build, where only the server's
// answer decides.
//
// ── SEARCH, AND WHO IS LIVE ──
// Founder, 2026-12-27: "We need to add in a circle search icon to the right of the
// Sigma symbol and to the right of that search icon will be the live spaces bubble",
// "[exactly] between the MAXX AI orb and the Sigma symbol". The search button is the
// round black one the profile has on top (profile/phone .round); the bubble is
// liveroom/phone/LiveBubble, and its place is empty while nobody the reader follows
// is live. Neither makes the row taller. A tap on search and "that [bubble] disappears
// and the search bubble takes it[s] place" (search/phone/SearchBubble).
//
// Behind the bar's house the bubbles stand under the balance, in the banner's place
// (founder, 2026-12-28; liveroom/phone/FollowedLive, FollowedRow), and not here (`live`).
//
// While a live room is on (`room`), its video stands where the balance does and this
// row stays at the top of the screen (liveroom/phone/PhoneRoom), with the room's red
// "Live" pill in the bubble's place, and the reader's own camera in the orb's while they
// are on the video (liveroom/phone/RoomTop).
//
// ── DEPOSIT ──
// openFundingSheet() — the ONE funding entry point (wallet/fundingSheet.ts);
// FundingSheetHost in the (app) layout renders the sheet. One word on the
// button and nothing under it.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { FollowedLive } from "@/components/liveroom/phone/FollowedLive";
import { searchRoom, type OpenRoom } from "@/components/liveroom/phone/openRoom";
import { CameraOrOrb, RoomTop } from "@/components/liveroom/phone/RoomTop";
import { MaxOrb } from "@/components/max/MaxOrb";
import { SearchBubble } from "@/components/search/phone/SearchBubble";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { getPortfolioDemo } from "@/lib/portfolio/demo";
import { cn } from "@/lib/utils";
import { pct } from "../creators/TokenRow";
import s from "./home.module.css";
import { accountTotal, walletUsd } from "./homeBalance";
import { MaxSubscribeDrawer } from "./MaxSubscribeDrawer";
import { useTestFunds } from "./useTestFunds";

/** How long the account's own reads are given before the demo sample may
 *  stand in for them (see the header, "Sample figures"). They answer in about
 *  a second; this is several times that. */
const SAMPLE_GRACE_MS = 6_000;

// The Max conversation surface is a large chunk that only a tap on the orb
// can need: loaded then, and warmed as a finger or pointer reaches the orb
// (the same split MaxShellOrb makes).
const maxSurface = warmableLazy(
  () => import("@/components/max/MaxAIModal"),
  (m) => m.MaxAIModal
);
const MaxAIModal = maxSurface.Component;

/** See the header: a development build's way to look at either side of the
 *  orb. Null in every other build, and whenever the address does not ask. */
function devOrbSide(): "offer" | "chat" | null {
  if (process.env.NODE_ENV !== "development") return null;
  const side = new URLSearchParams(window.location.search).get("maxOrb");
  return side === "offer" || side === "chat" ? side : null;
}

/** The mark's square box. SigmaMark centres the logo in it, 84% of its height
 *  and about 47.5% of its width, so the box is pulled left by the empty quarter
 *  beside the logo: the blocks themselves then start at the screen's margin,
 *  where the figure below them starts. */
const MARK_BOX = 34;
const MARK_SIDE_GAP = (MARK_BOX * (1 - 0.4751)) / 2;

const USD = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "$1,204" and ".43", so the cents can sit a step back from the dollars. */
function splitUsd(total: number): { whole: string; cents: string } {
  let whole = "";
  let cents = "";
  for (const part of USD.formatToParts(total)) {
    if (part.type === "decimal" || part.type === "fraction") cents += part.value;
    else whole += part.value;
  }
  return { whole: `$${whole}`, cents };
}

export function HomeBalanceHeader({
  maxUnlocked = false,
  room = null,
  live = true,
}: {
  /** The server's answer to "may this account open Max AI from the orb"
   *  (getMaxAiAccess). Absent means no. */
  maxUnlocked?: boolean;
  /** The live room that is on under it. */
  room?: OpenRoom | null;
  /** The rooms of the people the reader follows are shown in it. */
  live?: boolean;
}) {
  const wallet = useSigmaWallet();
  const session = useSigmaSessionWallet();
  const { price: solUsd } = useSolUsd();
  const ledger = useLedgerBalance();
  const testUsd = useTestFunds();
  const [graceOver, setGraceOver] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setGraceOver(true), SAMPLE_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, []);
  // The viewer's demo switch. The fixture library takes it as given (the demo
  // gate's rule) and returns an EMPTY model, flagged `demo: false`, with it off.
  const demo = useDemoMode();
  const sampleModel = useMemo(() => getPortfolioDemo(demo), [demo]);
  const [maxOpen, setMaxOpen] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const openOrb = useCallback(() => {
    const side = devOrbSide() ?? (maxUnlocked ? "chat" : "offer");
    if (side === "chat") setMaxOpen(true);
    else setOfferOpen(true);
  }, [maxUnlocked]);
  // Only the conversation is a chunk worth warming, and only for someone the
  // orb will open it for.
  const warm = useCallback(() => {
    if (maxUnlocked) void maxSurface.warm();
  }, [maxUnlocked]);
  const closeOffer = useCallback(() => setOfferOpen(false), []);
  // In a live room its icon is over the chat (liveroom/phone/ChatTools), and it opens
  // here all the same.
  const [own, setOwn] = useState(false);
  const searching = room ? room.searching : own;
  const openSearch = room ? () => searchRoom(true) : () => setOwn(true);
  const closeSearch = useCallback(() => {
    setOwn(false);
    searchRoom(false);
  }, []);
  const inRoom = room !== null;
  useEffect(() => {
    if (inRoom) setOwn(false);
  }, [inRoom]);

  // The three parts (homeBalance.ts has the rules; its check runs them).
  const real = accountTotal([
    // 1. The Sigma Wallet's SOL in dollars. "No wallet" is the session read
    //    having answered with no address while the signer holds none either.
    walletUsd({
      solBalance: wallet.solBalance,
      solUsd,
      noWallet: wallet.address == null && session.status === "resolved",
    }),
    // 2. The USD ledger's available balance.
    ledger.balance ? microUsdToDisplay(ledger.balance.available) : null,
    // 3. The beta funds: the perps test account, where the airdrop was paid.
    testUsd,
  ]);

  // The Portfolio page's own sample liquid dollars (its SOL at the sample's
  // reference price, plus its USD), and only once the account's own reads
  // have had their time and left no figure.
  const sample = real == null && graceOver && sampleModel.demo;
  const total = sample
    ? sampleModel.liquid.solAmount * sampleModel.solUsd + sampleModel.liquid.usdcUsd
    : real;
  // The move belongs to the sample or to nobody: there is no real one yet.
  const change: number | null = sample ? sampleModel.change24hPct : null;
  const figure = total == null ? null : splitUsd(total);

  const orb = (
    <button
      type="button"
      className={s.orb}
      aria-label="Open Max AI"
      aria-haspopup="dialog"
      onClick={openOrb}
      onPointerEnter={warm}
      onFocus={warm}
    >
      <MaxOrb size={34} breathing className="pointer-events-none" />
    </button>
  );
  return (
    <section aria-label="Your balance" className={cn(s.balance, room && s.balanceLive)}>
      <div className={s.markRow}>
        <div style={{ marginLeft: -MARK_SIDE_GAP, lineHeight: 0 }}>
          <SigmaMark size={MARK_BOX} />
        </div>
        {searching ? (
          <SearchBubble onClose={closeSearch} />
        ) : (
          <>
            {room?.under === "room" ? null : (
              <button type="button" className={s.search} aria-label="Search" onClick={openSearch}>
                <Search size={17} strokeWidth={2.25} aria-hidden="true" />
              </button>
            )}
            {room ? (
              <RoomTop open={room} />
            ) : (
              <div className={s.live}>{live ? <FollowedLive /> : null}</div>
            )}
          </>
        )}
        {room ? <CameraOrOrb orb={orb} /> : orb}
      </div>
      <div className={s.balanceRow}>
        <div className={s.figure}>
          <p
            className={s.amount}
            aria-label={
              figure ? `Balance ${figure.whole}${figure.cents}` : "Balance unavailable"
            }
          >
            {figure ? (
              <>
                <span aria-hidden="true">{figure.whole}</span>
                <span aria-hidden="true" className={s.cents}>
                  {figure.cents}
                </span>
              </>
            ) : (
              <span aria-hidden="true" className={s.unknown}>
                —
              </span>
            )}
          </p>
          <p className={s.day}>
            24h{" "}
            <span
              className={cn(
                change != null && (change >= 0 ? s.dayUp : s.dayDown)
              )}
            >
              {pct(change)}
            </span>
          </p>
        </div>
        <button type="button" className={s.deposit} onClick={() => openFundingSheet()}>
          Deposit
        </button>
      </div>
      {/* Mounted only once asked for: an always-mounted copy would fetch its
          chunk on every page load. */}
      {maxOpen ? <MaxAIModal open onClose={() => setMaxOpen(false)} /> : null}
      {offerOpen ? <MaxSubscribeDrawer onClose={closeOffer} /> : null}
    </section>
  );
}
