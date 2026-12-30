"use client";

// Anybody's picture or name, anywhere on the phone, opens their drawer first (openPerson has the
// founder's words). Everything that shows a person links to their page already: a tap on such a
// link is caught here, so that every screen does the same and none has to be told.
//
// It lets go what is not that: the reader's own page, the page that is up already, the drawer's
// own way on to the page, a link that is opened in a tab of its own, and a wider screen.

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { closeLayers, openPerson, useLayers } from "./openPerson";
import type { Reader } from "./PersonDrawer";
import { setReader } from "./reader";

const Layers = warmableLazy<typeof import("./PersonLayers"), { me: Reader }>(
  () => import("./PersonLayers"),
  (m) => m.PersonLayers
);

const PAGE = /^\/profile\/([^/]+)\/?$/;

const nameIn = (path: string): string | null => {
  const name = PAGE.exec(path)?.[1];
  try {
    return name ? decodeURIComponent(name).toLowerCase() : null;
  } catch {
    return null;
  }
};

/** Who a tap is on, where it is on somebody else's link. */
function personOf(e: Event, me: string): string | null {
  const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link || link.target === "_blank" || link.dataset.fullProfile !== undefined || !phoneLayoutNow()) return null;
  const to = new URL(link.href, window.location.href);
  const name = to.origin === window.location.origin && !to.search ? nameIn(to.pathname) : null;
  return name && name !== me.toLowerCase() && name !== nameIn(window.location.pathname) ? name : null;
}

export function PersonDrawerHost({ me }: { me: Reader }) {
  const router = useRouter();
  const pathname = usePathname();
  const layers = useLayers();
  useEffect(() => setReader(me), [me]);

  useEffect(() => {
    // On the way down, so that the link's own way to the page is not taken. What a row does with
    // the tap besides (a search that closes) still happens.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const name = personOf(e, me.username);
      if (!name) return;
      e.preventDefault();
      openPerson(name);
    };
    const onDown = (e: PointerEvent) => {
      const tag = e.target instanceof Element && e.target.closest("[data-tag]");
      if (tag || personOf(e, me.username)) void Layers.warm();
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [me.username]);

  // Another page is another place: nothing is left over it.
  useEffect(() => closeLayers, [pathname]);

  const top = layers[layers.length - 1];
  const own = top?.kind === "person" && top.username.toLowerCase() === me.username.toLowerCase();
  useEffect(() => {
    if (!own) return;
    closeLayers();
    router.push(`/profile/${encodeURIComponent(me.username)}`);
  }, [own, me.username, router]);

  return layers.length > 0 && !own ? <Layers.Component me={me} /> : null;
}
