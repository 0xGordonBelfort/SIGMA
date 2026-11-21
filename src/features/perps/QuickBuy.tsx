"use client";
// Quick buy for the perps ticket: the stored settings, the hook the ticket
// reads them through, and the lightning-bolt button beside Place Order that opens
// the settings in a small modal.
// It mirrors Sigma's existing header Quick Buy (components/chrome/
// SigmaTopBar.tsx + TradeSettingsPanel.tsx) — the same bolt trigger with an
// armed state, the same name, a master switch with one line of description
// first, then a row of preset amounts in USD, then "Reset to defaults · Done"
// at the foot — but it shares NO state with it: that store spends real money
// on spot buys, this one only ever shapes a test-network perps ticket.
// What the settings do, all of it in PerpsTicket / PerpsTab:
//   • presets      – the four size chips under Place Order.
//   • orderType    – the type a FRESH ticket starts with after a market switch.
//   • instant      – when on, a size chip sends the order at once.
// This file must never send an order, never import the order hook, and never
// read storage during render (the store below is read through
// useSyncExternalStore, whose server snapshot is the defaults). A stored value
// is validated field by field; anything unreadable falls back to the default
// for that field, and INSTANT BUY IS OFF unless the stored value is exactly
// `true`.
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { X, Zap } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { MICRO, PILL_OFF } from "@/features/max-ai/tokens";
import { COLUMN_CARD } from "./columnTheme";
import { COLUMN_PILL_ON, COLUMN_PILL_TRACK, FOCUS_RING, keepTabInside } from "./SidebarSection";

export const QUICK_BUY_KEY = "sigma:perps:quickbuy:v1";

/** The most one order may be, in USD. The source of truth is the server's
 *  MAX_ORDER_USD in src/features/perps/server/testnet.ts (1000), which refuses
 *  anything larger; no client-visible constant exports it, so it is repeated
 *  here and must be changed together with that one. */
export const QUICK_BUY_MAX_USD = 1000;

export type QuickBuyOrderType = "limit" | "market";

export interface QuickBuySettings {
  /** Four chip sizes in USD, each above zero and at most QUICK_BUY_MAX_USD. */
  presets: [number, number, number, number];
  /** The type a fresh ticket starts with after a market switch. */
  orderType: QuickBuyOrderType;
  /** True once the user has pressed the modal's order-type selector. Every
   *  write stores the whole object, so before Market became the default a
   *  user who only edited a preset had "limit" stored without ever choosing
   *  it; a stored "limit" counts only with this beside it. */
  orderTypeChosen?: boolean;
  /** True: a size chip sends the order at once. Off by default. */
  instant: boolean;
}

export const QUICK_BUY_DEFAULTS: QuickBuySettings = {
  presets: [50, 100, 250, 500],
  // Market (founder, 2026-11-21). A stored choice is kept as it is: see
  // validate().
  orderType: "market",
  instant: false,
};

const validPreset = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 && v <= QUICK_BUY_MAX_USD;

/** Whatever was stored, as settings that are safe to use. */
function validate(raw: unknown): QuickBuySettings {
  if (raw === null || typeof raw !== "object") return QUICK_BUY_DEFAULTS;
  const r = raw as Record<string, unknown>;
  const stored = Array.isArray(r.presets) ? r.presets : [];
  const presets = QUICK_BUY_DEFAULTS.presets.map((d, i) =>
    validPreset(stored[i]) ? stored[i] : d
  ) as QuickBuySettings["presets"];
  return {
    presets,
    // Only a "limit" the user chose is Limit (see orderTypeChosen); a
    // missing or unreadable value, and the old default carried along by
    // another setting's write, is the default.
    orderType: r.orderType === "limit" && r.orderTypeChosen === true ? "limit" : QUICK_BUY_DEFAULTS.orderType,
    ...(r.orderTypeChosen === true ? { orderTypeChosen: true } : {}),
    instant: r.instant === true,
  };
}

