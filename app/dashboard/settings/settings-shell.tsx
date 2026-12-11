"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import RoutedDashboardShell from "@/app/components/dashboard/routed-dashboard-shell";
import { getDashboardRoutedHref } from "@/lib/dashboard/workspace-navigation";
import "./settings.css";

export type SettingsSection = "settings" | "billing" | "support";

const sections: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: "settings", label: "Account", icon: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></> },
  { id: "billing", label: "Plan & billing", icon: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></> },
  { id: "support", label: "Support & feedback", icon: <><path d="M4 5h16v11H8l-4 4z" /><path d="M9 10h6" /></> },
];

export function SettingsShell({ email, plan, active, children }: {
  email?: string;
  plan?: "free" | "pro";
  active: SettingsSection;
  children: ReactNode;
}) {
  return (
    <RoutedDashboardShell email={email} plan={plan} activeDestination={active} activeLabel="Settings">
      <div className="tt-settings">
        <header className="tt-settings-header">
          <h1 className="tt-heading">Settings</h1>
          <p>Your account, plan and support.</p>
        </header>
        <div className="tt-settings-layout">
          <nav aria-label="Settings" className="tt-settings-nav">
            {sections.map(section => (
              <Link key={section.id} href={getDashboardRoutedHref(section.id)} className="tt-settings-nav-item tt-focus"
                aria-current={section.id === active ? "page" : undefined}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2" strokeLinecap="round">{section.icon}</svg>
                {section.label}
              </Link>
            ))}
          </nav>
          <div className="tt-settings-content">{children}</div>
        </div>
      </div>
    </RoutedDashboardShell>
  );
}
