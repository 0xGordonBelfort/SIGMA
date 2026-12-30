import { z } from "zod";

/** The referral beside a purchase, code or @handle. What can't be either counts as none: no
 *  payment is refused over it, least of all one that has already been made. */
export const referralField = z.string().trim().max(40).nullish().catch(null);
