// /audit — Technical VC due-diligence audit viewer.
//
// A DEV-ONLY, no-auth route (OUTSIDE the (app) group), following the
// established /communities-preview + /terminal-preview convention. Hard-404s
// outside `next dev` so production exposes nothing. Renders the read-only
// findings dataset in findings.ts — every finding carries its remediation
// status (fixed / partial / closed / open) and, when not fixed, the blocker
// that would have to clear first. No app data is queried and nothing is
// mutated.

import { notFound } from "next/navigation";
import { AuditClient } from "./AuditClient";
import { FINDINGS, AUDIT_META } from "./findings";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sigma — Technical Audit",
};

export default function AuditPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AuditClient findings={FINDINGS} meta={AUDIT_META} />;
}
