"use client";

// Sigma Filters — the ONE store every filtered surface reads: both token
// boards and the Communities Pre-launch list
// (docs/sigma-filters-design-2026-11-04.md §3.2, §6).
//
// The DEX board and the Terminal never mount at the same time
// (LaunchpadPageLayout:1658-1712), so "same state on both" cannot be React
// state: it is a persisted module store. Two house patterns, combined:
//   • persistence — quickbuy.ts:61-131: a `sigma:` localStorage key, a custom
//     change event, and a `storage` listener so other tabs follow;
//   • reading — liquidityWatchlist.ts:13-64: module-level state behind
//     useSyncExternalStore, with a stable server snapshot.
//
// clearUserLocalState sweeps every `sigma:*` key on sign-out and account
// switch, so after a sweep (and a reload) the store finds no key and the
// baseline applies again, exactly as the old DEX filter did.
//
// The live configuration is `slots[active]` — there is no separate "saved"
// copy. The modal edits a deep-copied DRAFT and commits it with applyConfig;
// display settings bypass the draft and apply at once (setDisplay).

import { useSyncExternalStore } from "react";
import {
  CONTRACTS_TAB,
  baselineConfig,
  baselineState,
  carryOver,
  cloneConfig,
  normalizeConfig,
  normalizeDisplay,
  normalizeState,
  type DisplayState,
  type FilterConfig,
  type SigmaFiltersState,
  type SlotIndex,
  type Surface,
  type TabKey,
} from "./model";

// The pure model, re-exported so a component imports everything Sigma
// Filters from one place. Named, not `export *`: Next.js refuses `export *`
// in a "use client" module.
export {
  TAB_KEYS,
  TAB_LABEL,
  CONTRACTS_TAB,
  FILTER_TABS,
  FILTER_TAB_LABEL,
  CONTRACT_KEYS,
  CONTRACT_LABEL,
  SLOT_INDEXES,
  FILTER_LIMITS,
  DEFAULT_AGE_UNIT,
  COUNTDOWN_DEFAULT_UNIT,
  BASELINE_MCAP_MIN,
  EXPORT_KIND,
  SHARE_HASH_KEY,
  emptySet,
  emptyContracts,
  emptyConfig,
  baselineConfig,
  baselineState,
  cloneConfig,
  cloneSet,
  cloneContracts,
  activeConfig,
  activeSet,
  carryOver,
  normalizeKeyword,
  normalizeTwitterHandle,
  parseSigmaHandleInput,
  normalizeSet,
  normalizeConfig,
  normalizeContracts,
  normalizeState,
  normalizeDisplay,
  exportFile,
  exportFileName,
  parseImport,
  encodeShare,
  decodeShare,
  shareUrl,
  readShareHash,
  getRange,
  withRange,
  getToggle,
  withToggle,
  toggleChip,
  getContractRange,
  withContractRange,
  withGoldenHour,
  toggleContract,
  withAllContracts,
  activeConstraints,
  countActive,
  countActiveBySection,
  activeContractConstraints,
  countActiveContracts,
  sameConfig,
} from "./model";
export type {
  TabKey,
  ContractsTab,
  FilterTab,
  Surface,
  Bound,
  Range,
  AgeRange,
  AgeUnit,
  ChainScope,
  SigmaHandleMode,
  SigmaHandleChip,
  FilterSet,
  ContractsConfig,
  ContractConstraint,
  FilterConfig,
  DexDensity,
  DisplayState,
  SlotIndex,
  SigmaFiltersState,
  ParseResult,
  ProtocolKey,
  QuoteKey,
  ContractKey,
  ContractParamKey,
  ContractRangeKey,
} from "./model";

/** THE store key. One key, read by both boards. */
export const SIGMA_FILTERS_KEY = "sigma:filters:v1";
/** The DEX board's old single saved slot — carried over once, then removed. */
export const LEGACY_DEX_FILTERS_KEY = "sigma:dex:savedFilters";
/** Fired on every write (and honoured when fired by anyone else, which makes
 *  the store re-read storage — e.g. after a same-tab storage sweep). */
export const SIGMA_FILTERS_EVENT = "sigma:filters-changed";

/* ── storage ──────────────────────────────────────────────────────────── */

/** The raw `sigma:filters:v1` string this tab last read or wrote (undefined
 *  until the first read). resync compares against it: storage that still
 *  holds it has not been touched by anyone else, and memory may be AHEAD of
 *  it (a write the full quota refused), so memory wins. */
let lastRaw: string | null | undefined;

