// Redacted Launchpad teaser — sidebar entry resolves here. Page describes
// what the AI-driven launchpad is going to do when it ships. Sidebar
// retains the Rocket icon + Coming Soon badge.
import {
  Rocket,
  Sparkles,
  Cpu,
  ShieldCheck,
  Search,
  Coins,
} from "lucide-react";
import { Card } from "@/components/ui/Card";

export const metadata = {
  title: "[REDACTED] Launchpad — Coming Soon · Sigma",
};

export default function LaunchpadPage() {
  return (
    <div className="space-y-8">
      {/* Hero */}
      <header>
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center"
            aria-hidden
          >
            <Rocket size={18} className="text-white" />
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
          [REDACTED] Launchpad — Coming Soon
        </h1>
        <p className="text-sm text-ink-300 mt-2 max-w-prose">
          An{" "}
          <span className="text-white font-semibold">AI-powered launchpad</span>{" "}
          for token launches and project onboarding, driven by intelligent
          algorithms to identify and support promising projects on Sigma.
        </p>
      </header>

      {/* Long-form description */}
      <Card className="p-6 border border-ink-600">
        <h2 className="text-lg font-bold mb-3">What it will be</h2>
        <div className="space-y-3 text-sm text-ink-200 leading-relaxed max-w-prose">
          <p>
            [REDACTED] Launchpad turns a normal token launch into a guided,
            algorithmically-vetted process. Founders bring a token and a
            pitch; the platform's models score the project against a battery
            of signals — team transparency, treasury health, on-chain
            distribution, audit posture, community traction — and surface
            a confidence band that prospective participants can read at a
            glance.
          </p>
          <p>
            The same intelligence layer matches early-stage projects with
            the right{" "}
            <span className="text-white font-semibold">
              audience cohorts on Sigma
            </span>{" "}
            so launches reach builders and capital who actually fit the
            thesis, not random walk-by traffic. Hosts can flip the launch
            into a Sigma live space with one tap, gate access by Super Chat
            tier, and walk the room through tokenomics in real time.
          </p>
          <p>
            Every launched project gets a live{" "}
            <span className="text-white font-semibold">
              post-launch dashboard
            </span>{" "}
            tracking on-chain activity, holder distribution drift, and
            community metrics — so the support doesn't end the moment the
            sale closes. Promising projects get continuing visibility on
            the platform via algorithmic boosting; the rest age out
            gracefully.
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
            icon={<Search size={14} className="text-blue-300" />}
            title="Algorithmic vetting"
            subtitle="Models score every applicant against transparency, treasury, distribution, and traction signals before launch goes live."
          />
          <Capability
            icon={<Sparkles size={14} className="text-yellow-300" />}
            title="AI-matched audiences"
            subtitle="Each launch surfaces to the cohorts most likely to engage — based on follow graphs, posting patterns, and holdings."
          />
          <Capability
            icon={<Rocket size={14} className="text-white" />}
            title="One-tap live launch"
            subtitle="Flip the project into a Sigma live space with token-gated entry and Super Chat tiers in a single action."
          />
          <Capability
            icon={<Coins size={14} className="text-green-300" />}
            title="Token-launch tooling"
            subtitle="Vesting, allocations, contributor splits, and treasury splits handled in-app — no separate dashboard."
          />
          <Capability
            icon={<Cpu size={14} className="text-violet-300" />}
            title="Post-launch intelligence"
            subtitle="Live on-chain dashboards track holder drift, volume, and community signal so support doesn't end at TGE."
          />
          <Capability
            icon={<ShieldCheck size={14} className="text-pink-300" />}
            title="Investor protections"
            subtitle="Confidence bands, audit posture, and contract verification surfaced front-and-center on every project page."
          />
        </div>
      </section>

      <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-3 text-[12px] text-ink-300 max-w-prose">
        Token launches carry significant risk — early-stage assets can lose
        all their value, and algorithmic scoring is a directional signal,
        not investment advice. Always do your own research and only deploy
        capital you can afford to lose.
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
