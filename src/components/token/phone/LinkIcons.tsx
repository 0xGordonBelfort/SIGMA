// Where else a coin is to be found: its website and its X account, as icons alone.
//
// Founder, 2027-01-02: "We only want them to have a website icon and an x icon … don't spell them out just the
// icons will do". There is no Telegram on any screen: a coin has its own chat here.

import type { ReactNode } from "react";
import { Globe } from "lucide-react";
import { XLogo } from "@/components/icons/XLogo";
import x from "./tokenTabs.module.css";

const Out = ({ to, name, children }: { to: string; name: string; children: ReactNode }) => (
  <a className={x.link} href={to} target="_blank" rel="noopener noreferrer nofollow" aria-label={name}>
    {children}
  </a>
);

export function LinkIcons({ website, xUrl }: { website: string | null; xUrl: string | null }) {
  if (!website && !xUrl) return null;
  return (
    <div className={x.links}>
      {website ? (
        <Out to={website} name="Website">
          <Globe size={20} strokeWidth={2} aria-hidden="true" />
        </Out>
      ) : null}
      {xUrl ? (
        <Out to={xUrl} name="X">
          <XLogo size={17} />
        </Out>
      ) : null}
    </div>
  );
}