function persist(next: SigmaFiltersState): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(SIGMA_FILTERS_KEY, JSON.stringify(next));
    lastRaw = JSON.stringify(next);
    return true;
  } catch {
    return false; // storage full / disabled — the in-memory state still updates
  }
}

/**
 * Read the persisted state.
 *
 *  • a valid `sigma:filters:v1`          → it;
 *  • none, but `sigma:dex:savedFilters`  → carryOver(it), written to the new
 *    key, and only THEN the old key removed (a failed write keeps the old key,
 *    so a blocked storage never loses a user's saved filters);
 *  • neither                             → the baseline (a first visit).
 *
 * Storage that cannot be read is "unknown", not "cleared", so the baseline —
 * and its $3K floor — still applies, as the old loader did.
 */
function readStored(): SigmaFiltersState {
  if (typeof window === "undefined") return baselineState();
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(SIGMA_FILTERS_KEY);
  } catch {
    return baselineState();
  }
  lastRaw = raw;
  if (raw) {
    try {
      const parsed = normalizeState(JSON.parse(raw));
      if (parsed) return parsed;
    } catch {
      /* corrupt payload — fall through */
    }
  }
  let legacy: string | null = null;
  try {
    legacy = window.localStorage.getItem(LEGACY_DEX_FILTERS_KEY);
  } catch {
    legacy = null;
  }
  if (legacy !== null) {
    let next: SigmaFiltersState;
    try {
      next = carryOver(JSON.parse(legacy));
    } catch {
      next = baselineState(); // unparseable → as the old loader: the baseline
    }
    if (persist(next)) {
      try {
        window.localStorage.removeItem(LEGACY_DEX_FILTERS_KEY);
      } catch {
        /* best effort */
      }
    }
    return next;
  }
  return baselineState();
}

/* ── module state ─────────────────────────────────────────────────────── */

let state: SigmaFiltersState | null = null;
const listeners = new Set<() => void>();
/** True while this module dispatches its own change event, so its own
 *  listener does not re-read what it just wrote. */
let selfDispatch = false;

/** Stable across calls: useSyncExternalStore compares snapshots by identity. */
const SERVER_SNAPSHOT: SigmaFiltersState = baselineState();

function current(): SigmaFiltersState {
  if (typeof window === "undefined") return SERVER_SNAPSHOT;
  if (state === null) state = readStored();
  return state;
}

function notify() {
  listeners.forEach((l) => l());
}

function commit(next: SigmaFiltersState) {
  state = next;
  persist(next);
  notify();
  if (typeof window === "undefined") return;
  selfDispatch = true;
  try {
    window.dispatchEvent(new Event(SIGMA_FILTERS_EVENT));
  } finally {
    selfDispatch = false;
  }
}

function reload() {
  state = readStored();
  notify();
}

function onStorage(e: StorageEvent) {
  // key null = another tab cleared all of localStorage.
  if (e.key !== null && e.key !== SIGMA_FILTERS_KEY) return;
  reload();
}

function onExternalChange() {
  if (selfDispatch) return;
  reload();
}

/** Listen for state changes outside React (the hook uses this). Returns the
 *  unsubscribe. Other tabs' writes arrive through it too. */
export function subscribeSigmaFilters(cb: () => void): () => void {
  return subscribe(cb);
}

/** Re-read storage when the first listener arrives. With no listener the
 *  window events are off, so the cached copy may have missed other tabs'
 *  writes (or a sign-out sweep) — and the next commit would put it back. The
 *  identity is kept when nothing changed, so a remount costs no re-render
 *  (useSyncExternalStore re-checks the snapshot after subscribing).
 *
 *  Only a CHANGE in storage replaces memory. Storage that cannot be read
 *  (site data blocked) cannot have been written by another tab either, and
 *  storage still holding what this tab last read or wrote has not moved —
 *  in both cases memory may hold applied filters storage never took, and a
 *  board switch (DEX ⇄ Terminal: listeners 1 → 0 → 1) must not drop them. */
function resync() {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(SIGMA_FILTERS_KEY);
  } catch {
    return;
  }
  if (state !== null && raw === lastRaw) return;
  const fresh = readStored();
  if (state !== null && JSON.stringify(fresh) === JSON.stringify(state)) return;
  state = fresh;
  notify();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
    window.addEventListener(SIGMA_FILTERS_EVENT, onExternalChange);
    resync();
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SIGMA_FILTERS_EVENT, onExternalChange);
    }
  };
}

