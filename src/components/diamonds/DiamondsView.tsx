"use client";

// DiamondsView — the client view for the Diamond Marketplace (/diamonds). Shares
// the Live page's layout grammar: a max-w column, one persistent header row, then
// titled sections beneath. The header row is centered and identical on every tab:
// the Diamonds | Collections | Auctions | The Vault tabs, a search box that filters
// whichever tab is active, and a "List" button. The Green Diamond balance lives on
// the Vault tab, next to the thing it pays for.
//
// The core loop lives here: earn Green Diamonds → spend them in The Vault → reveal
// rare collectibles (Gold / Blue / Green) → list them on the Market (via the List
// modal). A scan debits the balance; a win fires a tier-coloured celebration. Buying
// a listing fires one too.
//
// This is MONEY-ADJACENT, not a local demo: a scan is a real server call (useVaultScan
// → POST /api/diamonds/vault/scan, which quotes the price and charges it), Auctions is
// the live bidding surface, and a buy settles through the shared diamond account — a
// play-money debit under the demo market, real wallet SOL + cNFT delivery once the grid
// is the on-chain one (isDiamondsOnchain()).
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";

/** useLayoutEffect on the client, useEffect on the server.
 *
 *  Layout effects never run during SSR, and React warns when one is mounted
 *  there. This page needs a layout effect for exactly one reason — see the
 *  dock effect below, where a passive effect leaves a 544px reflow in the
 *  first painted frame — so it takes the standard isomorphic guard rather
 *  than accepting the warning on every server render. */
const useIsoLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "@/lib/ui/toast";
import { useDockUx } from "@/components/dock/DockUxContext";
import { Gem, Search } from "lucide-react";
import { DiamondBundleCard } from "./DiamondBundleCard";
import { DiamondHero } from "./DiamondHero";
import { DiamondBuyModal } from "./DiamondBuyModal";
import { DiamondExplosion } from "./DiamondExplosion";
import { DiamondVault } from "./DiamondVault";
import { DiamondListModal } from "./DiamondListModal";
import { useDiamondAccount } from "./DiamondAccountProvider";
import { DiamondCube } from "./DiamondCube";
import { DiamondLeaderboard } from "./DiamondLeaderboard";
import { DiamondMarketTabs, type DiamondTab } from "./DiamondMarketTabs";
// Uniform scale-to-fit for the Vault tab (the LiveRoomController idiom).
import { VaultFitStage } from "./VaultFitStage";
// The SHARED Vault wiring (scan fetch + optimistic debit/restore + server-quoted
// price + List/burst plumbing). Extracted from this file so the Live Room's DEX
// drawer mounts the SAME DiamondVault against the SAME endpoint contract — there
// is exactly one copy of the money-adjacent code.
import { useVaultScan } from "./useVaultScan";
import { AuctionsView } from "@/components/auctions/AuctionsView";
import { MarketplaceCollectionsLanding } from "@/components/collections/MarketplaceCollectionsLanding";
import { MyListings } from "./MyListings";
import { MarketplaceCreateMenu } from "./MarketplaceCreateMenu";
import { CreateCollectionModal } from "@/components/collections/CreateCollectionModal";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import {
  DiamondBrowseToolbar,
  type TierFilter,
  type DiamondSort,
} from "./DiamondBrowseToolbar";
import { formatCount } from "@/lib/streams/format";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS } from "@/lib/diamonds/tiers";
import { VAULT_COST_MAX, type VaultCostTier } from "@/lib/diamonds/vault";
import type { DiamondMarketData, DiamondBundleVM } from "@/lib/diamonds/types";
import type {
  BountyVM,
  TopEarnerVM,
  HighestOpenVM,
  RecentPayoutVM,
  BagWorkEligibility,
} from "@/lib/bagwork/types";
import { BagWorkPageLayout } from "@/components/bagwork/BagWorkPageLayout";
import { EmptyMark } from "@/components/ui/EmptyList";

/** ?tab= → DiamondTab, in ONE place.
 *
 *  This was an inline nested ternary in the useState initializer, which is
 *  how the Bag Work tab would have silently fallen through to Diamonds: a
 *  new tab has to be added to the READER as well as the strip, and an
 *  initializer-only ternary is easy to miss. Exactly that happened to the
 *  Collections tab under its old "market" key, which is why the alias below
 *  exists at all.
 *
 *  ⚠️ KEEP THE "market" ALIAS. Hybrid404sModule still links to ?tab=market;
 *  dropping it lands those viewers on Diamonds with Live Tokens in the dock
 *  — the precise bug this file has already been fixed for once. It is
 *  accepted inbound and never written back. */
