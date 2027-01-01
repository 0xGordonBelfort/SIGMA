"use client";

// A conversation while the server works: on a phone its own page, with who it is with if it was
// opened from the list, and its messages still to come. On a desktop what stood there before.

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { CHAT_REACTION_EMOJIS } from "@/components/chat/MessagePrimitives";
import { ChatHead } from "@/components/chat/phone/ChatHead";
import { ChatShell, ChatWaiting } from "@/components/chat/phone/ChatShell";
import { Composer } from "@/components/chat/phone/Composer";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { opened } from "./listPlace";
import { ThreadHead, useWayBack } from "./ThreadHead";

export function ThreadWaiting({ children }: { children: ReactNode }) {
  const onPhone = usePhoneLayout();
  const id = usePathname().split("/")[2];
  if (onPhone === false) return children;
  if (onPhone === null) return <div className="contents max-lg:hidden">{children}</div>;
  // The list's own address leads on to where a phone has it.
  return id ? <Coming id={id} /> : null;
}

const nothing = () => {};

function Coming({ id }: { id: string }) {
  const back = useWayBack(id);
  const known = opened(id);
  return (
    <ChatShell
      label="Messages"
      onBack={back}
      head={known ? <ThreadHead isGroup={known.isGroup} title={known.title} others={known.others} onBack={back} /> : <ChatHead onBack={back} name="" picture={null} />}
      foot={
        <div inert>
          <Composer emojis={CHAT_REACTION_EMOJIS} onSend={nothing} />
        </div>
      }
    >
      <ChatWaiting />
    </ChatShell>
  );
}
