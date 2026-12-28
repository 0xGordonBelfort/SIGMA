// A phone page on its way: its black, over the app's bars as the page will be.

import { Loader2 } from "lucide-react";

export function PhoneWait() {
  return (
    <div className="fixed inset-0 z-[130] grid place-items-center bg-[#000] lg:hidden" role="status" aria-label="Loading">
      <Loader2 size={22} className="animate-spin text-[#8b938b]" aria-hidden="true" />
    </div>
  );
}
