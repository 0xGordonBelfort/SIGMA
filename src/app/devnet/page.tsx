// PUBLIC devnet status. No sign-in, no database, no hardcoded claims.
//
// Every statement on this page is derived from an account the reader can fetch
// themselves with the same RPC. That constraint is the point: the defect this
// surface was built after was a configuration value that looked correct for 43
// days, and what caught it was reading what actually shipped rather than what
// was recorded. A status page that asserts its own health from a constant would
// reproduce exactly that failure, prettier.

import { TileAvatar, PoolPairGraphic } from "@/components/brand/TileAvatar";
import { readDevnetStatus, type HealthCheck, type MarketRow } from "@/lib/devnet/chainStatus";
import { PairPickerSection } from "./PairPickerSection";

// Always read the chain on request; never serve a cached claim about liveness.
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata = {
  title: "Devnet status · SIGMA",
  description: "Live devnet health and markets, derived from chain state.",
};

const short = (s: string, n = 4) => `${s.slice(0, n + 4)}…${s.slice(-n)}`;

function CheckRow({ c }: { c: HealthCheck }) {
  return (
    <li className="flex gap-3 border-b border-ink-700/60 px-4 py-3 last:border-b-0">
      <span
        className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-avatar text-[11px] font-bold ${
          c.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"
        }`}
        aria-label={c.ok ? "passing" : "failing"}
      >
        {c.ok ? "✓" : "✗"}
      </span>
      <span className="min-w-0">
        <span className="block text-sm text-white/90">{c.label}</span>
        <span className="mt-0.5 block break-words font-mono text-xs text-ink-400">{c.evidence}</span>
        {!c.ok && c.consequence ? (
          <span className="mt-1 block text-xs leading-relaxed text-rose-300/80">{c.consequence}</span>
        ) : null}
      </span>
    </li>
  );
}

// ⚠️ THE PAIR ASSET IS READ, NOT ASSUMED. Three things on this card asserted SOL
// for every market: the graphic's quoteSeed, the "paired with SOL" line, and the
// "/ N SOL" figure. `Market.real_sol_reserves` holds the PAIR ASSET's base units
// on a quote market, so all three were wrong together — and this page's first
// line promises every claim is checkable by the reader. chainStatus now derives
// the denomination from the QuoteConfig PDA; this renders whatever it says.
const WSOL_MINT = "So11111111111111111111111111111111111111112";

function MarketCard({ m }: { m: MarketRow }) {
  const pct = Math.round(m.progressPct * 10) / 10;
  const quoteSeed = m.denomination === "quote" ? m.quoteMint ?? m.mint : WSOL_MINT;
  const pairLabel = m.denomination === "quote" ? m.raiseUnitLabel : "SOL";
  return (
    <article className="rounded-xl border border-ink-700 bg-ink-800 p-4">
      <header className="flex items-start gap-3">
        <PoolPairGraphic
          baseSeed={m.mint}
          quoteSeed={quoteSeed}
          baseAlt={`token ${short(m.mint)}`}
          quoteAlt={pairLabel}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-sm text-white/90">{short(m.mint, 6)}</div>
          <div className="mt-0.5 text-xs text-ink-400">
            {m.launchType === "fair_launch" ? "Fair launch" : "Pump max"} · paired with {pairLabel}
          </div>
        </div>
        <span
          className={`rounded-avatar px-2 py-1 text-[11px] font-medium ${
            m.status === "graduated"
              ? "bg-sky-500/15 text-sky-300"
              : "bg-ink-700 text-ink-300"
          }`}
        >
          {m.status === "graduated" ? (m.migrated ? "migrated" : "graduated") : "bonding"}
        </span>
      </header>

      <div className="mt-4">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-ink-400">curve progress</span>
          <span className="font-mono text-white/80">
            {m.raised.toFixed(3)} / {m.raiseTarget.toFixed(m.denomination === "quote" ? 3 : 0)}{" "}
            {m.raiseUnitLabel}
          </span>
        </div>
        {/* Square, like everything else on this page — a pill here would be the
            one rounded thing left, which is how a branding rule dies. */}
        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-avatar bg-ink-900">
          <div
            className="h-full rounded-avatar bg-emerald-500/70"
            style={{ width: `${Math.max(pct, 0.5)}%` }}
          />
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <div>
          <dt className="text-ink-400">mint decimals</dt>
          <dd className="font-mono text-white/80">
            {m.mintDecimals ?? "unreadable"}
            <span className="ml-1 text-ink-500">(read from the mint)</span>
          </dd>
        </div>
        <div>
          <dt className="text-ink-400">creator</dt>
          <dd className="flex items-center gap-1.5 font-mono text-white/80">
            <TileAvatar seed={m.creator} alt="" size="xs" />
            {short(m.creator)}
          </dd>
        </div>
      </dl>
    </article>
  );
}

export default async function DevnetPage() {
  const s = await readDevnetStatus();
  const passing = s.checks.filter((c) => c.ok).length;
  const allOk = s.checks.length > 0 && passing === s.checks.length;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <header className="mb-8">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold text-white">Devnet status</h1>
          <span
            className={`rounded-avatar px-2 py-1 text-xs font-medium ${
              allOk ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"
            }`}
          >
            {s.checks.length ? `${passing}/${s.checks.length} checks passing` : "unconfigured"}
          </span>
        </div>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-300">
          Everything below is read from Solana devnet when you load this page — the
          program account, its <code className="text-white/80">Config</code> PDA, and
          every <code className="text-white/80">Market</code> the launchpad owns. No
          database, no cache, nothing asserted from a constant. If a row is green you
          can fetch the same account and see why.
        </p>
        <p className="mt-2 font-mono text-xs text-ink-500">
          {s.rpc}
          {s.programId ? ` · ${s.programId}` : ""}
        </p>
      </header>

      {s.error ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          Could not reach the cluster: {s.error}
        </div>
      ) : null}

      <section className="mb-10">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-400">
          Network health
        </h2>
        <ul className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800">
          {s.checks.map((c) => (
            <CheckRow key={c.id} c={c} />
          ))}
        </ul>
        <p className="mt-2 text-xs leading-relaxed text-ink-500">
          Not claimed here: that the Token-2022 mint slots are required. It is true,
          but it lives in the program&rsquo;s IDL — a build artifact that is not
          deployed — so it could only be hardcoded. A claim that cannot be checked
          does not belong on this page.
        </p>
      </section>

      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-400">
            Live markets
          </h2>
          <span className="font-mono text-xs text-ink-500">
            {s.markets.length} on chain
            {s.config ? ` · ${s.config.launchCount} created all-time` : ""}
          </span>
        </div>

        {s.markets.length === 0 ? (
          <div className="rounded-xl border border-ink-700 bg-ink-800 p-6 text-sm text-ink-300">
            No markets found on this cluster. That is reported as a fact, not as
            health — a grid that renders nothing is not the same as a grid that
            renders everything correctly.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {s.markets.map((m) => (
              <MarketCard key={m.mint} m={m} />
            ))}
          </div>
        )}
      </section>

      <section className="mt-10">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-400">
          Pairing — what a creator picks at launch
        </h2>
        <PairPickerSection />
      </section>

      <footer className="mt-10 border-t border-ink-700 pt-4 text-xs text-ink-500">
        Read at {new Date(s.fetchedAt).toISOString()} · devnet only
      </footer>
    </main>
  );
}
