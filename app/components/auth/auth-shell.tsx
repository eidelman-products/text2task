import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import "./auth.css";

export const DEMO_SAVE_NOTE = "Your project will be saved";
export const SUPPORT_EMAIL = "support@text2task.com";

/** Page frame for auth and demo-save screens: logo, one card, quiet footer. */
export function AuthFrame({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="tt-auth">
      <div className="tt-auth-inner">
        <Link href="/" className="tt-auth-logo" aria-label="Back to Text2Task home">
          <Image src="/text2task-logo.png" alt="Text2Task" width={164} height={44} priority />
        </Link>
        {children}
        {footer && <div className="tt-auth-footer">{footer}</div>}
      </div>
    </main>
  );
}

export function AuthCard({
  title,
  lead,
  demo = false,
  align,
  headingId,
  children,
}: {
  title: ReactNode;
  lead?: ReactNode;
  demo?: boolean;
  align?: "center";
  headingId?: string;
  children?: ReactNode;
}) {
  return (
    <section className="tt-auth-card" data-align={align} aria-labelledby={headingId}>
      <header className="tt-auth-header">
        {demo && <DemoSaveNote />}
        <h1 id={headingId} className="tt-heading" dir="auto">{title}</h1>
        {lead && <p dir="auto">{lead}</p>}
      </header>
      {children}
    </section>
  );
}

export function DemoSaveNote() {
  return (
    <p className="tt-auth-demo">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      {DEMO_SAVE_NOTE}
    </p>
  );
}

export function AuthNotice({ tone, children }: { tone: "error" | "success" | "warning" | "info"; children: ReactNode }) {
  return (
    <p className="tt-auth-notice" data-tone={tone} role={tone === "error" ? "alert" : "status"} dir="auto">
      {children}
    </p>
  );
}

export function AuthDivider({ label }: { label: string }) {
  return <p className="tt-auth-divider">{label}</p>;
}

export function SupportLine({ prompt = "Need help?" }: { prompt?: string }) {
  return (
    <p>
      {prompt}{" "}
      <a href={`mailto:${SUPPORT_EMAIL}`} className="tt-auth-link">{SUPPORT_EMAIL}</a>
    </p>
  );
}