// ── The store ────────────────────────────────────────────────────────────────
// One localStorage key, read through useSyncExternalStore so every reader on
// the page (the bolt, the modal, the chips) shows the same settings. The parsed
// value is cached against the raw string: the hook needs the same object back
// until something changes.
const listeners = new Set<() => void>();
// Used when storage is blocked, so the settings still work for this view.
let memory: QuickBuySettings | null = null;
let cache: { raw: string | null; value: QuickBuySettings } = { raw: null, value: QUICK_BUY_DEFAULTS };
// INSTANT BUY IS NEVER ARMED BY ANOTHER TAB. The key is shared, so switching it
// on in one tab would otherwise turn every open perps tab's chips into senders
// with no action in that tab, perhaps under a resting pointer. So each tab
// keeps its own answer: taken from storage on the first read after a page
// load (where the armed state is on screen from the start), after that set to
// on ONLY by a write made in this tab's own modal, and set to off as soon as
// storage is seen to say off. Instant buy is on here only when storage AND
// this tab both say so. It is decided at read time, not in the storage event:
// a render can read the changed storage before that event arrives.
// Off always crosses tabs at once; presets and the order type are shared.
let tabInstant: boolean | null = null;
let heldCache: { from: QuickBuySettings | null; value: QuickBuySettings } = { from: null, value: QUICK_BUY_DEFAULTS };

/** The stored settings. Browser only: call it from an effect or an event
 *  handler, never while rendering. */
export function readQuickBuy(): QuickBuySettings {
  const value = readStored();
  if (tabInstant === null) tabInstant = value.instant;
  if (!value.instant) tabInstant = false;
  if (tabInstant || !value.instant) return value;
  // The same object back until the stored value changes (the hook needs that).
  if (heldCache.from !== value) heldCache = { from: value, value: { ...value, instant: false } };
  return heldCache.value;
}

function readStored(): QuickBuySettings {
  if (memory) return memory;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(QUICK_BUY_KEY);
  } catch {
    return QUICK_BUY_DEFAULTS;
  }
  if (raw === cache.raw) return cache.value;
  let value = QUICK_BUY_DEFAULTS;
  if (raw !== null) {
    try {
      value = validate(JSON.parse(raw));
    } catch {
      // Not JSON: the defaults stand.
    }
  }
  cache = { raw, value };
  return value;
}

function writeQuickBuy(next: QuickBuySettings) {
  const value = validate(next);
  // A write is this tab's own choice.
  tabInstant = value.instant;
  try {
    const raw = JSON.stringify(value);
    window.localStorage.setItem(QUICK_BUY_KEY, raw);
    cache = { raw, value };
    memory = null;
  } catch {
    memory = value;
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // Another tab changed it: storage wins over this view's memory.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== QUICK_BUY_KEY) return;
    memory = null;
    cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

const serverSnapshot = () => QUICK_BUY_DEFAULTS;

/** The quick-buy settings and their setters. The server and the hydrating
 *  render get the defaults (instant buy off); the stored value arrives right
 *  after. */
export function useQuickBuy(): {
  settings: QuickBuySettings;
  update: (patch: Partial<QuickBuySettings>) => void;
  reset: () => void;
} {
  const settings = useSyncExternalStore(subscribe, readQuickBuy, serverSnapshot);
  const update = useCallback((patch: Partial<QuickBuySettings>) => {
    writeQuickBuy({ ...readQuickBuy(), ...patch });
  }, []);
  const reset = useCallback(() => writeQuickBuy(QUICK_BUY_DEFAULTS), []);
  return { settings, update, reset };
}

// ── The bolt ─────────────────────────────────────────────────────────────────
/** The lightning-bolt button beside Place Order. It only opens the settings; it can
 *  never send an order. Amber and filled while instant buy is on, and its name
 *  says so, so the armed state is never carried by colour alone. */
export function QuickBuyButton({ className }: { className?: string }) {
  const { settings } = useQuickBuy();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    // Focus goes back to where it came from.
    buttonRef.current?.focus();
  }, []);
  const armed = settings.instant;
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={armed ? "Quick buy settings. Instant buy is on." : "Quick buy settings"}
        title={armed ? "Quick buy settings · instant buy is on" : "Quick buy settings"}
        data-quick-buy={armed ? "instant" : "off"}
        onClick={() => setOpen(true)}
        // A held Enter auto-repeats: without this, holding it on Done would
        // close the modal, land back here and open it again.
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        }}
        className={cn(
          "relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition",
          FOCUS_RING,
          armed
            ? "border-[#eab308]/60 bg-[#eab308]/[0.14] text-[#eab308]"
            : "border-[#232723] bg-[#1e221e] text-[#c9d1c9] hover:border-white/20 hover:text-white",
          className
        )}
      >
        <Zap size={18} aria-hidden className={armed ? "fill-[#eab308]" : undefined} />
      </button>
      {open && <QuickBuyModal onClose={close} />}
    </>
  );
}

