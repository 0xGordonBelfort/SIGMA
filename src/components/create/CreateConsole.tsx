"use client";

// CreateConsole — ONE center-page console for everything you can launch.
//
// Founder 2026-10-13: "Merge create coin and create collection into one
// center-page console — the full-page treatment, not the skinny modal. The
// button label changes from create coin to create token. Three tabs at the
// top: Coins, NFTs, and Hybrids (404) … a chain picker sits above the form …
// The form renders below the chain picker in a dimmed state — visible but
// inactive, reduced opacity, not blank. Clicking a chain unlocks the form to
// full brightness … Keep it simple — no extra steps, no confirmation screens.
// The chain pick is the only gate before the form goes active."
//
// WHAT THIS REPLACES
//   • "Create Coin"       → /launchpad?create=coin   (LaunchCreateInline, a
//                           full-page composer — the treatment kept here)
//   • "Create Collection" → /diamonds?create=collection (CreateCollectionModal,
//                           a phone-width THREE-STEP wizard: Details → Mint →
//                           receipt). The steps are gone by instruction: one
//                           page, one gate, no confirmation screen.
//
// ⚠️ LITERAL HEX, NOT ink-* CLASSES. TwoToneTheme rewrites the ink scale with
// !important on every (app) route but is NOT mounted on /create-preview, where
// this surface is design-reviewed. Hex renders identically on both. Greens are
// the exception and MUST stay as green-* classes: TwoToneTheme leaves them
// alone and globals.css re-skins them green→blue in liquidity mode, so a hex
// green would desync this console from the Create button that opens it.
//
// ⚠️ EVERY FIGURE ON THE MECHANICS PANEL IS READ, NEVER WRITTEN HERE. The fee
// splits come from lib/launchpad/fees.ts, which its own header calls the
// source of truth. Where a number does not exist — NFT royalties have no
// column, the 404 peg has no data model — the panel SAYS SO instead of
// printing a plausible one. A create surface that invents its own economics is
// how a creator finds out the real terms after they have launched.
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Coins,
  Flame,
  Images,
  Layers,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { FEE_TIERS, BPS_DENOMINATOR } from "@/lib/launchpad/fees";
import { PAPER_HANDS_TAX_DISCLOSURE } from "@/lib/marketing/client/disclosure";
import { ImageDropzone } from "@/components/bagwork/ImageDropzone";

/* ══════════════════════════════════════════════════════════════════════
   TABS AND CHAINS
   ══════════════════════════════════════════════════════════════════════ */

export type CreateKind = "coins" | "presale" | "nfts" | "hybrids";
type Chain = "SOLANA" | "ROBINHOOD" | "ETHEREUM";

const TABS: { key: CreateKind; label: string; icon: typeof Coins }[] = [
  { key: "coins", label: "Coins", icon: Coins },
  // A pre-sale is the SAME composer in PUMP_MAX mode, not a separate product
  // — "presale is a kind, not a separate surface" (CreateSurfacesPreview). It
  // gets its own tab here because the creator is choosing a launch SHAPE, and
  // the two shapes price and graduate differently.
  ...(PRESALES_SURFACED ? [{ key: "presale" as const, label: "Pre-sale", icon: Flame }] : []),
  { key: "nfts", label: "NFTs", icon: Images },
  // SINGULAR, AND THE 404 IS QUOTED (founder 2026-10-13). It is the name of
  // one thing — the token-and-NFT-pegged hybrid — not a category of several.
  { key: "hybrids", label: 'Hybrid "404"', icon: Layers },
];

const CHAIN_LABEL: Record<Chain, string> = {
  SOLANA: "Solana",
  ROBINHOOD: "Robinhood",
  ETHEREUM: "Ethereum",
};

const CHAIN_ORDER: Chain[] = ["SOLANA", "ROBINHOOD", "ETHEREUM"];

/** Which chains each tab offers, exactly as the founder specified them:
 *  Coins → Ethereum greyed; NFTs → all three live; Hybrids → Ethereum greyed.
 *
 *  ⚠️ THIS IS THE AVAILABILITY MATRIX, NOT A READINESS CHECK, and the two are
 *  different things that must not be confused. A chain being OFFERED here is a
 *  product decision. Whether its contracts can actually be deployed today is a
 *  backend fact, reported per chain by GET /api/mint/chains — see the note on
 *  `deployNote` below, which surfaces that truth beside the picker rather than
 *  silently overriding this matrix. */
const CHAIN_AVAILABILITY: Record<CreateKind, Record<Chain, boolean>> = {
  coins: { SOLANA: true, ROBINHOOD: true, ETHEREUM: false },
  // Same composer, same chains as a fair launch.
  presale: { SOLANA: true, ROBINHOOD: true, ETHEREUM: false },
  nfts: { SOLANA: true, ROBINHOOD: true, ETHEREUM: true },
  hybrids: { SOLANA: true, ROBINHOOD: true, ETHEREUM: false },
};

/** Why a chip is greyed. One sentence, specific — "Coming soon" tells a
 *  creator nothing about whether to wait or pick another chain. */
const UNAVAILABLE_REASON: Record<CreateKind, string> = {
  coins: "Ethereum mainnet launches aren't open yet — Solana and Robinhood are.",
  presale: "Ethereum mainnet launches aren't open yet — Solana and Robinhood are.",
  nfts: "",
  hybrids: "Ethereum mainnet hybrids aren't open yet — Solana and Robinhood are.",
};

/* ══════════════════════════════════════════════════════════════════════
   PER-CHAIN MECHANICS — THE PART THAT ACTUALLY DIFFERS
   ══════════════════════════════════════════════════════════════════════ */

/** One row of GET /api/launchpad/chains — the SAME feed the real coin
 *  composer's chain picker reads.
 *
 *  ⚠️ THIS CONSOLE USED TO FORMAT FEE_TIERS ITSELF, AND THAT WAS THE BUG THE
 *  ENDPOINT EXISTS TO PREVENT. Its docblock states it outright: "a picker that
 *  hardcodes its options offers chains the server will refuse, and a single
 *  module-level fee label describes only one chain… so the create screen
 *  cannot show Solana's 0.50% creator share above a Robinhood button."
 *  Reading the feed means this console and the Terminal composer can never
 *  quote different numbers for the same launch, and availability is decided
 *  where it is actually known — server-side, from deployment config. */
type LaunchChainInfo = {
  chain: "solana" | "robinhood";
  label: string;
  available: boolean;
  reason: string | null;
  fees: { total: string; creator: string; platform: string };
};

/** The LP leg, which the endpoint does not carry because it is the one number
 *  that does not move between the two chains. Read, not typed. */
const LP_LABEL = `${(FEE_TIERS.bonding.split.lp / BPS_DENOMINATOR) * 100}%`;

/* ══════════════════════════════════════════════════════════════════════
   THE CONSOLE
   ══════════════════════════════════════════════════════════════════════ */

