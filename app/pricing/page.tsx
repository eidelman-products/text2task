import type { Metadata } from "next";
import Link from "next/link";
import JsonLd, { type JsonLdObject } from "../components/JsonLd";
import LandingFooter from "../components/landing/landing-footer";
import LandingHeader from "../components/landing/landing-header";
import MarketingFaq, { type FaqItem } from "../components/landing/marketing-faq";
import { CheckIcon } from "../components/landing/marketing-icons";
import {
  SITE_SCHEMA_ENTITY_IDS,
  buildBreadcrumbListJsonLd,
  buildWebPageEntityId,
} from "../lib/schema";
import { absoluteUrl } from "../lib/site-config";
import {
  getMarketingPricing,
  type MarketingPricing,
} from "@/lib/billing/marketing-pricing.server";

const pageTitle = "Pricing: Free and Pro Plans";
const pageDescription =
  "Text2Task pricing. Start free, upgrade to Pro for more AI actions each billing period, or add an action pack. Projects, calendar, files and client share links are included on every plan.";
const canonicalPath = "/pricing";
const canonicalUrl = absoluteUrl(canonicalPath);

export const metadata: Metadata = {
  title: pageTitle,
  description: pageDescription,
  alternates: {
    canonical: canonicalPath,
  },
  openGraph: {
    title: `${pageTitle} | Text2Task`,
    description: pageDescription,
    url: canonicalUrl,
    siteName: "Text2Task",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: `${pageTitle} | Text2Task`,
    description: pageDescription,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const pricingStructuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebPage",
      "@id": buildWebPageEntityId(canonicalUrl),
      url: canonicalUrl,
      name: pageTitle,
      description: pageDescription,
      inLanguage: "en-US",
      isPartOf: { "@id": SITE_SCHEMA_ENTITY_IDS.website },
      publisher: { "@id": SITE_SCHEMA_ENTITY_IDS.organization },
    },
  ],
} satisfies JsonLdObject;

export const pricingBreadcrumbJsonLd = buildBreadcrumbListJsonLd({
  currentCanonicalUrl: canonicalUrl,
  items: [
    { name: "Home", url: absoluteUrl("/") },
    { name: "Pricing", url: canonicalUrl },
  ],
});

type ActionRow = Readonly<{ label: string; cost: number | "Free" }>;

const actionRows: readonly ActionRow[] = [
  { label: "Turn a message or screenshot into a project", cost: 1 },
  { label: "Analyse a client update (text or screenshot)", cost: 1 },
  { label: "Analyse a message a client sent on your share link", cost: 1 },
  { label: "Task suggestions", cost: "Free" },
  { label: "Projects, edits, calendar, files, sharing", cost: "Free" },
];

export function getBillingFaqs(pricing: MarketingPricing): readonly FaqItem[] {
  return [
    {
      question: "How do I cancel?",
      answer:
        "In Settings › Plan & billing, choose Manage subscription. That opens the Creem portal (Creem is our payment provider), where you can cancel, update your card or download invoices. After you cancel, you keep Pro until the end of the period you have paid for.",
    },
    {
      question: "What happens when I run out of actions?",
      answer: `Your projects, calendar, files and share links keep working. Text2Task stops reading new messages until your Pro allowance resets or you add an action pack. The ${pricing.freeActions} Free actions don't reset.`,
    },
    {
      question: "Do unused Pro actions roll over?",
      answer: `No. Pro includes ${pricing.proActions} actions each billing period, and the count starts again when the next period begins. Action packs are separate and stay valid for ${pricing.packValidityMonths} months from purchase.`,
    },
    {
      question: "Are prices in USD? Is VAT included?",
      answer:
        "Prices are in US dollars. Payments are handled by Creem, which works out any VAT or sales tax that applies where you live and shows it at checkout.",
    },
    {
      question: "Can I get a refund on an action pack?",
      answer:
        "Email support@text2task.com and we'll look at your request. If a pack is refunded, its unused actions are removed from your account.",
    },
  ];
}

