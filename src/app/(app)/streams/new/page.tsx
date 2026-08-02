// The /streams/new route. The composer itself lives in
// components/streams/NewStreamComposer so it can ALSO be mounted inside the
// Docking Station (GoLiveDockView) — one implementation, two surfaces.
//
// It cannot live here: a Next route module may only export the keys Next
// knows (default, metadata, revalidate, …), and the extra named export this
// file used to carry made the generated route type fail typecheck —
// `.next/types/app/(app)/streams/new/page.ts: Property 'NewStreamPage' is
// incompatible with index signature`. Keeping the route module to a single
// default export is what makes that error structurally impossible.
export { NewStreamPage as default } from "@/components/streams/NewStreamComposer";
