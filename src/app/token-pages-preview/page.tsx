// Cue-card token pages preview index — a DEV-ONLY no-auth route (OUTSIDE
// the (app) group), following the /communities-preview + /terminal-preview
// convention. Hard-404s outside `next dev` so production exposes nothing.

import Link from "next/link";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Cue Card Token Pages — Preview",
};

const PAGES = [
  {
    href: "/token-pages-preview/creators",
    title: "Creator Tokens",
    body: "Live curves and graduates on the locked grid — real TokenLaunch rows (pre-sales live on their own page).",
  },
  {
    href: "/token-pages-preview/markets",
    title: "Thesis Markets",
    body: "Open YES/NO markets — real PredictionMarket rows; odds LCD wears the winning side's color.",
  },
  {
    href: "/token-pages-preview/presales",
    title: "Pre-Sales",
    body: "PUMP_MAX raises with the blue grammar — real SOL totals.",
  },
  {
    href: "/token-pages-preview/terminal?tab=creator",
    title: "REAL Sigma Terminal (no-auth mount)",
    body: "The exact /launchpad component — the Creators tab (the communities hub) plus the Pre-Sale / Predictions cue-card grids.",
  },
  {
    href: "/token-pages-preview/terminal-markets",
    title: "REAL Thesis Markets layout (no-auth mount)",
    body: "The exact /prediction-markets component — cue-card grid mode + banner mode + expanded-modal bet flow.",
  },
];

export default function TokenPagesPreviewIndex() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="min-h-screen bg-ink-900 px-7 py-8">
      <div className="mx-auto max-w-[720px]">
        <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
          <span
            className="text-green-400"
            style={{ textShadow: "0 0 10px rgba(74,222,128,0.55)" }}
          >
            Σ
          </span>
          SIGMA TERMINAL · CUE CARD SYSTEM
        </div>
        <h1 className="mt-2 text-[26px] font-extrabold leading-[1.1] tracking-tight text-white">
          Token Pages — Review
        </h1>
        <p className="mt-1.5 text-[13.5px] text-ink-400">
          Three production pages on the locked V15 cue-card grammar.
        </p>
        <div className="mt-6 flex flex-col gap-3">
          {PAGES.map((p) => (
            <Link
              key={p.href}
              href={p.href}
              className="group rounded-2xl border border-ink-700 bg-ink-800 p-4 transition hover:-translate-y-0.5 hover:border-green-400/50"
            >
              <span className="text-[15px] font-extrabold text-white transition group-hover:text-green-300">
                {p.title}
              </span>
              <span className="mt-1 block text-[12.5px] text-ink-400">
                {p.body}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
