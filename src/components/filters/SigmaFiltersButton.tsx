"use client";

// SigmaFiltersButton — the control pair every filtered surface mounts beside
// its rows (docs/sigma-filters-design-2026-11-04.md §3.1, §6.3): [Filter][switch].
// The surfaces: the DEX board, each Terminal column, and the Communities
// Pre-launch list.
//
//  • FILTER opens the one Sigma Filters modal on this surface's column tab
//    (the DEX → Migrated; each Terminal column → its own tab; the Pre-launch
//    list → Pre-Launch). A green dot sits on its icon while the filters this
//    surface uses have any constraint — its tab's set (the $3K baseline
//    included) PLUS the slot's Sigma Contracts set, so a contracts pick
//    lights the DEX and Terminal dots too — SOLID while filters are on,
//    HOLLOW while off. When some of those constraints are ones this surface
//    cannot evaluate (Holders on the DEX; every contract constraint on the
//    Pre-launch list), the tooltip says "N filters not applied here".
//  • THE SWITCH, immediately to its right, is the store's single master flag
//    (founder accepted doc §5 Q1): flipping it anywhere flips it everywhere —
//    the three Terminal switches, the DEX's and the Pre-launch list's move
//    together. Off suspends every filter set and keeps every setting; Display
//    settings stay in force.
//
// It returns a FRAGMENT of two siblings so each board's existing cluster keeps
// its own layout (the DEX far-left cluster is pinned by the CI gate
// verify-dex-droplet §C; the pair takes the old layout toggle's footprint).
//
// The instance that opened the modal renders it, so the modal's focus trap
// returns focus to THIS Filter button on close. Enabled instances also watch
// the URL for a shared link (`#sigma-filters=…`) — on mount, whenever the
// modal closes, and on `hashchange` (a link pasted over the same page does
// not reload it). The first to see one opens the modal with that config as
// the draft — never applied without a click — and clears the fragment with
// replaceState (no navigation), so it fires once.

