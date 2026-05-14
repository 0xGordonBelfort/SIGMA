// Sigma DEX teaser page — accessible from the sidebar entry that's
// labeled "Coming Soon". The route exists so the link resolves rather
// than 404'ing, but the actual swap UI is still unbuilt. Page content
// describes what it'll be when it ships.
import {
  ArrowLeftRight,
  Bot,
  Sparkles,
  Layers,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { Card } from "@/components/ui/Card";

export const metadata = {
  title: "DEX — Coming Soon · Sigma",
};

export default function DexPage() {
  return (
    <div className="space-y-8">
      {/* Hero */}
      <header>
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center"
            aria-hidden
          >
            <ArrowLeftRight size={18} className="text-white" />
          </span>
          <span
            className="text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-full border border-green-400 text-green-400"
            style={{
              textShadow: "0 0 6px rgba(74, 222, 128, 0.85)",
              boxShadow: "0 0 6px rgba(74, 222, 128, 0.45)",
            }}
          >
            Coming Soon
          </span>
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">Sigma DEX</h1>
        <p className="text-sm text-ink-300 mt-2 max-w-prose">
          A decentralized exchange built natively into the Sigma platform —
          powered by AI-driven trading capabilities, with{" "}
          <span className="text-white font-semibold">agentic trading</span> as
          a core future feature for autonomous trade execution.
        </p>
      </header>

      {/* Long-form description */}
      <Card className="p-6 border border-ink-600">
        <h2 className="text-lg font-bold mb-3">What it will be</h2>
        <div className="space-y-3 text-sm text-ink-200 leading-relaxed max-w-prose">
          <p>
            Sigma DEX is a non-custodial spot exchange that lets you swap
            SPL tokens, stables, and partner-listed assets directly from
            your connected Solana wallet without leaving the app. No KYC,
            no centralized order book, no trust assumptions beyond the
            on-chain liquidity it routes through.
          </p>
          <p>
            What sets it apart is the{" "}
            <span className="text-white font-semibold">
              AI trading layer
            </span>{" "}
            sitting on top of the swap. You'll be able to describe an
            intent in natural language — "DCA $100/week into SOL while
            it's under $200" or "sell half of my position if {`<TICKER>`}{" "}
            drops more than 8% in 4 hours" — and the platform will
            translate that into a deterministic plan, watch the chain,
            and execute the trades when conditions match.
          </p>
          <p>
            Down the road, that same engine becomes a full{" "}
            <span className="text-white font-semibold">
              agentic trading
            </span>{" "}
            surface: persistent agents you delegate authority to, that
            execute autonomously inside spending caps and risk rails you
            define. Always your keys, always your rules.
          </p>
        </div>
      </Card>

      {/* Capability tiles */}
      <section>
        <h2 className="text-sm font-bold uppercase tracking-wider text-ink-300 mb-3">
          What's coming
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Capability
            icon={<ArrowLeftRight size={14} className="text-white" />}
            title="In-app swaps"
            subtitle="Solana SPL tokens, stables, and partner listings — routed for best execution."
          />
          <Capability
            icon={<Sparkles size={14} className="text-yellow-300" />}
            title="AI-driven trading"
            subtitle="Describe an intent in plain English, the engine builds the plan and executes when conditions hit."
          />
          <Capability
            icon={<Bot size={14} className="text-green-300" />}
            title="Agentic trading"
            subtitle="Autonomous agents executing inside the risk rails you set. Persistent, revocable, on-chain auditable."
          />
          <Capability
            icon={<Layers size={14} className="text-violet-300" />}
            title="Cross-chain (later)"
            subtitle="Bitcoin, Ethereum, and inscription assets joining once on-chain verification layers ship."
          />
          <Capability
            icon={<ShieldCheck size={14} className="text-blue-300" />}
            title="Non-custodial"
            subtitle="Your keys, your tokens. Sigma never holds funds — every swap signs with your connected wallet."
          />
          <Capability
            icon={<Zap size={14} className="text-pink-300" />}
            title="Live-space integration"
            subtitle="Trade alongside live commentary. Hosts can ship the same plan to listeners with one tap."
          />
        </div>
      </section>

      <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-3 text-[12px] text-ink-300 max-w-prose">
        Crypto trading carries real risk and is volatile. Always use caution
        and only put capital in motion that you can afford to lose. Agentic
        execution will ship behind explicit per-agent spending caps,
        revocable approvals, and on-chain audit trails so you can see
        exactly what was executed on your behalf and why.
      </div>
    </div>
  );
}

function Capability({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 px-4 py-3">
      <div className="inline-flex items-center gap-1.5 text-sm font-bold text-white">
        {icon}
        {title}
      </div>
      <div className="text-[12px] text-ink-400 mt-0.5">{subtitle}</div>
    </div>
  );
}