function tabFromParam(p: string | null): DiamondTab {
  if (p === "collections" || p === "market") return "collections";
  if (p === "auctions" || p === "vault" || p === "bagwork") return p;
  return "diamonds";
}

/** Tabs whose panel is authored to use the whole column, so an extended dock
 *  must FLOAT over it rather than take 544px out of the row.
 *
 *  Founder 2026-10-11: "When opened, it extends with a soft gradient blur
 *  over the middle column instead of scrunching the layout. The scrunched
 *  layout is wrong specifically for Diamonds."
 *
 *  ⚠️ WRITTEN AS A LIST, NOT AS `!== "collections"`. Collections is
 *  deliberately absent: its landing BRANCHES on dockExtended by design and
 *  reflows itself narrow, so an overlay there would leave it narrow AND
 *  covered — hiding the very 404 grid the scroll fix exists to reach. A
 *  negation would also have silently swept up Bag Work the moment that tab
 *  was added. Adding a sixth tab should be a decision, not an accident. */
const OVERLAY_DOCK_TABS: readonly DiamondTab[] = [
  "diamonds",
  "auctions",
  "bagwork",
  "vault",
];

export function DiamondsView({
  data,
  canCreateAuctions = false,
  canLootAuctions = false,
  viewerId = null,
  vaultCost = VAULT_COST_MAX,
  vaultCostTier = "FREE",
  bagwork,
}: {
  data: DiamondMarketData;
  /** Subscriber gate for creating auctions (same gate as posting bounties). */
  canCreateAuctions?: boolean;
  /** Platform (founder/admin) — unlocks loot-box auctions. */
  canLootAuctions?: boolean;
  /** Viewer's user id — auctions filter their own realtime echoes with it. */
  viewerId?: string | null;
  /** Green Diamonds THIS viewer pays for one Vault scan, resolved SERVER-SIDE from their
   *  badges (see lib/diamonds/server/vaultCost.ts). Never computed here — the client has no
   *  say in pricing. Defaults to the most expensive (FREE) tier so a surface that can't know
   *  the viewer (the dev preview routes) over-states rather than under-states the price. */
  vaultCost?: number;
  /** Which tier that price came from — shown next to it so the price is explained, not magic. */
  vaultCostTier?: VaultCostTier;
  /** Everything the Bag Work tab needs, as ONE object rather than six loose
   *  props. All of it is read server-side in diamonds/page.tsx: the three
   *  loaders are `import "server-only"` and two of them (highestOpen,
   *  recentPayouts) have no API route to hydrate from, so a client fetch is
   *  not an option even as a fallback. */
  bagwork?: {
    available: BountyVM[];
    mine: BountyVM[];
    earners: TopEarnerVM[];
    highestOpen: HighestOpenVM[];
    recentPayouts: RecentPayoutVM[];
    eligibility: BagWorkEligibility;
  };
}) {
  // Deep-linkable tab: /diamonds?tab=auctions lands on Auctions (the
  // auction detail's back link relies on this). Unknown/absent → the
  // default Diamonds tab, exactly as before.
  const searchParams = useSearchParams();
  const router = useRouter();
  const tabParam = searchParams.get("tab");
  const [tab, setTab] = useState<DiamondTab>(() => tabFromParam(tabParam));
  // "Create Auction" from the toolbar menu lives on the auctions tab. A nonce
  // (not a boolean) so a second request re-opens the modal after the first was
  // dismissed — a boolean would already be true and fire no effect.
  const { setPageDockExtended, setPageDockOverlay } = useDockUx();
  const [auctionCreateNonce, setAuctionCreateNonce] = useState(0);

  /* ── THE TAB ROUND-TRIPS THROUGH THE URL ───────────────────────────
     It used to be local state only — `?tab=` was an inbound seed and
     nothing wrote it back — so nothing outside this component could see
     which tab was up. The dock's default resolver is keyed on the URL, so
     without this the dock cannot follow the tab at all.

     `replace`, not `push`: switching a tab is not a history step. Existing
     params are carried through rather than the path being hardcoded —
     `?create=` is stripped on fire a few lines below and other links may
     add their own. No feedback loop: `tabParam` is read only in the
     useState initializer above. */
  const selectTab = useCallback(
    (next: DiamondTab) => {
      setTab(next);
      const params = new URLSearchParams(searchParams.toString());
      // Emit "collections" only. "market" stays ACCEPTED inbound (links in
      // the wild still point at it) and is never written back.
      params.set("tab", next);
      router.replace(`/diamonds?${params.toString()}`, { scroll: false });
    },
    [router, searchParams]
  );

  /* ── THE DOCK IS CLOSED UNLESS COLLECTIONS IS UP ───────────────────
     Founder 2026-10-11: closed on Diamonds, auto-open to Collections.

     ⚠️ setPageDockExtended, NOT setDockExtended. The latter writes a
     module-scope session flag, so closing the dock here would leave it shut
     on /feed and everywhere else for the rest of the session. This channel
     is page-scoped and is outranked the moment the viewer works the orb.

     The cleanup is what makes it page-scoped — leaving the route restores
     whatever the session had.

     ⚠️ INFERENCE FLAGGED: the founder named Diamonds (closed) and
     Collections (open). This closes Auctions and the Vault too, which is the
     consistent reading — the dock's content here is collections, and the
     Vault is fitted to the viewport and wants the width. */
  /* ⚠️ LAYOUT EFFECT, NOT useEffect — AND THAT IS THE WHOLE FIX ON ARRIVAL.
     Both provider states start at their no-opinion values (pageDockExtended
     null, overlay false) and the session default is `true`, so with a passive
     effect the FIRST PAINTED FRAME of /diamonds is a 544px dock in REFLOW
     mode. The effect then lands and the board animates 544px wider over
     300ms. The founder's reported symptom — the dock scrunching this page —
     would still be visible on every single arrival, just as a transition
     instead of a resting state. Committing before paint removes the frame.

     useEffect on the server: layout effects never run during SSR and React
     warns if one is *mounted* there, so it is selected per-environment. */
  useIsoLayoutEffect(() => {
    setPageDockExtended(tab === "collections");
    // ...and when it IS opened on one of the full-bleed tabs, it floats
    // rather than reflowing. See OVERLAY_DOCK_TABS for why Collections is
    // excluded.
    setPageDockOverlay(OVERLAY_DOCK_TABS.includes(tab));
    return () => {
      setPageDockExtended(null);
      setPageDockOverlay(false);
    };
  }, [tab, setPageDockExtended, setPageDockOverlay]);

  /* ── THE URL IS THE SOURCE OF TRUTH FOR WHICH TAB IS UP ──────────────
     tabFromParam runs in the useState initializer, and an initializer only
     runs on MOUNT. A client-side Link that changes nothing but ?tab= does
     not remount this component, so without this the URL moves and the panel
     does not. Two such links exist today: the left nav's Marketplace row
     (href "/diamonds", clicked from the Bag Work tab) and the dock's
     Hybrid404s module ("?tab=market").

     No feedback loop: selectTab writes the same value it has already set,
     and React bails out of a setState to an identical value. */
  useEffect(() => {
    setTab((cur) => {
      const next = tabFromParam(tabParam);
      return cur === next ? cur : next;
    });
  }, [tabParam]);
  const [collectionOpen, setCollectionOpen] = useState(false);

  // Deep link from the left-nav Create menu: /diamonds?create=collection.
  //
  // The param IS stripped after it fires, matching LaunchpadPageLayout:829-830.
  // Leaving it in the URL means the modal re-opens on any remount or back-nav
  // to the same entry, and a refresh after dismissing it re-opens what the user
  // just closed.
  const createParam = searchParams.get("create");
  useEffect(() => {
    if (createParam !== "collection") return;
    setCollectionOpen(true);
    router.replace("/diamonds", { scroll: false });
  }, [createParam, router]);
  /** The persistent header-row search — filters the active tab's content
   *  (Collections landing, Diamonds browse grid, Auctions board). */
  const [globalSearch, setGlobalSearch] = useState("");
  // SOL balance + owned set live in the shared account (the diamonds layout provider),
  // so a buy here and a buy on the listing-detail page settle against the same wallet.
  const { solBalance, walletConnected, balanceLoading, spendFor, isOwned, addOwned, buy } =
    useDiamondAccount();
  // The shared Vault wiring: Green balance (debited per scan), the server-quoted
  // price/tier, the real POST /api/diamonds/vault/scan, the List modal state and the
  // celebration burst. The price is SEEDED from the server-resolved prop and then kept
  // honest by the server: every scan response carries the amount actually charged
  // (`cost`), and an INSUFFICIENT_DIAMONDS rejection carries what was `required`.
  const vault = useVaultScan({
    initialBalance: data.balance,
    initialCost: vaultCost,
    initialTier: vaultCostTier,
    onDelivered: addOwned,
  });
  const [buyTarget, setBuyTarget] = useState<DiamondBundleVM | null>(null);
  // After a wallet-signed list / cancel / buy: bust the server's 30s market cache,
  // re-render the server grid, and reload My Listings (bumping its key). Without
  // this a new listing stayed invisible and a cancelled one stayed "buyable".
  const [listingsVersion, setListingsVersion] = useState(0);
  const refreshMarket = useCallback(() => {
    setListingsVersion((n) => n + 1);
    // M4: when the cache could not be dropped, the grid may show the old
    // market for up to its 30 seconds. That is said, and the refresh below
    // still runs either way.
    void fetch("/api/diamonds/market/revalidate", { method: "POST" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP_${r.status}`);
      })
      .catch((e: unknown) => {
        console.error("[DiamondsView] market revalidate failed:", e);
        toast("The market may take up to 30 seconds to show your change.");
      })
      .finally(() => router.refresh());
  }, [router]);
  // Browse controls (front-end only): tier filter, seller search, sort order.
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");
  const [sellerQuery, setSellerQuery] = useState("");
  const [sort, setSort] = useState<DiamondSort>("rarity");

  // Browse pipeline: tier filter → seller search → global search → sort. Each stage
  // returns a fresh array (filter/spread), so the final .sort() never mutates
  // data.bundles. Default "rarity" sort = rarest first (Gold → Blue → Green), then
  // cheapest within a tier. The header's "Search diamonds…" box ANDs with the
  // toolbar's seller search and matches tier label, serial and seller — so typing
  // in the page's most prominent search field actually filters this grid (it used
  // to feed only the Collections landing).
  const visible = useMemo(() => {
    const q = sellerQuery.trim().toLowerCase();
    const g = globalSearch.trim().toLowerCase();
    const byRarity = (a: DiamondBundleVM, b: DiamondBundleVM) =>
      TIERS[a.tier].order - TIERS[b.tier].order || a.priceSol - b.priceSol;
    const comparators: Record<
      DiamondSort,
      (a: DiamondBundleVM, b: DiamondBundleVM) => number
    > = {
      rarity: byRarity,
      "price-asc": (a, b) => a.priceSol - b.priceSol || byRarity(a, b),
      "price-desc": (a, b) => b.priceSol - a.priceSol || byRarity(a, b),
      newest: (a, b) => b.serial - a.serial || byRarity(a, b),
    };
    return data.bundles
      .filter((b) => tierFilter === "all" || b.tier === tierFilter)
      .filter(
        (b) =>
          !q ||
          b.seller.username.toLowerCase().includes(q) ||
          (b.seller.displayName?.toLowerCase().includes(q) ?? false)
      )
      .filter(
        (b) =>
          !g ||
          `${TIERS[b.tier].label} #${b.serial} ${b.seller.username} ${b.seller.displayName ?? ""}`
            .toLowerCase()
            .includes(g)
      )
      .sort(comparators[sort]);
  }, [data.bundles, tierFilter, sellerQuery, globalSearch, sort]);

  const total = data.bundles.length;
  const filtersActive =
    tierFilter !== "all" || sellerQuery.trim() !== "" || globalSearch.trim() !== "";
  const clearFilters = () => {
    setTierFilter("all");
    setSellerQuery("");
    setGlobalSearch("");
  };

  const onBuy = (b: DiamondBundleVM) => {
    if (isOwned(b.id, b.seller.wallet)) return; // already in your collection
    setBuyTarget(b);
  };

  // The balance/states the buy of the open target draws on (per-bundle: a demo
  // bundle uses the demo balance even under a live grid; a real cNFT uses wallet SOL).
  const buySpend = buyTarget ? spendFor(buyTarget) : null;

  const onBuyConfirm = async () => {
    if (!buyTarget) return;
    await buy(buyTarget); // demo debit, or real on-chain settlement (throws on failure → modal surfaces it)
    vault.fireBurst(TIERS[buyTarget.tier].rgb, 1.3); // confirmed → acquisition celebration
    if (isDiamondsOnchain()) refreshMarket(); // the bought listing leaves the grid
    // Keep buyTarget set: the modal flips to its success state, then closes via onClose.
  };

  return (
    // pt-4 sets the header→nav gap to match the Sigma Terminal (/trenches):
    // the shell bar's mb-3 (12px) + this 16px padding = a 28px bar→nav gap,
    // the same measured spacing the Terminal's row-1→row-2 uses. Padding (not
    // a top margin) so it can't collapse into the shell bar's bottom margin.
    // ⚠️ THE lg+ FLEX CHAIN RUNS THROUGH THIS ELEMENT, and it did not used
    // to. bffde5ad put /diamonds in FIXED_PANE_PREFIXES, so <main> became
    // `lg:h-full lg:min-h-0 lg:flex lg:flex-col lg:overflow-hidden` and the
    // dock-page wrapper inside it `lg:flex-1 lg:min-h-0 lg:flex lg:flex-col`
    // — a definite-height column handed all the way down to here. This root
    // was a plain block div, which SEVERED it: the Collections landing's
    // `lg:flex-1 lg:min-h-0 lg:overflow-y-auto` had nothing to resolve
    // against, so its region took content height, never overflowed, never
    // scrolled, and main's `lg:overflow-hidden` clipped everything below the
    // fold. That is why the 404 bubbles under Featured Artists were
    // unreachable. /feed solves the same problem by melting its wrapper away
    // with `lg:contents`; this view has its own max-width and centring to
    // keep, so it becomes the flex column instead.
    //
    // ⚠️ IT WAS NEVER THE DOCK. The dock <aside> is a SIBLING of <main>
    // (AppShell), every dock overflow region lives inside that aside, and
    // there is no wheel listener anywhere in src/components/dock. Nothing
    // was trapping the wheel — the middle column simply had no scroller.
    <div className="mx-auto max-w-[1600px] pt-4 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      {/* ── The SECOND half of the "tab strip slides sideways" fix ──────────
          The header row is centred on the column, and the column's width is
          `documentElement.clientWidth` minus padding — which SHRINKS by the
          scrollbar's 6px (globals.css sets `::-webkit-scrollbar{width:6px}`)
          whenever the page scrolls. Diamonds/Collections/Auctions all overrun
          the viewport and carry that scrollbar; the Vault tab is fitted by
          VaultFitStage to exactly the viewport, so its scrollbar VANISHES, the
          column widens 1378 -> 1384, and everything centred on it drifts 3px
          right. That was the last 3px of the measured 129px strip jump.
          Reserving the gutter for this route makes the column 1378 on all four
          tabs, so the strip's x is bit-identical everywhere — WITHOUT putting
          scrollbar-gutter on `html` globally, which would take 6px off every
          non-scrolling page in the app (the fixed-pane /feed, /profile and
          /preview shells) and perturb geometry that is explicitly frozen.
          Route-scoped `<style>` is this codebase's own idiom for a page-level
          global rule — see TwoToneTheme, mounted a few lines from here. It
          unmounts with the view, so it cannot leak to another route.
          (Pre-Safari-18.2 ignores scrollbar-gutter and simply degrades to
          today's 3px wobble; the 126px jump above is fixed everywhere.) */}
      {/* ⚠️ THE scrollbar-gutter STYLE THAT SAT HERE IS GONE. Its premise —
          "Diamonds/Collections/Auctions all overrun the viewport and carry
          that scrollbar" — stopped being true when this route became a fixed-
          pane page: `html` never scrolls on ANY tab now, so there is no
          scrollbar to appear or vanish, no 3px column drift to correct, and
          the rule only reserved 6px on a page that cannot use it.
          The 126px half of that measured strip jump is a DIFFERENT fix and is
          still live — it is the header row's reserved 240px search slot
          below, which stays exactly as it is. */}

      {/* ── Header row — ONE persistent CENTERED eyeline on every tab:
          tabs | short search | List, ~30px above the content. ── */}
      {/* lg:shrink-0 — the pinned strip. Without it this row is a flex
          child that can be squeezed by the scrolling region below it. Its
          `justify-center` membership IS its geometry (a measured 126px strip
          jump lives there) — do not otherwise touch this row. */}
      <div className="mb-[30px] flex flex-wrap items-center justify-center gap-3 lg:shrink-0">
        <DiamondMarketTabs value={tab} onChange={selectTab} />
        {/* The global search filters the ACTIVE tab (Collections landing,
            Diamonds grid, Auctions board). The Vault has nothing searchable,
            so the CONTROL still hides there rather than sitting dead — but its
            SLOT is reserved, and that reservation is load-bearing.
            ─────────────────────────────────────────────────────────────────
            ⚠️ THIS ROW IS `justify-center`, SO ITS MEMBERSHIP IS ITS GEOMETRY.
            Unmounting the 240px box (plus one 12px `gap-3`) narrowed the
            centred cluster by 252px, which slid EVERY sibling — including the
            tab strip the user's cursor was sitting on — 126px sideways the
            instant Vault was selected. Measured at 1440x790: the tablist ran
            334.02 on Diamonds/Collections/Auctions and 463.02 on Vault, so a
            second click at the old "The Vault" pill landed on "Collections"
            (verified with elementFromPoint). The strip is SHARED CHROME: it
            must not move when the content under it changes.
            The slot mirrors the label's box exactly (h-11 w-[240px]), so the
            cluster measures 765.95px on all four tabs and the strip never
            moves. Nothing renders inside it on Vault — the reservation is
            whitespace, not a dead control.
            `hidden lg:block` is NOT a hedge, it is the correct domain. The
            reservation is only meaningful while the cluster is ONE flex line;
            once this `flex-wrap` row breaks, the tab strip is alone on line 1
            and is therefore centred identically with or without the search box
            — nothing to hold still. Reserving below the break instead PARKS AN
            EMPTY 240px BOX on line 2 and shoves the lone List button to the
            right edge (measured at 375px: List x 147.8 -> 273.8, which reads as
            a broken header). `lg` is the breakpoint this feature already
            answers to — VaultFitStage's FIT_MIN_W is 1024 and the vault's side
            bubbles are `lg:`-only.
            KNOWN RESIDUAL, stated rather than buried: between the wrap point
            and `lg` the row IS still one line, so the 126px slide survives
            there (measured at 1023px: tablist 125.52 -> 251.52). That band is
            ~828-1023px in the sessionless preview and starts higher in the real
            shell by the left nav's width. It is NOT a regression — it is
            exactly today's behaviour, and it predates VaultFitStage, which does
            not run below 1024 at all (so the Vault keeps the page scrollbar
            like every other tab there and the 3px term below cannot occur).
            Closing it needs a container query on the ROW's own width: a
            viewport breakpoint cannot express it, because the row's available
            width differs between the real shell and this preview host. Left out
            of scope on purpose — the reported bug is desktop (>=1440x790),
            where the strip is now bit-identical on all four tabs. */}
        {tab === "vault" ? (
          <div aria-hidden className="hidden h-11 w-[240px] lg:block" />
        ) : (
          <label className="flex h-11 w-[240px] items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5">
            <Search size={14} className="shrink-0 text-ink-500" />
            <input
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search diamonds…"
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
            />
          </label>
        )}
        {/* Was a single-purpose "List". The marketplace's other two create
            actions had no entry point on this surface, so the button is now
            the three-way menu; "Create Listing" is the same vault.openList
            call it always was. */}
        <MarketplaceCreateMenu
          canCreateAuction={canCreateAuctions}
          onAction={(action) => {
            if (action === "listing") {
              vault.openList(null); // fresh pick, no pre-selection
            } else if (action === "auction") {
              // The auctions board owns the create modal, so hop to the tab
              // and bump the nonce it watches.
              //
              // selectTab, NOT setTab: the ?tab= param is what the dock's
              // default resolver and hasPinnedDockDefault both read. A bare
              // setTab leaves the URL on the previous tab, so a refresh or a
              // shared link bounces back to it, and the Collections dock
              // pinning stays applied while Auctions is on screen.
              selectTab("auctions");
              setAuctionCreateNonce((n) => n + 1);
            } else {
              setCollectionOpen(true);
            }
          }}
        />
      </div>

      {/* Collections — the full landing: Diamonds rail + Collections
          carousel + Collections table + Auctions rail (sample data until
          the Collections backend lands). */}
      {/* ⚠️ THE COLLECTIONS TAB IS THE REDESIGN NOW (founder, 2026-10-10).
          It mounted DiamondsMarketplaceLanding — the pre-redesign landing —
          while the remodelled version lived inline in /preview and was
          fenced off on purpose. Extracted and pointed at the real feed; see
          MarketplaceCollectionsLanding's header for what that cost.

          ⚠️ SCOPED TO THIS TAB. Diamonds, Auctions and Vault are untouched
          by instruction. DiamondsMarketplaceLanding is no longer mounted
          here but is NOT deleted — it is still the only thing that knows how
          to render the Currently Minting carousel and the Auctions rail, and
          removing it is a separate decision. */}
      {tab === "collections" && <MarketplaceCollectionsLanding />}

      {/* ⚠️ ONE SCROLL REGION FOR THE OTHER THREE TABS, not three.
          This route is a fixed-pane page now — `html` never scrolls at lg+
          and `<main>` is `lg:overflow-hidden` — so every tab needs its own
          scroller or its content is simply clipped at the fold. Collections
          is excluded because the landing already owns one internally
          (BleedColumn + its marketplace-scroll-region).

          Deliberately ONE wrapper rather than one per tab: three copies of a
          height chain drift, and this is exactly the class of bug that put
          the 404 bubbles out of reach in the first place.

          ⚠️ NO `no-scrollbar` HERE. The Diamonds browse grid is long and
          wants a visible scrollbar; Collections hides its own, which is that
          design's call and must not spread to the rest of the route.

          VaultFitStage is safe inside this: its measure() already walks
          ancestors adding el.scrollTop, so frameTop stays correct under an
          internal scroller. */}
      {tab !== "collections" && (
        <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">

        {/* Diamonds (default) — the Sigma Diamonds HERO banner sits directly
            above the collectibles browse grid. The Diamonds carousel/rail was
            removed from this tab (round 39, user) — it lives on the Collections
            tab's landing, so the default tab reads hero → browse with no rail. */}
        {tab === "diamonds" && (
          <div className="space-y-10">
            <DiamondHero stats={data.stats} />

            {isDiamondsOnchain() ? (
              <MyListings reloadKey={listingsVersion} onChanged={refreshMarket} />
            ) : null}

            <section className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-lg font-bold text-white lg:text-xl">
                  Browse collectibles
                </h2>
                <span className="text-sm font-semibold text-ink-400">
                  {filtersActive
                    ? `${formatCount(visible.length)} of ${formatCount(total)}`
                    : `${formatCount(total)} listings`}
                </span>
              </div>

              <DiamondBrowseToolbar
                tier={tierFilter}
                onTierChange={setTierFilter}
                query={sellerQuery}
                onQueryChange={setSellerQuery}
                sort={sort}
                onSortChange={setSort}
              />

              {visible.length > 0 ? (
                // Tiers keyed to the ~162px min-content of the card price
                // row inside the nav-flanked column: 5-up needs ~1200px of
                // viewport (lg's 1024 gave ~150px tracks), 6-up needs 1600.
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 min-[1200px]:grid-cols-5 min-[1600px]:grid-cols-6">
                  {visible.map((b) => (
                    <DiamondBundleCard
                      key={b.id}
                      bundle={b}
                      owned={isOwned(b.id, b.seller.wallet)}
                      onBuy={onBuy}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-800 bg-ink-900/40 py-16 text-center">
                  <EmptyMark className="mb-2 lg:hidden" />
                  <span className="text-ink-600 max-lg:hidden">
                    <Gem size={40} />
                  </span>
                  {filtersActive ? (
                    // Filters/search excluded everything → offer a reset.
                    <>
                      <div>
                        <p className="text-sm font-bold text-white">No collectibles match</p>
                        <p className="mt-1 text-[13px] text-ink-400">
                          Try a different tier or clear your search.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="inline-flex h-9 items-center rounded-xl bg-ink-800 px-4 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      >
                        Clear filters
                      </button>
                    </>
                  ) : (
                    // Genuinely empty market (no filters) → no reset CTA.
                    <div>
                      <p className="text-sm font-bold text-white">No collectibles listed yet</p>
                      <p className="mt-1 text-[13px] text-ink-400">
                        Check back soon — the market is just getting started.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === "auctions" && <AuctionsView canCreate={canCreateAuctions} canLoot={canLootAuctions} viewerId={viewerId} search={globalSearch} createNonce={auctionCreateNonce} />}

        {/* ── BAG WORK ── The former /bag-work page, now a tab (founder
            2026-10-11). It sits INSIDE this `tab !== "collections"` wrapper
            deliberately: /diamonds is a fixed-pane route, <main> is
            lg:overflow-hidden and the document never scrolls at lg+, so that
            one wrapper is the only scroll region the non-Collections tabs
            have. A panel mounted as its SIBLING is clipped at the fold with
            no way to reach the rest — the same class of bug that put the 404
            bubbles out of reach.

            `search` is the shared header box, ANDed into the board's own
            filter the way AuctionsView takes it. Keeping that box mounted
            (rather than hiding it on this tab) is what leaves the header
            row's justify-center geometry alone. */}
        {tab === "bagwork" &&
          (bagwork ? (
            <BagWorkPageLayout
              embedded
              search={globalSearch}
              initialAvailable={bagwork.available}
              initialMine={bagwork.mine}
              earners={bagwork.earners}
              highestOpen={bagwork.highestOpen}
              recentPayouts={bagwork.recentPayouts}
              eligibility={bagwork.eligibility}
            />
          ) : (
            /* The dev preview shells mount DiamondsView without a server
               shell, so there is no bagwork payload to render. Say so rather
               than crashing or faking a board. */
            <div className="py-16 text-center text-[13px] text-ink-400">
              Bag Work needs its server data — open it at{" "}
              <span className="font-bold text-ink-300">/diamonds?tab=bagwork</span>.
            </div>
          ))}

        {/* The Vault tab is the one surface that overran the 1440x790 viewport
            (measured: 740px of composition against 602px of column). It is fitted
            by ONE uniform scale — no reflow, no smaller type utilities, no
            dropped rows — exactly the way LiveRoomController fits the dock room.
            See VaultFitStage for the geometry, the `s < 1` containing-block guard
            and the gutter decision. Above ~1000px of viewport height s clamps to
            1 and the transform disappears entirely. */}
        {tab === "vault" && (
          <VaultFitStage>
            <DiamondLeaderboard />
            <DiamondVault
              balance={vault.balance ?? 0}
              cost={vault.cost}
              costTierLabel={vault.costTierLabel}
              onScan={vault.scan}
              onResult={vault.handleResult}
              // Vault win → open the modal pre-selected to the won tier
              onSell={vault.openList}
            />
          </VaultFitStage>
        )}
        </div>
      )}

      {/* Buy flow: SOL debit + ownership + acquisition burst, then an in-modal success
          state. Keyed by listing id so each open is a fresh instance (success resets). */}
      <DiamondBuyModal
        key={buyTarget?.id}
        bundle={buyTarget}
        solBalance={buySpend?.solBalance ?? 0}
        walletConnected={buySpend?.walletConnected ?? true}
        balanceLoading={buySpend?.balanceLoading ?? false}
        feeBufferSol={buySpend?.feeBufferSol ?? 0}
        onConfirm={onBuyConfirm}
        onClose={() => setBuyTarget(null)}
      />
      {/* Create Collection — from the toolbar's "+" menu. Unmounted while
          closed so each open starts from a clean step 1. */}
      {collectionOpen && (
        <CreateCollectionModal onClose={() => setCollectionOpen(false)} />
      )}
      {/* List flow: header "List" button (no pre-select) + a Vault win's "List on Market"
          (pre-selected to the won tier via listTier). */}
      <DiamondListModal
        open={vault.listOpen}
        defaultTier={vault.listTier}
        defaultAssetId={vault.listAssetId}
        onListed={refreshMarket}
        onClose={vault.closeList}
      />
      <DiamondExplosion
        trigger={vault.burst.trigger}
        colorRgb={vault.burst.colorRgb}
        intensity={vault.burst.intensity}
      />
    </div>
  );
}