// ── The modal ────────────────────────────────────────────────────────────────
function Switch({
  checked,
  onChange,
  label,
  describedBy,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  describedBy?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-10 shrink-0 rounded-full border transition-colors duration-150",
        FOCUS_RING,
        checked ? "border-[#eab308] bg-[#eab308]" : "border-[#2c322c] bg-[#232723]"
      )}
    >
      <span
        className={cn(
          "absolute top-[3px] h-4 w-4 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.5)] transition-[left,background-color] duration-150",
          checked ? "left-[19px] bg-black" : "left-[3px] bg-[#8b938b]"
        )}
      />
    </button>
  );
}

/** One preset amount. Uncontrolled, like the header panel's custom amount, so
 *  half-typed text never fights the store; it is committed on blur and on
 *  Enter. A value that is not a number above zero is put back; one above the
 *  cap is brought down to it, so the field never shows a size the venue side
 *  would refuse. */
function PresetField({
  index,
  value,
  onCommit,
}: {
  index: number;
  value: number;
  onCommit: (v: number) => void;
}) {
  return (
    <label className="relative block min-w-0">
      <span className="sr-only">Preset size {index + 1}, in dollars</span>
      <span
        aria-hidden
        className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[12px] font-bold text-[#8b938b]"
      >
        $
      </span>
      <input
        // Re-seeded whenever the stored value changes (Reset, a clamp).
        key={value}
        inputMode="decimal"
        defaultValue={String(value)}
        onChange={(e) => {
          e.currentTarget.value = e.currentTarget.value.replace(/[^0-9.]/g, "");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const n = Number(e.currentTarget.value);
          if (e.currentTarget.value.trim() === "" || !Number.isFinite(n) || n <= 0) {
            e.currentTarget.value = String(value);
            return;
          }
          const clamped = Math.min(QUICK_BUY_MAX_USD, n);
          e.currentTarget.value = String(clamped);
          if (clamped !== value) onCommit(clamped);
        }}
        className="h-10 w-full min-w-0 rounded-lg border border-[#232723] bg-[#1e221e] pl-5 pr-1.5 text-right text-[13px] font-extrabold tabular-nums text-white focus:border-green-400/50 focus:outline-none"
      />
    </label>
  );
}

function QuickBuyModal({ onClose }: { onClose: () => void }) {
  const { settings, update, reset } = useQuickBuy();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const instantNoteId = useId();
  const typeLabelId = useId();
  const presetsLabelId = useId();

  // Focus moves into the dialog when it opens — onto the panel itself, not a
  // control: the bolt can be opened with Enter held down, and a repeating
  // Enter on a focused control would press it (it used to land on "Limit"
  // and silently change the stored order type).
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  // Where the current press began. The scrim closes only for a press that
  // both began and ended on it (a drag out of a field must not close it).
  const pressBeganOnScrim = useRef(false);
  // Escape closes; Tab stays inside. On the document, so it still works if
  // focus was lost to the page behind.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      keepTabInside(e, panelRef.current);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    // Centred over the viewport, so it is never off-screen whatever the width
    // of the column the bolt sits in. A press on the scrim closes it — ON
    // CLICK, NEVER ON POINTERDOWN. The scrim covers Place Order and the size chips;
    // unmounted on pointerdown, a touch's click (hit-tested after the finger
    // lifts) would land on whatever was underneath and could send an order.
    // Closing on click keeps the scrim in place until the click has been
    // delivered to it, and focus then goes back to the bolt and stays there.
    <div
      className="fixed inset-0 z-[60] flex animate-sigma-overlay-in items-center justify-center bg-black/60 p-3"
      onPointerDown={(e) => {
        pressBeganOnScrim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const began = pressBeganOnScrim.current;
        pressBeganOnScrim.current = false;
        if (began && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-quick-buy-modal
        tabIndex={-1}
        className={cn(
          COLUMN_CARD,
          "flex max-h-full w-[min(320px,100%)] flex-col overflow-hidden text-white shadow-[0_18px_40px_-12px_rgba(0,0,0,0.8)] outline-none"
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#232723] px-3 py-2.5">
          <h2 id={titleId} className="flex min-w-0 items-center gap-1.5 text-[13px] font-bold">
            <Zap
              size={15}
              aria-hidden
              className={settings.instant ? "shrink-0 fill-[#eab308] text-[#eab308]" : "shrink-0 text-[#8b938b]"}
            />
            <span className="truncate">Quick buy</span>
            <span className="shrink-0 rounded border border-[#eab308]/40 px-1.5 py-px text-[10px] font-extrabold uppercase tracking-wide text-[#eab308]">
              Testnet
            </span>
          </h2>
          <button
            type="button"
            aria-label="Close quick buy settings"
            onClick={onClose}
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8b938b] transition hover:text-white",
              FOCUS_RING
            )}
          >
            <X size={15} aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {/* The master switch first, as in the header's Quick Buy panel. */}
          <div>
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-bold">Instant buy</span>
              <Switch
                checked={settings.instant}
                onChange={(v) => update({ instant: v })}
                label="Instant buy"
                describedBy={instantNoteId}
              />
            </div>
            <p id={instantNoteId} className="mt-1 text-[11px] leading-snug text-[#8b938b]">
              When on, tapping a size chip sends the order straight away on the test network, with no
              second step. A limit ticket needs a price first.
            </p>
            {/* Announced when it changes; the switch's own state is read too. */}
            <p role="status" className="mt-1 min-h-[16px] text-[11px] font-bold leading-4 text-[#eab308]">
              {settings.instant ? "Instant buy is on." : ""}
            </p>
          </div>

          <div role="group" aria-labelledby={presetsLabelId}>
            <div className="flex items-baseline justify-between gap-2">
              <span id={presetsLabelId} className={MICRO}>
                Preset sizes · USD
              </span>
              <span className="text-[10px] font-semibold tabular-nums text-[#8b938b]">
                Up to ${QUICK_BUY_MAX_USD.toLocaleString("en-US")}
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
              {settings.presets.map((p, i) => (
                <PresetField
                  key={i}
                  index={i}
                  value={p}
                  onCommit={(v) => {
                    const presets = [...settings.presets] as QuickBuySettings["presets"];
                    presets[i] = v;
                    update({ presets });
                  }}
                />
              ))}
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[#8b938b]">
              These are the size chips under the Place Order button.
            </p>
          </div>

          <div role="group" aria-labelledby={typeLabelId}>
            <span id={typeLabelId} className={MICRO}>
              Default order type
            </span>
            <div className={cn(COLUMN_PILL_TRACK, "mt-1.5 flex w-full")}>
              {(["market", "limit"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={settings.orderType === t}
                  onClick={() => update({ orderType: t, orderTypeChosen: true })}
                  className={cn(
                    "h-8 flex-1 rounded-lg text-[12px] font-bold capitalize transition-colors duration-150",
                    FOCUS_RING,
                    settings.orderType === t ? COLUMN_PILL_ON : PILL_OFF
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[#8b938b]">
              Used for a fresh ticket after a market switch. A ticket already being edited is left
              as it is.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#232723] px-3 py-2.5">
          <button
            type="button"
            onClick={reset}
            className={cn("rounded text-[11.5px] font-bold text-[#8b938b] transition hover:text-white", FOCUS_RING)}
          >
            Reset to defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "inline-flex h-9 items-center rounded-lg bg-green-500 px-5 text-[12.5px] font-extrabold text-black transition hover:bg-green-400",
              FOCUS_RING
            )}
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