export function CreateConsole({
  /** Standalone harnesses (/create-preview) mount this with no shell around
   *  it. The console owns its own column either way; this only suppresses the
   *  page ground so the harness can paint its own. */
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const [kind, setKind] = useState<CreateKind>("coins");
  const [chain, setChain] = useState<Chain | null>(null);

  // Shared fields — "the contracts are close enough that the fields are the
  // same for the most part" (founder). These four are every tab's.
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [artUrl, setArtUrl] = useState<string | null>(null);

  // Per-tab fields. Supply and price are meaningless for a bonding-curve coin
  // (the curve sets both), so they render only where they mean something.
  const [supply, setSupply] = useState("");
  const [price, setPrice] = useState("");
  // Hybrid-only. The 404 has no supply input by design — see FIXED_404_SUPPLY.
  const [marketingOn, setMarketingOn] = useState(false);
  const [contract, setContract] = useState<ContractId | null>(null);
  const [artwork, setArtwork] = useState<"single" | "generative">("single");
  const [royaltyBps, setRoyaltyBps] = useState(0);
  const [hashtag, setHashtag] = useState("");
  // NFT grind whitelist — see WhitelistFields.
  const [wlSpots, setWlSpots] = useState("");
  const [wlCurated, setWlCurated] = useState<string[]>([]);
  // Pre-sale only — see PresaleFields.
  const [psDeadline, setPsDeadline] = useState(7);
  const [psAck, setPsAck] = useState(false);
  const [mktPct, setMktPct] = useState(5);
  const [mktWindow, setMktWindow] = useState(2); // 7d, the default
  // Account setup — every flow. The banner is a SECOND, required slot; the
  // main graphic doubles as the account's profile picture.
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [bio, setBio] = useState("");
  const [socials, setSocials] = useState<Socials>({
    x: "",
    website: "",
    tiktok: "",
  });
  const [handleState, setHandleState] = useState<HandleState>({
    kind: "idle",
    message: "3–20 characters, letters, numbers and underscores.",
  });
  // Every launch gets one. 24h is the default (founder 2026-10-13).
  const [launchHours, setLaunchHours] = useState(24);
  const [split, setSplit] = useState({ dev: 0, team: 0, holders: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Server-reported deploy readiness, the SAME source CreateCollectionModal
   *  reads (GET /api/mint/chains → adapterReadiness()). It does not change
   *  which chains are offered — the founder's matrix decides that — it
   *  decides whether a chip carries an honest "not deployable yet" note.
   *
   *  ⚠️ FAIL CLOSED IS WRONG HERE, AND DELIBERATELY SO. The modal treats an
   *  unreachable endpoint as "no chain is available", because it gates a real
   *  on-chain deploy. This console's chain pick is a FORM GATE: it decides
   *  which economics to show. Blanking the picker because a readiness probe
   *  timed out would strand a creator who only wanted to read the terms. The
   *  note is additive; its absence hides nothing and claims nothing. */
  /** GET /api/launchpad/chains — availability AND per-chain fee copy for a
   *  TOKEN launch, from the one endpoint the Terminal composer already uses.
   *  Empty until it answers; the panel says it is reading rather than
   *  inventing a number to fill the gap. */
  const [launchChains, setLaunchChains] = useState<LaunchChainInfo[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/launchpad/chains");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { chains?: LaunchChainInfo[] };
        if (!cancelled && Array.isArray(data.chains)) setLaunchChains(data.chains);
      } catch {
        // The panel degrades to "reading…" rather than to a wrong number.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* Live availability, debounced. The endpoint is public and RATE-LIMITED, so
     a request per keystroke would get the creator throttled while they type —
     300ms after they stop is one request per handle they actually consider.
     `cancelled` drops a stale answer so a slow early reply cannot overwrite a
     fast later one. */
  useEffect(() => {
    const q = handle.trim();
    if (!q) {
      setHandleState({
        kind: "idle",
        message: "3–20 characters, letters, numbers and underscores.",
      });
      return;
    }
    if (q.length < 3) {
      setHandleState({ kind: "bad", message: "At least 3 characters." });
      return;
    }
    setHandleState({ kind: "checking", message: "Checking…" });
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/check-handle?q=${encodeURIComponent(q)}`
        );
        if (cancelled) return;
        const data = (await res.json()) as {
          available?: boolean;
          reason?: string;
        };
        if (cancelled) return;
        setHandleState(
          data.available
            ? { kind: "ok", message: `@${q} is available.` }
            : {
                kind: "bad",
                // The route's OWN words. Its docblock certifies `reason` safe
                // to render raw and warns against classifying by text match —
                // that bug leaked a private admin note once already.
                message: data.reason ?? "That handle isn't available.",
              }
        );
      } catch {
        if (!cancelled) {
          setHandleState({
            kind: "idle",
            message: "Couldn't check that handle just now.",
          });
        }
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [handle]);

  const [deployNote, setDeployNote] = useState<Partial<Record<Chain, string>>>(
    {}
  );
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/mint/chains");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          chains?: {
            chain: Chain;
            capabilities?: { deploy?: boolean };
            reason?: string;
          }[];
        };
        if (cancelled || !Array.isArray(data.chains)) return;
        const next: Partial<Record<Chain, string>> = {};
        for (const row of data.chains) {
          if (row?.capabilities?.deploy === false && row.reason) {
            next[row.chain] = row.reason;
          }
        }
        setDeployNote(next);
      } catch {
        // Additive only — see above. No note is not a claim.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* Switching product resets the chain, and that is the point of the gate:
     the economics on screen must never belong to a different tab than the
     form under them. Solana stays legal on every tab, so NOT resetting would
     silently carry a Coins fee panel into NFTs. */
  function pickKind(next: CreateKind) {
    if (next === kind) return;
    setKind(next);
    setChain(null);
    setContract(null);
    setSplit({ dev: 0, team: 0, holders: 0 });
  }

  const available = CHAIN_AVAILABILITY[kind];
  const locked = chain === null;

  /* ⚠️ THE DEPLOY NOTE IS ABOUT COLLECTIONS, SO IT ONLY APPLIES WHERE A
     COLLECTION IS BEING CREATED. /api/mint/chains reports the MINT adapter's
     readiness — Bubblegum trees on Solana, a funded ERC-721 deployer on EVM.
     A bonding-curve coin touches none of that, and showing "Solana minting
     needs a creator-drop Bubblegum tree" on the Coins tab tells a creator
     something true about a subsystem their launch never reaches. Caught in
     review on 2026-10-13, when exactly that string appeared on the Solana
     chip under Coins. */
  const noteApplies = kind !== "coins";

  const fieldsReady =
    name.trim().length > 0 &&
    symbol.trim().length > 0 &&
    !!artUrl &&
    // The banner is a REQUIRED second slot, not a nicety: this is the
    // creator's page as much as the token's.
    !!bannerUrl &&
    handleState.kind === "ok";

  /* ⚠️ WHAT EACH TAB CAN ACTUALLY CREATE TODAY, AND WHY.
     This console is a surface; it did not grow a backend. Only ONE of the
     three products has a create path that works from here:

       NFTs    → POST /api/collections. Real, and the same endpoint the
                 three-step modal this replaced posted to.
       Coins   → NO server route exists, and that is correct rather than
                 missing: a launch is a WALLET-SIGNED on-chain pipeline
                 (runFairLaunchPipeline, in the Terminal composer). Posting a
                 coin from here would mean reimplementing a money path, which
                 a design pass must not do.
       Hybrids → the 404 contract is specified, not deployed, and the peg has
                 no data model. Nothing to post to.

     A button that looks live over a product that cannot be created is the
     worst thing this page could ship, so the two that cannot say so in place
     — next to the button, not buried in a panel. */
  const submitState: { enabled: boolean; reason?: string; href?: string } =
    kind === "nfts"
      ? { enabled: true }
      : kind === "coins" || kind === "presale"
        ? {
            enabled: false,
            reason:
              "Launching signs on-chain with your connected wallet — that step still runs in the Terminal composer.",
            href:
              kind === "presale"
                ? "/launchpad?create=presale"
                : "/launchpad?create=coin",
          }
        : {
            enabled: false,
            reason:
              "The 404 contract isn't deployed yet, so a hybrid can't be created from anywhere today.",
          };

  const canSubmit = !locked && fieldsReady && submitState.enabled && !busy;

  const submitLabel = useMemo(() => {
    if (kind === "coins") return "Create token";
    if (kind === "presale") return "Create pre-sale";
    if (kind === "nfts") return "Create collection";
    return "Create hybrid";
  }, [kind]);

  /** The ONE live create path. Mirrors the body POST /api/collections already
   *  accepts from the modal this console replaced — same endpoint, same
   *  fields, no new server surface.
   *
   *  ⚠️ `chain` IS DELIBERATELY NOT SENT. The route validates it against the
   *  mint adapter and 400s with CHAIN_NOT_READY for every chain today (no
   *  Bubblegum tree on Solana, no funded deployer key on EVM), so sending the
   *  creator's pick would fail every single create. The pick still does its
   *  job here — it gates the form and selects the mechanics shown — and the
   *  chip carries the adapter's own reason. When a chain can actually be
   *  deployed to, send it. */
  async function submitCollection() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          symbol: symbol.trim(),
          description: description.trim() || null,
          avatarUrl: artUrl,
          bannerUrl: artUrl,
          glyph: "\u25c6",
          tier: null,
          currency: "SOL",
          mintPrice: 0,
          priceUsd: price ? Number(price) : null,
          supply: supply ? Number(supply) : 0,
          compressed: false,
          startsInMins: 0,
          durationMins: 7 * 24 * 60,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { slug?: string; error?: string; message?: string }
        | null;
      if (!res.ok) {
        // The route's own words where it has them — a generic "failed" hides
        // the one thing the creator could act on.
        setError(data?.message ?? data?.error ?? "Couldn't create that.");
        return;
      }
      window.location.href = data?.slug
        ? `/collections/${data.slug}`
        : "/diamonds?tab=collections";
    } catch {
      setError("Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        // `-mx-4 px-4` cancels <main>'s px-4 so the ground reaches the column
        // edges, the same way the merged Dashboard does it.
        embedded ? "" : "-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4"
      )}
    >
      <div className="mx-auto max-w-[920px]">
        {/* ── Header ── */}
        <div className="mb-4">
          <h1 className="text-[22px] font-black tracking-[0.04em] text-white">
            Create
          </h1>
          <p className="mt-1 text-[13px] text-[#8a938a]">
            Pick what you&rsquo;re launching, then the chain it launches on.
          </p>
        </div>

        {/* ── Tabs ── */}
        <div
          role="tablist"
          aria-label="What to create"
          // max-w-full is what makes overflow-x-auto bite on an inline-flex
          // box — without it the strip grows and pushes the page sideways.
          className="mb-4 inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-[#232723] bg-[#151815] p-1"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = t.key === kind;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => pickKind(t.key)}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  active
                    ? "bg-[#1e221e] text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                    : "text-[#8a938a] hover:-translate-y-0.5 hover:text-white"
                )}
              >
                <Icon size={15} />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* ── Chain picker ───────────────────────────────────────────────
            Above the form, and the only gate in front of it. */}
        <div className="mb-4 rounded-2xl border border-[#232723] bg-[#151815] p-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8a938a]">
              Chain
            </span>
            {locked ? (
              <span className="text-[11.5px] text-[#6f776f]">
                Pick one to unlock the form
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            {CHAIN_ORDER.map((c) => {
              const offered = available[c];
              const selected = chain === c;
              const note = deployNote[c];
              return (
                <button
                  key={c}
                  type="button"
                  disabled={!offered}
                  aria-pressed={selected}
                  title={
                    !offered
                      ? UNAVAILABLE_REASON[kind]
                      : noteApplies
                        ? note || undefined
                        : undefined
                  }
                  onClick={() => setChain(c)}
                  className={cn(
                    "inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-[13px] font-bold transition-all duration-150 ease-out",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                    // Selected reads CHARCOAL, exactly like the active tab
                    // above it (founder 2026-10-13: "drop the green glow and
                    // border on the selected chain chip. Match the top tab
                    // style"). The green accent was doing two jobs on one
                    // screen — tab selection and chain selection — in two
                    // different visual languages.
                    !offered
                      ? "cursor-not-allowed border-[#232723] bg-[#151815] text-[#4e554e]"
                      : selected
                        ? "border-[#2b302b] bg-[#1e221e] text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                        : "border-[#232723] bg-[#151815] text-[#8a938a] hover:-translate-y-0.5 hover:text-white"
                  )}
                >
                  {/* The green dot — the same marker the marketplace and swap
                      surfaces use for a live selection. Hollow when the chain
                      is offered but unpicked, solid green when it is picked. */}
                  <span
                    aria-hidden
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      // Hollow when offered-but-unpicked, filled white when
                      // picked. White rather than green: the chip now speaks
                      // the tab strip's language, where selection is a tone
                      // change and not an accent.
                      !offered
                        ? "border border-[#343a34]"
                        : selected
                          ? "bg-white"
                          : "border border-[#4e554e]"
                    )}
                  />
                  {CHAIN_LABEL[c]}
                </button>
              );
            })}
          </div>

          {/* The greyed chip explains itself in place rather than on hover
              alone — a tooltip is not available to a touch viewer. */}
          {UNAVAILABLE_REASON[kind] ? (
            <p className="mt-2.5 text-[11.5px] text-[#6f776f]">
              {UNAVAILABLE_REASON[kind]}
            </p>
          ) : null}
        </div>

        {/* ── The form ───────────────────────────────────────────────────
            DIMMED, NOT HIDDEN, AND NOT EMPTY (founder: "visible but inactive,
            reduced opacity, not blank"). A creator can read exactly what the
            launch will ask of them before committing to a chain.

            `fieldset disabled` is doing the real work, not the opacity: it
            takes every control inside out of the tab order and announces them
            as disabled. Opacity alone would leave a keyboard viewer typing
            into a form they cannot submit. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSubmit) return;
            if (kind === "nfts") void submitCollection();
          }}
        >
        <fieldset
          disabled={locked}
          aria-busy={locked}
          className={cn(
            "rounded-2xl border border-[#232723] bg-[#151815] p-3.5 transition-opacity duration-200",
            locked ? "opacity-45" : "opacity-100"
          )}
        >
          <legend className="sr-only">
            {locked ? "Pick a chain to activate this form" : submitLabel}
          </legend>

          {/* ── Shared fields ── */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Name" htmlFor="create-name">
              <input
                id="create-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={48}
                placeholder={
                  kind === "nfts" ? "Pump Collective S1" : "Goat Season"
                }
                className={INPUT}
              />
            </Field>

            <Field
              label={kind === "coins" ? "Ticker" : "Symbol"}
              htmlFor="create-symbol"
            >
              <input
                id="create-symbol"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                maxLength={10}
                placeholder={kind === "nfts" ? "PUMPS" : "GOAT"}
                className={cn(INPUT, "uppercase")}
              />
            </Field>
          </div>

          {/* Two graphic slots, the @handle and the bio — the creator's Sigma
              page, set up alongside the launch. Uploads go to the generic
              authenticated image endpoint the collection and bounty composers
              already post to; a second near-identical route would be one more
              thing to keep in step for no gain. */}
          <AccountSetup
            artUrl={artUrl}
            setArtUrl={setArtUrl}
            bannerUrl={bannerUrl}
            setBannerUrl={setBannerUrl}
            handle={handle}
            setHandle={setHandle}
            bio={bio}
            setBio={setBio}
            socials={socials}
            setSocials={setSocials}
            handleState={handleState}
          />

          {/* ── THE GRIND HASHTAG ────────────────────────────────────────
              ONE TAG FORMAT FOR BOTH SIDES, and it replaces the ticker as the
              thing we search X on (founder 2026-10-13).

              Why not the ticker, which tokens already have: TICKERS COLLIDE ON
              X. A cashtag pulls up charts and duplicate tickers are common, so
              searching one returns other people's launches and a wall of
              trading chatter. A hashtag is unique, native to the platform, and
              carries no token connotation — which is also why the NFT side can
              use the identical mechanism instead of needing a special case it
              has no ticker for.

              The same string drives both grinds: a token's airdrop leaderboard
              and a collection's whitelist leaderboard. See the X-qualification
              note on the marketing card, and the whitelist block on the NFT
              tab. */}
          <div className="mt-3.5">
            <Field label="Grind hashtag" htmlFor="create-hashtag">
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13.5px] text-[#5c635c]">
                  #
                </span>
                <input
                  id="create-hashtag"
                  value={hashtag}
                  // X hashtag rules: letters, digits and underscores only. A
                  // leading # is stripped rather than rejected — people type it.
                  onChange={(e) =>
                    setHashtag(
                      e.target.value.replace(/^#+/, "").replace(/[^A-Za-z0-9_]/g, "")
                    )
                  }
                  placeholder={symbol.trim() || "PEPE"}
                  className={cn(INPUT, "pl-7")}
                />
              </div>
              <p className="mt-1 text-[11px] leading-snug text-[#6f776f]">
                What people tag on X to grind. Unique to you — unlike a ticker,
                which collides with other launches and pulls up charts.
              </p>
            </Field>
          </div>

          <div className="mt-3.5">
            <Field label="Description" htmlFor="create-desc">
              <textarea
                id="create-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="What is it, and why should anyone hold it?"
                className={cn(INPUT, "resize-y leading-snug")}
              />
            </Field>
          </div>

          {/* ── Per-tab fields ──────────────────────────────────────────
              A bonding-curve coin has no supply or mint price to set — the
              curve decides both. A 404 has no supply input EITHER, for a
              different reason (the contract fixes it). Only a collection
              actually asks for both. */}
          {kind === "nfts" ? (
            <>
              <NftFields
                supply={supply}
                setSupply={setSupply}
                price={price}
                setPrice={setPrice}
                artwork={artwork}
                setArtwork={setArtwork}
                royaltyBps={royaltyBps}
                setRoyaltyBps={setRoyaltyBps}
              />
              <WhitelistFields
                spots={wlSpots}
                setSpots={setWlSpots}
                curated={wlCurated}
                setCurated={setWlCurated}
                hashtag={hashtag.trim()}
              />
              <GrindScoring hashtag={hashtag.trim()} />
              <NftNotYet />
            </>
          ) : null}

          {/* ── Coins: the chain is only the first step ──
              After it the creator picks one of three contracts, and Gold's
              split sliders are the only thing that then depends on the chain
              (the leg they sum to is 50 bps on Solana, 70 on Robinhood). */}
          {(kind === "coins" || kind === "presale") && chain && chain !== "ETHEREUM" ? (
            <>
              <ContractStep
                kind={kind}
                chain={chain}
                picked={contract}
                setPicked={setContract}
                split={split}
                setSplit={setSplit}
              />
              <MarketingBoltOn
                on={marketingOn}
                setOn={setMarketingOn}
                pct={mktPct}
                setPct={setMktPct}
                windowIdx={mktWindow}
                setWindowIdx={setMktWindow}
                ticker={hashtag.trim()}
              />
              {marketingOn ? <GrindScoring hashtag={hashtag.trim()} /> : null}
            </>
          ) : null}

          {kind === "presale" ? (
            <>
              <PresaleFields
                deadlineDays={psDeadline}
                setDeadlineDays={setPsDeadline}
                ack={psAck}
                setAck={setPsAck}
              />
              {/* The SAME hybrid whitelist the NFT tab uses — pre-sale spots
                  grind exactly like collection spots (founder 2026-10-13).
                  Unconditional now: it used to hang off the legacy
                  whitelist-only bonding-curve toggle, which is retired. */}
              <WhitelistFields
                spots={wlSpots}
                setSpots={setWlSpots}
                curated={wlCurated}
                setCurated={setWlCurated}
                hashtag={hashtag.trim()}
              />
              <GrindScoring hashtag={hashtag.trim()} />
            </>
          ) : null}

          {kind === "hybrids" ? (
            <>
              <HybridFields />
              <MarketingBoltOn
                on={marketingOn}
                setOn={setMarketingOn}
                pct={mktPct}
                setPct={setMktPct}
                windowIdx={mktWindow}
                setWindowIdx={setMktWindow}
                ticker={hashtag.trim()}
              />
              {marketingOn ? <GrindScoring hashtag={hashtag.trim()} /> : null}
            </>
          ) : null}

          {/* Every launch gets a timer, pre-launch marketing or not. */}
          {kind !== "nfts" ? (
            <LaunchTimer hours={launchHours} setHours={setLaunchHours} />
          ) : null}

          {/* ── Mechanics and fees for the picked chain ── */}
          <div className="mt-4">
            <MechanicsPanel
              kind={kind}
              chain={chain}
              royaltyBps={royaltyBps}
              launchInfo={
                chain === "SOLANA"
                  ? launchChains.find((c) => c.chain === "solana") ?? null
                  : chain === "ROBINHOOD"
                    ? launchChains.find((c) => c.chain === "robinhood") ?? null
                    : null
              }
            />
          </div>

          {/* ── Submit. No confirmation screen, by instruction. ── */}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={!canSubmit}
              className={cn(
                "inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-[14px] font-extrabold tracking-tight transition-all duration-150 ease-out will-change-transform",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                canSubmit
                  ? "bg-green-500 text-black hover:-translate-y-0.5 hover:bg-green-400 active:translate-y-0 active:scale-[0.97]"
                  : "cursor-not-allowed bg-[#1e221e] text-[#5c635c]"
              )}
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              {submitLabel}
            </button>
            {/* Why the button is off, in priority order: a product that
                cannot be created at all outranks a field that is not filled
                in — telling someone to fill in a form that cannot submit is
                the more useless of the two messages. */}
            {!locked && !submitState.enabled ? (
              <span className="text-[11.5px] leading-snug text-[#6f776f]">
                {submitState.reason}
                {submitState.href ? (
                  <>
                    {" "}
                    <a
                      href={submitState.href}
                      className="font-bold text-green-400 underline-offset-2 hover:underline"
                    >
                      Launch on the Terminal →
                    </a>
                  </>
                ) : null}
              </span>
            ) : !locked && !fieldsReady ? (
              <span className="text-[11.5px] text-[#6f776f]">
                Name, {kind === "coins" ? "ticker" : "symbol"}, both graphics and
                an available @handle are required.
              </span>
            ) : null}
          </div>

          {error ? (
            <p
              role="alert"
              className="mt-2.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-rose-300"
            >
              <AlertTriangle size={12} className="mt-px shrink-0" />
              {error}
            </p>
          ) : null}
        </fieldset>
        </form>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   MECHANICS PANEL
   ══════════════════════════════════════════════════════════════════════ */

/** What the picked chain actually does to this product — the founder's
 *  "differences are mechanics and fee structure by chain, which should be
 *  visible in the form once unlocked".
 *
 *  Before a chain is picked it states what it will show rather than going
 *  blank, so the dimmed form still reads as a complete page. */
function MechanicsPanel({
  kind,
  chain,
  launchInfo,
  royaltyBps,
}: {
  kind: CreateKind;
  chain: Chain | null;
  launchInfo: LaunchChainInfo | null;
  royaltyBps: number;
}) {
  if (!chain) {
    return (
      <div className="rounded-xl border border-dashed border-[#2b302b] bg-[#131613] p-3.5">
        <p className="text-[12px] text-[#6f776f]">
          Mechanics and the fee split for the chain you pick appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#232723] bg-[#131613] p-3.5">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="h-2 w-2 shrink-0 rounded-full bg-green-400" />
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8a938a]">
          {CHAIN_LABEL[chain]} · mechanics &amp; fees
        </span>
      </div>

      {kind === "coins" || kind === "presale" ? (
        <CoinMechanics chain={chain} info={launchInfo} />
      ) : null}
      {kind === "nfts" ? (
        <NftMechanics chain={chain} royaltyBps={royaltyBps} />
      ) : null}
      {kind === "hybrids" ? <HybridMechanics chain={chain} info={launchInfo} /> : null}
    </div>
  );
}

/** Coins: the per-chain figures AS THE SERVER REPORTS THEM.
 *
 *  Presented as three legs — creator / liquidity / Sigma — rather than four,
 *  because that is how the house model is written down everywhere else: the
 *  referral is not a fourth recipient, it is a slice carved out of one of the
 *  other legs, and which leg differs by chain. `platformFeeLabelFor` already
 *  encodes that: on Solana the referral is dormant and folds into Sigma
 *  (50 + 10 = 0.60%); on Robinhood it is paid live and does not. */
function CoinMechanics({
  chain,
  info,
}: {
  chain: Chain;
  info: LaunchChainInfo | null;
}) {
  if (chain === "ETHEREUM") return null;
  if (!info) {
    return (
      <p className="text-[12px] text-[#6f776f]">
        Reading {CHAIN_LABEL[chain]}&rsquo;s fee schedule…
      </p>
    );
  }
  const rows: { label: string; value: string; note?: string }[] = [
    {
      label: "You (creator)",
      value: info.fees.creator,
      note:
        chain === "ROBINHOOD"
          ? "paid in ETH, never the token"
          : "paid on every trade",
    },
    { label: "Liquidity providers", value: LP_LABEL },
    { label: "Sigma", value: info.fees.platform },
  ];

  return (
    <>
      <div className="mb-3 flex items-baseline gap-2">
        <span className="text-[20px] font-extrabold tabular-nums text-white">
          {info.fees.total}
        </span>
        <span className="text-[11.5px] text-[#8a938a]">total trade fee</span>
      </div>
      <dl className="grid gap-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-[12px] text-[#c7cec7]">
              {r.label}
              {r.note ? (
                <span className="ml-1.5 text-[11px] text-[#6f776f]">
                  {r.note}
                </span>
              ) : null}
            </dt>
            <dd className="shrink-0 text-[12.5px] font-bold tabular-nums text-white">
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
      {/* The server's own words when a chain cannot be launched on. It is the
          one thing a creator can act on, so it is not hidden on hover. */}
      {!info.available && info.reason ? (
        <p className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-snug text-amber-200/80">
          <AlertTriangle size={12} className="mt-px shrink-0 text-amber-400" />
          {info.reason}
        </p>
      ) : null}
    </>
  );
}

/** NFTs: the marketplace's own rate, and NOT the coin fee stack.
 *
 *  Founder 2026-10-13: "1% trade fee on the NFT marketplace, because creators
 *  can set royalties up to 5%. Don't show the 1.3% coin fee structure here."
 *  A collection does not trade on a bonding curve and has no LP leg, so the
 *  creator/LP/Sigma split is meaningless on this tab — showing it was the
 *  clearest symptom of the NFT tab having been built as a token form.
 *
 *  ⚠️ NEITHER NUMBER IS IN THE CODE YET, and this is the only place on the
 *  page where that is true. `GAP_ROYALTY` records that Collection has NO
 *  royalty column — "the creator's resale royalty is shown on the … needs
 *  Collection.royaltyBps Int plus the recipient" — so a creator cannot set one
 *  at create time today, and nothing stores it. The 1% has no tier behind it
 *  either (D35's close proposes a tier PAIR in fees.ts on the launched-with-us
 *  axis, not a constant in component code). Both are founder decisions stated
 *  ahead of their implementation; the royalty line says so rather than
 *  implying a control exists. */
const NFT_MARKET_FEE_LABEL = "1.00%";
const NFT_ROYALTY_MAX_LABEL = "5%";

function NftMechanics({
  chain,
  royaltyBps,
}: {
  chain: Chain;
  royaltyBps: number;
}) {
  return (
    <>
      <div className="mb-3 flex items-baseline gap-2">
        <span className="text-[20px] font-extrabold tabular-nums text-white">
          {NFT_MARKET_FEE_LABEL}
        </span>
        <span className="text-[11.5px] text-[#8a938a]">
          trade fee on the NFT marketplace
        </span>
      </div>

      <ul className="grid gap-1.5">
        {/* What the creator actually set, not a ceiling they cannot act on. */}
        <Mech
          label="Creator royalty"
          value={
            royaltyBps > 0
              ? `${(royaltyBps / 100).toFixed(2)}%`
              : `None set — up to ${NFT_ROYALTY_MAX_LABEL}`
          }
          muted={royaltyBps === 0}
        />
        <Mech label="Mint currency" value="SOL" />
        <Mech
          label="Compressed mint"
          // Verified against the server, not assumed: POST /api/collections
          // refuses `compressed` on any chain but Solana with
          // COMPRESSION_UNSUPPORTED, and a DB CHECK backs it. Robinhood and
          // Ethereum mint standard NFTs.
          value={chain === "SOLANA" ? "Yes — Bubblegum" : "Standard NFTs on this chain"}
          muted={chain !== "SOLANA"}
        />
        <Mech label="Secondary trading" value="Any aggregator" />
      </ul>

      <p className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-snug text-[#6f776f]">
        <AlertTriangle size={12} className="mt-px shrink-0 text-amber-400/80" />
        <span>
          The royalty isn&rsquo;t settable yet — collections carry no royalty
          field, so nothing stores one at create time.
        </span>
      </p>
    </>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   NFTs — A COLLECTION PRODUCT
   ══════════════════════════════════════════════════════════════════════ */

/** The collection fields, against what the schema ACTUALLY holds.
 *
 *  Deep-dived before building (founder 2026-10-13). What is real:
 *    • `TraitLayer` {name, zIndex, required} and `TraitValue` {name, imageUrl,
 *      weight} — generative layers with per-value weights. The weight is a
 *      RELATIVE selection weight, not a percentage, and the schema says so in
 *      as many words; the generator normalises across whatever the layer
 *      holds. So a percentage is DERIVED for display and never stored.
 *    • `GeneratedItem` {index, traits, rarityScore, rarityRank} — rarity is
 *      computed and ranked once every piece exists.
 *    • `supply` (Int), `mintPriceMicroUsd`, `mintStartsAt`/`mintEndsAt`,
 *      `compressed`.
 *
 *  ⚠️ AND THE ORDER IS NOT NEGOTIABLE. Traits and generation are keyed by
 *  collection id — POST /api/collections/[id]/generate — so they cannot
 *  precede the row. The platform's real sequence is CREATE → upload layers →
 *  generate (assigns traits + rank, renders nothing) → render (a batch job;
 *  `imagesRendered` flips only when every piece has an image). The artwork
 *  step below says that rather than pretending one page does all four.
 *
 *  ⚠️ WHAT HAS NO COLUMN, grouped once instead of six separate badges:
 *  open edition (supply is a required Int), allowlist, presale, Dutch auction
 *  (a collection has ONE mint window), reveal, and the royalty — GAP_ROYALTY
 *  records that Collection has no royalty field at all. They are named rather
 *  than rendered as controls that would silently drop what a creator typed. */
function NftFields({
  supply,
  setSupply,
  price,
  setPrice,
  artwork,
  setArtwork,
  royaltyBps,
  setRoyaltyBps,
}: {
  supply: string;
  setSupply: (v: string) => void;
  price: string;
  setPrice: (v: string) => void;
  artwork: "single" | "generative";
  setArtwork: (v: "single" | "generative") => void;
  royaltyBps: number;
  setRoyaltyBps: (v: number) => void;
}) {
  return (
    <>
      <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2">
        <Field label="Supply" htmlFor="create-supply">
          <input
            id="create-supply"
            value={supply}
            onChange={(e) => setSupply(e.target.value.replace(/[^0-9]/g, ""))}
            inputMode="numeric"
            placeholder="5000"
            className={cn(INPUT, "tabular-nums")}
          />
        </Field>
        {/* SOL, and only SOL. CollectionCurrency also has DIAMONDS and the
            modal this replaces offers it — but diamonds are Sigma's own reward
            unit and are never the price of somebody else's project. */}
        <Field label="Mint price (SOL)" htmlFor="create-price">
          <input
            id="create-price"
            value={price}
            onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))}
            inputMode="decimal"
            placeholder="0.75"
            className={cn(INPUT, "tabular-nums")}
          />
        </Field>
      </div>

      {/* ── Royalty ──────────────────────────────────────────────────
          WHOLE BPS, CAPPED AT 500 (5%). The creator picks their rate here
          rather than reading a static "up to 5%" label they cannot act on
          (founder 2026-10-13).

          ⚠️ 500 IS THE SAME BOUND THE 404 SPEC SETS — `royaltyBps` immutable
          at creation, `0 <= royaltyBps <= 500`. Recorded because Bagwork's
          comparable bound is 300 (MAX_TAX_BPS) and the spec explicitly asks
          that nobody "harmonise" the two.

          ⚠️ NOT PERSISTED YET, and the note sits ON the control rather than
          in a panel because this is the moment the creator decides. GAP_ROYALTY
          prescribes exactly what is missing: "Collection.royaltyBps Int plus
          the recipient". One column and the value this collects becomes real;
          until then the create call does not send it, because the route would
          drop an unknown field silently and that is worse than saying so. */}
      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
          <FieldLabel>Creator royalty</FieldLabel>
          <span className="text-[12.5px] font-bold tabular-nums text-white">
            {(royaltyBps / 100).toFixed(2)}%
            <span className="ml-1.5 text-[11px] font-bold text-[#6f776f]">
              {royaltyBps} bps
            </span>
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={500}
          step={1}
          value={royaltyBps}
          onChange={(e) => setRoyaltyBps(Number(e.target.value))}
          aria-label="Creator royalty, basis points"
          className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
        />
        <p className="mt-1.5 text-[11px] leading-snug text-[#6f776f]">
          Charged on secondary sales, capped at 5%. Set once at creation.
          <span className="text-amber-200/70">
            {" "}
            Collections have no royalty column yet, so this isn&rsquo;t saved
            with the drop — it needs one field before it binds.
          </span>
        </p>
      </div>

      {/* ── Artwork ── */}
      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>Artwork</FieldLabel>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["single", "Single files"],
              ["generative", "Generative layers"],
            ] as const
          ).map(([k, label]) => {
            const on = artwork === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setArtwork(k)}
                aria-pressed={on}
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-[12.5px] font-bold transition-colors",
                  on
                    ? "border-[#2b302b] bg-[#1e221e] text-white"
                    : "border-[#232723] bg-[#151815] text-[#8a938a] hover:text-white"
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full",
                    on ? "bg-white" : "border border-[#4e554e]"
                  )}
                />
                {label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11.5px] leading-snug text-[#6f776f]">
          {artwork === "generative"
            ? "Upload one layer per trait type — background, body, accessory — with a weight on each value. Heavier values appear more often, and the rarity percentage is worked out across the layer, so you can add a value later without restating the rest."
            : "Upload one image per item."}
        </p>
        <p className="mt-2 border-t border-[#232723] pt-2 text-[11px] leading-snug text-[#6f776f]">
          Layers and traits are set on the collection once it exists — create
          it here, upload the layers, then generate. Generating assigns traits
          and ranks rarity instantly; compositing the images is a separate
          batch job, so the art appears after it finishes.
        </p>
      </div>
    </>
  );
}

/** HOW A GRIND IS SCORED — one explainer, both grinds.
 *
 *  The leaderboard is a TIERED ENGAGEMENT system, weighted to resist gaming
 *  (founder 2026-10-13). The exact point values are TBD; THE ORDERING IS NOT,
 *  and it is the ordering that encodes the anti-gaming intent:
 *
 *    1. The post itself — the most points.
 *    2. Comments — the strongest signal of real engagement.
 *    3. Views.
 *    4. Likes — least, because they are the easiest to farm.
 *
 *  ⚠️ DO NOT REORDER THESE TO MATCH WHATEVER THE API RETURNS MOST CHEAPLY.
 *  The sequence is the product decision; the numbers attached to it are not
 *  decided yet.
 *
 *  ⚠️ MULTI-HASHTAG POSTS SPLIT EVENLY, and that rule is the other half of the
 *  defence: two hashtags halve the points, three divide them in thirds. Without
 *  it the optimal strategy is one post tagging every live project, farming all
 *  of them at once — which would make every leaderboard the same leaderboard.
 *
 *  The pull runs every 24 hours. Twelve is available if fresher data is ever
 *  wanted; 24 is the default and one call a day is the budget.
 *
 *  ⚠️ BEFORE YOU PUT NUMBERS ON THIS ORDERING, READ §2 OF
 *  X_AUTHORIZATION_SPEC.md. Applied as raw per-unit weights the ordering
 *  INVERTS ITSELF: impressions outrun replies by two to three orders of
 *  magnitude, so any weights honouring "views above likes" make the score
 *  ~99% views and reduce comments — the signal this ordering exists to
 *  privilege — to a rounding error. The ordering here is still correct and
 *  still PER UNIT; it is the magnitudes that need handling.
 *
 *  FIX LOCKED 2026-10-14: log-compress the volume tiers, f(x) = log₁₀(1+x),
 *  applied to replies, views AND likes; the post base stays a fixed linear
 *  award. Provisional weights 50 / 30 / 5 / 1 — see §2.1 and §2.2, which
 *  carry the worked arithmetic. They live server-side as config, never as
 *  constants here: this list stays labels and ordering only.
 *
 *  The full pipeline behind this card — X OAuth as a LINK not a sign-in,
 *  per-hashtag polling, the retroactive backfill, the read budget — is
 *  specced end to end in X_AUTHORIZATION_SPEC.md (2026-10-14). Still
 *  unbuilt; the spec carries six open decisions, three of which gate it. */
const SCORE_TIERS: { label: string; note: string }[] = [
  { label: "The post", note: "most points" },
  { label: "Comments", note: "the strongest signal of real engagement" },
  { label: "Views", note: "" },
  { label: "Likes", note: "least — the easiest to farm" },
];

function GrindScoring({ hashtag }: { hashtag: string }) {
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel>How the grind is scored</FieldLabel>
        <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
          Coming
        </span>
      </div>
      <ol className="grid gap-1.5">
        {SCORE_TIERS.map((t, i) => (
          <li key={t.label} className="flex items-baseline gap-2">
            <span className="w-4 shrink-0 text-[11.5px] tabular-nums text-[#6f776f]">
              {i + 1}
            </span>
            <span className="text-[12px] text-[#c7cec7]">
              {t.label}
              {t.note ? (
                <span className="ml-1.5 text-[11px] text-[#6f776f]">
                  {t.note}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-2 border-t border-[#232723] pt-2 text-[11px] leading-snug text-[#6f776f]">
        A post tagging more than one project splits its points evenly — two
        hashtags halve them, three divide them in thirds — so tagging everything
        at once earns no more than tagging one thing well. Ranked on{" "}
        <span className="font-bold text-[#c7cec7]">
          {hashtag ? `#${hashtag}` : "your hashtag"}
        </span>
        , refreshed every 24 hours.
      </p>
    </div>
  );
}

/** PRE-SALE FIELDS — the CURRENT mechanic, not the legacy one.
 *
 *  ⚠️ THERE ARE TWO PRESALE KINDS IN THE PROGRAM AND ONLY ONE IS CURRENT.
 *  `state.rs` carries `PresaleFixed` and `PresaleWhitelist`, and the launchpad
 *  spec describes both — but PRESALE_WHITELIST is "the *same bonding curve* as
 *  FAIR_LAUNCH" with buys gated by a merkle root, and the founder retired that
 *  shape on 2026-10-13: pre-sales do not run a curve any more. TREAT ANYTHING
 *  BONDING-CURVE AS LEGACY. The Terminal composer's "Whitelist-Only Bonding
 *  Curve" toggle is exactly that, which is why it is not reproduced here.
 *
 *  WHAT A PRE-SALE IS NOW — PRESALE_FIXED, read from the spec:
 *    • A FLAT 1,000 SOL RAISE. `PRESALE_FIXED_TARGET_LAMPORTS` is compiled at
 *      1_000 * 1e9; the creator does not choose it.
 *    • NO TRADING DURING THE RAISE. Contributors deposit up to the cap, and
 *      the program refuses sells outright ("Selling is disabled for fixed-raise
 *      presales").
 *    • TOKENS PRO-RATA AT GRADUATION, claimed by contributors afterwards
 *      (`claim_presale`).
 *    • IT GRADUATES AT THE CAP (or the deadline) AND LAUNCHES STRAIGHT INTO A
 *      POOL: the SOL raised, minus the graduation fee, plus the LP-reserved
 *      tokens, seed a SIGMA DEX pool — not Raydium — with the LP burned or
 *      locked. That is the founder's "take a portion of the raise, pair it
 *      with our liquidity pools, and launch instantly".
 *
 *  ⚠️ BIG RED IS NOT AVAILABLE HERE, and that is the program's rule rather
 *  than a UI choice: `LaunchpadError` carries "Big Red is not available for
 *  fixed-raise presales". The contract step above reflects it.
 *
 *  ⚠️ THE SPEC'S OWN STANDING DEPENDENCY: graduation CPIs into a Sigma DEX
 *  program that the spec says is not in the repo. Nothing here claims the pool
 *  opens today. */
function PresaleFields({
  deadlineDays,
  setDeadlineDays,
  ack,
  setAck,
}: {
  deadlineDays: number;
  setDeadlineDays: (v: number) => void;
  ack: boolean;
  setAck: (v: boolean) => void;
}) {
  return (
    <>
      <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
          <FieldLabel>Raise</FieldLabel>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[17px] font-extrabold tabular-nums text-white">
              1,000 SOL
            </span>
            <span className="text-[11.5px] text-[#6f776f]">
              fixed cap — not a choice
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
          <FieldLabel>Creation fee</FieldLabel>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[17px] font-extrabold tabular-nums text-white">
              3 SOL
            </span>
            <span className="text-[11.5px] text-[#6f776f]">non-refundable</span>
          </div>
        </div>
      </div>

      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
          <FieldLabel>Deadline</FieldLabel>
          <span className="text-[12.5px] font-bold tabular-nums text-white">
            {deadlineDays}d
          </span>
        </div>
        <input
          type="range"
          min={1}
          max={30}
          step={1}
          value={deadlineDays}
          onChange={(e) => setDeadlineDays(Number(e.target.value))}
          aria-label="Days until the raise closes"
          className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
        />
        <p className="mt-1.5 text-[11px] leading-snug text-[#6f776f]">
          Closes when the cap is hit or after {deadlineDays} day
          {deadlineDays === 1 ? "" : "s"}, whichever comes first.
        </p>
      </div>

      {/* What actually happens at the end, in order — a contributor's money is
          in this for days, so the mechanic is not a footnote. */}
      <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>What happens at the cap</FieldLabel>
        <ol className="grid gap-1.5">
          {[
            "The raise closes — no trading happened during it.",
            "Contributors are allocated tokens pro-rata, and claim them.",
            "The SOL raised, less the graduation fee, pairs with the reserved tokens.",
            "That seeds a Sigma DEX pool and the token is live.",
          ].map((line, i) => (
            <li key={line} className="flex items-baseline gap-2">
              <span className="w-4 shrink-0 text-[11.5px] tabular-nums text-[#6f776f]">
                {i + 1}
              </span>
              <span className="text-[12px] leading-snug text-[#c7cec7]">
                {line}
              </span>
            </li>
          ))}
        </ol>
      </div>

      {/* The existing composer puts this ack next to submit, and so does this —
          a non-refundable fee is not a thing to discover afterwards. */}
      <label className="mt-3.5 flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] p-2.5">
        <input
          type="checkbox"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-green-400"
        />
        <span className="text-[11.5px] leading-snug text-amber-200/90">
          I understand the 3 SOL creation fee is non-refundable, whether or not
          the raise reaches its 1,000 SOL cap.
        </span>
      </label>
    </>
  );
}

/** THE GRIND WHITELIST — HYBRID BY DESIGN (founder 2026-10-13).
 *
 *  The creator sets ONE number at creation: the total spot count. The list is
 *  then filled from two directions:
 *    • CURATED — handles the creator adds by hand. These are absolute: a
 *      manual pick overrides the leaderboard entirely, so a creator can favour
 *      anyone they want regardless of how little they grinded.
 *    • GRIND — whatever spots remain, filled top-down from the X leaderboard.
 *  Any mix is legal, including the ends: all curated, all grind, or half each.
 *  Twenty thousand people grind, a thousand spots exist, the top thousand get
 *  in.
 *
 *  ⚠️ THE LEADERBOARD IS THE SAME ONE THE TOKEN SIDE USES, ranked off the same
 *  hashtag by the same 24-hour X pull. That is the point of moving from
 *  tickers to hashtags: one mechanism, one tag format, and the NFT side needs
 *  no special case for having no ticker.
 *
 *  ⚠️ NOTHING BEHIND THIS EXISTS YET. No whitelist model, no spot allocation,
 *  no leaderboard, and no X pull — see the X-qualification note on the
 *  marketing card for the verified state of that pipeline. These inputs are
 *  the creation-time shape so the next pass has a target; they are not
 *  submitted anywhere. */
function WhitelistFields({
  spots,
  setSpots,
  curated,
  setCurated,
  hashtag,
}: {
  spots: string;
  setSpots: (v: string) => void;
  curated: string[];
  setCurated: (v: string[]) => void;
  hashtag: string;
}) {
  const [draft, setDraft] = useState("");
  const total = Number(spots || 0);
  const grindSpots = Math.max(0, total - curated.length);

  function addHandle() {
    const h = draft.trim().replace(/^@+/, "").toLowerCase();
    if (!h || curated.includes(h)) return;
    setCurated([...curated, h]);
    setDraft("");
  }

  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel>Grind whitelist</FieldLabel>
        <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
          Coming
        </span>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Total spots" htmlFor="create-wl-spots">
          <input
            id="create-wl-spots"
            value={spots}
            onChange={(e) => setSpots(e.target.value.replace(/[^0-9]/g, ""))}
            inputMode="numeric"
            placeholder="1000"
            className={cn(INPUT, "tabular-nums")}
          />
        </Field>
        <Field label="Add a curated handle" htmlFor="create-wl-add">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13.5px] text-[#5c635c]">
                @
              </span>
              <input
                id="create-wl-add"
                value={draft}
                onChange={(e) =>
                  setDraft(e.target.value.replace(/^@+/, "").replace(/[^a-zA-Z0-9_]/g, ""))
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addHandle();
                  }
                }}
                placeholder="handle"
                className={cn(INPUT, "pl-7")}
              />
            </div>
            <button
              type="button"
              onClick={addHandle}
              className="shrink-0 rounded-xl border border-[#2b302b] bg-[#1e221e] px-3 text-[12.5px] font-bold text-white hover:border-[#3a413a]"
            >
              Add
            </button>
          </div>
        </Field>
      </div>

      {curated.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {curated.map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setCurated(curated.filter((x) => x !== h))}
              aria-label={`Remove @${h}`}
              className="inline-flex items-center gap-1 rounded-full border border-[#2b302b] bg-[#1e221e] px-2 py-0.5 text-[11.5px] font-semibold text-[#c7cec7] hover:text-white"
            >
              @{h}
              <span aria-hidden className="text-[#6f776f]">
                ×
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {/* The split, worked out rather than described — a creator setting a
          thousand spots and adding twelve friends should see 988, not have to
          subtract. */}
      {total > 0 ? (
        <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2 border-t border-[#232723] pt-2.5">
          <span className="text-[12px] text-[#c7cec7]">
            {curated.length} curated · {grindSpots} from the leaderboard
          </span>
          <span className="text-[12px] font-bold tabular-nums text-white">
            {total} spots
          </span>
        </div>
      ) : null}

      <p className="mt-2 text-[11px] leading-snug text-[#6f776f]">
        Handles you add are in regardless of how they rank — manual picks
        override the leaderboard. Whatever is left fills top-down from everyone
        who tagged{" "}
        <span className="font-bold text-[#c7cec7]">
          {hashtag ? `#${hashtag}` : "your hashtag"}
        </span>{" "}
        on X. Any mix works, including all of one and none of the other.
      </p>
    </div>
  );
}

/** The honest list, in one place. */
function NftNotYet() {
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel>Not configurable yet</FieldLabel>
        <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
          Coming
        </span>
      </div>
      <p className="-mt-0.5 text-[11.5px] leading-snug text-[#6f776f]">
        A collection has one mint window and a fixed supply today, so open
        editions, allowlists, presales and Dutch auctions aren&rsquo;t settable
        — nor is a hidden-art reveal.
      </p>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   ACCOUNT SETUP — EVERY FLOW
   ══════════════════════════════════════════════════════════════════════ */

/** The creator is setting up their Sigma page alongside the launch (founder
 *  2026-10-13), so every tab asks for the same four things.
 *
 *  TWO GRAPHIC SLOTS, and the first one does double duty: the main graphic is
 *  also the account's profile picture. The banner is SEPARATE and required —
 *  a page with no banner is not a page, which is the same reason the
 *  collection composer makes both mandatory.
 *
 *  ⚠️ THE HANDLE CHECK IS THE REAL ONE. GET /api/users/check-handle is the
 *  endpoint signup uses, and it is public and rate-limited by design. It
 *  returns `{available}` plus a machine-readable `code` (FORMAT / RESERVED /
 *  BLACKLISTED / TAKEN) and a `reason` its own docblock certifies as safe to
 *  render raw — the private admin note is deliberately never echoed. Render
 *  `reason`, never invent copy for a code, and never text-match the prose:
 *  that route's header records a bug where classifying by regex over the
 *  validator's wording leaked a founder's private note to anonymous visitors. */
function AccountSetup({
  artUrl,
  setArtUrl,
  bannerUrl,
  setBannerUrl,
  handle,
  setHandle,
  bio,
  setBio,
  socials,
  setSocials,
  handleState,
}: {
  artUrl: string | null;
  setArtUrl: (v: string | null) => void;
  bannerUrl: string | null;
  setBannerUrl: (v: string | null) => void;
  handle: string;
  setHandle: (v: string) => void;
  bio: string;
  setBio: (v: string) => void;
  socials: Socials;
  setSocials: (v: Socials) => void;
  handleState: HandleState;
}) {
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="mb-2.5">
        <FieldLabel>Your Sigma page</FieldLabel>
        <p className="-mt-0.5 text-[11.5px] text-[#6f776f]">
          Set up alongside the launch. The main graphic is also your profile
          picture.
        </p>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        <div>
          <FieldLabel>Main graphic</FieldLabel>
          <ImageDropzone
            value={artUrl}
            onChange={setArtUrl}
            label="Add the main graphic"
          />
        </div>
        <div>
          <FieldLabel>Banner</FieldLabel>
          <ImageDropzone
            value={bannerUrl}
            onChange={setBannerUrl}
            label="Add a banner"
          />
        </div>
      </div>

      <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2">
        <Field label="@handle" htmlFor="create-handle">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13.5px] text-[#5c635c]">
              @
            </span>
            <input
              id="create-handle"
              value={handle}
              // The route's own format gate: 3–20 of [a-z0-9_]. Mirrored here
              // so a capital or a space never becomes a request that comes
              // back FORMAT — the check is for the things only the server can
              // know (reserved, blacklisted, taken).
              onChange={(e) =>
                setHandle(
                  e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20)
                )
              }
              placeholder="yourhandle"
              className={cn(INPUT, "pl-7")}
              aria-describedby="create-handle-state"
            />
          </div>
          <p
            id="create-handle-state"
            className={cn(
              "mt-1 text-[11px] leading-snug",
              handleState.kind === "ok"
                ? "text-green-400"
                : handleState.kind === "bad"
                  ? "text-rose-300"
                  : "text-[#6f776f]"
            )}
          >
            {handleState.message}
          </p>
        </Field>

        <Field label="Bio" htmlFor="create-bio">
          <textarea
            id="create-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={280}
            rows={3}
            placeholder="Who you are, in a line or two."
            className={cn(INPUT, "resize-y leading-snug")}
          />
        </Field>
      </div>

      {/* ── Socials ──────────────────────────────────────────────────
          ⚠️ NO TELEGRAM, AND ITS ABSENCE IS THE DECISION. `TokenLaunch` HAS
          a `telegramUrl` column and the Terminal composer offers the field
          (placeholder "t.me/yourproject"), so this reads as an omission unless
          it is written down: Sigma runs its own backend chats, so pointing
          creators at Telegram sends their community off the platform
          (founder 2026-10-13). Do not "restore" it from the other composer.

          X maps to `twitterUrl` and the site to `websiteUrl` — both real
          columns on TokenLaunch. TikTok has NO column anywhere in the schema,
          so it is collected but has nowhere to land yet; the socials row only
          holds three links and the third is Telegram's. */}
      <div className="mt-3.5 border-t border-[#232723] pt-3">
        <FieldLabel>Socials</FieldLabel>
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field label="X" htmlFor="create-x">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13.5px] text-[#5c635c]">
                @
              </span>
              <input
                id="create-x"
                value={socials.x}
                onChange={(e) =>
                  setSocials({ ...socials, x: e.target.value.replace(/^@+/, "") })
                }
                placeholder="yourproject"
                className={cn(INPUT, "pl-7")}
              />
            </div>
          </Field>
          <Field label="Website" htmlFor="create-site">
            <input
              id="create-site"
              value={socials.website}
              onChange={(e) =>
                setSocials({ ...socials, website: e.target.value })
              }
              placeholder="yourproject.fun"
              className={INPUT}
            />
          </Field>
          <Field label="TikTok" htmlFor="create-tiktok">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13.5px] text-[#5c635c]">
                @
              </span>
              <input
                id="create-tiktok"
                value={socials.tiktok}
                onChange={(e) =>
                  setSocials({
                    ...socials,
                    tiktok: e.target.value.replace(/^@+/, ""),
                  })
                }
                placeholder="yourproject"
                className={cn(INPUT, "pl-7")}
              />
            </div>
          </Field>
        </div>
      </div>
    </div>
  );
}

type Socials = { x: string; website: string; tiktok: string };

type HandleState = {
  kind: "idle" | "checking" | "ok" | "bad";
  message: string;
};

/* ══════════════════════════════════════════════════════════════════════
   LAUNCH TIMER — EVERY FLOW
   ══════════════════════════════════════════════════════════════════════ */

/** Hours until trading opens.
 *
 *  ON-CHAIN, not a surface gate (corrected 2026-11-06 — this used to say
 *  "app-layer policy, the program has no time logic", which stopped being true
 *  when the open gate landed): the create carries delay_seconds and the program enforces it — every buy, sell, buy_v2 and sell_v2 refuses with TradingNotOpen before Market.trading_starts_at (programs/sigma-launchpad/src/lib.rs).
 *
 *  1–24 hours, default 24 (founder 2026-10-13: "every launch gets a timer
 *  regardless of whether the marketing mechanic is on"). That differs from the
 *  Terminal composer, whose field is a <select> defaulting to 0 — i.e. trading
 *  opens immediately. A minimum of one hour means "no timer" is no longer
 *  expressible here, which is the point of "every launch gets one". */
function LaunchTimer({
  hours,
  setHours,
}: {
  hours: number;
  setHours: (v: number) => void;
}) {
  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <FieldLabel>Launch timer</FieldLabel>
        <span className="text-[12.5px] font-bold tabular-nums text-white">
          {hours}h
        </span>
      </div>
      <input
        type="range"
        min={1}
        max={24}
        step={1}
        value={hours}
        onChange={(e) => setHours(Number(e.target.value))}
        aria-label="Hours until trading opens"
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
      />
      <p className="mt-1.5 text-[11px] leading-snug text-[#6f776f]">
        Trading opens {hours} hour{hours === 1 ? "" : "s"} after launch.
      </p>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   THE CONTRACT STEP — COINS
   ══════════════════════════════════════════════════════════════════════ */

/** The three launch contracts, on BOTH chains (founder 2026-10-13).
 *
 *  ⚠️ WHAT IS ACTUALLY IN THIS TREE, because the three are not at the same
 *  stage and the console must not imply they are:
 *    • Big Red   — BUILT. `configure_big_red(buyback_bps, target_sol)` in
 *                  programs/sigma-launchpad/src/lib.rs, buyback_bps <= 10_000.
 *    • Gold      — IN FLIGHT on feat/marketing-allocation and NOT on this
 *                  branch. The three-slider split is the fee-split pivot of
 *                  2026-10-11; `create_launch_gold` is retired there in favour
 *                  of a split path still being built.
 *    • Bagwork   — the CONTRACT (not the bounty board) is specced on
 *                  claude/bagwork-spec and is not in programs/ here.
 *  Nothing below claims otherwise; each card states its own mechanic and the
 *  ones that cannot be configured yet say so. */
type ContractId = "gold" | "bigred" | "bagwork";

const CONTRACTS: {
  id: ContractId;
  name: string;
  line: string;
  built: boolean;
}[] = [
  {
    id: "gold",
    name: "Gold Standard",
    line: "Holder rewards — split your fee leg across dev, team and holders.",
    built: false,
  },
  {
    id: "bigred",
    name: "Big Red",
    line: "A buyback that fires at a target, funded from your fee stream.",
    built: true,
  },
  {
    id: "bagwork",
    name: "Bagwork",
    line: "A reflection tax on every movement, plus a throttle on the way out.",
    built: false,
  },
];

/** The creator's leg, in bps, for the chain in play — what the Gold sliders
 *  must sum to. 50 on Solana, 70 on EVM (the fee-split pivot's F3: "three
 *  sliders, whole bps only; the sum must equal the leg"). */
function creatorLegBps(chain: Chain): number {
  return chain === "ROBINHOOD" ? 70 : 50;
}

/** ⚠️ 10 BPS PER STEP, BECAUSE THE CONTRACT ONLY ACCEPTS WHOLE 10-BPS STEPS.
 *  Five steps on Solana (50 bps), seven on Robinhood (70).
 *
 *  This is a CHAIN constraint, not a UI preference, and that is the reason it
 *  is encoded as the control's `step` rather than validated after the fact: a
 *  slider that could land on 12 bps would be offering a split the chain would
 *  refuse. Confirmed by the founder 2026-10-13 — "the slider matches what the
 *  chain enforces".
 *
 *  The fee-split pivot's F3 says "whole bps", which is the looser statement of
 *  the same rule; where the two differ the contract's grid is the binding one.
 *  Any mix is valid so long as every step is a whole 10 bps AND the three sum
 *  to the full leg — e.g. on EVM holders 0.2 / dev 0.3 / team 0.2 = 0.7. */
const SPLIT_STEP_BPS = 10;

/** Contracts a given launch shape can actually carry.
 *
 *  ⚠️ BIG RED IS REFUSED ON A FIXED-RAISE PRE-SALE BY THE PROGRAM, not by this
 *  UI: `LaunchpadError` carries "Big Red is not available for fixed-raise
 *  presales". Offering it here would hand the creator a choice the chain
 *  rejects at submit. */
function contractsFor(kind: CreateKind) {
  return kind === "presale"
    ? CONTRACTS.filter((c) => c.id !== "bigred")
    : CONTRACTS;
}

function ContractStep({
  kind,
  chain,
  picked,
  setPicked,
  split,
  setSplit,
}: {
  kind: CreateKind;
  chain: Chain;
  picked: ContractId | null;
  setPicked: (v: ContractId) => void;
  split: { dev: number; team: number; holders: number };
  setSplit: (v: { dev: number; team: number; holders: number }) => void;
}) {
  const leg = creatorLegBps(chain);
  const steps = leg / SPLIT_STEP_BPS;
  const used = (split.dev + split.team + split.holders) / SPLIT_STEP_BPS;
  const balanced = used === steps;

  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <FieldLabel>Contract</FieldLabel>
      <div className="grid gap-2 sm:grid-cols-3">
        {contractsFor(kind).map((c) => {
          const on = picked === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setPicked(c.id)}
              aria-pressed={on}
              className={cn(
                // ⚠️ flex flex-col IS LOAD-BEARING, NOT TIDINESS. A <button>
                // CENTRES its content vertically by default. The grid stretches
                // all three cards to the tallest, and Big Red is the only one
                // without a "Coming" badge — so its shorter content block was
                // centred in a full-height card and its title sat 12px below
                // the other two (measured: 23px from the card top against
                // 11px). flex-col makes the content stack from the top, so the
                // titles share an eye line whatever each card happens to hold.
                "flex flex-col rounded-xl border p-2.5 text-left transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                on
                  ? "border-[#2b302b] bg-[#1e221e]"
                  : "border-[#232723] bg-[#151815] hover:border-[#2b302b]"
              )}
            >
              <div className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full",
                    on ? "bg-white" : "border border-[#4e554e]"
                  )}
                />
                <span className="text-[13px] font-bold text-white">
                  {c.name}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-[#8a938a]">
                {c.line}
              </p>
              {!c.built ? (
                <span className="mt-1.5 self-start rounded-full border border-amber-400/40 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-amber-300">
                  Coming
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* ── Gold's three sliders ── */}
      {picked === "gold" ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
              Your fee leg · {(leg / 100).toFixed(2)}%
            </span>
            <span
              className={cn(
                "text-[11.5px] font-bold tabular-nums",
                balanced ? "text-green-400" : "text-amber-300"
              )}
            >
              {used}/{steps} allocated
            </span>
          </div>
          {(
            [
              ["dev", "Dev wallet"],
              ["team", "Team wallet"],
              ["holders", "Holders"],
            ] as const
          ).map(([k, label]) => (
            <div key={k} className="mb-2 last:mb-0">
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="text-[12px] text-[#c7cec7]">{label}</span>
                <span className="text-[12px] font-bold tabular-nums text-white">
                  {(split[k] / 100).toFixed(2)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={leg}
                // The grid IS the control: a range that can only land on
                // multiples of 10 bps cannot express 1.2 steps.
                step={SPLIT_STEP_BPS}
                value={split[k]}
                onChange={(e) =>
                  setSplit({ ...split, [k]: Number(e.target.value) })
                }
                className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
              />
            </div>
          ))}
          <p className="mt-1.5 text-[11px] leading-snug text-[#6f776f]">
            The three must add up to your whole leg — {steps} steps of 0.10%.
            Locked at creation; there is no setter afterwards.
          </p>
        </div>
      ) : null}

      {/* ── Big Red / Bagwork: their real mechanics, not a generic blurb ── */}
      {picked === "bigred" ? (
        <p className="mt-3 text-[11.5px] leading-snug text-[#6f776f]">
          Big Red routes your fee stream into a buyback that fires at a target
          you set. On chain it is a buyback share plus that target; it must work
          on every pool, including stock-paired ones.
        </p>
      ) : null}
      {picked === "bagwork" ? (
        <p className="mt-3 text-[11.5px] leading-snug text-[#6f776f]">
          Bagwork taxes every movement and throttles every movement out — the
          rules follow the wallet rather than the pool, so they bind on the
          curve and the AMM alike. Set the tax to zero and reflections stop; the
          throttle stays on.
        </p>
      ) : null}
    </div>
  );
}

/** THE 404's SUPPLY IS NOT A FIELD, AND THAT IS THE WHOLE POINT.
 *
 *  `programs/sigma-launchpad/src/constants.rs:13` —
 *  `pub const TOTAL_SUPPLY: u64 = 1_000_000_000 * 1_000_000` — one billion,
 *  compiled in. The creator never chooses it, so the console must not render
 *  an input that implies they do (founder 2026-10-13).
 *
 *  The ONE exception is the marketing allocation, and it is an exception to
 *  "where the tokens come from" rather than to the fixed supply: the launchpad
 *  mints the billion PLUS the allocation into a vault. The pivot doc is
 *  explicit — it "is EXTRA supply on top of the curve's 1e9, never a fraction
 *  of it" — which is why opting in does not reduce anybody's share of the
 *  billion. */
const FIXED_404_SUPPLY = "1,000,000,000";

function HybridFields() {
  return (
    <div className="mt-3.5 grid gap-3.5">
      <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>Supply</FieldLabel>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[17px] font-extrabold tabular-nums text-white">
            {FIXED_404_SUPPLY}
          </span>
          <span className="text-[11.5px] text-[#6f776f]">
            fixed by the contract — not a choice
          </span>
        </div>
      </div>

      {/* ── Contract ──
          One option today, and it is shown as a selection rather than as
          prose because the founder's framing is a contract CHOICE — the list
          grows, the shape should not have to change when it does. */}
      <div className="rounded-xl border border-[#232723] bg-[#131613] p-3">
        <FieldLabel>Contract</FieldLabel>
        <div className="inline-flex items-center gap-2 rounded-xl border border-[#2b302b] bg-[#1e221e] px-3 py-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-white" />
          <span className="text-[13px] font-bold text-white">
            404 · blind auction
          </span>
        </div>
        {/* The account step, stated because it is a real precondition rather
            than an implementation detail: the 404 keeps a per-PROJECT account
            — Config PDA ["s404", mint], holding the mint, the swap authority
            that may credit it, and the vault ATA, three addresses fixed at
            creation. Nothing can be swapped or metered until it exists. */}
        <p className="mt-2 text-[11.5px] leading-snug text-[#6f776f]">
          A 404 opens a project account when it launches — it holds the mint,
          the vault and the one authority allowed to credit it. Nothing can
          trade through the contract until that account exists, so it is part
          of the launch rather than something set up afterwards.
        </p>
      </div>

    </div>
  );
}

/** Pre-launch marketing (the founder's 2026-10-17 retitle of the marketing
 *  allocation; docs/pre-launch-marketing-2026-10-17.md §3.8) — a BOLT-ON, not
 *  a contract (founder 2026-10-13:
 *  "it attaches to any contract, coins or hybrid, never NFTs").
 *
 *  Mounted identically by the Coins tab and the Hybrid tab — one component,
 *  one copy — and by NEITHER the NFTs tab, because a collection has no token
 *  supply to allocate from. The pivot doc says the same thing about venues:
 *  "curve + DEX + 404 (NFTs out)".
 *
 *  Every number below is the pivot doc's, not invented:
 *    • 1–20% of supply, whole percents, TEN MILLION TOKENS PER PERCENT on a
 *      billion — and it is "EXTRA supply on top of the curve's 1e9, never a
 *      fraction of it", so opting in dilutes nobody's share of the billion.
 *    • The wallet threshold SCALES — five wallets per percent. 3% needs 15,
 *      10% needs 50, 20% needs 100.
 *    • The window is 24 h to 21 days, chosen at creation, default 7 days.
 *    • Miss it and the allocation BURNS. No refund, no extension — stated
 *      because it is the one irreversible consequence on this page.
 *    • Paper-hands tax: selling more than 20% of the allocation in any 24-hour
 *      window triggers 33% on the EXCESS, paid back to the creator through the
 *      launch-time split.
 *
 *  ⚠️ STILL BEING BUILT. The marketing program is not on this branch and
 *  `create_launch_marketing` is retired in favour of the split path in flight,
 *  so the card carries a Coming marker. The controls are live so the shape can
 *  be reviewed; nothing here is submitted, because the coin path has no server
 *  route at all (see submitState). */
const MARKETING_TOGGLE_COPY =
  "Add a marketing allocation. A token vault unlocks as you hit your wallet threshold — if you don't reach it in your chosen window, the allocation burns automatically.";

/** Ten million tokens per percent on a billion supply. */
const TOKENS_PER_PERCENT = 10_000_000;
/** Five wallets per percent — the threshold scales with the allocation. */
const WALLETS_PER_PERCENT = 5;

/** Window presets, 24 h to 21 days. A slider over days would make "24 hours"
 *  unreachable, so the control steps through the real choices instead. */
const MARKETING_WINDOWS: { label: string; hours: number }[] = [
  { label: "24h", hours: 24 },
  { label: "3d", hours: 72 },
  { label: "7d", hours: 168 },
  { label: "14d", hours: 336 },
  { label: "21d", hours: 504 },
];

function MarketingBoltOn({
  on,
  setOn,
  pct,
  setPct,
  windowIdx,
  setWindowIdx,
  ticker,
}: {
  on: boolean;
  setOn: (v: boolean) => void;
  pct: number;
  setPct: (v: number) => void;
  windowIdx: number;
  setWindowIdx: (v: number) => void;
  /** The launch's grind HASHTAG — what holders must tag on X for their posts
   *  to count. Not the ticker: tickers collide on X and pull up charts. Shown
   *  so the creator can see it is the same string they picked above. */
  ticker: string;
}) {
  const tokens = pct * TOKENS_PER_PERCENT;
  const wallets = pct * WALLETS_PER_PERCENT;
  const win = MARKETING_WINDOWS[windowIdx] ?? MARKETING_WINDOWS[2];

  return (
    <div className="mt-3.5 rounded-xl border border-[#232723] bg-[#131613] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel>Pre-launch marketing</FieldLabel>
        <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
          Coming
        </span>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => setOn(!on)}
        className="mt-1 inline-flex items-center gap-2.5"
      >
        <span
          className={cn(
            "relative h-5 w-9 shrink-0 rounded-full transition-colors",
            on ? "bg-green-500" : "bg-[#2b302b]"
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
              on ? "translate-x-[18px]" : "translate-x-0.5"
            )}
          />
        </span>
        <span className="text-[12.5px] font-semibold text-[#c7cec7]">
          Airdrop allocation
        </span>
      </button>

      <p className="mt-2 text-[11.5px] leading-snug text-[#6f776f]">
        {MARKETING_TOGGLE_COPY}
      </p>

      {on ? (
        <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          {/* ── Allocation ── */}
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[12px] text-[#c7cec7]">Allocation</span>
            <span className="text-[12.5px] font-bold tabular-nums text-white">
              {pct}% · {tokens.toLocaleString("en-US")} tokens
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={20}
            step={1}
            value={pct}
            onChange={(e) => setPct(Number(e.target.value))}
            aria-label="Airdrop allocation, percent of supply"
            className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
          />
          <p className="mt-1 text-[11px] text-[#6f776f]">
            Extra supply minted on top of the billion — ten million per percent.
          </p>

          {/* ── Threshold, derived not chosen ── */}
          <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-[#232723] pt-2.5">
            <span className="text-[12px] text-[#c7cec7]">
              Wallet threshold
              <span className="ml-1.5 text-[11px] text-[#6f776f]">
                five per percent
              </span>
            </span>
            <span className="text-[12.5px] font-bold tabular-nums text-white">
              {wallets} wallets
            </span>
          </div>

          {/* ── Window ── */}
          <div className="mt-3 border-t border-[#232723] pt-2.5">
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[12px] text-[#c7cec7]">Window</span>
              <span className="text-[12.5px] font-bold tabular-nums text-white">
                {win.label}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={MARKETING_WINDOWS.length - 1}
              step={1}
              value={windowIdx}
              onChange={(e) => setWindowIdx(Number(e.target.value))}
              aria-label="Airdrop window"
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2b302b] accent-green-400"
            />
          </div>

          {/* ── The two disclosures that must not be softened ── */}
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] p-2.5">
            <AlertTriangle size={13} className="mt-px shrink-0 text-amber-400" />
            <p className="text-[11.5px] leading-snug text-amber-200/90">
              Reach {wallets} wallets within {win.label} or the whole{" "}
              {tokens.toLocaleString("en-US")} burns — automatically, with no
              refund and no extension.
            </p>
          </div>

          {/* ── HOW ANYONE QUALIFIES, AND IT IS X ONLY ──────────────────
              The grind happens on X and on Sigma, but the DATA comes from one
              place: X. A holder qualifies only if they have authorised Sigma
              to read their X activity from the button on their profile page,
              and only posts tagging THIS launch's ticker count. The API is
              polled every 24 hours, distilled, and that is what the
              leaderboard — and therefore each wallet's share — is built from.

              ⚠️ NONE OF THAT PIPELINE EXISTS IN THIS TREE YET. There is no X
              OAuth anywhere (Privy is configured `loginMethods: ["email"]`),
              no authorisation button on the profile page, no poller and no
              leaderboard. It is described here because a creator choosing an
              allocation needs to know what their holders will have to do to
              earn it — and it sits under the Coming marker with the rest of
              the mechanic rather than implying any of it is live. */}
          <div className="mt-3 border-t border-[#232723] pt-2.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
              How holders qualify
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[#6f776f]">
              The grind runs on X and on Sigma, and the scoring reads X only. A
              holder has to authorise Sigma to pull their X activity from the
              button on their profile, then tag{" "}
              <span className="font-bold text-[#c7cec7]">
                {ticker ? `#${ticker}` : "your hashtag"}
              </span>{" "}
              in their posts — the hashtag you choose above is what we search
              on. The feed is pulled every 24 hours and distilled into the
              leaderboard on the communities page, and that leaderboard is what
              each wallet&rsquo;s share of the allocation is drawn from.
            </p>
          </div>

          {/* P7 is the founder's sentence, printed from its ONE source
              (disclosure.ts — the composer and the wallet print the same
              string). This used to be a local paraphrase ("paid back to you
              through your launch-time split") that drifted from the founder's
              "paid back to the creator", outside every copy gate. */}
          <p className="mt-2.5 border-t border-[#232723] pt-2.5 text-[11px] leading-snug text-[#6f776f]">
            {PAPER_HANDS_TAX_DISCLOSURE} Holders see this when the allocation
            lands, not only here.
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** The 404 hybrid: TWO rates, because it is two venues in one product.
 *
 *  Founder 2026-10-13: "the 1% applies to NFT-side transactions, while pool
 *  transactions use the 1.3% chain fee. The hybrid panel should show both
 *  rates clearly."
 *
 *  The pool side INHERITS the chain's split rather than carrying its own — so
 *  it reads the same /api/launchpad/chains feed the Coins tab does, and a
 *  correction to either chain's split reaches this panel without a second
 *  edit. Solana fees on Solana, EVM fees on Robinhood.
 *
 *  ⚠️ THE 1% IS NOT IN fees.ts, AND IT IS THE ONLY TYPED NUMBER ON THIS PAGE.
 *  Every other figure here is read. This one is a founder decision with no
 *  tier behind it yet — `GAP_NFT_FEE_MODEL` is the repo's open question for
 *  exactly this, and the 404 spec's D35 close proposes a tier PAIR in
 *  fees.ts on the launched-with-us axis rather than a constant in component
 *  code. When that tier lands, delete this constant and read it.
 *
 *  ⚠️ DO NOT SOFTEN THE NOTICE BELOW. The 404 contract is specified, not
 *  deployed, and the peg has no data model — lib/marketplace/peg.ts verifies
 *  that four ways. A create form that looks live for a product that cannot be
 *  created is the worst thing on this page. */
const HYBRID_NFT_FEE_LABEL = "1.00%";

function HybridMechanics({
  chain,
  info,
}: {
  chain: Chain;
  info: LaunchChainInfo | null;
}) {
  return (
    <>
      <ul className="grid gap-1.5">
        <Mech label="Peg" value="One collection \u21c4 one token" />
        <Mech
          label="Mechanic"
          value="Escrow the NFT, hold the tokens \u2014 return the tokens, the NFT comes back"
        />
      </ul>

      {/* The two rates, side by side — which venue a trade touches decides
          which one it pays, so neither is "the" fee and showing one would
          misprice half the product. */}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
            NFT side
          </div>
          <div className="mt-1 text-[17px] font-extrabold tabular-nums text-white">
            {HYBRID_NFT_FEE_LABEL}
          </div>
          <div className="mt-0.5 text-[11px] leading-snug text-[#6f776f]">
            Buying or selling the NFT itself.
          </div>
        </div>

        <div className="rounded-lg border border-[#232723] bg-[#151815] p-2.5">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
            Into the pool
          </div>
          <div className="mt-1 text-[17px] font-extrabold tabular-nums text-white">
            {info ? info.fees.total : "\u2014"}
          </div>
          <div className="mt-0.5 text-[11px] leading-snug text-[#6f776f]">
            {CHAIN_LABEL[chain]}&rsquo;s trade fee, inherited.
          </div>
        </div>
      </div>

      {/* The inherited split, spelled out — "1.3%" alone does not tell a
          creator what their share of it is, which is the number they are
          actually deciding on. */}
      {info ? (
        <dl className="mt-2.5 grid gap-1.5">
          <SplitRow label="You (creator)" value={info.fees.creator} />
          <SplitRow label="Liquidity providers" value={LP_LABEL} />
          <SplitRow label="Sigma" value={info.fees.platform} />
        </dl>
      ) : null}

      <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] p-2.5">
        <AlertTriangle size={13} className="mt-px shrink-0 text-amber-400" />
        <p className="text-[11.5px] leading-snug text-amber-200/90">
          <span className="font-bold">Not launchable yet.</span> The 404
          contract is specified but not deployed, and the token&#8644;collection
          peg has no home in the data model — so nothing here can be created
          today. The form is live so the terms can be read.
        </p>
      </div>
    </>
  );
}

function SplitRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[12px] text-[#c7cec7]">{label}</dt>
      <dd className="shrink-0 text-[12.5px] font-bold tabular-nums text-white">
        {value}
      </dd>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   SMALL PARTS
   ══════════════════════════════════════════════════════════════════════ */

const INPUT =
  "w-full rounded-xl border border-[#232723] bg-[#1e221e] px-3 py-2.5 text-[13.5px] text-white placeholder:text-[#5c635c] focus:border-green-400/50 focus:outline-none disabled:cursor-not-allowed";

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a938a]">
      {children}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label
        htmlFor={htmlFor}
        className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a938a]"
      >
        {label}
      </label>
      {children}
    </div>
  );
}

function Mech({
  label,
  value,
  muted,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="text-[12px] text-[#c7cec7]">{label}</span>
      <span
        className={cn(
          "shrink-0 text-right text-[12px] font-semibold",
          muted ? "text-[#6f776f]" : "text-white"
        )}
      >
        {value}
      </span>
    </li>
  );
}

/** Exported for the loading skeleton's sake — it mirrors this spinner so the
 *  fallback and the real console agree. */
export function CreateConsoleSpinner() {
  return (
    <div className="flex h-full items-center justify-center text-[#8a938a]">
      <Loader2 size={16} className="animate-spin" />
    </div>
  );
}
