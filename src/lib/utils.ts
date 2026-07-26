import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatRelative(date: Date | string) {
  const d = typeof date === "string" ? new Date(date) : date;
  const diff = Date.now() - d.getTime();
  // Clamp at 0: a server-written createdAt is routinely a second or two
  // ahead of a skewed client clock, and without the floor a just-created
  // post/DM/notification renders a negative age ("-3s").
  const sec = Math.max(0, Math.floor(diff / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d`;
  return d.toLocaleDateString();
}

export function generateRoomName(streamId: string) {
  return `sigma-${streamId}-${Date.now().toString(36)}`;
}

/** One calendar month after `from`, CLAMPED to the target month's last day.
 *
 *  Plain `d.setMonth(d.getMonth() + 1)` OVERFLOWS when the target month is
 *  shorter — Jan 31 → Mar 3, Aug 31 → Oct 1 — which stretches a "month" to
 *  28–34 days and drifts every month-end renewal anniversary forward. Used by
 *  every subscription/billing period-end calculation (creator subs, org
 *  checkout, USDC + Solana subscription creates) so they all agree.
 *  Time-of-day is preserved.
 */
export function addOneMonth(from: Date): Date {
  const end = new Date(from);
  const day = end.getDate();
  // Park on the 1st first so the month bump itself can't overflow.
  end.setDate(1);
  end.setMonth(end.getMonth() + 1);
  // Day 0 of the FOLLOWING month = last day of the target month.
  const daysInTarget = new Date(
    end.getFullYear(),
    end.getMonth() + 1,
    0
  ).getDate();
  end.setDate(Math.min(day, daysInTarget));
  return end;
}
