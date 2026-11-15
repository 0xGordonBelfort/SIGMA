// /create-console-preview — the merged create console, sessionless.
//
// /create sits inside the (app) group and is auth-gated, so it 307s to /login
// for anyone without a session — including a design review. This route mounts
// the SAME component with no shell and no auth so the console can be looked at
// directly.
//
// ⚠️ TwoToneTheme is NOT mounted here (it only runs on (app) routes), which is
// exactly why CreateConsole is written in literal hex rather than ink-*
// classes: the two surfaces render identically instead of this one coming out
// a step lighter.
//
// Dev-only, like every other *-preview route: sessionless means it would also
// hand the whole create console to anyone on a deployed build, outside the
// (app) auth gate. Production 404s it.
import { notFound } from "next/navigation";
import { CreateConsole } from "@/components/create/CreateConsole";

export const metadata = { title: "Create console — Preview" };

export default function CreateConsolePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="min-h-dvh bg-[#0e100e] px-4 py-6">
      <CreateConsole embedded />
    </div>
  );
}
