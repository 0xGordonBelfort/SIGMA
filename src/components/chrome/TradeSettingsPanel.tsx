"use client";

// TradeSettingsPanel — the ⚡ Quick Buy / Trade Settings BODY, extracted.
//
// WHY THIS FILE EXISTS. The ⚡ button in SigmaTopBar used to open an inline
// 320px dropdown popover. It now follows the platform's orb rule (Go Live
// item 12, Max AI item 14, Diamond Leaderboard, Dex Boosts): POPULATE THE
// DOCKING STATION when the orb is present, fall back to a MODAL when it is
// not. That is two presentations, and two presentations of a LIVE-MONEY
// surface must never be two copies of the markup — the Dex Boost panel
// already learned that lesson (its `variant="inline"` prop exists so a paid
// purchase flow is not forked). So: ONE body, here; two wrappers, in
// SigmaTopBar (<DockTakeoverFrame> and <TakeoverModalShell>).
//
// IT READS THE STORE ITSELF — deliberately, and this is load-bearing rather
// than stylistic. The docked presentation is a ReactNode handed to the
// shell's `dockOverride` slot ONCE, at open time. Had this component taken
// the settings as props, that node would have been frozen with the values
// as of the click: the dock would show 0.5 SOL / 10% while a buy fired at
// whatever the user had since changed. Reading `useQuickBuy()` here means
// both presentations subscribe to the same localStorage-backed store and
// re-render on the same `sigma:quickbuy-changed` event, so they cannot
// disagree — and neither can the ⚡ trigger's own armed styling.
//
// PRESENTATION ONLY. Every write below is byte-for-byte the write the old
// dropdown performed (same keys, same clamps, same "picking a preset also
// arms Quick Buy" behavior, same Reset payload). Nothing here changes what
// a buy executes with; only where the controls are drawn.
//
// LAID OUT FOR A TALL NARROW COLUMN. The dock column is 520px wide and the
// takeover frame fills its full height, so this is sectioned cards at ~470px
// of usable width rather than a 320px dropdown floating in the top of an
// otherwise empty column (the complaint on record from the Dex Boost panel).
// The root fills its host — `h-full` against the dock frame's definite-height
// scroll region pins the footer to the bottom of the column; in the modal
// shell, whose frame is height:auto capped by max-height, `h-full` resolves
// to auto and the flex column simply shrinks (the scroll region's
// overflow-y:auto gives it an automatic minimum size of 0), so the body
// scrolls inside the modal instead of being clipped.

import { useEffect, useState } from "react";
import { Zap } from "lucide-react";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  useQuickBuy,
  writeQuickBuy,
  QUICK_BUY_PRESETS,
  QUICK_BUY_MAX_USD,
  QUICK_BUY_DEFAULTS,
} from "@/lib/quickbuy";
import { TRADE_MIN_USD } from "@/lib/trading/minimum";
import { MAX_SLIPPAGE_PCT } from "@/lib/trading/slippage";

/* ── Building blocks (moved verbatim from SigmaTopBar, spacing re-tuned
   for the wider column: the label/desc column now has ~340px instead of
   ~200px, so descriptions wrap to fewer lines and rows can breathe). ── */

export function SettingsSectionHeader({ label }: { label: string }) {
  return (
    <div className="px-1 pb-1 pt-1 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">
      {label}
    </div>
  );
}

export function SettingsSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-green-500" : "bg-[#2a2e2a]"}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${checked ? "left-[18px]" : "left-0.5"}`}
      />
    </button>
  );
}

function SettingsToggleRow({
  label,
  desc,
  checked,
  onChange,
  icon,
}: {
  label: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-[13px] font-bold text-white">
          {icon}
          {label}
        </div>
        <p className="mt-1 text-[11px] leading-snug text-[#8b938b]">{desc}</p>
      </div>
      <div className="pt-0.5">
        <SettingsSwitch
          checked={checked}
          onChange={onChange}
          ariaLabel={label}
        />
      </div>
    </div>
  );
}

