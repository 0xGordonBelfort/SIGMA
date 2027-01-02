"use client";

// Max AI · Co-Pilot — founder-only working surface embedded in
// the redesigned Founder Dashboard. Three things:
//   1. A chat with Max. It posts to the REAL /api/max/chat (the same
//      LLM + Core Lore pipeline Max uses everywhere). It used to push a
//      random canned line after a fake 900ms delay, so the founder got
//      made-up answers to metric questions. Max has NO live-metrics
//      access — the copy says so; it answers from Core Lore.
//   2. A compact controls column: lore stats + the Manage Max AI link.
//      The feature-flag toggles that used to sit here were useState
//      only (nothing persisted, Max's behaviour never changed); they are
//      shown as "not wired" until a MaxFeatureFlag table backs them.
//   3. "Save to lore" on Max's replies POSTs /api/admin/max-lore as an
//      INACTIVE draft, so it can be reviewed in the editor before it
//      feeds Max's prompt. It used to only flip a local flag.
//
// Visual language follows the polish pass used on the
// CreateMarketDrawer: gradient hairlines, soft inner-glow ring,
// ink-900/60 input wells with green focus rings, premium green
// CTA with floating shadow. Keeps the founder dashboard cohesive
// with the rest of the app's premium chrome.

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  Bookmark,
  Loader2,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface MaxCoPilotPanelProps {
  loreEntryCount: number;
  lorePinnedCount: number;
  lastLoreEditAgo: string;
  /** "default" = side-by-side chat + controls column (inline use).
   *  "rail"    = single vertical stack — chat fills available
   *              height, controls collapse to a compact footer.
   *              Use this when the panel lives in the global
   *              right-rail slot at xl+. */
  variant?: "default" | "rail";
}

type ChatRole = "you" | "max";
interface ChatTurn {
  id: string;
  role: ChatRole;
  text: string;
  saved?: boolean;
  saving?: boolean;
  saveError?: string | null;
  /** Local notices (errors) — never sent as history or saved to lore. */
  system?: boolean;
}

const FEATURE_FLAGS = [
  {
    key: "liveChat",
    label: "Live chat replies",
    desc: "Maxx answers questions in active stream chat.",
  },
  {
    key: "dmReplies",
    label: "DM replies",
    desc: "Reply to DMs sent directly to @max.",
  },
  {
    key: "voiceAnswer",
    label: "Voice answers",
    desc: "Speak responses in audio rooms.",
  },
  {
    key: "modActions",
    label: "Mod actions",
    desc: "Allow Maxx to mute or hide content.",
  },
] as const;