export default function PricingPage() {
  const pricing = getMarketingPricing();

  return (
    <div className="mk min-h-screen">
      <LandingHeader current="pricing" />

      <main>
        <JsonLd id="pricing-page-jsonld" data={pricingStructuredData} />
        <JsonLd id="pricing-breadcrumb-jsonld" data={pricingBreadcrumbJsonLd} />

        <section
          className="mk-container mk-narrow mk-pricing-hero"
          aria-labelledby="pricing-heading"
        >
          <h1 id="pricing-heading" className="mk-h1" data-size="md">
            Pay for what the AI does. Nothing else.
          </h1>
          <p className="mk-lead">
            Your projects, clients, calendar and share links are included on
            every plan. You only use AI actions when Text2Task reads a message
            for you.
          </p>
        </section>

        <section
          className="mk-container mk-narrow mk-grid mk-pricing-plans"
          data-cols="2"
          aria-label="Plans"
        >
          <article className="mk-price-card" data-size="lg" aria-labelledby="plan-free">
            <div className="mk-price-intro">
              <h2 id="plan-free" className="mk-plan-title">Free</h2>
              <span className="mk-price">$0</span>
              <span className="mk-text">To try it on real client work.</span>
            </div>
            <Link href="/signup" prefetch={false} className="mk-btn mk-btn-secondary">
              Create free workspace
            </Link>
            <ul className="mk-check-list">
              <li>
                <CheckIcon />
                <span>
                  <b>{pricing.freeActions} AI actions</b>, once (they
                  don&apos;t reset)
                </span>
              </li>
              <li><CheckIcon />Text and screenshot extraction</li>
              <li><CheckIcon />Projects, client updates and history</li>
              <li><CheckIcon />Work calendar and files</li>
              <li><CheckIcon />Private client share links</li>
              <li data-muted="true"><CheckIcon />No credit card</li>
            </ul>
          </article>

          <article
            className="mk-price-card"
            data-size="lg"
            data-featured="true"
            aria-labelledby="plan-pro"
          >
            <div className="mk-price-intro">
              <div className="mk-price-name">
                <h2 id="plan-pro" className="mk-plan-title">Pro</h2>
                <span className="mk-pill" data-tone="brand">For ongoing client work</span>
              </div>
              <span className="mk-price">
                {pricing.proPrice}
                <small> / month</small>
              </span>
              <span className="mk-text">
                For freelancers who get new requests every week.
              </span>
            </div>
            <a href="/api/billing/start-pro" className="mk-btn mk-btn-primary">
              Start Pro
            </a>
            <ul className="mk-check-list">
              <li>
                <CheckIcon />
                <span>
                  <b>{pricing.proActions} AI actions</b> every billing period
                </span>
              </li>
              <li><CheckIcon />Everything in Free</li>
              <li><CheckIcon />CSV export</li>
              <li><CheckIcon />Cancel anytime from Settings</li>
            </ul>
          </article>
        </section>

        <section
          className="mk-container mk-narrow mk-pricing-block"
          aria-labelledby="packs-heading"
        >
          <div className="mk-packs">
            <div className="mk-price-intro">
              <h2 id="packs-heading" className="mk-plan-title" data-size="lg">
                Need more? Buy an action pack
              </h2>
              <p className="mk-small">
                Works on Free and Pro. Valid for {pricing.packValidityMonths}{" "}
                months and used after your plan&apos;s allowance.
              </p>
            </div>
            <ul className="mk-pack-list">
              {pricing.packs.map((pack) => (
                <li key={pack.id} className="mk-pack" data-best={pack.bestValue ? "true" : undefined}>
                  <span className="mk-pack-label">
                    {pack.actions} actions
                    {pack.bestValue ? <b>Best value</b> : null}
                  </span>
                  <span className="mk-pack-price">{pack.price}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section
          className="mk-container mk-narrow mk-pricing-block"
          aria-labelledby="actions-heading"
        >
          <h2 id="actions-heading" className="mk-h2" data-size="sm">
            What counts as an AI action
          </h2>
          <p className="mk-text mk-pricing-sub">
            One action each time Text2Task reads something for you. If the AI
            fails, it doesn&apos;t count.
          </p>
          <table className="mk-table">
            <thead>
              <tr>
                <th scope="col">What you do</th>
                <th scope="col">AI actions</th>
              </tr>
            </thead>
            <tbody>
              {actionRows.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td data-free={row.cost === "Free" ? "true" : undefined}>
                    {row.cost}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mk-small mk-pricing-note">
            Task suggestions don&apos;t use AI actions. Free accounts can get up
            to {pricing.freeSuggestionsDaily} suggestions a day.
          </p>
        </section>

        <section
          className="mk-container mk-reading mk-pricing-block"
          aria-labelledby="billing-faq-heading"
        >
          <h2 id="billing-faq-heading" className="mk-h2" data-size="sm">
            Billing questions
          </h2>
          <div className="mk-pricing-faq">
            <MarketingFaq items={getBillingFaqs(pricing)} />
          </div>
        </section>
      </main>

      <LandingFooter />
    </div>
  );
}
