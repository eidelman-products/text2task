import Image from "next/image";
import Link from "next/link";
import LandingHeaderActions from "./landing-header-actions";
import "./marketing.css";

const navigation = [
  { id: "how", label: "How it works", href: "/#how-it-works" },
  { id: "features", label: "Features", href: "/#features" },
  { id: "use-cases", label: "Use cases", href: "/use-cases" },
  { id: "pricing", label: "Pricing", href: "/pricing" },
] as const;

type LandingHeaderProps = Readonly<{
  /** Marks the matching nav link with aria-current="page". */
  current?: (typeof navigation)[number]["id"];
  sticky?: boolean;
  /** Shows one "Go to your workspace" link to visitors who look signed in. */
  workspaceAware?: boolean;
}>;

export default function LandingHeader({ current, sticky = false, workspaceAware = false }: LandingHeaderProps) {
  return (
    <header className="mk mk-header" data-sticky={sticky ? "true" : undefined}>
      <div className="mk-container mk-header-row">
        <Link href="/" className="mk-logo" aria-label="Text2Task home">
          <Image
            src="/text2task-logo.png"
            alt="Text2Task"
            width={176}
            height={48}
            priority
          />
        </Link>

        <nav className="mk-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              aria-current={current === item.id ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {workspaceAware ? (
          <LandingHeaderActions />
        ) : (
          <div className="mk-header-actions">
            <Link href="/login" className="mk-header-login">
              Log in
            </Link>
            <Link
              href="/signup"
              className="mk-btn mk-btn-primary mk-btn-sm"
            >
              Start for free
            </Link>
          </div>
        )}
      </div>
    </header>
  );
}
