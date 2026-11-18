"use client";
import dynamic from "next/dynamic";

const PerpsTab = dynamic(() => import("@/features/perps/PerpsTab").then((m) => m.PerpsTab), {
  ssr: false,
});

export function PerpsPreviewClient() {
  return (
    <div className="flex h-screen flex-col bg-[#0e100e] pt-3 font-sans antialiased">
      <PerpsTab />
    </div>
  );
}
