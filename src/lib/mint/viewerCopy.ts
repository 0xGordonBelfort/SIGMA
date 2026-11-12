// Viewer copy for the collection routes' failure paths.
//
// Founder 2026-11-12: no raw internals reach the client — no model, table,
// column, env var, file path, npm command or raw exception text. The render
// worker (src/lib/mint/traits/renderWorker.ts) stores the first piece's raw
// exception on the job as an operator note, and GET
// /api/collections/[id]/render serves the job to anyone. That note stays in
// the database for operators; the route sends it through `renderErrorCopy()`.
//
// Pinned by scripts/verify-viewer-copy.ts §H.

/** The worker's own refusals, already written for a creator. These pass
 *  through unchanged; anything else on the job is an exception message. */
const RENDER_VIEWER_ERRORS = new Set<string>([
  "Collection no longer exists.",
  "This collection has no trait layers to render from.",
]);

export const RENDER_FAILED_COPY = "Some pieces couldn't be rendered — try again shortly.";

/** What a viewer sees for a render job's stored error: the worker's own
 *  creator-facing refusals as written, any raw exception text replaced. */
export function renderErrorCopy(lastError: string | null): string | null {
  if (!lastError) return null;
  return RENDER_VIEWER_ERRORS.has(lastError) ? lastError : RENDER_FAILED_COPY;
}
