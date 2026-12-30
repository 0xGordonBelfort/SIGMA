"use client";

// Somebody's drawer: who they are, what their account is worth, and their three top positions. It
// opens on their picture or their name wherever it stands (PersonDrawerHost), and its button leads
// to the whole of their page. Founder, 2026-12-30: "a larger drawer of their profile slides up, to
// go further you can click on view positions."

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { smoothLine } from "@/components/token/phone/tabMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { demoProfilePortfolio } from "@/lib/profile-demo";
import { useLiveAt } from "@/lib/streams/useLiveAt";
import { cn } from "@/lib/utils";
import { heldUsd, listed, type Book } from "./book";
import t from "./lists.module.css";
import { warmSend } from "./MoreCash";
import { closeLayers, openPosition } from "./openPerson";
import p from "./personDrawer.module.css";
import { OpenClosed, PositionLine, type Which } from "./Positions";
import s from "./profile.module.css";
import { ProfileTop } from "./ProfileTop";
import { Moved, WaitRows } from "./Row";
import { TheirBook } from "./TheirBook";
import type { PersonHead } from "./types";
import type { Listed } from "./useLists";
import { usePerson } from "./usePerson";
import { useSheet } from "./useSheet";
import { useVisitor } from "./useVisitor";
import { VisitorDrawers, type VisitorDrawer } from "./VisitorDrawers";
import { placeLine, sampleLines, splitUsd } from "./worthMath";

/** Whoever is looking. */
export interface Reader {
  id: string;
  username: string;
  avatarUrl: string | null;
}

export function PersonDrawer({ username, me, onClose }: { username: string; me: Reader; onClose: () => void }) {
  const router = useRouter();
  const { person, topHundred, missing, failed, again } = usePerson(username);
  const { sheet, leaving, close, grip } = useSheet(onClose);
  const page = `/profile/${encodeURIComponent(username)}`;
  // Nobody by that name: their page says so.
  useEffect(() => {
    if (!missing) return;
    closeLayers();
    router.push(page);
  }, [missing, router, page]);
  return (
    <>
      <div className={cn(p.scrim, leaving && p.scrimLeaving)} onClick={close} aria-hidden="true" />
      <div ref={sheet} className={cn(p.sheet, leaving && p.leaving)} role="dialog" aria-modal="true" aria-label={`@${username}`}>
        <div className={p.scroll}>{person ? <Known person={person} topHundred={topHundred} me={me} /> : failed ? <ReadAgain onAgain={again} /> : <Waiting />}</div>
        <div className={p.grip} {...grip} />
        <div className={p.foot}>
          {/* Their page is up already where the drawer was opened from it. */}
          <Link href={page} data-full-profile="" className={p.all} onClick={() => window.location.pathname === page && closeLayers()}>
            View all positions
          </Link>
        </div>
      </div>
    </>
  );
}

function Waiting() {
  return (
    <div role="status" aria-label="Loading">
      <div className={p.waitCover} />
      <div className={p.waitFace} />
      <div className={p.waitLine} style={{ width: "34%" }} />
      <div className={p.waitLine} style={{ width: "58%" }} />
      <div className={p.waitRows}>
        <WaitRows rows={3} />
      </div>
    </div>
  );
}

function Known({ person, topHundred, me }: { person: PersonHead; topHundred: boolean; me: Reader }) {
  const demo = useDemoMode();
  const [drawer, setDrawer] = useState<VisitorDrawer | null>(null);
  const visitor = useVisitor(person, false, setDrawer);
  const live = useLiveAt(person.id);
  useEffect(warmSend, []);
  return (
    <>
      <TheirBook person={person}>
        {(book, _trades, trading) => (
          <>
            <div className={s.fit}>
              <ProfileTop
                person={person}
                trading={person.trading ?? trading}
                followers={visitor.followers}
                topHundred={topHundred}
                live={live}
                onPeople={setDrawer}
                visitor={{
                  follows: visitor.following,
                  busy: visitor.busy,
                  onFollow: () => void visitor.follow(true),
                  onSend: visitor.send,
                  onMore: () => setDrawer("menu"),
                  onRoom: live
                    ? () => {
                        closeLayers();
                        visitor.join(live);
                      }
                    : undefined,
                }}
              />
              <Account person={person} book={book.data} />
            </div>
            <Top username={person.username} book={book} />
          </>
        )}
      </TheirBook>
      <VisitorDrawers
        drawer={drawer}
        person={person}
        visitor={visitor}
        viewerUserId={me.id}
        viewerCashUsd={demoProfilePortfolio(me.username, demo)?.cashUsd ?? null}
        onSubscription={() => setDrawer("subscription")}
        onClose={() => setDrawer(null)}
      />
    </>
  );
}

/** What the account is worth with the day's line, or what they hold where no line is on record. */
function Account({ person, book }: { person: PersonHead; book: Book | null }) {
  const [now] = useState(Date.now);
  const fade = useId();
  const folio = person.portfolio;
  const day = useMemo(
    () => (folio ? sampleLines(person.username, folio, Math.max(0, now - Date.parse(person.createdAt)))["24h"].points : null),
    [folio, person.username, person.createdAt, now]
  );
  const usd = folio ? folio.valueUsd : book && !("partial" in book) ? heldUsd(book) : null;
  if (usd === null || usd < 0.01) return null;
  const { whole, cents } = splitUsd(usd);
  const up = !day || day[day.length - 1] >= day[0];
  return (
    <div className={p.account}>
      <div>
        <p className={p.worth}>
          {whole}
          <span>{cents}</span>
        </p>
        <p className={p.move}>
          {day && day[0] > 0 ? (
            <>
              <span className={up ? t.up : t.down}>
                <Moved pct={(day[day.length - 1] / day[0] - 1) * 100} />
              </span>{" "}
              24h
            </>
          ) : (
            "Holdings"
          )}
        </p>
      </div>
      {day ? (
        <svg className={p.line} width="139" height="53" viewBox="0 0 139 53" aria-hidden="true">
          <defs>
            <linearGradient id={fade} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="139" y2="0">
              <stop offset="0" stopColor={up ? "#4ade80" : "#fb7185"} stopOpacity="0" />
              <stop offset="0.5" stopColor={up ? "#4ade80" : "#fb7185"} />
            </linearGradient>
          </defs>
          <path d={smoothLine(placeLine(day, 137, 3, 50))} fill="none" stroke={`url(#${fade})`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : null}
    </div>
  );
}

function Top({ username, book }: { username: string; book: Listed<Book> }) {
  const [which, setWhich] = useState<Which>("open");
  const open = which === "open";
  const rows = book.data && listed(book.data[which], { kind: "all", order: open ? "value" : "gain", query: "" }).slice(0, 3);
  return (
    <section className={p.top}>
      <div className={p.topHead}>
        <h3>Top positions</h3>
        <OpenClosed value={which} onPick={setWhich} />
      </div>
      <div className={p.topRows}>
        {rows === null ? (
          book.failed ? (
            <ReadAgain onAgain={book.again} />
          ) : (
            <WaitRows rows={3} />
          )
        ) : rows.length === 0 ? (
          <EmptyList words={open ? "No open positions" : "No closed positions"} />
        ) : (
          rows.map((x) => <PositionLine key={x.key} position={x} open={open} small onOpen={() => openPosition(username, x, open)} />)
        )}
      </div>
    </section>
  );
}