/** Number row — label + one-line desc, unit-suffixed input on the right.
 *  Uncontrolled (defaultValue) so partial typing never fights the store;
 *  valid parses write immediately (probe-friendly). `fieldKey` remounts the
 *  input when the value must be re-seeded from the store — after Reset to
 *  defaults, and once on mount (see the store-sync note in the panel). */
function SettingsNumberRow({
  label,
  desc,
  value,
  suffix,
  step,
  onCommit,
  fieldKey,
  testId,
}: {
  label: string;
  desc: string;
  /** Null = the figure can't be stated yet (live rate pending) — the
   *  field renders "—" and is disabled rather than showing a guess. */
  value: number | null;
  suffix: string;
  step: number;
  onCommit: (v: number) => void;
  fieldKey: string;
  testId?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold text-white">{label}</div>
        <p className="mt-1 text-[11px] leading-snug text-[#8b938b]">{desc}</p>
      </div>
      <label className="flex h-9 w-[116px] shrink-0 items-center gap-1 rounded-lg border border-[#232723] bg-[#0e100e] px-2.5">
        <input
          key={fieldKey}
          type="number"
          inputMode="decimal"
          step={step}
          min={0}
          defaultValue={value ?? undefined}
          placeholder={value == null ? "—" : undefined}
          disabled={value == null}
          data-testid={testId}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n > 0) onCommit(n);
          }}
          className="min-w-0 flex-1 bg-transparent text-right font-mono text-[12.5px] font-bold tabular-nums text-white focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="shrink-0 font-mono text-[10px] font-bold uppercase text-[#8b938b]">
          {suffix}
        </span>
      </label>
    </div>
  );
}

/** The card every section wears — one raised panel per group, so the
 *  column reads as three blocks instead of one long undifferentiated
 *  list at 520px wide. */
const CARD =
  "rounded-xl border border-[#232723] bg-[#161916] px-3.5 shadow-[0_1px_0_0_rgba(255,255,255,0.02)_inset]";

