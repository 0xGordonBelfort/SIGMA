// Structured DM attachments — rich content that renders as a card bubble in a
// conversation thread (currently a shared PnL card). Validated at the API
// layer before persisting to DirectMessage.attachment (Json?).

import { z } from "zod";

export const PnlCardAttachmentSchema = z.object({
  type: z.literal("pnl_card"),
  /** Which PnL view the card came from. */
  variant: z.enum(["token", "liquidity"]),
  /** Card heading, e.g. "Sigma PnL" or "Liquidity PnL". */
  title: z.string().min(1).max(60),
  /** Headline figure, e.g. "+34.1 SOL" or "$12.3K". */
  primary: z.string().min(1).max(40),
  /** Optional secondary figure, e.g. "+18.4%" or "8.1% avg APR". */
  secondary: z.string().max(40).optional(),
  /** Drives the accent color (green up / rose down). */
  up: z.boolean(),
  /** Sender identity snapshot for the card. */
  name: z.string().min(1).max(60),
  username: z.string().min(1).max(60),
  avatarUrl: z.string().nullable().optional(),
  /** Where the card links to when tapped. Hard-constrained to http(s) so a
   *  crafted attachment can't smuggle a javascript:/data: URL into the card
   *  bubble's <a href>. Rows stored before this tightening fail safeParse and
   *  simply render without a card — the renderer double-checks too. */
  url: z
    .string()
    .max(500)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), "URL must be http(s)"),
});

// A discriminated union in spirit — only one attachment kind for now, but the
// parse helper + DB column are ready for more (e.g. token cards, trades).
export const DMAttachmentSchema = PnlCardAttachmentSchema;

export type PnlCardAttachment = z.infer<typeof PnlCardAttachmentSchema>;
export type DMAttachment = z.infer<typeof DMAttachmentSchema>;

/** Validate an unknown value (e.g. a Prisma Json column or request body) into a
 *  DMAttachment, or null if it isn't a recognized attachment. */
export function parseDMAttachment(value: unknown): DMAttachment | null {
  if (value == null) return null;
  const r = DMAttachmentSchema.safeParse(value);
  return r.success ? r.data : null;
}

/** Plain-text fallback for surfaces that can't render the card (e.g. the
 *  conversation-list "last message" preview, notifications). */
export function attachmentPreviewText(a: DMAttachment): string {
  return `📈 ${a.title} — ${a.primary}${a.secondary ? ` (${a.secondary})` : ""}`;
}
