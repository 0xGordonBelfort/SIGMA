"use client";

// SigmaFiltersModal — the one Sigma Filters modal both token boards open
// (docs/sigma-filters-design-2026-11-04.md §3.4-§3.9; founder build order
// 2026-11-04: "centered modal, gradient blur behind, warm charcoal and green").
// Axiom's Pulse Filters layout, restyled: header (find, title, chain scope,
// presets 1/2/3, import, export, share, close), the tab strip New Pairs /
// Final Stretch / Migrated / Sigma Contracts / Pre-Launch + Display, the
// keyword row, the section tabs, and one right-aligned green Apply pill.
//
// STAGE 1b (doc §6, founder 2026-11-04). Sigma Contracts is NOT a column: it
// edits the slot's one cross-cutting `contracts` set (Big Red · Gold Standard
// · Bagwork and each contract's own controls), so it has no keyword row and
// no section tabs. Pre-Launch IS a column — its reader is the Communities
// Pre-launch list — and only there the section row leads with its own
// Pre-Launch section, which the tab opens on.
//
// IT EDITS A DRAFT. The draft is a deep copy of the active slot (or of a
// shared link's config) taken at open; nothing reaches the boards until Apply
// writes it with applyConfig — which also turns the master switch on. Display
// settings are the exception: board controls, applied live through setDisplay
// and never part of a preset (§3.6).
//
// IT NEVER FAKES A FIELD. Every field reads its coverage for the CURRENT tab
// from the registry (src/lib/filters/fields.ts): a field no reader of this tab
// can evaluate is disabled with "No data yet" or "Not used on this tab" as
// real text, and accepts no input. The same registry drives the predicate, so
// the modal cannot offer a filter the boards silently ignore.
//
// ⚠️ ORB-TO-DOCK EXEMPTION. This always opens centred, as the founder
// specified. The house useDockOrModal rule (src/components/dock/useDockOrModal.tsx),
// which docks a panel on wide dock routes, deliberately does not apply here.

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  BadgeDollarSign,
  Ban,
  Briefcase,
  Check,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleDollarSign,
  Crown,
  Download,
  Globe,
  LayoutList,
  Link2Off,
  ListChecks,
  LockOpen,
  Music2,
  Radio,
  RotateCcw,
  Search,
  Send,
  Share2,
  Upload,
  X,
} from "lucide-react";
import { PortalRootProvider } from "@/components/nav/PortalRootContext";
import { XLogo } from "@/components/icons/XLogo";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { StockPairChip } from "@/components/launchpad/StockPairChip";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { DEX_VIEWS } from "@/components/launchpad/dexScreenerData";
import { usePeopleSearch } from "@/components/messages/usePeoplePicker";
import {
  CHAIN_SCOPES,
  COMMUNITIES_TAB,
  CONTRACTS,
  CONTRACTS_READERS,
  CONTRACT_PARAM_BY_KEY,
  FIELD_BY_KEY,
  NO_DATA_LABEL,
  PROTOCOLS,
  PROTOCOL_BY_KEY,
  PROTOCOL_KEYS,
  QUOTES,
  SELECTABLE_CONTRACT_KEYS,
  SURFACES,
  contractCoverage,
  contractParamCoverage,
  coverageOnTab,
  fieldsInSection,
  findFilters,
  protocolCoverageOnTab,
  quoteCoverageOnTab,
  quoteLabel,
  sectionTabOf,
  sectionTabsFor,
  type ContractKey,
  type ContractRangeKey,
  type FieldDef,
  type FieldSection,
  type ProtocolKey,
  type RangeFieldKey,
  type SectionTab,
  type TabCoverage,
  type ToggleFieldKey,
} from "@/lib/filters/fields";
import { firstInvalidField } from "@/lib/filters/predicate";
import { CONTRACT_GLYPHS } from "@/lib/launchpad/badges";
import {
  CONTRACTS_TAB,
  CONTRACT_KEYS,
  CONTRACT_LABEL,
  FILTER_LIMITS,
  FILTER_TABS,
  FILTER_TAB_LABEL,
  SLOT_INDEXES,
  activeConfig,
  applyConfig,
  baselineConfig,
  cloneConfig,
  closeSigmaFilters,
  copyIntoSlot,
  countActive,
  countActiveBySection,
  countActiveContracts,
  emptyContracts,
  emptySet,
  exportFile,
  exportFileName,
  getContractRange,
  getRange,
  getSigmaFilters,
  getToggle,
  normalizeKeyword,
  normalizeTwitterHandle,
  parseImport,
  parseSigmaHandleInput,
  resetSlot,
  sameConfig,
  setDisplay,
  shareUrl,
  toggleChip,
  toggleContract,
  useSigmaFilters,
  withAllContracts,
  withContractRange,
  withGoldenHour,
  withRange,
  withToggle,
  type AgeRange,
  type ChainScope,
  type ContractsConfig,
  type FilterConfig,
  type FilterSet,
  type FilterTab,
  type Range,
  type SigmaFiltersModalRequest,
  type SigmaHandleMode,
  type SlotIndex,
  type Surface,
  type TabKey,
} from "@/lib/filters/sigmaFilters";
import { WELL } from "@/lib/ui/surface";
import { cn } from "@/lib/utils";
import { ChainMark, chainScopeName } from "./primitives/ChainMark";
import { ChipGrid } from "./primitives/ChipGrid";
import { ChipInput, type ChipItem, type Suggestion } from "./primitives/ChipInput";
import { FilterChip, ProtocolTile } from "./primitives/FilterChip";
import { ProtocolGlyph, hasProtocolGlyph } from "./primitives/ProtocolGlyph";
import { FilterSwitch } from "./primitives/FilterSwitch";
import { FocusTrap } from "./primitives/FocusTrap";
import { Popover } from "./primitives/Popover";
import { RangeRow } from "./primitives/RangeRow";
import { FieldLabel, SectionHeader, reasonText } from "./primitives/SectionHeader";
import { COUNT_BADGE, FOCUS_RING, GROUP_ACTION, ICON_BTN, INPUT, MICRO_TAG } from "./primitives/styles";
import { VIEW_ICON } from "./viewIcons";

/** A strip tab: the four columns, Sigma Contracts, and Display. */
type ModalTab = FilterTab | "display";

/** A column tab — one with a FilterSet, a keyword row and section tabs. */
const isColumnTab = (t: ModalTab): t is TabKey => t !== "display" && t !== CONTRACTS_TAB;

/** Socials toggles in the founder's order, in Axiom's three rows (4 / 3 / 3). */
const SOCIAL_ROWS: readonly (readonly ToggleFieldKey[])[] = [
  ["socials.dexPaid", "socials.twitter", "socials.website", "socials.telegram"],
  ["socials.tiktok", "socials.atLeastOne", "socials.onlyLive"],
  ["socials.xProfileOnly", "socials.noX", "socials.onlyX"],
];

/** Each toggle chip's glyph: the socials, then the Pre-Launch toggles. */
const TOGGLE_ICON: Partial<Record<ToggleFieldKey, ReactNode>> = {
  "socials.dexPaid": <BadgeDollarSign size={13} />,
  "socials.twitter": <XLogo size={12} />,
  "socials.website": <Globe size={13} />,
  "socials.telegram": <Send size={13} />,
  "socials.tiktok": <Music2 size={13} />,
  "socials.atLeastOne": <Share2 size={13} />,
  "socials.onlyLive": <Radio size={13} />,
  "socials.xProfileOnly": <XLogo size={12} />,
  "socials.noX": <Ban size={13} />,
  "socials.onlyX": <Link2Off size={13} />,
  "prelaunch.openOnly": <LockOpen size={13} />,
  "prelaunch.whitelistOnly": <ListChecks size={13} />,
  "prelaunch.thresholdMet": <CircleCheck size={13} />,
};

const rangeKeysIn = (section: FieldSection) =>
  fieldsInSection(section)
    .filter((f): f is FieldDef & { key: RangeFieldKey } => f.kind === "range")
    .map((f) => f.key);
const AUDIT_RANGES = rangeKeysIn("audit");
const METRIC_RANGES = rangeKeysIn("metrics");
const X_RANGES: readonly RangeFieldKey[] = ["socials.followers", "socials.following", "socials.xReuses"];

/** The Pre-Launch section (doc §6.3): Countdown first, then the campaign's
 *  figures, in registry order; then Open only · Whitelist only · Threshold met. */
const PRELAUNCH_RANGES = rangeKeysIn("prelaunch");
const PRELAUNCH_TOGGLES = fieldsInSection("prelaunch")
  .filter((f): f is FieldDef & { key: ToggleFieldKey } => f.kind === "toggle")
  .map((f) => f.key);

const MAIN_PROTOCOLS = PROTOCOLS.filter((p) => !p.more).map((p) => p.key);
const MORE_PROTOCOLS = PROTOCOLS.filter((p) => p.more).map((p) => p.key);

/** Each contract chip's glyph — the creation picker's (LaunchCreateInline
 *  CONTRACT_OPTIONS), so a trader filters by the mark the creator picked:
 *  Big Red's rose Target IS the board badge (CONTRACT_GLYPHS.bigRed); Gold
 *  Standard's amber Crown; Bagwork's muted Briefcase. No new art. */