export function TradeSettingsPanel({
  /** Closes the presentation this body is mounted in (the dock takeover
   *  or the modal). Wired to the footer's Done. */
  onDone,
}: {
  onDone: () => void;
}) {
  // THE store — not a prop. See the file header: a props copy would let the
  // docked node go stale against the buy path.
  const quickBuy = useQuickBuy();
  // The same switch resolveSniperPlan reads: without a configured Jito relay
  // the MEV toggle protects nothing, and the copy must say so.
  const jitoConfigured = Boolean(process.env.NEXT_PUBLIC_JITO_RELAY_URL);
  // Remounts the uncontrolled settings inputs after Reset to defaults.
  const [resetNonce, setResetNonce] = useState(0);

  // ── STORE-SYNC REMOUNT — a live-money correctness fix, not a nicety ──
  // useQuickBuy() is SSR-safe: its first render returns QUICK_BUY_DEFAULTS
  // and the saved settings arrive in a mount effect. The old dropdown never
  // noticed, because it lived in SigmaTopBar — mounted at page load, long
  // synced by the time the panel opened. THIS panel mounts on the click that
  // opens it, so its first render sees the defaults; the three number fields
  // are uncontrolled (defaultValue), so they would freeze those defaults on
  // screen — a panel reading "0.001 SOL priority fee / 10% slippage" while
  // the buy path actually used 0.004 and 7%. Observed, not theoretical.
  // Flipping this once after mount changes the fields' key, so they re-seed
  // from the now-synced store before the user can touch anything. The
  // controlled inputs (slider, switches, presets) were always correct.
  const [storeSynced, setStoreSynced] = useState(false);
  useEffect(() => setStoreSynced(true), []);
  const fieldKey = `${resetNonce}:${storeSynced ? "sync" : "init"}`;

  /* True when the saved amount is NOT one of the presets — i.e. the user
     typed their own. Drives which control reads as selected, so the panel
     never shows a preset lit up while a different custom number is what the
     bolt will actually trade. */
  const customActive = !QUICK_BUY_PRESETS.includes(quickBuy.amountUsd);
  // Live rate — ONLY for stating the SOL-stored execution knobs
  // (priority fee / tip) in dollars; entry disabled while it's down.
  const { price: solUsd } = useSolUsd();

  return (
    <div
      data-testid="trade-settings-panel"
      className="flex h-full min-h-0 flex-col bg-[#151815]"
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
        {/* ── QUICK BUY master + preset amount ───────────────────────── */}
        <section className={`${CARD} py-3.5`}>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[14px] font-bold text-white">
                <Zap
                  size={15}
                  className={
                    quickBuy.on
                      ? "fill-green-300 text-green-300"
                      : "text-[#8b938b]"
                  }
                />
                Quick Buy
              </div>
              <p className="mt-1 text-[11px] leading-snug text-[#8b938b]">
                One click buys instantly at your preset amount — every Buy
                button becomes ⚡.
              </p>
            </div>
            <div className="pt-0.5">
              <SettingsSwitch
                checked={quickBuy.on}
                ariaLabel="Quick Buy"
                onChange={() => writeQuickBuy({ ...quickBuy, on: !quickBuy.on })}
              />
            </div>
          </div>

          {/* ── BUY / SELL MODE (founder 2026-08-16) ───────────────────────
              The bolt's DIRECTION, not a second amount: one SOL number serves
              both legs (spend this much / receive about this much). The
              armed-state colour follows this — yellow to buy, red to sell —
              so the segment is tinted the same way, and a user who has armed
              a red bolt has already seen red here.

              A segmented control rather than a switch: "off/on" cannot say
              WHICH of two directions is selected, and a mis-read direction on
              a two-tap control spends real money the wrong way. */}
          <div className="mt-3.5 grid grid-cols-2 gap-2">
            {(["buy", "sell"] as const).map((m) => {
              const active = quickBuy.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => writeQuickBuy({ ...quickBuy, mode: m })}
                  aria-pressed={active}
                  data-testid={`quickbuy-mode-${m}`}
                  className={`h-9 rounded-lg font-mono text-[11px] font-extrabold uppercase tracking-[0.14em] transition ${
                    active
                      ? m === "buy"
                        ? "bg-green-500/20 text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.45)]"
                        : "bg-rose-500/20 text-rose-300 shadow-[inset_0_0_0_1px_rgba(244,63,94,0.45)]"
                      : "bg-[#0e100e] text-[#8b938b] shadow-[inset_0_0_0_1px_#232723] hover:text-white"
                  }`}
                >
                  {m === "buy" ? "Quick Buy" : "Quick Sell"}
                </button>
              );
            })}
          </div>

          <div className="mt-3.5 flex items-baseline justify-between px-0.5">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">
              {/* The label has to follow the mode: "per buy" over a red
                  armed bolt would describe the wrong trade. */}
              {quickBuy.mode === "sell" ? "USD per sell" : "USD per buy"}
            </span>
            <span
              className={`font-mono text-[11.5px] font-extrabold tabular-nums ${quickBuy.on ? "text-green-300" : "text-[#8b938b]"}`}
            >
              $ {quickBuy.amountUsd}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-5 gap-2">
            {QUICK_BUY_PRESETS.map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() =>
                  writeQuickBuy({ ...quickBuy, on: true, amountUsd: amt })
                }
                aria-pressed={quickBuy.amountUsd === amt}
                className={`h-11 rounded-lg font-mono text-[13px] font-extrabold tabular-nums transition ${
                  quickBuy.amountUsd === amt
                    ? "bg-green-500/20 text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.4)]"
                    : "bg-[#0e100e] text-[#8b938b] shadow-[inset_0_0_0_1px_#232723] hover:text-white"
                }`}
              >
                {amt}
              </button>
            ))}
          </div>

          {/* ── CUSTOM AMOUNT (founder 2026-08-16) ─────────────────────────
              "a custom amount field" (founder 2026-08-16) — a dollar
              figure since the USD-first re-denomination.

              Uncontrolled, like SettingsNumberRow above, so partial typing
              ("0." on the way to "0.25") never fights the store mid-keystroke.
              Committed on blur AND on Enter, because a user who types a value
              and taps the bolt straight away never blurs the field — losing
              their amount silently at exactly the moment it matters.

              `customActive` is what makes a typed value feel saved: with a
              custom number the presets all go dim, so the panel never shows
              two selected amounts at once. */}
          <div className="mt-2 flex items-center gap-2">
            <label
              htmlFor="quickbuy-custom-amount"
              className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]"
            >
              Custom
            </label>
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[12px] font-bold text-[#8b938b]">
                $
              </span>
              <input
                id="quickbuy-custom-amount"
                key={`custom-${quickBuy.amountUsd}-${resetNonce}`}
                type="number"
                min={TRADE_MIN_USD}
                max={QUICK_BUY_MAX_USD}
                step={1}
                inputMode="decimal"
                defaultValue={quickBuy.amountUsd}
                data-testid="quickbuy-custom-amount"
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const n = Number(e.currentTarget.value);
                  // Reject anything that is not a positive finite number and
                  // put the stored value back, rather than writing 0/NaN and
                  // arming a bolt that would trade nothing.
                  if (!Number.isFinite(n) || n <= 0) {
                    e.currentTarget.value = String(quickBuy.amountUsd);
                    return;
                  }
                  // Clamp on input too, so the field can never SHOW a number
                  // the store would silently reduce on the next read.
                  const clamped = Math.max(TRADE_MIN_USD, Math.min(QUICK_BUY_MAX_USD, n));
                  e.currentTarget.value = String(clamped);
                  writeQuickBuy({ ...quickBuy, on: true, amountUsd: clamped });
                }}
                className={`h-11 w-full rounded-lg bg-[#0e100e] pl-7 pr-2.5 text-right font-mono text-[13px] font-extrabold tabular-nums text-white outline-none transition focus:shadow-[inset_0_0_0_1px_rgba(74,222,128,0.55)] ${
                  customActive
                    ? "shadow-[inset_0_0_0_1px_rgba(74,222,128,0.4)]"
                    : "shadow-[inset_0_0_0_1px_#232723]"
                }`}
              />
            </div>
          </div>
        </section>

        {/* ── EXECUTION ──────────────────────────────────────────────── */}
        <SettingsSectionHeader label="Execution" />
        <section className={`${CARD} divide-y divide-[#232723]`}>
          <div className="py-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-bold text-white">
                  Max slippage
                </div>
                <p className="mt-1 text-[11px] leading-snug text-[#8b938b]">
                  Largest price move you&apos;ll accept before the trade fails.
                  Applies to ⚡ quick buys and sells in docks and live rooms;
                  the token trade panel uses its active trade preset.
                </p>
              </div>
              <label className="flex h-9 w-[116px] shrink-0 items-center gap-1 rounded-lg border border-[#232723] bg-[#0e100e] px-2.5">
                <input
                  key={fieldKey}
                  type="number"
                  inputMode="decimal"
                  step={1}
                  min={0}
                  max={MAX_SLIPPAGE_PCT}
                  defaultValue={quickBuy.maxSlippagePct}
                  data-testid="setting-slippage"
                  onChange={(e) => {
                    // Same ceiling the servers enforce (the quote route 400s
                    // above it), so the field can never arm a value no trade
                    // will accept.
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n > 0 && n <= MAX_SLIPPAGE_PCT)
                      writeQuickBuy({ ...quickBuy, maxSlippagePct: n });
                  }}
                  onBlur={(e) => {
                    // Re-seed from what was actually stored: an out-of-range
                    // entry (150, 0, blank) used to stay on screen while the
                    // store kept the previous value.
                    const n = Number(e.currentTarget.value);
                    if (!Number.isFinite(n) || n <= 0) {
                      e.currentTarget.value = String(quickBuy.maxSlippagePct);
                      return;
                    }
                    const clamped = Math.min(MAX_SLIPPAGE_PCT, n);
                    e.currentTarget.value = String(clamped);
                    if (clamped !== quickBuy.maxSlippagePct)
                      writeQuickBuy({ ...quickBuy, maxSlippagePct: clamped });
                  }}
                  className="min-w-0 flex-1 bg-transparent text-right font-mono text-[12.5px] font-bold tabular-nums text-white focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="shrink-0 font-mono text-[10px] font-bold text-[#8b938b]">
                  %
                </span>
              </label>
            </div>
            {/* slider — tracks + drives the same store value */}
            <input
              type="range"
              min={1}
              max={MAX_SLIPPAGE_PCT}
              step={1}
              value={Math.min(
                MAX_SLIPPAGE_PCT,
                Math.max(1, Math.round(quickBuy.maxSlippagePct))
              )}
              aria-label="Max slippage slider"
              data-testid="setting-slippage-slider"
              onChange={(e) =>
                writeQuickBuy({
                  ...quickBuy,
                  maxSlippagePct: Number(e.target.value),
                })
              }
              className="mt-3 h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2a2e2a] accent-green-400"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#8b938b]">
              <span>1%</span>
              <span>50%</span>
            </div>
          </div>

          <SettingsNumberRow
            label="Priority fee"
            desc="Paid to validators to land your trade faster on-chain. Applies to ⚡ quick buys and sells in docks and live rooms; the token trade panel uses its active trade preset."
            value={
              solUsd != null
                ? Number((quickBuy.priorityFeeSol * solUsd).toFixed(2))
                : null
            }
            suffix="USD"
            step={0.01}
            fieldKey={`${fieldKey}:${solUsd != null ? "usd" : "wait"}`}
            testId="setting-priority-fee"
            onCommit={(v) => {
              if (solUsd != null)
                writeQuickBuy({ ...quickBuy, priorityFeeSol: v / solUsd });
            }}
          />
          <SettingsToggleRow
            label="MEV protection"
            desc={
              jitoConfigured
                ? "Sends trades on the bonding curve to the Jito block engine as a bundle instead of the public mempool, for a small relay tip per trade (Jito requires one). Graduated tokens trade on the Sigma DEX pool, which still goes out over public RPC."
                : "Not available here yet — no Jito relay is configured, so every trade goes out over public RPC whatever this is set to. Nothing extra is charged."
            }
            checked={quickBuy.mevProtection}
            onChange={(v) => writeQuickBuy({ ...quickBuy, mevProtection: v })}
          />
          {/* Tip is hidden: no execution path reads `tipSol` (the Jito tip is
              fixed by the routing plan). The stored value is kept so it comes
              back unchanged when a path consumes it. */}
        </section>

        {/* ── BEHAVIOR ── hidden: Auto-approve and Sniper Gas were saved but no
            trade path read them. Their stored values are kept; restore the
            rows when an execution path consumes `autoApprove` / `sniperGas`. */}
      </div>

      {/* Footer — Reset to defaults · Done. shrink-0 so it pins to the
          bottom of the dock column and to the bottom of the modal frame. */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#232723] bg-[#151815] px-3.5 py-3">
        <button
          type="button"
          data-testid="settings-reset"
          onClick={() => {
            writeQuickBuy({ ...QUICK_BUY_DEFAULTS });
            setResetNonce((n) => n + 1);
          }}
          className="text-[11.5px] font-bold text-[#8b938b] transition hover:text-white"
        >
          Reset to defaults
        </button>
        <button
          type="button"
          data-testid="settings-done"
          onClick={onDone}
          className="inline-flex h-9 items-center rounded-lg bg-green-500 px-5 text-[12.5px] font-extrabold text-black transition hover:bg-green-400 active:scale-[0.97]"
        >
          Done
        </button>
      </div>
    </div>
  );
}
