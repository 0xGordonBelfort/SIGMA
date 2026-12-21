// /venues: the "supported venues" the consent's trading authorization links
// to, readable signed out. A placeholder for now (founder, 2026-12-20) that
// names no venue: the list is published here once it has been reviewed.
import type { Metadata } from "next";
import { LegalPage } from "@/components/signin/LegalPage";

export const metadata: Metadata = {
  title: "Supported venues · Sigma",
  description: "Where Sigma’s automated trading agent can carry out the trades you start.",
};

export default function VenuesPage() {
  return (
    <LegalPage
      title="Supported venues"
      intro="Where Sigma’s automated trading agent can carry out the trades you start. The full list, with each venue’s own terms, will be published here once it has been reviewed."
      sections={[
        {
          title: "What the agent does",
          body: "It carries out the trades you start on a supported venue, placing and cancelling your orders there.",
        },
        {
          title: "What it can’t do",
          body: "It can’t withdraw your funds or move them out of your account.",
        },
        {
          title: "When you agree",
          body: "You agree once, when you sign in, and again whenever these terms change.",
        },
      ]}
      contact="legal@sigma.app"
    />
  );
}
