import { ChevronDownIcon } from "./marketing-icons";

export type FaqItem = Readonly<{ question: string; answer: string }>;

/** Disclosure list used by the homepage and /pricing FAQs. */
export default function MarketingFaq({
  items,
  openFirst = true,
}: Readonly<{ items: readonly FaqItem[]; openFirst?: boolean }>) {
  return (
    <div className="mk-faq">
      {items.map((item, index) => (
        <details key={item.question} open={openFirst && index === 0}>
          <summary>
            <span>{item.question}</span>
            <ChevronDownIcon />
          </summary>
          <p>{item.answer}</p>
        </details>
      ))}
    </div>
  );
}
