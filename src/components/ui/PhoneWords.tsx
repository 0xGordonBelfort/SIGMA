// One line that reads differently on a phone. The stylesheet picks which of the
// two shows, on the same line as `lg:` / `max-lg:`, so the server's page is
// right from its first paint and the desktop's own words stay as they are.
//
// 2026-12-27, the founder of the phone: "Make sure their is no sample market
// text after it's done. No preview data badges nothing. Market ready". So a
// component both layouts still share gives a phone its own sentence here, or
// (no `phone`) none.

import type { ReactNode } from "react";

export function PhoneWords({ desk, phone = null }: { desk: ReactNode; phone?: ReactNode }) {
  return (
    <>
      <span className="max-lg:hidden">{desk}</span>
      {phone ? <span className="lg:hidden">{phone}</span> : null}
    </>
  );
}