import { useEffect, useId, useRef, type ReactElement, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { DEX_VIEWS } from "@/components/launchpad/dexScreenerData";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { DEFAULT_TAB_FOR_SURFACE } from "@/lib/filters/fields";
import { filterButtonStatus } from "@/lib/filters/predicate";
import {
  SHARE_HASH_KEY,
  closeSigmaFilters,
  getSigmaFiltersModal,
  openSigmaFilters,
  readShareHash,
  setFiltersEnabled,
  useSigmaFilters,
  useSigmaFiltersModal,
  type SigmaFiltersModalRequest,
  type Surface,
  type TabKey,
} from "@/lib/filters/sigmaFilters";
import { cn } from "@/lib/utils";
import { FilterSwitch } from "./primitives/FilterSwitch";
import { SigmaFiltersModal } from "./SigmaFiltersModal";

/* ── module state shared by every mounted button ── */

type ShareOpener = { openerId: string; resolvedTab: TabKey; surface: Surface };

/** Mounted, enabled buttons in mount order. The first opens a shared link
 *  that arrives by `hashchange`; one window listener serves them all. */
const shareOpeners: ShareOpener[] = [];

/** Open the shared link in the URL fragment, if any, from `opener`. */
function consumeShareHash({ openerId, resolvedTab, surface }: ShareOpener): void {
  // An open modal keeps its draft; the fragment waits until it closes.
  if (typeof window === "undefined" || getSigmaFiltersModal() !== null) return;
  const parsed = readShareHash(window.location.hash);
  if (parsed === null) return;
  // Clear the fragment either way — a damaged link should not re-fire on
  // every mount — without a navigation or a history entry.
  const rest = window.location.hash
    .replace(/^#/, "")
    .split("&")
    .filter((part) => !part.startsWith(`${SHARE_HASH_KEY}=`))
    .join("&");
  // ⚠️ `null`, not history.state: Next's patched replaceState passes a state
  // carrying its own __NA marker straight through WITHOUT updating the
  // router's canonical URL, which still holds the fragment — and the next
  // router.refresh() / Server Action / HMR writes it back, re-opening the
  // shared draft. With null, Next copies its internal state over itself and
  // restores the router to the cleaned URL.
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ""}`
  );
  if (!parsed.ok) {
    flashItemToast(parsed.error);
    return;
  }
  openSigmaFilters({ tab: resolvedTab, surface, openerId, sharedConfig: parsed.config });
}

function onHashChange() {
  if (shareOpeners.length > 0) consumeShareHash(shareOpeners[0]);
}

/** Mounted openers — an opener that unmounts while its modal is open closes
 *  it (no other instance would render it), but only after StrictMode's
 *  simulated unmount/remount has had its chance to re-register. */
const mountedOpeners = new Set<string>();

/** A stable React key per modal request, so a second open (a new request
 *  object) remounts the modal with a fresh draft. */
const requestKeys = new WeakMap<SigmaFiltersModalRequest, number>();
let nextRequestKey = 0;
function keyFor(req: SigmaFiltersModalRequest): number {
  let k = requestKeys.get(req);
  if (k === undefined) {
    k = ++nextRequestKey;
    requestKeys.set(req, k);
  }
  return k;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function SigmaFiltersButton({
  surface,
  tab,
  size = "nav",
  disabled = false,
  viewIcon,
  disabledTitle,
}: {
  surface: Surface;
  /** The column tab this button opens on and reports. Default
   *  (DEFAULT_TAB_FOR_SURFACE): the DEX → Migrated (it lists pools already
   *  trading); the Terminal → New Pairs; Communities → Pre-Launch. */
  tab?: TabKey;
  /** "nav": an h-10 control row (the DEX far-left cluster, the Communities
   *  header). "toolbar": a Terminal column toolbar (h-7 tool chips). */
  size?: "nav" | "toolbar";
  /** True on a tab the filters do not apply to (the DEX's NFTs). Disables
   *  both the Filter button and the switch. */
  disabled?: boolean;
  /** The DEX's active view glyph, shown after "Filter" (nav size only). */
  viewIcon?: ReactNode;
  /** Tooltip while disabled. */
  disabledTitle?: string;
}): ReactElement {
  const state = useSigmaFilters();
  const modal = useSigmaFiltersModal();
  const openerId = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const resolvedTab: TabKey = tab ?? DEFAULT_TAB_FOR_SURFACE[surface];
  const { enabled, count, skipped } = filterButtonStatus(state, surface, resolvedTab);
  const isOpener = modal !== null && modal.openerId === openerId;
  const nav = size === "nav";

  // Register as a mounted opener; close an orphaned modal on real unmount.
  useEffect(() => {
    mountedOpeners.add(openerId);
    return () => {
      mountedOpeners.delete(openerId);
      queueMicrotask(() => {
        if (!mountedOpeners.has(openerId) && getSigmaFiltersModal()?.openerId === openerId) closeSigmaFilters();
      });
    };
  }, [openerId]);

  // A shared link arriving by hashchange: the first enabled button opens it.
  useEffect(() => {
    if (disabled) return;
    const me: ShareOpener = { openerId, resolvedTab, surface };
    shareOpeners.push(me);
    if (shareOpeners.length === 1) window.addEventListener("hashchange", onHashChange);
    return () => {
      const i = shareOpeners.indexOf(me);
      if (i >= 0) shareOpeners.splice(i, 1);
      if (shareOpeners.length === 0) window.removeEventListener("hashchange", onHashChange);
    };
  }, [disabled, openerId, resolvedTab, surface]);

  // A shared link already in the URL: read on mount (a page load, a soft
  // navigation back to the board) and again once a modal closes. The first
  // enabled button to run strips the fragment, so the rest find nothing.
  useEffect(() => {
    if (disabled || modal !== null) return;
    consumeShareHash({ openerId, resolvedTab, surface });
  }, [disabled, modal, openerId, resolvedTab, surface]);

  const viewLabel =
    surface === "dex" && viewIcon && state.display.view
      ? DEX_VIEWS.find((v) => v.key === state.display.view)?.label ?? null
      : null;

  const statusText = (() => {
    if (disabled) return disabledTitle ?? "Filters don't apply here";
    const parts = ["Sigma Filters"];
    if (count > 0) parts.push(`${plural(count, "filter", "filters")} set${enabled ? "" : " (off)"}`);
    else if (!enabled) parts.push("off");
    if (skipped > 0) parts.push(`${plural(skipped, "filter", "filters")} not applied here`);
    if (viewLabel) parts.push(`view: ${viewLabel}`);
    return parts.join(" · ");
  })();

  const lit = count > 0 && !disabled;
  const dot = lit ? (
    <span
      aria-hidden
      data-testid="sigma-filters-dot"
      data-state={enabled ? "on" : "off"}
      className={cn(
        "absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full",
        enabled ? "bg-green-400" : "border border-green-400 bg-transparent"
      )}
    />
  ) : null;

  const open = () => {
    if (disabled) return;
    openSigmaFilters({ tab: resolvedTab, surface, openerId });
  };

  const switchEl = (
    <FilterSwitch
      size={nav ? "nav" : "toolbar"}
      // The old LayoutToggle's exact footprint (h-10 w-10 rounded-xl), so the
      // far-left cluster keeps its width (doc §3.1, §3.12) — and the whole
      // square is the switch, the h-10 hit box doc §3.8 asks for.
      box={nav ? "h-10 w-10 rounded-xl border border-ink-700 bg-ink-800" : undefined}
      checked={enabled}
      onChange={(on) => setFiltersEnabled(on)}
      ariaLabel={enabled ? "Sigma Filters on" : "Sigma Filters off"}
      title={disabled ? disabledTitle ?? "Filters don't apply here" : enabled ? "Sigma Filters on" : "Sigma Filters off"}
      disabled={disabled}
    />
  );

  return (
    <>
      {nav ? (
        <button
          ref={btnRef}
          id={openerId}
          type="button"
          onClick={open}
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={isOpener}
          aria-label={statusText === "Sigma Filters" ? "Filter" : `Filter — ${statusText}`}
          title={statusText}
          data-testid="sigma-filters-button"
          data-surface={surface}
          className={cn(
            "inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-bold transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100",
            (isOpener || (lit && enabled)) && !disabled
              ? "border-green-400/55 bg-ink-800 text-white"
              : "border-ink-700 bg-ink-800 text-ink-200 hover:border-white/25 hover:text-white"
          )}
        >
          <span className="relative inline-flex">
            <SlidersHorizontal size={14} aria-hidden />
            {dot}
          </span>
          Filter
          {viewIcon && !disabled && (
            <span className="inline-flex text-green-300" data-testid="dex-filter-active-view" aria-hidden>
              {viewIcon}
            </span>
          )}
        </button>
      ) : (
        <button
          ref={btnRef}
          id={openerId}
          type="button"
          onClick={open}
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={isOpener}
          aria-label={statusText === "Sigma Filters" ? "Filters" : `Filters — ${statusText}`}
          title={statusText}
          data-testid="sigma-filters-button"
          data-surface={surface}
          className={cn(
            // TerminalBoard ToolButton's look (TerminalBoard.tsx:627-636).
            "inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition-all duration-150 ease-out active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
            isOpener
              ? "border-green-400/60 bg-green-400/15 text-green-200 shadow-[0_0_0_1px_rgba(74,222,128,0.12),0_6px_16px_-8px_rgba(74,222,128,0.55)]"
              : lit && enabled
                ? "border-green-400/45 bg-ink-800 text-white"
                : "border-ink-700 bg-ink-800 text-ink-200 hover:-translate-y-px hover:border-green-400/45 hover:bg-ink-700 hover:text-white hover:shadow-[0_8px_18px_-10px_rgba(0,0,0,0.85)]"
          )}
        >
          <span className="relative inline-flex">
            <SlidersHorizontal size={12} aria-hidden />
            {dot}
          </span>
        </button>
      )}

      {nav ? (
        switchEl
      ) : (
        <span className="inline-flex h-7 shrink-0 items-center rounded-lg border border-ink-700 bg-ink-800 px-1.5">
          {switchEl}
        </span>
      )}

      {/* ⚠️ Rendered by the OPENING instance only. The modal portals to
          document.body, so where it mounts in the tree does not move it on
          screen — it decides only which Filter button focus returns to. */}
      {isOpener && modal && <SigmaFiltersModal key={keyFor(modal)} request={modal} />}
    </>
  );
}
