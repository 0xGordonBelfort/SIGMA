// MAXX AI as the room shows it: the orb where somebody else has a picture, its name with
// the green that is its own (max/MaxIdentityName), and the check it gives.

import { MaxOrb } from "@/components/max/MaxOrb";
import { BlackCheck } from "@/components/verification/BlackCheck";
import { cn } from "@/lib/utils";
import s from "./phoneRoom.module.css";

/** Standing still, however many there are of them: a live one draws every frame. */
export function MaxxOrb({ size, className }: { size: number; className?: string }) {
  return (
    <span className={cn(s.maxxOrb, className)} style={{ width: size, height: size }} aria-hidden="true">
      <MaxOrb size={size} frozen />
    </span>
  );
}

export function MaxxName({ check }: { /** How large its check is. */ check: number }) {
  return (
    <>
      <span className={s.maxxName}>
        MAXX <b>AI</b>
      </span>
      <BlackCheck size={check} title="" />
    </>
  );
}