function getServerSnapshot(): SigmaFiltersState {
  return SERVER_SNAPSHOT;
}

/* ── reading ──────────────────────────────────────────────────────────── */

/** The live Sigma Filters state; re-renders on any change, in any tab. */
export function useSigmaFilters(): SigmaFiltersState {
  return useSyncExternalStore(subscribe, current, getServerSnapshot);
}

/** The current state, outside React. */
export function getSigmaFilters(): SigmaFiltersState {
  return current();
}

/* ── writing ──────────────────────────────────────────────────────────── */

/** The master switch. Off suspends every filter set and keeps every setting;
 *  display settings stay in force either way. */
export function setFiltersEnabled(on: boolean): void {
  const s = current();
  if (s.enabled === on) return;
  commit({ ...s, enabled: on });
}

function withSlot(s: SigmaFiltersState, slot: SlotIndex, config: FilterConfig): SigmaFiltersState["slots"] {
  const slots: SigmaFiltersState["slots"] = [s.slots[0], s.slots[1], s.slots[2]];
  slots[slot] = config;
  return slots;
}

/** Apply: write the draft into `slot`, make it the active preset, and turn
 *  the filters on — applying means you want them on (doc §3.2). */
export function applyConfig(slot: SlotIndex, config: FilterConfig): void {
  const s = current();
  commit({ ...s, slots: withSlot(s, slot, normalizeConfig(config)), active: slot, enabled: true });
}

/** Display settings apply live, persist, belong to no preset, and never
 *  touch `enabled` (doc §3.6). */
export function setDisplay(patch: Partial<DisplayState>): void {
  const s = current();
  commit({ ...s, display: normalizeDisplay({ ...s.display, ...patch }) });
}

/** A slot's "Reset this slot": back to the baseline (with its $3K floor).
 *  Persists at once; the active slot and the switch are untouched. */
export function resetSlot(slot: SlotIndex): void {
  const s = current();
  commit({ ...s, slots: withSlot(s, slot, baselineConfig()) });
}

/** A slot's "Copy current into this slot". Persists at once; does not change
 *  which slot is active. */
export function copyIntoSlot(slot: SlotIndex, config: FilterConfig): void {
  const s = current();
  commit({ ...s, slots: withSlot(s, slot, normalizeConfig(config)) });
}

/* ── the modal (one, app-wide) ────────────────────────────────────────── */

export type SigmaFiltersModalRequest = {
  /** The OPENER'S COLUMN TAB — the set its surface reads (DEX → "migrated",
   *  a Terminal column → its own, Communities → "preLaunch"). The modal opens
   *  on it, and comes back to it from the Sigma Contracts and Display tabs,
   *  which have no column of their own. */
  tab: TabKey;
  /** Open on the Sigma Contracts tab instead of `tab` (doc §6.2). `tab`
   *  still names the opener's column. Absent → open on `tab`. */
  startOn?: typeof CONTRACTS_TAB;
  surface: Surface;
  /** The opening Filter button's DOM id — focus returns there on close. */
  openerId: string;
  /** A shared link's configuration, loaded as the draft (never applied). */
  sharedConfig?: FilterConfig;
};

let modal: SigmaFiltersModalRequest | null = null;
const modalListeners = new Set<() => void>();

function emitModal() {
  modalListeners.forEach((l) => l());
}

/** Open the modal. Only one is open app-wide; a second open replaces the
 *  first request. */
export function openSigmaFilters(req: SigmaFiltersModalRequest): void {
  const next: SigmaFiltersModalRequest = { tab: req.tab, surface: req.surface, openerId: req.openerId };
  if (req.startOn === CONTRACTS_TAB) next.startOn = CONTRACTS_TAB;
  if (req.sharedConfig) next.sharedConfig = cloneConfig(req.sharedConfig);
  modal = next;
  emitModal();
}

export function closeSigmaFilters(): void {
  if (modal === null) return;
  modal = null;
  emitModal();
}

export function getSigmaFiltersModal(): SigmaFiltersModalRequest | null {
  return modal;
}

function subscribeModal(cb: () => void): () => void {
  modalListeners.add(cb);
  return () => {
    modalListeners.delete(cb);
  };
}

function getModalServerSnapshot(): SigmaFiltersModalRequest | null {
  return null;
}

/** The open modal's request, or null when it is closed. */
export function useSigmaFiltersModal(): SigmaFiltersModalRequest | null {
  return useSyncExternalStore(subscribeModal, getSigmaFiltersModal, getModalServerSnapshot);
}
