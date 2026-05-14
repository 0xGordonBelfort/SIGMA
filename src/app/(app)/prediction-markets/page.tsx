// Prediction Markets teaser page — accessible from the sidebar entry
// labeled "Coming Soon". The route exists so the link resolves rather
// than 404'ing, but the actual market UI is still unbuilt. Page content
// describes what it'll be when it ships.
import {
  TrendingUp,
  Sparkles,
  Bot,
  ShieldCheck,
  Layers,
  LineChart,
} from "lucide-react";
import { Card } from "@/components/ui/Card";

export const metadata = {
  title: "Prediction Markets — Coming Soon · Sigma",
};

export default function PredictionMarketsPage() {
  return (
    <div className="space-y-8">
      {/* Hero */}
      <header>
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center"
            aria-hidden
          >
            <TrendingUp size={18} className="text-white" />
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
        <h1 className="text-3xl font-extrabold tracking-tight">
          Prediction Markets
        </h1>
        <p className="text-sm text-ink-300 mt-2 max-w-prose">
          An{" "}
          <span className="text-white font-semibold">
            AI-driven prediction market platform
          </span>{" "}
          using algorithmic models to power accurate market forecasting and
          let users speculate on future events.
        </p>
      </header>

      {/* Long-form description */}
      <Card className="p-6 border border-ink-600">
        <h2 className="text-lg font-bold mb-3">What it will be</h2>
        <div className="space-y-3 text-sm text-ink-200 leading-relaxed max-w-prose">
          <p>
            Sigma Prediction Markets turns the conversation already happening
            in live spaces into{" "}
            <span className="text-white font-semibold">
              tradable opinion
            </span>
            . Anything with a clean resolution criterion — a token launch
            hitting a market cap, a founder shipping by a date, an election
            outcome, a sports result, an on-chain milestone — becomes a
            market with yes/no shares you can buy and sell.
          </p>
          <p>
            What sets it apart is the{" "}
            <span className="text-white font-semibold">
              AI forecasting layer
            </span>{" "}
            sitting on top of every market. Algorithmic models continuously
            ingest news, on-chain data, social signals, and historical base
            rates to publish a model-implied probability alongside the
            crowd's price. Big spreads between the two are exactly where
            traders find edge — and where the platform surfaces the most
            interesting markets.
          </p>
          <p>
            Markets resolve via on-chain oracles for objective outcomes
            (price feeds, contract state, public APIs) and a community-
            backed dispute window for subjective ones. Settlement is in
            USDC on Solana — same wallet, same rails as Super Chats and
            future DEX swaps — so balances stay liquid and composable.
          </p>
          <p>
            Hosts can spin up a market straight from a live space ("Will{" "}
            {`<TICKER>`} hit $1B FDV by Friday?") and pin it to the room.
            Listeners trade in real time, the model price updates as new
            data lands, and the resolved market becomes part of the host's
            track record on Sigma.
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
            icon={<TrendingUp size={14} className="text-white" />}
            title="Speculate on future events"
            subtitle="Buy yes/no shares on outcomes that matter to founders, traders, and creators."
          />
          <Capability
            icon={<Sparkles size={14} className="text-yellow-300" />}
            title="AI-implied probability"
            subtitle="Algorithmic models publish a model price alongside the market price — spot mispricings instantly."
          />
          <Capability
            icon={<Bot size={14} className="text-green-300" />}
            title="Continuous data ingest"
            subtitle="News, on-chain telemetry, social signals, and historical base rates feed the forecasting engine 24/7."
          />
          <Capability
            icon={<LineChart size={14} className="text-violet-300" />}
            title="Live-space markets"
            subtitle="Hosts spin up markets mid-stream. Listeners trade in real time as the conversation moves price."
          />
          <Capability
            icon={<ShieldCheck size={14} className="text-blue-300" />}
            title="On-chain resolution"
            subtitle="Objective outcomes settle via oracles; subjective ones pass through a community dispute window."
          />
          <Capability
            icon={<Layers size={14} className="text-pink-300" />}
            title="USDC settlement"
            subtitle="Same Solana rails as Super Chats and the upcoming DEX. Win, withdraw, redeploy — no friction."
          />
        </div>
      </section>

      <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-3 text-[12px] text-ink-300 max-w-prose">
        Prediction markets carry real risk and outcomes can move against you
        fast — only put capital on the line that you can afford to lose.
        Model-implied prices are guidance, not advice; final resolution is
        on-chain and verifiable.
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
