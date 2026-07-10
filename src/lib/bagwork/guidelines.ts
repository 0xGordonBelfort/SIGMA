// Bag Work — content guardrails. Degen energy is welcome; harm is not. Bounties
// that require any of these can be removed and the escrow refunded to the poster.

export interface Guideline {
  key: string;
  title: string;
  body: string;
}

export const GUIDELINES_HEADLINE = "Keep it degen, not dangerous.";
export const GUIDELINES_SUB =
  "Your spec is the rulebook — moderators judge submissions against it. Bounties that require any of the below can be pulled and the escrow refunded.";

export const BOUNTY_GUIDELINES: Guideline[] = [
  { key: "minors", title: "Minors", body: "No one under 18 visible — including bystanders in recordings." },
  { key: "nudity", title: "Nudity", body: "No nudity or sexually explicit content." },
  { key: "violence", title: "Violence & weapons", body: "No graphic violence, weapons, or threats." },
  { key: "doxxing", title: "Doxxing", body: "Never require someone's private info shared without consent." },
  { key: "ai", title: "AI misrepresentation", body: "Don't require AI work passed off as authentic human proof." },
  { key: "harassment", title: "Harassment", body: "No targeted harassment, threats, or abusive content." },
  { key: "illegal", title: "Illegal or exploitative", body: "Nothing illegal, exploitative, or built to cause real-world harm." },
];

export const CONFIRM_LEGAL =
  "This bounty doesn't request anything illegal, exploitative, or against the Terms.";
export const CONFIRM_SPEC =
  "My title, summary, and deliverables are specific and reflect my true intent. Moderators judge submissions strictly against this spec.";
