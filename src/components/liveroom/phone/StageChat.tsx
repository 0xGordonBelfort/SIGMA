"use client";

// The Stage Chat: the host, the co-hosts and the speakers among themselves, with MAXX AI in
// it. Whoever only listens has neither it nor its button.
//
// Founder, 2026-12-27: "a small toggle inside the live chat area that only hosts co host and
// speakers would see therefore they can have a team option", "with the ability to chat with
// maxx AI inside that chat". It is the desktop's (chat/ChatDrawer, StageChatTab): MAXX AI
// reads all that is said here and answers, unless it is said in private, and that is blue.
//
// ⚠️ Drawn, like the rest of the room. What it will speak to is there already:
// POST /api/streams/[id]/max-stage-chat, for whoever is on stage.

import { useMemo, useState, type RefObject } from "react";
import { ChatPane, type Said } from "./ChatPane";
import { MaxxMenu } from "./MaxxMenu";
import { pictureOf, sampleAnswer } from "./roomCast";
import { YOU, answerSoon, sayOnStage, type Desk, type Reader } from "./roomDesk";

const SAY = { label: "Your message to the stage", hint: "Ask MAXX AI", act: "Send", most: 2000 };
const IN_PRIVATE = { ...SAY, label: "Your private message to the stage", hint: "Just the stage" };

export function StageChat({
  desk,
  me,
  box,
  writing,
  going,
  up,
  onPilot,
  onKnows,
  onOut,
}: {
  desk: Desk;
  me: Reader | null;
  box: RefObject<HTMLTextAreaElement | null>;
  writing: boolean;
  going: boolean;
  up: boolean;
  onPilot: () => void;
  onKnows: () => void;
  onOut: () => void;
}) {
  // How the reader speaks here until they change it.
  const [quiet, setQuiet] = useState(false);
  const lines = useMemo(() => {
    const pictures = new Map(desk.seats.map((p) => [p.username, p.avatarUrl]));
    return desk.stage.map((l): Said => ({ ...l, picture: pictures.get(l.who) ?? pictureOf(l.who) }));
  }, [desk.stage, desk.seats]);
  const menu = (at: "top" | "box") => <MaxxMenu at={at} quiet={quiet} onQuiet={setQuiet} part={desk.you.role} pilot={desk.pilot} onPilot={onPilot} onKnows={onKnows} />;
  return (
    <>
      <ChatPane
        name="Stage Chat"
        lines={lines}
        me={me}
        answering={desk.answering > 0}
        empty="Nothing said on stage yet"
        box={box}
        writing={writing}
        going={going}
        up={up}
        say={quiet ? IN_PRIVATE : SAY}
        aside={() => menu("box")}
        blue={quiet}
        send={(words) => {
          sayOnStage(YOU, words, quiet);
          if (!quiet) answerSoon(sampleAnswer());
        }}
        onOut={onOut}
      />
      {writing ? null : menu("top")}
    </>
  );
}