export function MaxCoPilotPanel({
  loreEntryCount,
  lorePinnedCount,
  lastLoreEditAgo,
  variant = "default",
}: MaxCoPilotPanelProps) {
  const [transcript, setTranscript] = useState<ChatTurn[]>([
    {
      id: "seed-1",
      role: "max",
      system: true,
      text: "Ask me anything Core Lore covers. I can't read live metrics yet — revenue and room stats are on the dashboard.",
    },
  ]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const t = draft.trim();
    if (!t || thinking) return;
    const youId = `you-${Date.now()}`;
    const history = transcript
      .filter((x) => !x.system)
      .map((x) => ({ role: x.role === "max" ? "max" : "user", body: x.text }));
    setTranscript((prev) => [...prev, { id: youId, role: "you", text: t }]);
    setDraft("");
    setThinking(true);
    try {
      const res = await fetch("/api/max/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: t, history }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        message?: string;
      };
      if (!res.ok || !data.reply) {
        throw new Error(
          data.message ?? `Maxx couldn't answer (${res.status}). Try again.`
        );
      }
      setTranscript((prev) => [
        ...prev,
        { id: `max-${Date.now()}`, role: "max", text: data.reply as string },
      ]);
    } catch (err) {
      setTranscript((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "max",
          system: true,
          text: (err as Error).message,
        },
      ]);
    } finally {
      setThinking(false);
    }
  }

  async function saveToLore(id: string) {
    const turn = transcript.find((t) => t.id === id);
    if (!turn || turn.saved || turn.saving) return;
    const patch = (p: Partial<ChatTurn>) =>
      setTranscript((prev) =>
        prev.map((t) => (t.id === id ? { ...t, ...p } : t))
      );
    patch({ saving: true, saveError: null });
    try {
      const title = turn.text.replace(/\s+/g, " ").trim().slice(0, 80);
      const res = await fetch("/api/admin/max-lore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title || "Co-Pilot note",
          content: turn.text.slice(0, 8000),
          category: "GENERAL",
          // Draft: reviewed in Manage Max AI before it shapes Max's prompt.
          isActive: false,
          tags: ["co-pilot"],
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        throw new Error(data.message ?? data.error ?? `Save failed (${res.status})`);
      }
      patch({ saving: false, saved: true });
    } catch (err) {
      patch({ saving: false, saveError: (err as Error).message });
    }
  }

  const isRail = variant === "rail";

  return (
    <div
      className={cn(
        isRail
          ? // Rail variant: single tall vertical stack. Chat
            // takes the available height (the parent constrains
            // it to the rail's h-screen container), controls
            // collapse to a compact footer beneath.
            "flex flex-col gap-3 h-full"
          : // Default variant: side-by-side chat + controls
            // column on lg+.
            "grid grid-cols-1 lg:grid-cols-[1fr_220px] gap-4"
      )}
    >
      {/* ── Chat surface ── */}
      <div
        className={cn(
          "flex flex-col rounded-2xl border border-ink-700/80 bg-ink-900/40 overflow-hidden",
          isRail ? "flex-1 min-h-0" : "min-h-[360px]"
        )}
      >
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
          {transcript.map((t) => (
            <div
              key={t.id}
              className={cn(
                "max-w-[88%]",
                t.role === "you" ? "ml-auto" : ""
              )}
            >
              <div
                className={cn(
                  "rounded-2xl px-4 py-3 text-[13px] leading-relaxed",
                  t.role === "you"
                    ? "bg-ink-800 text-white border border-ink-700"
                    : "bg-green-500/8 text-ink-100 border border-green-500/25"
                )}
                style={
                  t.role === "max"
                    ? {
                        boxShadow:
                          "0 0 18px -6px rgba(74,222,128,0.15)",
                      }
                    : undefined
                }
              >
                {t.text}
              </div>
              {t.role === "max" && !t.system && (
                <button
                  type="button"
                  onClick={() => saveToLore(t.id)}
                  disabled={t.saved || t.saving}
                  className={cn(
                    "mt-1 inline-flex items-center gap-1 text-[11px] font-semibold transition",
                    t.saved
                      ? "text-green-300 cursor-default"
                      : "text-ink-500 hover:text-ink-200"
                  )}
                >
                  {t.saving ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Bookmark size={11} />
                  )}
                  {t.saved
                    ? "Saved to lore as a draft"
                    : t.saveError
                      ? `Save failed — ${t.saveError}`
                      : "Save to lore"}
                </button>
              )}
            </div>
          ))}
          {thinking && (
            <div className="max-w-[88%] inline-flex items-center gap-2 text-[12px] text-ink-400 px-2 py-1">
              <Loader2 size={12} className="animate-spin" />
              Maxx is thinking…
            </div>
          )}
        </div>
        {/* Composer */}
        <form
          onSubmit={send}
          className="shrink-0 relative border-t border-ink-700/60 bg-ink-900/40"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask Maxx (answers from Core Lore)"
            disabled={thinking}
            className="w-full bg-transparent text-[13px] text-white placeholder-ink-500 px-4 py-3.5 pr-12 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim() || thinking}
            aria-label="Send"
            className={cn(
              "absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 rounded-full inline-flex items-center justify-center transition",
              draft.trim() && !thinking
                ? "bg-green-400 text-black hover:bg-green-300"
                : "bg-ink-800 text-ink-600 cursor-not-allowed"
            )}
            style={
              draft.trim() && !thinking
                ? {
                    boxShadow:
                      "0 6px 16px -6px rgba(74,222,128,0.55)",
                  }
                : undefined
            }
          >
            <ArrowRight size={14} />
          </button>
        </form>
      </div>

      {/* ── Controls column ──
          In RAIL mode this collapses into a compact horizontal
          footer underneath the chat (two side-by-side cards
          + a thin feature-flag strip) so the chat surface
          dominates the tall rail. Spacing in rail mode is
          intentionally tight (space-y-2) so chat absorbs as
          much vertical real estate as possible. */}
      <div
        className={cn(
          isRail ? "shrink-0 space-y-2" : "space-y-3"
        )}
      >
        {/* Lore stats — inline, no longer a link to a separate
            page. Shows Entries · Pinned · Last edit as a 3-column
            mini-grid so the founder can scan Max's knowledge state
            without leaving the dashboard. */}
        <div
          className={cn(
            "rounded-2xl border border-ink-700/80 bg-ink-900/40",
            isRail ? "p-3" : "p-4"
          )}
        >
          <div className="flex items-center gap-2 mb-2.5">
            <span
              className="text-[10px] uppercase font-bold text-ink-300"
              style={{ letterSpacing: "0.14em" }}
            >
              Core lore
            </span>
            <div className="flex-1 h-px bg-gradient-to-r from-ink-700/60 via-ink-700/30 to-transparent" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <LoreStat label="Entries" value={loreEntryCount.toLocaleString()} />
            <LoreStat
              label="Pinned"
              value={lorePinnedCount.toLocaleString()}
            />
            <LoreStat
              label="Edited"
              value={lastLoreEditAgo}
              mono
            />
          </div>
        </div>

        {/* Model */}
        <div
          className={cn(
            "rounded-2xl border border-ink-700/80 bg-ink-900/40",
            isRail ? "p-3" : "p-4"
          )}
        >
          <div className="flex items-center justify-between">
            <span
              className="text-[10px] uppercase font-bold text-ink-300"
              style={{ letterSpacing: "0.14em" }}
            >
              Model
            </span>
            <span className="text-[10.5px] text-ink-500 font-mono">
              /api/max/chat
            </span>
          </div>
          <div className="flex items-baseline justify-between mt-1.5">
            {/* The real pipeline (src/lib/max/llm.ts): Anthropic, model
                from ANTHROPIC_MAX_MODEL. It used to say "GPT-5". */}
            <div className="text-[15px] font-bold text-white">Claude</div>
            <div className="text-[11px] text-ink-400 font-mono">
              + Core Lore
            </div>
          </div>
        </div>

        {/* Feature flags */}
        <div className={cn(
          "rounded-2xl border border-ink-700/80 bg-ink-900/40",
          isRail ? "p-3" : "p-3.5"
        )}>
          {/* (rail padding intentionally matches the lore + model
              cards above so the four control surfaces share a
              consistent vertical rhythm.) */}
          <span className="text-[10px] uppercase font-bold text-ink-300 block mb-2" style={{letterSpacing:"0.14em"}}>
            Feature flags
          </span>
          <div className={cn(isRail ? "grid grid-cols-2 gap-x-3 gap-y-1.5" : "space-y-2")}>
            {/* Display only. These were clickable useState toggles that
                persisted nothing and changed none of Max's behaviour. Shown
                disabled until a MaxFeatureFlag table + route back them. */}
            {FEATURE_FLAGS.map((f) => (
              <div
                key={f.key}
                className="w-full flex items-center justify-between gap-2 text-left opacity-60"
                title={`${f.desc} Not wired yet.`}
              >
                <span className="text-[11.5px] text-ink-300 truncate">
                  {f.label}
                </span>
                <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wider text-ink-500">
                  Not wired
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Manage Max AI — the canonical link to the full lore +
            settings editor. Promoted from a quiet ghost button to
            a solid green-gradient CTA with a floating glow shadow
            so the rail clearly tells the founder "this is the
            way in to the editor." Matches the Go Live button's
            visual language. */}
        <Link
          href="/admin/max-lore"
          className={cn(
            "group inline-flex items-center justify-center gap-1.5 w-full rounded-2xl text-[13px] font-extrabold tracking-tight",
            "bg-gradient-to-b from-green-400 to-green-500 text-black border border-green-300/60",
            "hover:from-green-300 hover:to-green-400 hover:-translate-y-px",
            "transition-all duration-150 ease-out active:scale-[0.985]",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40",
            isRail ? "py-3" : "py-2.5"
          )}
          style={{
            boxShadow: [
              "0 10px 24px -8px rgba(74, 222, 128, 0.55)",
              "0 2px 0 0 rgba(0, 0, 0, 0.25) inset",
              "0 1px 0 0 rgba(255, 255, 255, 0.25) inset",
            ].join(", "),
          }}
        >
          <Sparkles size={13} />
          Manage Maxx AI
          <ArrowRight
            size={13}
            className="transition-transform duration-150 group-hover:translate-x-0.5"
          />
        </Link>
      </div>
    </div>
  );
}

/** Single small stat used inside the inline Lore card. Three of
 *  these line up in a 3-col grid so Entries · Pinned · Last edit
 *  read at a glance without ever leaving the dashboard. */
function LoreStat({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div>
      <div
        className="text-[9.5px] uppercase font-bold text-ink-400 leading-none"
        style={{ letterSpacing: "0.14em" }}
      >
        {label}
      </div>
      <div
        className={cn(
          "text-[14px] font-extrabold text-white mt-1.5 leading-none tabular-nums truncate",
          mono && "font-mono"
        )}
      >
        {value}
      </div>
    </div>
  );
}
