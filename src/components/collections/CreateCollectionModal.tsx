"use client";

// Collections — CREATE COLLECTION, three beats mirroring CreateAuctionModal
// and PostBountyModal exactly.
//
//   Step 1 · Details — name, symbol, cover art + glyph, tier tone, description.
//   Step 2 · Mint    — currency (SOL / diamonds), mint price, supply,
//                      compressed toggle, when it opens, how long it runs.
//   Step 3 · Create  — the receipt (name, symbol, price, supply, window),
//                      then a CTA that names the action.
//
// USD-FIRST, DISPLAY ONLY (founder 2026-08-30):
//   A SOL-priced drop is TYPED and SHOWN in dollars and converted to SOL at
//   create time via the live rate — the same shape CreateAuctionModal:223-241
//   uses. The SETTLEMENT ASSET IS UNCHANGED: the column stores lamports and a
//   minter pays SOL. Only the figure the creator reads is a dollar.
//   Diamonds keep their count, because the count IS the price.
//
//   And it FAILS CLOSED: with the rate unavailable, `priceReady` is false, the
//   review CTA is disabled, and the footer says why. Rendering an em-dash
//   while leaving the button live is the exact fail-open shape the create
//   surfaces were just audited for.
//
// ON-CHAIN:
//   The create response carries `onchain.enabled` from the server flag
//   (COLLECTIONS_ONCHAIN, off everywhere today). While it is off the DB row IS
//   the collection and the done pane says so in plain words rather than
//   claiming a mint that did not happen. Nothing here fabricates a signature.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createCollectionOnChain } from "@/lib/solana/nftCoreClient";
import {
  X,
  Loader2,
  CheckCircle2,
  Info,
  ArrowRight,
  ArrowLeft,
  Image as ImageIcon,
  Gem,
  Coins,
  CalendarClock,
  Layers,
  AlertTriangle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { ImageDropzone } from "@/components/bagwork/ImageDropzone";
import type { CollectionCurrency } from "@/lib/collections/types";
import { responseErrorCopy, thrownErrorCopy } from "@/lib/mint/viewerError";

const FIELD =
  "h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none";
const LABEL =
  "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-400";

// CARD COLOUR — cosmetic only.
//
// ⚠️ The STORED values are still "gold" / "blue" / "green" because they key
// into the shared TIERS styling table that Auction.tier and the diamond cards
// also use; changing them would be a data migration for a label. What changed
// is the LABELS, because this picker sits in a modal opened from the Diamond
// Marketplace and previously read "Gold / Blue / Green" — the exact tier
// vocabulary of the platform's diamond collection, where those names mean
// rarity, odds and supply. A creator could reasonably have read "Gold" as
// "make this a gold diamond". It is a card colour and nothing more.
const TIER_SWATCHES: { key: "gold" | "blue" | "green" | null; label: string }[] = [
  { key: null, label: "Violet" },
  { key: "gold", label: "Amber" },
  { key: "blue", label: "Azure" },
  { key: "green", label: "Jade" },
];

const DURATIONS = [
  { label: "24h", m: 24 * 60 },
  { label: "3d", m: 3 * 24 * 60 },
  { label: "7d", m: 7 * 24 * 60 },
  { label: "14d", m: 14 * 24 * 60 },
  { label: "30d", m: 30 * 24 * 60 },
];

const STARTS = [
  { label: "Now", m: 0 },
  { label: "In 1h", m: 60 },
  { label: "In 24h", m: 24 * 60 },
  { label: "In 7d", m: 7 * 24 * 60 },
];

// Mirrors the server's MAX_SUPPLY. Kept in sync deliberately: a client that
// allows more than the route does produces a 400 the user cannot act on.
// Labels ONLY. A chain name is allowed in a picker, which is the user choosing
// where their contract lives — it is never allowed in a price, a balance or a
// headline, which is where the USD rule applies.
const CHAIN_LABEL: Record<"ETHEREUM" | "ROBINHOOD" | "SOLANA", string> = {
  SOLANA: "Solana",
  ETHEREUM: "Ethereum",
  ROBINHOOD: "Robinhood",
};

/** EVM chains this modal never offers — see the note at deployableChains. */
const MODAL_EVM_CHAINS: ReadonlySet<string> = new Set(["ETHEREUM", "ROBINHOOD"]);
const MODAL_EVM_REASON =
  "Ethereum and Robinhood collections are created from the create console (Create → NFTs), which deploys the contract from your Sigma wallet.";

/** One row of GET /api/mint/chains. Mirrors adapterReadiness()'s return. */
type MintChainInfo = {
  chain: "ETHEREUM" | "ROBINHOOD" | "SOLANA";
  ready: boolean;
  reason?: string;
  capabilities: { read: boolean; deploy: boolean; mint: boolean };
};

const MAX_SUPPLY = 100_000;
const NAME_MAX = 48;
const SYMBOL_MAX = 10;
const DESC_MAX = 2000;

type Phase = "review" | "creating" | "done";

export function CreateCollectionModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated?: () => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  /** The marketplace-front graphic. Distinct from the banner and REQUIRED. */
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [glyph, setGlyph] = useState("◆");
  const [tier, setTier] = useState<"gold" | "blue" | "green" | null>(null);

  // Step 2
  const [currency, setCurrency] = useState<CollectionCurrency>("SOL");
  const [price, setPrice] = useState("");
  const [supply, setSupply] = useState("");
  const [compressed, setCompressed] = useState(true);
  /** null = a DB-only collection with no contract. The default, because that
   *  is the only kind this deployment can currently create end to end. */
  const [chain, setChain] = useState<"ETHEREUM" | "ROBINHOOD" | "SOLANA" | null>(null);
  /** Server-reported per-chain readiness. null while loading.
   *
   *  The picker used to hardcode its three chains and offer them all, which
   *  steered every chained create into a guaranteed CHAIN_NOT_READY 409. It now
   *  reads GET /api/mint/chains, which is backed by the SAME adapterReadiness()
   *  that POST /api/collections enforces, so the two cannot disagree. */
  const [chainInfo, setChainInfo] = useState<MintChainInfo[] | null>(null);
  const [startsInMins, setStartsInMins] = useState(0);
  const [durationMins, setDurationMins] = useState(7 * 24 * 60);

  // Step 3
  const [phase, setPhase] = useState<Phase>("review");
  const [error, setError] = useState<string | null>(null);
  const [doneSlug, setDoneSlug] = useState<string | null>(null);
  // What actually happened on chain, for the done screen: "recorded" (the
  // wallet signed and /confirm recorded it), "failed" (saved, chain step did
  // not land), "off" (saved on Sigma only, with the server's reason when it
  // gave one).
  const [doneOnchain, setDoneOnchain] = useState<
    | { state: "recorded" }
    | { state: "failed" }
    | { state: "off"; reason: string | null }
  >({ state: "off", reason: null });
  const createdRef = useRef(false);

  const { price: solUsd } = useSolUsd();
  const busy = phase === "creating";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, busy]);

  // Compression follows the chain. Without this a creator could tick the box
  // while Solana is selected, switch to Ethereum, and submit compressed:true —
  // the control would be hidden but the STATE would still be set, which is the
  // same hole one layer down. Solana keeps cNFTs as the default (that is the
  // substrate the diamond vault already uses); every EVM chain is forced false.
  useEffect(() => {
    // ONLY when a chain is actually chosen. This previously ran on mount with
    // chain === null and forced compressed to FALSE for the default no-chain
    // path — the only path this deployment can complete end to end — while the
    // render gate shows no control at all for that case. The creator lost a
    // choice they were never offered, the stored default silently flipped from
    // true, and the receipt asserted "Classic" regardless.
    // A chainless collection has no chain to contradict, which is exactly why
    // the DB CHECK permits compressed=true there.
    if (chain === null) return;
    setCompressed(chain === "SOLANA");
  }, [chain]);

  // Ask the server which chains can actually be deployed to. A failure leaves
  // chainInfo null, which renders every chain as unavailable — fail CLOSED,
  // because the alternative is offering a chain that will 409 at submit.
  useEffect(() => {
    let alive = true;
    fetch("/api/mint/chains", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j?.chains) setChainInfo(j.chains as MintChainInfo[]);
      })
      .catch(() => {
        /* leave null — see the fail-closed note above */
      });
    return () => {
      alive = false;
    };
  }, []);

  /* ⚠️ EVM CHAINS ARE NOT OFFERED FROM THIS MODAL (review 2026-11-11).
     Since the EVM NFT mint (2026-11-10) the adapter reports Robinhood and
     Ethereum `deploy` ready wherever Sigma's EVM treasury is configured. This
     modal has no EVM leg — no embedded-wallet deploy, no USD price for a
     non-SOL currency (a diamonds-priced EVM row would be offered a FREE,
     immutable mint) — and its chain leg is Solana's mpl-core create. So it
     keeps its EVM chips disabled with a pointer to the create console, which
     runs the EVM deploy end to end (CreateConsole → useEvmNftCollection). */
  const deployableChains = useMemo(
    () =>
      new Set(
        (chainInfo ?? [])
          .filter((c) => c.capabilities.deploy && !MODAL_EVM_CHAINS.has(c.chain))
          .map((c) => c.chain)
      ),
    [chainInfo]
  );
  /** The adapter's reason a chain is unavailable, or null when it IS available.
   *  Returning the loading placeholder for a READY chain told creators their
   *  working selection was still being checked, forever. */
  const reasonFor = useCallback(
    (c: "ETHEREUM" | "ROBINHOOD" | "SOLANA"): string | null => {
      if (MODAL_EVM_CHAINS.has(c)) return MODAL_EVM_REASON;
      if (!chainInfo) return "Checking availability…";
      const row = chainInfo.find((x) => x.chain === c);
      if (!row) return "Unavailable.";
      return row.capabilities.deploy ? null : (row.reason ?? "Unavailable.");
    },
    [chainInfo]
  );
  /** Unavailable chains and why, rendered as TEXT. `title` on a disabled
   *  button does not fire in Chrome or Safari, so the previous tooltip was
   *  invisible to every creator who hovered it. */
  const unavailable = useMemo(
    () =>
      (["SOLANA", "ETHEREUM", "ROBINHOOD"] as const)
        .map((c) => ({ chain: c, reason: reasonFor(c) }))
        .filter((x): x is { chain: typeof x.chain; reason: string } => x.reason !== null),
    [reasonFor]
  );

  /* ── derived ── */
  const isSol = currency === "SOL";
  // A SOL price needs the live rate to become lamports. Diamonds never do, so
  // a diamond drop is unaffected by an oracle outage — gating it on solUsd
  // would be a guard that blocks a flow it has no business blocking.
  const priceReady = !isSol || (solUsd != null && solUsd > 0);

  const priceNum = Number(price);
  const supplyNum = Number(supply);

  /** Typed figure (dollars for SOL drops) → native units. */
  const toNative = useCallback(
    (n: number): number | null =>
      isSol ? (solUsd != null && solUsd > 0 ? n / solUsd : null) : n,
    [isSol, solUsd]
  );

  const nameOk = name.trim().length >= 3 && name.trim().length <= NAME_MAX;
  const symbolOk = /^[A-Za-z0-9]{2,10}$/.test(symbol.trim());
  const descOk = description.length <= DESC_MAX;
  // Both images gate step 1. "No collection without its page" is only true if
  // the page's art cannot be skipped, and a validation that lives only on the
  // server would let a creator fill three screens before being told.
  const step1Valid = nameOk && symbolOk && descOk && !!avatarUrl && !!bannerUrl;

  // A free mint is legitimate, so 0 passes. Anything above 0 must survive the
  // conversion — a dollar figure so small it rounds to zero lamports would
  // create a "priced" drop that is silently free.
  const priceValid =
    price.trim() === "" ||
    (Number.isFinite(priceNum) &&
      priceNum >= 0 &&
      (priceNum === 0 || (toNative(priceNum) ?? 0) > 0));
  const supplyValid =
    Number.isFinite(supplyNum) &&
    Number.isInteger(supplyNum) &&
    supplyNum > 0 &&
    supplyNum <= MAX_SUPPLY;
  // Belt and braces for the chain buttons: a Diamonds drop with a chain is
  // refused by the server (DIAMONDS_NOT_ON_CHAIN), so it never reaches submit.
  const step2Valid =
    priceValid && supplyValid && priceReady && (isSol || chain === null);

  const nativePrice = price.trim() === "" ? 0 : (toNative(priceNum) ?? 0);

  const priceLabel = useMemo(() => {
    if (price.trim() === "" || priceNum === 0) return "Free mint";
    if (isSol) {
      // The figure the creator reads is the dollar they typed. The SOL number
      // underneath is deliberately NOT rendered as the headline — it is the
      // settlement detail, shown muted on the receipt only.
      return `$${priceNum.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
    }
    return `${priceNum.toLocaleString()} diamonds`;
  }, [price, priceNum, isSol]);

  const submit = useCallback(async () => {
    if (createdRef.current) return;
    setPhase("creating");
    setError(null);
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          symbol: symbol.trim().toUpperCase(),
          description: description.trim() || undefined,
          bannerUrl: bannerUrl ?? undefined,
          avatarUrl: avatarUrl ?? undefined,
          glyph,
          tier,
          currency,
          chain: chain ?? undefined,
          // This modal has no royalty control; the console does. 0 bps is
          // what the chain leg below signs, and what /confirm checks.
          royaltyBps: 0,
          // THE price, in whole USD — chain-agnostic and authoritative.
          // Under the USD-denominated rule the price is not a native amount
          // that happens to be shown in dollars; it IS dollars, and the chain
          // is a settlement detail. `mintPrice` below is sent only so legacy
          // readers of the lamports column keep working.
          priceUsd: isSol ? priceNum || 0 : undefined,
          mintPrice: nativePrice,
          supply: supplyNum,
          compressed,
          startsInMins,
          durationMins,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          responseErrorCopy(data, "Couldn't create the collection.")
        );
        setPhase("review");
        return;
      }
      createdRef.current = true;
      // The same chain leg the create console runs: the server answered
      // SIGNATURE_REQUIRED for a Solana row, so create the mpl-core collection
      // + royalty config now, verified and recorded by /confirm. A failure
      // leaves a saved off-chain row the creator finishes from its page.
      let onchainResult: typeof doneOnchain = {
        state: "off",
        reason: typeof data?.onchain?.reason === "string" ? data.onchain.reason : null,
      };
      // `!kind` — an `evm-deploy` offer is NEVER Solana's to sign (the EVM
      // chips are disabled above; this guards a direct state or a future
      // re-enable from paying mpl-core rent for an EVM row).
      if (data?.onchain?.status === "SIGNATURE_REQUIRED" && !data?.onchain?.kind && typeof data?.collectionId === "string") {
        try {
          await createCollectionOnChain({ collectionId: data.collectionId, name: name.trim(), royaltyBps: 0 });
          onchainResult = { state: "recorded" };
        } catch (e) {
          onchainResult = { state: "failed" };
          setError(
            ["Saved, but the on-chain step didn't land.", thrownErrorCopy(e, ""), "Finish it from the collection page."].filter(Boolean).join(" ")
          );
        }
      }
      setDoneSlug(typeof data?.slug === "string" ? data.slug : null);
      setDoneOnchain(onchainResult);
      setPhase("done");
      onCreated?.();
    } catch {
      setError("Network error — nothing was created. Try again.");
      setPhase("review");
    }
  }, [
    // avatarUrl and chain were MISSING. The memoized closure kept whichever
    // values were current at the last dep change, so a creator who went back
    // and swapped only the main graphic sent the OLD one — silently, with the
    // create succeeding and the replaced image fronting the collection
    // everywhere. Same class of bug for chain.
    name, symbol, description, bannerUrl, avatarUrl, glyph, tier, currency,
    chain, nativePrice, supplyNum, compressed, startsInMins, durationMins,
    onCreated,
  ]);

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        onClick={() => !busy && onClose()}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Create collection"
        className="relative flex max-h-[90vh] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-800 shadow-[0_40px_100px_-20px_rgba(0,0,0,0.9)]"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-ink-700 px-5 py-4">
          <Layers size={16} className="shrink-0 text-green-400" />
          <h2 className="min-w-0 flex-1 truncate text-[15px] font-bold tracking-tight text-white">
            {phase === "done" ? "Collection created" : "Create collection"}
          </h2>
          {phase !== "done" && (
            <span className="shrink-0 font-mono text-[11px] text-ink-400">
              Step {step} of 3
            </span>
          )}
          <button
            type="button"
            onClick={() => !busy && onClose()}
            aria-label="Close"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            <X size={15} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {phase === "done" ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 size={34} className="text-green-400" />
              <p className="text-[15px] font-bold text-white">
                {name.trim()}{" "}
                {startsInMins === 0 ? "is live" : "is scheduled"}
              </p>
              <p className="max-w-[38ch] text-[13px] leading-relaxed text-ink-300">
                {startsInMins === 0
                  ? "The collection is on the board and open for mints."
                  : "The collection is on the board. Minting opens at the time you set."}
                {doneOnchain.state === "recorded"
                  ? " It is created on Solana and recorded."
                  : doneOnchain.state === "failed"
                    ? " It is saved on Sigma, but the on-chain step didn't land. Finish it from the collection page."
                    : ` It is saved on Sigma only, with no on-chain record.${
                        doneOnchain.reason ? ` ${doneOnchain.reason}` : ""
                      }`}
              </p>
              {doneSlug && (
                <code className="rounded-lg bg-ink-900 px-2.5 py-1 font-mono text-[11px] text-ink-300">
                  /{doneSlug}
                </code>
              )}
            </div>
          ) : step === 1 ? (
            <div className="flex flex-col gap-4">
              <div>
                <label className={LABEL} htmlFor="col-name">Name</label>
                <input
                  id="col-name" className={FIELD} value={name} maxLength={NAME_MAX}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Pump Collective S1"
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="col-symbol">Symbol</label>
                <input
                  id="col-symbol" className={cn(FIELD, "uppercase")} value={symbol}
                  maxLength={SYMBOL_MAX}
                  onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                  placeholder="PUMPS"
                />
                <p className="mt-1 text-[11px] text-ink-500">2–10 letters or digits.</p>
              </div>
              <div>
                <label className={LABEL}>Main graphic</label>
                {/* Reuses the bounty-graphic upload route deliberately: it is
                    the generic authenticated image endpoint (ImageDropzone's
                    own default), and adding a near-identical
                    /api/upload/collection-art would be a second thing to keep
                    in sync with no behavioural difference. */}
                {/* TWO IMAGES, TWO JOBS, BOTH REQUIRED.
                    The GRAPHIC is what fronts the collection everywhere it is
                    browsed — the marketplace grid, the carousel, the cue card.
                    The BANNER is the wide hero on the collection's own profile
                    page. A collection ships with a page, and a page with no art
                    is not a page, so neither is optional. */}
                <ImageDropzone
                  value={avatarUrl}
                  onChange={setAvatarUrl}
                  label="Add the main graphic"
                />
                <p className="mt-1 text-[11px] text-ink-500">
                  Shown on the front of your collection everywhere it&apos;s browsed.
                </p>
              </div>
              <div>
                <label className={LABEL}>Banner</label>
                <ImageDropzone
                  value={bannerUrl}
                  onChange={setBannerUrl}
                  label="Add a banner"
                />
                <p className="mt-1 text-[11px] text-ink-500">
                  The wide hero on your collection&apos;s page.
                </p>
              </div>
              <div>
                <label className={LABEL}>Card colour</label>
                <div className="flex flex-wrap gap-2">
                  {TIER_SWATCHES.map((t) => (
                    <button
                      key={t.label} type="button" onClick={() => setTier(t.key)}
                      className={cn(
                        "h-9 rounded-xl border px-3 text-[12px] font-bold transition-colors",
                        tier === t.key
                          ? "border-green-400/60 bg-green-400/10 text-green-300"
                          : "border-ink-700 bg-ink-900 text-ink-400 hover:text-white"
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-ink-500">
                  Cosmetic only — this is your card&apos;s colour, not a
                  diamond tier.
                </p>
              </div>
              <div>
                <label className={LABEL} htmlFor="col-glyph">Glyph</label>
                <input
                  id="col-glyph" className={cn(FIELD, "w-24")} value={glyph} maxLength={8}
                  onChange={(e) => setGlyph(e.target.value)}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="col-desc">Description</label>
                <textarea
                  id="col-desc" rows={3} maxLength={DESC_MAX} value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className={cn(FIELD, "h-auto py-2.5")}
                  placeholder="What's in the drop, and who it's for."
                />
              </div>
            </div>
          ) : step === 2 ? (
            <div className="flex flex-col gap-4">
              <div>
                <label className={LABEL}>Priced in</label>
                <div className="flex gap-2">
                  {(["SOL", "DIAMONDS"] as const).map((c) => (
                    <button
                      key={c} type="button"
                      onClick={() => {
                        setCurrency(c);
                        // Diamonds pricing is off-chain only (the server
                        // 400s DIAMONDS_NOT_ON_CHAIN), so drop any chain.
                        if (c === "DIAMONDS") setChain(null);
                      }}
                      className={cn(
                        "inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-bold transition-colors",
                        currency === c
                          ? "border-green-400/60 bg-green-400/10 text-green-300"
                          : "border-ink-700 bg-ink-900 text-ink-400 hover:text-white"
                      )}
                    >
                      {c === "SOL" ? <Coins size={14} /> : <Gem size={14} />}
                      {c === "SOL" ? "SOL" : "Diamonds"}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className={LABEL} htmlFor="col-price">
                  Mint price {isSol ? "(USD)" : "(diamonds)"}
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-ink-500">
                    {isSol ? "$" : "◆"}
                  </span>
                  <input
                    id="col-price" inputMode="decimal" value={price}
                    disabled={!priceReady}
                    onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))}
                    className={cn(FIELD, "pl-8", !priceReady && "opacity-50")}
                    placeholder={priceReady ? (isSol ? "25" : "1800") : "—"}
                  />
                </div>
                <p className="mt-1 text-[11px] text-ink-500">
                  {!priceReady
                    ? "Live price unavailable — pricing is paused."
                    : isSol
                      ? // WAS: "Network costs are included — they never pay them
                        // separately." That was false on every reachable path.
                        // The fold-gas layer (foldGasIntoTotal in
                        // src/lib/gas/usdQuote.ts, via /api/mint/quote) has no
                        // caller, so nothing added a cent of gas to this price —
                        // the promise was made on the create screen and broken at
                        // mint time. Say what is true instead, and say who pays.
                        "The price minters pay, before network fees. Minters pay their own network fee on top. Leave blank for a free mint."
                      : "Leave blank for a free mint."}
                </p>
              </div>
              <div>
                <label className={LABEL} htmlFor="col-supply">Supply</label>
                <input
                  id="col-supply" inputMode="numeric" value={supply}
                  onChange={(e) => setSupply(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                  className={FIELD} placeholder="500"
                />
                <p className="mt-1 text-[11px] text-ink-500">
                  Up to {MAX_SUPPLY.toLocaleString()} items.
                </p>
              </div>
              {/* ⚠️ SOLANA ONLY, AND THIS IS A LOGIC GATE, NOT A DISPLAY ONE.
                  Compressed NFTs are a Solana primitive: state compression +
                  Bubblegum merkle trees. They do not exist on Ethereum or on
                  Robinhood Chain (an Arbitrum Orbit EVM L2), where the standard
                  is ERC-721 and there is nothing to compress.
                  This checkbox previously rendered unconditionally — including
                  with NO chain chosen — so a creator could tick "compressed"
                  on an Ethereum drop and the flag would be persisted. The
                  effect stays in sync via the effect below, so the STORED value
                  can never disagree with the chain either. */}
              {chain === "SOLANA" ? (
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox" checked={compressed}
                    onChange={(e) => setCompressed(e.target.checked)}
                    className="h-4 w-4 accent-green-500"
                  />
                  <span className="text-[13px] text-ink-200">
                    Compressed items (cNFT)
                  </span>
                </label>
              ) : chain !== null ? (
                <p className="text-[12px] text-ink-400">
                  Items are minted as standard NFTs (ERC-721) on{" "}
                  {CHAIN_LABEL[chain]}.
                </p>
              ) : (
                /* No chain chosen: the substrate is undecided, so say that
                   rather than rendering nothing while the receipt quietly
                   asserts one. */
                <p className="text-[12px] text-ink-400">
                  Pick a chain to choose how items are minted.
                </p>
              )}
              <div>
                <label className={LABEL}>Chain</label>
                <div className="flex flex-wrap gap-2">
                  {([null, "SOLANA", "ETHEREUM", "ROBINHOOD"] as const).map((c) => {
                    // Diamonds-priced drops are off-chain only: there is no
                    // diamonds mint leg (DIAMONDS_NOT_ON_CHAIN on submit).
                    const disabled = c !== null && (!isSol || !deployableChains.has(c));
                    return (
                      <button
                        key={c ?? "none"}
                        type="button"
                        disabled={disabled}
                        onClick={() => setChain(c)}
                        className={cn(
                          "h-9 rounded-xl border px-3 text-[12px] font-bold transition-colors",
                          disabled && "cursor-not-allowed opacity-40",
                          chain === c
                            ? "border-green-400/60 bg-green-400/10 text-green-300"
                            : "border-ink-700 bg-ink-900 text-ink-400",
                          !disabled && chain !== c && "hover:text-white"
                        )}
                      >
                        {c === null ? "No chain" : CHAIN_LABEL[c]}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-[11px] text-ink-500">
                  {!isSol
                    ? "Diamonds pricing is for off-chain drops only. Price in SOL to deploy on a chain."
                    : chain === null
                    ? "The collection lives on Sigma with no contract. You can add one later."
                    : (reasonFor(chain) ?? "Ready — a contract will be deployed for this collection.")}
                </p>
                {unavailable.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {unavailable.map((u) => (
                      <li key={u.chain} className="text-[11px] leading-snug text-ink-500">
                        <span className="font-bold text-ink-400">{CHAIN_LABEL[u.chain]}</span>
                        {" — "}
                        {u.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <label className={LABEL}>Opens</label>
                <div className="flex flex-wrap gap-2">
                  {STARTS.map((s) => (
                    <button
                      key={s.label} type="button" onClick={() => setStartsInMins(s.m)}
                      className={cn(
                        "h-9 rounded-xl border px-3 text-[12px] font-bold transition-colors",
                        startsInMins === s.m
                          ? "border-green-400/60 bg-green-400/10 text-green-300"
                          : "border-ink-700 bg-ink-900 text-ink-400 hover:text-white"
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className={LABEL}>Mint window</label>
                <div className="flex flex-wrap gap-2">
                  {DURATIONS.map((d) => (
                    <button
                      key={d.label} type="button" onClick={() => setDurationMins(d.m)}
                      className={cn(
                        "h-9 rounded-xl border px-3 text-[12px] font-bold transition-colors",
                        durationMins === d.m
                          ? "border-green-400/60 bg-green-400/10 text-green-300"
                          : "border-ink-700 bg-ink-900 text-ink-400 hover:text-white"
                      )}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl border border-ink-700 bg-ink-900 p-4">
                <Row label="Collection" value={name.trim()} />
                <Row label="Symbol" value={symbol.trim().toUpperCase()} />
                <Row label="Mint price" value={priceLabel} />
                {/* The "Settles as N SOL" row is gone. It was correct when the
                    price was a lamports amount shown in dollars; it is wrong
                    now that the price IS dollars and the settlement asset
                    depends on the chain — and under the platform rule a native
                    figure has no business on a receipt at all. What a minter
                    pays is the USD line above, network cost included. */}
                {chain !== null && (
                  <Row label="Chain" muted value={CHAIN_LABEL[chain]} />
                )}
                <Row label="Supply" value={supplyNum.toLocaleString()} />
                {/* Only claim a substrate once a chain decides one. */}
                {chain !== null && (
                  <Row label="Items" value={compressed ? "Compressed (cNFT)" : "Classic"} />
                )}
                <Row
                  label="Window"
                  value={`${STARTS.find((s) => s.m === startsInMins)?.label ?? "Now"} · ${
                    DURATIONS.find((d) => d.m === durationMins)?.label ?? ""
                  }`}
                />
              </div>
              <div className="flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/60 p-3">
                <Info size={14} className="mt-0.5 shrink-0 text-ink-400" />
                <p className="text-[12px] leading-relaxed text-ink-300">
                  {/* Must match what submit() does: a Solana row comes back
                      SIGNATURE_REQUIRED and the wallet signs the collection
                      create (createCollectionOnChain: the mpl-core collection
                      + its royalty config, rent paid by the creator). A
                      deployment without a Solana RPC stores the row with
                      onchain OFF and nothing is signed. Every other choice
                      is a Sigma-only row. */}
                  {chain === "SOLANA"
                    ? "This saves the collection on Sigma, then your wallet signs one Solana transaction that creates it on chain with its royalty account. Your wallet pays the network fee and the rent those two accounts hold. If this deployment can't create Solana collections, it is saved on Sigma only and nothing is signed."
                    : "This creates the collection on Sigma. No transaction is signed and nothing leaves your wallet."}
                </p>
              </div>
              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-red-300" />
                  <p className="text-[12px] text-red-200">{error}</p>
                </div>
              )}
            </div>
          )}
        </div>

        {phase !== "done" && (
          <footer className="flex shrink-0 items-center gap-2 border-t border-ink-700 px-5 py-3.5">
            {step > 1 && (
              <button
                type="button" disabled={busy}
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-ink-700 px-3 text-[13px] font-bold text-ink-300 transition hover:text-white disabled:opacity-50"
              >
                <ArrowLeft size={14} /> Back
              </button>
            )}
            <div className="flex-1" />
            {step < 3 ? (
              <button
                type="button"
                disabled={step === 1 ? !step1Valid : !step2Valid}
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-green-500 px-4 text-[13px] font-extrabold text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Continue <ArrowRight size={14} />
              </button>
            ) : (
              <button
                type="button"
                // Fail CLOSED: the price gate is part of the disable
                // predicate, not just the label. A cost the creator cannot
                // read must not be a cost they can commit to.
                disabled={busy || !step1Valid || !step2Valid}
                onClick={submit}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-green-500 px-4 text-[13px] font-extrabold text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? (
                  <><Loader2 size={14} className="animate-spin" /> Creating…</>
                ) : (
                  <><ImageIcon size={14} /> Create collection</>
                )}
              </button>
            )}
          </footer>
        )}

        {phase === "done" && (
          <footer className="flex shrink-0 items-center justify-end border-t border-ink-700 px-5 py-3.5">
            <button
              type="button" onClick={onClose}
              className="inline-flex h-10 items-center rounded-xl bg-green-500 px-4 text-[13px] font-extrabold text-black transition hover:bg-green-400"
            >
              Done
            </button>
          </footer>
        )}
      </section>
    </div>
  );
}

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="text-[11px] font-bold uppercase tracking-wide text-ink-400">
        {label}
      </span>
      <span className={cn("text-right text-[13px] font-semibold", muted ? "text-ink-400" : "text-white")}>
        {value}
      </span>
    </div>
  );
}