const BIG_RED_GLYPH = CONTRACT_GLYPHS.bigRed;
const CONTRACT_ICON: Record<ContractKey, ReactNode> = {
  bigRed: <BIG_RED_GLYPH.icon size={13} aria-hidden className={BIG_RED_GLYPH.cls} />,
  goldStandard: <Crown size={13} aria-hidden className="text-amber-300" />,
  bagwork: <Briefcase size={13} aria-hidden className="text-[#8b938b]" />,
};

/** The surfaces as the Sigma Contracts tab's explanatory line names them. */
const SURFACE_PROSE: Record<Surface, string> = {
  dex: "the DEX board",
  terminal: "the Terminal",
  communities: "the Pre-launch list",
};
const proseList = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
/** "the DEX board and the Terminal" — the boards the set reaches (doc §6.2). */
const CONTRACTS_REACH = proseList(CONTRACTS_READERS.map((s) => SURFACE_PROSE[s]));
/** "the Pre-launch list" — the surfaces that skip it (no contract facts). */
const CONTRACTS_SKIP = proseList(SURFACES.filter((s) => !CONTRACTS_READERS.includes(s)).map((s) => SURFACE_PROSE[s]));

/** A RangeRow's patch as a plain Range patch (contract ranges carry no unit). */
const rangePatch = (p: Partial<AgeRange>): Partial<Range> => ({
  ...(p.min !== undefined && { min: p.min }),
  ...(p.max !== undefined && { max: p.max }),
});

/** Bigger than any real export by far; refused before it is read. */
const MAX_IMPORT_BYTES = 1_000_000;

/** The tab strip's edge fade, px — and the margin a selected tab is kept clear of it. */
const STRIP_FADE = 16;

/** A strip tab at md+. The plate is 720px wide at every md+ width, so the
 *  five filter tabs get ~572px beside Display and Reset, and must fit it
 *  with ALL FIVE counted (doc §6.1: the strip scrolls only below md).
 *  Measured at 1440×900: 13px labels, px-2.5, gap-1 and the stock badge
 *  needed 613px; 12.5px, px-2, a gap-1 badge gap, gap-0.5 between tabs and
 *  a 14px badge need ~552. Below md the strip scrolls and keeps its sizes. */
const STRIP_TAB_MD = "md:gap-1 md:px-2 md:text-[12.5px]";
/** The strip tab's count badge at md+: 14px, not the section badge's 16. */
const STRIP_BADGE_MD = "md:min-w-[14px] md:px-[3px] md:text-[9.5px]";

