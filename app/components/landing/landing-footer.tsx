import { HomepageFooterAccess } from "./homepage-signup-cta.client";
import Image from "next/image";
import Link from "next/link";
import { SITE_SOCIAL_LINKS } from "@/app/lib/site-config";
import "./marketing.css";

type FooterLink = Readonly<{ label: string; href: string }>;

const productLinks: readonly FooterLink[] = [
  { label: "How it works", href: "/#how-it-works" },
  { label: "Demo", href: "/#demo" },
  { label: "Features", href: "/#features" },
  { label: "Pricing", href: "/pricing" },
  { label: "About", href: "/about" },
  { label: "Resources", href: "/resources" },
  {
    label: "For freelancers",
    href: "/solutions/freelancer-project-management-software",
  },
];

const featureLinks: readonly FooterLink[] = [
  { label: "Email to tasks", href: "/features/email-to-tasks" },
  { label: "Screenshot to tasks", href: "/features/screenshot-to-tasks" },
  { label: "AI task extractor", href: "/features/ai-task-extractor" },
  {
    label: "Client feedback to tasks",
    href: "/features/client-feedback-to-tasks",
  },
  {
    label: "Client project tracker",
    href: "/features/client-project-tracker",
  },
  {
    label: "Project deadline calendar",
    href: "/features/project-deadline-calendar",
  },
];

const useCaseLinks: readonly FooterLink[] = [
  { label: "All use cases", href: "/use-cases" },
  { label: "Web designers", href: "/use-cases/web-designers" },
  { label: "WordPress freelancers", href: "/use-cases/wordpress-freelancers" },
  { label: "Graphic designers", href: "/use-cases/graphic-designers" },
];

const companyLinks: readonly FooterLink[] = [
  { label: "Log in", href: "/login" },
  { label: "Start for free", href: "/signup" },
  { label: "Privacy Policy", href: "/privacy" },
  { label: "Terms of Service", href: "/terms" },
  { label: "Contact", href: "/contact" },
];

export default function LandingFooter({ workspaceAware = false }: { workspaceAware?: boolean } = {}) {
  return (
    <footer className="mk mk-footer">
      <div className="mk-container mk-footer-grid">
        <div className="mk-footer-brand">
          <Link href="/" className="mk-logo" aria-label="Text2Task home">
            <Image src="/text2task-logo.png" alt="Text2Task" width={176} height={48} />
          </Link>
          <p>
            Turn client messages, screenshots and notes into organized projects
            and tasks, without retyping.
          </p>
          <a href="mailto:support@text2task.com">support@text2task.com</a>
          <div className="mk-social">
            <a
              href={SITE_SOCIAL_LINKS.facebook}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Text2Task on Facebook"
            >
              <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
                <path d="M13.7 21v-8h2.7l.4-3h-3.1V8.1c0-.9.3-1.5 1.6-1.5H17V4a22 22 0 0 0-2.4-.1c-2.4 0-4.1 1.5-4.1 4.2V10H8v3h2.5v8h3.2Z" />
              </svg>
            </a>
            <a
              href={SITE_SOCIAL_LINKS.linkedin}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Text2Task on LinkedIn"
            >
              <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
                <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.85 0-2.13 1.44-2.13 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.38-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28h-.01ZM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12ZM7.12 20.45H3.56V9h3.56v11.45Z" />
              </svg>
            </a>
          </div>
        </div>

        <FooterColumn title="Product" links={productLinks} />
        <FooterColumn title="Features" links={featureLinks} />
        <FooterColumn title="Use cases" links={useCaseLinks} />
        <FooterColumn title="Company" links={companyLinks} workspaceAware={workspaceAware} />
      </div>

      <div className="mk-container">
        <div className="mk-footer-bottom">
          <span>© 2026 Text2Task. All rights reserved.</span>
          <ul aria-label="Legal">
            <li><Link href="/privacy">Privacy</Link></li>
            <li><Link href="/terms">Terms</Link></li>
            <li><Link href="/about">About</Link></li>
            <li><Link href="/contact">Contact</Link></li>
          </ul>
        </div>
      </div>
    </footer>
  );
}

function FooterColumn({
  title,
  links,
  workspaceAware,
}: Readonly<{ title: string; links: readonly FooterLink[]; workspaceAware?: boolean }>) {
  const access = links.filter(link => link.href === "/login" || link.href === "/signup");
  return (
    <nav className="mk-footer-col" aria-label={title}>
      <h3>{title}</h3>
      <ul>
        {workspaceAware && <HomepageFooterAccess>
          {access.map(link => <li key={link.href}><Link href={link.href}>{link.label}</Link></li>)}
        </HomepageFooterAccess>}
        {links.filter(link => !workspaceAware || !access.includes(link)).map((link) => (
          <li key={link.href}>
            <Link href={link.href}>{link.label}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
