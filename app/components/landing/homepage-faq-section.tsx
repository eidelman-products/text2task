import type { MarketingPricing } from "@/lib/billing/marketing-pricing.server";
import MarketingFaq, { type FaqItem } from "./marketing-faq";

export function getHomepageFaqs(pricing: MarketingPricing): readonly FaqItem[] {
  const packs = pricing.packs
    .map((pack) => `${pack.actions} more actions for ${pack.price}`)
    .join(" or ");

  return [
    {
      question: "Do I need to connect WhatsApp or Gmail?",
      answer:
        "No. Paste the message or email into Text2Task, or upload a screenshot. Text2Task does not need access to your inbox or WhatsApp account.",
    },
    {
      question: "Does it change my projects automatically?",
      answer:
        "No. You stay in control. A new request becomes a draft you can edit before anything is saved, and for client updates Text2Task suggests the changes and applies only the ones you approve.",
    },
    {
      question: "Can it read screenshots?",
      answer:
        "Yes. Upload a screenshot or image of a client request, then review the extracted project details and tasks before saving anything.",
    },
    {
      question: "How do AI actions and packs work?",
      answer: `Free includes ${pricing.freeActions} actions for the life of your account. Pro includes ${pricing.proActions} per billing period for ${pricing.proPrice}/month. Text or image extraction and client-update analysis, including messages sent on your share link, each use one action when successful. Suggestions are separate, with up to ${pricing.freeSuggestionsDaily} per day on Free. Your saved workspace stays available when your allowance runs out. On either plan, you can buy ${packs}. Packs last ${pricing.packValidityMonths} months and are used after your included actions.`,
    },
    {
      question: "Do I still need another project tool?",
      answer:
        "Not necessarily. Text2Task includes a Projects workspace for tasks, deadlines, priorities, client updates, history and resources. It does not automatically sync with external tools.",
    },
  ];
}

export default function HomepageFaqSection({
  pricing,
}: Readonly<{ pricing: MarketingPricing }>) {
  return (
    <section id="faq" aria-labelledby="homepage-faq-heading" className="mk-section">
      <div className="mk-container mk-reading">
        <div className="mk-section-head">
          <h2 id="homepage-faq-heading" className="mk-h2" data-size="md">
            Questions
          </h2>
        </div>
        <MarketingFaq items={getHomepageFaqs(pricing)} />
      </div>
    </section>
  );
}