function sameSet(a: FilterSet, b: FilterSet): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function sameContracts(a: ContractsConfig, b: ContractsConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function SigmaFiltersModal({ request }: { request: SigmaFiltersModalRequest }) {
  const state = useSigmaFilters();
  const uid = useId();
  const titleId = `${uid}-title`;
  const panelId = `${uid}-panel`;
  const sectionPanelId = `${uid}-section`;

  /* ── the draft ── */
  const [draft, setDraft] = useState<FilterConfig>(() =>
    request.sharedConfig ? cloneConfig(request.sharedConfig) : cloneConfig(activeConfig(getSigmaFilters()))
  );
  const [pendingSlot, setPendingSlot] = useState<SlotIndex>(() => getSigmaFilters().active);
  const shared = request.sharedConfig !== undefined;

  /* ── navigation ── */
  // `request.tab` is always the opener's column; `startOn` may open the
  // modal on Sigma Contracts instead, and Sigma Contracts and Display both
  // fall back to the last column for the set they leave alone.
  const [tab, setTab] = useState<ModalTab>(request.startOn ?? request.tab);
  const [lastColumnTab, setLastColumnTab] = useState<TabKey>(request.tab);
  // The Pre-Launch tab opens on its own section (doc §6.3).
  const [section, setSection] = useState<SectionTab>(request.tab === COMMUNITIES_TAB ? "prelaunch" : "protocols");
  const [showMore, setShowMore] = useState(false);
  const columnTab: TabKey = isColumnTab(tab) ? tab : lastColumnTab;
  const set = draft.sets[columnTab];
  const sectionTabs = sectionTabsFor(columnTab);
  // A section this column does not show (Pre-Launch, after a jump) falls back
  // to the column's first.
  const activeSection: SectionTab = sectionTabs.some((s) => s.key === section) ? section : sectionTabs[0].key;

  /* ── overlays ── */
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [chainOpen, setChainOpen] = useState(false);
  const [slotMenu, setSlotMenu] = useState<SlotIndex | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  /** The field the body scrolls to (a Find match, or the field blocking Apply). */
  const [spot, setSpot] = useState<string | null>(null);

  /* ── Sigma Handles input ── */
  const [handleMode, setHandleMode] = useState<SigmaHandleMode>("include");
  const [handleQuery, setHandleQuery] = useState("");

  /* ── refs ── */
  const layerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const plateRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const chainBtnRef = useRef<HTMLButtonElement>(null);
  const slotRefs = useRef<Array<HTMLButtonElement | null>>([null, null, null]);
  const slotAnchorRef = useRef<HTMLButtonElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const findBtnRef = useRef<HTMLButtonElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const scrimDown = useRef(false);
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);

  /* ── motion: backdrop fades, plate scales .97 → 1 (fade only when reduced) ── */
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(id);
  }, []);

  /* ── derived ── */
  const committed = state.slots[pendingSlot];
  const dirty = !sameConfig(draft, committed);
  const invalid = useMemo(() => firstInvalidField(draft), [draft]);
  const findMatches = useMemo(() => (findOpen ? findFilters(findQuery) : []), [findOpen, findQuery]);
  const highlightKeys = useMemo(() => {
    const s = new Set<string>(findMatches.map((m) => m.key));
    if (spot) s.add(spot);
    return s;
  }, [findMatches, spot]);
  const hi = (key: string) => highlightKeys.has(key);

  // The draft as of the LAST WRITE, ahead of React's render. A pasted
  // "a, b, c" adds three chips in one handler, and each must be checked
  // (duplicates) against the ones just added — the render's `set` is stale.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const updateSet = (fn: (s: FilterSet) => FilterSet) => {
    const d = draftRef.current;
    const next = { ...d, sets: { ...d.sets, [columnTab]: fn(d.sets[columnTab]) } };
    draftRef.current = next;
    setDraft(next);
  };
  const latestSet = () => draftRef.current.sets[columnTab];
  /** The Sigma Contracts set — the slot's one, whatever column is open. */
  const updateContracts = (fn: (c: ContractsConfig) => ContractsConfig) => {
    const d = draftRef.current;
    const next = { ...d, contracts: fn(d.contracts) };
    draftRef.current = next;
    setDraft(next);
  };

  // Each ChipInput keeps its own half-typed text (and a refused paste's
  // leftover, with its error). It is keyed to the set it edits, so a
  // leftover never follows the user to another tab or a loaded preset,
  // import or reset — where the next keystroke would add it.
  const [inputGen, setInputGen] = useState(0);
  const freshInputs = () => setInputGen((g) => g + 1);
  const chipInputKey = `${columnTab}:${inputGen}`;

  /* ── closing ── */
  const close = () => closeSigmaFilters();
  const requestClose = () => {
    if (dirty) setConfirmDiscard(true);
    else close();
  };
  // Back from the confirm (Keep editing, or Esc), focus lands on Close: the
  // confirm group has unmounted and dropped focus to <body>. Focus the user
  // moved into a field meanwhile is left there.
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (confirmDiscard) keepEditingRef.current?.focus();
    else if (wasConfirming.current) {
      const a = document.activeElement;
      if (!a || a === document.body) (closeBtnRef.current ?? plateRef.current)?.focus();
    }
    wasConfirming.current = confirmDiscard;
  }, [confirmDiscard]);

  // Focus rescue, after every render. A control that disables itself on
  // click (Sigma only, Select All, Reset) leaves focus on a disabled element
  // the browser then drops to <body> — outside the dialog, where Esc never
  // reaches it and a screen reader loses its place. Put it on the plate.
  useEffect(() => {
    const plate = plateRef.current;
    const a = document.activeElement as HTMLElement | null;
    if (!plate) return;
    if (!a || a === document.body || (plate.contains(a) && a.matches(":disabled"))) {
      plate.focus({ preventScroll: true });
    }
  });

  /* ── scroll a spotted field into view once its section has rendered ── */
  useEffect(() => {
    if (!spot) return;
    const el = plateRef.current?.querySelector<HTMLElement>(`[data-filter-key="${CSS.escape(spot)}"]`);
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [spot, section, tab, showMore]);

  // Find and the Apply gate's "show me" both land here. A spot from the Apply
  // gate fades after a moment; Find's highlights last while Find is open.
  useEffect(() => {
    if (!spot || findOpen) return;
    const t = window.setTimeout(() => setSpot(null), 1600);
    return () => window.clearTimeout(t);
  }, [spot, findOpen]);

  // `targetTab`: the strip tab the control lives on (a Pre-Launch field, a
  // Sigma Contracts control, the tab blocking Apply); else the open column.
  const jumpTo = (key: string, sectionTab: SectionTab | null, targetTab?: FilterTab) => {
    selectTab(targetTab ?? columnTab);
    if (sectionTab) setSection(sectionTab);
    if (key.startsWith("protocols.")) {
      const p = key.slice("protocols.".length);
      if (MORE_PROTOCOLS.includes(p as ProtocolKey)) setShowMore(true);
    }
    setSpot(key);
  };

  /* ── find a filter ── */
  const openFind = () => {
    setFindOpen(true);
    setFindQuery("");
    setFindIndex(0);
    window.requestAnimationFrame(() => findRef.current?.focus());
  };
  const closeFind = () => {
    const a = document.activeElement;
    setFindOpen(false);
    setFindQuery("");
    setSpot(null);
    // The find field unmounts; if focus was in it (or already lost), keep it
    // inside the dialog so the next Esc still reaches it. Focus in any other
    // field stays where the user put it.
    if (!a || a === document.body || a === findRef.current) findBtnRef.current?.focus();
  };
  const onFindChange = (q: string) => {
    setFindQuery(q);
    setFindIndex(0);
    const first = findFilters(q)[0];
    if (first) jumpTo(first.key, first.tab, first.modalTab);
    else setSpot(null);
  };
  const stepFind = (dir: 1 | -1) => {
    if (findMatches.length === 0) return;
    const i = (findIndex + dir + findMatches.length) % findMatches.length;
    setFindIndex(i);
    const m = findMatches[i];
    jumpTo(m.key, m.tab, m.modalTab);
  };

  /* ── tabs ── */
  const selectTab = (t: ModalTab) => {
    setTab(t);
    if (!isColumnTab(t) || t === tab) return;
    setLastColumnTab(t);
    // Pre-Launch opens on its own section, which no other column shows.
    if (t === COMMUNITIES_TAB) setSection("prelaunch");
    else if (section === "prelaunch") setSection("protocols");
  };

  // The five filter tabs scroll on a phone (doc §6.1); Display sits outside
  // the scroller, pinned right. Keep the selected tab in view — clear of the
  // edge fade — by scrolling THE STRIP only (scrollIntoView would also move
  // the plate, which is overflow-hidden but still scrollable). Not only on a
  // tab change: the open tab widens when its first filter adds a count badge,
  // and the strip narrows on resize, so the clamp re-runs whenever either
  // one's size changes. Never on scroll, so a swipe is not fought.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const el = document.getElementById(`${uid}-tab-${tab}`);
    if (!strip || !el || !strip.contains(el)) return;
    const keepInView = () => {
      const s = strip.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (r.left < s.left + STRIP_FADE) strip.scrollLeft -= s.left + STRIP_FADE - r.left;
      else if (r.right > s.right - STRIP_FADE) strip.scrollLeft += r.right - (s.right - STRIP_FADE);
    };
    keepInView();
    const ro = new ResizeObserver(keepInView);
    ro.observe(el);
    ro.observe(strip);
    return () => ro.disconnect();
  }, [tab, uid]);
  // Fade an edge only while there is more strip beyond it, so a cut-off tab
  // reads as "scroll for more" and an unclipped strip is not faded at all.
  // Re-measured after every render (a count badge widens a tab) and on
  // scroll and resize.
  const [stripEdges, setStripEdges] = useState({ left: false, right: false });
  const measureStrip = () => {
    const el = stripRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setStripEdges((p) => (p.left === left && p.right === right ? p : { left, right }));
  };
  const measureStripRef = useRef(measureStrip);
  measureStripRef.current = measureStrip;
  useEffect(() => measureStripRef.current());
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const on = () => measureStripRef.current();
    el.addEventListener("scroll", on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", on);
      ro.disconnect();
    };
  }, []);

  /* ── presets ── */
  const loadSlot = (i: SlotIndex) => {
    setPendingSlot(i);
    setDraft(cloneConfig(getSigmaFilters().slots[i]));
    freshInputs();
  };
  const clearPress = () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const openSlotMenu = (i: SlotIndex) => {
    slotAnchorRef.current = slotRefs.current[i];
    setSlotMenu(i);
  };

  /* ── import / export / share ── */
  const onImportFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      flashItemToast("That file is too large to be a Sigma Filters export.");
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      flashItemToast("Couldn't read that file.");
      return;
    }
    const r = parseImport(text);
    if (!r.ok) {
      flashItemToast(r.error);
      return;
    }
    setDraft(r.config);
    freshInputs();
    flashItemToast("Filters imported. Apply to use them.");
  };

  // Export and Share carry slots[active] — the configuration in use, which
  // passed the Apply gate — not the draft (doc §3.7). A draft can be invalid
  // (min above max) or a pending slot never applied, and a recipient's Apply
  // would stay blocked on a field they never touched.
  const inUse = () => activeConfig(getSigmaFilters());
  const unappliedNote = () => (sameConfig(draft, inUse()) ? "" : " Unapplied edits aren't included.");

  const onExport = () => {
    const note = unappliedNote();
    const blob = new Blob([exportFile(inUse())], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    if (note) flashItemToast(`Exported the filters in use.${note}`);
  };

  const onShare = async () => {
    // The FRAGMENT, never a query parameter: a fragment never reaches a
    // server, so filter contents stay out of request logs (doc §3.7). The
    // board's own ?tab= is kept — the Terminal is /launchpad?tab=multidex,
    // and a bare /launchpad lands on the DEX tab, which in production is the
    // "coming online" placeholder with no Filter button to open the link.
    // Every other param (token=, v2=, create=, …) opens an unrelated panel
    // and stays behind.
    const note = unappliedNote();
    const tabParam = /[?&](tab=[^&]*)/.exec(window.location.search)?.[1];
    const url = shareUrl(
      inUse(),
      `${window.location.origin}${window.location.pathname}${tabParam ? `?${tabParam}` : ""}`
    );
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Sigma Filters", url });
        // After the sheet, not before: on a phone the sheet covers the toast.
        if (note) flashItemToast(`Shared the filters in use.${note}`);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Anything else (no share target, permission) falls back to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      flashItemToast(`Link copied${note ? `.${note}` : ""}`);
    } catch {
      flashItemToast("Couldn't copy the link");
    }
  };

  /* ── apply ── */
  const goToInvalid = () => {
    if (!invalid) return;
    // A Sigma Contracts control has no section row: its tab is the page.
    if (invalid.tab === CONTRACTS_TAB) jumpTo(invalid.key, null, CONTRACTS_TAB);
    else jumpTo(invalid.key, sectionTabOf(invalid.section), invalid.tab);
  };
  const apply = () => {
    if (invalid) {
      goToInvalid();
      return;
    }
    applyConfig(pendingSlot, draft);
    close();
  };

  /* ── keyboard: Esc peels one layer at a time ── */
  // Newest layer first: the discard confirm can only open over an open Find.
  const peel = () => {
    if (confirmDiscard) setConfirmDiscard(false);
    else if (findOpen) closeFind();
    else requestClose();
  };
  const peelRef = useRef(peel);
  peelRef.current = peel;
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // An Esc that cancels an input method's candidate (CJK) belongs to the
    // composition, not to the dialog.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    peel();
  };
  // Backstop: an Esc pressed while focus is OUTSIDE the dialog (on <body>,
  // before the focus rescue has run) never reaches the handler above.
  useEffect(() => {
    const onDocKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const a = document.activeElement;
      if (a && dialogRef.current?.contains(a)) return;
      e.preventDefault();
      peelRef.current();
    };
    document.addEventListener("keydown", onDocKey);
    return () => document.removeEventListener("keydown", onDocKey);
  }, []);

  const tabKeyNav = <T extends string>(
    e: React.KeyboardEvent<HTMLButtonElement>,
    order: readonly T[],
    current: T,
    select: (t: T) => void,
    idFor: (t: T) => string
  ) => {
    const i = order.indexOf(current);
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (i + 1) % order.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + order.length) % order.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = order.length - 1;
    if (next === null) return;
    e.preventDefault();
    select(order[next]);
    document.getElementById(idFor(order[next]))?.focus();
  };

  /* ── field renderers ── */
  const rangeRow = (key: RangeFieldKey) => (
    <RangeRow
      key={key}
      field={FIELD_BY_KEY[key]}
      value={getRange(set, key)}
      coverage={coverageOnTab(key, columnTab)}
      onChange={(patch) => updateSet((s) => withRange(s, key, patch))}
      highlighted={hi(key)}
    />
  );

  const toggleChipFor = (key: ToggleFieldKey) => {
    const f = FIELD_BY_KEY[key];
    const cov = coverageOnTab(key, columnTab);
    return (
      <FilterChip
        key={key}
        block
        centered
        label={f.label}
        icon={TOGGLE_ICON[key]}
        pressed={getToggle(set, key)}
        onToggle={() => updateSet((s) => withToggle(s, key, !getToggle(s, key)))}
        disabled={!cov.enabled}
        reason={reasonText(cov)}
        title={cov.enabled ? cov.tags.join(" · ") : undefined}
        filterKey={key}
        highlighted={hi(key)}
      />
    );
  };

  /** One labelled on/off row: its label (the Find / Apply-gate spot), this
   *  tab's coverage tag or why it is disabled, and the switch — Hide
   *  dev-sold, Golden Hour set. */
  const switchRow = (o: {
    filterKey: string;
    label: string;
    name: string;
    cov: TabCoverage;
    checked: boolean;
    onChange: (on: boolean) => void;
    whyId: string;
  }) => (
    <div className="flex items-center justify-between gap-3 rounded-lg px-1 py-1.5">
      <span className="min-w-0">
        <span
          data-filter-key={o.filterKey}
          className={cn(
            "rounded px-0.5 text-[12px] font-semibold",
            o.cov.enabled ? "text-[#c9d1c9]" : "text-[#8b938b]",
            hi(o.filterKey) && "bg-green-500/15 text-green-200 ring-2 ring-green-400/50"
          )}
        >
          {o.label}
        </span>
        <span id={o.whyId} className={cn(MICRO_TAG, "ml-2")}>
          {reasonText(o.cov) ?? o.cov.tags.join(" · ")}
        </span>
      </span>
      <FilterSwitch
        checked={o.checked}
        onChange={o.onChange}
        ariaLabel={o.name}
        describedBy={o.whyId}
        disabled={!o.cov.enabled}
      />
    </div>
  );

  /* ── keyword row ── */
  const keywordField = (which: "include" | "exclude") => {
    const key = which === "include" ? "keywords.include" : "keywords.exclude";
    const f = FIELD_BY_KEY[key];
    const cov = coverageOnTab(key, columnTab);
    const list = set.keywords[which];
    const inputId = `${uid}-kw-${which}`;
    return (
      <div className="min-w-0">
        <FieldLabel
          label={f.label}
          htmlFor={inputId}
          coverage={cov}
          filterKey={key}
          highlighted={hi(key)}
          reasonId={`${inputId}-why`}
        />
        <ChipInput
          key={chipInputKey}
          inputId={inputId}
          ariaLabel={f.name}
          describedBy={`${inputId}-why`}
          disabled={!cov.enabled}
          cap={FILTER_LIMITS.keywords}
          placeholder="Type a keyword, press Enter"
          chips={list.map((k) => ({ key: k.toLowerCase(), text: k, variant: which }))}
          onAdd={(raw) => {
            const k = normalizeKeyword(raw);
            if (!k) return "Type a keyword.";
            if (latestSet().keywords[which].some((x) => x.toLowerCase() === k.toLowerCase())) return "Already added.";
            updateSet((s) => ({ ...s, keywords: { ...s.keywords, [which]: [...s.keywords[which], k] } }));
            return null;
          }}
          onRemove={(lower) =>
            updateSet((s) => ({
              ...s,
              keywords: { ...s.keywords, [which]: s.keywords[which].filter((x) => x.toLowerCase() !== lower) },
            }))
          }
        />
      </div>
    );
  };

  /* ── Sigma Handles ── */
  const handleQ = handleQuery.trim().replace(/^@+/, "");
  const sigmaCov = coverageOnTab("socials.sigmaHandles", columnTab);
  const { results: people } = usePeopleSearch(sigmaCov.enabled && handleQ ? handleQ : "");
  const handleSuggestions = useMemo<Suggestion[]>(() => {
    const taken = new Set(set.socials.sigmaHandles.map((c) => c.handle));
    const out: Suggestion[] = [];
    for (const p of people) {
      const parsed = parseSigmaHandleInput(p.username ?? "");
      if (!parsed.ok || taken.has(parsed.handle)) continue;
      out.push({ value: parsed.handle, label: `@${parsed.handle}`, sub: p.displayName });
      if (out.length === 6) break;
    }
    return out;
  }, [people, set.socials.sigmaHandles]);

  const addSigmaHandle = (raw: string): string | null => {
    const parsed = parseSigmaHandleInput(raw);
    if (!parsed.ok) return parsed.error;
    const existing = latestSet().socials.sigmaHandles.find((c) => c.handle === parsed.handle);
    if (existing) {
      return existing.mode === handleMode
        ? "Already added."
        : `@${parsed.handle} is already ${existing.mode === "include" ? "included" : "excluded"} — click its @ to flip it.`;
    }
    const mode = handleMode;
    updateSet((s) => ({
      ...s,
      socials: { ...s.socials, sigmaHandles: [...s.socials.sigmaHandles, { handle: parsed.handle, mode }] },
    }));
    setHandleQuery("");
    return null;
  };

  /* ── sections ── */
  const protocolChip = (k: ProtocolKey) => {
    const p = PROTOCOL_BY_KEY[k];
    const cov = protocolCoverageOnTab(k, columnTab);
    const on = set.protocols === "all" || set.protocols.includes(k);
    return (
      <FilterChip
        key={k}
        label={p.label}
        icon={
          k === "sigma" ? (
            <span aria-hidden className="inline-flex">
              <SigmaMark size={16} />
            </span>
          ) : hasProtocolGlyph(k) ? (
            <ProtocolGlyph protocol={k} />
          ) : (
            <ProtocolTile color={p.color} label={p.label} />
          )
        }
        // Only the twelve Axiom-grid venues (the ones with a drawn glyph) wear
        // their own colour; Sigma and the Show-more venues (Four.meme, Meteora
        // DBC, Other DEX, Unknown venue) keep the house green pressed state.
        tone={hasProtocolGlyph(k) ? p.color : undefined}
        pressed={on}
        onToggle={() => updateSet((s) => ({ ...s, protocols: toggleChip(s.protocols, k, PROTOCOL_KEYS) }))}
        disabled={!cov.enabled}
        reason={reasonText(cov)}
        title={cov.enabled ? cov.tags.join(" · ") : undefined}
        filterKey={`protocols.${k}`}
        highlighted={hi(`protocols.${k}`)}
      />
    );
  };

  const protocolsSelected = set.protocols === "all" ? PROTOCOL_KEYS.length : set.protocols.length;
  const sigmaOnly = set.protocols !== "all" && set.protocols.length === 1 && set.protocols[0] === "sigma";
  const quotesNone = set.quotes !== "all" && set.quotes.length === 0;
  const nativeScope: ChainScope = draft.scope === "all" ? "solana" : draft.scope;
  // A chip group's NARROWING bulk action (Unselect All, Sigma only) is off on
  // a tab where none of its chips is covered — Quote Tokens on Pre-Launch,
  // whose list has no pool quote: it would set a constraint no reader of the
  // tab can apply. Select All only clears, so it stays.
  const noChipCovered = (covs: TabCoverage[]) => covs.every((c) => !c.enabled);
  const protocolsUncovered = noChipCovered(PROTOCOL_KEYS.map((k) => protocolCoverageOnTab(k, columnTab)));
  const quotesUncovered = noChipCovered(QUOTES.map((q) => quoteCoverageOnTab(q.key, columnTab)));

  const protocolsSection = (
    <div className="space-y-4">
      <ChipGrid
        label="Protocols"
        badge={`${protocolsSelected}/${PROTOCOL_KEYS.length}`}
        filterKey="protocols"
        highlighted={hi("protocols")}
        actions={
          <>
            {/* Today's "Sigma launches only" (DexScreener.tsx:2511), one click as before. */}
            <button
              type="button"
              className={GROUP_ACTION}
              disabled={sigmaOnly || protocolsUncovered}
              onClick={() => updateSet((s) => ({ ...s, protocols: ["sigma"] }))}
            >
              Sigma only
            </button>
            <button
              type="button"
              className={GROUP_ACTION}
              disabled={set.protocols === "all"}
              onClick={() => updateSet((s) => ({ ...s, protocols: "all" }))}
            >
              Select All
            </button>
          </>
        }
        more={MORE_PROTOCOLS.map(protocolChip)}
        moreCount={MORE_PROTOCOLS.length}
        moreSelected={
          set.protocols === "all"
            ? MORE_PROTOCOLS.length
            : MORE_PROTOCOLS.filter((k) => (set.protocols as ProtocolKey[]).includes(k)).length
        }
        showMore={showMore}
        onShowMore={setShowMore}
      >
        {MAIN_PROTOCOLS.map(protocolChip)}
      </ChipGrid>

      <ChipGrid
        label="Quote Tokens"
        filterKey="quotes"
        highlighted={hi("quotes")}
        actions={
          quotesNone ? (
            <button type="button" className={GROUP_ACTION} onClick={() => updateSet((s) => ({ ...s, quotes: "all" }))}>
              Select All
            </button>
          ) : (
            <button
              type="button"
              className={GROUP_ACTION}
              disabled={quotesUncovered}
              onClick={() => updateSet((s) => ({ ...s, quotes: [] }))}
            >
              Unselect All
            </button>
          )
        }
      >
        {QUOTES.map((q) => {
          const cov = quoteCoverageOnTab(q.key, columnTab);
          const on = set.quotes === "all" || set.quotes.includes(q.key);
          const icon =
            q.key === "sol" ? (
              <ChainMark scope={nativeScope} size={16} />
            ) : q.key === "stock" ? (
              <span aria-hidden className="inline-flex">
                <StockPairChip variant="glyph" size={13} />
              </span>
            ) : q.key === "other" ? (
              <CircleDashed size={13} aria-hidden />
            ) : (
              <CircleDollarSign size={13} aria-hidden className={q.key === "usdt" ? "text-emerald-300" : "text-[#c9d1c9]"} />
            );
          return (
            <FilterChip
              key={q.key}
              label={quoteLabel(q.key, draft.scope)}
              icon={icon}
              pressed={on}
              onToggle={() =>
                updateSet((s) => ({ ...s, quotes: toggleChip(s.quotes, q.key, QUOTES.map((x) => x.key)) }))
              }
              disabled={!cov.enabled}
              reason={reasonText(cov)}
              title={cov.enabled ? cov.tags.join(" · ") : undefined}
              filterKey={`quotes.${q.key}`}
              highlighted={hi(`quotes.${q.key}`)}
            />
          );
        })}
      </ChipGrid>
    </div>
  );

  const auditSection = (
    <div className={cn(WELL, "p-3")}>
      <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">{AUDIT_RANGES.map(rangeRow)}</div>
      {/* Carried over from the Terminal's checkbox (doc §3.10). Off until
          Stage 2 computes soldAgoMinutes — today it did nothing on live data. */}
      <div className="mt-3">
        {switchRow({
          filterKey: "audit.hideDevSold",
          label: FIELD_BY_KEY["audit.hideDevSold"].label,
          name: FIELD_BY_KEY["audit.hideDevSold"].name,
          cov: coverageOnTab("audit.hideDevSold", columnTab),
          checked: set.audit.hideDevSold,
          onChange: (on) => updateSet((s) => withToggle(s, "audit.hideDevSold", on)),
          whyId: `${uid}-devsold-why`,
        })}
      </div>
    </div>
  );

  /* ── Pre-Launch section (doc §6.3): only on the Pre-Launch tab, first ── */
  const prelaunchSection = (
    <div data-testid="sigma-filters-prelaunch" className="space-y-4">
      <div className={cn(WELL, "p-3")}>
        {/* Countdown is time LEFT in the airdrop window, re-evaluated as the
            list's clock runs; it defaults to hours. */}
        <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">{PRELAUNCH_RANGES.map(rangeRow)}</div>
      </div>
      {/* Open only ↔ Whitelist only switch each other off (withToggle). */}
      <div className={cn(WELL, "grid grid-cols-2 gap-2 p-3 md:grid-cols-3")}>{PRELAUNCH_TOGGLES.map(toggleChipFor)}</div>
    </div>
  );

  const metricsSection = (
    <div className={cn(WELL, "p-3")}>
      <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">{METRIC_RANGES.map(rangeRow)}</div>
    </div>
  );

  const twCov = coverageOnTab("socials.twitterHandles", columnTab);
  const twId = `${uid}-tw`;
  const sigmaId = `${uid}-sigma`;
  const reusedCov = coverageOnTab("socials.hideReusedX", columnTab);
  const reusedId = `${uid}-reused`;

  const socialsSection = (
    <div className="space-y-4">
      <div className={cn(WELL, "space-y-2 p-3")}>
        {SOCIAL_ROWS.map((row, i) => (
          <div key={i} className={cn("grid grid-cols-2 gap-2", row.length === 4 ? "md:grid-cols-4" : "md:grid-cols-3")}>
            {row.map(toggleChipFor)}
          </div>
        ))}
      </div>

      <div className={cn(WELL, "space-y-3 p-3")}>
        <div>
          <FieldLabel
            label={FIELD_BY_KEY["socials.twitterHandles"].label}
            htmlFor={twId}
            coverage={twCov}
            filterKey="socials.twitterHandles"
            highlighted={hi("socials.twitterHandles")}
            reasonId={`${twId}-why`}
            extra={
              <span className={cn(MICRO_TAG, "tabular-nums")}>
                {set.socials.twitterHandles.length}/{FILTER_LIMITS.twitterHandles}
              </span>
            }
          />
          <ChipInput
            key={chipInputKey}
            inputId={twId}
            ariaLabel={FIELD_BY_KEY["socials.twitterHandles"].name}
            describedBy={`${twId}-why`}
            disabled={!twCov.enabled}
            cap={FILTER_LIMITS.twitterHandles}
            placeholder="Type a handle, press Enter"
            chips={set.socials.twitterHandles.map((h) => ({ key: h, text: `@${h}`, variant: "include" as const }))}
            onAdd={(raw) => {
              const h = normalizeTwitterHandle(raw);
              if (!h) return "X handles are 1–15 letters, numbers or underscores.";
              if (latestSet().socials.twitterHandles.includes(h)) return "Already added.";
              updateSet((s) => ({ ...s, socials: { ...s.socials, twitterHandles: [...s.socials.twitterHandles, h] } }));
              return null;
            }}
            onRemove={(h) =>
              updateSet((s) => ({
                ...s,
                socials: { ...s.socials, twitterHandles: s.socials.twitterHandles.filter((x) => x !== h) },
              }))
            }
          />
        </div>

        {/* Sigma Handles (founder insert): typed @handles become include or
            exclude chips. Same chip component and variants as the keyword
            inputs, so an include chip reads exactly like a Search chip. */}
        <div>
          <FieldLabel
            label={FIELD_BY_KEY["socials.sigmaHandles"].label}
            htmlFor={sigmaId}
            coverage={sigmaCov}
            filterKey="socials.sigmaHandles"
            highlighted={hi("socials.sigmaHandles")}
            reasonId={`${sigmaId}-why`}
            extra={
              <span className={cn(MICRO_TAG, "tabular-nums")}>
                {set.socials.sigmaHandles.length}/{FILTER_LIMITS.sigmaHandles}
              </span>
            }
          />
          <ChipInput
            key={chipInputKey}
            inputId={sigmaId}
            ariaLabel={`${FIELD_BY_KEY["socials.sigmaHandles"].name} to ${handleMode}`}
            describedBy={`${sigmaId}-why`}
            disabled={!sigmaCov.enabled}
            cap={FILTER_LIMITS.sigmaHandles}
            placeholder="Type an @handle, press Enter"
            splitOnComma
            leading={
              <span
                role="group"
                aria-label="Add handles as"
                className="inline-flex h-6 shrink-0 items-center rounded-md bg-[#0e100e] p-0.5"
              >
                {(["include", "exclude"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={handleMode === m}
                    disabled={!sigmaCov.enabled}
                    onClick={() => setHandleMode(m)}
                    className={cn(
                      "h-5 rounded px-1.5 text-[11px] font-bold transition disabled:cursor-not-allowed",
                      FOCUS_RING,
                      handleMode === m
                        ? m === "include"
                          ? "bg-green-500/20 text-green-300"
                          : "bg-rose-500/15 text-rose-300"
                        : "text-[#8b938b] hover:text-white"
                    )}
                  >
                    {m === "include" ? "Include" : "Exclude"}
                  </button>
                ))}
              </span>
            }
            chips={set.socials.sigmaHandles.map(
              (c): ChipItem => ({
                key: c.handle,
                text: c.handle,
                variant: c.mode,
                glyph: c.mode === "include" ? "@" : "−@",
              })
            )}
            onAdd={addSigmaHandle}
            onPickSuggestion={addSigmaHandle}
            onRemove={(h) =>
              updateSet((s) => ({
                ...s,
                socials: { ...s.socials, sigmaHandles: s.socials.sigmaHandles.filter((c) => c.handle !== h) },
              }))
            }
            onFlip={(h) =>
              updateSet((s) => ({
                ...s,
                socials: {
                  ...s.socials,
                  sigmaHandles: s.socials.sigmaHandles.map((c) =>
                    c.handle === h ? { ...c, mode: c.mode === "include" ? "exclude" : "include" } : c
                  ),
                },
              }))
            }
            suggestions={handleSuggestions}
            onQueryChange={setHandleQuery}
          />
        </div>
      </div>

      <div className={cn(WELL, "p-3")}>
        <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
          {X_RANGES.map(rangeRow)}
          {/* Hide reused X: a switch with its "Above" threshold (blank reads 0,
              as in Axiom). The field is enabled only once the switch is on. */}
          <div className="min-w-0">
            <FieldLabel
              label={FIELD_BY_KEY["socials.hideReusedX"].label}
              htmlFor={`${reusedId}-above`}
              coverage={reusedCov}
              filterKey="socials.hideReusedX"
              highlighted={hi("socials.hideReusedX")}
              reasonId={`${reusedId}-why`}
            />
            <div className="flex h-8 items-center gap-2">
              <FilterSwitch
                checked={set.socials.hideReusedX.on}
                onChange={(on) =>
                  updateSet((s) => ({ ...s, socials: { ...s.socials, hideReusedX: { ...s.socials.hideReusedX, on } } }))
                }
                ariaLabel={FIELD_BY_KEY["socials.hideReusedX"].name}
                describedBy={`${reusedId}-why`}
                disabled={!reusedCov.enabled}
              />
              <span className={cn("text-[11.5px] font-semibold text-[#8b938b]", !reusedCov.enabled && "opacity-40")}>
                Above
              </span>
              <input
                id={`${reusedId}-above`}
                value={set.socials.hideReusedX.above}
                onChange={(e) =>
                  updateSet((s) => ({
                    ...s,
                    socials: { ...s.socials, hideReusedX: { ...s.socials.hideReusedX, above: e.target.value } },
                  }))
                }
                placeholder="0"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Hide reused X above"
                aria-describedby={`${reusedId}-why`}
                disabled={!reusedCov.enabled || !set.socials.hideReusedX.on}
                className={INPUT}
              />
            </div>
          </div>
          {rangeRow("socials.xRenames")}
        </div>
      </div>
    </div>
  );

  /* ── Sigma Contracts tab (doc §6.2): the slot's one cross-cutting set ── */
  const contracts = draft.contracts;
  // Only "all" (Select All) lights Bagwork: a pick never collapses to "all",
  // so Big Red + Gold Standard reads 2/3 with Bagwork dark — "launches with a
  // Sigma contract" — and stays apart from "all" on sight.
  const contractPicked = (k: ContractKey) =>
    contracts.pick === "all" || (SELECTABLE_CONTRACT_KEYS.includes(k) && contracts.pick.includes(k));
  const contractsSelected = CONTRACT_KEYS.filter(contractPicked).length;

  const contractRangeRow = (key: ContractRangeKey) => {
    const p = CONTRACT_PARAM_BY_KEY[key];
    const id = `contracts.${key}`;
    return (
      <RangeRow
        field={{ key: id, label: p.label, name: p.name, unit: p.unit }}
        value={getContractRange(contracts, key)}
        coverage={contractParamCoverage(key)}
        onChange={(patch) => updateContracts((c) => withContractRange(c, key, rangePatch(patch)))}
        highlighted={hi(id)}
      />
    );
  };

  const contractChip = (k: ContractKey) => {
    const cov = contractCoverage(k);
    return (
      <FilterChip
        key={k}
        label={CONTRACT_LABEL[k]}
        icon={CONTRACT_ICON[k]}
        pressed={contractPicked(k)}
        onToggle={() => updateContracts((c) => toggleContract(c, k))}
        disabled={!cov.enabled}
        reason={reasonText(cov)}
        title={cov.enabled ? cov.tags.join(" · ") : undefined}
        filterKey={`contracts.${k}`}
        highlighted={hi(`contracts.${k}`)}
      />
    );
  };

  /** Each contract's own controls, which narrow only that contract's rows. */
  const contractControls = (k: ContractKey): ReactNode => {
    switch (k) {
      case "bigRed":
        return contractRangeRow("bigRed.buyback");
      case "goldStandard": {
        const gh = CONTRACT_PARAM_BY_KEY["gold.goldenHour"];
        return (
          <div className="space-y-3">
            {contractRangeRow("gold.holders")}
            {switchRow({
              filterKey: `contracts.${gh.key}`,
              label: gh.label,
              name: gh.name,
              cov: contractParamCoverage(gh.key),
              checked: contracts.gold.goldenHour,
              onChange: (on) => updateContracts((c) => withGoldenHour(c, on)),
              whyId: `${uid}-goldhour-why`,
            })}
          </div>
        );
      }
      case "bagwork":
        // Shown at creation as "Coming soon" and not selectable, so no
        // launch carries it — no control to offer (doc §6.2).
        return <p className="px-1 text-[12px] text-[#8b938b]">Coming soon — no launch can carry it yet.</p>;
    }
  };

  const contractsSection = (
    <div data-testid="sigma-filters-contracts" className="space-y-4">
      <p className="text-[11.5px] leading-snug text-[#8b938b]">
        Applies to Sigma launches on {CONTRACTS_REACH}, on top of each board&apos;s own tab. Any pick short of Select
        All hides rows with no contract (Big Red and Gold Standard together: only launches with a Sigma contract),
        and each contract&apos;s controls narrow only that contract&apos;s launches.
        {CONTRACTS_SKIP && ` ${CONTRACTS_SKIP.charAt(0).toUpperCase()}${CONTRACTS_SKIP.slice(1)} carries no contract facts, so it skips this tab.`}
      </p>

      <ChipGrid
        label="Contracts"
        badge={`${contractsSelected}/${CONTRACT_KEYS.length}`}
        filterKey="contracts.pick"
        highlighted={hi("contracts.pick")}
        actions={
          <button
            type="button"
            className={GROUP_ACTION}
            disabled={contracts.pick === "all"}
            onClick={() => updateContracts(withAllContracts)}
          >
            Select All
          </button>
        }
      >
        {CONTRACTS.map((c) => contractChip(c.key))}
      </ChipGrid>

      {CONTRACTS.map((c) => (
        <section key={c.key} aria-label={c.label}>
          <SectionHeader
            label={c.label}
            actions={
              !contractCoverage(c.key).enabled ? (
                <span className={MICRO_TAG}>{NO_DATA_LABEL}</span>
              ) : !contractPicked(c.key) ? (
                // Its rows already fail the pick, so these narrow nothing
                // until it is picked again — kept, not cleared.
                <span className={MICRO_TAG}>Not picked above</span>
              ) : undefined
            }
          />
          <div className={cn(WELL, "p-3")}>{contractControls(c.key)}</div>
        </section>
      ))}
    </div>
  );

  /* ── Display tab (live, outside the draft) ── */
  const display = state.display;
  const displaySection = (
    <div className="space-y-4">
      <p className="text-[11.5px] text-[#8b938b]">Display changes apply right away.</p>
      <section aria-label="View">
        <SectionHeader label="View" actions={<span className={MICRO_TAG}>DEX only</span>} />
        <div className={cn(WELL, "p-3")}>
          {/* Toggle buttons, not radios: tapping the active view clears it,
              which a radio cannot do — today's mechanic (DexScreener.tsx:2786-2788). */}
          <div role="group" aria-label="View" className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {DEX_VIEWS.map((v) => {
              const Icon = VIEW_ICON[v.key];
              const on = display.view === v.key;
              return (
                <FilterChip
                  key={v.key}
                  block
                  label={v.label}
                  icon={<Icon size={13} aria-hidden />}
                  pressed={on}
                  onToggle={() => setDisplay({ view: on ? null : v.key })}
                />
              );
            })}
          </div>
        </div>
      </section>
      <section aria-label="Row density">
        <SectionHeader label="Row density" actions={<span className={MICRO_TAG}>DEX only</span>} />
        <div className={cn(WELL, "p-3")}>
          <div role="group" aria-label="Row density" className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {(["comfortable", "compact"] as const).map((d) => (
              <FilterChip
                key={d}
                block
                label={d === "comfortable" ? "Comfortable" : "Compact"}
                icon={
                  // Today's LayoutToggle glyph: two bars vs one (DexScreener.tsx:2601-2612).
                  <svg width={14} height={14} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    {d === "compact" ? (
                      <rect x="3" y="10.5" width="18" height="3" rx="1.5" />
                    ) : (
                      <>
                        <rect x="3" y="7" width="18" height="3" rx="1.5" />
                        <rect x="3" y="14" width="18" height="3" rx="1.5" />
                      </>
                    )}
                  </svg>
                }
                pressed={display.density === d}
                onToggle={() => setDisplay({ density: d })}
              />
            ))}
          </div>
        </div>
      </section>
    </div>
  );

  const sectionCounts = countActiveBySection(set);
  const sectionBody =
    activeSection === "prelaunch"
      ? prelaunchSection
      : activeSection === "protocols"
        ? protocolsSection
        : activeSection === "audit"
          ? auditSection
          : activeSection === "metrics"
            ? metricsSection
            : socialsSection;

  // Reset clears whichever tab is open (doc §6.1): a column's set, or the
  // Sigma Contracts set. Hidden on Display.
  const resetIsNoop =
    tab === CONTRACTS_TAB ? sameContracts(contracts, emptyContracts()) : sameSet(set, emptySet());
  const resetLabel = FILTER_TAB_LABEL[tab === CONTRACTS_TAB ? CONTRACTS_TAB : columnTab];
  const scopeName = chainScopeName(draft.scope);
  const tabOrder: readonly ModalTab[] = [...FILTER_TABS, "display"];
  const tabDomId = (t: ModalTab) => `${uid}-tab-${t}`;
  const renderTab = (t: ModalTab) => {
    const selected = tab === t;
    // A column counts its set; Sigma Contracts counts its own constraints.
    const count = t === "display" ? 0 : t === CONTRACTS_TAB ? countActiveContracts(contracts) : countActive(draft.sets[t]);
    return (
      <button
        key={t}
        id={tabDomId(t)}
        type="button"
        role="tab"
        aria-selected={selected}
        aria-controls={panelId}
        tabIndex={selected ? 0 : -1}
        onClick={() => selectTab(t)}
        onKeyDown={(e) => tabKeyNav(e, tabOrder, tab, selectTab, tabDomId)}
        title={t === "display" ? "Display" : undefined}
        data-testid={`sigma-filters-tab-${t}`}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12px] font-bold transition",
          STRIP_TAB_MD,
          FOCUS_RING,
          t === "display" && "ml-auto",
          selected ? "bg-green-500 text-black" : "text-[#8b938b] hover:bg-[#1e221e] hover:text-white"
        )}
      >
        {t === "display" ? (
          <>
            <LayoutList size={15} aria-hidden className="md:hidden" />
            <span className="max-md:sr-only">Display</span>
          </>
        ) : (
          FILTER_TAB_LABEL[t]
        )}
        {count > 0 && (
          <span aria-label={`${count} active`} className={cn(COUNT_BADGE, STRIP_BADGE_MD, selected && "bg-black/20 text-black")}>
            {count}
          </span>
        )}
      </button>
    );
  };
  const stripMask =
    stripEdges.left || stripEdges.right
      ? `linear-gradient(to right, ${stripEdges.left ? "transparent" : "#000"}, #000 ${STRIP_FADE}px, #000 calc(100% - ${STRIP_FADE}px), ${stripEdges.right ? "transparent" : "#000"})`
      : undefined;
  const sectionDomId = (s: SectionTab) => `${uid}-sec-${s}`;
  const invalidText = invalid
    ? invalid.label === FILTER_TAB_LABEL[invalid.tab]
      ? `${invalid.label}: ${invalid.message}`
      : `${FILTER_TAB_LABEL[invalid.tab]} · ${invalid.label}: ${invalid.message}`
    : null;

  // One line under the strip, saying what the open tab reaches when that is
  // not obvious: Pre-Launch is read by the Communities list alone; the DEX
  // board follows Migrated; the Pre-launch list follows Pre-Launch. Sigma
  // Contracts says it in its own body. The Pre-Launch line describes the list
  // as it is — its countdown is the airdrop window (closesAt = claim_end),
  // and a real row's token trades within a day of creation (grind/types.ts),
  // so it does NOT say "not yet trading" (doc §6.3, open with the founder).
  const stripCaption =
    tab === CONTRACTS_TAB
      ? null
      : tab === COMMUNITIES_TAB
        ? "Pre-Launch narrows the Pre-launch list under Communities: Sigma tokens whose pre-launch airdrop window is still counting down."
        : request.surface === "dex"
          ? "The DEX board lists pools already trading, so it follows Migrated."
          : request.surface === "communities"
            ? "The Pre-launch list under Communities follows Pre-Launch."
            : null;

  if (typeof document === "undefined") return null;

  return createPortal(
    <PortalRootProvider rootRef={layerRef}>
      <div className="fixed inset-0 z-[200]">
        {/* ── Backdrop: the gradient blur (doc §3.4; feathered precedent
            AppShell.tsx:677-695). A soft 4px blur over everything, a 14px
            blur masked to the edges, and a warm tint that darkens outward —
            the modal is the brightest thing on screen. Each layer fades on
            its own: opacity on a shared parent would make it a backdrop root
            and the blur would pop in only at the end of the fade. ── */}
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 backdrop-blur-[4px] transition-opacity duration-150 ease-out",
            entered ? "opacity-100" : "opacity-0"
          )}
        />
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 backdrop-blur-[14px] transition-opacity duration-150 ease-out",
            entered ? "opacity-100" : "opacity-0"
          )}
          style={{
            WebkitMaskImage: "radial-gradient(ellipse at center, transparent 30%, #000 75%)",
            maskImage: "radial-gradient(ellipse at center, transparent 30%, #000 75%)",
          }}
        />
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 transition-opacity duration-150 ease-out",
            entered ? "opacity-100" : "opacity-0"
          )}
          style={{
            background: "radial-gradient(ellipse at center, rgba(14,16,14,0.45) 0%, rgba(14,16,14,0.85) 75%)",
          }}
        />

        <FocusTrap
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          onKeyDown={onKeyDown}
          restoreFocus={() => document.getElementById(request.openerId)}
          initialFocus={() => plateRef.current}
          onPointerDown={(e) => {
            scrimDown.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            // A scrim click closes only when it started on the scrim (a drag
            // out of an input never closes) and only with no unsaved edits.
            if (e.target === e.currentTarget && scrimDown.current) requestClose();
            scrimDown.current = false;
          }}
          className="absolute inset-0 flex items-stretch justify-center outline-none md:items-center md:p-4"
        >
          <div
            ref={plateRef}
            tabIndex={-1}
            className={cn(
              "relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#151815] shadow-[0_24px_80px_rgba(0,0,0,.55)] outline-none",
              // A FIXED height on md+ (not just a cap): the plate keeps its
              // size as sections switch and as an inline error appears, so
              // the centred header never jumps under the pointer.
              "md:h-[min(86vh,820px)] md:max-h-[min(86vh,820px)] md:w-[min(720px,calc(100vw-32px))] md:rounded-2xl md:border md:border-[#232723]",
              "transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-opacity",
              entered ? "scale-100 opacity-100" : "scale-[0.97] opacity-0 motion-reduce:scale-100"
            )}
          >
            {/* ── Header: one row on md+, two rows below (doc §3.9) ── */}
            <header className="shrink-0 px-4 pt-3 md:flex md:h-14 md:items-center md:gap-3 md:px-5 md:pt-0">
              <div className="flex h-10 min-w-0 items-center gap-2 md:h-auto md:flex-1">
                <button
                  ref={findBtnRef}
                  type="button"
                  className={cn(ICON_BTN, findOpen && "bg-[#1e221e] text-white")}
                  aria-label={findOpen ? "Close find a filter" : "Find a filter"}
                  aria-pressed={findOpen}
                  title="Find a filter"
                  onClick={() => (findOpen ? closeFind() : openFind())}
                >
                  <Search size={15} aria-hidden />
                </button>
                <h2
                  id={titleId}
                  className={cn("truncate text-[15px] font-extrabold text-white", findOpen && "sr-only")}
                >
                  Sigma Filters
                </h2>
                {findOpen && (
                  <div className="relative min-w-0 flex-1">
                    <input
                      ref={findRef}
                      value={findQuery}
                      onChange={(e) => onFindChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          stepFind(e.shiftKey ? -1 : 1);
                        }
                      }}
                      placeholder="Find a filter"
                      aria-label="Find a filter"
                      aria-describedby={`${uid}-find-count`}
                      autoComplete="off"
                      spellCheck={false}
                      className={cn(INPUT, "pr-14")}
                    />
                    <span
                      id={`${uid}-find-count`}
                      aria-live="polite"
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10.5px] font-semibold tabular-nums text-[#8b938b]"
                    >
                      {findQuery.trim()
                        ? findMatches.length
                          ? `${(findIndex % findMatches.length) + 1}/${findMatches.length}`
                          : "None"
                        : ""}
                    </span>
                  </div>
                )}
                {/* The chain selector (doc §3.4 item 3): a labelled pill with a
                    caret, so it reads as a control and not as a chain badge
                    (founder 2026-11-04). All chains by default; a pick belongs
                    to the draft and takes effect on Apply. */}
                <button
                  ref={chainBtnRef}
                  type="button"
                  className={cn(
                    "inline-flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] pl-1.5 pr-2 text-[12px] font-bold text-[#c9d1c9] transition hover:border-[#2c322c] hover:bg-[#1e221e] hover:text-white",
                    FOCUS_RING,
                    chainOpen && "border-[#2c322c] bg-[#1e221e] text-white"
                  )}
                  aria-label={`Chains: ${scopeName}`}
                  aria-haspopup="menu"
                  aria-expanded={chainOpen}
                  title={`Filters govern: ${scopeName}`}
                  onClick={() => setChainOpen((v) => !v)}
                >
                  <ChainMark scope={draft.scope} size={16} />
                  <span className={cn("truncate", findOpen && "sr-only")}>{scopeName}</span>
                  <ChevronDown
                    size={13}
                    aria-hidden
                    className={cn("shrink-0 transition-transform", chainOpen && "rotate-180")}
                  />
                </button>
              </div>

              <div className="mt-1 flex h-10 items-center justify-between gap-1.5 pb-1 md:mt-0 md:h-auto md:justify-end md:pb-0">
                {confirmDiscard ? (
                  <div role="group" aria-label="Discard changes?" className="flex flex-1 items-center justify-end gap-2">
                    <span className="text-[12.5px] font-bold text-white">Discard changes?</span>
                    <button
                      type="button"
                      onClick={close}
                      className={cn(
                        "h-8 rounded-lg px-3 text-[12px] font-bold text-rose-300 transition hover:bg-rose-500/15",
                        FOCUS_RING
                      )}
                    >
                      Discard
                    </button>
                    <button
                      ref={keepEditingRef}
                      type="button"
                      onClick={() => setConfirmDiscard(false)}
                      className={cn(
                        "h-8 rounded-lg bg-[#1e221e] px-3 text-[12px] font-bold text-white transition hover:bg-[#2a2e2a]",
                        FOCUS_RING
                      )}
                    >
                      Keep editing
                    </button>
                  </div>
                ) : (
                  <>
                    <div
                      role="group"
                      aria-label="Presets"
                      className="inline-flex items-center gap-0.5 rounded-lg border border-[#232723] bg-[#0e100e] p-0.5"
                    >
                      {SLOT_INDEXES.map((i) => {
                        const pending = pendingSlot === i;
                        const live = state.active === i && !pending;
                        return (
                          <button
                            key={i}
                            ref={(el) => {
                              slotRefs.current[i] = el;
                            }}
                            type="button"
                            aria-pressed={pending}
                            aria-label={`Preset ${i + 1}${live ? " (in use)" : ""}`}
                            // No aria-haspopup: Enter loads the slot. The
                            // options menu is secondary, so it is described.
                            aria-describedby={`${uid}-slot-hint`}
                            title={`Preset ${i + 1}${live ? " — in use" : ""}. Right-click or long-press for options.`}
                            onClick={() => {
                              if (longPressed.current) {
                                longPressed.current = false;
                                return;
                              }
                              loadSlot(i);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              openSlotMenu(i);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                                e.preventDefault();
                                openSlotMenu(i);
                              }
                            }}
                            onPointerDown={(e) => {
                              if (e.pointerType !== "touch") return;
                              longPressed.current = false;
                              clearPress();
                              pressTimer.current = window.setTimeout(() => {
                                longPressed.current = true;
                                openSlotMenu(i);
                              }, 500);
                            }}
                            onPointerUp={clearPress}
                            onPointerLeave={clearPress}
                            onPointerCancel={clearPress}
                            className={cn(
                              "relative h-7 w-7 rounded-md text-[12px] font-extrabold tabular-nums transition",
                              FOCUS_RING,
                              pending ? "bg-green-500 text-black" : "text-[#c9d1c9] hover:bg-[#1e221e] hover:text-white"
                            )}
                          >
                            {i + 1}
                            {live && (
                              <span
                                aria-hidden
                                className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-green-400"
                              />
                            )}
                          </button>
                        );
                      })}
                      <span id={`${uid}-slot-hint`} className="sr-only">
                        Shift+F10, right-click or long-press for options.
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className={ICON_BTN}
                        aria-label="Import filters"
                        title="Import filters"
                        onClick={() => fileRef.current?.click()}
                      >
                        <Download size={15} aria-hidden />
                      </button>
                      <input
                        ref={fileRef}
                        type="file"
                        accept=".json,application/json"
                        className="hidden"
                        tabIndex={-1}
                        aria-hidden
                        onChange={(e) => {
                          void onImportFile(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        className={ICON_BTN}
                        aria-label="Export filters"
                        title="Export the filters in use"
                        onClick={onExport}
                      >
                        <Upload size={15} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className={ICON_BTN}
                        aria-label="Share filters"
                        title="Share the filters in use"
                        onClick={() => void onShare()}
                      >
                        <Share2 size={15} aria-hidden />
                      </button>
                      <button
                        ref={closeBtnRef}
                        type="button"
                        className={ICON_BTN}
                        aria-label="Close"
                        title="Close"
                        onClick={requestClose}
                      >
                        <X size={16} aria-hidden />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </header>

            {shared && (
              <p
                role="status"
                className="mx-4 mb-1 shrink-0 rounded-lg border border-green-400/35 px-3 py-2 text-[12px] font-semibold text-green-200 md:mx-5"
              >
                Shared filters. Apply to use them.
              </p>
            )}

            {/* ── The tab strip: five filter tabs + Display, then Reset ── */}
            <div className="flex shrink-0 items-center gap-2 px-4 pt-1 md:px-5">
              {/* Below md the strip and Reset share ~303px, so the tabs
                  tighten and Display shows as its icon (its name stays the
                  accessible name). The five filter tabs — New Pairs, Final
                  Stretch, Migrated, Sigma Contracts, Pre-Launch — scroll on
                  their own, with an edge fade where more lies beyond, and
                  the selected one is scrolled into view; Display sits
                  outside that scroller, so it can never be stranded
                  offscreen (founder 2026-11-04, doc §6.1). At md+ all five
                  fit, counted, with no scroll (STRIP_TAB_MD). */}
              <div
                role="tablist"
                aria-label="Filter sets"
                className="flex min-w-0 flex-1 items-center gap-0.5"
              >
                <div
                  ref={stripRef}
                  data-testid="sigma-filters-tab-scroller"
                  className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto"
                  style={{ scrollbarWidth: "none", maskImage: stripMask, WebkitMaskImage: stripMask }}
                >
                  {FILTER_TABS.map(renderTab)}
                </div>
                {renderTab("display")}
              </div>
              {tab !== "display" && (
                <button
                  type="button"
                  className={ICON_BTN}
                  aria-label="Reset this tab"
                  title={`Reset ${resetLabel}: clears every filter on this tab, applied on Apply`}
                  disabled={resetIsNoop}
                  onClick={() => {
                    if (tab === CONTRACTS_TAB) updateContracts(() => emptyContracts());
                    else {
                      updateSet(() => emptySet());
                      freshInputs();
                    }
                  }}
                >
                  <RotateCcw size={15} aria-hidden />
                </button>
              )}
            </div>
            {stripCaption && (
              <p className="shrink-0 px-4 pt-1.5 text-[11px] text-[#8b938b] md:px-5">{stripCaption}</p>
            )}

            {/* ── Body: the only part that scrolls ── */}
            <div
              id={panelId}
              role="tabpanel"
              aria-labelledby={tabDomId(tab)}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-3 md:px-5"
            >
              {tab === "display" ? (
                displaySection
              ) : tab === CONTRACTS_TAB ? (
                // Not a column: no keyword row, no section tabs (doc §6.2).
                contractsSection
              ) : (
                <>
                  {/* Keyword row — Axiom's position, above the section tabs
                      (founder accepted doc §5 Q9). Both belong to this tab's set. */}
                  <div className={cn(WELL, "grid gap-3 p-3 md:grid-cols-2")}>
                    {keywordField("include")}
                    {keywordField("exclude")}
                  </div>

                  {/* This column's sections: Protocols · Audit · $ Metrics ·
                      Socials, led by Pre-Launch on the Pre-Launch tab only. */}
                  <div
                    role="tablist"
                    aria-label="Sections"
                    className="no-scrollbar sticky -top-3 z-[1] -mx-1 mt-3 flex items-center gap-1 overflow-x-auto bg-[#151815] px-1 py-2"
                    style={{ scrollbarWidth: "none" }}
                  >
                    {sectionTabs.map((s) => {
                      const selected = activeSection === s.key;
                      const n = sectionCounts[s.key];
                      return (
                        <button
                          key={s.key}
                          id={sectionDomId(s.key)}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          aria-controls={sectionPanelId}
                          tabIndex={selected ? 0 : -1}
                          onClick={() => setSection(s.key)}
                          onKeyDown={(e) =>
                            tabKeyNav(
                              e,
                              sectionTabs.map((x) => x.key),
                              activeSection,
                              setSection,
                              sectionDomId
                            )
                          }
                          className={cn(
                            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[12px] font-bold transition",
                            FOCUS_RING,
                            selected ? "bg-[#1e221e] text-white" : "text-[#8b938b] hover:text-white"
                          )}
                        >
                          {s.label}
                          {n > 0 && (
                            <span className={COUNT_BADGE} aria-label={`${n} active`}>
                              {n}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div id={sectionPanelId} role="tabpanel" aria-labelledby={sectionDomId(activeSection)} className="pt-1">
                    {sectionBody}
                  </div>
                </>
              )}
            </div>

            {/* ── Footer: ONE green pill, right-aligned (founder insert) ── */}
            <div className="flex shrink-0 items-center justify-end gap-3 bg-[#151815] px-4 py-4 md:px-5">
              {invalidText && (
                <p id={`${uid}-invalid`} className="mr-auto min-w-0 truncate text-[11.5px] font-semibold text-rose-300">
                  {invalidText}
                </p>
              )}
              <button
                type="button"
                onClick={apply}
                aria-disabled={invalid ? true : undefined}
                aria-describedby={invalid ? `${uid}-invalid` : undefined}
                aria-label={draft.scope === "all" ? "Apply to all chains" : `Apply to ${scopeName} only`}
                title={invalidText ?? undefined}
                className={cn(
                  "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-green-500 px-5 text-[13px] font-extrabold text-black transition",
                  FOCUS_RING,
                  invalid ? "cursor-not-allowed opacity-40" : "hover:bg-green-400 active:scale-[0.97]"
                )}
              >
                {draft.scope === "all" ? (
                  "Apply to all chains"
                ) : (
                  <>
                    Apply to
                    <ChainMark scope={draft.scope} size={16} />
                    only
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Menus portal here: inside the dialog (so inside the focus trap
              and the aria-modal subtree) but OUTSIDE the transformed plate,
              so their fixed positioning is relative to the viewport. */}
          <div ref={layerRef} className="absolute left-0 top-0 z-10" />
        </FocusTrap>

        <Popover
          anchorRef={chainBtnRef}
          open={chainOpen}
          onClose={() => setChainOpen(false)}
          role="menu"
          aria-label="Chains"
          className="min-w-[184px]"
        >
          {CHAIN_SCOPES.map((c) => {
            const on = draft.scope === c.key;
            return (
              <button
                key={c.key}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                onClick={() => {
                  setDraft((d) => ({ ...d, scope: c.key }));
                  setChainOpen(false);
                  chainBtnRef.current?.focus();
                }}
                className={cn(
                  "flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[12px] font-semibold transition hover:bg-[#1e221e] focus:bg-[#1e221e] focus:outline-none",
                  on ? "text-green-300" : "text-[#c9d1c9]"
                )}
              >
                <span className="inline-flex w-7 shrink-0 justify-center">
                  <ChainMark scope={c.key} size={16} />
                </span>
                <span className="flex-1">{c.label}</span>
                {on && <Check size={13} aria-hidden />}
              </button>
            );
          })}
        </Popover>

        <Popover
          anchorRef={slotAnchorRef}
          open={slotMenu !== null}
          onClose={() => setSlotMenu(null)}
          role="menu"
          aria-label={slotMenu !== null ? `Preset ${slotMenu + 1} options` : "Preset options"}
          align="end"
          className="min-w-[220px]"
        >
          {slotMenu !== null && (
            <>
              <button
                type="button"
                role="menuitem"
                aria-disabled={invalid ? true : undefined}
                title={invalid ? `Fix first — ${invalidText}` : undefined}
                onClick={() => {
                  if (invalid) return;
                  const i = slotMenu;
                  copyIntoSlot(i, draft);
                  setSlotMenu(null);
                  slotRefs.current[i]?.focus();
                  flashItemToast(`Copied into preset ${i + 1}`);
                }}
                className={cn(
                  "flex h-8 w-full items-center rounded-lg px-2.5 text-left text-[12px] font-semibold transition focus:outline-none",
                  invalid
                    ? "cursor-not-allowed text-[#8b938b] opacity-60"
                    : "text-[#c9d1c9] hover:bg-[#1e221e] hover:text-white focus:bg-[#1e221e] focus:text-white"
                )}
              >
                Copy current into this slot
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const i = slotMenu;
                  resetSlot(i);
                  if (i === pendingSlot) {
                    setDraft(baselineConfig());
                    freshInputs();
                  }
                  setSlotMenu(null);
                  slotRefs.current[i]?.focus();
                  flashItemToast(`Preset ${i + 1} reset`);
                }}
                className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-[12px] font-semibold text-[#c9d1c9] transition hover:bg-[#1e221e] hover:text-white focus:bg-[#1e221e] focus:text-white focus:outline-none"
              >
                Reset this slot
              </button>
            </>
          )}
        </Popover>
      </div>
    </PortalRootProvider>,
    document.body
  );
}
